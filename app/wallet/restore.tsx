import React, { useEffect, useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import { ScreenReaderAnnouncement } from '../../src/components/accessibility/ScreenReaderAnnouncement';
import { useWallet } from '../../src/hooks/useWallet';
import { MnemonicService } from '../../src/services/wallet/mnemonicService';
import { WalletExistsError } from '../../src/services/wallet/walletCreationService';
import { PasskeyWalletService } from '../../src/services/wallet/passkeyWalletService';
import { PinBackupService } from '../../src/services/backup/pinBackupService';
import { useWalletStore } from '../../src/store/walletStore';
import { DeviceAuthenticationService } from '../../src/services/security/deviceAuthenticationService';
import { ClipboardService } from '../../src/services/device/clipboard';
import { HapticsService } from '../../src/services/device/haptics';
import { TTSService } from '../../src/services/speech/tts';
import { colors } from '../../src/theme/colors';

import { Screen, ScreenHeader, SText, SectionLabel, Notice } from '../../src/components/sonora/Primitives';
import { Button } from '../../src/components/sonora/Button';
import { SonoraAlert } from '../../src/components/sonora/Dialog';

export default function RestoreWalletScreen() {
  // Wake the backup database early, so a PIN restore answers quickly
  useEffect(() => {
    PinBackupService.warmUp();
  }, []);
  const { restoreWallet, isLoading } = useWallet();
  const [phraseInput, setPhraseInput] = useState<string>('');
  const [announcement, setAnnouncement] = useState<string>('');
  const [errorStatus, setErrorStatus] = useState<string | null>(null);

  const words = MnemonicService.splitMnemonic(phraseInput);
  const wordCount = words.length;

  const handleTextChange = (text: string) => {
    setPhraseInput(text);
    setErrorStatus(null);
  };

  const handlePasteClipboard = async () => {
    const text = await Clipboard.getStringAsync();
    if (text) {
      setPhraseInput(text);
      // A recovery phrase must not linger on the clipboard where other apps can read it
      await ClipboardService.clear();
      await HapticsService.selection();
      const count = MnemonicService.splitMnemonic(text).length;
      setAnnouncement(`Pasted ${count} words from clipboard. Clipboard has been cleared for your safety.`);
    }
  };

  const handleClear = () => {
    setPhraseInput('');
    setErrorStatus(null);
  };

  const handleRestore = async () => {
    const validation = MnemonicService.validate(phraseInput, { allow12Words: true });
    if (!validation.isValid) {
      const errorMsg = validation.error || 'Invalid recovery phrase.';
      setErrorStatus(errorMsg);
      await TTSService.speak(errorMsg);
      await HapticsService.notificationError();
      return;
    }

    await performRestore(false);
  };

  const performRestore = async (replaceExisting: boolean) => {
    try {
      await restoreWallet(phraseInput, '', { replaceExisting });
      setPhraseInput('');
      await HapticsService.notificationSuccess();
      await TTSService.speak('Wallet restored successfully from recovery phrase.');
      SonoraAlert.alert(
        'Wallet Restored',
        'Your Stellar Testnet wallet has been restored successfully.',
        [{ text: 'Go to Wallet', onPress: () => router.replace('/wallet') }]
      );
    } catch (err) {
      await HapticsService.notificationError();
      if (err instanceof WalletExistsError) {
        const warning =
          'Warning. A different wallet already exists on this device. Restoring will permanently replace it. Only continue if you have the recovery phrase for the current wallet written down.';
        setErrorStatus(warning);
        SonoraAlert.alert('Replace Existing Wallet?', warning, [
          { text: 'Keep Current Wallet', style: 'cancel' },
          {
            text: 'Replace Wallet',
            style: 'destructive',
            onPress: async () => {
              const auth = await DeviceAuthenticationService.authenticate(
                'Confirm replacing your existing wallet'
              );
              if (!auth.success) {
                const msg = auth.error || 'Authentication failed. Your current wallet was kept.';
                setErrorStatus(msg);
                await TTSService.speak(msg);
                return;
              }
              await performRestore(true);
            },
          },
        ]);
        return;
      }
      const msg = err instanceof Error ? err.message : 'Wallet restoration failed.';
      setErrorStatus(msg);
      await TTSService.speak(`Wallet restoration failed. ${msg}`);
    }
  };

  const passkeys = PasskeyWalletService.isSupported();
  const [passkeyBusy, setPasskeyBusy] = useState(false);

  /** Restore with the passkey synced through the user's Google account — no words needed. */
  const restoreWithPasskey = async (replaceExisting = false) => {
    setPasskeyBusy(true);
    setErrorStatus(null);
    try {
      const { publicKey } = await PasskeyWalletService.restoreWallet({ replaceExisting });
      const store = useWalletStore.getState();
      store.setPublicKey(publicKey);
      store.setBackedUp(true);
      await HapticsService.notificationSuccess();
      await TTSService.speak(
        `Welcome back. Your wallet ending in ${publicKey.slice(-4).split('').join(' ')} is restored.`
      );
      router.replace('/wallet');
    } catch (err) {
      await HapticsService.notificationError();
      if (err instanceof WalletExistsError) {
        SonoraAlert.alert(
          'Replace existing wallet?',
          'A different wallet is already on this phone. Restoring will replace it. Only continue if that wallet is backed up.',
          [
            { text: 'Keep current wallet', style: 'cancel' },
            {
              text: 'Replace wallet',
              style: 'destructive',
              onPress: async () => {
                const auth = await DeviceAuthenticationService.authenticate('Confirm replacing your existing wallet');
                if (auth.success) await restoreWithPasskey(true);
              },
            },
          ]
        );
        return;
      }
      const msg = err instanceof Error ? err.message : 'Could not restore with a passkey.';
      setErrorStatus(msg);
      await TTSService.speak(msg);
    } finally {
      setPasskeyBusy(false);
    }
  };

  const [pinOpen, setPinOpen] = useState(false);
  const [pinPhone, setPinPhone] = useState('');
  const [pinValue, setPinValue] = useState('');
  const [pinBusy, setPinBusy] = useState(false);

  /** Restore with phone number + recovery PIN (no words needed). */
  const restoreWithPin = async (replaceExisting = false) => {
    setPinBusy(true);
    setErrorStatus(null);
    try {
      await TTSService.speak('Checking your PIN. This takes a few seconds.');
      const { publicKey } = await PinBackupService.restore({ phone: pinPhone, pin: pinValue, replaceExisting });
      const store = useWalletStore.getState();
      store.setPublicKey(publicKey);
      store.setBackedUp(true);
      setPinValue('');
      await HapticsService.notificationSuccess();
      await TTSService.speak(`Welcome back. Your wallet ending in ${publicKey.slice(-4).split('').join(' ')} is restored.`);
      router.replace('/wallet');
    } catch (err) {
      await HapticsService.notificationError();
      if (err instanceof WalletExistsError) {
        SonoraAlert.alert(
          'Replace existing wallet?',
          'A different wallet is already on this phone. Restoring will replace it. Only continue if that wallet is backed up.',
          [
            { text: 'Keep current wallet', style: 'cancel' },
            {
              text: 'Replace wallet',
              style: 'destructive',
              onPress: async () => {
                const auth = await DeviceAuthenticationService.authenticate('Confirm replacing your existing wallet');
                if (auth.success) await restoreWithPin(true);
              },
            },
          ]
        );
        return;
      }
      const msg = err instanceof Error ? err.message : 'Could not restore with the recovery PIN.';
      setErrorStatus(msg);
      await TTSService.speak(msg);
    } finally {
      setPinBusy(false);
    }
  };

  const target = wordCount > 12 ? 24 : 12;
  const countLabel = wordCount === 0 ? 'No words yet' : `${wordCount} of ${target} words`;

  return (
    <Screen
      footer={
        <View style={styles.footer}>
          <Button
            label={isLoading ? 'Restoring…' : 'Restore wallet'}
            size="large"
            icon="restore"
            loading={isLoading}
            disabled={wordCount === 0}
            accessibilityHint="Checks the phrase and restores your Stellar Testnet wallet on this phone"
            onPress={() => void handleRestore()}
          />
        </View>
      }
    >
      <ScreenReaderAnnouncement message={announcement} />
      <ScreenHeader title="Restore wallet." showTestnet />
      {passkeys ? (
        <View style={styles.passkeyCard}>
          <SText size={20} weight="800">
            Restore with your passkey
          </SText>
          <SText size={16} color={colors.textBody} lineHeight={23}>
            Make sure this phone is signed in to the same Google account, then use your fingerprint. No words needed.
          </SText>
          <Button
            label={passkeyBusy ? 'Restoring…' : 'Restore with fingerprint'}
            icon="fingerprint"
            size="large"
            loading={passkeyBusy}
            onPress={() => void restoreWithPasskey()}
          />
        </View>
      ) : null}
      <View style={styles.passkeyCard}>
        <SText size={20} weight="800">
          Restore with recovery PIN
        </SText>
        <SText size={16} color={colors.textBody} lineHeight={23}>
          Use the phone number and PIN you chose when you set up your recovery PIN.
        </SText>
        {pinOpen ? (
          <>
            <TextInput
              value={pinPhone}
              onChangeText={setPinPhone}
              keyboardType="phone-pad"
              autoComplete="tel"
              placeholder="Phone number"
              placeholderTextColor={colors.secondary}
              accessibilityLabel="Phone number used for your recovery PIN"
              style={styles.pinInput}
            />
            <TextInput
              value={pinValue}
              onChangeText={setPinValue}
              keyboardType="number-pad"
              secureTextEntry
              importantForAutofill="no"
              placeholder="Recovery PIN"
              placeholderTextColor={colors.secondary}
              accessibilityLabel="Recovery PIN"
              style={styles.pinInput}
            />
            <Button
              label={pinBusy ? 'Restoring…' : 'Restore with PIN'}
              icon="lock"
              size="large"
              loading={pinBusy}
              onPress={() => void restoreWithPin()}
            />
          </>
        ) : (
          <Button label="Use recovery PIN" variant="secondary" icon="lock" onPress={() => setPinOpen(true)} />
        )}
      </View>
      <SText size={14} weight="700" tracking={1.2} color={colors.secondary} accessibilityRole="header">
        OR TYPE YOUR 24 WORDS
      </SText>
      <SText size={18} color={colors.textBody} lineHeight={27}>
        Type or paste your 12 or 24 recovery words, separated by spaces. They never leave this phone.
      </SText>

      <View style={styles.card}>
        <View style={styles.rowBetween}>
          <SectionLabel>RECOVERY PHRASE</SectionLabel>
          <View accessible={true} accessibilityLiveRegion="polite" accessibilityLabel={countLabel} style={styles.countPill}>
            <SText size={13} weight="700">
              {countLabel}
            </SText>
          </View>
        </View>
        <TextInput
          style={styles.textInput}
          multiline
          numberOfLines={5}
          value={phraseInput}
          onChangeText={handleTextChange}
          placeholder="word1 word2 word3 …"
          placeholderTextColor={colors.secondary}
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="off"
          importantForAutofill="no"
          spellCheck={false}
          accessibilityLabel="Recovery phrase"
          accessibilityHint="Type or paste your recovery words separated by spaces"
        />
        <View style={styles.row10}>
          <Button label="Paste" icon="copy" variant="secondary" size="compact" onPress={() => void handlePasteClipboard()} style={styles.flex} />
          <Button
            label="Clear"
            icon="x"
            variant="secondary"
            size="compact"
            disabled={phraseInput.length === 0}
            onPress={handleClear}
            style={styles.flex}
          />
        </View>
      </View>

      {errorStatus ? (
        <Notice kind="danger" icon="alert">
          {errorStatus}
        </Notice>
      ) : null}

      <Notice icon="shield">Pasting clears your clipboard right away, so other apps cannot read your words.</Notice>
    </Screen>
  );
}

const styles = StyleSheet.create({
  pinInput: {
    minHeight: 56,
    borderRadius: 16,
    borderWidth: 2,
    borderColor: colors.black,
    backgroundColor: colors.white,
    paddingHorizontal: 14,
    fontSize: 20,
    color: colors.black,
    fontFamily: 'Inter_600SemiBold',
  },
  passkeyCard: {
    gap: 12,
    padding: 18,
    borderRadius: 22,
    backgroundColor: colors.white,
    borderWidth: 2,
    borderColor: colors.black,
  },
  flex: { flex: 1 },
  footer: { paddingHorizontal: 20, paddingBottom: 16, paddingTop: 8 },
  row10: { flexDirection: 'row', gap: 10 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  card: {
    gap: 12,
    padding: 16,
    borderRadius: 22,
    backgroundColor: colors.white,
    borderWidth: 2,
    borderColor: colors.black,
  },
  countPill: { paddingVertical: 4, paddingHorizontal: 10, borderRadius: 999, backgroundColor: colors.milky },
  textInput: {
    minHeight: 140,
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: colors.border,
    backgroundColor: colors.milky,
    padding: 14,
    fontSize: 18,
    lineHeight: 26,
    color: colors.black,
    fontFamily: 'Inter_500Medium',
    textAlignVertical: 'top',
  },
});
