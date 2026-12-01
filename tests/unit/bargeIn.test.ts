import { ExpoSpeechRecognitionModule } from 'expo-speech-recognition';
import { removeEcho, shouldInterrupt } from '../../src/services/speech/bargeIn';
import { VoiceLoop } from '../../src/services/speech/voiceLoop';
import { TTSService } from '../../src/services/speech/tts';
import { VoicePrefs } from '../../src/services/preferences/voicePreferences';

const SAYING = 'Your balance is ten thousand lumens. Say send money, or say cancel to stop.';
const speaking = { spokenTexts: [SAYING], stillSpeaking: true };
const justStopped = { spokenTexts: [SAYING], stillSpeaking: false };

describe('Telling the user apart from SONORA\'s echo', () => {
  test('SONORA\'s own words are ignored', () => {
    expect(removeEcho('your balance is ten thousand', speaking)).toBeNull();
    expect(removeEcho('Balance is ten thousand lumens.', justStopped)).toBeNull();
    expect(removeEcho('lumens', speaking)).toBeNull();
  });

  test('the user\'s words are kept, with her echo cut off the front', () => {
    expect(removeEcho('check my history', speaking)).toBe('check my history');
    expect(removeEcho('ten thousand lumens check my history', speaking)).toBe('check my history');
    expect(removeEcho('send 5 to amina', speaking)).toBe('send 5 to amina');
  });

  test('a one-word answer right after she stops is the user\'s', () => {
    expect(removeEcho('send', justStopped)).toBe('send');
    expect(removeEcho('yes', justStopped)).toBe('yes');
  });

  test('stop words always stop her, but her own "cancel" never cancels anything', () => {
    expect(removeEcho('stop', speaking)).toBe('stop');
    expect(removeEcho('cancel', speaking)).toBe('stop');
    expect(removeEcho('cancel', justStopped)).toBe('cancel');
    expect(removeEcho('wait', speaking)).toBe('wait');
  });

  test('she is cut off only by a clear stop word, never by her echo', () => {
    expect(shouldInterrupt('stop', speaking)).toBe(true);
    expect(shouldInterrupt('hold on', speaking)).toBe(true);
    expect(shouldInterrupt('wait a minute', speaking)).toBe(true);
    // Her own spelled-out address, misheard, must not cut her off
    expect(shouldInterrupt('gee a you bee ending in kay are age', speaking)).toBe(false);
    expect(shouldInterrupt('check my', speaking)).toBe(false);
    expect(shouldInterrupt('your balance is', speaking)).toBe(false);
    expect(shouldInterrupt('check', speaking)).toBe(false);
  });
});

describe('Talking over SONORA', () => {
  type Listener = (event?: unknown) => void;
  const listeners: Record<string, Listener> = {};
  const phrases: [string, unknown][] = [];
  let talking = false;
  const emitStart = (text: string) => {
    talking = true;
    (TTSService as unknown as { emitStart(t: string): void }).emitStart(text);
  };
  // What TTSService does when speech finishes or is stopped
  const endSpeech = () => {
    talking = false;
    (TTSService as unknown as { emitEnd(r: string): void }).emitEnd('stopped');
  };
  const result = (transcript: string, isFinal = true) =>
    listeners.result?.({ isFinal, results: [{ transcript }] });

  beforeEach(async () => {
    jest.useFakeTimers();
    VoicePrefs.__reset();
    await VoicePrefs.set('interruptByVoice', true);
    talking = false;
    phrases.length = 0;
    (ExpoSpeechRecognitionModule.addListener as jest.Mock).mockImplementation((name: string, cb: Listener) => {
      listeners[name] = cb;
      return { remove: jest.fn() };
    });
    (ExpoSpeechRecognitionModule.stop as jest.Mock).mockClear();
    jest.spyOn(TTSService, 'isActive').mockImplementation(() => talking);
    jest.spyOn(TTSService, 'stop').mockImplementation(async () => {
      talking = false;
    });
    VoiceLoop.init(async (p, meta) => {
      phrases.push([p, meta]);
    });
    await VoiceLoop.start();
  });

  afterEach(async () => {
    await VoiceLoop.stop();
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  test('the microphone stays open while she speaks', () => {
    emitStart(SAYING);
    expect(VoiceLoop.isListening()).toBe(true);
    expect(ExpoSpeechRecognitionModule.stop).not.toHaveBeenCalled();
  });

  test('her echo is ignored and does not stop her', async () => {
    emitStart(SAYING);
    result('your balance is ten', false);
    await result('your balance is ten thousand lumens');
    expect(TTSService.stop).not.toHaveBeenCalled();
    expect(phrases).toHaveLength(0);
  });

  test('talking over her stops her at once, and the mic restarts clean for the request', async () => {
    (ExpoSpeechRecognitionModule.start as jest.Mock).mockClear();
    emitStart(SAYING);
    result('wait', false);
    await jest.advanceTimersByTimeAsync(10);
    expect(TTSService.stop).toHaveBeenCalled();
    endSpeech();
    await jest.advanceTimersByTimeAsync(500);
    expect(ExpoSpeechRecognitionModule.start).toHaveBeenCalledTimes(1); // fresh session
    // Words heard over her voice are not acted on; the clean repeat is
    result('send 30 excellent to amina');
    await jest.advanceTimersByTimeAsync(10);
    expect(phrases).toEqual([['send 30 XLM to amina', { bargeIn: true }]]);
  });

  test('her misheard echo neither cuts her off nor counts as a request', async () => {
    emitStart(SAYING);
    result('payment review gee a you bee', false);
    result('lumens send moaning to a mina');
    await jest.advanceTimersByTimeAsync(10);
    expect(TTSService.stop).not.toHaveBeenCalled();
    expect(phrases).toHaveLength(0);
  });

  test('"Interrupt by talking" is off by default (the mic pauses while she speaks)', async () => {
    VoicePrefs.__reset();
    expect(VoicePrefs.get().interruptByVoice).toBe(false);
    emitStart(SAYING);
    expect(VoiceLoop.isListening()).toBe(false);
  });

  // Regression: the review ends with "say confirm payment"; the user's "confirm payment"
  // right after was thrown away as her echo, and her echo made her re-read the review
  test('after she finishes, the mic restarts clean and "confirm payment" is heard', async () => {
    const REVIEW = 'Payment review: 30 XLM to Amina. To hear the details again, say repeat. Say confirm payment, or say cancel.';
    (ExpoSpeechRecognitionModule.start as jest.Mock).mockClear();
    emitStart(REVIEW);
    endSpeech();
    // Her echo arriving late from the old session is gone with that session
    await jest.advanceTimersByTimeAsync(500);
    expect(ExpoSpeechRecognitionModule.start).toHaveBeenCalledTimes(1);
    result('confirm payment');
    await jest.advanceTimersByTimeAsync(10);
    expect(phrases.map((p) => p[0])).toEqual(['confirm payment']);
  });

  test('with "Interrupt by talking" off, the microphone pauses while she speaks', async () => {
    await VoicePrefs.set('interruptByVoice', false);
    emitStart(SAYING);
    expect(ExpoSpeechRecognitionModule.stop).toHaveBeenCalled();
    expect(VoiceLoop.isListening()).toBe(false);
  });
});
