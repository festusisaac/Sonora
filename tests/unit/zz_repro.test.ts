import { Keypair } from '@stellar/stellar-sdk';
import { SonoraAIOrchestrator } from '../../src/services/ai/SonoraAIOrchestrator';
import { IntentResolver } from '../../src/services/ai/intentResolver';
import { ContactService } from '../../src/services/contacts/contactService';
import { useWalletStore } from '../../src/store/walletStore';

test('repro', async () => {
  const ME = Keypair.random().publicKey();
  const AMINA = Keypair.random().publicKey();
  useWalletStore.getState().setPublicKey(ME);
  await ContactService.clearContacts();
  console.log(await ContactService.addContactFromInput?.('Amina', AMINA));
  console.log(JSON.stringify(IntentResolver.resolve('transfer 30 xlm to amina')));
  const o = SonoraAIOrchestrator.getInstance();
  o.setOnNavigate(() => {});
  const r = await o.processUserInput('transfer 30 xlm to amina', ME);
  console.log(r.text);
});
