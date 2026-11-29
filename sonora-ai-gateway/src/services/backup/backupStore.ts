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
  private ready: Promise<void> | null = null;

  constructor(connectionString: string) {
    this.pool = new Pool({
      connectionString,
      // Render / most hosted Postgres require TLS
      ssl: /localhost|127\.0\.0\.1/.test(connectionString) ? false : { rejectUnauthorized: false },
      // Serverless (Vercel) runs many short-lived instances: keep each one to a single
      // connection and use the provider's pooled connection string (e.g. Neon "-pooler").
      max: process.env.VERCEL ? 1 : 5,
      idleTimeoutMillis: process.env.VERCEL ? 5_000 : 30_000,
      // Free Neon databases sleep when idle and take a few seconds to wake up
      connectionTimeoutMillis: 15_000,
    });
  }

  /** Create the table once per instance; a failed attempt (e.g. database still waking) is retried next time. */
  private ensureReady(): Promise<void> {
    if (!this.ready) {
      this.ready = this.migrate().catch((err) => {
        this.ready = null;
        throw err;
      });
    }
    return this.ready;
  }

  /** Run a query, retrying once if the connection failed (sleeping database waking up). */
  private async query(text: string, values?: unknown[]) {
    await this.ensureReady();
    return this.withRetry(() => this.pool.query(text, values));
  }

  private async migrate(): Promise<void> {
    await this.withRetry(() => this.pool.query(`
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
    `));
  }

  private async withRetry<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      if (!isConnectionError(err)) throw err;
      return fn();
    }
  }

  async get(id: string): Promise<BackupRecord | null> {
    const { rows } = await this.query('SELECT * FROM pin_backups WHERE id = $1', [id]);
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
    await this.query(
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
    await this.query(
      'UPDATE pin_backups SET failed_attempts = $2, locked_until = $3, updated_at = now() WHERE id = $1',
      [id, failedAttempts, lockedUntil]
    );
  }

  async resetFailures(id: string): Promise<void> {
    await this.query(
      'UPDATE pin_backups SET failed_attempts = 0, locked_until = NULL, updated_at = now() WHERE id = $1',
      [id]
    );
  }

  async delete(id: string): Promise<void> {
    await this.query('DELETE FROM pin_backups WHERE id = $1', [id]);
  }
}

function isConnectionError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  const code = (err as { code?: string })?.code ?? '';
  return (
    /timed out|timeout|ECONNRESET|ECONNREFUSED|ETIMEDOUT|socket disconnected|Connection terminated/i.test(msg) ||
    ['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', '57P01', '08006', '08001'].includes(code)
  );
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
