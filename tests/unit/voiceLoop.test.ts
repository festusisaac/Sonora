import { ExpoSpeechRecognitionModule } from 'expo-speech-recognition';
import * as LocalAuthentication from 'expo-local-authentication';
import { VoiceLoop } from '../../src/services/speech/voiceLoop';
import { DeviceAuthenticationService } from '../../src/services/security/deviceAuthenticationService';

type Listener = (event?: unknown) => void;

describe('VoiceLoop standby listening', () => {
  const listeners: Record<string, Listener> = {};

  beforeEach(() => {
    jest.useFakeTimers();
    (ExpoSpeechRecognitionModule.addListener as jest.Mock).mockImplementation(
      (name: string, cb: Listener) => {
        listeners[name] = cb;
        return { remove: jest.fn() };
      }
    );
    (ExpoSpeechRecognitionModule.start as jest.Mock).mockClear();
    VoiceLoop.init(async () => {});
  });

  afterEach(async () => {
    await VoiceLoop.stop();
    jest.useRealTimers();
  });

  test('reopens the microphone when Android ends the session on its own', async () => {
    await VoiceLoop.start();
    expect(ExpoSpeechRecognitionModule.start).toHaveBeenCalledTimes(1);

    listeners.end?.();
    expect(VoiceLoop.isListening()).toBe(false);

    await jest.advanceTimersByTimeAsync(500);
    expect(ExpoSpeechRecognitionModule.start).toHaveBeenCalledTimes(2);
    expect(VoiceLoop.isListening()).toBe(true);
  });

  test('stops retrying after repeated recognition errors', async () => {
    await VoiceLoop.start();
    for (let i = 0; i < 3; i++) {
      listeners.error?.({ error: 'network', message: 'network error' });
      await jest.advanceTimersByTimeAsync(1600);
    }
    expect(VoiceLoop.isStandby()).toBe(false);
    expect(VoiceLoop.isListening()).toBe(false);
  });

  // Regression: SONORA finished talking while the fingerprint prompt was open, the mic
  // reopened, and Android closed the prompt ("Authentication cancelled by user").
  test('keeps the microphone off while a fingerprint prompt is open, then resumes', async () => {
    await VoiceLoop.start();
    expect(ExpoSpeechRecognitionModule.start).toHaveBeenCalledTimes(1);

    const release = await VoiceLoop.holdForSystemPrompt();
    expect(VoiceLoop.isListening()).toBe(false);

    // Anything that would normally reopen the mic (speech ending, recognizer ending)
    listeners.end?.();
    await jest.advanceTimersByTimeAsync(2000);
    expect(ExpoSpeechRecognitionModule.start).toHaveBeenCalledTimes(1);

    release();
    await jest.advanceTimersByTimeAsync(500);
    expect(ExpoSpeechRecognitionModule.start).toHaveBeenCalledTimes(2);
    expect(VoiceLoop.isListening()).toBe(true);
  });

  test('the fingerprint prompt holds the mic, and a phone-side cancel is not blamed on the user', async () => {
    jest.spyOn(LocalAuthentication, 'hasHardwareAsync').mockResolvedValue(true);
    jest.spyOn(LocalAuthentication, 'isEnrolledAsync').mockResolvedValue(true);
    jest.spyOn(LocalAuthentication, 'getEnrolledLevelAsync').mockResolvedValue(
      LocalAuthentication.SecurityLevel.BIOMETRIC_STRONG
    );
    let heldDuringPrompt = false;
    jest.spyOn(LocalAuthentication, 'authenticateAsync').mockImplementation(async () => {
      heldDuringPrompt = VoiceLoop.isHeld();
      return { success: false, error: 'system_cancel' } as LocalAuthentication.LocalAuthenticationResult;
    });

    const res = await DeviceAuthenticationService.authenticate('Approve payment');
    expect(heldDuringPrompt).toBe(true);
    expect(VoiceLoop.isHeld()).toBe(false);
    expect(res.success).toBe(false);
    expect(res.error).not.toContain('cancelled by user');
    jest.restoreAllMocks();
  });
});
