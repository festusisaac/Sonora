import { createAudioPlayer, AudioPlayer, AudioStatus } from 'expo-audio';
import * as Speech from 'expo-speech';
import { ENV } from '../../config/env';
import { ScreenReaderService } from '../accessibility/screenReader';
import { LanguageService } from '../i18n/language';

export interface TTSOptions {
  language?: string;
  pitch?: number;
  /** Speed multiplier: 1.0 = normal, 0.8 = slower, 1.2 = faster. */
  rate?: number;
  voice?: string;
  onDone?: () => void;
  onError?: (error: Error) => void;
}

export type SpeechEndReason = 'completed' | 'stopped' | 'error';

export interface SpeechListener {
  /** `text` is what SONORA is about to say (used to filter her echo from the microphone). */
  onStart?: (text: string) => void;
  onEnd?: (reason: SpeechEndReason) => void;
}

interface PendingSpeech {
  gen: number;
  finish: (reason: SpeechEndReason | 'superseded') => void;
}

/**
 * Spoken voice feedback service for SONORA
 *
 * Tier 1: ElevenLabs neural voice via the SONORA AI Gateway — always tried first,
 *         with or without a screen reader, so SONORA always sounds like SONORA.
 * Tier 2 (fallback when ElevenLabs is unavailable, fails or stalls):
 *         - TalkBack / VoiceOver running -> spoken through the screen reader
 *         - otherwise -> on-device speech
 * Android ducks app audio while TalkBack talks, so the two never shout over each other.
 *
 * INVARIANTS:
 * - Blind users must NEVER be stranded in silence. If the ElevenLabs stream fails to
 *   load, errors, or stalls, device speech takes over immediately.
 * - Only one voice at a time (generation counter).
 * - `speak()` resolves only when the speech has actually finished (or was stopped),
 *   so callers and the microphone loop always know when SONORA is talking.
 * - Every speech start/end is broadcast to listeners so the microphone can pause
 *   and never transcribe SONORA's own voice.
 */
export class TTSService {
  /** Base device rate. Slightly relaxed sounds significantly less robotic. */
  private static readonly BASE_DEVICE_RATE = 0.92;
  private static defaultPitch = 0.98;
  /** User speed multiplier (1.0 = normal). */
  private static speedMultiplier = 1.0;
  private static cachedVoiceIdentifier: string | null = null;
  private static cachedVoiceLocale: string | null = null;
  private static isDiscoveringVoice = false;

  private static currentPlayer: AudioPlayer | null = null;
  private static isGatewayTTSAvailable: boolean | null = null;
  private static lastHealthCheck = 0;
  // Generous for mobile data and a hosted gateway that may be waking up
  private static readonly ELEVENLABS_LOAD_TIMEOUT_MS = 8000;

  private static speakGeneration = 0;
  private static pending: PendingSpeech | null = null;
  private static listeners = new Set<SpeechListener>();

  private static lastScreenReaderAnnouncement: { text: string; at: number } | null = null;

  /**
   * Updates the speech speed multiplier across all screens (1.0 = normal).
   */
  public static setDefaultRate(rate: number): void {
    if (!Number.isNaN(rate) && rate >= 0.5 && rate <= 2.0) {
      this.speedMultiplier = rate;
    }
  }

  public static getSpeedMultiplier(): number {
    return this.speedMultiplier;
  }

