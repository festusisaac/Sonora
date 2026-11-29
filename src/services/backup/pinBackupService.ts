import { scryptAsync } from '@noble/hashes/scrypt.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { gcm } from '@noble/ciphers/aes.js';
import { ENV } from '../../config/env';
import { WalletKeyStorage } from '../security/walletKeyStorage';
import { SecureStorageService } from '../storage/secureStore';
import { WalletRestorationService } from '../wallet/walletRestorationService';
import { WalletExistsError } from '../wallet/walletCreationService';

/**
 * Recovery PIN backup — phone side.
 *
 * The PIN NEVER leaves the phone:
 *   PIN + salt --scrypt--> 64 bytes = authKey (proof for the gateway) | wrapKey
 *   encryptionKey = HKDF(wrapKey || serverShare)
 *   ciphertext    = AES-256-GCM(encryptionKey, 24 words)
 * The gateway stores the ciphertext and the random serverShare, and releases them only
 * for a correct proof, locking after repeated wrong PINs. The phone number that finds
 * the backup is hashed here; the raw number is never sent.
 */
export class PinBackupError extends Error {
  constructor(
    message: string,
    public readonly code: 'weak_pin' | 'bad_phone' | 'wrong_pin' | 'locked' | 'exists' | 'unavailable' | 'failed',
    public readonly detail?: { attemptsBeforeLock?: number; retryAfterSeconds?: number }
  ) {
    super(message);
    this.name = 'PinBackupError';
  }
}

const VERSION = 1;
const SCRYPT = { N: 2 ** 14, r: 8, p: 1, dkLen: 64 };
const INFO = new TextEncoder().encode('sonora-pin-backup-v1');
const LOCAL_FLAG = 'pin_backup_enabled';

const enc = new TextEncoder();

/** The 24 words are plain ASCII; decode without relying on TextDecoder (not in every Hermes build). */
function asciiDecode(bytes: Uint8Array): string {
  let s = '';
  bytes.forEach((b) => (s += String.fromCharCode(b)));
  return s;
}

function toB64(bytes: Uint8Array): string {
  let bin = '';
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return globalThis.btoa(bin);
}

function fromB64(value: string): Uint8Array {
  const bin = globalThis.atob(value);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function random(n: number): Uint8Array {
  const b = new Uint8Array(n);
  globalThis.crypto.getRandomValues(b);
  return b;
}

function hex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/** Digits only; accepts spaces, dashes, + and spoken "zero" style already converted to digits. */
export function normalizePhone(phone: string): string {
  return phone.replace(/[^0-9]/g, '');
}

/** Hash of the phone number used to find the backup. The raw number never leaves the phone. */
export function lookupFor(phone: string): string {
  return hex(sha256(enc.encode(`sonora-backup-v1:${normalizePhone(phone)}`)));
}

/** Returns a spoken-friendly problem with the PIN, or null if it is acceptable. */
export function pinProblem(pin: string): string | null {
  if (!/^\d+$/.test(pin)) return 'Use numbers only.';
  if (pin.length < 6) return 'Use at least 6 digits.';
  if (/^(\d)\1+$/.test(pin)) return 'Do not use the same digit repeated.';
  const asc = '01234567890123456789';
  const desc = '98765432109876543210';
  if (asc.includes(pin) || desc.includes(pin)) return 'Do not use a simple sequence like 1 2 3 4 5 6.';
  return null;
}

async function deriveKeys(pin: string, salt: Uint8Array): Promise<{ authKey: Uint8Array; wrapKey: Uint8Array }> {
  const out = await scryptAsync(enc.encode(pin), salt, SCRYPT);
  return { authKey: out.slice(0, 32), wrapKey: out.slice(32, 64) };
}

function encryptionKey(wrapKey: Uint8Array, serverShare: Uint8Array, salt: Uint8Array): Uint8Array {
  const ikm = new Uint8Array(wrapKey.length + serverShare.length);
  ikm.set(wrapKey, 0);
  ikm.set(serverShare, wrapKey.length);
  return hkdf(sha256, ikm, salt, INFO, 32);
}

async function call(path: string, body: unknown): Promise<{ status: number; data: any }> {
  let res: Response;
  try {
    res = await fetch(`${ENV.aiGatewayUrl}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ENV.aiGatewayToken}` },
      body: JSON.stringify(body),
    });
  } catch {
    throw new PinBackupError('I cannot reach the backup service. Check your internet connection and try again.', 'unavailable');
  }
  let data: any = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (res.status === 503) {
    throw new PinBackupError('The PIN backup service is not available right now.', 'unavailable');
  }
  return { status: res.status, data };
}

function minutes(seconds: number): string {
  const m = Math.ceil(seconds / 60);
  return m >= 60 ? `${Math.ceil(m / 60)} hours` : `${m} minutes`;
}

