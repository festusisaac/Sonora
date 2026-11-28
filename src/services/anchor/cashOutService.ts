import { StellarToml } from '@stellar/stellar-sdk';
import { StellarTransactionSigner } from '../stellar/stellarTransactionSigner';
import { StellarNetworkConfig } from '../stellar/stellarNetworkConfig';
import { MemoDetails } from '../../types/transaction.types';

/**
 * Cash-out to a bank account through a Stellar anchor (SEP-10 sign-in + SEP-24 withdrawal).
 *
 * Uses Stellar's public test anchor on Testnet. The anchor runs its own web form to
 * collect bank details; SONORA wraps it with spoken guidance and then sends the anchor
 * the funds through the normal review -> "confirm payment" -> fingerprint flow.
 */
export const CASH_OUT_ANCHOR_DOMAIN = 'testanchor.stellar.org';

export interface AnchorEndpoints {
  homeDomain: string;
  webAuthEndpoint: string;
  transferServer: string;
  signingKey: string;
}

export interface CashOutSession {
  token: string;
  transactionId: string;
  interactiveUrl: string;
  assetCode: 'USDC' | 'XLM';
}

export type CashOutStatus =
  | 'incomplete'
  | 'pending_user_transfer_start'
  | 'pending_user_transfer_complete'
  | 'pending_anchor'
  | 'pending_stellar'
  | 'pending_external'
  | 'pending_trust'
  | 'pending_user'
  | 'completed'
  | 'refunded'
  | 'expired'
  | 'no_market'
  | 'too_small'
  | 'too_large'
  | 'error'
  | string;

export interface CashOutTransaction {
  id: string;
  status: CashOutStatus;
  amountIn?: string;
  amountOut?: string;
  withdrawAnchorAccount?: string;
  withdrawMemo?: string;
  withdrawMemoType?: 'text' | 'id' | 'hash';
  message?: string;
  moreInfoUrl?: string;
  stellarTransactionId?: string;
}

const FINAL_STATUSES = new Set(['completed', 'refunded', 'expired', 'error', 'no_market', 'too_small', 'too_large']);

