import { BackupChallenge } from '../../types/wallet';
import { DeviceAuthenticationService } from '../security/deviceAuthenticationService';

export interface VoicePhraseStepResult {
  handled: boolean;
  speech?: string;
  navigateTo?: string;
}

export interface VoiceVerifyCallbacks {
  challenge: BackupChallenge;
  onSelectWord: (wordIndex: number, word: string) => void;
  onAutoVerify: () => Promise<{ success: boolean; error?: string }>;
}

/**
 * Coordinates 100% hands-free voice-paced recovery phrase dictation (groups of 4 words)
 * and voice-driven 3-word backup verification.
 *
 * SECURITY INVARIANT:
 * - Recovery words live strictly in volatile local screen memory and are NEVER
 *   sent to AI providers, chat history, or network endpoints.
 */
export class VoiceBackupService {
  private static phraseWords: string[] = [];
  private static currentGroupIndex = 0; // 0..5 (6 groups of 4 words)
  private static isPhraseUnlocked = false;
  private static authenticatedAt = 0;
  private static readonly AUTH_GRACE_MS = 2 * 60 * 1000;

  /** Records a successful biometric/PIN check made by the recovery phrase screen. */
  public static markAuthenticated(): void {
    this.authenticatedAt = Date.now();
  }

  private static verifyCallbacks: VoiceVerifyCallbacks | null = null;
  private static activeQuestionPos = 0; // 0..2
  private static selectedMap: Record<number, string> = {};

  public static setPhraseWords(words: string[]): void {
    this.phraseWords = words.length === 24 ? [...words] : [];
    this.currentGroupIndex = 0;
    this.isPhraseUnlocked = false;
  }

  public static clearPhraseSession(): void {
    this.authenticatedAt = 0;
    this.phraseWords = [];
    this.currentGroupIndex = 0;
    this.isPhraseUnlocked = false;
  }

  /** 0-based index of the group of 4 words currently being read (0..5). */
  public static getGroupIndex(): number {
    return this.currentGroupIndex;
  }

  /** True once the user authenticated and the readout has started. */
  public static isReadoutUnlocked(): boolean {
    return this.isPhraseUnlocked;
  }

  public static hasActivePhraseSession(): boolean {
    return this.phraseWords.length === 24;
  }

  public static async unlockAndReadFirstGroup(): Promise<string> {
    if (this.phraseWords.length !== 24) {
      return 'No 24-word recovery phrase is currently loaded on screen.';
    }

    // Always gate the audio readout behind biometrics or the device PIN.
    // (A recent successful unlock on the recovery screen counts, to avoid a double prompt.)
    const recentlyAuthenticated = Date.now() - this.authenticatedAt < this.AUTH_GRACE_MS;
    if (!recentlyAuthenticated) {
      const auth = await DeviceAuthenticationService.authenticate(
        'Authenticate to hear your 24 recovery words aloud'
      );
      if (!auth.success) {
        return auth.error && auth.error.includes('no screen lock')
          ? `${auth.error} Your recovery words were not spoken aloud.`
          : 'Authentication canceled. Your recovery words were not spoken aloud.';
      }
      this.markAuthenticated();
    }

    this.isPhraseUnlocked = true;
    this.currentGroupIndex = 0;
    return `Private recovery phrase unlocked. ${this.formatGroupSpeech(0)}`;
  }

  public static formatGroupSpeech(groupIdx: number): string {
    const start = groupIdx * 4;
    const slice = this.phraseWords.slice(start, start + 4);
    const wordsText = slice
      .map((w, offset) => `Word ${start + offset + 1}: ${w}`)
      .join('. ');

    const isLast = groupIdx >= 5;
    const nextHint = isLast
      ? 'That is all 24 words. Say repeat to hear these again, or say verify backup to move to the next step.'
      : 'Say next for the next 4 words, or say repeat to hear these again.';

    return `Group ${groupIdx + 1} of 6. ${wordsText}. ${nextHint}`;
  }

  public static async handlePhraseVoiceCommand(
    rawInput: string
  ): Promise<VoicePhraseStepResult> {
    if (!this.hasActivePhraseSession()) {
      return { handled: false };
    }

    const text = rawInput.trim().toLowerCase();

    // User asks to start reading words aloud
    if (
      text.includes('read') ||
      text.includes('aloud') ||
      text.includes('24 word') ||
      text.includes('twenty four') ||
      text.includes('phrase') ||
      text.includes('hear')
    ) {
      if (
        text.includes('verify') ||
        text.includes('next stage') ||
        text.includes('next step')
      ) {
        return {
          handled: true,
          speech: 'Opening backup verification now.',
          navigateTo: '/wallet/backup-verify',
        };
      }
      const speech = await this.unlockAndReadFirstGroup();
      return { handled: true, speech };
    }

    // Move to backup verification
    if (
      text.includes('verify') ||
      text.includes('next stage') ||
      text.includes('next step') ||
      text.includes('move to the next') ||
      (this.isPhraseUnlocked && this.currentGroupIndex >= 5 && (text.includes('done') || text.includes('next') || text.includes('continue')))
    ) {
      return {
        handled: true,
        speech: 'Opening backup verification now.',
        navigateTo: '/wallet/backup-verify',
      };
    }

    // Paced navigation while unlocked
    if (this.isPhraseUnlocked) {
      if (
        text === 'next' ||
        text.includes('next 4') ||
        text.includes('next four') ||
        text.includes('continue') ||
        text.includes('go ahead') ||
        text.includes('move on')
      ) {
        if (this.currentGroupIndex < 5) {
          this.currentGroupIndex += 1;
          return {
            handled: true,
            speech: this.formatGroupSpeech(this.currentGroupIndex),
          };
        }
        return {
          handled: true,
          speech: 'You have heard all 24 words. Opening backup verification now.',
          navigateTo: '/wallet/backup-verify',
        };
      }

      if (text === 'repeat' || text.includes('again') || text.includes('say that')) {
        return {
          handled: true,
          speech: this.formatGroupSpeech(this.currentGroupIndex),
        };
      }

      if (text.includes('previous') || text === 'back' || text.includes('go back')) {
        this.currentGroupIndex = Math.max(0, this.currentGroupIndex - 1);
        return {
          handled: true,
          speech: this.formatGroupSpeech(this.currentGroupIndex),
        };
      }
    }

    return { handled: false };
  }

