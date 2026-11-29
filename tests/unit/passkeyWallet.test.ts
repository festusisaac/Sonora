import * as Passkeys from 'react-native-passkeys';
import * as SecureStore from 'expo-secure-store';
import { validateMnemonic } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import {
  PasskeyWalletService,
  PasskeyWalletError,
  prfToMnemonic,
} from '../../src/services/wallet/passkeyWalletService';
import { ToolDispatcher } from '../../src/services/ai/toolDispatcher';

function b64url(bytes: Uint8Array): string {
  let bin = '';
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return globalThis.btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

const PRF_SECRET = b64url(new Uint8Array(32).map((_, i) => (i * 7 + 3) % 256));

describe('Passkey wallets — no words to remember', () => {
  afterEach(() => {
    jest.clearAllMocks();
    (Passkeys.isSupported as jest.Mock).mockReturnValue(false);
    (SecureStore.getItemAsync as jest.Mock).mockResolvedValue(null);
  });

  test('the passkey secret always produces the same valid 24-word wallet', () => {
    const a = prfToMnemonic(PRF_SECRET);
    const b = prfToMnemonic(PRF_SECRET);
    expect(a).toBe(b);
    expect(a.split(' ')).toHaveLength(24);
    expect(validateMnemonic(a, wordlist)).toBe(true);
  });

  test('creating on one phone and restoring on another gives the same address', async () => {
    (Passkeys.create as jest.Mock).mockResolvedValue({
      id: 'cred-1',
      clientExtensionResults: { prf: { enabled: true, results: { first: PRF_SECRET } } },
    });
    const created = await PasskeyWalletService.createWallet();

    (Passkeys.get as jest.Mock).mockResolvedValue({
      id: 'cred-1',
      clientExtensionResults: { prf: { results: { first: PRF_SECRET } } },
    });
    const restored = await PasskeyWalletService.restoreWallet({ replaceExisting: true });
    expect(restored.publicKey).toBe(created.publicKey);
    expect(SecureStore.setItemAsync).toHaveBeenCalledWith(
      'sonora_sec_wallet_recovery_method',
      'passkey',
      expect.anything()
    );
  });

  test('when the phone only returns the secret on sign-in, SONORA asks once more', async () => {
    (Passkeys.create as jest.Mock).mockResolvedValue({ id: 'cred-2', clientExtensionResults: { prf: { enabled: true } } });
    (Passkeys.get as jest.Mock).mockResolvedValue({
      id: 'cred-2',
      clientExtensionResults: { prf: { results: { first: PRF_SECRET } } },
    });
    await expect(PasskeyWalletService.createWallet()).resolves.toHaveProperty('publicKey');
    expect(Passkeys.get).toHaveBeenCalledTimes(1);
  });

  test('cancelling and unsupported phones give clear, spoken-friendly errors', async () => {
    (Passkeys.create as jest.Mock).mockResolvedValue(null);
    await expect(PasskeyWalletService.createWallet()).rejects.toMatchObject({ code: 'cancelled' });

    (Passkeys.create as jest.Mock).mockResolvedValue({ id: 'x', clientExtensionResults: { prf: { enabled: false } } });
    const err = await PasskeyWalletService.createWallet().catch((e) => e);
    expect(err).toBeInstanceOf(PasskeyWalletError);
    expect(err.code).toBe('unsupported');
  });

  test('"create a wallet" by voice opens passkey setup instead of making a 24-word wallet', async () => {
    (Passkeys.isSupported as jest.Mock).mockReturnValue(true);
    const res = await ToolDispatcher.executeToolCall({ id: 'c', name: 'createWallet', parameters: {} }, null);
    expect(res.result).toEqual({ success: true, action: 'OPEN_PASSKEY_SETUP' });
  });
});
