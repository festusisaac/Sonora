import { AccessibilityInfo } from 'react-native';

type Listener = (enabled: boolean) => void;

/**
 * Screen Reader (TalkBack / VoiceOver) awareness.
 *
 * SONORA speaks with its own voice. When the user ALSO runs TalkBack, two voices
 * would talk over each other and the always-on microphone would hear TalkBack.
 * When a screen reader is active, SONORA:
 *   - still speaks with its ElevenLabs voice first (Android ducks it while TalkBack talks),
 *     and falls back to speaking through the screen reader when ElevenLabs is unavailable,
 *   - avoids announcing the same text twice, and
 *   - switches the microphone to push-to-talk (no continuous standby listening).
 */
export class ScreenReaderService {
  private static enabled = false;
  private static initialized = false;
  private static listeners = new Set<Listener>();

  public static init(): void {
    if (this.initialized) return;
    this.initialized = true;

    try {
      AccessibilityInfo.isScreenReaderEnabled()
        .then((value) => this.update(Boolean(value)))
        .catch(() => {});
      AccessibilityInfo.addEventListener('screenReaderChanged', (value: boolean) => {
        this.update(Boolean(value));
      });
    } catch {
      // Not available in this runtime (e.g. tests)
    }
  }

  private static update(value: boolean): void {
    if (value === this.enabled) return;
    this.enabled = value;
    this.listeners.forEach((l) => {
      try {
        l(value);
      } catch {
        // ignore listener errors
      }
    });
  }

  public static isEnabled(): boolean {
    return this.enabled;
  }

  public static subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private static lastAnnouncement: { text: string; at: number } | null = null;

  /**
   * Announce text through TalkBack/VoiceOver. Identical text announced within 3 seconds
   * is skipped so a message is never read twice (status text + spoken reply).
   */
  public static announce(text: string): void {
    const now = Date.now();
    if (this.lastAnnouncement && this.lastAnnouncement.text === text && now - this.lastAnnouncement.at < 3000) {
      return;
    }
    this.lastAnnouncement = { text, at: now };
    try {
      AccessibilityInfo.announceForAccessibility(text);
    } catch {
      // ignore
    }
  }

  /** Test helper */
  public static __setEnabledForTests(value: boolean): void {
    this.update(value);
  }
}
