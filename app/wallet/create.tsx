import React, { useState, useEffect, useCallback } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { Screen, StepHeader, SText, Notice } from '../../src/components/sonora/Primitives';
import { Button } from '../../src/components/sonora/Button';
import { Icon } from '../../src/components/sonora/Icon';
import { ScreenReaderAnnouncement } from '../../src/components/accessibility/ScreenReaderAnnouncement';
import { useWallet } from '../../src/hooks/useWallet';
import { WalletKeyStorage } from '../../src/services/security/walletKeyStorage';
import { DeviceAuthenticationService } from '../../src/services/security/deviceAuthenticationService';
import { MnemonicHandoff } from '../../src/services/security/mnemonicHandoff';
import { ClipboardService } from '../../src/services/device/clipboard';
import { VoiceBackupService } from '../../src/services/wallet/voiceBackupService';
import { SonoraAIOrchestrator } from '../../src/services/ai/SonoraAIOrchestrator';
import { HapticsService } from '../../src/services/device/haptics';
import { TTSService } from '../../src/services/speech/tts';
import { colors } from '../../src/theme/colors';

/** 04 Recovery phrase — private audio */
import { SonoraAlert } from '../../src/components/sonora/Dialog';

export default function CreateWalletScreen() {
  const { createWallet, isLoading } = useWallet();
  const [mnemonic, setMnemonic] = useState<string>('');
  const [words, setWords] = useState<string[]>([]);
  const [announcement, setAnnouncement] = useState<string>('');
  const [hasCopied, setHasCopied] = useState<boolean>(false);
  const [isLocked, setIsLocked] = useState<boolean>(false);
  const [isUnlocking, setIsUnlocking] = useState<boolean>(false);

  const showPhrase = useCallback((phrase: string, message: string) => {
    const clean = phrase.trim();
    setMnemonic(clean);
    setWords(clean.split(/\s+/));
    setIsLocked(false);
    setAnnouncement(message);
  }, []);

  /**
   * Viewing an EXISTING recovery phrase always requires biometrics or the device PIN.
   */
  const unlockStoredPhrase = useCallback(async () => {
    setIsUnlocking(true);
    try {
      const auth = await DeviceAuthenticationService.authenticate(
        'Unlock your recovery phrase'
      );
      if (!auth.success) {
        const msg = auth.error || 'Authentication cancelled. Your recovery phrase stays hidden.';
        setAnnouncement(msg);
        await TTSService.speak(msg);
        return;
      }
      const stored = await WalletKeyStorage.getMnemonic();
      if (!stored || stored.trim().split(/\s+/).length !== 24) {
        const msg = 'No 24-word recovery phrase is stored on this device.';
        setAnnouncement(msg);
        await TTSService.speak(msg);
        return;
      }
      VoiceBackupService.markAuthenticated();
      showPhrase(
        stored,
        'Recovery phrase unlocked and shown on screen. Say read my phrase to hear it privately with headphones.'
      );
    } finally {
      setIsUnlocking(false);
    }
  }, [showPhrase]);

  useEffect(() => {
    let isMounted = true;
    (async () => {
      try {
        // 1. Freshly created wallet: one-time in-memory hand-off (never via route params)
        const handedOff = MnemonicHandoff.consume();
        if (handedOff && handedOff.trim().split(/\s+/).length === 24) {
          if (isMounted) {
            showPhrase(
              handedOff,
              'Your new 24-word recovery phrase is on screen. Say read my phrase to hear it privately, four words at a time, with headphones. Write the words down in order and keep them safe.'
            );
          }
          return;
        }

        // 2. Existing wallet: phrase stays hidden until the user authenticates
        if (await WalletKeyStorage.hasWallet()) {
          if (isMounted) {
            setIsLocked(true);
            setAnnouncement(
              'Your recovery phrase is protected. Confirm with your fingerprint or device PIN to show it.'
            );
            void unlockStoredPhrase();
          }
          return;
        }

        // 3. No wallet yet: create one now
        const result = await createWallet();
        if (isMounted) {
          showPhrase(
            result.mnemonic,
            'New 24-word recovery phrase generated. Say read my phrase to hear it privately with headphones, then write the words down in order.'
          );
        }
      } catch {
        if (isMounted) {
          const msg = 'Could not load your recovery phrase securely. Please go back and try again.';
          setAnnouncement(msg);
          SonoraAlert.alert('Recovery Phrase Error', msg);
        }
      }
    })();

    return () => {
      isMounted = false;
      VoiceBackupService.clearPhraseSession();
    };
    // Run once on mount only
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (words.length === 24) {
      VoiceBackupService.setPhraseWords(words);
    }
  }, [words]);

  const handleCopyPhrase = async () => {
    if (!mnemonic) return;
    await ClipboardService.copySensitive(mnemonic);
    setHasCopied(true);
    await HapticsService.notificationSuccess();
    const msg =
      'Recovery phrase copied. For your safety the clipboard will be cleared automatically in 60 seconds. Paste it somewhere private now.';
    setAnnouncement(msg);
    await TTSService.speak(msg);
  };

  const handleProceedToVerification = async () => {
    if (!mnemonic) return;
    await HapticsService.selection();
    // Hand the phrase to the verification screen in memory only (never via route params)
    MnemonicHandoff.set(mnemonic);
    router.push('/wallet/backup-verify');
  };

  const [group, setGroup] = useState(0);
  const [unlocked, setUnlocked] = useState(false);
  const [heardMax, setHeardMax] = useState(-1);
  const [showWords, setShowWords] = useState(false);

  // Voice commands ("next", "repeat") move the readout too: mirror its position
  useEffect(() => {
    const id = setInterval(() => {
      const g = VoiceBackupService.getGroupIndex();
      const u = VoiceBackupService.isReadoutUnlocked();
      setGroup(g);
      setUnlocked(u);
      if (u) setHeardMax((m) => Math.max(m, g));
    }, 400);
    return () => clearInterval(id);
  }, []);

  const speakPrivately = async (text: string) => {
    await SonoraAIOrchestrator.getInstance().speakGuidance(text, { redactFromAIHistory: true });
  };

  const startReadout = () => {
    if (words.length !== 24) return;
    SonoraAlert.alert(
      'Private audio readout',
      'Your 24 words will be spoken 4 at a time. Only continue if you are alone or wearing headphones.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Headphones on — start',
          onPress: async () => {
            const speech = await VoiceBackupService.unlockAndReadFirstGroup();
            await speakPrivately(speech);
          },
        },
      ]
    );
  };

  const step = async (command: 'next' | 'repeat' | 'previous') => {
    if (!unlocked) {
      startReadout();
      return;
    }
    await HapticsService.selection();
    const res = await VoiceBackupService.handlePhraseVoiceCommand(command);
    if (res.navigateTo) {
      if (res.speech) await speakPrivately(res.speech);
      await handleProceedToVerification();
      return;
    }
    if (res.speech) await speakPrivately(res.speech);
  };

  const canVerify = Boolean(mnemonic) && (heardMax >= 5 || showWords);
  const first = group * 4 + 1;

  return (
    <Screen
      contentStyle={styles.content}
      footer={
        <View style={styles.footer}>
          <Button
            label={canVerify ? 'Verify recovery phrase' : 'Hear all 6 groups to verify'}
            size="large"
            disabled={!canVerify || isLoading}
            accessibilityHint="Optional: a short 3-question check that you saved your words"
            onPress={() => void handleProceedToVerification()}
          />
          <Button
            label="Done for now"
            variant="secondary"
            accessibilityHint="Leaves without the word check. You can come back any time from Settings."
            onPress={() => router.dismissTo('/')}
          />
        </View>
      }
    >
      <ScreenReaderAnnouncement message={announcement} />
      <StepHeader step={3} total={4} />

      <View style={styles.titleCol}>
        <SText size={28} weight="800" lineHeight={32} accessibilityRole="header">
          Your recovery phrase.
        </SText>
        <SText size={16} color={colors.textBody} lineHeight={24}>
          24 words are the only way to recover this wallet. Anyone who hears them can take your funds.
        </SText>
      </View>

      {isLocked && !mnemonic ? (
        <View style={styles.lockedCard}>
          <Notice kind="warning" icon="lock" title="Recovery phrase locked.">
            Confirm it is you with your fingerprint or device PIN to continue.
          </Notice>
          <Button
            label="Unlock recovery phrase"
            icon="fingerprint"
            loading={isUnlocking}
            accessibilityHint="Asks for your fingerprint or device PIN"
            onPress={() => void unlockStoredPhrase()}
          />
        </View>
      ) : (
        <View accessibilityLabel="Private audio player" style={styles.player}>
          <View style={styles.playerTop}>
            <View style={styles.privatePill}>
              <Icon name="headphones" size={15} strokeWidth={2.4} />
              <SText size={13} weight="700">
                Private · headphones on
              </SText>
            </View>
            <SText size={13} color={colors.textOnDarkMuted}>
              Not shared with AI
            </SText>
          </View>

          <View accessible={true} accessibilityLabel={`Group ${group + 1} of 6, words ${first} to ${first + 3}`}>
            <SText size={14} weight="700" tracking={1.4} color={colors.yellow}>
              GROUP {group + 1} OF 6
            </SText>
            <SText size={30} weight="800" color={colors.white}>
              Words {first} – {first + 3}
            </SText>
          </View>

          <View accessible={true} accessibilityLabel="Words hidden on screen" style={styles.hiddenGrid}>
            {[0, 1, 2, 3].map((i) => (
              <View key={i} style={styles.hiddenTile}>
                <SText size={14} weight="700" color={colors.yellow}>
                  {first + i}
                </SText>
                <SText size={16} color="#8A867D" tracking={4}>
                  •••••
                </SText>
              </View>
            ))}
          </View>

          <View style={styles.segments} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <View
                key={i}
                style={[
                  styles.segment,
                  { backgroundColor: i === group && unlocked ? colors.yellow : i <= heardMax ? colors.white : colors.darkTrack },
                ]}
              />
            ))}
          </View>

          <View style={styles.playerControls}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Previous group"
              onPress={() => void step('previous')}
              style={({ pressed }) => [styles.sideBtn, pressed ? styles.pressed : null]}
            >
              <Icon name="chevronLeft" size={28} color={colors.white} strokeWidth={2.4} />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={unlocked ? `Repeat words ${first} to ${first + 3}` : 'Start private readout'}
              accessibilityHint={unlocked ? undefined : 'Asks for your fingerprint or PIN, then reads 4 words at a time'}
              onPress={() => void step('repeat')}
              style={({ pressed }) => [styles.playBtn, pressed ? styles.pressed : null]}
            >
              <Icon name={unlocked ? 'repeat' : 'headphones'} size={28} strokeWidth={2.4} />
              <SText size={13} weight="700">
                {unlocked ? 'Repeat' : 'Play'}
              </SText>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Next group"
              onPress={() => void step('next')}
              style={({ pressed }) => [styles.sideBtn, pressed ? styles.pressed : null]}
            >
              <Icon name="chevronRight" size={28} color={colors.white} strokeWidth={2.4} />
            </Pressable>
          </View>
          <SText size={14} color={colors.textOnDarkMuted} center>
            Or say &quot;next&quot;, &quot;repeat&quot; or &quot;previous&quot;.
          </SText>
        </View>
      )}

      {mnemonic ? (
        <Button
          label={showWords ? 'Hide words' : 'Show words on screen'}
          variant="secondary"
          accessibilityHint="Shows all 24 words on screen. Make sure nobody can see your phone."
          onPress={() => setShowWords((v) => !v)}
        />
      ) : null}

      {showWords && words.length === 24 ? (
        <View style={styles.wordsCard}>
          <View style={styles.wordsGrid} accessibilityLabel="Recovery words">
            {words.map((word, index) => (
              <View
                key={index}
                accessible={true}
                accessibilityLabel={`Word ${index + 1}: ${word}`}
                style={styles.wordTile}
              >
                <SText size={13} weight="700" color={colors.secondary}>
                  {index + 1}
                </SText>
                <SText size={18} weight="700">
                  {word}
                </SText>
              </View>
            ))}
          </View>
          <Button
            label={hasCopied ? 'Copied — clears in 60 seconds' : 'Copy phrase'}
            variant="secondary"
            icon="copy"
            accessibilityHint="Copies the words. The clipboard is cleared after 60 seconds."
            onPress={() => void handleCopyPhrase()}
          />
        </View>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { gap: 18 },
  footer: { paddingHorizontal: 20, paddingBottom: 16, paddingTop: 8, gap: 10 },
  pressed: { opacity: 0.75 },
  titleCol: { gap: 8 },
  lockedCard: { gap: 12 },
  player: { backgroundColor: colors.black, borderRadius: 28, padding: 20, gap: 18 },
  playerTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  privatePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 30,
    paddingHorizontal: 12,
    borderRadius: 999,
    backgroundColor: colors.yellow,
  },
  hiddenGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  hiddenTile: {
    flexBasis: '47%',
    flexGrow: 1,
    height: 44,
    borderRadius: 12,
    backgroundColor: colors.darkRaised,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
  },
  segments: { flexDirection: 'row', gap: 6 },
  segment: { flex: 1, height: 6, borderRadius: 3 },
  playerControls: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  sideBtn: {
    width: 72,
    height: 72,
    borderRadius: 36,
    borderWidth: 2,
    borderColor: colors.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  playBtn: {
    width: 96,
    height: 96,
    borderRadius: 48,
    backgroundColor: colors.yellow,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  wordsCard: {
    gap: 12,
    padding: 16,
    borderRadius: 20,
    backgroundColor: colors.white,
    borderWidth: 1.5,
    borderColor: colors.border,
  },
  wordsGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  wordTile: {
    flexBasis: '47%',
    flexGrow: 1,
    minHeight: 48,
    borderRadius: 12,
    backgroundColor: colors.milky,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
  },
});
