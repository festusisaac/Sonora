import { Federation } from '@stellar/stellar-sdk';
import { validateStellarAddress } from './validation';

export interface ResolvedRecipient {
  address: string;
  federationAddress?: string;
  memo?: string;
  memoType?: 'text' | 'id' | 'hash';
}

/**
 * Stellar Federation (SEP-0002) resolution.
 *
 * Lets users dictate a short human-readable address such as `amina*example.com`
 * instead of a 56-character G-address — a large accessibility win for voice users.
 */
export class StellarFederationService {
  private static readonly FEDERATION_PATTERN = /^[^*\s]+\*[^*\s]+\.[^*\s]+$/;

  public static isFederationAddress(value: string): boolean {
    return this.FEDERATION_PATTERN.test(value.trim());
  }

  /**
   * Normalizes speech-transcribed federation addresses ("amina star example dot com").
   */
  public static normalizeSpoken(value: string): string {
    return value
      .trim()
      .toLowerCase()
      .replace(/\s+(star|asterisk)\s+/g, '*')
      .replace(/\s+dot\s+/g, '.')
      .replace(/\s+/g, '');
  }

  public static async resolve(value: string): Promise<ResolvedRecipient> {
    const candidate = value.includes('*') ? value.trim() : this.normalizeSpoken(value);
    if (!this.isFederationAddress(candidate)) {
      throw new Error(`"${value}" is not a valid federation address (name*domain.com).`);
    }

    let record: Awaited<ReturnType<typeof Federation.Server.resolve>>;
    try {
      record = await Federation.Server.resolve(candidate);
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'lookup failed';
      throw new Error(`Could not resolve federation address ${candidate}: ${detail}`);
    }

    const validation = validateStellarAddress(record.account_id);
    if (!validation.isValid) {
      throw new Error(`Federation server returned an invalid Stellar address for ${candidate}.`);
    }

    const memoType = record.memo_type as ResolvedRecipient['memoType'] | undefined;
    return {
      address: record.account_id,
      federationAddress: candidate,
      memo: record.memo ? String(record.memo) : undefined,
      memoType: memoType && ['text', 'id', 'hash'].includes(memoType) ? memoType : undefined,
    };
  }
}
