import {
  PaymentDraftContext,
  DisambiguationCandidate,
} from './aiTypes';
import { say } from '../i18n/phrases';

/**
 * Spoken Guidance & Formatting Helper for Visually Impaired Users
 * Ensures high intelligibility, clear pronunciation, and zero ambiguity.
 */
export class ProactiveGuidance {
  /**
   * Speak Stellar public address intelligibly without overwhelming 56 raw chars
   */
  public static formatAddressForSpeech(address: string): string {
    if (!address || address.length < 8) return 'Stellar address';
    const start = address.slice(0, 4).split('').join(' ');
    const end = address.slice(-4).split('').join(' ');
    return `${start}, ending in, ${end}`;
  }

  /**
   * Spells the last characters of an address one by one so the user can check them
   * against what the recipient told them (the "spoken checksum").
   */
  public static formatAddressChecksumForSpeech(address: string, length = 6): string {
    if (!address || address.length < length) return '';
    return address
      .slice(-length)
      .split('')
      .map((ch) => (/[0-9]/.test(ch) ? ch : ch.toUpperCase()))
      .join(', ');
  }

  /**
   * Removes trailing zeros from a decimal string ("25.5000000" -> "25.5").
   */
  private static trimDecimal(amount: string): string {
    const trimmed = String(amount).trim();
    if (!/^\d+(\.\d+)?$/.test(trimmed)) return trimmed;
    if (!trimmed.includes('.')) return trimmed;
    const [whole, fraction] = trimmed.split('.');
    const cleanFraction = fraction.replace(/0+$/, '');
    return cleanFraction ? `${whole}.${cleanFraction}` : whole;
  }

  private static speakDecimal(value: string): string {
    return value.replace('.', ' point ');
  }

  /**
   * Friendly spoken amount for balances, history and alerts.
   * Rounds to 2 decimal places (or 4 for amounts below 1) and says "about" when rounded,
   * so "9998.9999900" is read as "about 9999 XLM" instead of a string of digits.
   */
  public static formatAmountForSpeech(amount: string, asset: string = 'XLM'): string {
    const exact = this.trimDecimal(amount);
    const numeric = Number(exact);
    if (!Number.isFinite(numeric)) {
      return `${this.speakDecimal(exact)} ${asset}`;
    }
    if (numeric === 0) return `0 ${asset}`;

    const decimals = numeric >= 1 ? 2 : 4;
    const rounded = this.trimDecimal(numeric.toFixed(decimals));
    const isRounded = rounded !== exact && Number(rounded) !== numeric;
    if (rounded === '0' || Number(rounded) === 0) {
      return `less than 0 point 0 0 0 1 ${asset}`;
    }
    return `${isRounded ? 'about ' : ''}${this.speakDecimal(rounded)} ${asset}`;
  }

  /**
   * Exact spoken amount (no rounding) for anything the user is about to authorize.
   */
  public static formatExactAmountForSpeech(amount: string, asset: string = 'XLM'): string {
    return `${this.speakDecimal(this.trimDecimal(amount))} ${asset}`;
  }

  /**
   * Generate clear spoken review summary for explicit user authorization
   */
  public static formatReviewSummary(draft: PaymentDraftContext): string {
    const recipient = draft.recipient || '';
    const address = this.formatAddressForSpeech(recipient);
    const recipientText = draft.recipientName
      ? say('reviewRecipientNamed', { name: draft.recipientName, address })
      : say('reviewRecipientAddress', { address });

    const amountText = this.formatExactAmountForSpeech(draft.amount || '0', draft.asset || 'XLM');
    const feeText = draft.fee ? `${this.trimDecimal(draft.fee)} XLM` : 'standard network fee';
    const memoText = draft.memo ? say('reviewMemo', { memo: draft.memo }) : say('reviewNoMemo');
    const checksum = this.formatAddressChecksumForSpeech(recipient);
    const checksumText = checksum ? say('reviewChecksum', { checksum }) : '';
    const firstTimeText = draft.isFirstTimeRecipient ? say('reviewFirstTime') : '';

    return say('reviewSummary', {
      amount: amountText,
      recipient: recipientText,
      memo: memoText,
      fee: feeText,
      checksum: checksumText,
      firstTime: firstTimeText,
    });
  }

  /**
   * Prompt user to resolve ambiguous contact names
   */
  public static formatDisambiguationPrompt(candidates: DisambiguationCandidate[]): string {
    const candidateList = candidates
      .map((c) => `Option ${c.index}: ${c.name}, address ending in ${c.address.slice(-4).split('').join(' ')}`)
      .join('. ');

    const optionsHint = candidates.map((c) => `option ${c.index}`).join(', or ');
    return `I found ${candidates.length} contacts matching that name. ${candidateList}. Please say ${optionsHint}, or say the full name.`;
  }

  /**
   * Spoken prompt for missing payment fields
   */
  public static formatMissingFieldPrompt(field: 'recipient' | 'amount' | 'asset'): string {
    switch (field) {
      case 'recipient':
        return say('missingRecipient');
      case 'amount':
        return say('missingAmount');
      case 'asset':
        return say('missingAsset');
    }
  }

  /**
   * Spoken summary of a single history entry ("Received 25 point 5 XLM").
   */
  public static formatHistoryItemForSpeech(item: {
    type: string;
    direction?: string;
    amount?: string;
    assetCode?: string;
  }): string {
    const amount = item.amount
      ? this.formatAmountForSpeech(item.amount, item.assetCode || 'XLM')
      : 'an unknown amount';
    if (item.type === 'create_account') {
      return item.direction === 'outgoing'
        ? `Created a new account with ${amount}`
        : `Account opened with ${amount}`;
    }
    if (item.type === 'payment') {
      return item.direction === 'outgoing' ? `Sent ${amount}` : `Received ${amount}`;
    }
    return item.type.replace(/_/g, ' ');
  }
}
