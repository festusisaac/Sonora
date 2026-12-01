import {
  ConversationTurn,
  AIResponse,
  AIIntent,
  AIToolCall,
  AIToolResult,
  PaymentDraftContext,
  DisambiguationCandidate,
} from './aiTypes';
import { WALLET_TOOLS } from './toolRegistry';
import { ToolDispatcher } from './toolDispatcher';
import { ProviderFactory } from './providers/ProviderFactory';
import { IntentResolver, IntentResolutionResult } from './intentResolver';
import { ConversationContextManager } from './contextManager';
import { ProactiveGuidance } from './proactiveGuidance';
import { TTSService } from '../speech/tts';
import { useAIStore } from '../../store/aiStore';
import { useWalletStore } from '../../store/walletStore';
import { useTransactionStore } from '../../store/transactionStore';
import { VoiceBackupService } from '../wallet/voiceBackupService';
import { WalletKeyStorage } from '../security/walletKeyStorage';
import { LocalPreferencesService, PREFERENCE_KEYS } from '../storage/localStorage';
import { ReceiptService, ReceiptData } from '../receipts/receiptService';
import { LanguageService } from '../i18n/language';
import { VoicePrefs } from '../preferences/voicePreferences';
import { say } from '../i18n/phrases';
import { ContactService } from '../contacts/contactService';
import { StellarFederationService } from '../stellar/stellarFederationService';
import { ScreenCommands } from './screenCommands';
import { useContactDraftStore } from '../../store/contactDraftStore';
import { StellarTransactionHistoryService } from '../stellar/stellarTransactionHistoryService';
import { validateStellarAddress } from '../stellar/validation';
import { HapticsService } from '../device/haptics';
import * as Clipboard from 'expo-clipboard';
import type { ClipboardPaymentCandidate } from '../clipboard/clipboardAddressDetector';

export type NavigationTarget =
  | string
  | { pathname: string; params?: Record<string, string> };

/** Intents that may leave an in-progress payment conversation without losing the draft. */
const WORKFLOW_ESCAPE_INTENTS: AIIntent[] = [
  'navigate',
  'help',
  'list_contacts',
  'receive_funds',
  'view_history',
  'scan_qr',
  'request_payment',
  'enable_usdc',
  'greeting',
  'save_recent_contact',
  'add_contact',
  'share_receipt',
  'cash_out',
];

/** Maximum number of AI tool calls executed for a single user utterance. */
const MAX_TOOL_CALLS_PER_TURN = 3;

/** `isPrivate`: the text contains money amounts governed by Settings › Speak money aloud. */
type ToolHandlingOutcome = { text?: string; response?: AIResponse; isPrivate?: boolean };

const PRIVACY_QUESTION =
  'Someone nearby might hear this. Read it aloud, or show it on screen only?';

export class SonoraAIOrchestrator {
  private static instance: SonoraAIOrchestrator;
  private contextManager: ConversationContextManager;
  private onNavigate?: (target: NavigationTarget) => void;
  private currentScreen = '/';
  /** Incremented whenever the user cancels; in-flight work from older generations is dropped. */
  private workflowGeneration = 0;
  /** Money details waiting for "read aloud" / "screen only". */
  private pendingPrivateText: string | null = null;
  /** An address the user copied in another app, waiting for "yes, send" / "no". */
  private pendingClipboardOffer: (ClipboardPaymentCandidate & { recipientName?: string }) | null = null;
  private clipboardOfferDialogId: number | null = null;

  private constructor() {
    this.contextManager = new ConversationContextManager();
  }

  /** True while a payment, contact choice or other question is in progress. */
  public isBusy(): boolean {
    const step = this.contextManager.getStep();
    return (
      step !== 'idle' ||
      this.pendingPrivateText !== null ||
      this.pendingClipboardOffer !== null ||
      useContactDraftStore.getState().active ||
      VoiceBackupService.hasActivePhraseSession() ||
      VoiceBackupService.hasActiveVerifySession()
    );
  }

  /**
   * Remembers a copied payment address and returns the question to ask about it.
   * Nothing is sent: accepting only starts a normal payment draft (review + fingerprint).
   */
  public async prepareClipboardOffer(
    candidate: ClipboardPaymentCandidate
  ): Promise<{ title: string; message: string }> {
    let recipientName: string | undefined;
    try {
      const contacts = await ContactService.getContacts();
      recipientName = contacts.find(
        (c) => c.address === candidate.destination || c.federationAddress === candidate.destination
      )?.name;
    } catch {
      // Contacts are optional here
    }
    this.pendingClipboardOffer = { ...candidate, recipientName };

    const who = candidate.isFederation
      ? candidate.destination.replace('*', ' star ').replace(/\./g, ' dot ')
      : `an address ending in ${ProactiveGuidance.formatAddressChecksumForSpeech(candidate.destination, 4)}`;
    const saved = recipientName ? `, saved as ${recipientName}` : '';
    const amount = candidate.amount
      ? ` It asks for ${ProactiveGuidance.formatExactAmountForSpeech(candidate.amount, candidate.assetCode)}.`
      : '';
    return {
      title: 'Send money to the address you copied?',
      message: `I found ${who}${saved} on your clipboard.${amount} Make sure it is the address you were given. Say yes to send money to it, or say no.`,
    };
  }

  public setClipboardOfferDialog(id: number | null): void {
    this.clipboardOfferDialogId = id;
  }

  /** Closes the on-screen question when it was answered by voice. */
  private closeClipboardOfferDialog(): void {
    if (this.clipboardOfferDialogId === null) return;
    const id = this.clipboardOfferDialogId;
    this.clipboardOfferDialogId = null;
    // Imported lazily so the orchestrator stays free of UI imports in tests
    void import('../../components/sonora/Dialog').then(({ SonoraAlert }) => SonoraAlert.dismiss(id)).catch(() => {});
  }

  public declineClipboardOffer(): void {
    this.pendingClipboardOffer = null;
    this.closeClipboardOfferDialog();
  }

  /** Starts a payment draft to the copied address. `amount` may come from "send 10 XLM". */
  public async acceptClipboardOffer(amount?: string): Promise<AIResponse> {
    const offer = this.pendingClipboardOffer;
    this.pendingClipboardOffer = null;
    this.closeClipboardOfferDialog();
    if (!offer) {
      return await this.speakAndReturn('That copied address is no longer waiting. Copy it again and reopen SONORA.', 'unknown');
    }
    const effectivePublicKey = useWalletStore.getState().publicKey;
    this.contextManager.startPaymentWorkflow({
      recipient: offer.destination,
      recipientName: offer.recipientName,
      amount: amount || offer.amount,
      asset: offer.assetCode,
      memo: offer.memo,
    });
    if (amount || offer.amount) {
      return await this.executePaymentPreparation(effectivePublicKey);
    }
    const name = offer.recipientName
      ? offer.recipientName
      : offer.isFederation
        ? offer.destination
        : `the address ending in ${ProactiveGuidance.formatAddressChecksumForSpeech(offer.destination, 4)}`;
    const prompt = `Sending to ${name}. How much would you like to send?`;
    useAIStore.getState().setWorkflowStep('collecting_payment_details');
    await this.speak(prompt);
    return {
      text: prompt,
      intent: 'send_payment',
      workflowState: 'collecting_payment_details',
      suggestedQuickReplies: ['5 XLM', '10 XLM', 'Cancel'],
    };
  }

  /**
   * "Show my QR code", "request 20 XLM", "open the scanner". Opens the right part of the
   * screen directly instead of leaving the user to find it.
   */
  private async handleReceiveAndScanIntents(
    resolution: IntentResolutionResult,
    effectivePublicKey: string | null | undefined
  ): Promise<AIResponse | null> {
    const nonce = String(Date.now());

    if (resolution.intent === 'scan_qr') {
      const forContact = resolution.entities.scanPurpose === 'contact';
      this.onNavigate?.(
        forContact
          ? { pathname: '/send/scan', params: { purpose: 'contact', n: nonce } }
          : { pathname: '/send/scan', params: { n: nonce } }
      );
      // The scanner explains itself (or asks for the camera) as soon as it opens
      return await this.speakAndReturn(
        `Opening the QR code scanner${forContact ? ' to save a contact' : ''}.`,
        'scan_qr',
        ['Cancel']
      );
    }

    const showQr = resolution.intent === 'receive_funds' && resolution.entities.receiveView === 'qr';
    if (!showQr && resolution.intent !== 'request_payment') return null;

    if (!effectivePublicKey) {
      return await this.speakAndReturn(say('noWallet'), resolution.intent, ['Create Wallet']);
    }

    if (showQr) {
      this.onNavigate?.({ pathname: '/receive', params: { view: 'qr', n: nonce } });
      return await this.speakAndReturn(
        `Showing your QR code. Turn the screen toward the sender so they can scan it with their Stellar wallet. Your address ends in ${ProactiveGuidance.formatAddressChecksumForSpeech(effectivePublicKey, 4)}.`,
        'receive_funds',
        ['Request an amount', 'Home']
      );
    }

    const { amount, asset, memo } = resolution.entities;
    const toolResult = await ToolDispatcher.executeToolCall(
      {
        id: `call-request-${nonce}`,
        name: 'createPaymentRequest',
        parameters: { amount, assetCode: asset || 'XLM', memo },
      },
      effectivePublicKey
    );
    if (toolResult.error) {
      return await this.speakAndReturn(`I could not create that payment request. ${toolResult.error}`, 'request_payment');
    }
    this.onNavigate?.({
      pathname: '/receive',
      params: { request: '1', amount: amount || '', asset: asset || 'XLM', memo: memo || '', n: nonce },
    });
    const text = amount
      ? `Your payment request for ${ProactiveGuidance.formatExactAmountForSpeech(amount, asset || 'XLM')}${memo ? `, with memo ${memo},` : ''} is ready. A sighted sender can scan the QR code on the screen, or double tap Share request to send it by WhatsApp or email.`
      : 'I opened a payment request for any amount. To ask for an exact amount, say request, then the amount. For example: request 20 XLM.';
    return await this.speakAndReturn(text, 'request_payment', ['Share request', 'Home']);
  }