function hostOf(url: string): string {
  return url.replace(/^https?:\/\//, '').split('/')[0];
}

async function readJson(res: Response, what: string): Promise<any> {
  let body: any = null;
  try {
    body = await res.json();
  } catch {
    // non-JSON error body
  }
  if (!res.ok) {
    const detail = body?.error || body?.message || `HTTP ${res.status}`;
    throw new Error(`${what} failed: ${detail}`);
  }
  return body;
}

export class CashOutService {
  public static readonly LIMITS = { min: 1, max: 10 };

  public static isFinal(status: CashOutStatus): boolean {
    return FINAL_STATUSES.has(status);
  }

  /** Reads the anchor's stellar.toml (endpoints + signing key). */
  public static async resolveAnchor(domain = CASH_OUT_ANCHOR_DOMAIN): Promise<AnchorEndpoints> {
    StellarNetworkConfig.assertTestnet();
    const toml = await StellarToml.Resolver.resolve(domain);
    if (toml.NETWORK_PASSPHRASE && toml.NETWORK_PASSPHRASE !== StellarNetworkConfig.getNetworkPassphrase()) {
      throw new Error('This provider is not on Stellar Testnet. Cash-out refused.');
    }
    if (!toml.WEB_AUTH_ENDPOINT || !toml.TRANSFER_SERVER_SEP0024 || !toml.SIGNING_KEY) {
      throw new Error('This provider does not support voice cash-out (SEP-24).');
    }
    return {
      homeDomain: domain,
      webAuthEndpoint: toml.WEB_AUTH_ENDPOINT,
      transferServer: toml.TRANSFER_SERVER_SEP0024.replace(/\/+$/, ''),
      signingKey: toml.SIGNING_KEY,
    };
  }

  /** SEP-10: proves wallet ownership to the anchor (fingerprint / PIN required). */
  public static async signIn(anchor: AnchorEndpoints, publicKey: string): Promise<string> {
    const challenge = await readJson(
      await fetch(`${anchor.webAuthEndpoint}?account=${encodeURIComponent(publicKey)}`),
      'Provider sign-in'
    );
    if (challenge.network_passphrase && challenge.network_passphrase !== StellarNetworkConfig.getNetworkPassphrase()) {
      throw new Error('Provider sign-in is for the wrong network. Refused.');
    }

    const signed = await StellarTransactionSigner.signSep10Challenge(challenge.transaction, {
      serverAccountId: anchor.signingKey,
      homeDomain: anchor.homeDomain,
      webAuthDomain: hostOf(anchor.webAuthEndpoint),
      expectedClientAccount: publicKey,
    });

    const tokenRes = await readJson(
      await fetch(anchor.webAuthEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ transaction: signed }),
      }),
      'Provider sign-in'
    );
    if (!tokenRes?.token) throw new Error('The provider did not accept the sign-in.');
    return tokenRes.token as string;
  }

  /** SEP-24: starts an interactive withdrawal and returns the provider's form URL. */
  public static async startWithdrawal(
    publicKey: string,
    assetCode: 'USDC' | 'XLM',
    amount?: string
  ): Promise<{ anchor: AnchorEndpoints; session: CashOutSession }> {
    if (amount !== undefined) {
      const n = Number(amount);
      if (!Number.isFinite(n) || n < this.LIMITS.min || n > this.LIMITS.max) {
        throw new Error(
          `The test provider allows between ${this.LIMITS.min} and ${this.LIMITS.max} ${assetCode} per cash-out.`
        );
      }
    }

    const anchor = await this.resolveAnchor();
    const token = await this.signIn(anchor, publicKey);

    const body: Record<string, string> = {
      asset_code: assetCode === 'XLM' ? 'native' : 'USDC',
      account: publicKey,
      lang: 'en',
    };
    if (amount) body.amount = amount;

    const res = await readJson(
      await fetch(`${anchor.transferServer}/transactions/withdraw/interactive`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(body),
      }),
      'Starting cash-out'
    );
    if (!res?.url || !res?.id) throw new Error('The provider did not return a cash-out form.');

    return {
      anchor,
      session: { token, transactionId: res.id, interactiveUrl: res.url, assetCode },
    };
  }

  /** SEP-24 status check. */
  public static async getTransaction(
    anchor: AnchorEndpoints,
    session: CashOutSession
  ): Promise<CashOutTransaction> {
    const res = await readJson(
      await fetch(
        `${anchor.transferServer}/transaction?id=${encodeURIComponent(session.transactionId)}`,
        { headers: { Authorization: `Bearer ${session.token}` } }
      ),
      'Checking cash-out status'
    );
    const t = res?.transaction || {};
    return {
      id: t.id,
      status: t.status,
      amountIn: t.amount_in || undefined,
      amountOut: t.amount_out || undefined,
      withdrawAnchorAccount: t.withdraw_anchor_account || undefined,
      withdrawMemo: t.withdraw_memo || undefined,
      withdrawMemoType: t.withdraw_memo_type || undefined,
      message: t.message || undefined,
      moreInfoUrl: t.more_info_url || undefined,
      stellarTransactionId: t.stellar_transaction_id || undefined,
    };
  }

  /**
   * Converts the anchor's memo to SONORA's memo format. SEP-24 hash memos are base64;
   * Stellar hash memos are 32 bytes written as 64 hex characters.
   */
  public static toMemoDetails(tx: CashOutTransaction): MemoDetails {
    if (!tx.withdrawMemo) return { type: 'none' };
    const type = tx.withdrawMemoType || 'text';
    if (type === 'hash') {
      const bin = globalThis.atob(tx.withdrawMemo);
      let hex = '';
      for (let i = 0; i < bin.length; i++) hex += bin.charCodeAt(i).toString(16).padStart(2, '0');
      return { type: 'hash', value: hex };
    }
    return { type, value: tx.withdrawMemo };
  }

  /** Plain-language status for speech. */
  public static describeStatus(tx: CashOutTransaction): string {
    switch (tx.status) {
      case 'incomplete':
        return 'Waiting for you to finish the provider form.';
      case 'pending_user_transfer_start':
        return 'The provider is ready. Next, you send them the money to cash out.';
      case 'pending_user_transfer_complete':
      case 'pending_anchor':
      case 'pending_stellar':
      case 'pending_external':
        return 'The provider received your payment and is sending the money to your bank.';
      case 'completed':
        return 'Cash-out complete. The provider reports the money was sent to your bank account.';
      case 'refunded':
        return 'The provider refunded this cash-out to your wallet.';
      case 'expired':
        return 'This cash-out expired before it was finished. No money was sent.';
      case 'too_small':
      case 'too_large':
        return `The amount is outside the provider's limits of ${this.LIMITS.min} to ${this.LIMITS.max}.`;
      case 'error':
      case 'no_market':
        return `The provider reported a problem${tx.message ? `: ${tx.message}` : ''}.`;
      default:
        return `Cash-out status: ${String(tx.status).replace(/_/g, ' ')}.`;
    }
  }
}
