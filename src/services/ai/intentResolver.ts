import { AIIntent } from './aiTypes';

export interface ExtractedEntities {
  amount?: string;
  asset?: 'XLM' | 'USDC';
  recipient?: string;
  memo?: string;
  choiceIndex?: number;
  speechSpeed?: number;
  screen?: string;
  /** Name to save a contact under. */
  contactName?: string;
  /** Address (G... or federation) for a new contact. */
  contactAddress?: string;
  /** Which recent counterparty to save: the last sender (incoming) or recipient (outgoing). */
  contactDirection?: 'incoming' | 'outgoing';
  /** What the QR scan is for. */
  scanPurpose?: 'pay' | 'contact';
  /** What to open on the Receive screen. */
  receiveView?: 'qr';
  /** Requested spoken language. */
  language?: 'en' | 'pcm';
}

export interface IntentResolutionResult {
  intent: AIIntent;
  confidence: number;
  entities: ExtractedEntities;
  rawText: string;
}

const WORD_TO_NUMBER: Record<string, string> = {
  zero: '0',
  one: '1',
  two: '2',
  three: '3',
  four: '4',
  five: '5',
  six: '6',
  seven: '7',
  eight: '8',
  nine: '9',
  ten: '10',
  fifteen: '15',
  twenty: '20',
  fifty: '50',
  hundred: '100',
};

