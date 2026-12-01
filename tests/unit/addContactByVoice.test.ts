import { Keypair } from '@stellar/stellar-sdk';
import * as Clipboard from 'expo-clipboard';
import { IntentResolver } from '../../src/services/ai/intentResolver';
import { SonoraAIOrchestrator } from '../../src/services/ai/SonoraAIOrchestrator';
import { ContactService } from '../../src/services/contacts/contactService';
import { StellarTransactionHistoryService } from '../../src/services/stellar/stellarTransactionHistoryService';
import { useContactDraftStore } from '../../src/store/contactDraftStore';
import { useWalletStore } from '../../src/store/walletStore';
import { useAIStore } from '../../src/store/aiStore';

const ME = Keypair.random().publicKey();
const AMINA = Keypair.random().publicKey();

describe('"Add a contact" phrases', () => {
  test.each(['add a contact', 'add contact', 'I want to add a new contact', 'save a contact', 'new contact'])(
    '"%s" starts adding a contact',
    (phrase) => {
      const r = IntentResolver.resolve(phrase);
      expect(r.intent).toBe('add_contact');
      expect(r.entities.contactName).toBeUndefined();
    }
  );

  test('"add Daniel as a contact" already knows the name', () => {
    expect(IntentResolver.resolve('add Daniel as a contact').entities.contactName).toBe('Daniel');
  });
});

describe('Adding a contact by voice, step by step', () => {
  const o = SonoraAIOrchestrator.getInstance();
  let navigated: unknown[] = [];

  beforeEach(async () => {
    navigated = [];
    o.setOnNavigate((t) => navigated.push(t));
    o.setCurrentScreen('/');
    o.getContextManager().reset();
    useAIStore.getState().clearConversation();
    useContactDraftStore.getState().reset();
    useWalletStore.getState().setPublicKey(ME);
    await ContactService.clearContacts();
  });

  afterEach(() => jest.restoreAllMocks());
  afterAll(() => o.setOnNavigate(undefined));

  test('asks for the name, then offers easy ways to give the address', async () => {
    const first = await o.processUserInput('add a contact', ME);
    expect(navigated[0]).toMatchObject({ pathname: '/contacts', params: { add: '1' } });
    expect(first.text).toContain("What is the person's name?");

    const second = await o.processUserInput('her name is amina', ME);
    expect(useContactDraftStore.getState().name).toBe('Amina');
    expect(second.text).toContain('Say scan');
    expect(second.text).toContain('last sender');
    expect(second.text).toContain('paste');
  });

  test('"paste" uses the copied address, reads it back, and "yes" saves it', async () => {
    await o.processUserInput('add Amina as a contact', ME);
    jest.spyOn(Clipboard, 'getStringAsync').mockResolvedValue(`Here is my address: ${AMINA}`);

    const confirm = await o.processUserInput('paste', ME);
    expect(confirm.text).toContain('Save Amina');
    expect(confirm.text).toContain('ending in');

    const saved = await o.processUserInput('yes', ME);
    expect(saved.text).toContain('Saved Amina');
    const contacts = await ContactService.getContacts();
    expect(contacts.map((c) => [c.name, c.address])).toEqual([['Amina', AMINA]]);
    expect(useContactDraftStore.getState().active).toBe(false);
  });

  test('"last sender" fills in whoever paid you last', async () => {
    await o.processUserInput('add Amina as a contact', ME);
    jest.spyOn(StellarTransactionHistoryService, 'getAccountPaymentHistory').mockResolvedValue({
      items: [{ direction: 'incoming', counterparty: AMINA }],
    } as never);
    const res = await o.processUserInput('use the last sender', ME);
    expect(useContactDraftStore.getState().address).toBe(AMINA);
    expect(res.text).toContain('Save Amina');
  });

  test('"scan" opens the scanner for a contact, and the scanned code continues the conversation', async () => {
    await o.processUserInput('add Amina as a contact', ME);
    await o.processUserInput('scan', ME);
    expect(navigated.at(-1)).toMatchObject({ pathname: '/send/scan', params: { purpose: 'contact' } });

    const res = await o.contactAddressFound(AMINA);
    expect(res.text).toContain('Save Amina');
  });

  test('a spoken federation address is understood', async () => {
    await o.processUserInput('add Amina as a contact', ME);
    await o.processUserInput('amina star lobstr dot co', ME);
    expect(useContactDraftStore.getState().address).toBe('amina*lobstr.co');
  });

  test('"cancel" stops without saving, and other commands are not taken as a name', async () => {
    await o.processUserInput('add a contact', ME);
    await o.processUserInput('cancel', ME);
    expect(useContactDraftStore.getState().active).toBe(false);

    await o.processUserInput('add a contact', ME);
    await o.processUserInput('check my balance', ME);
    expect(useContactDraftStore.getState().active).toBe(false);
    expect(await ContactService.getContacts()).toHaveLength(0);
  });

  test('"no" at the end does not save, and offers to change name or address', async () => {
    await o.processUserInput('add Amina as a contact', ME);
    jest.spyOn(Clipboard, 'getStringAsync').mockResolvedValue(AMINA);
    await o.processUserInput('paste', ME);
    const res = await o.processUserInput('no', ME);
    expect(res.text).toContain('change name');
    expect(await ContactService.getContacts()).toHaveLength(0);

    await o.processUserInput('change the name', ME);
    expect(useContactDraftStore.getState().step).toBe('name');
  });
});
