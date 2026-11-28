import { Keypair } from '@stellar/stellar-sdk';
import { ExpoSpeechRecognitionModule } from 'expo-speech-recognition';
import { SonoraAIOrchestrator } from '../../src/services/ai/SonoraAIOrchestrator';
import { ToolDispatcher } from '../../src/services/ai/toolDispatcher';
import { IntentResolver } from '../../src/services/ai/intentResolver';
import { VoicePrefs } from '../../src/services/preferences/voicePreferences';
import { VoiceLoop } from '../../src/services/speech/voiceLoop';
import { useAppLockStore } from '../../src/store/appLockStore';
import { useAIStore } from '../../src/store/aiStore';
import * as Speech from 'expo-speech';

const PK = Keypair.random().publicKey();

function mockBalance() {
  jest.spyOn(ToolDispatcher, 'executeToolCall').mockResolvedValue({
    toolCallId: 'x',
    name: 'getBalances',
    result: { nativeBalance: '9998.9999900', availableNativeBalance: '9997.9999900', assetBalances: [] },
  });
}

describe('Speak money aloud (Settings)', () => {
  afterEach(() => {
    jest.restoreAllMocks();
    VoicePrefs.__reset();
  });

  test('"always" reads the balance', async () => {
    mockBalance();
    const res = await SonoraAIOrchestrator.getInstance().processUserInput('check my balance', PK);
    expect(res.text).toContain('about 9999 XLM');
  });

  test('"ask" asks first; "read aloud" then reads it', async () => {
    await VoicePrefs.set('speakMoney', 'ask');
    mockBalance();
    const o = SonoraAIOrchestrator.getInstance();
    const q = await o.processUserInput('check my balance', PK);
    expect(q.text).toContain('Someone nearby might hear this');
    expect(q.suggestedQuickReplies).toEqual(['Read aloud', 'Screen only']);
    const a = await o.processUserInput('Read aloud', PK);
    expect(a.text).toContain('about 9999 XLM');
  });

  test('"screen only" shows the amount without speaking it', async () => {
    await VoicePrefs.set('speakMoney', 'screen');
    mockBalance();
    (Speech.speak as jest.Mock).mockClear();
    const res = await SonoraAIOrchestrator.getInstance().processUserInput('check my balance', PK);
    expect(useAIStore.getState().lastSpokenMessage).toContain('about 9999 XLM');
    const spoken = (Speech.speak as jest.Mock).mock.calls.map((c) => c[0]).join(' ');
    expect(spoken).not.toContain('9999');
    expect(res.text).toContain('9999');
  });
});

describe('Continuous conversation (Settings)', () => {
  afterEach(async () => {
    await VoiceLoop.stop();
    VoicePrefs.__reset();
  });

  test('on: standby listening', async () => {
    VoiceLoop.init(async () => {});
    await VoiceLoop.start();
    expect(VoiceLoop.isStandby()).toBe(true);
  });

  test('off: push-to-talk', async () => {
    await VoicePrefs.set('continuousListening', false);
    VoiceLoop.init(async () => {});
    await VoiceLoop.start();
    expect(VoiceLoop.isStandby()).toBe(false);
    expect(ExpoSpeechRecognitionModule.start).toHaveBeenCalled();
  });
});

describe('App lock', () => {
  test('a saved wallet opens locked; unlock clears it', () => {
    useAppLockStore.getState().decide(true);
    expect(useAppLockStore.getState().locked).toBe(true);
    useAppLockStore.getState().unlock();
    expect(useAppLockStore.getState().locked).toBe(false);
    useAppLockStore.getState().decide(false);
    expect(useAppLockStore.getState().locked).toBe(false);
  });
});

describe('Onboarding voice', () => {
  test('"restore my wallet" opens the restore screen', () => {
    const r = IntentResolver.resolve('restore my wallet');
    expect(r.intent).toBe('navigate');
    expect(r.entities.screen).toBe('restore');
  });
});
