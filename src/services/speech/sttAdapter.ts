import { ExpoSpeechRecognitionModule } from 'expo-speech-recognition';
import { LanguageService } from '../i18n/language';
import { ContactService } from '../contacts/contactService';
import { WALLET_VOCABULARY } from './transcriptFixes';

/** Wallet words plus the user's contact names, so the recognizer expects them. */
async function recognitionVocabulary(): Promise<string[]> {
  try {
    const names = (await ContactService.getContacts()).map((c) => c.name).slice(0, 50);
    return [...WALLET_VOCABULARY, ...names];
  } catch {
    return WALLET_VOCABULARY;
  }
}

/**
 * Speech-To-Text Adapter Interface
 * Decoupled interface allowing seamless switching between native Android/iOS
 * SpeechRecognizer (available in Expo development builds and standalone APKs)
 * and the development mock adapter.
 */
export interface ISpeechToTextAdapter {
  isAvailable(): Promise<boolean>;
  startListening(
    onResult: (phrase: string) => void,
    onError: (error: Error) => void,
    onEnd?: () => void,
    /** Words heard so far, before the phrase is finished (used to interrupt SONORA). */
    onPartial?: (partial: string) => void
  ): Promise<void>;
  stopListening(): Promise<void>;
  getName(): string;
}

/**
 * Native Speech-To-Text Adapter
 * Uses `expo-speech-recognition` (backed by Android SpeechRecognizer and iOS SFSpeechRecognizer).
 *
 * NOTE: Native speech recognition requires Android RECORD_AUDIO permission
 * and an Expo development build (`npx expo run:android`) or standalone APK.
 */
export class NativeSpeechToTextAdapter implements ISpeechToTextAdapter {
  private listenerSubscription: { remove: () => void } | null = null;
  private errorSubscription: { remove: () => void } | null = null;
  private endSubscription: { remove: () => void } | null = null;

  getName(): string {
    return 'NativeSpeechRecognizer (Android/iOS)';
  }

  async isAvailable(): Promise<boolean> {
    try {
      if (!ExpoSpeechRecognitionModule) return false;
      const state = await ExpoSpeechRecognitionModule.getStateAsync();
      return state !== null;
    } catch {
      return false;
    }
  }

  async startListening(
    onResult: (phrase: string) => void,
    onError: (error: Error) => void,
    onEnd?: () => void,
    onPartial?: (partial: string) => void
  ): Promise<void> {
    try {
      const permission =
        await ExpoSpeechRecognitionModule.requestPermissionsAsync();
      if (!permission.granted) {
        throw new Error(
          'Microphone permission was denied. Cannot start speech recognition.'
        );
      }

      const vocabulary = await recognitionVocabulary();

      // Cleanup existing listeners if any
      this.cleanup();

      // Listen for speech results
      this.listenerSubscription = ExpoSpeechRecognitionModule.addListener(
        'result',
        (event) => {
          if (event.results && event.results.length > 0) {
            const transcript = event.results[0]?.transcript || '';
            if (transcript.trim().length === 0) return;
            // isFinal is missing on some engines: treat that as a finished phrase
            if (event.isFinal === false) onPartial?.(transcript);
            else onResult(transcript);
          }
        }
      );

      this.errorSubscription = ExpoSpeechRecognitionModule.addListener(
        'error',
        (event) => {
          // Silence or pause timeouts in standby mode are normal; ignore so standby stays alive
          if (event.error === 'no-speech' || event.error === 'speech-timeout') {
            return;
          }
          onError(new Error(event.message || 'Speech recognition error'));
        }
      );

      // The recognizer can stop on its own (older Android versions end continuous
      // sessions, the OS reclaims the mic). Report it so standby can restart.
      this.endSubscription = ExpoSpeechRecognitionModule.addListener('end', () => {
        onEnd?.();
      });

      ExpoSpeechRecognitionModule.start({
        lang: LanguageService.speechLocale(),
        // Partial words let the user interrupt SONORA as soon as they start talking
        interimResults: true,
        maxAlternatives: 1,
        continuous: true,
        // Biases recognition toward "XLM", "USDC" and contact names (Android 13+)
        contextualStrings: vocabulary,
      });
    } catch (err: unknown) {
      const error =
        err instanceof Error
          ? err
          : new Error('Failed to start native speech recognition');
      onError(error);
    }
  }

  async stopListening(): Promise<void> {
    try {
      ExpoSpeechRecognitionModule.stop();
    } catch {
      // Ignore stop errors if not listening
    } finally {
      this.cleanup();
    }
  }

  private cleanup(): void {
    if (this.listenerSubscription) {
      this.listenerSubscription.remove();
      this.listenerSubscription = null;
    }
    if (this.errorSubscription) {
      this.errorSubscription.remove();
      this.errorSubscription = null;
    }
    if (this.endSubscription) {
      this.endSubscription.remove();
      this.endSubscription = null;
    }
  }
}

/**
 * Development / Fallback Speech-To-Text Adapter
 * Provides simulated speech inputs for testing accessibility in development environments
 * where native speech recognition permissions or packages require custom builds.
 */
export class DevSpeechToTextAdapter implements ISpeechToTextAdapter {
  private isListening = false;
  private timer: ReturnType<typeof setTimeout> | null = null;

  getName(): string {
    return 'DevSpeechAdapter (Simulated)';
  }

  async isAvailable(): Promise<boolean> {
    return true;
  }

  async startListening(
    onResult: (phrase: string) => void,
    _onError: (error: Error) => void
  ): Promise<void> {
    this.isListening = true;
    this.timer = setTimeout(() => {
      if (this.isListening) {
        onResult('Check my balance');
        this.isListening = false;
      }
    }, 1500);
  }

  async stopListening(): Promise<void> {
    this.isListening = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }
}

let cachedAdapter: ISpeechToTextAdapter | null = null;

/**
 * Resolves the appropriate speech recognition adapter as a stable singleton:
 * - Prevents duplicate native speech listeners across React re-renders.
 * - Uses NativeSpeechToTextAdapter when ExpoSpeechRecognitionModule is linked.
 * - Falls back safely to DevSpeechToTextAdapter otherwise.
 */
export function getSpeechToTextAdapter(): ISpeechToTextAdapter {
  if (cachedAdapter) {
    return cachedAdapter;
  }

  try {
    if (
      typeof ExpoSpeechRecognitionModule !== 'undefined' &&
      ExpoSpeechRecognitionModule &&
      typeof ExpoSpeechRecognitionModule.start === 'function'
    ) {
      cachedAdapter = new NativeSpeechToTextAdapter();
      return cachedAdapter;
    }
  } catch {
    // Native module not linked in current runtime (e.g., standard Expo Go)
  }
  cachedAdapter = new DevSpeechToTextAdapter();
  return cachedAdapter;
}
