import Storage from 'expo-sqlite/kv-store';

/**
 * Local Non-Sensitive Storage Service
 * Strictly for UI preferences (speech rate, high contrast, verified contacts).
 *
 * Values are persisted to an on-device SQLite key-value store so contacts and
 * accessibility preferences survive app restarts. An in-memory cache keeps reads
 * fast and acts as a fallback if the native store is unavailable.
 *
 * SECURITY ENFORCEMENT:
 * - NEVER store private keys, seeds, or confidential credentials here.
 */

const memoryCache = new Map<string, string>();

async function readRaw(key: string): Promise<string | null> {
  if (memoryCache.has(key)) {
    return memoryCache.get(key) ?? null;
  }
  try {
    const value = await Storage.getItemAsync(key);
    if (value !== null && value !== undefined) {
      memoryCache.set(key, value);
    }
    return value ?? null;
  } catch {
    return null;
  }
}

export class LocalPreferencesService {
  private static PREFIX = 'sonora_pref_';

  public static async getPreference<T>(key: string, defaultValue: T): Promise<T> {
    const value = await readRaw(`${this.PREFIX}${key}`);
    if (value === null) return defaultValue;
    try {
      return JSON.parse(value) as T;
    } catch {
      return defaultValue;
    }
  }

  public static async setPreference<T>(key: string, value: T): Promise<void> {
    const prefixedKey = `${this.PREFIX}${key}`;
    const serialized = JSON.stringify(value);
    memoryCache.set(prefixedKey, serialized);
    try {
      await Storage.setItemAsync(prefixedKey, serialized);
    } catch {
      // Persisting failed; value remains available for this session via cache.
    }
  }

  public static async removePreference(key: string): Promise<void> {
    const prefixedKey = `${this.PREFIX}${key}`;
    memoryCache.delete(prefixedKey);
    try {
      await Storage.removeItemAsync(prefixedKey);
    } catch {
      // Ignore removal failures
    }
  }
}

/** Preference keys the app (and the AI) is allowed to change. */
export const PREFERENCE_KEYS = {
  speechRate: 'speech_rate',
  highContrast: 'high_contrast',
  talkBackMode: 'talkback_mode',
  language: 'language',
  continuousListening: 'continuous_listening',
  hapticsEnabled: 'haptics_enabled',
  speakMoney: 'speak_money',
  clipboardSuggestions: 'clipboard_suggestions',
  interruptByVoice: 'interrupt_by_voice',
} as const;
