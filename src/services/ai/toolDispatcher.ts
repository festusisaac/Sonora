import { AIToolCall, AIToolResult } from './aiTypes';
import { WALLET_TOOLS } from './toolRegistry';
import { StellarAccountService } from '../stellar/stellarAccountService';
import { StellarBalanceService } from '../stellar/stellarBalanceService';
import { StellarAssetService } from '../stellar/stellarAssetService';
import { StellarTransactionBuilderService } from '../stellar/stellarTransactionBuilder';
import { StellarTransactionValidator } from '../stellar/stellarTransactionValidator';
import { StellarTransactionHistoryService } from '../stellar/stellarTransactionHistoryService';
import { validateStellarAddress } from '../stellar/validation';
import { ContactService } from '../contacts/contactService';
import { DeviceAuthenticationService } from '../security/deviceAuthenticationService';
import { LocalPreferencesService, PREFERENCE_KEYS } from '../storage/localStorage';
import { getHorizonServer } from '../stellar/client';
import { AssetIdentifier, MemoDetails } from '../../types/transaction.types';
import { stroopsToDecimal } from '../../utils/stroop';
import { useTransactionStore } from '../../store/transactionStore';
import { useWalletStore } from '../../store/walletStore';
import { WalletCreationService } from '../wallet/walletCreationService';
import { StellarTestnetFundingService } from '../stellar/stellarTestnetFundingService';
import { StellarFederationService } from '../stellar/stellarFederationService';
import { WalletKeyStorage } from '../security/walletKeyStorage';
import { MnemonicHandoff } from '../security/mnemonicHandoff';
import { TTSService } from '../speech/tts';
import { ENV } from '../../config/env';
import { ReceiptService } from '../receipts/receiptService';
import { LanguageService } from '../i18n/language';

const usdcAsset = (): AssetIdentifier => ({
  code: 'USDC',
  isNative: false,
  issuer: ENV.usdcIssuer,
});


/**
 * Forbidden Tools Blocklist
 * Explicitly prohibited from ever being registered or invoked by the AI.
 */
const FORBIDDEN_TOOLS = new Set([
  'signtransaction',
  'signpayment',
  'submittransaction',
  'submitpayment',
  'exportprivatekey',
  'getrecoveryphrase',
  'exportseed',
  'getprivatekey',
  'getseed',
  'bypassauthentication',
  'authorizetransaction',
]);

const ALLOWED_TOOL_NAMES = new Set(WALLET_TOOLS.map((t) => t.name.toLowerCase()));