function proofError(status: number, data: any): PinBackupError {
  if (status === 423) {
    const s = Number(data?.retryAfterSeconds) || 900;
    return new PinBackupError(
      `Too many wrong PINs. For your safety, try again in ${minutes(s)}.`,
      'locked',
      { retryAfterSeconds: s }
    );
  }
  const left = Number(data?.attemptsBeforeLock);
  return new PinBackupError(
    Number.isFinite(left)
      ? `That phone number and PIN did not match. ${left} ${left === 1 ? 'try' : 'tries'} left before a short lock.`
      : 'That phone number and PIN did not match.',
    'wrong_pin',
    { attemptsBeforeLock: Number.isFinite(left) ? left : undefined }
  );
}

export class PinBackupService {
  /**
   * Wakes the backup database while the user is still typing their phone number and PIN.
   * The free database sleeps when idle and takes a few seconds to wake; doing it early means
   * the real save or restore answers quickly. Sends no personal data: a fixed, meaningless lookup.
   */
  public static warmUp(): void {
    void call('/v1/backup/salt', { lookup: lookupFor('sonora-warmup') }).catch(() => {});
  }

  public static async isEnabled(): Promise<boolean> {
    return (await SecureStorageService.getItem(LOCAL_FLAG)) === 'true';
  }

  /**
   * Saves (or replaces) the backup of THIS phone's wallet under a phone number + PIN.
   * Replacing an existing backup needs its current PIN.
   */
  public static async createBackup(params: { phone: string; pin: string; currentPin?: string }): Promise<void> {
    const digits = normalizePhone(params.phone);
    if (digits.length < 7) throw new PinBackupError('Please enter your full phone number.', 'bad_phone');
    const problem = pinProblem(params.pin);
    if (problem) throw new PinBackupError(problem, 'weak_pin');

    const mnemonic = await WalletKeyStorage.getMnemonic();
    if (!mnemonic) throw new PinBackupError('There is no wallet on this phone to back up.', 'failed');

    const lookup = lookupFor(digits);
    const salt = random(16);
    const serverShare = random(32);
    const nonce = random(12);
    const { authKey, wrapKey } = await deriveKeys(params.pin, salt);
    const key = encryptionKey(wrapKey, serverShare, salt);
    const ciphertext = gcm(key, nonce).encrypt(enc.encode(mnemonic));

    let currentAuthKey: string | undefined;
    if (params.currentPin) {
      const saltRes = await call('/v1/backup/salt', { lookup });
      const oldSalt = fromB64(String(saltRes.data?.salt ?? ''));
      currentAuthKey = toB64((await deriveKeys(params.currentPin, oldSalt)).authKey);
    }

    const { status, data } = await call('/v1/backup', {
      lookup,
      salt: toB64(salt),
      authKey: toB64(authKey),
      serverShare: toB64(serverShare),
      ciphertext: toB64(ciphertext),
      nonce: toB64(nonce),
      version: VERSION,
      currentAuthKey,
    });

    if (status === 200) {
      await SecureStorageService.setItem(LOCAL_FLAG, 'true');
      return;
    }
    if (status === 409) {
      throw new PinBackupError(
        'There is already a PIN backup for this phone number. To replace it, enter its current PIN.',
        'exists'
      );
    }
    if (status === 401 || status === 423) throw proofError(status, data);
    throw new PinBackupError('Saving the backup failed. Please try again.', 'failed');
  }

  /** Brings the wallet back on a new phone using the phone number and PIN. */
  public static async restore(params: {
    phone: string;
    pin: string;
    replaceExisting?: boolean;
  }): Promise<{ publicKey: string }> {
    const digits = normalizePhone(params.phone);
    if (digits.length < 7) throw new PinBackupError('Please enter your full phone number.', 'bad_phone');
    if (!/^\d{6,}$/.test(params.pin)) throw new PinBackupError('Your PIN has at least 6 digits.', 'weak_pin');

    const lookup = lookupFor(digits);
    const saltRes = await call('/v1/backup/salt', { lookup });
    const salt = fromB64(String(saltRes.data?.salt ?? ''));
    const { authKey, wrapKey } = await deriveKeys(params.pin, salt);

    const { status, data } = await call('/v1/backup/recover', { lookup, authKey: toB64(authKey) });
    if (status !== 200) throw proofError(status, data);

    let mnemonic: string;
    try {
      const key = encryptionKey(wrapKey, fromB64(data.serverShare), salt);
      mnemonic = asciiDecode(gcm(key, fromB64(data.nonce)).decrypt(fromB64(data.ciphertext)));
    } catch {
      throw new PinBackupError('The backup could not be opened. Please try again.', 'failed');
    }

    try {
      const result = await WalletRestorationService.restoreFromMnemonic(mnemonic, '', {
        replaceExisting: params.replaceExisting,
      });
      await SecureStorageService.setItem(LOCAL_FLAG, 'true');
      return { publicKey: result.publicKey };
    } catch (err) {
      if (err instanceof WalletExistsError) throw err;
      throw new PinBackupError('The wallet could not be restored from this backup.', 'failed');
    }
  }
}
