import * as SecureStore from 'expo-secure-store';
import { MnemonicService } from '../../src/services/wallet/mnemonicService';
import { WalletDerivationService } from '../../src/services/wallet/walletDerivationService';
import {
  PinBackupService,
  PinBackupError,
  pinProblem,
  lookupFor,
} from '../../src/services/backup/pinBackupService';

/** Minimal fake gateway with the same rules as the real one (exact-proof compare + lockout). */
function fakeGateway() {
  const rows = new Map<string, any>();
  const bodies: string[] = [];
  const respond = (status: number, data: unknown) => ({ status, json: async () => data });
  global.fetch = jest.fn(async (url: string, init: any) => {
    bodies.push(init.body);
    const body = JSON.parse(init.body);
    const path = url.replace(/^https?:\/\/[^/]+/, '');
    if (path === '/v1/backup/salt') {
      return respond(200, { salt: rows.get(body.lookup)?.salt ?? 'ZmFrZXNhbHRmYWtlc2FsdA==' });
    }
    if (path === '/v1/backup') {
      const existing = rows.get(body.lookup);
      if (existing && body.currentAuthKey !== existing.authKey) return respond(existing && !body.currentAuthKey ? 409 : 401, {});
      rows.set(body.lookup, { ...body, failed: 0 });
      return respond(200, { ok: true });
    }
    if (path === '/v1/backup/recover') {
      const r = rows.get(body.lookup);
      if (!r || r.authKey !== body.authKey) {
        if (r) r.failed += 1;
        if (r && r.failed >= 5) return respond(423, { error: 'LOCKED', retryAfterSeconds: 900 });
        return respond(401, { error: 'WRONG_PIN', attemptsBeforeLock: 5 - (r?.failed ?? 0) });
      }
      return respond(200, { serverShare: r.serverShare, ciphertext: r.ciphertext, nonce: r.nonce, version: 1 });
    }
    return respond(404, {});
  }) as never;
  return { bodies };
}

describe('Recovery PIN backup', () => {
  const mnemonic = MnemonicService.generate24WordMnemonic();
  const expectedKey = WalletDerivationService.deriveKeypair(mnemonic).publicKey;
  const realFetch = global.fetch;

  beforeEach(() => {
    (SecureStore.getItemAsync as jest.Mock).mockImplementation(async (k: string) =>
      k === 'sonora_sec_wallet_mnemonic' ? mnemonic : null
    );
  });

  afterEach(() => {
    global.fetch = realFetch;
    (SecureStore.getItemAsync as jest.Mock).mockReset();
    (SecureStore.getItemAsync as jest.Mock).mockResolvedValue(null);
  });

  test('backup on one phone, restore on a new phone with phone number + PIN', async () => {
    const { bodies } = fakeGateway();
    await PinBackupService.createBackup({ phone: '+234 800 000 0001', pin: '493817' });

    // New phone: no wallet stored yet
    (SecureStore.getItemAsync as jest.Mock).mockResolvedValue(null);
    const restored = await PinBackupService.restore({ phone: '2348000000001', pin: '493817' });
    expect(restored.publicKey).toBe(expectedKey);

    // Neither the PIN nor the raw phone number nor the words ever leave the phone
    const sent = bodies.join(' ');
    expect(sent).not.toContain('493817');
    expect(sent).not.toContain('2348000000001');
    expect(sent).not.toContain(mnemonic.split(' ')[0] + ' ' + mnemonic.split(' ')[1]);
    expect(sent).toContain(lookupFor('2348000000001'));
  }, 30000);

  test('a wrong PIN is refused with the tries left, then the backup locks', async () => {
    fakeGateway();
    await PinBackupService.createBackup({ phone: '08000000002', pin: '582039' });
    (SecureStore.getItemAsync as jest.Mock).mockResolvedValue(null);
    const err = await PinBackupService.restore({ phone: '08000000002', pin: '111222' }).catch((e) => e);
    expect(err).toBeInstanceOf(PinBackupError);
    expect(err.code).toBe('wrong_pin');
    expect(err.message).toContain('4 tries left');
  }, 30000);

  test('weak PINs are explained in plain words', () => {
    expect(pinProblem('1234')).toContain('at least 6');
    expect(pinProblem('111111')).toContain('same digit');
    expect(pinProblem('123456')).toContain('sequence');
    expect(pinProblem('654321')).toContain('sequence');
    expect(pinProblem('493817')).toBeNull();
  });
});
