import { create } from 'zustand';

/**
 * App lock: when a wallet exists, SONORA opens locked and asks for fingerprint or
 * device PIN, so anyone who picks up the phone cannot hear balances or use the wallet.
 * It locks again after 5 minutes in the background, or on "Lock wallet now".
 */
export const APP_LOCK_TIMEOUT_MS = 5 * 60 * 1000;

interface AppLockState {
  locked: boolean;
  /** Set once the first lock decision has been made at launch. */
  decided: boolean;
  backgroundedAt: number | null;
  lock: () => void;
  unlock: () => void;
  decide: (hasWallet: boolean) => void;
  setBackgroundedAt: (at: number | null) => void;
}

export const useAppLockStore = create<AppLockState>((set) => ({
  locked: false,
  decided: false,
  backgroundedAt: null,
  lock: () => set({ locked: true }),
  unlock: () => set({ locked: false, backgroundedAt: null }),
  decide: (hasWallet) => set({ locked: hasWallet, decided: true }),
  setBackgroundedAt: (backgroundedAt) => set({ backgroundedAt }),
}));