  // ---------------------------------------------------------------------------
  // Adding a contact by voice
  // ---------------------------------------------------------------------------

  /** Starts adding a contact: opens the form and asks for whatever is missing. */
  public async startAddContact(initial: { name?: string; address?: string } = {}): Promise<AIResponse> {
    useContactDraftStore.getState().start(initial);
    if (!this.currentScreen.startsWith('/contacts')) {
      this.onNavigate?.({ pathname: '/contacts', params: { add: '1', n: String(Date.now()) } });
    }
    return await this.askNextContactQuestion();
  }

  /** The scanner (or another screen) found the contact's address. */
  public async contactAddressFound(address: string): Promise<AIResponse> {
    const draft = useContactDraftStore.getState();
    if (!draft.active) draft.start({ address });
    else draft.setAddress(address);
    return await this.askNextContactQuestion();
  }

  private describeContactAddress(address: string): string {
    return address.includes('*')
      ? address.replace('*', ' star ').replace(/\./g, ' dot ')
      : `the address ending in ${ProactiveGuidance.formatAddressChecksumForSpeech(address, 4)}`;
  }

  private async askNextContactQuestion(): Promise<AIResponse> {
    const d = useContactDraftStore.getState();
    if (d.step === 'name') {
      const prefix = d.address ? `I have ${this.describeContactAddress(d.address)}. ` : "Let's add a contact. ";
      return await this.speakAndReturn(`${prefix}What is the person's name?`, 'add_contact', ['Cancel']);
    }
    if (d.step === 'address') {
      return await this.speakAndReturn(
        `Now ${d.name}'s Stellar address. You do not need to spell it. Say scan, to scan their QR code. Say last sender, if ${d.name} just paid you. Say paste, if you copied their address. Or say their federation address, like amina star lobstr dot co.`,
        'add_contact',
        ['Scan QR', 'Last sender', 'Paste', 'Cancel']
      );
    }
    return await this.speakAndReturn(
      `Save ${d.name}, ${this.describeContactAddress(d.address)}? Say yes to save, or no.`,
      'add_contact',
      ['Yes, save', 'No']
    );
  }

  /** Pulls a G-address or federation address (typed or spoken) out of what the user said. */
  private contactAddressFromSpeech(raw: string): string | null {
    const g = raw.match(/\bG[A-Z2-7]{55}\b/i);
    if (g && validateStellarAddress(g[0].toUpperCase()).isValid) return g[0].toUpperCase();
    const typed = raw.match(/([^\s*]+\*[^\s*]+\.[^\s*]+)/);
    if (typed) return typed[1].toLowerCase();
    const spoken = raw.match(/([a-z0-9._-]+)\s+(?:star|asterisk)\s+([a-z0-9-]+(?:\s+dot\s+[a-z0-9-]+)+)/i);
    if (spoken) return `${spoken[1]}*${spoken[2].replace(/\s+dot\s+/gi, '.')}`.toLowerCase();
    return null;
  }

