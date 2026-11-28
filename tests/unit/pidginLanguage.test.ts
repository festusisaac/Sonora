import { Keypair } from '@stellar/stellar-sdk';
import { IntentResolver } from '../../src/services/ai/intentResolver';
import { LanguageService } from '../../src/services/i18n/language';
import { say } from '../../src/services/i18n/phrases';
import { ProactiveGuidance } from '../../src/services/ai/proactiveGuidance';
import { SonoraAIOrchestrator } from '../../src/services/ai/SonoraAIOrchestrator';

describe('Nigerian Pidgin language mode', () => {
  afterEach(async () => {
    await LanguageService.set('en');
  });

  test('voice commands switch language', () => {
    expect(IntentResolver.resolve('abeg talk pidgin').entities.language).toBe('pcm');
    expect(IntentResolver.resolve('speak english').entities.language).toBe('en');
    expect(IntentResolver.resolve('switch to pidgin').intent).toBe('set_language');
  });

  test('phrases follow the selected language and the speech locale changes', async () => {
    expect(say('greeting')).toContain('How can I help');
    await LanguageService.set('pcm');
    expect(say('greeting')).toContain('Wetin you wan do');
    expect(LanguageService.speechLocale()).toBe('en-NG');
  });

  test('Pidgin payment review keeps the exact English command words', async () => {
    await LanguageService.set('pcm');
    const summary = ProactiveGuidance.formatReviewSummary({
      recipient: Keypair.random().publicKey(),
      recipientName: 'Musa',
      amount: '5',
      asset: 'XLM',
      isFirstTimeRecipient: true,
    });
    expect(summary).toContain('Check am well');
    expect(summary).toContain('confirm payment');
    expect(summary).toContain('never send money to this address');
  });

  test('the orchestrator switches language by voice and still requires "confirm payment"', async () => {
    const orchestrator = SonoraAIOrchestrator.getInstance();
    const res = await orchestrator.processUserInput('talk pidgin', null);
    expect(res.text).toContain('Pidgin');
    expect(LanguageService.get()).toBe('pcm');

    orchestrator.getContextManager().setAwaitingReview({
      recipient: Keypair.random().publicKey(),
      amount: '5',
      asset: 'XLM',
    });
    const navigate = jest.fn();
    orchestrator.setOnNavigate(navigate);
    const yes = await orchestrator.processUserInput('yes', Keypair.random().publicKey());
    expect(navigate).not.toHaveBeenCalled();
    expect(yes.text).toContain('confirm payment');
    orchestrator.getContextManager().reset();
  });
});
