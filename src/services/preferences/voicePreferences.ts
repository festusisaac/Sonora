import { LocalPreferencesService, PREFERENCE_KEYS } from '../storage/localStorage';

/**
 * How SONORA handles money amounts (balances, history, incoming amounts) out loud:
 * - always: speak them
 * - ask:    "Someone nearby might hear this. Read aloud, or screen only?"
 * - screen: never speak amounts; show them on screen only
 *
 * Payment REVIEWS always speak the exact amount: that is a safety step, not a privacy choice.
 */
export type SpeakMoneyMode = 'always' | 'ask' | 'screen';

export interface VoicePreferences {
  continuousListening: boolean;
  hapticsEnabled: boolean;
  speakMoney: SpeakMoneyMode;
  /** Offer to pay a Stellar address the user copied in another app. */
  clipboardSuggestions: boolean;
  /** Keep the mic open while SONORA speaks so the user can talk over her. */
  interruptByVoice: boolean;
}

const DEFAULTS: VoicePreferences = {
  continuousListening: true,
  hapticsEnabled: true,
  speakMoney: 'always',
  clipboardSuggestions: true,
  // Off by default: phones give the speech recognizer no echo cancellation, so SONORA's
  // own voice (spelled addresses especially) could cut her off. Tapping Talk always works.
  interruptByVoice: false,
};

type Listener = (prefs: VoicePreferences) => void;

class VoicePreferencesStore {
  private prefs: VoicePreferences = { ...DEFAULTS };
  private listeners = new Set<Listener>();

  public get(): VoicePreferences {
    return this.prefs;
  }

  public async restore(): Promise<void> {
    const [continuousListening, hapticsEnabled, speakMoney, clipboardSuggestions, interruptByVoice] = await Promise.all([
      LocalPreferencesService.getPreference<boolean>(PREFERENCE_KEYS.continuousListening, DEFAULTS.continuousListening),
      LocalPreferencesService.getPreference<boolean>(PREFERENCE_KEYS.hapticsEnabled, DEFAULTS.hapticsEnabled),
      LocalPreferencesService.getPreference<string>(PREFERENCE_KEYS.speakMoney, DEFAULTS.speakMoney),
      LocalPreferencesService.getPreference<boolean>(
        PREFERENCE_KEYS.clipboardSuggestions,
        DEFAULTS.clipboardSuggestions
      ),
      LocalPreferencesService.getPreference<boolean>(PREFERENCE_KEYS.interruptByVoice, DEFAULTS.interruptByVoice),
    ]);
    this.prefs = {
      continuousListening: Boolean(continuousListening),
      hapticsEnabled: Boolean(hapticsEnabled),
      speakMoney: speakMoney === 'ask' || speakMoney === 'screen' ? speakMoney : 'always',
      clipboardSuggestions: Boolean(clipboardSuggestions),
      interruptByVoice: Boolean(interruptByVoice),
    };
    this.emit();
  }

  public async set<K extends keyof VoicePreferences>(key: K, value: VoicePreferences[K]): Promise<void> {
    this.prefs = { ...this.prefs, [key]: value };
    this.emit();
    const storageKey = {
      continuousListening: PREFERENCE_KEYS.continuousListening,
      hapticsEnabled: PREFERENCE_KEYS.hapticsEnabled,
      speakMoney: PREFERENCE_KEYS.speakMoney,
      clipboardSuggestions: PREFERENCE_KEYS.clipboardSuggestions,
      interruptByVoice: PREFERENCE_KEYS.interruptByVoice,
    }[key];
    await LocalPreferencesService.setPreference(storageKey, value);
  }

  public subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Test helper */
  public __reset(): void {
    this.prefs = { ...DEFAULTS };
    this.emit();
  }

  private emit(): void {
    this.listeners.forEach((l) => {
      try {
        l(this.prefs);
      } catch {
        // ignore
      }
    });
  }
}

export const VoicePrefs = new VoicePreferencesStore();
