import * as SecureStore from 'expo-secure-store';
import { Keypair } from '@stellar/stellar-sdk';
import {
  WalletCreationService,
  WalletExistsError,
} from '../../src/services/wallet/walletCreationService';
import { WalletRestorationService } from '../../src/services/wallet/walletRestorationService';
import { MnemonicService } from '../../src/services/wallet/mnemonicService';
import { ToolDispatcher } from '../../src/services/ai/toolDispatcher';
import { SonoraAIOrchestrator } from '../../src/services/ai/SonoraAIOrchestrator';
import { ProactiveGuidance } from '../../src/services/ai/proactiveGuidance';
import { MnemonicHandoff } from '../../src/services/security/mnemonicHandoff';
import { LocalPreferencesService } from '../../src/services/storage/localStorage';
import { useTransactionStore } from '../../src/store/transactionStore';

const EXISTING_KEY = Keypair.random().publicKey();

function mockExistingWallet(publicKey: string | null) {
  (SecureStore.getItemAsync as jest.Mock).mockImplementation(async (key: string) =>
    key === 'sonora_sec_wallet_public_key' ? publicKey : null
  );
}

describe('Audit fix: an existing wallet is never silently overwritten', () => {
  afterEach(() => {
    (SecureStore.getItemAsync as jest.Mock).mockReset();
    (SecureStore.getItemAsync as jest.Mock).mockResolvedValue(null);
  });

  test('createWallet throws WalletExistsError when a wallet is stored', async () => {
    mockExistingWallet(EXISTING_KEY);
    await expect(WalletCreationService.createWallet()).rejects.toBeInstanceOf(WalletExistsError);
    expect(SecureStore.setItemAsync).not.toHaveBeenCalledWith(
      'sonora_sec_wallet_mnemonic',
      expect.anything(),
      expect.anything()
    );
  });

  test('restoring a DIFFERENT wallet requires explicit replaceExisting', async () => {
    mockExistingWallet(EXISTING_KEY);
    const phrase = MnemonicService.generate24WordMnemonic();
    await expect(WalletRestorationService.restoreFromMnemonic(phrase)).rejects.toBeInstanceOf(
      WalletExistsError
    );
    await expect(
      WalletRestorationService.restoreFromMnemonic(phrase, '', { replaceExisting: true })
    ).resolves.toHaveProperty('publicKey');
  });

  test('the AI createWallet tool refuses when a wallet exists', async () => {
    const res = await ToolDispatcher.executeToolCall(
      { id: 't1', name: 'createWallet', parameters: {} },
      EXISTING_KEY
    );
    expect(res.error).toContain('WALLET_EXISTS');
  });
});

describe('Audit fix: recovery phrase hand-off is one-time and in memory', () => {
  test('consume returns the phrase once', () => {
    MnemonicHandoff.set('alpha beta');
    expect(MnemonicHandoff.consume()).toBe('alpha beta');
    expect(MnemonicHandoff.consume()).toBeNull();
  });
});

describe('Audit fix: voice confirmation is strict', () => {
  const RECIPIENT = Keypair.random().publicKey();
  const SENDER = Keypair.random().publicKey();

  beforeEach(() => {
    const orchestrator = SonoraAIOrchestrator.getInstance();
    orchestrator.getContextManager().reset();
    orchestrator.getContextManager().setAwaitingReview({
      recipient: RECIPIENT,
      amount: '50',
      asset: 'XLM',
    });
  });

  test.each(['yes', 'okay', 'continue', '1', 'first', 'second'])(
    '"%s" during review does NOT open authorization',
    async (phrase) => {
      const orchestrator = SonoraAIOrchestrator.getInstance();
      const navigate = jest.fn();
      orchestrator.setOnNavigate(navigate);
      const res = await orchestrator.processUserInput(phrase, SENDER);
      expect(navigate).not.toHaveBeenCalled();
      expect(orchestrator.getContextManager().getStep()).toBe('awaiting_review');
      expect(res.workflowState).toBe('awaiting_review');
    }
  );

  test('"confirm payment" opens biometric authorization', async () => {
    const orchestrator = SonoraAIOrchestrator.getInstance();
    const navigate = jest.fn();
    orchestrator.setOnNavigate(navigate);
    const res = await orchestrator.processUserInput('confirm payment', SENDER);
    expect(navigate).toHaveBeenCalledWith({
      pathname: '/send/confirm',
      params: { autoAuthorize: '1' },
    });
    expect(res.text).toContain('biometric');
  });

  test('cancelActiveWorkflow clears the draft and any prepared transaction', async () => {
    const orchestrator = SonoraAIOrchestrator.getInstance();
    await orchestrator.cancelActiveWorkflow();
    expect(orchestrator.getContextManager().getStep()).toBe('idle');
    expect(useTransactionStore.getState().currentPreparedTransaction).toBeNull();
  });
});

describe('Audit fix: amounts are spoken clearly', () => {
  test('long balances are rounded for speech', () => {
    expect(ProactiveGuidance.formatAmountForSpeech('9998.9999900', 'XLM')).toBe('about 9999 XLM');
    expect(ProactiveGuidance.formatAmountForSpeech('25.5000000', 'XLM')).toBe('25 point 5 XLM');
    expect(ProactiveGuidance.formatAmountForSpeech('10000.0000000', 'XLM')).toBe('10000 XLM');
  });

  test('payment review uses the exact amount, the address checksum and a first-time warning', () => {
    const recipient = Keypair.random().publicKey();
    const summary = ProactiveGuidance.formatReviewSummary({
      recipient,
      amount: '12.3456789',
      asset: 'XLM',
      isFirstTimeRecipient: true,
    });
    expect(summary).toContain('12 point 3456789 XLM');
    expect(summary).toContain(ProactiveGuidance.formatAddressChecksumForSpeech(recipient));
    expect(summary).toContain('never sent money to this address');
    expect(summary).toContain('confirm payment');
  });
});

describe('Audit fix: preferences persist and the AI can only change allowlisted keys', () => {
  test('arbitrary preference keys are rejected', async () => {
    const res = await ToolDispatcher.executeToolCall({
      id: 'p1',
      name: 'updateUserPreference',
      parameters: { key: 'verified_contacts', value: '[]' },
    });
    expect(res.error).toContain('cannot be changed');
  });

  test('speech rate is validated and stored', async () => {
    const res = await ToolDispatcher.executeToolCall({
      id: 'p2',
      name: 'updateUserPreference',
      parameters: { key: 'speechRate', value: '1.2' },
    });
    expect(res.error).toBeUndefined();
    expect(await LocalPreferencesService.getPreference('speech_rate', 1.0)).toBe(1.2);
  });
});
