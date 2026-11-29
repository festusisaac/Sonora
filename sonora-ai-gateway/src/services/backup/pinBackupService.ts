import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual, hkdfSync } from 'crypto';
import { BackupStore } from './backupStore';

/**
 * PIN backup — server side.
 *
 * The phone never sends the PIN. It sends:
 *  - `lookup`     a hash of the user's phone number (the raw number never leaves the phone)
 *  - `authKey`    a scrypt-derived proof that the user knows the PIN
 *  - `serverShare` a random secret the phone mixes into the encryption key, so the
 *                 encrypted wallet cannot be opened without this server's cooperation
 *  - `ciphertext` the wallet, encrypted on the phone
 *
 * The server only hands back `serverShare` + `ciphertext` after a correct proof, and it
 * counts wrong tries: 5 wrong → locked 15 minutes, 10 wrong → locked 24 hours.
 * Proofs and shares are sealed with BACKUP_PEPPER (server environment only), so a
 * leaked database alone is useless for guessing PINs.
 */
export const LOCK_SHORT_AFTER = 5;
export const LOCK_LONG_AFTER = 10;
const LOCK_SHORT_MS = 15 * 60 * 1000;
const LOCK_LONG_MS = 24 * 60 * 60 * 1000;

export type RecoverResult =
  | { ok: true; serverShare: string; ciphertext: string; nonce: string; version: number }
  | { ok: false; reason: 'WRONG_PIN'; attemptsBeforeLock: number }
  | { ok: false; reason: 'LOCKED'; retryAfterSeconds: number };

export class PinBackupService {
  private sealKey: Buffer;

  constructor(
    private readonly store: BackupStore,
    private readonly pepper: string
  ) {
    if (!pepper || pepper.length < 32) {
      throw new Error('BACKUP_PEPPER must be at least 32 characters.');
    }
    this.sealKey = Buffer.from(hkdfSync('sha256', pepper, 'sonora', 'backup-seal-v1', 32));
  }

  private mac(label: string, value: string): string {
    return createHmac('sha256', this.pepper).update(`${label}:${value}`).digest('hex');
  }

  private storedId(lookup: string): string {
    return this.mac('id', lookup);
  }

  private seal(plain: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.sealKey, iv);
    const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), ct]).toString('base64');
  }

  private unseal(sealed: string): string {
    const buf = Buffer.from(sealed, 'base64');
    const decipher = createDecipheriv('aes-256-gcm', this.sealKey, buf.subarray(0, 12));
    decipher.setAuthTag(buf.subarray(12, 28));
    return Buffer.concat([decipher.update(buf.subarray(28)), decipher.final()]).toString('utf8');
  }

  private verifierMatches(stored: string, authKey: string): boolean {
    const a = Buffer.from(stored, 'hex');
    const b = Buffer.from(this.mac('auth', authKey), 'hex');
    return a.length === b.length && timingSafeEqual(a, b);
  }

  /**
   * The salt the phone needs to turn the PIN into a proof. For unknown numbers a
   * stable fake salt is returned, so the endpoint does not reveal who has a backup.
   */
  async getSalt(lookup: string): Promise<string> {
    const rec = await this.store.get(this.storedId(lookup));
    if (rec) return rec.salt;
    return Buffer.from(this.mac('salt', lookup), 'hex').subarray(0, 16).toString('base64');
  }

  /**
   * Creates the backup, or replaces it — replacing requires proof of the CURRENT PIN,
   * so knowing someone's phone number is not enough to overwrite their backup.
   */
  async save(input: {
    lookup: string;
    salt: string;
    authKey: string;
    serverShare: string;
    ciphertext: string;
    nonce: string;
    version: number;
    currentAuthKey?: string;
  }): Promise<{ ok: true } | { ok: false; reason: 'EXISTS' | 'WRONG_PIN' | 'LOCKED'; retryAfterSeconds?: number }> {
    const id = this.storedId(input.lookup);
    const existing = await this.store.get(id);
    if (existing) {
      if (!input.currentAuthKey) return { ok: false, reason: 'EXISTS' };
      const check = await this.checkProof(existing.id, existing, input.currentAuthKey);
      if (!check.ok) return check.reason === 'LOCKED' ? check : { ok: false, reason: 'WRONG_PIN' };
    }
    await this.store.upsert({
      id,
      salt: input.salt,
      authVerifier: this.mac('auth', input.authKey),
      serverShareSealed: this.seal(input.serverShare),
      ciphertext: input.ciphertext,
      nonce: input.nonce,
      version: input.version,
    });
    return { ok: true };
  }

  private async checkProof(
    id: string,
    rec: { authVerifier: string; failedAttempts: number; lockedUntil: Date | null },
    authKey: string
  ): Promise<{ ok: true } | { ok: false; reason: 'WRONG_PIN'; attemptsBeforeLock: number } | { ok: false; reason: 'LOCKED'; retryAfterSeconds: number }> {
    const now = Date.now();
    if (rec.lockedUntil && rec.lockedUntil.getTime() > now) {
      return { ok: false, reason: 'LOCKED', retryAfterSeconds: Math.ceil((rec.lockedUntil.getTime() - now) / 1000) };
    }
    if (this.verifierMatches(rec.authVerifier, authKey)) {
      if (rec.failedAttempts > 0) await this.store.resetFailures(id);
      return { ok: true };
    }
    const failed = rec.failedAttempts + 1;
    const lockedUntil =
      failed >= LOCK_LONG_AFTER
        ? new Date(now + LOCK_LONG_MS)
        : failed >= LOCK_SHORT_AFTER && failed % LOCK_SHORT_AFTER === 0
          ? new Date(now + LOCK_SHORT_MS)
          : null;
    await this.store.recordFailure(id, failed, lockedUntil);
    if (lockedUntil) {
      return { ok: false, reason: 'LOCKED', retryAfterSeconds: Math.ceil((lockedUntil.getTime() - now) / 1000) };
    }
    const nextLockAt = failed < LOCK_SHORT_AFTER ? LOCK_SHORT_AFTER : LOCK_LONG_AFTER;
    return { ok: false, reason: 'WRONG_PIN', attemptsBeforeLock: nextLockAt - failed };
  }

  async recover(lookup: string, authKey: string): Promise<RecoverResult> {
    const id = this.storedId(lookup);
    const rec = await this.store.get(id);
    if (!rec) {
      // Same answer as a wrong PIN: do not reveal whether this number has a backup
      return { ok: false, reason: 'WRONG_PIN', attemptsBeforeLock: LOCK_SHORT_AFTER };
    }
    const check = await this.checkProof(id, rec, authKey);
    if (!check.ok) return check;
    return {
      ok: true,
      serverShare: this.unseal(rec.serverShareSealed),
      ciphertext: rec.ciphertext,
      nonce: rec.nonce,
      version: rec.version,
    };
  }

  async remove(lookup: string, authKey: string): Promise<RecoverResult | { ok: true }> {
    const id = this.storedId(lookup);
    const rec = await this.store.get(id);
    if (!rec) return { ok: false, reason: 'WRONG_PIN', attemptsBeforeLock: LOCK_SHORT_AFTER };
    const check = await this.checkProof(id, rec, authKey);
    if (!check.ok) return check;
    await this.store.delete(id);
    return { ok: true };
  }
}