  private cleanContactName(raw: string): string {
    const cleaned = raw
      .replace(/[.,!?"]/g, ' ')
      .replace(
        /^\s*(?:his|her|their|the)?\s*(?:name is|name's|it is|it's|its|call (?:him|her|them|it)|save (?:it|him|her|them)? ?as|add)\s+/i,
        ''
      )
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 40);
    return cleaned
      .split(' ')
      .filter(Boolean)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
      .join(' ');
  }

  private async handleContactDraftInput(
    input: string,
    resolution: IntentResolutionResult
  ): Promise<AIResponse | null> {
    const store = useContactDraftStore.getState();
    const lower = input.toLowerCase().replace(/[.!,?]/g, '').trim();
    const step = store.step;

    const saysNo = /^(no|nope|nah|no thanks|don'?t|do not)$/.test(lower);
    if (
      resolution.intent === 'cancel' ||
      /^(stop|never ?mind|forget it|leave it)$/.test(lower) ||
      (saysNo && step !== 'confirm')
    ) {
      store.reset();
      return await this.speakAndReturn('Okay. I did not save a contact.', 'cancel');
    }

    // Clear commands about something else end the contact conversation
    const elsewhere: AIIntent[] = [
      'check_balance',
      'send_payment',
      'receive_funds',
      'view_history',
      'navigate',
      'request_payment',
      'help',
      'cash_out',
      'list_contacts',
    ];
    // Checked only after the step's own answers ("last sender" contains "send")
    const leaveFor = (): null => {
      store.reset();
      return null;
    };

    if (step === 'name') {
      if (resolution.intent === 'scan_qr' || /\bscan\b/.test(lower)) {
        this.onNavigate?.({ pathname: '/send/scan', params: { purpose: 'contact', n: String(Date.now()) } });
        return await this.speakAndReturn('Opening the scanner. Point the camera at their QR code.', 'scan_qr');
      }
      if (elsewhere.includes(resolution.intent)) return leaveFor();
      const name = this.cleanContactName(input);
      if (!name || name.length < 2) {
        return await this.speakAndReturn("I didn't catch the name. What is the person's name?", 'add_contact', ['Cancel']);
      }
      store.setName(name);
      return await this.askNextContactQuestion();
    }

    if (step === 'address') {
      if (resolution.intent === 'scan_qr' || /\b(scan|qr|camera)\b/.test(lower)) {
        this.onNavigate?.({ pathname: '/send/scan', params: { purpose: 'contact', n: String(Date.now()) } });
        return await this.speakAndReturn(`Opening the scanner. Point the camera at ${store.name}'s QR code.`, 'scan_qr');
      }
      if (/\b(last|recent|latest)\b/.test(lower) && /\b(sender|payer|person|paid|payment|one)\b/.test(lower)) {
        const publicKey = useWalletStore.getState().publicKey;
        if (!publicKey) return await this.speakAndReturn(say('noWallet'), 'add_contact');
        try {
          const page = await StellarTransactionHistoryService.getAccountPaymentHistory(publicKey, { limit: 20 });
          const last = page.items.find((i) => i.direction === 'incoming');
          if (!last) {
            return await this.speakAndReturn(
              'No one has paid this wallet yet. Say scan, paste, or their federation address.',
              'add_contact'
            );
          }
          store.setAddress(last.counterparty);
          return await this.askNextContactQuestion();
        } catch {
          return await this.speakAndReturn('I could not load your recent payments. Say scan or paste instead.', 'add_contact');
        }
      }
      if (/\b(paste|clipboard|copied)\b/.test(lower)) {
        let copied = '';
        try {
          copied = (await Clipboard.getStringAsync()) || '';
        } catch {
          copied = '';
        }
        const fromClipboard = this.contactAddressFromSpeech(copied);
        if (!fromClipboard) {
          return await this.speakAndReturn(
            'I did not find a Stellar address in what you copied. Copy their address, then say paste again, or say scan.',
            'add_contact'
          );
        }
        store.setAddress(fromClipboard);
        return await this.askNextContactQuestion();
      }
      const spoken = this.contactAddressFromSpeech(input);
      if (spoken) {
        store.setAddress(spoken);
        return await this.askNextContactQuestion();
      }
      if (elsewhere.includes(resolution.intent)) return leaveFor();
      return await this.speakAndReturn(
        'I did not catch an address. Say scan, last sender, paste, or a federation address like amina star lobstr dot co.',
        'add_contact',
        ['Scan QR', 'Last sender', 'Paste', 'Cancel']
      );
    }

    // step === 'confirm'
    if (/\b(change|different|wrong)\b.*\bname\b/.test(lower)) {
      store.setName('');
      return await this.askNextContactQuestion();
    }
    if (/\b(change|different|wrong)\b.*\b(address|number)\b/.test(lower)) {
      store.setAddress('');
      return await this.askNextContactQuestion();
    }
    const yes =
      resolution.intent === 'affirm' ||
      resolution.intent === 'confirm_payment' ||
      /^(yes|yeah|yep|save|save it|save contact|okay|ok|correct|that's right|that is right)$/.test(lower);
    if (yes) {
      const { name, address } = store;
      try {
        const added = await ContactService.addContactFromInput(name, address);
        store.reset();
        void HapticsService.notificationSuccess();
        return await this.speakAndReturn(
          `Saved ${added.name}, address ending in ${ProactiveGuidance.formatAddressChecksumForSpeech(added.address, 4)}. You can now say: send 5 XLM to ${added.name}.`,
          'add_contact',
          ['Send XLM', 'List Contacts']
        );
      } catch (err) {
        store.setAddress('');
        const msg = err instanceof Error ? err.message : 'That address could not be saved.';
        return await this.speakAndReturn(`I could not save ${name}. ${msg} Let's try the address again.`, 'add_contact');
      }
    }
    if (saysNo || /^(no|wait)\b/.test(lower)) {
      return await this.speakAndReturn(
        'Okay, not saved yet. Say change name, change address, or cancel.',
        'add_contact',
        ['Change name', 'Change address', 'Cancel']
      );
    }
    return await this.speakAndReturn(
      `Say yes to save ${store.name}, or say change name, change address, or cancel.`,
      'add_contact',
      ['Yes, save', 'Cancel']
    );
  }

  public setCurrentScreen(screen: string): void {
    this.currentScreen = screen || '/';
  }

  public setOnNavigate(cb: ((target: NavigationTarget) => void) | undefined): void {
    this.onNavigate = cb;
  }

  public static getInstance(): SonoraAIOrchestrator {
    if (!SonoraAIOrchestrator.instance) {
      SonoraAIOrchestrator.instance = new SonoraAIOrchestrator();
    }
    return SonoraAIOrchestrator.instance;
  }

  public getContextManager(): ConversationContextManager {
    return this.contextManager;
  }

  /**
   * Cancels any in-progress payment conversation immediately — safe to call while
   * another request is still being processed (e.g. waiting on the AI or Horizon).
   */
  public async cancelActiveWorkflow(): Promise<AIResponse> {
    this.workflowGeneration++;
    const message = this.contextManager.cancelWorkflow();
    const store = useAIStore.getState();
    store.setWorkflowStep('idle');
    store.setActiveDraft(null);
    useTransactionStore.getState().clearTransaction();
    await this.speak(message);
    return { text: message, intent: 'cancel', suggestedQuickReplies: ['Check Balance', 'Send XLM'] };
  }

  /**
   * Main entry point: process user spoken or text input through the AI wallet pipeline.
   */
  public async processUserInput(
    rawInput: string,
    activePublicKey?: string | null
  ): Promise<AIResponse> {
    const input = rawInput.trim();
    if (!input) {
      return { text: "I didn't hear anything. How can I help you?", intent: 'unknown' };
    }

    const store = useAIStore.getState();
    store.setAssistantState('thinking');
    let effectivePublicKey = activePublicKey || useWalletStore.getState().publicKey;
    if (!effectivePublicKey) {
      await useWalletStore.getState().initializeFromStorage().catch(() => {});
      effectivePublicKey = useWalletStore.getState().publicKey;
    }

    const userTurn: ConversationTurn = {
      id: `turn-user-${Date.now()}`,
      role: 'user',
      content: input,
      timestamp: Date.now(),
    };
    this.contextManager.addTurn(userTurn);
    store.addMessage(userTurn);

    try {
      // 1. Fast-path intent resolution
      const resolution = IntentResolver.resolve(input);

      // Handle STOP command immediately
      if (resolution.intent === 'stop') {
        await TTSService.stop();
        return { text: '', intent: 'stop' };
      }

      // Commands owned by the open screen ("allow camera" on the scanner, ...)
      if (await ScreenCommands.tryHandle(input)) {
        return { text: '', intent: 'general_query' };
      }

      // Answer to "Read it aloud, or show it on screen only?"
      if (this.pendingPrivateText) {
        const pending = this.pendingPrivateText;
        const lower = input.toLowerCase();
        if (/\b(read|speak|say|tell)\b.*\b(aloud|out|it|me)\b|^read aloud$|^yes\b/.test(lower)) {
          this.pendingPrivateText = null;
          return await this.speakAndReturn(pending, 'check_balance');
        }
        if (/\bscreen\b|\bshow\b|\bdon'?t read\b|\bdo not read\b|\bno\b|\bprivate\b/.test(lower)) {
          this.pendingPrivateText = null;
          return await this.showOnScreenOnly(pending, 'check_balance');
        }
        this.pendingPrivateText = null; // anything else moves on
      }

      // Answer to "Send money to the address you copied?"
      if (this.pendingClipboardOffer) {
        const lower = input.toLowerCase().replace(/[.!,?]/g, '').trim();
        const saysNo =
          resolution.intent === 'cancel' ||
          /^(no|nope|nah|not now|no thanks|no thank you|skip|later|leave it|don'?t|do not|no o)\b/.test(lower);
        if (saysNo) {
          this.declineClipboardOffer();
          return await this.speakAndReturn('Okay. I will not use that address.', 'cancel');
        }
        const otherRecipient =
          resolution.intent === 'send_payment' &&
          resolution.entities.recipient &&
          resolution.entities.recipient !== this.pendingClipboardOffer.destination;
        if (
          !otherRecipient &&
          (resolution.intent === 'affirm' ||
            resolution.intent === 'confirm_payment' ||
            resolution.intent === 'send_payment')
        ) {
          return await this.acceptClipboardOffer(resolution.entities.amount);
        }
        this.declineClipboardOffer(); // anything else moves on
      }

      // Adding a contact by voice: name, then address, then "save?"
      if (useContactDraftStore.getState().active) {
        const contactReply = await this.handleContactDraftInput(input, resolution);
        if (contactReply) return contactReply;
      }

      // Active Hands-Free Voice Recovery Phrase Session (/wallet/create)
      if (VoiceBackupService.hasActivePhraseSession()) {
        const phraseRes = await VoiceBackupService.handlePhraseVoiceCommand(input);
        if (phraseRes.handled && phraseRes.speech) {
          if (phraseRes.navigateTo) {
            this.onNavigate?.(phraseRes.navigateTo);
          }
          await this.speak(phraseRes.speech, { redactFromAIHistory: true });
          return {
            text: '[Private recovery phrase step spoken securely]',
            intent: 'general_query',
            suggestedQuickReplies: ['Next', 'Repeat', 'Verify Backup'],
          };
        }
      }

      // Active Hands-Free Voice Verification Quiz (/wallet/backup-verify)
      if (VoiceBackupService.hasActiveVerifySession()) {
        const verifyRes = await VoiceBackupService.handleVerifyVoiceCommand(input);
        if (verifyRes.handled && verifyRes.speech) {
          if (verifyRes.navigateTo) {
            this.onNavigate?.(verifyRes.navigateTo);
          }
          await this.speak(verifyRes.speech, { redactFromAIHistory: true });
          return {
            text: verifyRes.speech,
            intent: 'general_query',
            suggestedQuickReplies: ['Option 1', 'Option 2', 'Option 3', 'Option 4'],
          };
        }
      }

      // Handle REPEAT command
      if (resolution.intent === 'repeat') {
        const lastSpoken =
          this.contextManager.getLastSpokenText() || store.lastSpokenMessage || 'There is nothing to repeat.';
        await this.speak(lastSpoken, { skipHistory: true });
        return { text: lastSpoken, intent: 'repeat' };
      }

      // Handle CANCEL command
      if (resolution.intent === 'cancel') {
        return await this.cancelActiveWorkflow();
      }

      // Handle SPEECH SPEED adjustment
      if (resolution.intent === 'adjust_speech' && resolution.entities.speechSpeed) {
        const newSpeed = resolution.entities.speechSpeed;
        await ToolDispatcher.executeToolCall({
          id: 'tool-speed',
          name: 'updateSpeechSpeed',
          parameters: { speed: newSpeed },
        });
        store.setSpeechSpeed(newSpeed);
        TTSService.setDefaultRate(newSpeed);
        const text = `Speech speed adjusted to ${newSpeed > 1 ? 'faster' : 'slower'}.`;
        await this.speak(text);
        return { text, intent: 'adjust_speech' };
      }

      // Language switching
      if (resolution.intent === 'set_language' && resolution.entities.language) {
        await LanguageService.set(resolution.entities.language);
        return await this.speakAndReturn(say('languageSet'), 'set_language');
      }

      // Contacts and receipts: precise commands, handled locally (online or offline)
      const quick = await this.handleContactAndReceiptIntents(resolution, input, effectivePublicKey);
      if (quick) return quick;

      // QR code, scanner and payment requests: precise screen commands, handled locally
      const screenCommand = await this.handleReceiveAndScanIntents(resolution, effectivePublicKey);
      if (screenCommand) return screenCommand;

      const currentStep = this.contextManager.getStep();
      const inPaymentWorkflow =
        currentStep === 'collecting_payment_details' ||
        currentStep === 'awaiting_review' ||
        currentStep === 'disambiguating_recipient';

      // Conversational interruption: checking balance while a payment draft is in progress
      if (resolution.intent === 'check_balance' && inPaymentWorkflow) {
        return await this.answerBalanceDuringWorkflow(effectivePublicKey, currentStep);
      }

      const escapesWorkflow = WORKFLOW_ESCAPE_INTENTS.includes(resolution.intent);

      // 2. State Machine: active disambiguation
      if (currentStep === 'disambiguating_recipient' && !escapesWorkflow) {
        return await this.handleDisambiguationStep(resolution, input, effectivePublicKey);
      }

      // 3. State Machine: collecting payment details
      if (currentStep === 'collecting_payment_details' && !escapesWorkflow) {
        return await this.handleCollectingStep(resolution, input, effectivePublicKey);
      }

      // 4. State Machine: awaiting review
      if (currentStep === 'awaiting_review' && !escapesWorkflow) {
        return await this.handleReviewStep(resolution, input, effectivePublicKey);
      }

      // Confirmation words with nothing waiting for confirmation
      if (resolution.intent === 'confirm_payment' || resolution.intent === 'affirm') {
        const text = say('nothingToConfirm');
        await this.speak(text);
        return { text, intent: resolution.intent, suggestedQuickReplies: ['Send XLM', 'Help'] };
      }

      // 5. Live AI Provider (Gemini) first for universal, context-aware understanding.
      // The deterministic IntentResolver is the fallback when offline or in Mock mode.
      const provider = ProviderFactory.getInstance().getProvider();
      if (provider.name !== 'MockAIProvider' && provider.isConfigured()) {
        const aiContext = this.buildAIContext(effectivePublicKey, currentStep);
        const liveResponse = await provider.generateResponse(
          this.contextManager.getTurns(),
          WALLET_TOOLS,
          aiContext
        );
        if (!liveResponse.isOfflineFallback) {
          return await this.executeAIResponse(liveResponse, input, effectivePublicKey);
        }
      }

      // 6. Offline / Mock Deterministic Intent Resolution
      return await this.handleOfflineIntent(resolution, input, effectivePublicKey, currentStep);
    } catch (err: unknown) {
      const errorMsg = err instanceof Error ? err.message : String(err);
      const text = say('somethingWrong', { error: errorMsg });
      await this.speak(text);
      return { text, intent: 'unknown' };
    } finally {
      store.setAssistantState('idle');
    }
  }

  // ---------------------------------------------------------------------------
  // Payment workflow steps
  // ---------------------------------------------------------------------------

  private async answerBalanceDuringWorkflow(
    effectivePublicKey: string | null | undefined,
    currentStep: string
  ): Promise<AIResponse> {
    const toolResult = await ToolDispatcher.executeToolCall(
      { id: `call-${Date.now()}`, name: 'getBalances', parameters: {} },
      effectivePublicKey
    );
    let balanceSpeech = 'I could not check your balance right now.';
    if (!toolResult.error && toolResult.result) {
      const balances = toolResult.result as { availableNativeBalance: string };
      balanceSpeech = `You currently have ${ProactiveGuidance.formatAmountForSpeech(balances.availableNativeBalance, 'XLM')} available to spend.`;
    }

    const draft = this.contextManager.getDraft();
    const who = draft.recipientName || (draft.recipient ? ProactiveGuidance.formatAddressForSpeech(draft.recipient) : '');
    let reminder = '';
    if (currentStep === 'awaiting_review' && draft.amount) {
      reminder = ` You have a payment ready: ${ProactiveGuidance.formatExactAmountForSpeech(draft.amount, draft.asset || 'XLM')} to ${who}. Say confirm payment to authorize it, or say cancel.`;
    } else if (currentStep === 'collecting_payment_details') {
      reminder = who
        ? ` You are preparing a payment to ${who}. How much would you like to send?`
        : ' Who would you like to send your payment to?';
    } else if (currentStep === 'disambiguating_recipient') {
      reminder = ' Which contact did you want to select?';
    }

    const fullResponse = `${balanceSpeech}${reminder}`;
    await this.speak(fullResponse);
    return {
      text: fullResponse,
      intent: 'check_balance',
      workflowState: currentStep as AIResponse['workflowState'],
      suggestedQuickReplies: currentStep === 'awaiting_review' ? ['Confirm Payment', 'Cancel'] : ['Cancel'],
    };
  }

  private async handleDisambiguationStep(
    resolution: IntentResolutionResult,
    input: string,
    effectivePublicKey: string | null | undefined
  ): Promise<AIResponse> {
    const store = useAIStore.getState();
    const draft = this.contextManager.getDraft();
    const candidates = draft.disambiguationCandidates || [];
    let chosen: DisambiguationCandidate | undefined;

    // Only an explicit option pick ("option 2", "second") or the spoken name selects a contact.
    // A bare "yes" never picks a recipient on the user's behalf.
    if (
      resolution.intent === 'confirm_choice' &&
      resolution.entities.choiceIndex &&
      candidates[resolution.entities.choiceIndex - 1]
    ) {
      chosen = candidates[resolution.entities.choiceIndex - 1];
    } else {
      const lowered = input.toLowerCase();
      const byName = candidates.filter((c) => lowered.includes(c.name.toLowerCase()));
      if (byName.length === 1) chosen = byName[0];
    }

    if (!chosen) {
      const prompt = ProactiveGuidance.formatDisambiguationPrompt(candidates);
      await this.speak(prompt);
      return { text: prompt, intent: 'confirm_choice', workflowState: 'disambiguating_recipient' };
    }

    this.contextManager.resolveDisambiguation(chosen);
    const updatedDraft = this.contextManager.getDraft();

    if (!updatedDraft.amount) {
      const prompt = `Selected ${chosen.name}, address ending in ${ProactiveGuidance.formatAddressChecksumForSpeech(chosen.address, 4)}. How much would you like to send?`;
      store.setWorkflowStep('collecting_payment_details');
      await this.speak(prompt);
      return {
        text: prompt,
        intent: 'send_payment',
        workflowState: 'collecting_payment_details',
        suggestedQuickReplies: ['5 XLM', '10 XLM', 'Cancel'],
      };
    }
    return await this.executePaymentPreparation(effectivePublicKey);
  }

  private async handleCollectingStep(
    resolution: IntentResolutionResult,
    input: string,
    effectivePublicKey: string | null | undefined
  ): Promise<AIResponse> {
    const updates: Partial<PaymentDraftContext> = {};
    if (resolution.entities.amount) updates.amount = resolution.entities.amount;
    if (resolution.entities.recipient) updates.recipient = resolution.entities.recipient;
    // Only change the asset when the user actually named one (the resolver defaults to XLM)
    if (resolution.entities.asset && /\b(usdc|dollars?|xlm|lumens?)\b/i.test(input)) {
      updates.asset = resolution.entities.asset;
    }
    if (resolution.entities.memo) updates.memo = resolution.entities.memo;

    // Answering "Who should I send it to?" with just a name ("Daniel"), an address,
    // or "amina star lobstr dot co"
    if (!updates.recipient && !this.contextManager.getDraft().recipient) {
      const answer = input.trim().replace(/[.!?]+$/, '').replace(/^(?:to|it'?s|send (?:it )?to)\s+/i, '');
      const spokenFed = StellarFederationService.normalizeSpoken(answer);
      if (/^G[A-Z2-7]{55}$/.test(answer.toUpperCase())) updates.recipient = answer.toUpperCase();
      else if (StellarFederationService.isFederationAddress(answer)) updates.recipient = answer;
      else if (StellarFederationService.isFederationAddress(spokenFed)) updates.recipient = spokenFed;
      else if (answer.length >= 2 && (await ContactService.findContacts(answer)).length > 0) updates.recipient = answer;
    }

    this.contextManager.updateDraft(updates);
    return await this.continuePaymentDraft(effectivePublicKey);
  }

  /** Asks for whatever is missing, or prepares the draft when complete. */
  private async continuePaymentDraft(
    effectivePublicKey: string | null | undefined
  ): Promise<AIResponse> {
    const store = useAIStore.getState();
    const currentDraft = this.contextManager.getDraft();

    if (!currentDraft.recipient) {
      const prompt = ProactiveGuidance.formatMissingFieldPrompt('recipient');
      store.setWorkflowStep('collecting_payment_details');
      await this.speak(prompt);
      return {
        text: prompt,
        intent: 'send_payment',
        workflowState: 'collecting_payment_details',
        suggestedQuickReplies: ['Scan QR Code', 'Cancel'],
      };
    }

    if (!currentDraft.amount) {
      const prompt = ProactiveGuidance.formatMissingFieldPrompt('amount');
      store.setWorkflowStep('collecting_payment_details');
      await this.speak(prompt);
      return {
        text: prompt,
        intent: 'send_payment',
        workflowState: 'collecting_payment_details',
        suggestedQuickReplies: ['5 XLM', '10 XLM', 'Cancel'],
      };
    }

    return await this.executePaymentPreparation(effectivePublicKey);
  }

  private async handleReviewStep(
    resolution: IntentResolutionResult,
    input: string,
    effectivePublicKey: string | null | undefined
  ): Promise<AIResponse> {
    const store = useAIStore.getState();
    const draft = this.contextManager.getDraft();

    if (resolution.intent === 'confirm_payment') {
      const prompt = say('openingAuth');
      store.setWorkflowStep('awaiting_authorization');
      // Already on the review screen: it starts authorization when the step changes
      if (!this.currentScreen.startsWith('/send/confirm')) {
        this.onNavigate?.({ pathname: '/send/confirm', params: { autoAuthorize: '1' } });
      }
      await this.speak(prompt);
      return {
        text: prompt,
        intent: 'confirm_payment',
        workflowState: 'awaiting_authorization',
        suggestedQuickReplies: ['Cancel'],
      };
    }

    if (resolution.intent === 'affirm' || resolution.intent === 'confirm_choice') {
      const prompt = say('needExactWords');
      await this.speak(prompt);
      return {
        text: prompt,
        intent: 'affirm',
        workflowState: 'awaiting_review',
        suggestedQuickReplies: ['Confirm Payment', 'Cancel'],
      };
    }

    // "Change it to Amina", "make it 20", "send it to Daniel instead": update the
    // payment and prepare a fresh review, instead of reading the old one again
    const change = await this.reviewChangeFromSpeech(resolution, input);
    if (change) {
      if (change.askFor) {
        // Back to collecting details, keeping everything except the part being changed
        const { recipient, recipientName, amount, asset, memo } = draft;
        this.contextManager.startPaymentWorkflow(
          change.askFor === 'recipient' ? { amount, asset, memo } : { recipient, recipientName, asset, memo }
        );
        useTransactionStore.getState().clearTransaction();
        store.setWorkflowStep('collecting_payment_details');
        store.setActiveDraft(this.contextManager.getDraft());
        const prompt =
          change.askFor === 'recipient'
            ? 'Okay. Who should I send it to? Say a contact name, or say list contacts.'
            : 'Okay. How much should I send?';
        await this.speak(prompt);
        return {
          text: prompt,
          intent: 'send_payment',
          workflowState: 'collecting_payment_details',
          suggestedQuickReplies: ['Cancel'],
        };
      }
      this.contextManager.updateDraft(change.updates);
      useTransactionStore.getState().clearTransaction();
      return await this.continuePaymentDraft(effectivePublicKey);
    }

    // "Repeat" (or anything unclear on the first try) reads the whole review again;
    // otherwise a short reminder, so the user is not buried in the full review
    if (resolution.intent === 'repeat' || /\b(repeat|again|read it|what was)\b/.test(input.toLowerCase())) {
      const review = ProactiveGuidance.formatReviewSummary(draft);
      await this.speak(review);
      return { text: review, intent: 'send_payment', workflowState: 'awaiting_review', suggestedQuickReplies: ['Confirm Payment', 'Cancel'] };
    }
    const who = draft.recipientName || 'this address';
    const short = `I did not catch a change. The payment of ${ProactiveGuidance.formatExactAmountForSpeech(draft.amount || '0', draft.asset || 'XLM')} to ${who} is still waiting. Say confirm payment, change the amount, change the recipient, repeat, or cancel.`;
    await this.speak(short);
    return {
      text: short,
      intent: 'send_payment',
      workflowState: 'awaiting_review',
      suggestedQuickReplies: ['Confirm Payment', 'Repeat', 'Cancel'],
    };
  }

  /**
   * Reads a change request on the payment review: a new amount, recipient or asset, or
   * a request to change one without saying the new value. Null when it is not a change.
   */
  private async reviewChangeFromSpeech(
    resolution: IntentResolutionResult,
    input: string
  ): Promise<{ updates: Partial<PaymentDraftContext>; askFor?: undefined } | { askFor: 'recipient' | 'amount'; updates?: undefined } | null> {
    const lower = input.toLowerCase().replace(/[.,!?]/g, ' ').replace(/\s+/g, ' ').trim();
    const draft = this.contextManager.getDraft();
    const updates: Partial<PaymentDraftContext> = {};

    // New amount: from the resolver, or "make it 20", "change the amount to 20"
    const amount = resolution.entities.amount || lower.match(/\b(\d+(?:\.\d{1,7})?)\b/)?.[1];
    if (amount && amount !== draft.amount) updates.amount = amount;

    if (/\b(usdc|dollars?)\b/.test(lower) && draft.asset !== 'USDC') updates.asset = 'USDC';
    else if (/\b(xlm|lumens?)\b/.test(lower) && draft.asset === 'USDC') updates.asset = 'XLM';

    // New recipient: a G-address, the resolver's recipient, or "to <name>" that is a saved contact
    const gAddress = input.match(/\bG[A-Z2-7]{55}\b/)?.[0];
    let recipient: string | undefined = gAddress;
    const said = resolution.entities.recipient?.trim();
    if (!recipient && said) {
      if (StellarFederationService.isFederationAddress(said)) recipient = said;
      else if (/[a-z]/i.test(said) && (await ContactService.findContacts(said)).length > 0) recipient = said;
    }
    if (!recipient) {
      const name = lower
        .match(/\b(?:to|for|pay)\s+([a-z][a-z' -]{1,30})$/)?.[1]
        ?.replace(/\b(instead|please|now|then|rather)\b/g, '')
        .trim();
      if (name && !/^(another|a different|someone|somebody|the|a)\b/.test(name)) {
        const matches = await ContactService.findContacts(name);
        if (matches.length > 0) recipient = name;
      }
    }
    if (recipient && recipient.toLowerCase() !== (draft.recipientName || draft.recipient || '').toLowerCase()) {
      updates.recipient = recipient;
      updates.recipientName = undefined;
    }

    if (Object.keys(updates).length > 0) return { updates };

    // "Change the recipient", "another contact", "wrong person": ask who
    if (/\b(another|different|other|wrong|change)\b.*\b(contact|person|recipient|address|name|someone|somebody)\b/.test(lower)) {
      return { askFor: 'recipient' };
    }
    if (/\b(change|different|wrong)\b.*\bamount\b/.test(lower)) return { askFor: 'amount' };
    return null;
  }

  // ---------------------------------------------------------------------------
  // Offline deterministic intents
  // ---------------------------------------------------------------------------

  private async handleOfflineIntent(
    resolution: IntentResolutionResult,
    input: string,
    effectivePublicKey: string | null | undefined,
    currentStep: string
  ): Promise<AIResponse> {
    switch (resolution.intent) {
      case 'create_wallet':
        return await this.createWalletByVoice(effectivePublicKey);

      case 'enable_usdc': {
        if (!effectivePublicKey) {
          return await this.speakAndReturn(
            'You need a wallet before you can add USDC. Say create a wallet to get started.',
            'enable_usdc',
            ['Create Wallet']
          );
        }
        this.onNavigate?.('/wallet?setup=usdc');
        return await this.speakAndReturn(
          'Opening USDC setup on your wallet screen. Adding USDC needs a one-time trustline, which locks 0 point 5 XLM as a reserve. Double tap Enable USDC and confirm with your fingerprint or PIN.',
          'enable_usdc'
        );
      }

      case 'scan_qr': {
        const forContact = resolution.entities.scanPurpose === 'contact';
        this.onNavigate?.(
          forContact ? { pathname: '/send/scan', params: { purpose: 'contact' } } : '/send/scan'
        );
        return await this.speakAndReturn(
          `Opening the QR code scanner${forContact ? ' to save a contact' : ''}. Hold your phone about 20 centimeters from the code and move it slowly. I will vibrate and speak as soon as I find it.`,
          'scan_qr'
        );
      }

      case 'navigate': {
        const screen = resolution.entities.screen || 'wallet';
        const toolResult = await ToolDispatcher.executeToolCall({
          id: `call-nav-${Date.now()}`,
          name: 'navigateToScreen',
          parameters: { screen },
        });
        const outcome = await this.handleToolCall(
          { id: 'nav', name: 'navigateToScreen', parameters: { screen } },
          toolResult,
          input,
          effectivePublicKey
        );
        return await this.speakAndReturn(outcome.text || 'Done.', 'navigate', [
          'Check Balance',
          'Send XLM',
          'Home',
        ]);
      }

      case 'check_balance': {
        if (!effectivePublicKey) {
          return await this.speakAndReturn(
            say('noWallet'),
            'check_balance',
            ['Create Wallet']
          );
        }
        const call: AIToolCall = { id: `call-${Date.now()}`, name: 'getBalances', parameters: {} };
        const toolResult = await ToolDispatcher.executeToolCall(call, effectivePublicKey);
        const outcome = await this.handleToolCall(call, toolResult, input, effectivePublicKey);
        return await this.deliver(outcome, 'check_balance', ['Send XLM', 'My Address', 'History']);
      }

      case 'receive_funds':
      case 'list_contacts':
      case 'view_history': {
        const name =
          resolution.intent === 'receive_funds'
            ? 'getReceivingAddress'
            : resolution.intent === 'list_contacts'
              ? 'listContacts'
              : 'getTransactionHistory';
        const call: AIToolCall = {
          id: `call-${Date.now()}`,
          name,
          parameters: name === 'getTransactionHistory' ? { limit: 3 } : {},
        };
        const toolResult = await ToolDispatcher.executeToolCall(call, effectivePublicKey);
        const outcome = await this.handleToolCall(call, toolResult, input, effectivePublicKey);
        return await this.deliver(outcome, resolution.intent, ['Check Balance', 'Send XLM']);
      }

      case 'send_payment': {
        this.contextManager.startPaymentWorkflow(resolution.entities);
        return await this.continuePaymentDraft(effectivePublicKey);
      }

      case 'greeting':
        return await this.speakAndReturn(
          say('greeting'),
          'greeting',
          ['Check Balance', 'Send XLM', 'My Address']
        );

      case 'help':
        return await this.speakAndReturn(this.getScreenGuidance(effectivePublicKey), 'help', [
          'Check Balance',
          'Send XLM',
          'My Address',
          'Contacts',
        ]);

      default: {
        const provider = ProviderFactory.getInstance().getProvider();
        const aiContext = this.buildAIContext(effectivePublicKey, currentStep);
        const aiResponse = await provider.generateResponse(
          this.contextManager.getTurns(),
          WALLET_TOOLS,
          aiContext
        );
        if (aiResponse.isOfflineFallback) {
          return await this.speakAndReturn(this.getScreenGuidance(effectivePublicKey), 'help', [
            'Check Balance',
            'Open Wallet',
            'Help',
          ]);
        }
        return await this.executeAIResponse(aiResponse, input, effectivePublicKey);
      }
    }
  }

  /**
   * Saving contacts without dictating addresses, and sharing receipts.
   * Returns null when the input is not one of these commands.
   */
  private async handleContactAndReceiptIntents(
    resolution: IntentResolutionResult,
    input: string,
    effectivePublicKey: string | null | undefined
  ): Promise<AIResponse | null> {
    const e = resolution.entities;

    if (resolution.intent === 'save_recent_contact') {
      const who = e.contactDirection === 'outgoing' ? 'recipient' : 'sender';
      if (!e.contactName) {
        return await this.speakAndReturn(
          `What name should I use? Say, save ${who} as, followed by their name.`,
          'save_recent_contact'
        );
      }
      const call: AIToolCall = {
        id: `call-save-${Date.now()}`,
        name: 'saveRecentContact',
        parameters: { name: e.contactName, which: who },
      };
      const result = await ToolDispatcher.executeToolCall(call, effectivePublicKey);
      const outcome = await this.handleToolCall(call, result, input, effectivePublicKey);
      return await this.speakAndReturn(outcome.text || 'Done.', 'save_recent_contact', [
        'List Contacts',
        'Send XLM',
      ]);
    }

    if (resolution.intent === 'add_contact') {
      return await this.startAddContact({ name: e.contactName, address: e.contactAddress });
    }

    if (resolution.intent === 'cash_out') {
      if (!effectivePublicKey) {
        return await this.speakAndReturn(say('noWallet'), 'cash_out', ['Create Wallet']);
      }
      this.onNavigate?.('/cashout');
      return await this.speakAndReturn(
        "Opening cash out. You can send between 1 and 10 USDC or XLM to Stellar's test provider, who pays it into a bank account. Choose the amount, then double tap Start Cash-Out.",
        'cash_out'
      );
    }

    if (resolution.intent === 'share_receipt') {
      const call: AIToolCall = { id: `call-receipt-${Date.now()}`, name: 'shareReceipt', parameters: {} };
      const result = await ToolDispatcher.executeToolCall(call, effectivePublicKey);
      const outcome = await this.handleToolCall(call, result, input, effectivePublicKey);
      if (outcome.response) return outcome.response;
      return await this.speakAndReturn(outcome.text || 'Done.', 'share_receipt');
    }

    return null;
  }

  /** Offline "create a wallet" flow (never overwrites an existing wallet). */
  private async createWalletByVoice(
    effectivePublicKey: string | null | undefined
  ): Promise<AIResponse> {
    const existingKey = effectivePublicKey || (await WalletKeyStorage.getPublicKey());
    if (existingKey) {
      this.onNavigate?.('/wallet');
      return await this.speakAndReturn(
        `You already have a Stellar wallet on this device, ending in ${ProactiveGuidance.formatAddressChecksumForSpeech(existingKey, 4)}. I did not create a new one, so your funds stay safe. Opening your wallet now.`,
        'create_wallet',
        ['Check Balance', 'Send XLM', 'My Address']
      );
    }

    // Created on the setup screen: a passkey, or a recovery PIN on phones without
    // passkeys. Nobody has to memorize or write down 24 words.
    this.onNavigate?.({ pathname: '/onboarding/setup', params: { auto: 'create' } });
    return await this.speakAndReturn(
      'Opening wallet setup. There are no words to remember.',
      'create_wallet',
      ['Check Balance', 'Help']
    );
  }

  // ---------------------------------------------------------------------------
  // AI tool execution
  // ---------------------------------------------------------------------------

  private buildAIContext(
    effectivePublicKey: string | null | undefined,
    workflowStep: string
  ): Record<string, unknown> {
    const wState = useWalletStore.getState();
    return {
      currentScreen: this.currentScreen,
      hasWallet: Boolean(effectivePublicKey),
      publicKeyPreview: effectivePublicKey
        ? `${effectivePublicKey.slice(0, 4)}...${effectivePublicKey.slice(-4)}`
        : null,
      isBackedUp: wState.isBackedUp,
      balances: wState.balances,
      workflowStep,
      language: LanguageService.get(),
    };
  }

  private getScreenGuidance(effectivePublicKey: string | null | undefined): string {
    if (this.currentScreen.includes('/wallet/create')) {
      return 'This is the optional 24-word backup. If your wallet uses a passkey, it is already backed up and you do not need these words. If you want them anyway, say read my phrase to hear them privately, four at a time, with headphones. Say done when you are finished.';
    }
    if (this.currentScreen.includes('/wallet/backup-verify')) {
      return 'This is the optional word check. For each of the 3 questions, say option 1, 2, 3, or 4, or say the word itself. You can leave at any time; it is not required.';
    }
    if (this.currentScreen.includes('/send/scan')) {
      return 'You are on the QR code scanner. Hold your phone about 20 centimeters from the code and move it slowly. I will vibrate and speak when I find it.';
    }
    if (!effectivePublicKey) {
      return 'You do not have an active wallet yet. Say create a wallet and I will generate and fund one on Stellar Testnet, or say open restore wallet to import an existing phrase.';
    }
    return say('helpGeneral');
  }

  /** Removes bulky or sensitive fields before a tool result is kept in AI history. */
  private sanitizeToolResultForHistory(result: AIToolResult): string {
    const payload = result.error ? { error: result.error } : result.result;
    const json = JSON.stringify(payload ?? null, (key, value) =>
      key === 'unsignedXdr' || key === 'signedXdr' ? undefined : value
    );
    return json.length > 1500 ? `${json.slice(0, 1500)}…` : json;
  }

  private async executeAIResponse(
    aiResponse: AIResponse,
    input: string,
    effectivePublicKey: string | null | undefined
  ): Promise<AIResponse> {
    const toolCalls = (aiResponse.toolCalls || []).slice(0, MAX_TOOL_CALLS_PER_TURN);

    if (toolCalls.length > 0) {
      const spokenParts: string[] = [];
      let anyPrivate = false;
      let lastToolName = '';

      for (const toolCall of toolCalls) {
        lastToolName = toolCall.name;
        const toolResult = await ToolDispatcher.executeToolCall(toolCall, effectivePublicKey);
        this.contextManager.addTurn({
          id: `tool-${Date.now()}-${toolCall.id}`,
          role: 'tool',
          content: this.sanitizeToolResultForHistory(toolResult),
          toolCallId: toolCall.id,
          toolName: toolCall.name,
          timestamp: Date.now(),
        });

        const outcome = await this.handleToolCall(toolCall, toolResult, input, effectivePublicKey);
        if (outcome.response) {
          // A workflow step took over (and already spoke). Speak anything gathered before it.
          return outcome.response;
        }
        if (outcome.text) spokenParts.push(outcome.text);
        if (outcome.isPrivate) anyPrivate = true;
      }

      if (spokenParts.length > 0) {
        return await this.deliver(
          { text: spokenParts.join(' '), isPrivate: anyPrivate },
          aiResponse.intent || (lastToolName as AIIntent) || 'general_query',
          ['Check Balance', 'Send XLM', 'My Address']
        );
      }
    }

    let responseText = aiResponse.text;
    if (!responseText || responseText === 'Executing request...') {
      responseText = this.getScreenGuidance(effectivePublicKey);
    }
    await this.speak(responseText);
    return {
      text: responseText,
      intent: aiResponse.intent || 'general_query',
      suggestedQuickReplies: aiResponse.suggestedQuickReplies || ['Check Balance', 'Send XLM', 'Help'],
    };
  }

  /**
   * Turns a tool result into spoken text, or hands off to a workflow step
   * (payment drafts, contact selection, recovery phrase readout).
   */
  private async handleToolCall(
    toolCall: AIToolCall,
    toolResult: AIToolResult,
    input: string,
    effectivePublicKey: string | null | undefined
  ): Promise<ToolHandlingOutcome> {
    const store = useAIStore.getState();
    const err = toolResult.error;

    switch (toolCall.name) {
      case 'createWallet': {
        if (err) {
          if (err.includes('WALLET_EXISTS')) {
            this.onNavigate?.('/wallet');
            return {
              text: 'You already have a wallet on this device, so I did not create a new one. Your funds are safe. Opening your wallet.',
            };
          }
          return { text: `Sorry, I could not create your wallet: ${err}. Please try again.` };
        }
        const res = toolResult.result as { funded?: boolean; action?: string };
        if (res.action === 'OPEN_PASSKEY_SETUP' || res.action === 'OPEN_PIN_SETUP') {
          this.onNavigate?.({ pathname: '/onboarding/setup', params: { auto: 'create' } });
          return { text: 'Opening wallet setup.' };
        }
        this.onNavigate?.('/wallet/create');
        return {
          text: res.funded
            ? 'Congratulations! Your new Stellar wallet has been created and funded with 10,000 test XLM. I am opening your 24-word recovery phrase screen now so you can save and verify your backup.'
            : 'Your new Stellar wallet has been created, but test funding did not go through yet. You can retry funding from Settings. I am opening your recovery phrase screen now.',
        };
      }

      case 'getBalances': {
        if (err) {
          return {
            text: effectivePublicKey
              ? `I could not reach Stellar Testnet right now: ${err}. Please check your internet connection and try again.`
              : 'You do not have an active wallet yet. Say create a wallet and I will set one up and fund it for you right away.',
          };
        }
        const balances = toolResult.result as {
          nativeBalance: string;
          availableNativeBalance: string;
          assetBalances?: { assetCode: string; balance: string }[];
        };
        const assets = (balances.assetBalances || [])
          .map((a) => ProactiveGuidance.formatAmountForSpeech(a.balance, a.assetCode))
          .join(', and ');
        return {
          isPrivate: true,
          text: say('balance', {
            total: ProactiveGuidance.formatAmountForSpeech(balances.nativeBalance, 'XLM'),
            available: ProactiveGuidance.formatAmountForSpeech(balances.availableNativeBalance, 'XLM'),
            assets: assets ? say('balanceAssets', { list: assets }) : '',
          }),
        };
      }

      case 'getReceivingAddress': {
        if (err) {
          return {
            text: effectivePublicKey
              ? `Could not fetch your address: ${err}`
              : 'You need a wallet before you can receive funds. Say create a wallet to get started.',
          };
        }
        const data = toolResult.result as { publicKey: string };
        this.onNavigate?.('/receive');
        return {
          text: `Your Stellar receiving address starts with ${ProactiveGuidance.formatAddressForSpeech(data.publicKey)}. I am opening the receive screen, where you can share it or show its QR code.`,
        };
      }

      case 'listContacts': {
        if (err) return { text: `Could not load your contacts: ${err}` };
        const data = toolResult.result as { contacts: { name: string }[]; count: number };
        return {
          text:
            data.count === 0
              ? 'You do not have any saved contacts yet. Say open contacts to add one.'
              : `You have ${data.count} saved contact${data.count === 1 ? '' : 's'}: ${data.contacts.map((c) => c.name).join(', ')}.`,
        };
      }

      case 'getTransactionHistory': {
        if (err) return { text: `Could not load your transaction history: ${err}` };
        const data = toolResult.result as {
          history: { type: string; direction?: string; amount?: string; assetCode?: string }[];
          count: number;
        };
        if (data.count === 0) {
          return { text: 'No recent transactions found on Stellar Testnet for your account yet.' };
        }
        const summary = data.history
          .slice(0, 5)
          .map((tx, idx) => `${idx + 1}: ${ProactiveGuidance.formatHistoryItemForSpeech(tx)}`)
          .join('. ');
        return { text: `Your recent activity. ${summary}.`, isPrivate: true };
      }

      case 'preparePayment': {
        const params = (toolCall.parameters || {}) as Record<string, string>;
        const parsed = IntentResolver.resolve(input).entities;
        this.contextManager.startPaymentWorkflow({
          recipient: params.recipient || parsed.recipient,
          amount: params.amount || parsed.amount,
          asset: (params.assetCode || parsed.asset || 'XLM').toUpperCase() as 'XLM' | 'USDC',
          memo: params.memo || parsed.memo,
        });
        return { response: await this.continuePaymentDraft(effectivePublicKey) };
      }

      case 'findContact': {
        if (err) return { text: `Could not search your contacts: ${err}` };
        const query = String(toolCall.parameters?.query || '');
        const data = toolResult.result as {
          matches: { id: string; name: string; address: string }[];
        };
        const matches = data.matches || [];
        if (matches.length === 1) {
          const paymentEntities = IntentResolver.resolve(input).entities;
          this.contextManager.startPaymentWorkflow({
            recipient: matches[0].address,
            recipientName: matches[0].name,
            amount: paymentEntities.amount,
            asset: paymentEntities.asset || 'XLM',
          });
          if (paymentEntities.amount) {
            return { response: await this.executePaymentPreparation(effectivePublicKey) };
          }
          const prompt = `Selected ${matches[0].name}, address ending in ${ProactiveGuidance.formatAddressChecksumForSpeech(matches[0].address, 4)}. How much would you like to send?`;
          store.setWorkflowStep('collecting_payment_details');
          await this.speak(prompt);
          return {
            response: {
              text: prompt,
              intent: 'send_payment',
              workflowState: 'collecting_payment_details',
              suggestedQuickReplies: ['5 XLM', '10 XLM', 'Cancel'],
            },
          };
        }
        if (matches.length > 1) {
          const candidates = matches.map((c, i) => ({
            id: c.id,
            name: c.name,
            address: c.address,
            index: i + 1,
          }));
          this.contextManager.startPaymentWorkflow({
            amount: IntentResolver.resolve(input).entities.amount,
          });
          this.contextManager.setDisambiguation(candidates);
          store.setWorkflowStep('disambiguating_recipient');
          const prompt = ProactiveGuidance.formatDisambiguationPrompt(candidates);
          await this.speak(prompt);
          return {
            response: { text: prompt, intent: 'send_payment', workflowState: 'disambiguating_recipient' },
          };
        }
        return {
          text: `No contact found matching ${query}. You can say their federation address, scan their QR code, or say open contacts to add them.`,
        };
      }

      case 'addContact': {
        if (err) return { text: `I could not save that contact: ${err}` };
        const contact = (toolResult.result as { contact?: { name: string; address: string } }).contact;
        return contact
          ? {
              text: `Saved contact ${contact.name}, with address ending in ${ProactiveGuidance.formatAddressChecksumForSpeech(contact.address, 4)}.`,
            }
          : { text: 'Contact saved.' };
      }

      case 'saveRecentContact': {
        if (err) return { text: `I could not save that contact: ${err}` };
        const saved = toolResult.result as { contact: { name: string; address: string } };
        return {
          text: `Saved ${saved.contact.name}, with address ending in ${ProactiveGuidance.formatAddressChecksumForSpeech(saved.contact.address, 4)}. Next time just say: send 5 XLM to ${saved.contact.name}.`,
        };
      }

      case 'shareReceipt': {
        if (err) return { text: `I could not make a receipt: ${err}` };
        const { receipt } = toolResult.result as { receipt: ReceiptData };
        const intro = `Opening the share menu with your receipt for ${ReceiptService.describeForSpeech(receipt)}. Choose WhatsApp, messages, or another app.`;
        await this.speak(intro);
        try {
          await ReceiptService.share(receipt);
        } catch {
          return { text: 'I could not open the share menu on this phone.' };
        }
        return { response: { text: intro, intent: 'share_receipt' } };
      }

      case 'getNetworkStatus':
        return {
          text: err
            ? `I could not reach Stellar Testnet: ${err}.`
            : 'The Stellar Testnet is online and connected to SONORA.',
        };

      case 'navigateToScreen': {
        if (err) return { text: `Could not open that screen: ${err}` };
        const navData = toolResult.result as { route: string; label: string };
        this.onNavigate?.(navData.route);
        return { text: `Opening your ${navData.label} screen.` };
      }

      case 'updateSpeechSpeed':
      case 'updateUserPreference': {
        if (err) return { text: `I could not change that setting: ${err}` };
        const result = toolResult.result as { speechRate?: number; key?: string; value?: unknown };
        const speed = result.speechRate ?? (result.key === 'speechRate' ? Number(result.value) : undefined);
        if (speed) {
          store.setSpeechSpeed(speed);
          return { text: `Speech speed set to ${speed > 1 ? 'faster' : speed < 1 ? 'slower' : 'normal'}.` };
        }
        return { text: 'Setting updated.' };
      }

      case 'getSupportedAssets':
        return {
          text: 'SONORA supports native XLM and USDC on Stellar Testnet. To receive USDC, say enable USDC first.',
        };

      case 'getSecurityStatus': {
        if (err) return { text: `I could not check device security: ${err}` };
        const sec = toolResult.result as { biometryType: string; enrolled: boolean };
        return {
          text: `Your recovery phrase and keys are encrypted in the device keystore. ${
            sec.enrolled
              ? `Payments are protected by ${sec.biometryType || 'your device lock'}.`
              : 'No fingerprint is enrolled; payments will ask for your device PIN, so make sure a screen lock is set.'
          }`,
        };
      }

      case 'createPaymentRequest': {
        if (err) return { text: `I could not create a payment request: ${err}` };
        const req = toolResult.result as { amount?: string; assetCode?: string; memo?: string };
        this.onNavigate?.({
          pathname: '/receive',
          params: {
            request: '1',
            amount: req.amount || '',
            asset: req.assetCode || 'XLM',
            memo: req.memo || '',
            n: String(Date.now()),
          },
        });
        return {
          text: req.amount
            ? `I created a payment request for ${ProactiveGuidance.formatExactAmountForSpeech(req.amount, req.assetCode || 'XLM')}. Opening the receive screen so you can share it.`
            : 'Opening the receive screen so you can share your payment request.',
        };
      }

      case 'repeatLastResponse': {
        const last = this.contextManager.getLastSpokenText() || 'There is nothing to repeat.';
        return { text: last };
      }

      case 'getContextualHelp':
        return { text: this.getScreenGuidance(effectivePublicKey) };

      case 'readRecoveryPhrase': {
        if (!VoiceBackupService.hasActivePhraseSession()) {
          // Never pass the phrase through navigation. The screen authenticates and loads it.
          this.onNavigate?.('/wallet/create');
          return {
            text: 'Opening your recovery phrase screen. Please confirm with your fingerprint or PIN, then say read my phrase. Use headphones if anyone is nearby.',
          };
        }
        const phraseSpeech = await VoiceBackupService.unlockAndReadFirstGroup();
        await this.speak(phraseSpeech, { redactFromAIHistory: true });
        return {
          response: {
            text: '[Private recovery phrase spoken securely]',
            intent: 'general_query',
            suggestedQuickReplies: ['Next', 'Repeat', 'Verify Backup'],
          },
        };
      }

      default:
        if (err) return { text: `Sorry, that did not work: ${err}` };
        return {};
    }
  }

  /**
   * Prepares an unsigned payment draft and presents it for explicit review.
   */
  private async executePaymentPreparation(
    activePublicKey?: string | null
  ): Promise<AIResponse> {
    const store = useAIStore.getState();
    const draft = this.contextManager.getDraft();
    const generation = this.workflowGeneration;

    const toolResult = await ToolDispatcher.executeToolCall(
      {
        id: `call-prep-${Date.now()}`,
        name: 'preparePayment',
        parameters: {
          recipient: draft.recipient,
          amount: draft.amount,
          assetCode: draft.asset || 'XLM',
          memo: draft.memo,
        },
      },
      activePublicKey
    );

    // The user cancelled while we were preparing: drop the result silently
    if (generation !== this.workflowGeneration) {
      useTransactionStore.getState().clearTransaction();
      return { text: '', intent: 'cancel' };
    }

    if (toolResult.error) {
      const noWallet = /no active wallet/i.test(toolResult.error);
      if (noWallet) {
        this.contextManager.reset();
        store.setWorkflowStep('idle');
        store.setActiveDraft(null);
        return await this.speakAndReturn(
          'You need a wallet before you can send payments. Say create a wallet to get started.',
          'send_payment',
          ['Create Wallet']
        );
      }

      // Keep the draft so the user can fix just the part that failed
      store.setWorkflowStep('collecting_payment_details');
      store.setActiveDraft(this.contextManager.getDraft());
      const errorSpeech = say('prepFailed', { error: toolResult.error });
      await this.speak(errorSpeech);
      return {
        text: errorSpeech,
        intent: 'send_payment',
        workflowState: 'collecting_payment_details',
        suggestedQuickReplies: ['Try Again', 'Check Balance', 'Cancel'],
      };
    }

    const resultData = toolResult.result as {
      status: string;
      candidates?: DisambiguationCandidate[];
      recipient?: string;
      recipientName?: string;
      amount?: string;
      assetCode?: 'XLM' | 'USDC';
      fee?: string;
      memo?: string;
      transactionHash?: string;
      unsignedXdr?: string;
      isFirstTimeRecipient?: boolean;
    };

    if (resultData.status === 'AMBIGUOUS_RECIPIENT' && resultData.candidates) {
      this.contextManager.setDisambiguation(resultData.candidates);
      store.setWorkflowStep('disambiguating_recipient');
      store.setActiveDraft(this.contextManager.getDraft());
      const prompt = ProactiveGuidance.formatDisambiguationPrompt(resultData.candidates);
      await this.speak(prompt);
      return { text: prompt, intent: 'send_payment', workflowState: 'disambiguating_recipient' };
    }

    const preparedDraft: PaymentDraftContext = {
      recipient: resultData.recipient,
      recipientName: resultData.recipientName || draft.recipientName,
      amount: resultData.amount,
      asset: resultData.assetCode,
      fee: resultData.fee,
      memo: resultData.memo || undefined,
      transactionHash: resultData.transactionHash,
      unsignedXdr: resultData.unsignedXdr,
      isFirstTimeRecipient: resultData.isFirstTimeRecipient,
    };

    this.contextManager.setAwaitingReview(preparedDraft);
    store.setWorkflowStep('awaiting_review');
    store.setActiveDraft(preparedDraft);

    const reviewSpokenText = ProactiveGuidance.formatReviewSummary(preparedDraft);
    await this.speak(reviewSpokenText);

    return {
      text: reviewSpokenText,
      intent: 'send_payment',
      workflowState: 'awaiting_review',
      suggestedQuickReplies: ['Confirm Payment', 'Cancel'],
    };
  }

  // ---------------------------------------------------------------------------
  // Speech
  // ---------------------------------------------------------------------------

  /** Speaks an outcome, honouring Settings › Speak money aloud for money details. */
  private async deliver(
    outcome: ToolHandlingOutcome,
    intent: AIIntent,
    quickReplies: string[]
  ): Promise<AIResponse> {
    const text = outcome.text || '';
    if (!outcome.isPrivate || !text) {
      return await this.speakAndReturn(text || 'Done.', intent, quickReplies);
    }
    const mode = VoicePrefs.get().speakMoney;
    if (mode === 'screen') {
      return await this.showOnScreenOnly(text, intent);
    }
    if (mode === 'ask') {
      this.pendingPrivateText = text;
      await this.speak(PRIVACY_QUESTION);
      return { text: PRIVACY_QUESTION, intent, suggestedQuickReplies: ['Read aloud', 'Screen only'] };
    }
    return await this.speakAndReturn(text, intent, quickReplies);
  }

  /** Shows money details in the conversation card without saying the amounts. */
  private async showOnScreenOnly(text: string, intent: AIIntent): Promise<AIResponse> {
    const store = useAIStore.getState();
    const turn: ConversationTurn = {
      id: `turn-assistant-${Date.now()}`,
      role: 'assistant',
      content: text,
      timestamp: Date.now(),
    };
    this.contextManager.addTurn(turn);
    store.addMessage(turn);
    store.setLastSpokenMessage(text);
    const spoken = 'It is on your screen, and I did not read it aloud.';
    await TTSService.speak(spoken, { rate: store.speechSpeed });
    return { text, intent, suggestedQuickReplies: ['Read aloud', 'Send XLM'] };
  }

  private async speakAndReturn(
    text: string,
    intent: AIIntent,
    suggestedQuickReplies: string[] = ['Check Balance', 'Send XLM', 'Help']
  ): Promise<AIResponse> {
    await this.speak(text);
    return { text, intent, suggestedQuickReplies };
  }

  public async speakGuidance(
    text: string,
    options?: { redactFromAIHistory?: boolean }
  ): Promise<void> {
    await this.speak(text, options);
  }

  /**
   * Speaks through the shared TTS pipeline. Resolves when speech has finished.
   * The VoiceLoop pauses the microphone automatically while SONORA speaks.
   */
  private async speak(
    text: string,
    options?: { redactFromAIHistory?: boolean; skipHistory?: boolean }
  ): Promise<void> {
    if (!text) return;
    const store = useAIStore.getState();
    const safeDisplayText = options?.redactFromAIHistory
      ? 'Private recovery guidance spoken aloud securely.'
      : text;
    if (!options?.redactFromAIHistory) {
      this.contextManager.setLastSpokenText(text);
    }
    store.setLastSpokenMessage(safeDisplayText);
    store.setAssistantState('speaking');

    if (!options?.redactFromAIHistory && !options?.skipHistory) {
      const assistantTurn: ConversationTurn = {
        id: `turn-assistant-${Date.now()}`,
        role: 'assistant',
        content: text,
        timestamp: Date.now(),
      };
      this.contextManager.addTurn(assistantTurn);
      store.addMessage(assistantTurn);
    }

    try {
      await TTSService.speak(text, { rate: store.speechSpeed });
    } finally {
      if (useAIStore.getState().assistantState === 'speaking') {
        useAIStore.getState().setAssistantState('idle');
      }
    }
  }

  /** Restores persisted voice preferences (speech speed, language) at app start. */
  public static async restorePreferences(): Promise<void> {
    await LanguageService.restore().catch(() => {});
    const speed = await LocalPreferencesService.getPreference<number>(PREFERENCE_KEYS.speechRate, 1.0);
    if (typeof speed === 'number' && speed >= 0.5 && speed <= 2.0) {
      useAIStore.getState().setSpeechSpeed(speed);
      TTSService.setDefaultRate(speed);
    }
  }
}
