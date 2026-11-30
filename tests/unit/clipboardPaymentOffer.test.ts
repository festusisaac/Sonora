import { Keypair } from '@stellar/stellar-sdk';
import { extractPaymentCandidate } from '../../src/services/clipboard/clipboardAddressDetector';
import { SonoraAIOrchestrator } from '../../src/services/ai/SonoraAIOrchestrator';
import { useAIStore } from '../../src/store/aiStore';
import { useWalletStore } from '../../src/store/walletStore';
import { ContactService } from '../../src/services/contacts/contactService';

const ADDRESS = Keypair.random().publicKey();
const OTHER = Keypair.random().publicKey();

describe('Copied address detection', () => {
  test('finds a bare address', () => {
    expect(extractPaymentCandidate(`  ${ADDRESS}\n`)?.destination).toBe(ADDRESS);
  });

  test('finds an address inside a WhatsApp or email message', () => {
    const c = extractPaymentCandidate(`Hi! Please send the money here: ${ADDRESS} thanks 🙏`);
    expect(c?.destination).toBe(ADDRESS);
    expect(c?.isFederation).toBe(false);
  });

  test('finds a federation address on its own', () => {
    const c = extractPaymentCandidate('amina*lobstr.co');
    expect(c).toMatchObject({ destination: 'amina*lobstr.co', isFederation: true });
  });

  test('reads amount and memo from a SEP-7 payment link', () => {
    const c = extractPaymentCandidate(
      `Pay me: web+stellar:pay?destination=${ADDRESS}&amount=12.5&memo=rent`
    );
    expect(c).toMatchObject({ destination: ADDRESS, amount: '12.5', memo: 'rent', assetCode: 'XLM' });
  });

  test('ignores an address with a broken checksum', () => {
    const broken = ADDRESS.slice(0, -1) + (ADDRESS.endsWith('A') ? 'B' : 'A');
    expect(extractPaymentCandidate(broken)).toBeNull();
  });

  test('never guesses when the text holds two different addresses', () => {
    expect(extractPaymentCandidate(`${ADDRESS} or ${OTHER}`)).toBeNull();
  });

  test('ignores ordinary text, emails and secret keys', () => {
    expect(extractPaymentCandidate('see you at 5')).toBeNull();
    expect(extractPaymentCandidate('amina@gmail.com')).toBeNull();
    expect(extractPaymentCandidate(Keypair.random().secret())).toBeNull();
  });
});

describe('Answering "Send money to the address you copied?"', () => {
  const orchestrator = SonoraAIOrchestrator.getInstance();

  beforeEach(async () => {
    useAIStore.getState().clearConversation();
    orchestrator.getContextManager().reset();
    orchestrator.declineClipboardOffer();
    useWalletStore.getState().setPublicKey(Keypair.random().publicKey());
    await ContactService.clearContacts();
  });

  test('the question reads the last characters of the address and asks for yes or no', async () => {
    const q = await orchestrator.prepareClipboardOffer({
      destination: ADDRESS,
      isFederation: false,
      assetCode: 'XLM',
      source: 'clipboard',
    });
    expect(q.message).toContain('ending in');
    expect(q.message).toContain('Say yes');
    expect(orchestrator.isBusy()).toBe(true);
  });

  test('"yes" starts a payment draft to that address and asks how much (nothing is sent)', async () => {
    await orchestrator.prepareClipboardOffer({ destination: ADDRESS, isFederation: false, assetCode: 'XLM', source: 'clipboard' });
    const res = await orchestrator.processUserInput('yes');
    expect(res.workflowState).toBe('collecting_payment_details');
    expect(res.text).toContain('How much');
    expect(orchestrator.getContextManager().getDraft().recipient).toBe(ADDRESS);
    expect(orchestrator.getContextManager().getStep()).not.toBe('awaiting_authorization');
  });

  test('"no" drops the address', async () => {
    await orchestrator.prepareClipboardOffer({ destination: ADDRESS, isFederation: false, assetCode: 'XLM', source: 'clipboard' });
    await orchestrator.processUserInput('no thanks');
    expect(orchestrator.getContextManager().getDraft().recipient).toBeUndefined();
    expect(orchestrator.isBusy()).toBe(false);
  });

  test('the name of a saved contact is used in the question', async () => {
    await ContactService.addContact('Amina', ADDRESS);
    const q = await orchestrator.prepareClipboardOffer({ destination: ADDRESS, isFederation: false, assetCode: 'XLM', source: 'clipboard' });
    expect(q.message).toContain('saved as Amina');
  });
});
