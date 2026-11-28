import { Share } from 'react-native';
import { StellarTransactionHistoryService } from '../stellar/stellarTransactionHistoryService';
import { ContactService } from '../contacts/contactService';
import { ProactiveGuidance } from '../ai/proactiveGuidance';

export interface ReceiptData {
  direction: 'outgoing' | 'incoming';
  amount: string;
  assetCode: string;
  counterparty: string;
  counterpartyName?: string;
  memo?: string;
  feeXlm?: string;
  ledger?: number;
  transactionHash: string;
  createdAt: string;
}

const EXPLORER_TX_URL = 'https://stellar.expert/explorer/testnet/tx/';

/**
 * Plain-text payment receipts that can be shared to WhatsApp, SMS or email.
 *
 * Plain text (not an image) on purpose: it is readable by the recipient's screen
 * reader, searchable, and includes a public explorer link anyone can use to verify it.
 */
export class ReceiptService {
  private static lastReceipt: ReceiptData | null = null;

  /** Called after a payment is confirmed on the ledger. */
  public static setLast(receipt: ReceiptData): void {
    this.lastReceipt = receipt;
  }

  public static getLast(): ReceiptData | null {
    return this.lastReceipt;
  }

  private static trimAmount(amount: string): string {
    if (!/^\d+\.\d+$/.test(amount)) return amount;
    return amount.replace(/0+$/, '').replace(/\.$/, '');
  }

  private static formatDate(iso: string): string {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return iso;
    return date.toUTCString().replace('GMT', 'UTC');
  }

  public static buildReceiptText(r: ReceiptData): string {
    const verb = r.direction === 'outgoing' ? 'Sent' : 'Received';
    const who = r.counterpartyName ? `${r.counterpartyName} (${r.counterparty})` : r.counterparty;
    const lines = [
      'SONORA payment receipt (Stellar Testnet)',
      '',
      `${verb}: ${this.trimAmount(r.amount)} ${r.assetCode}`,
      `${r.direction === 'outgoing' ? 'To' : 'From'}: ${who}`,
      `Date: ${this.formatDate(r.createdAt)}`,
    ];
    if (r.memo) lines.push(`Memo: ${r.memo}`);
    if (r.feeXlm) lines.push(`Network fee: ${this.trimAmount(r.feeXlm)} XLM`);
    lines.push(
      `Status: Confirmed on the Stellar ledger${r.ledger ? ` #${r.ledger}` : ''}`,
      `Transaction ID: ${r.transactionHash}`,
      '',
      `Verify: ${EXPLORER_TX_URL}${r.transactionHash}`
    );
    return lines.join('\n');
  }

  /** Short spoken description of a receipt ("5 XLM to Amina"). */
  public static describeForSpeech(r: ReceiptData): string {
    const amount = ProactiveGuidance.formatExactAmountForSpeech(r.amount, r.assetCode);
    const who =
      r.counterpartyName ||
      `an address ending in ${ProactiveGuidance.formatAddressChecksumForSpeech(r.counterparty, 4)}`;
    return r.direction === 'outgoing' ? `${amount} to ${who}` : `${amount} from ${who}`;
  }

  /**
   * The most recent receipt: the payment just made in this session, otherwise the
   * latest payment in the account history.
   */
  public static async getLatest(publicKey: string): Promise<ReceiptData | null> {
    if (this.lastReceipt) return this.lastReceipt;

    const page = await StellarTransactionHistoryService.getAccountPaymentHistory(publicKey, {
      limit: 5,
    });
    const item = page.items[0];
    if (!item) return null;
    const contact = await ContactService.findByAddress(item.counterparty).catch(() => undefined);
    return {
      direction: item.direction,
      amount: item.amount,
      assetCode: item.assetCode,
      counterparty: item.counterparty,
      counterpartyName: contact?.name,
      memo: item.memo,
      ledger: item.ledgerSequence,
      transactionHash: item.transactionHash,
      createdAt: item.createdAt,
    };
  }

  /** Opens the system share sheet (WhatsApp, SMS, email...) with the receipt text. */
  public static async share(r: ReceiptData): Promise<void> {
    await Share.share({
      title: 'SONORA payment receipt',
      message: this.buildReceiptText(r),
    });
  }
}
