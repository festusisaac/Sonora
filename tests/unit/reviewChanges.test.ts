import { Keypair } from '@stellar/stellar-sdk';
import { SonoraAIOrchestrator } from '../../src/services/ai/SonoraAIOrchestrator';
import { ToolDispatcher } from '../../src/services/ai/toolDispatcher';
import { ContactService } from '../../src/services/contacts/contactService';
import { useWalletStore } from '../../src/store/walletStore';
import { useAIStore } from '../../src/store/aiStore';

const ME = Keypair.random().publicKey();
const AMINA = Keypair.random().publicKey();
const DANIEL = Keypair.random().publicKey();

describe('Changing a payment on the review screen', () => {
  const o = SonoraAIOrchestrator.getInstance();
  let prepared: Record<string, unknown>[] = [];

  beforeEach(async () => {
    prepared = [];
    o.setOnNavigate(() => {});
    o.setCurrentScreen('/send/confirm');
    o.getContextManager().reset();
    useAIStore.getState().clearConversation();
    useAIStore.getState().setWorkflowStep('idle');
    useWalletStore.getState().setPublicKey(ME);
    await ContactService.clearContacts();
    await ContactService.addContact('Amina', AMINA);
    await ContactService.addContact('Daniel', DANIEL);
    jest.spyOn(ToolDispatcher, 'executeToolCall').mockImplementation(async (call) => {
      if (call.name !== 'preparePayment') return { id: call.id, result: {} } as never;
      const p = call.parameters as Record<string, string>;
      prepared.push(p);
      const c = (await ContactService.findContacts(p.recipient))[0];
      return {
        id: call.id,
        result: {
          status: 'DRAFT_PREPARED', recipient: c?.address ?? p.recipient, recipientName: c?.name,
          amount: p.amount, assetCode: p.assetCode, fee: '0.00001', memo: null, isFirstTimeRecipient: false,
          transactionHash: 'h', unsignedXdr: 'x',
        },
      } as never;
    });
    await o.processUserInput('send 30 xlm to amina', ME);
    expect(useAIStore.getState().workflowStep).toBe('awaiting_review');
  });

  afterEach(() => jest.restoreAllMocks());

  test('"change it to Daniel" prepares a new payment to Daniel', async () => {
    const res = await o.processUserInput('change it to daniel', ME);
    expect(String(prepared.at(-1)?.recipient).toLowerCase()).toBe('daniel');
    expect(prepared.at(-1)?.amount).toBe('30');
    expect(res.text).toContain('Daniel');
    expect(useAIStore.getState().workflowStep).toBe('awaiting_review');
  });

  test('"make it 20" changes only the amount', async () => {
    await o.processUserInput('make it 20', ME);
    expect(prepared.at(-1)).toMatchObject({ amount: '20' });
    expect(prepared.at(-1)?.recipient).toBe(AMINA); // same person (now by address)
  });

  test('"change it to another contact" asks who', async () => {
    const res = await o.processUserInput('change it to another contact', ME);
    expect(res.text).toContain('Who should I send it to');
    expect(useAIStore.getState().workflowStep).toBe('collecting_payment_details');
    await o.processUserInput('daniel', ME);
    expect(String(prepared.at(-1)?.recipient).toLowerCase()).toBe('daniel');
    expect(prepared.at(-1)?.amount).toBe('30');
  });

  test('something unclear gets a short reminder, not the whole review again', async () => {
    const res = await o.processUserInput('hmm the weather is nice', ME);
    expect(res.text).toContain('still waiting');
    expect(res.text).not.toContain('Payment review');
  });
});
