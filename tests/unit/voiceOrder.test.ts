import { AccessibilityInfo } from 'react-native';
import * as Speech from 'expo-speech';
import { createAudioPlayer } from 'expo-audio';
import { TTSService } from '../../src/services/speech/tts';
import { ScreenReaderService } from '../../src/services/accessibility/screenReader';

describe('Voice order: ElevenLabs first, TalkBack as fallback', () => {
  const realFetch = global.fetch;

  afterEach(() => {
    global.fetch = realFetch;
    ScreenReaderService.__setEnabledForTests(false);
    jest.restoreAllMocks();
    (TTSService as unknown as { isGatewayTTSAvailable: boolean | null }).isGatewayTTSAvailable = null;
  });

  test('with TalkBack on, ElevenLabs is still tried first', async () => {
    ScreenReaderService.__setEnabledForTests(true);
    global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ configured: true }) }) as never;
    (createAudioPlayer as jest.Mock).mockClear();
    void TTSService.speak('Hello from SONORA');
    await new Promise((r) => setTimeout(r, 20));
    expect(createAudioPlayer).toHaveBeenCalled();
    await TTSService.stop();
  });

  test('with TalkBack on and ElevenLabs unavailable, TalkBack speaks (not the phone voice)', async () => {
    ScreenReaderService.__setEnabledForTests(true);
    global.fetch = jest.fn().mockRejectedValue(new Error('offline')) as never;
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
    (Speech.speak as jest.Mock).mockClear();
    void TTSService.speak('Fallback through TalkBack');
    await new Promise((r) => setTimeout(r, 20));
    expect(announce).toHaveBeenCalledWith('Fallback through TalkBack');
    expect(Speech.speak).not.toHaveBeenCalled();
    await TTSService.stop();
  });

  test('without TalkBack and ElevenLabs unavailable, the phone voice speaks', async () => {
    global.fetch = jest.fn().mockRejectedValue(new Error('offline')) as never;
    (Speech.speak as jest.Mock).mockClear();
    await TTSService.speak('Fallback through the phone voice');
    expect(Speech.speak).toHaveBeenCalled();
  });
});

describe('A slow voice check never switches to the fallback voice', () => {
  const realFetch = global.fetch;
  afterEach(() => {
    global.fetch = realFetch;
    jest.useRealTimers();
    (TTSService as unknown as { isGatewayTTSAvailable: boolean | null }).isGatewayTTSAvailable = null;
  });

  test('when the status check times out, ElevenLabs is still tried', async () => {
    jest.useFakeTimers();
    // A gateway that answers too slowly: the request only ends when aborted
    global.fetch = jest.fn(
      (_url: string, init?: { signal?: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        })
    ) as never;
    (createAudioPlayer as jest.Mock).mockClear();
    void TTSService.speak('Slow network hello');
    await jest.advanceTimersByTimeAsync(4100);
    expect(createAudioPlayer).toHaveBeenCalled();
    await TTSService.stop();
  });
});
