/**
 * Voice commands that belong to whatever screen is open right now
 * (e.g. "allow camera" on the scanner's permission screen).
 *
 * A screen registers its commands while it is mounted and removes them when it closes.
 * The assistant checks these first, so the screen gets the words before the AI does.
 */
export type ScreenCommandHandler = () => Promise<void> | void;

interface ScreenCommand {
  match: RegExp;
  run: ScreenCommandHandler;
}

const commands = new Map<string, ScreenCommand>();

export const ScreenCommands = {
  /** Returns a function that unregisters the command. */
  register(id: string, match: RegExp, run: ScreenCommandHandler): () => void {
    const entry = { match, run };
    commands.set(id, entry);
    return () => {
      if (commands.get(id) === entry) commands.delete(id);
    };
  },

  /** Runs the first matching command. True when one handled the phrase. */
  async tryHandle(input: string): Promise<boolean> {
    const text = input.toLowerCase().replace(/[.!,?]/g, '').trim();
    for (const command of commands.values()) {
      if (command.match.test(text)) {
        await command.run();
        return true;
      }
    }
    return false;
  },

  /** Test helper. */
  __clear(): void {
    commands.clear();
  },
};
