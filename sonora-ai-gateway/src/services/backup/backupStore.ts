import { Pool } from 'pg';

/**
 * Storage for PIN-protected wallet backups.
 *
 * Every value here is either public-safe (salt) or sealed:
 * - `ciphertext` is the wallet encrypted ON THE PHONE; the gateway never sees the PIN
 *   or the wallet.
 * - `authVerifier` and `serverShareSealed` are protected with BACKUP_PEPPER, a secret
 *   that lives only in the server environment, never in the database. A leaked
 *   database alone cannot be used to guess PINs offline.
 */
export interface BackupRecord {
  id: string;
  salt: string;
  authVerifier: string;
  serverShareSealed: string;
  ciphertext: string;
  nonce: string;
  version: number;
  failedAttempts: number;
  lockedUntil: Date | null;
}

export interface BackupStore {
  get(id: string): Promise<BackupRecord | null>;
  upsert(record: Omit<BackupRecord, 'failedAttempts' | 'lockedUntil'>): Promise<void>;
  recordFailure(id: string, failedAttempts: number, lockedUntil: Date | null): Promise<void>;
  resetFailures(id: string): Promise<void>;
  delete(id: string): Promise<void>;
}

export class PostgresBackupStore implements BackupStore {
  private pool: Pool;
  private ready: Promise<void>;

  constructor(connectionString: string) {
    this.pool = new Pool({
      connectionString,
      // Render / most hosted Postgres require TLS
      ssl: /localhost|127\.0\.0\.1/.test(connectionString) ? false : { rejectUnauthorized: false },
      // Serverless (Vercel) runs many short-lived instances: keep each one to a single
      // connection and use the provider's pooled connection string (e.g. Neon "-pooler").
      max: process.env.VERCEL ? 1 : 5,
      idleTimeoutMillis: process.env.VERCEL ? 5_000 : 30_000,
    });
    this.ready = this.migrate();
  }

  private async migrate(): Promise<void> {
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS pin_backups (
        id TEXT PRIMARY KEY,
        salt TEXT NOT NULL,
        auth_verifier TEXT NOT NULL,
        server_share_sealed TEXT NOT NULL,
        ciphertext TEXT NOT NULL,
        nonce TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        failed_attempts INTEGER NOT NULL DEFAULT 0,
        locked_until TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
  }

  async get(id: string): Promise<BackupRecord | null> {
    await this.ready;
    const { rows } = await this.pool.query('SELECT * FROM pin_backups WHERE id = $1', [id]);
    const r = rows[0];
    if (!r) return null;
    return {
      id: r.id,
      salt: r.salt,
      authVerifier: r.auth_verifier,
      serverShareSealed: r.server_share_sealed,
      ciphertext: r.ciphertext,
      nonce: r.nonce,
      version: r.version,
      failedAttempts: r.failed_attempts,
      lockedUntil: r.locked_until ? new Date(r.locked_until) : null,
    };
  }

  async upsert(rec: Omit<BackupRecord, 'failedAttempts' | 'lockedUntil'>): Promise<void> {
    await this.ready;
    await this.pool.query(
      `INSERT INTO pin_backups (id, salt, auth_verifier, server_share_sealed, ciphertext, nonce, version)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (id) DO UPDATE SET
         salt = EXCLUDED.salt,
         auth_verifier = EXCLUDED.auth_verifier,
         server_share_sealed = EXCLUDED.server_share_sealed,
         ciphertext = EXCLUDED.ciphertext,
         nonce = EXCLUDED.nonce,
         version = EXCLUDED.version,
         failed_attempts = 0,
         locked_until = NULL,
         updated_at = now()`,
      [rec.id, rec.salt, rec.authVerifier, rec.serverShareSealed, rec.ciphertext, rec.nonce, rec.version]
    );
  }

  async recordFailure(id: string, failedAttempts: number, lockedUntil: Date | null): Promise<void> {
    await this.ready;
    await this.pool.query(
      'UPDATE pin_backups SET failed_attempts = $2, locked_until = $3, updated_at = now() WHERE id = $1',
      [id, failedAttempts, lockedUntil]
    );
  }

  async resetFailures(id: string): Promise<void> {
    await this.ready;
    await this.pool.query(
      'UPDATE pin_backups SET failed_attempts = 0, locked_until = NULL, updated_at = now() WHERE id = $1',
      [id]
    );
  }

  async delete(id: string): Promise<void> {
    await this.ready;
    await this.pool.query('DELETE FROM pin_backups WHERE id = $1', [id]);
  }
}

/** In-memory store — used by the test suite only. */
export class MemoryBackupStore implements BackupStore {
  private rows = new Map<string, BackupRecord>();

  async get(id: string) {
    const r = this.rows.get(id);
    return r ? { ...r } : null;
  }
  async upsert(rec: Omit<BackupRecord, 'failedAttempts' | 'lockedUntil'>) {
    this.rows.set(rec.id, { ...rec, failedAttempts: 0, lockedUntil: null });
  }
  async recordFailure(id: string, failedAttempts: number, lockedUntil: Date | null) {
    const r = this.rows.get(id);
    if (r) this.rows.set(id, { ...r, failedAttempts, lockedUntil });
  }
  async resetFailures(id: string) {
    const r = this.rows.get(id);
    if (r) this.rows.set(id, { ...r, failedAttempts: 0, lockedUntil: null });
  }
  async delete(id: string) {
    this.rows.delete(id);
  }
}
