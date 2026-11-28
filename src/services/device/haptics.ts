import * as Haptics from 'expo-haptics';

/**
 * Haptic Feedback Service
 * Provides tactile confirmation for blind and visually impaired users.
 */
export class HapticsService {
  /** Turned off from Settings › Haptic feedback. */
  private static enabled = true;

  public static setEnabled(enabled: boolean): void {
    HapticsService.enabled = enabled;
  }

  /** Design vocabulary — mic off: two short pulses. */
  public static async micOff(): Promise<void> {
    if (!HapticsService.enabled) return;
    await HapticsService.impactLight();
    await new Promise((r) => setTimeout(r, 120));
    await HapticsService.impactLight();
  }

  /** Design vocabulary — needs your approval: one long pulse. */
  public static async needsApproval(): Promise<void> {
    if (!HapticsService.enabled) return;
    await HapticsService.notificationWarning();
  }

  /**
   * Selection tick (navigation, tab switch, focus change)
   */
  public static async selection(): Promise<void> {
    if (!HapticsService.enabled) return;
    try {
      await Haptics.selectionAsync();
    } catch {
      // Haptics may not be supported on emulators or some devices
    }
  }

  /**
   * Light impact (subtle confirmation, item tap)
   */
  public static async impactLight(): Promise<void> {
    if (!HapticsService.enabled) return;
    try {
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    } catch {
      // Silently fall back
    }
  }

  /**
   * Medium impact (button press, command trigger)
   */
  public static async impactMedium(): Promise<void> {
    if (!HapticsService.enabled) return;
    try {
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    } catch {
      // Silently fall back
    }
  }

  /**
   * Heavy impact (important action like confirm payment or warning)
   */
  public static async impactHeavy(): Promise<void> {
    if (!HapticsService.enabled) return;
    try {
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);
    } catch {
      // Silently fall back
    }
  }

  /**
   * Notification success (balance retrieved, transaction confirmed)
   */
  public static async notificationSuccess(): Promise<void> {
    if (!HapticsService.enabled) return;
    try {
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch {
      // Silently fall back
    }
  }

  /**
   * Notification warning (unverified backup, invalid input)
   */
  public static async notificationWarning(): Promise<void> {
    if (!HapticsService.enabled) return;
    try {
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
    } catch {
      // Silently fall back
    }
  }

  /**
   * Notification error (invalid address, network failure)
   */
  public static async notificationError(): Promise<void> {
    if (!HapticsService.enabled) return;
    try {
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    } catch {
      // Silently fall back
    }
  }
}
