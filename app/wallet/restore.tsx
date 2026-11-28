import React, { useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import { ScreenReaderAnnouncement } from '../../src/components/accessibility/ScreenReaderAnnouncement';
import { useWallet } from '../../src/hooks/useWallet';
import { MnemonicService } from '../../src/services/wallet/mnemonicService';
import { WalletExistsError } from '../../src/services/wallet/walletCreationService';
import { DeviceAuthenticationService } from '../../src/services/security/deviceAuthenticationService';
import { ClipboardService } from '../../src/services/device/clipboard';
import { HapticsService } from '../../src/services/device/haptics';
import { TTSService } from '../../src/services/speech/tts';
import { colors } from '../../src/theme/colors';

import { Screen, ScreenHeader, SText, SectionLabel, Notice } from '../../src/components/sonora/Primitives';
import { Button } from '../../src/components/sonora/Button';
import { SonoraAlert } from '../../src/components/sonora/Dialog';

export default function RestoreWalletScreen() {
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