  // --- Backup Verification Voice Session ---

  public static registerVerifySession(callbacks: VoiceVerifyCallbacks): void {
    this.verifyCallbacks = callbacks;
    this.activeQuestionPos = 0;
    this.selectedMap = {};
  }

  public static clearVerifySession(): void {
    this.verifyCallbacks = null;
    this.activeQuestionPos = 0;
    this.selectedMap = {};
  }

  public static hasActiveVerifySession(): boolean {
    return Boolean(this.verifyCallbacks);
  }

  public static formatVerifyQuestionSpeech(pos: number): string {
    const cb = this.verifyCallbacks;
    if (!cb || !cb.challenge.challengeItems[pos]) return '';
    const item = cb.challenge.challengeItems[pos];
    const optsText = item.options
      .map((opt, idx) => `Option ${idx + 1}: ${opt}`)
      .join('. ');
    return `Question ${pos + 1} of ${cb.challenge.challengeItems.length}. What is word number ${item.index}? ${optsText}. Say option 1, 2, 3, or 4, or say the word.`;
  }

  public static async handleVerifyVoiceCommand(
    rawInput: string
  ): Promise<VoicePhraseStepResult> {
    const cb = this.verifyCallbacks;
    if (!cb) return { handled: false };

    const items = cb.challenge.challengeItems;
    const text = rawInput.trim().toLowerCase();

    // Ask to hear current options
    if (
      text.includes('speak option') ||
      text.includes('read option') ||
      text.includes('what are the option') ||
      text.includes('repeat') ||
      text.includes('what should i do') ||
      text.includes('what do i do')
    ) {
      return {
        handled: true,
        speech: this.formatVerifyQuestionSpeech(this.activeQuestionPos),
      };
    }

    // Match Option 1..4 for the current active question
    let optionIdx: number | null = null;
    if (text === '1' || text.includes('option 1') || text.includes('option one') || text.includes('first')) {
      optionIdx = 0;
    } else if (text === '2' || text.includes('option 2') || text.includes('option two') || text.includes('second')) {
      optionIdx = 1;
    } else if (text === '3' || text.includes('option 3') || text.includes('option three') || text.includes('third')) {
      optionIdx = 2;
    } else if (text === '4' || text.includes('option 4') || text.includes('option four') || text.includes('fourth')) {
      optionIdx = 3;
    }

    const tokens = text.split(/[^a-z]+/).filter(Boolean);
    let newlyMatchedCount = 0;

    if (optionIdx !== null && items[this.activeQuestionPos]) {
      const currentItem = items[this.activeQuestionPos];
      const chosenWord = currentItem.options[optionIdx];
      if (chosenWord) {
        this.selectedMap[currentItem.index] = chosenWord;
        cb.onSelectWord(currentItem.index, chosenWord);
        newlyMatchedCount += 1;
      }
    } else {
      // Check if user spoke one or multiple option words directly (e.g. "special decks family embrace")
      for (const item of items) {
        const matchedOpt = item.options.find((opt) =>
          tokens.includes(opt.toLowerCase())
        );
        if (matchedOpt) {
          this.selectedMap[item.index] = matchedOpt;
          cb.onSelectWord(item.index, matchedOpt);
          newlyMatchedCount += 1;
        }
      }
    }

    if (newlyMatchedCount === 0) {
      return { handled: false };
    }

    // Find next unanswered question
    const nextUnansweredPos = items.findIndex((it) => !this.selectedMap[it.index]);
    if (nextUnansweredPos !== -1) {
      this.activeQuestionPos = nextUnansweredPos;
      return {
        handled: true,
        speech: `Got it. ${this.formatVerifyQuestionSpeech(nextUnansweredPos)}`,
      };
    }

    // All 3 questions answered: auto-verify!
    const verifyRes = await cb.onAutoVerify();
    if (verifyRes.success) {
      return {
        handled: true,
        speech: 'Backup verified successfully! Your wallet is secured and active. Opening your wallet screen.',
        navigateTo: '/wallet',
      };
    }

    // Reset answers if mismatch so user can retry cleanly
    this.selectedMap = {};
    this.activeQuestionPos = 0;
    return {
      handled: true,
      speech: `Verification did not match. Let us try again. ${this.formatVerifyQuestionSpeech(0)}`,
    };
  }
}
