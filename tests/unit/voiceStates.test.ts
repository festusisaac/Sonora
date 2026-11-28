import { ExpoSpeechRecognitionModule } from 'expo-speech-recognition';
import { VoiceLoop } from '../../src/services/speech/voiceLoop';
import { useAIStore } from '../../src/store/aiStore';

describe('Voice states (Mic off / Mic unavailable)', () => {
  afterEach(async () => {
    (ExpoSpeechRecognitionModule.requestPermissionsAsync as jest.Mock).mockResolvedValue({ granted: true });
    await VoiceLoop.stop();
    useAIStore.getState().setMicStatus('ok');
    useAIStore.getState().setMicPaused(false);
  });

  test('a denied microphone permission switches to "Mic unavailable" and stops retrying', async () => {
    (ExpoSpeechRecognitionModule.requestPermissionsAsync as jest.Mock).mockResolvedValue({ granted: false });
    VoiceLoop.init(async () => {});
    await VoiceLoop.start();
    expect(useAIStore.getState().micStatus).toBe('unavailable');
    expect(VoiceLoop.isStandby()).toBe(false);
    expect(VoiceLoop.isListening()).toBe(false);
  });

  test('stopping the mic shows "Mic off"; talking again clears it', async () => {
    VoiceLoop.init(async () => {});
    await VoiceLoop.start();
    await VoiceLoop.stop();
    expect(useAIStore.getState().micPaused).toBe(true);
    await VoiceLoop.start();
    expect(useAIStore.getState().micPaused).toBe(false);
    expect(useAIStore.getState().micStatus).toBe('ok');
  });
});
