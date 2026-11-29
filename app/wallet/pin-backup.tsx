import React, { useEffect, useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Screen, ScreenHeader, SText, Notice, StatusPill } from '../../src/components/sonora/Primitives';
import { Button } from '../../src/components/sonora/Button';
import { ScreenReaderAnnouncement } from '../../src/components/accessibility/ScreenReaderAnnouncement';
import { PinBackupService, PinBackupError, pinProblem } from '../../src/services/backup/pinBackupService';
import { DeviceAuthenticationService } from '../../src/services/security/deviceAuthenticationService';
import { WalletKeyStorage } from '../../src/services/security/walletKeyStorage';
import { useWalletStore } from '../../src/store/walletStore';
import { HapticsService } from '../../src/services/device/haptics';
import { TTSService } from '../../src/services/speech/tts';
import { colors } from '../../src/theme/colors';

const INTRO =
  'Set up a recovery PIN. If you lose this phone, you can get your wallet back with your phone number and this PIN. Choose at least 6 digits that you will remember, but that others cannot guess. Not your birthday. If you forget the PIN, this backup cannot be used.';

/** Recovery PIN — back up the wallet with a phone number + PIN (no words to remember) */
export default function PinBackupScreen() {
  const { onboarding } = useLocalSearchParams<{ onboarding?: string }>();
  const fromOnboarding = onboarding === '1';

  const [hasBackup, setHasBackup] = useState(false);
  const [phone, setPhone] = useState('');
  const [currentPin, setCurrentPin] = useState('');
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const [needsCurrent, setNeedsCurrent] = useState(false);

  useEffect(() => {
    PinBackupService.isEnabled().then(setHasBackup).catch(() => {});
    PinBackupService.warmUp();
    void TTSService.speak(INTRO).catch(() => {});
  }, []);

  const fail = async (msg: string) => {
    setError(msg);
    setAnnouncement(msg);
    await HapticsService.notificationError();
    await TTSService.speak(msg);
  };

  const save = async () => {
    setError(null);
    const problem = pinProblem(pin);
    if (problem) return fail(problem);
    if (pin !== confirmPin) return fail('The two PINs are different. Please type the same PIN twice.');

    // Reading the wallet to encrypt it requires fingerprint or device PIN
    const auth = await DeviceAuthenticationService.authenticate('Confirm it is you to save your recovery PIN');
    if (!auth.success) return fail(auth.error || 'Authentication cancelled. Nothing was saved.');

    setBusy(true);
    try {
      await TTSService.speak('Securing your backup. This takes a few seconds.');
      await PinBackupService.createBackup({
        phone,
        pin,
        currentPin: needsCurrent || hasBackup ? currentPin || undefined : undefined,
      });
      await WalletKeyStorage.setBackupVerified(true);
      useWalletStore.getState().setBackedUp(true);
      await HapticsService.notificationSuccess();
      setPin('');
      setConfirmPin('');
      setCurrentPin('');
      const msg =
        'Your recovery PIN is saved. On a new phone, choose Restore, then Restore with recovery PIN, and enter your phone number and this PIN.';
      setAnnouncement(msg);
      await TTSService.speak(msg);
      if (fromOnboarding) {
        router.replace({ pathname: '/onboarding/ready' as never, params: { method: 'pin' } } as never);
      } else {
        router.back();
      }
    } catch (err) {
      if (err instanceof PinBackupError && err.code === 'exists') setNeedsCurrent(true);
      await fail(err instanceof Error ? err.message : 'Saving the backup failed.');
    } finally {
      setBusy(false);
    }
  };

  const showCurrent = hasBackup || needsCurrent;

  return (
    <Screen
      footer={
        <View style={styles.footer}>
          <Button
            label={busy ? 'Saving…' : showCurrent ? 'Change recovery PIN' : 'Save recovery PIN'}
            size="large"
            icon="lock"
            loading={busy}
            accessibilityHint="Asks for your fingerprint, then saves an encrypted backup"
            onPress={() => void save()}
          />
          {fromOnboarding ? (
            <Button
              label="Skip for now"
              variant="secondary"
              accessibilityHint="Your wallet will have no backup until you set one up in Settings"
              onPress={() => router.replace('/onboarding/ready' as never)}
            />
          ) : null}
        </View>
      }
    >
      <ScreenReaderAnnouncement message={announcement} />
      <ScreenHeader title="Recovery PIN." showTestnet />
      {hasBackup ? <StatusPill kind="verified" label="Recovery PIN is on" /> : null}
      <SText size={18} color={colors.textBody} lineHeight={27}>
        If you lose this phone, get your wallet back with your phone number and a PIN. No words to remember.
      </SText>

      <View style={styles.card}>
        <SText size={14} weight="600">
          Your phone number
        </SText>
        <TextInput
          value={phone}
          onChangeText={setPhone}
          keyboardType="phone-pad"
          autoComplete="tel"
          placeholder="e.g. 0803 000 0000"
          placeholderTextColor={colors.secondary}
          accessibilityLabel="Your phone number"
          accessibilityHint="Used only to find your backup. It is scrambled on this phone before it is sent."
          style={styles.input}
        />

        {showCurrent ? (
          <>
            <SText size={14} weight="600">
              Current recovery PIN
            </SText>
            <TextInput
              value={currentPin}
              onChangeText={setCurrentPin}
              keyboardType="number-pad"
              secureTextEntry
              importantForAutofill="no"
              accessibilityLabel="Current recovery PIN"
              style={styles.input}
            />
          </>
        ) : null}

        <SText size={14} weight="600">
          {showCurrent ? 'New recovery PIN' : 'Recovery PIN (at least 6 digits)'}
        </SText>
        <TextInput
          value={pin}
          onChangeText={setPin}
          keyboardType="number-pad"
          secureTextEntry
          importantForAutofill="no"
          accessibilityLabel={showCurrent ? 'New recovery PIN, at least 6 digits' : 'Recovery PIN, at least 6 digits'}
          style={styles.input}
        />
        <SText size={14} weight="600">
          Type the PIN again
        </SText>
        <TextInput
          value={confirmPin}
          onChangeText={setConfirmPin}
          keyboardType="number-pad"
          secureTextEntry
          importantForAutofill="no"
          accessibilityLabel="Type the PIN again"
          style={styles.input}
        />
      </View>

      {error ? (
        <Notice kind="danger" icon="alert">
          {error}
        </Notice>
      ) : null}

      <Notice kind="warning" icon="alert" title="Remember this PIN.">
        If you forget it, this backup cannot be used. Wrong guesses lock the backup for a while, so nobody can try every PIN.
      </Notice>
      <Notice icon="shield">
        Your PIN never leaves this phone. Your wallet is encrypted here before it is saved.
      </Notice>
    </Screen>
  );
}

const styles = StyleSheet.create({
  footer: { paddingHorizontal: 20, paddingBottom: 16, paddingTop: 8, gap: 10 },
  card: {
    gap: 10,
    padding: 16,
    borderRadius: 20,
    backgroundColor: colors.white,
    borderWidth: 1.5,
    borderColor: colors.border,
  },
  input: {
    minHeight: 56,
    borderRadius: 16,
    borderWidth: 2,
    borderColor: colors.black,
    backgroundColor: colors.white,
    paddingHorizontal: 14,
    fontSize: 22,
    color: colors.black,
    fontFamily: 'Inter_600SemiBold',
    letterSpacing: 2,
  },
});
