import { getSpeechToTextAdapter } from './sttAdapter';
import { TTSService } from './tts';
import { ScreenReaderService } from '../accessibility/screenReader';
import { HapticsService } from '../device/haptics';
import { useAIStore } from '../../store/aiStore';
import { VoicePrefs } from '../preferences/voicePreferences';

export type PhraseHandler = (phrase: string) => Promise<void>;

/**
 * VoiceLoop — the single owner of the microphone.
 *
 * Guarantees:
 * 1. The microphone is paused whenever SONORA speaks (from ANY screen or service:
 *    replies, payment alerts, confirmations), so SONORA never hears itself.
 * 2. In standby mode the microphone resumes automatically after SONORA finishes speaking.
 * 3. When TalkBack/VoiceOver is running, standby is disabled: the mic works as
 *    push-to-talk (one phrase per tap) so it never transcribes TalkBack's speech.
 * 4. While a system prompt is open (fingerprint, device PIN, passkey) the mic stays OFF,
 *    even when SONORA finishes speaking: starting speech recognition makes Android
 *    close the fingerprint prompt, which looked like "cancelled by user".
 */
class VoiceLoopController {
  private standby = false;
  private listening = false;
  private initialized = false;
  private restartTimer: ReturnType<typeof setTimeout> | null = null;
  private phraseHandler: PhraseHandler = async () => {};
  private readonly RESUME_DELAY_MS = 450;
  private readonly ERROR_RETRY_MS = 1500;
  private readonly MAX_CONSECUTIVE_ERRORS = 3;
  private consecutiveErrors = 0;
  /** Number of open system prompts (fingerprint, PIN, passkey) holding the mic off. */
  private holds = 0;

  public init(handler: PhraseHandler): void {
    this.phraseHandler = handler;
    if (this.initialized) return;
    this.initialized = true;

    TTSService.addListener({
      onStart: () => {
        this.clearRestart();
        if (this.listening) {
          void this.pauseMic();
        }
      },
      onEnd: () => {
        this.scheduleResume();
      },
    });

    ScreenReaderService.subscribe((enabled) => {
      // Entering screen-reader mode: drop continuous standby immediately
      if (enabled && this.listening && this.standby) {
        this.standby = false;
      }
    });
  }

  /**
   * Keeps the microphone off while a system prompt is on screen. Returns a release
   * function; call it when the prompt closes (in a finally block). Safe to nest.
   */
  public async holdForSystemPrompt(): Promise<() => void> {
    this.holds++;
    this.clearRestart();
    await this.pauseMic();
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.holds = Math.max(0, this.holds - 1);
      if (this.holds === 0) this.scheduleResume();
    };
  }

  /** Runs a system prompt (fingerprint, passkey) with the microphone held off. */
  public async whileSystemPrompt<T>(prompt: () => Promise<T>): Promise<T> {
    const release = await this.holdForSystemPrompt();
    try {
      return await prompt();
    } finally {
      release();
    }
  }

  public isHeld(): boolean {
    return this.holds > 0;
  }

  public isStandby(): boolean {
    return this.standby;
  }

  public isListening(): boolean {
    return this.listening;
  }

  /** User explicitly asked to talk (orb tap, long press, greeting finished). */
  public async start(options: { interruptSpeech?: boolean } = {}): Promise<void> {
    this.clearRestart();
    this.consecutiveErrors = 0;
    // Push-to-talk (one phrase per tap) when a screen reader is running or the user
    // turned off "Continuous conversation" in Settings
    this.standby = !ScreenReaderService.isEnabled() && VoicePrefs.get().continuousListening;
    useAIStore.getState().setMicPaused(false);
    useAIStore.getState().setMicStatus('ok'); // retry: permission may have been granted since
    if (options.interruptSpeech && TTSService.isActive()) {
      await TTSService.stop();
    }
    await this.openMic();
  }

  /** User explicitly stopped listening. */
  public async stop(): Promise<void> {
    const wasListening = this.listening;
    this.standby = false;
    this.clearRestart();
    await this.pauseMic();
    if (wasListening) {
      void HapticsService.micOff();
      useAIStore.getState().setMicPaused(true);
    }
    if (useAIStore.getState().assistantState === 'listening') {
      useAIStore.getState().setAssistantState('idle');
    }
  }

  private clearRestart(): void {
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
  }

  private scheduleResume(delayMs = this.RESUME_DELAY_MS): void {
    if (!this.standby || ScreenReaderService.isEnabled() || this.holds > 0) return;
    this.clearRestart();
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      if (!this.standby || this.listening || TTSService.isActive()) return;
      void this.openMic();
    }, delayMs);
  }

  /**
   * The recognizer stopped without us asking (OS ended the session, a recognition error).
   * In standby, reopen it so SONORA keeps listening; after repeated failures, stop and
   * tell the user instead of looping silently.
   */
  private handleUnexpectedStop(isError: boolean, error?: Error): void {
    // Permission denied: no point retrying — switch to "Mic unavailable" (type instead)
    if (isError && error && /permission|denied|not-allowed/i.test(error.message)) {
      this.listening = false;
      this.standby = false;
      this.clearRestart();
      useAIStore.getState().setMicStatus('unavailable');
      useAIStore.getState().setAssistantState('idle');
      void HapticsService.notificationError();
      return;
    }
    if (!this.listening) return; // we paused it ourselves
    this.listening = false;
    if (isError) this.consecutiveErrors++;

    if (this.standby && this.consecutiveErrors < this.MAX_CONSECUTIVE_ERRORS) {
      this.scheduleResume(isError ? this.ERROR_RETRY_MS : this.RESUME_DELAY_MS);
      return;
    }

    if (useAIStore.getState().assistantState === 'listening') {
      useAIStore.getState().setAssistantState('idle');
    }
    if (isError) {
      void HapticsService.notificationError();
      useAIStore.getState().setMicStatus('unavailable');
      if (this.standby) {
        this.standby = false;
        this.consecutiveErrors = 0;
        void TTSService.speak(
          'I lost access to the microphone. Tap the voice button or hold the screen to talk again.'
        );
      }
    }
  }

  private async openMic(): Promise<void> {
    if (this.listening) return;
    if (this.holds > 0) return; // a fingerprint / PIN / passkey prompt is open
    if (TTSService.isActive()) return; // will resume when speech ends
    const adapter = getSpeechToTextAdapter();
    this.listening = true;
    useAIStore.getState().setAssistantState('listening');
    void HapticsService.impactMedium();

    await adapter.startListening(
      async (phrase: string) => {
        this.consecutiveErrors = 0;
        if (useAIStore.getState().micStatus !== 'ok') useAIStore.getState().setMicStatus('ok');
        void HapticsService.selection();
        if (!this.standby) {
          // Push-to-talk: one phrase, then close the mic
          await this.pauseMic();
        }
        await this.phraseHandler(phrase);
      },
      async (error: Error) => {
        this.handleUnexpectedStop(true, error);
      },
      () => {
        this.handleUnexpectedStop(false);
      }
    );
  }

  private async pauseMic(): Promise<void> {
    if (!this.listening) return;
    this.listening = false;
    try {
      await getSpeechToTextAdapter().stopListening();
    } catch {
      // ignore
    }
  }
}

export const VoiceLoop = new VoiceLoopController();
