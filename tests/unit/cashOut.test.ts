import {
  Keypair,
  WebAuth,
  Networks,
  TransactionBuilder,
  Account,
  Operation,
  Asset,
} from '@stellar/stellar-sdk';
import { CashOutService } from '../../src/services/anchor/cashOutService';
import { StellarTransactionSigner } from '../../src/services/stellar/stellarTransactionSigner';
import { WalletKeyStorage } from '../../src/services/security/walletKeyStorage';
import { IntentResolver } from '../../src/services/ai/intentResolver';

describe('Cash-out (SEP-10 / SEP-24)', () => {
  const server = Keypair.random();
  const client = Keypair.random();
  const opts = {
    serverAccountId: server.publicKey(),
    homeDomain: 'testanchor.stellar.org',
    webAuthDomain: 'testanchor.stellar.org',
    expectedClientAccount: client.publicKey(),
  };

  beforeEach(() => {
    jest.spyOn(WalletKeyStorage, 'getSecretKey').mockResolvedValue(client.secret());
  });

  afterEach(() => jest.restoreAllMocks());

  test('signs a genuine SEP-10 challenge', async () => {
    const challenge = WebAuth.buildChallengeTx(
      server, client.publicKey(), 'testanchor.stellar.org', 300, Networks.TESTNET, 'testanchor.stellar.org'
    );
    const signed = await StellarTransactionSigner.signSep10Challenge(challenge, opts);
    const tx = TransactionBuilder.fromXDR(signed, Networks.TESTNET);
    expect(tx.signatures.length).toBe(2);
  });

  test('SECURITY: refuses to sign a disguised payment instead of a challenge', async () => {
    const payment = new TransactionBuilder(new Account(client.publicKey(), '100'), {
      fee: '100',
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(Operation.payment({ destination: server.publicKey(), asset: Asset.native(), amount: '1000' }))
      .setTimeout(300)
      .build();
    payment.sign(server);
    await expect(
      StellarTransactionSigner.signSep10Challenge(payment.toXDR(), opts)
    ).rejects.toThrow();
  });

  test('SECURITY: refuses a challenge for a different account', async () => {
    const other = Keypair.random();
    const challenge = WebAuth.buildChallengeTx(
      server, other.publicKey(), 'testanchor.stellar.org', 300, Networks.TESTNET, 'testanchor.stellar.org'
    );
    await expect(StellarTransactionSigner.signSep10Challenge(challenge, opts)).rejects.toThrow(
      /different account/
    );
  });

  test('converts base64 hash memos to hex and keeps text/id memos', () => {
    const bytes = new Uint8Array(32).fill(171); // 0xab
    const b64 = globalThis.btoa(String.fromCharCode(...bytes));
    expect(
      CashOutService.toMemoDetails({ id: '1', status: 'x', withdrawMemo: b64, withdrawMemoType: 'hash' })
    ).toEqual({ type: 'hash', value: 'ab'.repeat(32) });
    expect(
      CashOutService.toMemoDetails({ id: '1', status: 'x', withdrawMemo: '12345', withdrawMemoType: 'id' })
    ).toEqual({ type: 'id', value: '12345' });
  });

  test('enforces the provider limits before contacting it', async () => {
    await expect(CashOutService.startWithdrawal(client.publicKey(), 'USDC', '50')).rejects.toThrow(
      /between 1 and 10/
    );
  });

  test('voice commands open cash-out, including "send to my bank"', () => {
    expect(IntentResolver.resolve('cash out').intent).toBe('cash_out');
    expect(IntentResolver.resolve('withdraw 5 USDC').intent).toBe('cash_out');
    expect(IntentResolver.resolve('send 5000 naira to my bank').intent).toBe('cash_out');
    expect(IntentResolver.resolve('send 5 XLM to Amina').intent).toBe('send_payment');
  });
});
