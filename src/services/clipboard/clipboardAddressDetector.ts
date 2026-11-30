import * as Clipboard from 'expo-clipboard';
import { sha256 } from '@noble/hashes/sha2.js';
import { parsePaymentQr, ScannedPaymentRequest } from '../stellar/sep7';
import { validateStellarAddress } from '../stellar/validation';
import { LocalPreferencesService } from '../storage/localStorage';

/**
 * Finds a Stellar payment destination the user copied in another app
 * (WhatsApp, email, a website) so SONORA can offer to pay it.
 *
 * SAFETY:
 * - Only a checksum-valid G-address, a federation address (name*domain.com) or a
 *   SEP-7 payment link counts. Text with two different addresses is ignored: SONORA
 *   never guesses which one was meant.
 * - Detecting an address only OFFERS a payment. The normal review (exact amount and
 *   the address's last characters read aloud) and fingerprint authorization still apply.
 * - Each copied address is offered once. Only a hash of it is remembered, never the address.
 * - The clipboard is read only when SONORA is opened, never in the background.
 */
export type ClipboardPaymentCandidate = ScannedPaymentRequest & { source: 'clipboard' };

const OFFERED_KEY = 'clipboard_last_offered_hash';
const G_ADDRESS = /\bG[A-Z2-7]{55}\b/g;
const SEP7_LINK = /web\+stellar:pay\?[^\s"'<>]+/i;
const FEDERATION = /^[^*\s@]+\*[^*\s]+\.[^*\s]+$/;
/** Ignore huge clipboard contents (documents, logs): addresses are short. */
const MAX_LENGTH = 2000;

function hashOf(text: string): string {
  const bytes = sha256(new TextEncoder().encode(`sonora-clipboard-v1:${text}`));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Pulls one payment destination out of copied text, or null. Pure: easy to test. */
export function extractPaymentCandidate(raw: string): ClipboardPaymentCandidate | null {
  const text = (raw || '').trim();
  if (!text || text.length > MAX_LENGTH) return null;

  // 1. A SEP-7 payment link, possibly inside a longer message
  const link = text.match(SEP7_LINK);
  if (link) {
    try {
      return { ...parsePaymentQr(link[0]), source: 'clipboard' };
    } catch {
      return null; // A broken or unsupported link is never "fixed" by guessing
    }
  }

  // 2. A federation address on its own (name*domain.com)
  if (FEDERATION.test(text)) {
    return { destination: text, isFederation: true, assetCode: 'XLM', source: 'clipboard' };
  }

  // 3. Exactly one valid G-address, alone or inside a message ("my address is G…")
  const found = Array.from(new Set(text.match(G_ADDRESS) ?? []));
  const valid = found.filter((a) => validateStellarAddress(a).isValid);
  if (valid.length !== 1) return null;
  return { destination: valid[0], isFederation: false, assetCode: 'XLM', source: 'clipboard' };
}

export class ClipboardAddressDetector {
  /**
   * Returns a payment candidate from the clipboard that has not been offered before,
   * or null. Never throws.
   */
  public static async check(ownPublicKey: string | null): Promise<ClipboardPaymentCandidate | null> {
    try {
      // Cheap check first: avoids reading (and the OS "pasted" notice) when there is no text
      if (!(await Clipboard.hasStringAsync())) return null;
      const text = await Clipboard.getStringAsync();
      const candidate = extractPaymentCandidate(text);
      if (!candidate) return null;
      if (ownPublicKey && candidate.destination === ownPublicKey) return null;

      const fingerprint = hashOf(candidate.destination + '|' + (candidate.amount ?? '') + '|' + (candidate.memo ?? ''));
      const last = await LocalPreferencesService.getPreference<string>(OFFERED_KEY, '');
      if (last === fingerprint) return null;
      await LocalPreferencesService.setPreference(OFFERED_KEY, fingerprint);
      return candidate;
    } catch {
      return null;
    }
  }
}