export class IntentResolver {
  /**
   * Deterministically resolve intent and extract entities from spoken or typed input.
   * Supports standard English and common Nigerian English colloquial patterns.
   */
  public static resolve(input: string): IntentResolutionResult {
    const rawText = input.trim();
    const text = rawText.toLowerCase();

    // 1. Direct Stop / Silence / Quiet commands
    if (
      text === 'stop' ||
      text === 'quiet' ||
      text === 'shut up' ||
      text === 'hush' ||
      text === 'silence' ||
      text === 'oya stop'
    ) {
      return { intent: 'stop', confidence: 1.0, entities: {}, rawText };
    }

    // 2. Cancellation commands
    if (
      text === 'cancel' ||
      text === 'abort' ||
      text === 'never mind' ||
      text === 'forget it' ||
      text === 'forget am' ||
      text === 'abeg cancel' ||
      text === 'stop payment' ||
      text.includes('cancel payment') ||
      text.includes('cancel this')
    ) {
      return { intent: 'cancel', confidence: 1.0, entities: {}, rawText };
    }

    // 2.1 Language switching ("speak pidgin", "talk english", "abeg talk pidgin")
    if (
      /\b(pidgin|english)\b/.test(text) &&
      /\b(speak|talk|use|switch|change|set|reply|answer|language)\b/.test(text)
    ) {
      return {
        intent: 'set_language',
        confidence: 0.95,
        entities: { language: text.includes('pidgin') ? 'pcm' : 'en' },
        rawText,
      };
    }

    // 2.2 Explicit payment authorization. Only deliberate phrases count:
    // "yes", "ok", "continue" or numbers must NEVER authorize a payment.
    if (this.isExplicitPaymentConfirmation(text)) {
      return { intent: 'confirm_payment', confidence: 1.0, entities: {}, rawText };
    }

    // 2.3 Generic affirmations (never authorize anything on their own)
    if (this.isAffirmation(text)) {
      return { intent: 'affirm', confidence: 0.9, entities: {}, rawText };
    }

    // 2.35 Contacts without dictating addresses
    const recent = this.extractSaveRecentContact(text);
    if (recent) {
      return { intent: 'save_recent_contact', confidence: 0.95, entities: recent, rawText };
    }
    // "add a contact", "add Daniel as a contact", "I want to save a new contact", "new contact"
    if (
      /\b(add|save|create|store)\b.*\bcontact\b/.test(text) ||
      /\bnew contact\b/.test(text)
    ) {
      return {
        intent: 'add_contact',
        confidence: 0.9,
        entities: this.extractNewContact(rawText),
        rawText,
      };
    }

    // 2.355 Cash out to a bank account (before "send", which "send 5000 naira to my bank" contains)
    if (/\b(cash ?out|withdraw|withdrawal)\b/.test(text) || /\b(to|into) my bank\b/.test(text)) {
      return { intent: 'cash_out', confidence: 0.95, entities: {}, rawText };
    }

    // 2.36 Receipts
    if (/\breceipt\b/.test(text)) {
      return { intent: 'share_receipt', confidence: 0.95, entities: {}, rawText };
    }

    // 2.4 USDC trustline setup and QR scanning
    if (
      /\b(enable|add|activate|set ?up|turn on|allow)\b.*\busdc\b/.test(text) ||
      text.includes('usdc trustline') ||
      text.includes('trust usdc')
    ) {
      return { intent: 'enable_usdc', confidence: 0.95, entities: {}, rawText };
    }
    // 2.45 QR codes. Order matters: "scan the QR code" opens the camera, while
    // "show my QR code" opens MY code for a sighted sender.
    const mentionsQr = /\bq\s?r\b|qr code|barcode/.test(text);
    const wantsScanner =
      /\bscan(ner|ning)?\b/.test(text) ||
      /\b(qr|code)\s+reader\b/.test(text) ||
      (mentionsQr && /\b(camera|read)\b/.test(text));
    if (wantsScanner) {
      return {
        intent: 'scan_qr',
        confidence: 0.95,
        entities: { scanPurpose: text.includes('contact') ? 'contact' : 'pay' },
        rawText,
      };
    }

    // 2.46 Payment request: "request 20 XLM", "ask for 5 USDC for rent", "create a payment link"
    if (
      /\b(request|invoice|bill)\b/.test(text) ||
      text.includes('payment link') ||
      /\bask (?:someone |somebody |them |him |her |people )?(?:to pay|for)\b/.test(text)
    ) {
      const entities = this.extractPaymentEntities(text);
      delete entities.recipient;
      if (!entities.memo) {
        const forMatch = text.match(/\b(?:xlm|usdc|lumens?|dollars?|\d)\s+for\s+([a-z0-9][a-z0-9 _-]{0,27})$/);
        if (forMatch) entities.memo = forMatch[1].trim();
      }
      return { intent: 'request_payment', confidence: 0.95, entities, rawText };
    }

    // 2.47 Show my QR code to a sighted sender
    if (mentionsQr && /\b(show|display|my|sighted|share|present|bring|open|see)\b/.test(text)) {
      return { intent: 'receive_funds', confidence: 0.95, entities: { receiveView: 'qr' }, rawText };
    }

    // 2.45 Restore an existing wallet from a recovery phrase
    if (/\brestore\b/.test(text) && /\b(wallet|account|phrase|words)\b/.test(text)) {
      return { intent: 'navigate', confidence: 0.95, entities: { screen: 'restore' }, rawText };
    }

    // 2.5 Wallet Creation / Onboarding / Setup commands (Standard English & Colloquial patterns)
    if (
      text.includes('create wallet') ||
      text.includes('create a wallet') ||
      text.includes('make a wallet') ||
      text.includes('make wallet') ||
      text.includes('new wallet') ||
      text.includes('sign me up') ||
      text.includes('signup') ||
      text.includes('sign up') ||
      text.includes('onboard me') ||
      text.includes('onboard') ||
      text.includes('set up a wallet') ||
      text.includes('setup a wallet') ||
      text.includes('setup wallet') ||
      text.includes('set up wallet') ||
      text.includes('open a wallet') ||
      text.includes('open a new wallet') ||
      text.includes('open an account') ||
      text.includes('make account') ||
      text.includes('generate wallet') ||
      text.includes('create account') ||
      text.includes('create my wallet') ||
      text.includes('help me create') ||
      text.includes('want to create') ||
      text.includes('want create') ||
      text.includes('wan create') ||
      text.includes('get started') ||
      text.includes('start a wallet') ||
      text.includes('register') ||
      text === 'create' ||
      text.includes('start wallet') ||
      text.includes('create new wallet')
    ) {
      return { intent: 'create_wallet', confidence: 1.0, entities: {}, rawText };
    }

    // 2.6 Navigation commands ("open the wallet page", "go to settings", etc.)
    if (
      text.includes('open ') ||
      text.includes('go to ') ||
      text.includes('show me the ') ||
      text.includes('take me to ')
    ) {
      if (text.includes('wallet page') || text.includes('wallet screen') || text === 'open wallet' || text === 'go to wallet') {
        return { intent: 'navigate', confidence: 0.95, entities: { screen: 'wallet' }, rawText };
      }
      if (text.includes('settings')) {
        return { intent: 'navigate', confidence: 0.95, entities: { screen: 'settings' }, rawText };
      }
      if (text.includes('contact')) {
        return { intent: 'navigate', confidence: 0.95, entities: { screen: 'contacts' }, rawText };
      }
      if (text.includes('history') || text.includes('transactions')) {
        return { intent: 'navigate', confidence: 0.95, entities: { screen: 'history' }, rawText };
      }
      if (text.includes('receive')) {
        return { intent: 'navigate', confidence: 0.95, entities: { screen: 'receive' }, rawText };
      }
      if (text.includes('send')) {
        return { intent: 'navigate', confidence: 0.95, entities: { screen: 'send' }, rawText };
      }
      if (text.includes('recovery phrase') || text.includes('backup')) {
        return { intent: 'navigate', confidence: 0.95, entities: { screen: 'backup-verify' }, rawText };
      }
      if (text.includes('home')) {
        return { intent: 'navigate', confidence: 0.95, entities: { screen: 'home' }, rawText };
      }
    }

    // 3. Repeat commands
    if (
      text === 'repeat' ||
      text === 'say that again' ||
      text === 'say again' ||
      text === 'come again' ||
      text === 'pardon' ||
      text === 'repeat that' ||
      text.includes('what did you say')
    ) {
      return { intent: 'repeat', confidence: 1.0, entities: {}, rawText };
    }

    // 4. Greetings and Conversational Openers
    if (
      text === 'hello' ||
      text === 'hi' ||
      text === 'hey' ||
      text.startsWith('hello') ||
      text.startsWith('hi ') ||
      text.startsWith('hey ') ||
      text.includes('how far') ||
      text.includes('how are you') ||
      text.includes('good morning') ||
      text.includes('good afternoon') ||
      text.includes('good evening')
    ) {
      return { intent: 'greeting', confidence: 1.0, entities: {}, rawText };
    }

    // 5. Help commands
    if (
      text === 'help' ||
      text === 'what can you do' ||
      text === 'commands' ||
      text === 'what can i say' ||
      text === 'how does this work' ||
      text.includes('wetin you fit do') ||
      text.includes('help me')
    ) {
      return { intent: 'help', confidence: 1.0, entities: {}, rawText };
    }

    // 5. Speech rate adjustment
    if (
      text.includes('speak slower') ||
      text.includes('talk slow') ||
      text.includes('too fast') ||
      text.includes('reduce speed')
    ) {
      return {
        intent: 'adjust_speech',
        confidence: 0.95,
        entities: { speechSpeed: 0.8 },
        rawText,
      };
    }
    if (
      text.includes('speak faster') ||
      text.includes('talk fast') ||
      text.includes('increase speed')
    ) {
      return {
        intent: 'adjust_speech',
        confidence: 0.95,
        entities: { speechSpeed: 1.2 },
        rawText,
      };
    }

    // 6. Choice / Disambiguation confirmation
    // e.g. "option 1", "number 2", "first one", "second", "yes", "confirm", "proceed", "send am"
    const choiceMatch = this.extractChoice(text);
    if (choiceMatch !== undefined) {
      return {
        intent: 'confirm_choice',
        confidence: 0.9,
        entities: { choiceIndex: choiceMatch },
        rawText,
      };
    }

    // 7. Check Balance inquiries
    if (
      text.includes('balance') ||
      text.includes('how much') ||
      text.includes('how many xlm') ||
      text.includes('wetin dey inside') ||
      text.includes('wetin be my balance') ||
      text.includes('my funds') ||
      text.includes('check wallet')
    ) {
      return { intent: 'check_balance', confidence: 0.95, entities: {}, rawText };
    }

    // 8. Receive / Address inquiries
    if (
      text.includes('receiv') ||
      text.includes('address') ||
      text.includes('public key') ||
      text.includes('qr code') ||
      text.includes('deposit')
    ) {
      return { intent: 'receive_funds', confidence: 0.95, entities: {}, rawText };
    }

    // 9. Transaction history
    if (
      text.includes('history') ||
      text.includes('recent transactions') ||
      text.includes('past transactions') ||
      text.includes('activity') ||
      text.includes('wetin i spend') ||
      text.includes('last payment')
    ) {
      return { intent: 'view_history', confidence: 0.9, entities: {}, rawText };
    }

    // 10. Add contact
    if (
      (text.includes('add contact') || text.includes('save contact') || text.includes('new contact')) &&
      text.includes('g')
    ) {
      const parts = text.split(' ');
      const gIndex = parts.findIndex((p) => p.startsWith('g') && p.length === 56);
      if (gIndex !== -1) {
        const address = parts[gIndex].toUpperCase();
        const nameParts = parts.filter(
          (p, idx) =>
            idx !== gIndex &&
            !['add', 'contact', 'save', 'new', 'as', 'with', 'address', 'named'].includes(p)
        );
        const name = nameParts.join(' ').trim();
        return {
          intent: 'add_contact',
          confidence: 0.9,
          entities: { recipient: address, memo: name },
          rawText,
        };
      }
    }

    // 11. List / Find Contacts
    if (
      text === 'contacts' ||
      text.includes('my contacts') ||
      text.includes('list contacts') ||
      text.includes('show contacts') ||
      text.includes('who dey my contact')
    ) {
      return { intent: 'list_contacts', confidence: 0.9, entities: {}, rawText };
    }

    // 12. Send payment intent & entity extraction
    if (
      text.includes('send') ||
      text.includes('pay') ||
      text.includes('transfer') ||
      text.includes('give')
    ) {
      const entities = this.extractPaymentEntities(text);
      return {
        intent: 'send_payment',
        confidence: 0.95,
        entities,
        rawText,
      };
    }

    // Fallback: check if user just answered with an amount or recipient during a flow
    const entities = this.extractPaymentEntities(text);
    if (entities.amount || entities.recipient) {
      return {
        intent: 'send_payment',
        confidence: 0.7,
        entities,
        rawText,
      };
    }

    return {
      intent: 'unknown',
      confidence: 0.2,
      entities: {},
      rawText,
    };
  }

