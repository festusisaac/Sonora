/**
 * MnemonicHandoff
 *
 * One-time, in-memory hand-off of a freshly generated recovery phrase from the
 * service that created it to the screen that displays it.
 *
 * WHY: Passing a recovery phrase as a router param puts it in the navigation URL,
 * navigation state and history. This hand-off keeps it in a single private variable
 * that is cleared on first read and expires automatically.
 *
 * Any later viewing of the phrase must go through biometric/PIN authentication and
 * read it from secure storage.
 */
const HANDOFF_TTL_MS = 2 * 60 * 1000;

let pendingPhrase: string | null = null;
let pendingAt = 0;

export const MnemonicHandoff = {
  set(phrase: string): void {
    pendingPhrase = phrase;
    pendingAt = Date.now();
  },

  /** Returns the phrase once, then forgets it. */
  consume(): string | null {
    const phrase = pendingPhrase;
    const fresh = Date.now() - pendingAt <= HANDOFF_TTL_MS;
    pendingPhrase = null;
    pendingAt = 0;
    return phrase && fresh ? phrase : null;
  },

  clear(): void {
    pendingPhrase = null;
    pendingAt = 0;
  },
};
