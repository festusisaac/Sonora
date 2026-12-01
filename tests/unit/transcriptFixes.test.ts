import { fixTranscript } from '../../src/services/speech/transcriptFixes';

describe('Fixing misheard wallet words', () => {
  test.each([
    ['send 30 excellent to amina', 'send 30 XLM to amina'],
    ['transfer 5 excel m to daniel', 'transfer 5 XLM to daniel'],
    ['send 2.5 x l m to amina', 'send 2.5 XLM to amina'],
    ['request twenty excellence', 'request twenty XLM'],
    ['send 10 us dc to amina', 'send 10 USDC to amina'],
    ['how much x l m do i have', 'how much XLM do i have'],
  ])('"%s" becomes "%s"', (heard, fixed) => {
    expect(fixTranscript(heard)).toBe(fixed);
  });

  test('a real "excellent" is left alone', () => {
    expect(fixTranscript('that is excellent')).toBe('that is excellent');
  });
});
