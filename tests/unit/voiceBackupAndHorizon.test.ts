import { VoiceBackupService } from '../../src/services/wallet/voiceBackupService';
import { DeviceAuthenticationService } from '../../src/services/security/deviceAuthenticationService';
import { StellarAccountService } from '../../src/services/stellar/stellarAccountService';
import { StellarNetworkConfig } from '../../src/services/stellar/stellarNetworkConfig';
import { Keypair } from '@stellar/stellar-sdk';

describe('VoiceBackupService & Horizon Fetch Fallback', () => {
  afterEach(() => {
    VoiceBackupService.clearPhraseSession();
    VoiceBackupService.clearVerifySession();
    jest.restoreAllMocks();
  });

  test('VoiceBackupService paces 24 words 4 at a time across groups 1..6', async () => {
    jest.spyOn(DeviceAuthenticationService, 'getStatus').mockResolvedValue({
      hasHardware: true,
      isEnrolled: true,
      supportedTypes: ['fingerprint'],
    });
    jest.spyOn(DeviceAuthenticationService, 'authenticate').mockResolvedValue({
      success: true,
    });

    const words = Array.from({ length: 24 }, (_, i) => `word${i + 1}`);
    VoiceBackupService.setPhraseWords(words);

    const startRes = await VoiceBackupService.handlePhraseVoiceCommand(
      'read out the 24 words aloud'
    );
    expect(startRes.handled).toBe(true);
    expect(startRes.speech).toContain('Group 1 of 6');
    expect(startRes.speech).toContain('Word 1: word1');
    expect(startRes.speech).toContain('Word 4: word4');

    const nextRes = await VoiceBackupService.handlePhraseVoiceCommand('next');
    expect(nextRes.handled).toBe(true);
    expect(nextRes.speech).toContain('Group 2 of 6');
    expect(nextRes.speech).toContain('Word 5: word5');

    const repeatRes = await VoiceBackupService.handlePhraseVoiceCommand('repeat');
    expect(repeatRes.handled).toBe(true);
    expect(repeatRes.speech).toContain('Group 2 of 6');
  });

  test('VoiceBackupService handles voice verification answers by option number and direct words', async () => {
    const selected: Record<number, string> = {};
    const onAutoVerify = jest.fn().mockResolvedValue({ success: true });

    VoiceBackupService.registerVerifySession({
      challenge: {
        challengeItems: [
          { index: 3, word: 'special', options: ['apple', 'special', 'river', 'stone'] },
          { index: 9, word: 'family', options: ['family', 'ocean', 'cloud', 'metal'] },
          { index: 18, word: 'embrace', options: ['forest', 'spark', 'embrace', 'shadow'] },
        ],
      },
      onSelectWord: (idx, w) => {
        selected[idx] = w;
      },
      onAutoVerify,
    });

    const r1 = await VoiceBackupService.handleVerifyVoiceCommand('option 2');
    expect(r1.handled).toBe(true);
    expect(selected[3]).toBe('special');
    expect(r1.speech).toContain('Question 2 of 3');

    const r2 = await VoiceBackupService.handleVerifyVoiceCommand('family embrace');
    expect(r2.handled).toBe(true);
    expect(selected[9]).toBe('family');
    expect(selected[18]).toBe('embrace');
    expect(onAutoVerify).toHaveBeenCalledTimes(1);
    expect(r2.navigateTo).toBe('/wallet');
  });

  test('StellarAccountService falls back to direct Horizon fetch if SDK client fails', async () => {
    const pk = Keypair.random().publicKey();
    jest.spyOn(StellarNetworkConfig, 'getHorizonServer').mockReturnValue({
      loadAccount: jest.fn().mockRejectedValue(new Error('AbortSignal.timeout is not a function')),
    } as any);

    const mockFetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        id: pk,
        sequence: '42',
        subentry_count: 0,
        balances: [{ asset_type: 'native', balance: '10000.0000000' }],
        flags: {},
      }),
    });
    const prevFetch = globalThis.fetch;
    globalThis.fetch = mockFetch as any;

    try {
      const info = await StellarAccountService.getAccountInfo(pk);
      expect(info?.accountId).toBe(pk);
      expect(info?.balances[0].balance).toBe('10000.0000000');
      expect(mockFetch).toHaveBeenCalledTimes(1);
    } finally {
      globalThis.fetch = prevFetch;
    }
  });
});
