import { LocalPreferencesService, PREFERENCE_KEYS } from '../storage/localStorage';

/**
 * Supported spoken languages.
 * - 'en'  : English
 * - 'pcm' : Nigerian Pidgin (ISO 639-3 "pcm")
 *
 * Built so more languages (Yoruba "yo", Hausa "ha", Igbo "ig") can be added by
 * extending this list, the phrasebook, and the speech locales.
 */
export type AppLanguage = 'en' | 'pcm';

export const LANGUAGE_NAMES: Record<AppLanguage, string> = {
  en: 'English',
  pcm: 'Nigerian Pidgin',
};

/**
 * Speech recognition / synthesis locales. Pidgin uses Nigerian English models,
 * which handle Pidgin vocabulary and Nigerian accents far better than en-US.
 */
const SPEECH_LOCALES: Record<AppLanguage, string> = {
  en: 'en-US',
  pcm: 'en-NG',
};

type Listener = (language: AppLanguage) => void;

class LanguageServiceImpl {
  private current: AppLanguage = 'en';
  private listeners = new Set<Listener>();

  public get(): AppLanguage {
    return this.current;
  }

  public speechLocale(): string {
    return SPEECH_LOCALES[this.current];
  }

  public async restore(): Promise<void> {
    const saved = await LocalPreferencesService.getPreference<string>(PREFERENCE_KEYS.language, 'en');
    this.apply(saved === 'pcm' ? 'pcm' : 'en');
  }

  public async set(language: AppLanguage): Promise<void> {
    this.apply(language);
    await LocalPreferencesService.setPreference(PREFERENCE_KEYS.language, language);
  }

  public subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private apply(language: AppLanguage): void {
    if (language === this.current) return;
    this.current = language;
    this.listeners.forEach((l) => {
      try {
        l(language);
      } catch {
        // ignore
      }
    });
  }
}

export const LanguageService = new LanguageServiceImpl();
