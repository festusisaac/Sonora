import * as Passkeys from 'react-native-passkeys';
import { VoiceLoop } from '../speech/voiceLoop';
import { entropyToMnemonic } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import { ENV } from '../../config/env';
import { WalletKeyStorage } from '../security/walletKeyStorage';
import { WalletRestorationService } from './walletRestorationService';
import { WalletExistsError } from './walletCreationService';

/**
 * Passkey wallets — no words to memorize or write down.
 *
 * HOW IT WORKS
 * 1. SONORA creates a passkey in the phone's password manager (Google Password Manager /
 *    iCloud Keychain). It is unlocked with the fingerprint, face or screen lock, and it
 *    syncs to the user's other phones through their Google / Apple account.
 * 2. The passkey's PRF extension turns a fixed SONORA "salt" into the same 32 secret
 *    bytes every time, on every device the passkey syncs to.
 * 3. Those 32 bytes are the BIP-39 entropy of a 24-word phrase, which is turned into the
 *    Stellar key exactly as before (SEP-0005, m/44'/148'/0').
 *
 * So the passkey IS the backup: a new phone + the same Google account + a fingerprint
 * gives back the same wallet. Nothing is stored on any server, and nothing can be
 * guessed. The 24 words still exist and can be shown as an optional extra backup.
 */
export class PasskeyWalletError extends Error {
  constructor(
    message: string,
    public readonly code: 'cancelled' | 'unsupported' | 'not_found' | 'failed'
  ) {
    super(message);
    this.name = 'PasskeyWalletError';
  }
}

/** Exactly 32 bytes; changing it would change every passkey wallet. Never edit. */
const PRF_SALT_TEXT = 'SONORA-stellar-wallet-prf-salt-1';

function bytesToB64url(bytes: Uint8Array): string {
  let bin = '';
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return globalThis.btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64urlToBytes(value: string): Uint8Array {
  const b64 = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
  const bin = globalThis.atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function randomB64url(length: number): string {
  const bytes = new Uint8Array(length);
  globalThis.crypto.getRandomValues(bytes);
  return bytesToB64url(bytes);
}

export const PRF_SALT = bytesToB64url(new TextEncoder().encode(PRF_SALT_TEXT));

/** Converts PRF output (base64url, 32 bytes) into the wallet's 24-word phrase. */
export function prfToMnemonic(prfFirst: string): string {
  const entropy = b64urlToBytes(prfFirst);
  if (entropy.length < 32) {
    throw new PasskeyWalletError('The passkey returned too little key material.', 'unsupported');
  }
  return entropyToMnemonic(entropy.slice(0, 32), wordlist);
}

function explain(err: unknown): PasskeyWalletError {
  if (err instanceof PasskeyWalletError) return err;
  const msg = err instanceof Error ? err.message : String(err);
  if (/cancel|abort|NotAllowed/i.test(msg)) {
    return new PasskeyWalletError('Passkey cancelled. Nothing was changed.', 'cancelled');
  }
  if (/no.*(credential|passkey)|NoCredential/i.test(msg)) {
    return new PasskeyWalletError(
      'No SONORA passkey was found. Make sure this phone is signed in to the same Google account you used before.',
      'not_found'
    );
  }
  return new PasskeyWalletError(`Passkey error: ${msg}`, 'failed');
}

export class PasskeyWalletService {
  public static isSupported(): boolean {
    try {
      return Passkeys.isSupported();
    } catch {
      return false;
    }
  }

  /** Asks the passkey for its PRF secret (fingerprint / screen lock prompt). */
  private static async evaluatePrf(credentialId?: string): Promise<string> {
    const res = await VoiceLoop.whileSystemPrompt(() => Passkeys.get({
      rpId: ENV.passkeyRpId,
      challenge: randomB64url(32),
      userVerification: 'required',
      allowCredentials: credentialId ? [{ type: 'public-key', id: credentialId }] : [],
      extensions: { prf: { eval: { first: PRF_SALT } } },
    }));
    if (!res) throw new PasskeyWalletError('Passkey cancelled. Nothing was changed.', 'cancelled');
    const first = res.clientExtensionResults?.prf?.results?.first;
    if (!first) {
      throw new PasskeyWalletError(
        'This phone’s passkeys cannot unlock a wallet yet. Use the 24-word backup instead.',
        'unsupported'
      );
    }
    return first;
  }

  /**
   * Creates a brand-new wallet protected by a passkey. One fingerprint (sometimes two:
   * some phones only return the secret on the first sign-in after creating the passkey).
   */
  public static async createWallet(): Promise<{ publicKey: string }> {
    if (await WalletKeyStorage.hasWallet()) throw new WalletExistsError();

    try {
      const created = await VoiceLoop.whileSystemPrompt(() => Passkeys.create({
        rp: { id: ENV.passkeyRpId, name: 'SONORA' },
        user: { id: randomB64url(16), name: 'SONORA wallet', displayName: 'SONORA Stellar wallet' },
        challenge: randomB64url(32),
        pubKeyCredParams: [
          { type: 'public-key', alg: -7 },
          { type: 'public-key', alg: -257 },
        ],
        authenticatorSelection: {
          residentKey: 'required',
          requireResidentKey: true,
          userVerification: 'required',
        },
        extensions: { prf: { eval: { first: PRF_SALT } } },
      }));
      if (!created) throw new PasskeyWalletError('Passkey cancelled. Nothing was changed.', 'cancelled');

      const prf = created.clientExtensionResults?.prf;
      if (prf?.enabled === false) {
        throw new PasskeyWalletError(
          'This phone’s passkeys cannot unlock a wallet yet. Use the 24-word backup instead.',
          'unsupported'
        );
      }
      const first = prf?.results?.first ?? (await this.evaluatePrf(created.id));

      const mnemonic = prfToMnemonic(first);
      const result = await WalletRestorationService.restoreFromMnemonic(mnemonic);
      await WalletKeyStorage.setRecoveryMethod('passkey');
      return { publicKey: result.publicKey };
    } catch (err) {
      if (err instanceof WalletExistsError) throw err;
      throw explain(err);
    }
  }

  /**
   * Brings a passkey wallet back on a new phone: the synced passkey gives the same
   * secret, which gives the same wallet.
   */
  public static async restoreWallet(options: { replaceExisting?: boolean } = {}): Promise<{ publicKey: string }> {
    try {
      const first = await this.evaluatePrf();
      const mnemonic = prfToMnemonic(first);
      const result = await WalletRestorationService.restoreFromMnemonic(mnemonic, '', options);
      await WalletKeyStorage.setRecoveryMethod('passkey');
      return { publicKey: result.publicKey };
    } catch (err) {
      if (err instanceof WalletExistsError) throw err;
      throw explain(err);
    }
  }
}
