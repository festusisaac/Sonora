/**
 * Fixes words the phone's speech recognizer commonly mishears in a wallet.
 * "Send 30 excellent to Amina" -> "Send 30 XLM to Amina".
 *
 * Only replaces a word next to an amount (a number before it), so a real
 * "excellent" ("that is excellent") is left alone.
 */

const NUMBER = String.raw`(\d+(?:[.,]\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand)`;

/** Ways the recognizer writes "XLM" when it does not know the word. */
const XLM_HEARD = [
  'x\\s*l\\s*m',
  'x\\.\\s*l\\.\\s*m\\.?',
  'excellent',
  'excellence',
  'excel\\s*(?:m|em|them|him)?',
  'ex\\s*l\\s*m',
  'ex\\s*elem',
  'axle\\s*m',
  'xl\\s*m',
  'xlms?',
  'x\\s*elm',
  'x\\s*lm',
  'xl\\s*em',
  'excelm',
];

/** Ways it writes "USDC". */
const USDC_HEARD = ['u\\s*s\\s*d\\s*c', 'us\\s*dc', 'usd\\s*(?:c|see|sea)', 'u\\s*s\\s*d\\s*see'];

const xlmAfterNumber = new RegExp(String.raw`\b${NUMBER}\s+(?:${XLM_HEARD.join('|')})\b`, 'gi');
const usdcAfterNumber = new RegExp(String.raw`\b${NUMBER}\s+(?:${USDC_HEARD.join('|')})\b`, 'gi');
/** Spelled-out letters on their own are always meant as the asset. */
const xlmSpelled = /\b(?:x\.?\s+l\.?\s+m\.?|x\.l\.m\.?)(?=\s|$)/gi;
const usdcSpelled = /\bu\.?\s+s\.?\s+d\.?\s+c\.?(?=\s|$)/gi;

export function fixTranscript(text: string): string {
  return text
    .replace(xlmAfterNumber, (_m, n: string) => `${n} XLM`)
    .replace(usdcAfterNumber, (_m, n: string) => `${n} USDC`)
    .replace(xlmSpelled, 'XLM')
    .replace(usdcSpelled, 'USDC')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Words to tell the phone's recognizer to expect (Android 13+). */
export const WALLET_VOCABULARY = [
  'XLM',
  'USDC',
  'Stellar',
  'lumens',
  'SONORA',
  'confirm payment',
  'cancel',
  'send',
  'transfer',
  'balance',
  'contacts',
  'receive',
  'scan',
  'memo',
];
