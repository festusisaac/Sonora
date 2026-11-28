import { StellarPaymentWatcher } from '../../src/services/stellar/stellarPaymentWatcher';
import { StellarTransactionHistoryService } from '../../src/services/stellar/stellarTransactionHistoryService';
import { ToolDispatcher } from '../../src/services/ai/toolDispatcher';
import { IntentResolver } from '../../src/services/ai/intentResolver';
import { Keypair } from '@stellar/stellar-sdk';

describe('StellarPaymentWatcher & Voice Navigation', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('StellarPaymentWatcher announces only newly arrived incoming payments', async () => {
    const pk = Keypair.random().publicKey();
    const onIncoming = jest.fn();

    const spy = jest
      .spyOn(StellarTransactionHistoryService, 'getAccountPaymentHistory')
      .mockResolvedValueOnce({
        items: [
          {
            id: 'op-100',
            type: 'payment',
            direction: 'incoming',
            counterparty: 'GABC',
            assetCode: 'XLM',
            amount: '100.0',
            transactionHash: 'a'.repeat(64),
            createdAt: new Date().toISOString(),
          },
        ],
      })
      .mockResolvedValueOnce({
        items: [
          {
            id: 'op-101',
            type: 'payment',
            direction: 'incoming',
            counterparty: 'GXYZ',
            assetCode: 'XLM',
            amount: '25.5',
            transactionHash: 'b'.repeat(64),
            createdAt: new Date().toISOString(),
          },
          {
            id: 'op-100',
            type: 'payment',
            direction: 'incoming',
            counterparty: 'GABC',
            assetCode: 'XLM',
            amount: '100.0',
            transactionHash: 'a'.repeat(64),
            createdAt: new Date().toISOString(),
          },
        ],
      });

    jest.useFakeTimers();
    const watcher = new StellarPaymentWatcher();
    watcher.start(pk, onIncoming, 5000);

    // Flush baseline poll promise
    await Promise.resolve();
    await Promise.resolve();
    expect(onIncoming).not.toHaveBeenCalled();

    // Advance timer for second poll
    jest.advanceTimersByTime(5000);
    await Promise.resolve();
    await Promise.resolve();

    expect(spy).toHaveBeenCalledTimes(2);
    expect(onIncoming).toHaveBeenCalledTimes(1);
    expect(onIncoming).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'op-101', amount: '25.5', assetCode: 'XLM' })
    );

    watcher.stop();
    jest.useRealTimers();
  });

  test('ToolDispatcher executes navigateToScreen for valid wallet pages', async () => {
    const res = await ToolDispatcher.executeToolCall({
      id: 'nav-1',
      name: 'navigateToScreen',
      parameters: { screen: 'wallet' },
    });
    expect(res.error).toBeUndefined();
    expect(res.result).toEqual({
      success: true,
      screen: 'wallet',
      route: '/wallet',
      label: 'Wallet',
    });

    const badRes = await ToolDispatcher.executeToolCall({
      id: 'nav-2',
      name: 'navigateToScreen',
      parameters: { screen: 'nonexistent' },
    });
    expect(badRes.error).toContain('Unknown screen');
  });

  test('IntentResolver resolves natural navigation requests', () => {
    const r1 = IntentResolver.resolve('open the wallet page');
    expect(r1.intent).toBe('navigate');
    expect(r1.entities.screen).toBe('wallet');

    const r2 = IntentResolver.resolve('go to settings');
    expect(r2.intent).toBe('navigate');
    expect(r2.entities.screen).toBe('settings');

    const r3 = IntentResolver.resolve('take me to my contacts');
    expect(r3.intent).toBe('navigate');
    expect(r3.entities.screen).toBe('contacts');
  });
});
