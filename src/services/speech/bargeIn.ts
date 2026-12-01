/**
 * Talking over SONORA ("barge-in").
 *
 * While SONORA speaks, the microphone stays open so the user can interrupt by voice.
 * Phone speakers leak into the microphone, so the recognizer also hears SONORA's own
 * words. These helpers separate the user's words from that echo:
 *
 * - A phrase that is only a run of words SONORA is saying is echo and is ignored.
 * - Echo at the start of a phrase ("...balance is ten thousand. check my history")
 *   is cut off, and the user's part is kept.
 * - "Stop", "wait", "cancel"... always stop SONORA talking, even when she said the same
 *   word herself; then they only count as "stop", so her echo never cancels anything.
 */

const INTERRUPT_PHRASE =
  /^(?:(?:ok|okay|hey|sonora)\s+)*(stop|stop it|stop talking|wait|wait a minute|hold on|cancel|quiet|be quiet|enough|pause|shut up)$/;

export function speechWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s']/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

export function isInterruptPhrase(text: string): boolean {
  return INTERRUPT_PHRASE.test(speechWords(text).join(' '));
}

/** Length of the longest start of `heard` that appears, word for word, inside `spoken`. */
function echoPrefixLength(heard: string[], spoken: string[]): number {
  let best = 0;
  for (let start = 0; start < spoken.length; start++) {
    let n = 0;
    while (n < heard.length && start + n < spoken.length && heard[n] === spoken[start + n]) n++;
    if (n > best) best = n;
    if (best === heard.length) break;
  }
  return best;
}

export interface EchoCheck {
  /** What SONORA is saying now, or said just before this phrase arrived. */
  spokenTexts: string[];
  /** true while SONORA is still talking; false in the short moment after she stops. */
  stillSpeaking: boolean;
}

/**
 * Returns the user's own words from a phrase heard while SONORA was talking, or null
 * when it was only SONORA's echo.
 */
export function removeEcho(heard: string, check: EchoCheck): string | null {
  const words = speechWords(heard);
  if (words.length === 0) return null;
  if (isInterruptPhrase(heard)) {
    // SONORA herself said this word ("say cancel to stop"): it may be her echo, so it
    // only stops her talking and never cancels what the user is doing.
    const said = check.stillSpeaking && check.spokenTexts.some((s) => echoPrefixLength(words, speechWords(s)) === words.length);
    return said ? 'stop' : words.join(' ');
  }

  let rest = words;
  // Cut echo from the start, repeatedly (it can span two of SONORA's sentences)
  for (let guard = 0; guard < 4 && rest.length > 0; guard++) {
    let cut = 0;
    for (const spoken of check.spokenTexts) {
      cut = Math.max(cut, echoPrefixLength(rest, speechWords(spoken)));
    }
    // A single shared word at the start ("send", "yes") is usually the user's own word.
    // Treat it as echo only if it is the whole phrase and SONORA is still talking.
    const minCut = rest.length === 1 && check.stillSpeaking ? 1 : 2;
    if (cut < minCut) break;
    rest = rest.slice(cut);
  }
  return rest.length > 0 ? rest.join(' ') : null;
}

/**
 * Should an in-progress (partial) phrase stop SONORA right away? Needs either an
 * interrupt word or at least two words that are not SONORA's echo, so stray noise
 * and her own voice do not cut her off.
 */
export function shouldInterrupt(partial: string, check: EchoCheck): boolean {
  if (isInterruptPhrase(partial)) return true;
  // Her echo is often misheard, so it does not match her words exactly. Count only
  // words she is not saying at all; two of those means the user is talking.
  const hers = new Set(check.spokenTexts.flatMap(speechWords));
  const own = speechWords(partial).filter((w) => !hers.has(w));
  return own.length >= 2;
}
