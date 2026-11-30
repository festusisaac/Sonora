import '../src/config/polyfills';

import React, { useEffect } from 'react';
import { AppState } from 'react-native';
import { Stack, router, usePathname } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import {
  useFonts,
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  Inter_700Bold,
  Inter_800ExtraBold,
} from '@expo-google-fonts/inter';
import { QueryProvider } from '../src/providers/QueryProvider';
import { ThemeProvider } from '../src/providers/ThemeProvider';
import { colors } from '../src/theme/colors';
import { useWalletStore } from '../src/store/walletStore';
import { useAppLockStore, APP_LOCK_TIMEOUT_MS } from '../src/store/appLockStore';
import { ScreenReaderService } from '../src/services/accessibility/screenReader';
import { SonoraAIOrchestrator } from '../src/services/ai/SonoraAIOrchestrator';
import { VoicePrefs } from '../src/services/preferences/voicePreferences';
import { HapticsService } from '../src/services/device/haptics';
import { TTSService } from '../src/services/speech/tts';
import { DialogHost } from '../src/components/sonora/Dialog';
import { useClipboardPaymentOffer } from '../src/hooks/useClipboardPaymentOffer';
import * as Network from 'expo-network';
import { useAIStore } from '../src/store/aiStore';

/** Offers to pay a Stellar address the user copied in another app. */
function ClipboardOfferGate() {
  useClipboardPaymentOffer();
  return null;
}

/** Sends the user to /unlock whenever the wallet is locked. */
function AppLockGate() {
  const pathname = usePathname();
  const locked = useAppLockStore((s) => s.locked);

  useEffect(() => {
    if (locked && pathname !== '/unlock') {
      router.push('/unlock' as never);
    }
  }, [locked, pathname]);

  // Lock again after 5 minutes in the background
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      const lockState = useAppLockStore.getState();
      if (state === 'background' || state === 'inactive') {
        if (!lockState.backgroundedAt) lockState.setBackgroundedAt(Date.now());
      } else if (state === 'active') {
        const away = lockState.backgroundedAt ? Date.now() - lockState.backgroundedAt : 0;
        lockState.setBackgroundedAt(null);
        if (away > APP_LOCK_TIMEOUT_MS && useWalletStore.getState().publicKey) {
          lockState.lock();
        }
      }
    });
    return () => sub.remove();
  }, []);

  return null;
}

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
    Inter_800ExtraBold,
  });

  // Load the wallet, voice preferences and screen-reader state once at launch, so no
  // screen (or the AI) ever believes "there is no wallet" after an app restart.
  useEffect(() => {
    ScreenReaderService.init();
    void (async () => {
      await useWalletStore.getState().initializeFromStorage();
      // A saved wallet opens locked behind fingerprint / device PIN
      useAppLockStore.getState().decide(Boolean(useWalletStore.getState().publicKey));
    })();
    void SonoraAIOrchestrator.restorePreferences().catch(() => {});
    const unsubscribe = VoicePrefs.subscribe((prefs) => HapticsService.setEnabled(prefs.hapticsEnabled));
    void VoicePrefs.restore().catch(() => {});
    // Check the ElevenLabs voice early, so the welcome sentence already uses it
    TTSService.warmUp();

    // Offline voice state: shown on the orb, and spoken once when the connection drops
    const applyNetwork = (state: Network.NetworkState) => {
      const offline = state.isConnected === false || state.isInternetReachable === false;
      const was = useAIStore.getState().isOffline;
      useAIStore.getState().setOffline(offline);
      if (offline && !was) void HapticsService.notificationError();
    };
    Network.getNetworkStateAsync().then(applyNetwork).catch(() => {});
    const netSub = Network.addNetworkStateListener(applyNetwork);

    return () => {
      unsubscribe();
      netSub.remove();
    };
  }, []);

  // Hold the first frame until Inter is ready (falls back to system fonts on error)
  if (!fontsLoaded && !fontError) {
    return null;
  }

  return (
    <SafeAreaProvider>
      <QueryProvider>
        <ThemeProvider>
          <StatusBar style="dark" />
          <AppLockGate />
          <ClipboardOfferGate />
          <Stack
            screenOptions={{
              headerShown: false,
              contentStyle: { backgroundColor: colors.milky },
              animation: 'slide_from_right',
            }}
          >
            <Stack.Screen name="index" options={{ title: 'SONORA Assistant' }} />
            <Stack.Screen
              name="unlock"
              options={{ title: 'Unlock SONORA', gestureEnabled: false, animation: 'fade' }}
            />
          </Stack>
          <DialogHost />
        </ThemeProvider>
      </QueryProvider>
    </SafeAreaProvider>
  );
}
