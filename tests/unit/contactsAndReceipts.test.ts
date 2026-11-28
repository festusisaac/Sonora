import { Keypair } from '@stellar/stellar-sdk';
import { IntentResolver } from '../../src/services/ai/intentResolver';
import { ToolDispatcher } from '../../src/services/ai/toolDispatcher';
import { ContactService } from '../../src/services/contacts/contactService';
import { ReceiptService } from '../../src/services/receipts/receiptService';
import { StellarTransactionHistoryService } from '../../src/services/stellar/stellarTransactionHistoryService';

describe('Voice contacts without dictating addresses', () => {
  const me = Keypair.random().publicKey();
  const sender = Keypair.random().publicKey();
  const recipient = Keypair.random().publicKey();

  beforeEach(async () => {
    await ContactService.clearContacts();
    jest.restoreAllMocks();
  });

  test('understands "save the last sender as Amina"', () => {
    const res = IntentResolver.resolve('Save the last sender as Amina');
    expect(res.intent).toBe('save_recent_contact');
    expect(res.entities.contactName).toBe('Amina');
    expect(res.entities.contactDirection).toBe('incoming');
  });

  test('understands "save recipient as mama bisi" and a missing name', () => {
    const r1 = IntentResolver.resolve('save recipient as mama bisi');
    expect(r1.entities.contactDirection).toBe('outgoing');
    expect(r1.entities.contactName).toBe('Mama Bisi');
    const r2 = IntentResolver.resolve('save sender');
    expect(r2.intent).toBe('save_recent_contact');
    expect(r2.entities.contactName).toBeUndefined();
  });

  test('understands spoken and typed federation addresses for new contacts', () => {
    const spoken = IntentResolver.resolve('add contact Amina amina star example dot com');
    expect(spoken.intent).toBe('add_contact');
    expect(spoken.entities.contactName).toBe('Amina');
    expect(spoken.entities.contactAddress).toBe('amina*example.com');

    const g = Keypair.random().publicKey();
    const withG = IntentResolver.resolve(`add contact David with address ${g}`);
    expect(withG.intent).toBe('add_contact');
    expect(withG.entities.contactAddress).toBe(g);
    expect(withG.entities.contactName).toBe('David');
  });

  test('saveRecentContact saves the last sender from history', async () => {
    jest.spyOn(StellarTransactionHistoryService, 'getAccountPaymentHistory').mockResolvedValue({
      items: [
        { id: '2', type: 'payment', direction: 'outgoing', counterparty: recipient, assetCode: 'XLM', amount: '5', transactionHash: 'b'.repeat(64), createdAt: '2026-11-28T10:00:00Z' },
        { id: '1', type: 'payment', direction: 'incoming', counterparty: sender, assetCode: 'XLM', amount: '25', transactionHash: 'a'.repeat(64), createdAt: '2026-11-28T09:00:00Z' },
      ],
    });
    const res = await ToolDispatcher.executeToolCall(
      { id: 's1', name: 'saveRecentContact', parameters: { name: 'Amina', which: 'sender' } },
      me
    );
    expect(res.error).toBeUndefined();
    const saved = await ContactService.findByAddress(sender);
    expect(saved?.name).toBe('Amina');

    const dup = await ToolDispatcher.executeToolCall(
      { id: 's2', name: 'saveRecentContact', parameters: { name: 'Again', which: 'sender' } },
      me
    );
    expect(dup.error).toContain('already saved as Amina');
  });

  test('"share receipt" resolves to share_receipt, not a payment', () => {
    expect(IntentResolver.resolve('share receipt').intent).toBe('share_receipt');
    expect(IntentResolver.resolve('send the receipt to my brother').intent).toBe('share_receipt');
  });
});

describe('Receipts', () => {
  test('builds a readable plain-text receipt with a verification link', () => {
    const to = Keypair.random().publicKey();
    const text = ReceiptService.buildReceiptText({
      direction: 'outgoing',
      amount: '5.5000000',
      assetCode: 'XLM',
      counterparty: to,
      counterpartyName: 'Amina',
      memo: 'rent',
      feeXlm: '0.0000100',
      ledger: 123,
      transactionHash: 'c'.repeat(64),
      createdAt: '2026-11-28T10:00:00Z',
    });
    expect(text).toContain('Sent: 5.5 XLM');
    expect(text).toContain(`To: Amina (${to})`);
    expect(text).toContain('Memo: rent');
    expect(text).toContain('Network fee: 0.00001 XLM');
    expect(text).toContain('ledger #123');
    expect(text).toContain(`https://stellar.expert/explorer/testnet/tx/${'c'.repeat(64)}`);
  });
});
