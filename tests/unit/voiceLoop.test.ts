import { ExpoSpeechRecognitionModule } from 'expo-speech-recognition';
import { VoiceLoop } from '../../src/services/speech/voiceLoop';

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
});
