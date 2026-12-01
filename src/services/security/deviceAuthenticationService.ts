import * as LocalAuthentication from 'expo-local-authentication';
import { VoiceLoop } from '../speech/voiceLoop';
import { BiometricAuthStatus } from '../../types/wallet';

/**
 * Device Authentication Service
 *
 * Wraps expo-local-authentication to manage hardware biometric verification
 * (fingerprint, face unlock) and device passcode fallback.
 *
 * ARCHITECTURAL CLARITY:
 * - Biometric / PIN authentication is the authorization gate for signing and for
 *   revealing the recovery phrase.
 * - Biometrics DO NOT create cryptographic signatures on the Stellar network.
 *
 * SECURITY INVARIANT:
 * - If the device has NO screen lock at all (no PIN, pattern, password or biometric),
 *   authentication FAILS. A spoken word alone must never be enough to move money.
 */
export class DeviceAuthenticationService {
  public static readonly NO_SCREEN_LOCK_MESSAGE =
    'This device has no screen lock. To protect your money, please set up a PIN, pattern, or fingerprint in your phone settings, then try again.';

  /**
   * Checks the hardware capabilities and biometric enrollment status on this device.
   */
  public static async getStatus(): Promise<BiometricAuthStatus> {
    try {
      const hasHardware = await LocalAuthentication.hasHardwareAsync();
      const isEnrolled = await LocalAuthentication.isEnrolledAsync();
      const types = await LocalAuthentication.supportedAuthenticationTypesAsync();

      const typeNames: string[] = [];
      types.forEach((type) => {
        switch (type) {
          case LocalAuthentication.AuthenticationType.FINGERPRINT:
            typeNames.push('Fingerprint');
            break;
          case LocalAuthentication.AuthenticationType.FACIAL_RECOGNITION:
            typeNames.push('Facial Recognition');
            break;
          case LocalAuthentication.AuthenticationType.IRIS:
            typeNames.push('Iris');
            break;
          default:
            typeNames.push('Biometrics');
        }
      });

      return {
        hasHardware,
        isEnrolled,
        supportedTypes: typeNames,
      };
    } catch {
      return {
        hasHardware: false,
        isEnrolled: false,
        supportedTypes: [],
      };
    }
  }

  /**
   * Returns true when the device has any screen lock (PIN/pattern/password or biometrics).
   */
  public static async hasScreenLock(): Promise<boolean> {
    try {
      const level = await LocalAuthentication.getEnrolledLevelAsync();
      return level !== LocalAuthentication.SecurityLevel.NONE;
    } catch {
      return false;
    }
  }

  /**
   * Prompts the user to authenticate using biometric sensor or device passcode fallback.
   */
  public static async authenticate(
    promptMessage = 'Authorize wallet access with biometrics or device PIN'
  ): Promise<{ success: boolean; error?: string }> {
    try {
      const hasLock = await this.hasScreenLock();
      if (!hasLock) {
        return { success: false, error: this.NO_SCREEN_LOCK_MESSAGE };
      }

      // The microphone must stay off while the prompt is open: starting speech
      // recognition (e.g. after SONORA finishes talking) makes Android close it.
      const release = await VoiceLoop.holdForSystemPrompt();
      let result: LocalAuthentication.LocalAuthenticationResult;
      try {
        result = await LocalAuthentication.authenticateAsync({
          promptMessage,
          cancelLabel: 'Cancel',
          disableDeviceFallback: false, // Allows device PIN/pattern as fallback
        });
      } finally {
        release();
      }

      if (result.success) {
        return { success: true };
      }

      if (result.error === 'user_cancel') {
        return { success: false, error: 'Authentication cancelled by user.' };
      }
      // The phone closed the prompt (another app or system screen took over): not the user
      if (result.error === 'app_cancel' || result.error === 'system_cancel') {
        return {
          success: false,
          error: 'The fingerprint prompt was closed by the phone before you could answer. Please try again.',
        };
      }

      if (result.error === 'not_enrolled' || result.error === 'passcode_not_set') {
        return { success: false, error: this.NO_SCREEN_LOCK_MESSAGE };
      }

      return {
        success: false,
        error: result.warning || 'Authentication failed. Please try again.',
      };
    } catch (err) {
      return {
        success: false,
        error: err instanceof Error ? err.message : 'Biometric verification error.',
      };
    }
  }
}
