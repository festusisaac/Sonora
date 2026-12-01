import { Keypair } from '@stellar/stellar-sdk';
import { IntentResolver } from '../../src/services/ai/intentResolver';
import { SonoraAIOrchestrator } from '../../src/services/ai/SonoraAIOrchestrator';
import { ScreenCommands } from '../../src/services/ai/screenCommands';
import { useAIStore } from '../../src/store/aiStore';

const PK = Keypair.random().publicKey();

describe('QR, scanner and payment-request phrases', () => {
  test.each([
    'scan QR code',
    'open the scanner',
    'open QR scanner',
    'open the QR code scanner',
    'scan a code to pay',
    'use the camera to read a QR code',
  ])('"%s" opens the scanner', (phrase) => {
    expect(IntentResolver.resolve(phrase).intent).toBe('scan_qr');
  });

  test('"scan a contact" opens the scanner to save a contact', () => {
    expect(IntentResolver.resolve('scan a contact QR code').entities.scanPurpose).toBe('contact');
  });

  test.each(['show my QR code', 'show QR code for a sighted sender', 'display my QR', 'open my QR code'])(
    '"%s" shows MY QR code',
    (phrase) => {
      const r = IntentResolver.resolve(phrase);
      expect(r.intent).toBe('receive_funds');
      expect(r.entities.receiveView).toBe('qr');
    }
  );

  test('"request 20 XLM for rent" is a payment request with amount and memo', () => {
    const r = IntentResolver.resolve('request 20 XLM for rent');
    expect(r.intent).toBe('request_payment');
    expect(r.entities).toMatchObject({ amount: '20', asset: 'XLM', memo: 'rent' });
  });

  test('"ask for 5 USDC" and "request a specific amount" are payment requests', () => {
    expect(IntentResolver.resolve('ask for 5 USDC')).toMatchObject({
      intent: 'request_payment',
      entities: { amount: '5', asset: 'USDC' },
    });
    expect(IntentResolver.resolve('request a specific amount').intent).toBe('request_payment');
  });
});

describe('The assistant opens the right part of the screen', () => {
  const orchestrator = SonoraAIOrchestrator.getInstance();
  let navigated: unknown[] = [];

  beforeEach(() => {
    navigated = [];
    orchestrator.setOnNavigate((t) => navigated.push(t));
    orchestrator.getContextManager().reset();
    useAIStore.getState().clearConversation();
  });

  afterAll(() => orchestrator.setOnNavigate(undefined));

  test('"show my QR code" opens Receive with the QR code visible', async () => {
    const res = await orchestrator.processUserInput('show my QR code', PK);
    expect(navigated[0]).toMatchObject({ pathname: '/receive', params: { view: 'qr' } });
    expect(res.text).toContain('Showing your QR code');
  });

  test('"request 20 XLM" opens Receive with the request ready', async () => {
    const res = await orchestrator.processUserInput('request 20 XLM', PK);
    expect(navigated[0]).toMatchObject({
      pathname: '/receive',
      params: { request: '1', amount: '20', asset: 'XLM' },
    });
    expect(res.text).toContain('payment request for 20 XLM is ready');
  });

  test('"open the scanner" opens the scanner even in the middle of a payment', async () => {
    orchestrator.getContextManager().startPaymentWorkflow({});
    useAIStore.getState().setWorkflowStep('collecting_payment_details');
    await orchestrator.processUserInput('open the scanner', PK);
    expect(navigated[0]).toMatchObject({ pathname: '/send/scan' });
  });
});

describe('Screen voice commands', () => {
  afterEach(() => ScreenCommands.__clear());

  test('"allow camera" goes to the open screen before the AI', async () => {
    const run = jest.fn();
    const unregister = ScreenCommands.register(
      'cam',
      /^(yes|allow)$|\b(allow|enable)\b.*\b(camera|access)\b/,
      run
    );
    await SonoraAIOrchestrator.getInstance().processUserInput('Allow camera.', PK);
    expect(run).toHaveBeenCalledTimes(1);

    unregister();
    expect(await ScreenCommands.tryHandle('allow camera')).toBe(false);
  });
});
