import { validateStellarAddress } from './validation';
import { ENV } from '../../config/env';

export interface ScannedPaymentRequest {
  destination: string;
  /** True when the destination is a federation address that still needs resolving. */
  isFederation: boolean;
  amount?: string;
  assetCode: 'XLM' | 'USDC';
  memo?: string;
  memoType?: 'text' | 'id' | 'hash';
}

const FEDERATION_PATTERN = /^[^*\s]+\*[^*\s]+\.[^*\s]+$/;

/**
 * Parses what a QR code contains into a payment request.
 *
 * Supported:
 * - SEP-0007 `web+stellar:pay?destination=G...&amount=..&asset_code=..&asset_issuer=..&memo=..`
 * - `stellar:G...` (SONORA's own receive QR)
 * - A bare G-address
 * - A federation address (name*domain.com)
 */
export function parsePaymentQr(raw: string): ScannedPaymentRequest {
  const value = (raw || '').trim();
  if (!value) throw new Error('The QR code is empty.');

  if (/^web\+stellar:pay\?/i.test(value)) {
    const query = value.slice(value.indexOf('?') + 1);
    const params = new Map<string, string>();
    for (const pair of query.split('&')) {
      if (!pair) continue;
      const eq = pair.indexOf('=');
      const key = decodeURIComponent((eq === -1 ? pair : pair.slice(0, eq)).replace(/\+/g, ' '));
      const val = eq === -1 ? '' : decodeURIComponent(pair.slice(eq + 1).replace(/\+/g, ' '));
      params.set(key.toLowerCase(), val);
    }

    const destination = (params.get('destination') || '').trim();
    const isFederation = FEDERATION_PATTERN.test(destination);
    if (!isFederation && !validateStellarAddress(destination).isValid) {
      throw new Error('This payment QR code does not contain a valid Stellar address.');
    }

    const amount = params.get('amount')?.trim() || undefined;
    if (amount && !/^\d+(\.\d{1,7})?$/.test(amount)) {
      throw new Error('This payment QR code contains an invalid amount.');
    }

    const code = (params.get('asset_code') || 'XLM').toUpperCase();
    let assetCode: 'XLM' | 'USDC' = 'XLM';
    if (code === 'USDC') {
      const issuer = params.get('asset_issuer');
      if (issuer && issuer !== ENV.usdcIssuer) {
        throw new Error('This QR code asks for a USDC token from an unknown issuer. SONORA will not use it.');
      }
      assetCode = 'USDC';
    } else if (code !== 'XLM' && code !== 'NATIVE') {
      throw new Error(`This QR code asks for ${code}, which SONORA does not support yet.`);
    }

    const rawMemoType = (params.get('memo_type') || 'MEMO_TEXT').toUpperCase();
    const memoType: ScannedPaymentRequest['memoType'] =
      rawMemoType === 'MEMO_ID' ? 'id' : rawMemoType === 'MEMO_HASH' ? 'hash' : 'text';

    return {
      destination,
      isFederation,
      amount,
      assetCode,
      memo: params.get('memo') || undefined,
      memoType: params.get('memo') ? memoType : undefined,
    };
  }

  const stripped = value.replace(/^stellar:/i, '').trim();
  if (validateStellarAddress(stripped).isValid) {
    return { destination: stripped, isFederation: false, assetCode: 'XLM' };
  }
  if (FEDERATION_PATTERN.test(stripped)) {
    return { destination: stripped, isFederation: true, assetCode: 'XLM' };
  }

  throw new Error('This QR code is not a Stellar address or payment request.');
}
