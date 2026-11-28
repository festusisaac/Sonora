import * as Clipboard from 'expo-clipboard';

/**
 * Safe Clipboard Abstraction
 *
 * Sensitive values (recovery phrases) are cleared automatically after a short
 * window so other apps cannot read them later.
 */
export class ClipboardService {
  private static clearTimer: ReturnType<typeof setTimeout> | null = null;
  public static readonly SENSITIVE_CLEAR_MS = 60_000;

  public static async copyText(text: string): Promise<void> {
    await Clipboard.setStringAsync(text);
  }

  /**
   * Copies sensitive text and schedules the clipboard to be wiped, but only if it
   * still contains the same value (so we never erase something the user copied later).
   */
  public static async copySensitive(
    text: string,
    clearAfterMs = ClipboardService.SENSITIVE_CLEAR_MS
  ): Promise<void> {
    await Clipboard.setStringAsync(text);
    if (this.clearTimer) clearTimeout(this.clearTimer);
    this.clearTimer = setTimeout(async () => {
      this.clearTimer = null;
      try {
        const current = await Clipboard.getStringAsync();
        if (current === text) {
          await Clipboard.setStringAsync('');
        }
      } catch {
        // Ignore clipboard access failures
      }
    }, clearAfterMs);
  }

  public static async clear(): Promise<void> {
    try {
      await Clipboard.setStringAsync('');
    } catch {
      // Ignore
    }
  }

  public static async getClipboardText(): Promise<string> {
    return Clipboard.getStringAsync();
  }
}
