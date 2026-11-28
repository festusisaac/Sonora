import { Keypair } from '@stellar/stellar-sdk';
import { parsePaymentQr } from '../../src/services/stellar/sep7';
import { StellarFederationService } from '../../src/services/stellar/stellarFederationService';
import { ENV } from '../../src/config/env';

describe('SEP-7 QR parsing', () => {
  const dest = Keypair.random().publicKey();

  test('parses a bare G-address and the stellar: prefix', () => {
    expect(parsePaymentQr(dest)).toEqual({ destination: dest, isFederation: false, assetCode: 'XLM' });
    expect(parsePaymentQr(`stellar:${dest}`).destination).toBe(dest);
  });

  test('parses a full web+stellar:pay request with USDC and memo', () => {
    const uri = `web+stellar:pay?destination=${dest}&amount=12.5&asset_code=USDC&asset_issuer=${ENV.usdcIssuer}&memo=rent%20june&memo_type=MEMO_TEXT`;
    const res = parsePaymentQr(uri);
    expect(res.destination).toBe(dest);
    expect(res.amount).toBe('12.5');
    expect(res.assetCode).toBe('USDC');
    expect(res.memo).toBe('rent june');
    expect(res.memoType).toBe('text');
  });

  test('rejects USDC from an unknown issuer', () => {
    const fakeIssuer = Keypair.random().publicKey();
    expect(() =>
      parsePaymentQr(`web+stellar:pay?destination=${dest}&asset_code=USDC&asset_issuer=${fakeIssuer}`)
    ).toThrow(/unknown issuer/);
  });

  test('rejects unsupported assets, invalid amounts and junk', () => {
    expect(() => parsePaymentQr(`web+stellar:pay?destination=${dest}&asset_code=BTC`)).toThrow(/does not support/);
    expect(() => parsePaymentQr(`web+stellar:pay?destination=${dest}&amount=abc`)).toThrow(/invalid amount/);
    expect(() => parsePaymentQr('https://example.com')).toThrow();
    expect(() => parsePaymentQr('')).toThrow();
  });

  test('recognizes federation addresses', () => {
    const res = parsePaymentQr('amina*example.com');
    expect(res.isFederation).toBe(true);
  });
});

describe('Federation address helpers', () => {
  test('detects federation addresses', () => {
    expect(StellarFederationService.isFederationAddress('amina*example.com')).toBe(true);
    expect(StellarFederationService.isFederationAddress('Amina')).toBe(false);
    expect(StellarFederationService.isFederationAddress('GABC')).toBe(false);
  });

  test('normalizes spoken federation addresses', () => {
    expect(StellarFederationService.normalizeSpoken('Amina star example dot com')).toBe('amina*example.com');
  });
});