  /**
   * Deliberate payment-authorization phrases. "confirm" on its own is accepted because it
   * is a specific, intentional word; generic agreement ("yes", "ok") is not.
   */
  private static isExplicitPaymentConfirmation(text: string): boolean {
    const t = text.replace(/[.!,]/g, '').trim();
    return /^(yes |yes i |i )?(confirm|confirmed|confirm (the |this |my )?payment|confirm and send|authori[sz]e|authori[sz]e (the |this |my )?payment|send (the |this )?payment now)$/.test(
      t
    );
  }

  private static capitalizeName(raw: string): string {
    return raw
      .replace(/\b(to|in|into)\s+(my\s+)?contacts?\b.*$/, '')
      .replace(/[.!,?]/g, ' ')
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 4)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
      .join(' ');
  }

  /**
   * "Save the last sender as Amina", "add that person as David", "save recipient as Mum".
   */
  private static extractSaveRecentContact(text: string): ExtractedEntities | null {
    const match = text.match(
      /^(?:please\s+)?(?:save|add|store)\s+(?:the\s+|that\s+|this\s+|my\s+)?(?:last\s+|latest\s+|recent\s+)?(sender|payer|person|recipient|receiver|him|her|them)\b(?:\s+(?:as|to\s+contacts\s+as|named|called)\s+(.+))?$/
    );
    if (!match) return null;
    const who = match[1];
    const name = match[2] ? this.capitalizeName(match[2]) : undefined;
    return {
      contactDirection: who === 'recipient' || who === 'receiver' ? 'outgoing' : 'incoming',
      contactName: name || undefined,
    };
  }

  /**
   * "Add contact Amina G...", "add contact Amina, amina star example dot com".
   */
  private static extractNewContact(rawText: string): ExtractedEntities {
    let rest = rawText.trim();
    let address: string | undefined;

    const g = rest.match(/\b(G[A-Z2-7]{55})\b/i);
    if (g) {
      address = g[1].toUpperCase();
      rest = rest.replace(g[0], ' ');
    } else {
      const typedFed = rest.match(/([^\s*]+\*[^\s*]+\.[^\s*]+)/);
      const spokenFed = rest.match(
        /([a-z0-9._-]+)\s+(?:star|asterisk)\s+([a-z0-9-]+(?:\s+dot\s+[a-z0-9-]+)+)/i
      );
      if (typedFed) {
        address = typedFed[1].toLowerCase();
        rest = rest.replace(typedFed[0], ' ');
      } else if (spokenFed) {
        address = `${spokenFed[1]}*${spokenFed[2].replace(/\s+dot\s+/gi, '.')}`.toLowerCase();
        rest = rest.replace(spokenFed[0], ' ');
      }
    }

    const filler = new Set([
      'add', 'save', 'new', 'create', 'store', 'a', 'an', 'contact', 'as', 'with', 'address', 'named',
      'called', 'for', 'the', 'their', 'his', 'her', 'is', 'and', 'please', 'i', 'want', 'to',
      'would', 'like', 'need', 'can', 'you', 'me', 'help', 'my', 'person', 'someone', 'somebody',
      "i'd", "let's", 'lets', 'go', 'ahead', 'contacts', 'list', 'in', 'into', 'of', 'friend',
    ]);
    const nameWords = rest
      .replace(/[.,!?]/g, ' ')
      .split(/\s+/)
      .filter((w) => w && !filler.has(w.toLowerCase()));
    const contactName = nameWords.length ? this.capitalizeName(nameWords.join(' ')) : undefined;

    return {
      contactName,
      contactAddress: address,
      // Backward-compatible fields
      recipient: address && address.startsWith('G') ? address : undefined,
      memo: contactName ? contactName.toLowerCase() : undefined,
    };
  }

  private static isAffirmation(text: string): boolean {
    const t = text.replace(/[.!,]/g, '').trim();
    return [
      'yes',
      'yeah',
      'yep',
      'ok',
      'okay',
      'sure',
      'proceed',
      'continue',
      'go ahead',
      'send am',
      'do it',
      'alright',
    ].includes(t);
  }

  private static extractChoice(text: string): number | undefined {
    if (text === 'first' || text === 'first one' || text === 'option 1' || text === 'number 1' || text === '1') {
      return 1;
    }
    if (text === 'second' || text === 'second one' || text === 'option 2' || text === 'number 2' || text === '2') {
      return 2;
    }
    if (text === 'third' || text === 'third one' || text === 'option 3' || text === 'number 3' || text === '3') {
      return 3;
    }
    return undefined;
  }

  private static extractPaymentEntities(text: string): ExtractedEntities {
    const entities: ExtractedEntities = {};

    // 1. Asset extraction
    if (text.includes('usdc') || text.includes('dollar') || text.includes('dollars')) {
      entities.asset = 'USDC';
    } else {
      entities.asset = 'XLM';
    }

    // 2. Amount extraction
    // Match numeric formats like "10", "5.5", "0.25"
    const numberMatch = text.match(/\b\d+(\.\d+)?\b/);
    if (numberMatch) {
      entities.amount = numberMatch[0];
    } else {
      // Check written word numbers
      for (const [word, num] of Object.entries(WORD_TO_NUMBER)) {
        const regex = new RegExp(`\\b${word}\\b`, 'i');
        if (regex.test(text)) {
          entities.amount = num;
          break;
        }
      }
    }

    // 3. Memo extraction
    const memoMatch = text.match(/\b(memo|with memo|saying)\s+([a-zA-Z0-9_\-\s]+)$/i);
    if (memoMatch && memoMatch[2]) {
      entities.memo = memoMatch[2].trim().slice(0, 28);
    }

    // 4. Recipient extraction
    // Look for G-address
    const gAddressMatch = text.match(/\b(G[A-Z0-9]{55})\b/i);
    if (gAddressMatch) {
      entities.recipient = gAddressMatch[1].toUpperCase();
    } else {
      // Strip memo part before matching recipient
      const textWithoutMemo = text.replace(/\b(memo|with\s+memo|saying)\b.*$/i, '').trim();
      const toMatch = textWithoutMemo.match(/\b(?:to|give|pay)\s+([a-zA-Z]+(?:\s+[a-zA-Z]+)?)/i);
      if (toMatch && toMatch[1]) {
        const candidate = toMatch[1].trim();
        const stopWords = ['send', 'pay', 'transfer', 'xlm', 'lumens', 'usdc', 'dollars', 'the', 'some', 'my', 'with'];
        const words = candidate.split(/\s+/).filter((w) => !stopWords.includes(w.toLowerCase()));
        if (words.length > 0) {
          const capitalized = words
            .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
            .join(' ');
          entities.recipient = capitalized;
        }
      }
    }

    return entities;
  }
}
