import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { usePathname } from 'expo-router';
import { useWalletStore } from '../store/walletStore';
import { useAppLockStore } from '../store/appLockStore';
import { VoicePrefs } from '../services/preferences/voicePreferences';
import { ClipboardAddressDetector } from '../services/clipboard/clipboardAddressDetector';
import { SonoraAIOrchestrator } from '../services/ai/SonoraAIOrchestrator';
import { SonoraAlert } from '../components/sonora/Dialog';

/** Screens where a payment question would interrupt something more important. */
const QUIET_SCREENS = ['/unlock', '/onboarding', '/wallet/create', '/wallet/restore', '/wallet/backup', '/wallet/pin-backup', '/send', '/cashout'];

/** Android only lets the focused app read the clipboard: wait until SONORA has focus. */
const FOCUS_DELAY_MS = 800;

/**
 * When SONORA is opened (or comes back to the front) and the user has copied a Stellar
 * address in another app, ask once: "Send money to the address you copied?"
 * Answering yes only starts a normal payment draft; review and fingerprint still apply.
 */
export function useClipboardPaymentOffer(): void {
  const pathname = usePathname();
  const locked = useAppLockStore((s) => s.locked);
  const lockDecided = useAppLockStore((s) => s.decided);
  const publicKey = useWalletStore((s) => s.publicKey);
  const pathRef = useRef(pathname);
  const checkingRef = useRef(false);

  useEffect(() => {
    pathRef.current = pathname;
  }, [pathname]);

  useEffect(() => {
    if (!publicKey || !lockDecided || locked) return;

    let timer: ReturnType<typeof setTimeout> | null = null;

    const check = async () => {
      if (checkingRef.current) return;
      if (!VoicePrefs.get().clipboardSuggestions) return;
      if (QUIET_SCREENS.some((p) => pathRef.current.startsWith(p))) return;
      if (useAppLockStore.getState().locked) return;
      const orchestrator = SonoraAIOrchestrator.getInstance();
      if (orchestrator.isBusy()) return;

      checkingRef.current = true;
      try {
        const candidate = await ClipboardAddressDetector.check(useWalletStore.getState().publicKey);
        if (!candidate || orchestrator.isBusy()) return;
        const { title, message } = await orchestrator.prepareClipboardOffer(candidate);
        const id = SonoraAlert.alert(title, message, [
          { text: 'Not now', style: 'cancel', onPress: () => orchestrator.declineClipboardOffer() },
          {
            text: 'Send money',
            onPress: async () => {
              orchestrator.setClipboardOfferDialog(null); // already closing
              await orchestrator.acceptClipboardOffer();
            },
          },
        ]);
        orchestrator.setClipboardOfferDialog(id);
      } finally {
        checkingRef.current = false;
      }
    };

    const schedule = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void check(), FOCUS_DELAY_MS);
    };

    schedule(); // app opened / just unlocked
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') schedule();
    });
    return () => {
      sub.remove();
      if (timer) clearTimeout(timer);
    };
  }, [publicKey, lockDecided, locked]);
}