  public static addListener(listener: SpeechListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** True while SONORA is speaking (or preparing to speak). */
  public static isActive(): boolean {
    return this.pending !== null;
  }

  /**
   * True if the given text was just announced via the screen reader (used to avoid
   * announcing the same message twice).
   */
  public static wasRecentlyAnnounced(text: string, withinMs = 3000): boolean {
    const last = this.lastScreenReaderAnnouncement;
    return Boolean(last && last.text === text && Date.now() - last.at < withinMs);
  }

  private static emitStart(text: string): void {
    this.listeners.forEach((l) => {
      try {
        l.onStart?.(text);
      } catch {
        // ignore
      }
    });
  }

  private static emitEnd(reason: SpeechEndReason): void {
    this.listeners.forEach((l) => {
      try {
        l.onEnd?.(reason);
      } catch {
        // ignore
      }
    });
  }

  /**
   * Discovers the most natural, highest-quality voice installed on the device.
   */
  public static async getBestVoice(): Promise<string | null> {
    const locale = LanguageService.speechLocale().toLowerCase();
    if (this.cachedVoiceIdentifier && this.cachedVoiceLocale === locale) {
      return this.cachedVoiceIdentifier;
    }
    if (this.isDiscoveringVoice) return null;

    try {
      this.isDiscoveringVoice = true;
      const voices = await Speech.getAvailableVoicesAsync();
      if (!voices || voices.length === 0) return null;

      // Pidgin: prefer a Nigerian English voice when the phone has one
      const localeVoice =
        locale !== 'en-us'
          ? voices.find((v) => v.language?.toLowerCase().replace('_', '-').startsWith(locale))
          : undefined;
      const naturalVoice =
        localeVoice ||
        voices.find(
          (v) =>
            v.language?.toLowerCase().startsWith('en') &&
            (v.identifier?.toLowerCase().includes('enhanced') ||
              v.identifier?.toLowerCase().includes('neural') ||
              v.identifier?.toLowerCase().includes('network') ||
              v.quality === Speech.VoiceQuality.Enhanced)
        ) ||
        voices.find((v) => v.language?.toLowerCase().startsWith('en-ng')) ||
        voices.find((v) => v.language?.toLowerCase().startsWith('en-us')) ||
        voices[0];

      if (naturalVoice?.identifier) {
        this.cachedVoiceIdentifier = naturalVoice.identifier;
        this.cachedVoiceLocale = locale;
        return naturalVoice.identifier;
      }
    } catch {
      // Fallback silently to system default
    } finally {
      this.isDiscoveringVoice = false;
    }
    return null;
  }

  /**
   * Checks whether the AI Gateway's ElevenLabs voice is available.
   *
   * On mobile data, or while the hosted gateway wakes up, this answer can take a few
   * seconds. A SLOW answer must never switch SONORA to the fallback voice, so:
   * - a timeout counts as "try ElevenLabs anyway" (the audio has its own load timeout);
   * - only a clear "not configured" or an unreachable gateway counts as unavailable;
   * - "available" is remembered for 5 minutes, "unavailable" for only 15 seconds.
   */
  private static async checkGatewayTTSAvailability(): Promise<boolean> {
    const now = Date.now();
    const ttl = this.isGatewayTTSAvailable ? 5 * 60_000 : 15_000;
    if (this.isGatewayTTSAvailable !== null && now - this.lastHealthCheck < ttl) {
      return this.isGatewayTTSAvailable;
    }

    let timedOut = false;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 4000);
    try {
      const res = await fetch(`${ENV.aiGatewayUrl}/v1/tts/status`, {
        signal: controller.signal,
      });
      if (res.ok) {
        const data = await res.json();
        this.isGatewayTTSAvailable = Boolean(data.configured);
      } else {
        this.isGatewayTTSAvailable = false;
      }
    } catch {
      if (timedOut) {
        // Slow, not down: try ElevenLabs, but check again next time
        return true;
      }
      this.isGatewayTTSAvailable = false;
    } finally {
      clearTimeout(timeoutId);
    }

    this.lastHealthCheck = now;
    return this.isGatewayTTSAvailable;
  }

  /** Checks the voice service early (e.g. at app start) so the first sentence uses ElevenLabs. */
  public static warmUp(): void {
    void this.checkGatewayTTSAvailability().catch(() => {});
  }

  /** Rough spoken duration estimate used for screen-reader announcements and safety timers. */
  private static estimateDurationMs(text: string, speed: number): number {
    const words = text.trim().split(/\s+/).filter(Boolean).length;
    const wordsPerSecond = 2.6 * Math.max(0.5, speed);
    return Math.round((words / wordsPerSecond) * 1000) + 600;
  }

  /**
   * Speak a phrase to the user. Resolves when speech has finished or was stopped.
   */
  public static async speak(text: string, options: TTSOptions = {}): Promise<void> {
    const gen = ++this.speakGeneration;
    // Remember what SONORA is saying (any tier) so status text is not announced twice
    if (text && text.trim()) this.lastScreenReaderAnnouncement = { text, at: Date.now() };

    // Supersede any in-flight speech (only one voice at a time)
    const previous = this.pending;
    this.pending = null;
    previous?.finish('superseded');
    await this.stopAudio();

    if (gen !== this.speakGeneration) return;
    if (!text || !text.trim()) return;

    const speed = options.rate && options.rate > 0 ? options.rate : this.speedMultiplier;

    return new Promise<void>((resolve) => {
      let finished = false;
      let safetyTimer: ReturnType<typeof setTimeout> | null = null;

      const finish = (reason: SpeechEndReason | 'superseded') => {
        if (finished) return;
        finished = true;
        if (safetyTimer) clearTimeout(safetyTimer);
        if (this.pending?.gen === gen) this.pending = null;
        if (reason === 'completed') options.onDone?.();
        if (reason !== 'superseded') this.emitEnd(reason);
        resolve();
      };

      this.pending = { gen, finish };
      this.emitStart(text);

      // Safety net: never leave the app "speaking" forever if a native callback is lost.
      const safetyMs =
        this.estimateDurationMs(text, speed) * 2 + this.ELEVENLABS_LOAD_TIMEOUT_MS + 3000;
      safetyTimer = setTimeout(() => finish('completed'), safetyMs);

      void this.runSpeech(text, options, speed, gen, finish);
    });
  }