export class ToolDispatcher {
  /**
   * Execute an AI Tool Call safely within non-custodial boundaries.
   */
  public static async executeToolCall(
    toolCall: AIToolCall,
    activePublicKey?: string | null
  ): Promise<AIToolResult> {
    const normalizedName = toolCall.name.trim().toLowerCase();

    // 1. Enforce strict forbidden tool check
    if (FORBIDDEN_TOOLS.has(normalizedName)) {
      return {
        toolCallId: toolCall.id,
        name: toolCall.name,
        error: `SECURITY_VIOLATION: Tool '${toolCall.name}' is strictly prohibited. AI cannot access keys or sign transactions.`,
      };
    }

    // 2. Enforce allowlist check
    if (!ALLOWED_TOOL_NAMES.has(normalizedName)) {
      return {
        toolCallId: toolCall.id,
        name: toolCall.name,
        error: `UNAUTHORIZED_TOOL: Tool '${toolCall.name}' is not in the allowlisted tool registry.`,
      };
    }

    try {
      const result = await this.dispatch(toolCall, activePublicKey);
      return {
        toolCallId: toolCall.id,
        name: toolCall.name,
        result,
      };
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        toolCallId: toolCall.id,
        name: toolCall.name,
        error: message,
      };
    }
  }

  private static async dispatch(
    toolCall: AIToolCall,
    activePublicKey?: string | null
  ): Promise<unknown> {
    const params = toolCall.parameters || {};

    switch (toolCall.name) {
      case 'createWallet': {
        // Never overwrite an existing wallet, regardless of what the AI requests
        if (activePublicKey || (await WalletKeyStorage.hasWallet())) {
          throw new Error(
            'WALLET_EXISTS: A wallet already exists on this device. Creating a new one would replace it, so SONORA refused.'
          );
        }
        const creation = await WalletCreationService.createWallet();
        // Hand the phrase to the recovery screen in memory only (never via route params or tool results)
        MnemonicHandoff.set(creation.mnemonic);
        let funded = false;
        try {
          const fundRes = await StellarTestnetFundingService.fundAccount(creation.publicKey);
          funded = Boolean(fundRes.success);
        } catch {
          // Funding can be retried if Friendbot is congested
        }
        const wStore = useWalletStore.getState();
        wStore.setPublicKey(creation.publicKey);
        wStore.setBackedUp(false);
        if (funded) {
          wStore.setBalances([
            {
              code: 'XLM',
              balance: '10000.0000000',
            },
          ]);
        }
        return {
          success: true,
          publicKey: creation.publicKey,
          funded,
        };
      }
      case 'getAccountDetails': {
        const pubKey = (params.publicKey as string) || activePublicKey;
        if (!pubKey) {
          throw new Error('No active wallet account found.');
        }
        return await StellarAccountService.getAccountInfo(pubKey);
      }

      case 'getBalances': {
        if (!activePublicKey) {
          throw new Error('No active wallet account found. Please create or restore a wallet first.');
        }
        const accountInfo = await StellarAccountService.getAccountInfo(activePublicKey);
        if (!accountInfo) {
          return {
            publicKey: activePublicKey,
            nativeBalance: '0',
            availableNativeBalance: '0',
            assetBalances: [],
          };
        }
        const reserves = StellarBalanceService.calculateAccountReserves(accountInfo);
        const assetBalances = accountInfo.balances
          .filter((b) => b.asset_type !== 'native')
          .map((b) => ({
            assetCode: b.asset_code || 'UNKNOWN',
            balance: b.balance,
          }));

        return {
          publicKey: activePublicKey,
          nativeBalance: reserves.totalXlm,
          availableNativeBalance: reserves.availableXlm,
          assetBalances,
        };
      }

      case 'getSupportedAssets': {
        return StellarAssetService.getSupportedAssets();
      }

      case 'listContacts': {
        const contacts = await ContactService.getContacts();
        return { contacts, count: contacts.length };
      }

      case 'findContact': {
        const query = String(params.query || '');
        const matches = await ContactService.findContacts(query);
        return { query, matches, count: matches.length };
      }

      case 'addContact': {
        const name = String(params.name || '');
        const address = String(params.address || '');
        const contact = await ContactService.addContactFromInput(name, address);
        return { success: true, contact };
      }

      case 'preparePayment': {
        if (!activePublicKey) {
          throw new Error('No active wallet connected.');
        }

        const rawRecipient = String(params.recipient || '').trim();
        const amount = String(params.amount || '').trim();
        const assetCode = (String(params.assetCode || 'XLM').toUpperCase()) as 'XLM' | 'USDC';
        const memo = params.memo ? String(params.memo).trim() : undefined;

        if (!rawRecipient) throw new Error('Recipient is required.');
        if (!amount) throw new Error('Amount is required.');

        // Resolve recipient: either a direct G-address or a contact nickname
        let destinationAddress = rawRecipient;
        let resolvedContactName: string | undefined = undefined;
        let federationMemo: string | undefined;

        if (
          StellarFederationService.isFederationAddress(rawRecipient) ||
          StellarFederationService.isFederationAddress(
            StellarFederationService.normalizeSpoken(rawRecipient)
          )
        ) {
          const fed = await StellarFederationService.resolve(rawRecipient);
          destinationAddress = fed.address;
          resolvedContactName = fed.federationAddress;
          if (fed.memo && fed.memoType === 'text') federationMemo = fed.memo;
        } else if (!rawRecipient.startsWith('G') || rawRecipient.length !== 56) {
          const matching = await ContactService.findContacts(rawRecipient);
          if (matching.length === 0) {
            throw new Error(`Recipient "${rawRecipient}" is neither a valid Stellar G-address nor a saved contact.`);
          }
          if (matching.length > 1) {
            return {
              status: 'AMBIGUOUS_RECIPIENT',
              candidates: matching.map((c, i) => ({
                id: c.id,
                name: c.name,
                address: c.address,
                index: i + 1,
              })),
              message: `Found ${matching.length} contacts matching "${rawRecipient}". Please specify which one.`,
            };
          }
          destinationAddress = matching[0].address;
          resolvedContactName = matching[0].name;
        } else {
          // If a direct G-address was provided, check if it matches a saved contact
          const knownContacts = await ContactService.getContacts();
          const match = knownContacts.find(
            (c) => c.address.toUpperCase() === destinationAddress.toUpperCase()
          );
          if (match) {
            resolvedContactName = match.name;
          }
        }

        // Validate recipient address format
        const recipientValidation = validateStellarAddress(destinationAddress);
        if (!recipientValidation.isValid) {
          throw new Error(`Invalid recipient address: ${recipientValidation.error}`);
        }

        const assetIdent: AssetIdentifier =
          assetCode === 'USDC' ? usdcAsset() : { code: 'XLM', isNative: true };

        const effectiveMemo = memo || federationMemo;
        const memoDetails: MemoDetails = effectiveMemo
          ? { type: 'text', value: effectiveMemo }
          : { type: 'none' };

        // Validate payment draft against current balance
        const validation = await StellarTransactionValidator.validatePayment({
          sourceAddress: activePublicKey,
          destinationAddress,
          asset: assetIdent,
          amount,
          memo: memoDetails,
        });

        if (!validation.isValid) {
          throw new Error(`Payment validation failed: ${validation.error}`);
        }

        // Build unsigned transaction draft
        const unsignedDraft = await StellarTransactionBuilderService.preparePaymentTransaction({
          sourceAddress: activePublicKey,
          destinationAddress,
          asset: assetIdent,
          amount,
          memo: memoDetails,
          recipientLabel: resolvedContactName,
        });

        // Store into transaction store for seamless UI authorization
        useTransactionStore.getState().setPreparedTransaction(unsignedDraft);

        const feeInXlm = stroopsToDecimal(BigInt(unsignedDraft.estimatedFeeStroops));

        // First-time recipient check: warn the user when they have never paid this address
        let isFirstTimeRecipient: boolean | undefined;
        try {
          const page = await StellarTransactionHistoryService.getAccountPaymentHistory(
            activePublicKey,
            { limit: 50 }
          );
          isFirstTimeRecipient = !page.items.some(
            (item) => item.direction === 'outgoing' && item.counterparty === destinationAddress
          );
        } catch {
          isFirstTimeRecipient = undefined;
        }

        return {
          status: 'DRAFT_PREPARED',
          transactionHash: unsignedDraft.transactionHash,
          recipient: destinationAddress,
          recipientName: resolvedContactName,
          amount,
          assetCode,
          fee: feeInXlm,
          memo: effectiveMemo || null,
          isFirstTimeRecipient,
          unsignedXdr: unsignedDraft.unsignedXdr,
          notice: 'Draft prepared. Explicit user review and authorization required.',
        };
      }

      case 'validatePaymentDraft': {
        if (!activePublicKey) {
          throw new Error('No active wallet connected.');
        }
        const recipient = String(params.recipient || '').trim();
        const amount = String(params.amount || '').trim();
        const assetCode = (String(params.assetCode || 'XLM').toUpperCase()) as 'XLM' | 'USDC';

        const assetIdent: AssetIdentifier =
          assetCode === 'USDC' ? usdcAsset() : { code: 'XLM', isNative: true };

        return await StellarTransactionValidator.validatePayment({
          sourceAddress: activePublicKey,
          destinationAddress: recipient,
          asset: assetIdent,
          amount,
        });
      }

      case 'getReceivingAddress': {
        if (!activePublicKey) {
          throw new Error('No active wallet connected.');
        }
        return {
          publicKey: activePublicKey,
          displayAddress: activePublicKey,
          qrPayload: `stellar:${activePublicKey}`,
        };
      }

      case 'createPaymentRequest': {
        if (!activePublicKey) {
          throw new Error('No active wallet connected.');
        }
        const amount = params.amount ? String(params.amount) : undefined;
        const assetCode = params.assetCode ? String(params.assetCode).toUpperCase() : 'XLM';
        const memo = params.memo ? String(params.memo) : undefined;

        let uri = `web+stellar:pay?destination=${activePublicKey}`;
        if (amount) uri += `&amount=${encodeURIComponent(amount)}`;
        if (assetCode && assetCode !== 'XLM') {
          if (assetCode !== 'USDC') {
            throw new Error('Only XLM and USDC payment requests are supported.');
          }
          uri += `&asset_code=${encodeURIComponent(assetCode)}&asset_issuer=${encodeURIComponent(ENV.usdcIssuer)}`;
        }
        if (memo) uri += `&memo=${encodeURIComponent(memo)}&memo_type=MEMO_TEXT`;

        return {
          publicKey: activePublicKey,
          amount,
          assetCode,
          memo,
          uri,
        };
      }

      case 'getTransactionHistory': {
        if (!activePublicKey) {
          throw new Error('No active wallet connected.');
        }
        const limit = typeof params.limit === 'number' ? Math.min(params.limit, 20) : 5;
        const page = await StellarTransactionHistoryService.getAccountPaymentHistory(activePublicKey, { limit });
        return {
          history: page.items,
          count: page.items.length,
        };
      }

      case 'getTransactionDetails': {
        const hash = String(params.hash || '').trim();
        if (!hash || hash.length !== 64) {
          throw new Error('Valid 64-character transaction hash is required.');
        }
        return await StellarTransactionHistoryService.getTransactionDetails(hash);
      }

      case 'getNetworkStatus': {
        const server = getHorizonServer();
        const root = await server.root();
        return {
          network: 'Stellar Testnet',
          horizonVersion: root.horizon_version,
          networkPassphrase: root.network_passphrase,
          currentLedger: root.core_latest_ledger,
          online: true,
        };
      }

      case 'getUserPreferences': {
        const speechRate = await LocalPreferencesService.getPreference(PREFERENCE_KEYS.speechRate, 1.0);
        const highContrast = await LocalPreferencesService.getPreference(PREFERENCE_KEYS.highContrast, false);
        return { speechRate, highContrast };
      }

      case 'updateUserPreference': {
        const key = String(params.key || '').trim();
        const rawValue = params.value;
        if (key === 'speechRate' || key === PREFERENCE_KEYS.speechRate) {
          const speed = Number(rawValue);
          if (isNaN(speed) || speed < 0.5 || speed > 2.0) {
            throw new Error('Speech rate must be a number between 0.5 and 2.0.');
          }
          await LocalPreferencesService.setPreference(PREFERENCE_KEYS.speechRate, speed);
          TTSService.setDefaultRate(speed);
          return { success: true, key: 'speechRate', value: speed };
        }
        if (key === 'highContrast' || key === PREFERENCE_KEYS.highContrast) {
          const enabled = rawValue === true || String(rawValue).toLowerCase() === 'true';
          await LocalPreferencesService.setPreference(PREFERENCE_KEYS.highContrast, enabled);
          return { success: true, key: 'highContrast', value: enabled };
        }
        if (key === 'language') {
          const value = String(rawValue).toLowerCase();
          const lang = value === 'pcm' || value.includes('pidgin') ? 'pcm' : value === 'en' || value.includes('english') ? 'en' : null;
          if (!lang) throw new Error('Language must be English or Nigerian Pidgin.');
          await LanguageService.set(lang);
          return { success: true, key: 'language', value: lang };
        }
        throw new Error(
          `Preference "${key}" cannot be changed. Allowed preferences: speechRate, highContrast, language.`
        );
      }

      case 'updateSpeechSpeed': {
        const speed = Number(params.speed);
        if (isNaN(speed) || speed < 0.5 || speed > 2.0) {
          throw new Error('Speech speed must be a number between 0.5 and 2.0.');
        }
        await LocalPreferencesService.setPreference(PREFERENCE_KEYS.speechRate, speed);
        TTSService.setDefaultRate(speed);
        return { success: true, speechRate: speed };
      }

      case 'repeatLastResponse': {
        return { action: 'REPEAT_LAST_RESPONSE' };
      }

      case 'getContextualHelp': {
        const context = String(params.context || 'general');
        return {
          context,
          helpText: 'SONORA allows you to control your Stellar wallet with your voice. You can check your balance, view receiving address, list contacts, or send funds by speaking clearly.',
        };
      }

      case 'getSecurityStatus': {
        const authStatus = await DeviceAuthenticationService.getStatus();
        return {
          isDeviceSecure: authStatus.hasHardware,
          hasBiometrics: authStatus.hasHardware,
          biometryType: authStatus.supportedTypes.join(', ') || 'None',
          enrolled: authStatus.isEnrolled,
        };
      }

      case 'navigateToScreen': {
        const screen = String(params.screen || '').trim().toLowerCase();
        const routeMap: Record<string, { route: string; label: string }> = {
          wallet: { route: '/wallet', label: 'Wallet' },
          receive: { route: '/receive', label: 'Receive Payment' },
          send: { route: '/send', label: 'Send Payment' },
          contacts: { route: '/contacts', label: 'Contacts' },
          settings: { route: '/settings', label: 'Settings' },
          history: { route: '/wallet/history', label: 'Transaction History' },
          'create-wallet': { route: '/wallet/create', label: 'Recovery Phrase' },
          'backup-verify': { route: '/wallet/backup-verify', label: 'Backup Verification' },
          restore: { route: '/wallet/restore', label: 'Restore Wallet' },
          scan: { route: '/send/scan', label: 'QR Code Scanner' },
          'enable-usdc': { route: '/wallet?setup=usdc', label: 'USDC Setup' },
          'cash-out': { route: '/cashout', label: 'Cash Out to Bank' },
          home: { route: '/', label: 'Home' },
        };
        const target = routeMap[screen];
        if (!target) {
          throw new Error(`Unknown screen "${screen}".`);
        }
        return {
          success: true,
          screen,
          route: target.route,
          label: target.label,
        };
      }

      case 'saveRecentContact': {
        if (!activePublicKey) {
          throw new Error('No active wallet connected.');
        }
        const name = String(params.name || '').trim();
        if (name.length < 2) {
          throw new Error('Please say the name to save this contact as.');
        }
        const direction = String(params.which || 'sender').toLowerCase() === 'recipient'
          ? 'outgoing'
          : 'incoming';
        const page = await StellarTransactionHistoryService.getAccountPaymentHistory(
          activePublicKey,
          { limit: 20 }
        );
        const recent = page.items.find(
          (item) => item.direction === direction && item.counterparty !== activePublicKey
        );
        if (!recent) {
          throw new Error(
            direction === 'incoming'
              ? 'I could not find a recent payment you received.'
              : 'I could not find a recent payment you sent.'
          );
        }
        const existing = await ContactService.findByAddress(recent.counterparty);
        if (existing) {
          throw new Error(`That address is already saved as ${existing.name}.`);
        }
        const contact = await ContactService.addContact(name, recent.counterparty);
        return {
          success: true,
          contact,
          direction,
          amount: recent.amount,
          assetCode: recent.assetCode,
        };
      }

      case 'shareReceipt': {
        if (!activePublicKey) {
          throw new Error('No active wallet connected.');
        }
        const receipt = await ReceiptService.getLatest(activePublicKey);
        if (!receipt) {
          throw new Error('There are no payments yet to make a receipt for.');
        }
        return { receipt, text: ReceiptService.buildReceiptText(receipt) };
      }

      case 'readRecoveryPhrase': {
        return {
          success: true,
          action: 'START_PRIVATE_PHRASE_READOUT',
        };
      }

      default:
        throw new Error(`Unhandled tool implementation for '${toolCall.name}'.`);
    }
  }
}
