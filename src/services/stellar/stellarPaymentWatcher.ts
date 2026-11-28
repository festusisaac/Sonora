import { StellarTransactionHistoryService } from './stellarTransactionHistoryService';
import { TransactionHistoryItem } from '../../types/transaction.types';

export type IncomingPaymentCallback = (payment: TransactionHistoryItem) => void;

/**
 * Watches a Stellar Testnet account for incoming payments using lightweight
 * Horizon polling (safe across React Native Hermes without EventSource polyfills).
 */
export class StellarPaymentWatcher {
  private intervalId: ReturnType<typeof setInterval> | null = null;
  private lastSeenId: string | null = null;
  private isInitialized = false;
  private isStopped = false;

  public start(
    publicKey: string,
    onIncomingPayment: IncomingPaymentCallback,
    pollIntervalMs = 15000
  ): void {
    this.stop();
    this.isStopped = false;
    this.isInitialized = false;
    this.lastSeenId = null;

    const checkOnce = async () => {
      if (this.isStopped) return;
      try {
        const page = await StellarTransactionHistoryService.getAccountPaymentHistory(
          publicKey,
          { limit: 3, order: 'desc' }
        );
        if (this.isStopped) return;

        const newest = page.items[0];
        if (!newest) {
          this.isInitialized = true;
          return;
        }

        // First baseline poll: record latest ID without announcing historical transactions
        if (!this.isInitialized) {
          this.lastSeenId = newest.id;
          this.isInitialized = true;
          return;
        }

        if (newest.id !== this.lastSeenId) {
          // Gather any newly arrived incoming items since lastSeenId
          const newIncoming: TransactionHistoryItem[] = [];
          for (const item of page.items) {
            if (item.id === this.lastSeenId) break;
            if (item.direction === 'incoming') {
              newIncoming.push(item);
            }
          }
          this.lastSeenId = newest.id;

          // Notify oldest-to-newest
          for (const incoming of newIncoming.reverse()) {
            onIncomingPayment(incoming);
          }
        }
      } catch {
        // Ignore transient Horizon polling errors silently
      }
    };

    // Baseline check immediately, then periodic background check
    void checkOnce();
    this.intervalId = setInterval(() => {
      void checkOnce();
    }, pollIntervalMs);
  }

  public stop(): void {
    this.isStopped = true;
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }
  }
}