  private static async runSpeech(
    text: string,
    options: TTSOptions,
    speed: number,
    gen: number,
    finish: (reason: SpeechEndReason) => void
  ): Promise<void> {
    // Tier 1: ElevenLabs first
    try {
      const canUseGateway = await this.checkGatewayTTSAvailability();
      if (gen !== this.speakGeneration) return;

      if (canUseGateway) {
        const played = await this.playElevenLabsAudio(text, speed, gen, finish);
        if (played || gen !== this.speakGeneration) return;
      }
    } catch {
      if (gen !== this.speakGeneration) return;
    }

    // Tier 2a: TalkBack / VoiceOver is the fallback when a screen reader is running
    if (ScreenReaderService.isEnabled()) {
      ScreenReaderService.announce(text);
      setTimeout(() => {
        if (gen === this.speakGeneration) finish('completed');
      }, this.estimateDurationMs(text, 1.0));
      return;
    }

    // Tier 2b: on-device speech fallback
    await this.speakWithDeviceTTS(text, options, speed, gen, finish);
  }

  /**
   * Plays ElevenLabs audio from the gateway. Resolves `true` only once the audio has
   * actually loaded and started; resolves `false` on error/timeout so device speech
   * can take over (never silence).
   */
  private static playElevenLabsAudio(
    text: string,
    speed: number,
    gen: number,
    finish: (reason: SpeechEndReason) => void
  ): Promise<boolean> {
    return new Promise<boolean>((resolveStarted) => {
      let player: AudioPlayer | null = null;
      let started = false;
      let settled = false;

      const settleStart = (ok: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(loadTimer);
        if (!ok) cleanup();
        resolveStarted(ok);
      };

      const cleanup = () => {
        if (!player) return;
        try {
          player.pause();
          player.remove();
        } catch {
          // ignore
        }
        if (this.currentPlayer === player) this.currentPlayer = null;
        player = null;
      };

      const loadTimer = setTimeout(() => settleStart(false), this.ELEVENLABS_LOAD_TIMEOUT_MS);

      try {
        const streamUrl = `${ENV.aiGatewayUrl}/v1/tts/stream?text=${encodeURIComponent(text)}`;
        player = createAudioPlayer({
          uri: streamUrl,
          headers: { Authorization: `Bearer ${ENV.aiGatewayToken}` },
        });

        if (gen !== this.speakGeneration) {
          settleStart(false);
          return;
        }
        this.currentPlayer = player;

        player.addListener('playbackStatusUpdate', (status: AudioStatus) => {
          if (gen !== this.speakGeneration) return;

          if (status.error) {
            if (!started) {
              settleStart(false); // fall back to device speech
            } else {
              cleanup();
              finish('error');
            }
            return;
          }

          if (status.isLoaded && !started) {
            started = true;
            settleStart(true);
          }

          if (status.didJustFinish) {
            cleanup();
            finish('completed');
          }
        });

        try {
          if (speed !== 1 && typeof player.setPlaybackRate === 'function') {
            player.setPlaybackRate(speed);
          }
        } catch {
          // Playback rate is best-effort
        }
        player.play();
      } catch {
        settleStart(false);
      }
    });
  }

  /**
   * Device speech fallback.
   */
  private static async speakWithDeviceTTS(
    text: string,
    options: TTSOptions,
    speed: number,
    gen: number,
    finish: (reason: SpeechEndReason) => void
  ): Promise<void> {
    try {
      const voice = options.voice || (await this.getBestVoice()) || undefined;
      if (gen !== this.speakGeneration) return;

      Speech.speak(text, {
        language: options.language || LanguageService.speechLocale(),
        voice,
        pitch: options.pitch || this.defaultPitch,
        rate: this.BASE_DEVICE_RATE * speed,
        onDone: () => finish('completed'),
        onStopped: () => finish('stopped'),
        onError: (err) => {
          options.onError?.(new Error(String(err)));
          finish('error');
        },
      });
    } catch (err: unknown) {
      const error = err instanceof Error ? err : new Error('TTS Speech error');
      options.onError?.(error);
      finish('error');
    }
  }

  private static async stopAudio(): Promise<void> {
    try {
      if (this.currentPlayer) {
        const p = this.currentPlayer;
        this.currentPlayer = null;
        p.pause();
        p.remove();
      }
      await Speech.stop()?.catch?.(() => {});
    } catch {
      // Ignore errors when stopping
    }
  }

  /**
   * Stop any current spoken audio immediately.
   */
  public static async stop(): Promise<void> {
    this.speakGeneration++;
    const pending = this.pending;
    this.pending = null;
    await this.stopAudio();
    pending?.finish('stopped');
  }

  /**
   * Check if speech is currently playing
   */
  public static async isSpeaking(): Promise<boolean> {
    if (this.pending) return true;
    if (this.currentPlayer && this.currentPlayer.playing) {
      return true;
    }
    return Speech.isSpeakingAsync();
  }
}
