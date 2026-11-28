import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BackHandler, Pressable, StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { Screen, BrandHeader, SText, Notice } from '../src/components/sonora/Primitives';
import { Button } from '../src/components/sonora/Button';
import { Icon } from '../src/components/sonora/Icon';
import { DeviceAuthenticationService } from '../src/services/security/deviceAuthenticationService';
import { useAppLockStore } from '../src/store/appLockStore';
import { HapticsService } from '../src/services/device/haptics';
import { TTSService } from '../src/services/speech/tts';
import { colors } from '../src/theme/colors';

/**
 * 05 Unlock (returning user) — fingerprint or device PIN before the wallet opens.
 */
export default function UnlockScreen() {
  const unlock = useAppLockStore((s) => s.unlock);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const promptedRef = useRef(false);

  // The hardware back button must never skip the lock
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => true);
    return () => sub.remove();
  }, []);

  const attempt = useCallback(
    async (prompt = 'Unlock SONORA') => {
      if (busy) return;
      setBusy(true);
      try {
        const res = await DeviceAuthenticationService.authenticate(prompt);
        if (res.success) {
          await HapticsService.notificationSuccess();
          unlock();
          if (router.canGoBack()) router.back();
          else router.replace('/');
          return;
        }
        await HapticsService.notificationError();
        const msg =
          res.error && res.error.includes('no screen lock')
            ? res.error
            : 'Not recognised. Try again, or use your device PIN.';
        setError(msg);
        await TTSService.speak(msg);
      } finally {
        setBusy(false);
      }
    },
    [busy, unlock]
  );

  // Greet and prompt once on arrival
  useEffect(() => {
    if (promptedRef.current) return;
    promptedRef.current = true;
    void (async () => {
      await TTSService.speak('Welcome back. Unlock your wallet with your fingerprint or device PIN.');
      void attempt();
    })();
  }, [attempt]);

  return (
    <Screen scroll={false} contentStyle={styles.content}>
      <BrandHeader size={18} />

      <View style={styles.flex} />
      <View style={styles.center}>
        <SText size={34} weight="800" center tracking={-0.6} accessibilityRole="header">
          Welcome back.
        </SText>
        <SText size={18} color={colors.textBody} center>
          Unlock your wallet to continue.
        </SText>
      </View>

      <View style={styles.sensorWrap}>
        <View style={styles.sensorHalo}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Unlock with fingerprint"
            accessibilityHint="Opens the fingerprint or device PIN prompt"
            onPress={() => void attempt()}
            disabled={busy}
            style={({ pressed }) => [styles.sensor, pressed ? styles.sensorPressed : null]}
          >
            <Icon name="fingerprint" size={64} strokeWidth={1.8} />
          </Pressable>
        </View>
      </View>
      <SText size={16} weight="600" center>
        Touch the sensor or this button
      </SText>

      <View style={styles.flex} />
      {error ? (
        <Notice kind="danger" icon="alert">
          {error}
        </Notice>
      ) : null}
      <Button
        label="Use device PIN instead"
        variant="secondary"
        accessibilityHint="Opens the device PIN prompt"
        onPress={() => void attempt('Enter your device PIN to unlock SONORA')}
        disabled={busy}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { paddingTop: 16, paddingBottom: 24, gap: 20 },
  flex: { flex: 1 },
  center: { alignItems: 'center', gap: 10 },
  sensorWrap: { alignItems: 'center', marginTop: 24 },
  sensorHalo: {
    padding: 14,
    borderRadius: 999,
    backgroundColor: colors.white,
    borderWidth: 1.5,
    borderColor: colors.border,
  },
  sensor: {
    width: 168,
    height: 168,
    borderRadius: 84,
    borderWidth: 3,
    borderColor: colors.black,
    backgroundColor: colors.yellow,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sensorPressed: { backgroundColor: colors.primaryHover },
});
