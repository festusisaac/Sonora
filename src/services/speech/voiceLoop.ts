import { getSpeechToTextAdapter } from './sttAdapter';
import { TTSService } from './tts';
import { ScreenReaderService } from '../accessibility/screenReader';
import { HapticsService } from '../device/haptics';
import { useAIStore } from '../../store/aiStore';
import { VoicePrefs } from '../preferences/voicePreferences';
import { isInterruptPhrase, removeEcho, shouldInterrupt, type EchoCheck } from './bargeIn';
import { fixTranscript } from './transcriptFixes';

export interface PhraseMeta {
  /** The user talked over SONORA; her speech was stopped for this phrase. */
  bargeIn?: boolean;
}

export type PhraseHandler = (phrase: string, meta?: PhraseMeta) => Promise<void>;

/** How long an interrupted (superseded) sentence of SONORA's still counts as possible echo. */
const ECHO_WINDOW_MS = 2000;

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
 * 5. Exception to 1 ("Interrupt by talking", on by default): in continuous conversation
 *    the mic stays open while SONORA speaks, ONLY to notice the user talking over her.
 *    Phones give the speech recognizer no echo cancellation, so words heard over her
 *    voice are unreliable ("XLM" comes out as "excellent"). So they are never acted on:
 *    she stops at once, the phone buzzes, and the mic restarts clean for the request.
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
  /** What SONORA said while the mic stayed open, to recognise her echo. */
  private heardSpeech: { text: string; endedAt: number | null }[] = [];
  /** When the user last talked over SONORA (the next request may arrive while her reply winds down). */
  private interruptedAt = 0;
  private interrupting = false;

  public init(handler: PhraseHandler): void {
    this.phraseHandler = handler;
    if (this.initialized) return;
    this.initialized = true;

    TTSService.addListener({
      onStart: (text: string) => {
        this.clearRestart();
        // Older speech that was cut short counts as finished now
        for (const s of this.heardSpeech) if (s.endedAt === null) s.endedAt = Date.now();
        if (this.listening && this.canInterruptByVoice()) {
          this.heardSpeech.push({ text, endedAt: null });
        } else if (this.listening) {
          void this.pauseMic();
        }
      },
      onEnd: () => {
        // The mic stayed open while she spoke, so it holds her echo ("...say confirm
        // payment"). Restart it fresh: nothing heard over her voice is ever used, and
        // nothing the user says after she stops is filtered.
        const heardHer = this.heardSpeech.length > 0;
        this.heardSpeech = [];
        if (heardHer && this.listening) void this.pauseMic();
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

  /** Talking over SONORA is only possible in continuous conversation without a screen reader. */
  private canInterruptByVoice(): boolean {
    return (
      this.standby &&
      this.holds === 0 &&
      !ScreenReaderService.isEnabled() &&
      VoicePrefs.get().interruptByVoice
    );
  }

  /** SONORA's recent words that the mic may still be hearing, or null when there are none. */
  private echoCheck(): EchoCheck | null {
    const now = Date.now();
    this.heardSpeech = this.heardSpeech.filter((s) => s.endedAt === null || now - s.endedAt < ECHO_WINDOW_MS);
    if (this.heardSpeech.length === 0) return null;
    return {
      spokenTexts: this.heardSpeech.map((s) => s.text),
      stillSpeaking: TTSService.isActive(),
    };
  }

  /** The user started talking over SONORA: stop her straight away. */
  private handlePartial(partial: string): void {
    if (!TTSService.isActive()) return;
    const check = this.echoCheck();
    if (!check || !shouldInterrupt(partial, check)) return;
    void this.interrupt();
  }

  /**
   * The user talked over SONORA: stop her, drop the mixed-up audio, and listen again
   * from a clean start (the mic-open buzz tells the user to speak).
   */
  private async interrupt(): Promise<void> {
    if (this.interrupting) return;
    this.interrupting = true;
    this.interruptedAt = Date.now();
    try {
      // Ending her speech restarts the mic clean (see onEnd); the mic-open buzz tells
      // the user to speak
      await TTSService.stop();
    } finally {
      this.interrupting = false;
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
      async (heard: string) => {
        const check = this.echoCheck();
        if (check && TTSService.isActive()) {
          // Heard over SONORA's voice: never acted on as a request (it is unreliable)
          const own = removeEcho(heard, check);
          if (own === null) return; // only her own voice
          if (!isInterruptPhrase(heard) && !shouldInterrupt(heard, check)) return;
          await this.interrupt();
          // A clear "cancel" still cancels (her own "say cancel" echo comes back as "stop")
          if (/\bcancel\b/.test(own)) await this.phraseHandler('cancel', { bargeIn: true });
          return;
        }
        const phrase = fixTranscript(heard);
        const bargeIn = Date.now() - this.interruptedAt < 15_000;
        this.consecutiveErrors = 0;
        if (useAIStore.getState().micStatus !== 'ok') useAIStore.getState().setMicStatus('ok');
        void HapticsService.selection();
        if (!this.standby) {
          // Push-to-talk: one phrase, then close the mic
          await this.pauseMic();
        }
        await this.phraseHandler(phrase, bargeIn ? { bargeIn: true } : undefined);
      },
      async (error: Error) => {
        this.handleUnexpectedStop(true, error);
      },
      () => {
        this.handleUnexpectedStop(false);
      },
      (partial: string) => this.handlePartial(partial)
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
