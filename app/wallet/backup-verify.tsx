import React, { useState, useEffect, useRef } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { ScreenReaderAnnouncement } from '../../src/components/accessibility/ScreenReaderAnnouncement';
import { useWallet } from '../../src/hooks/useWallet';
import { WalletKeyStorage } from '../../src/services/security/walletKeyStorage';
import { DeviceAuthenticationService } from '../../src/services/security/deviceAuthenticationService';
import { MnemonicHandoff } from '../../src/services/security/mnemonicHandoff';
import { VoiceBackupService } from '../../src/services/wallet/voiceBackupService';
import { SonoraAIOrchestrator } from '../../src/services/ai/SonoraAIOrchestrator';
import { HapticsService } from '../../src/services/device/haptics';
import { TTSService } from '../../src/services/speech/tts';
import { BackupChallenge } from '../../src/types/wallet';
import { colors } from '../../src/theme/colors';

import { Screen, StepHeader, SText, SectionLabel, Notice, IconSquareButton } from '../../src/components/sonora/Primitives';
import { Button } from '../../src/components/sonora/Button';
import { Icon } from '../../src/components/sonora/Icon';
import { SonoraAlert } from '../../src/components/sonora/Dialog';

export default function BackupVerifyScreen() {
  const { createBackupChallenge, verifyBackup, isLoading } = useWallet();

  const [challenge, setChallenge] = useState<BackupChallenge | null>(null);
  const [selectedWords, setSelectedWords] = useState<Record<number, string>>({});
  const selectedWordsRef = useRef<Record<number, string>>({});
  const [announcement, setAnnouncement] = useState<string>('');
  const [errorStatus, setErrorStatus] = useState<string | null>(null);

  useEffect(() => {
    let isMounted = true;
    (async () => {
      // Prefer the one-time in-memory hand-off from the recovery phrase screen.
      // Otherwise reading the stored phrase requires biometrics or the device PIN.
      let activeMnemonic = MnemonicHandoff.consume() || '';
      if (!activeMnemonic && (await WalletKeyStorage.hasWallet())) {
        const auth = await DeviceAuthenticationService.authenticate(
          'Confirm it is you to verify your backup'
        );
        if (!auth.success) {
          const msg = auth.error || 'Authentication cancelled. Backup verification needs your fingerprint or PIN.';
          if (isMounted) {
            setErrorStatus(msg);
            setAnnouncement(msg);
          }
          await TTSService.speak(msg);
          return;
        }
        activeMnemonic = (await WalletKeyStorage.getMnemonic()) || '';
      }

      if (activeMnemonic) {
        try {
          const generatedChallenge = createBackupChallenge(activeMnemonic);
          if (!isMounted) return;
          setChallenge(generatedChallenge);
          selectedWordsRef.current = {};
          setAnnouncement(
            'Backup verification challenge. Please select the correct word for each of the three requested positions.'
          );

          VoiceBackupService.registerVerifySession({
            challenge: generatedChallenge,
            onSelectWord: (wordIndex, word) => {
              selectedWordsRef.current = {
                ...selectedWordsRef.current,
                [wordIndex]: word,
              };
              setSelectedWords({ ...selectedWordsRef.current });
              setErrorStatus(null);
            },
            onAutoVerify: async () => {
              const answers = Object.entries(selectedWordsRef.current).map(
                ([idxStr, word]) => ({
                  index: Number(idxStr),
                  selectedWord: word,
                })
              );
              const res = await verifyBackup(answers, generatedChallenge);
              if (res.success) {
                await HapticsService.notificationSuccess();
              } else {
                selectedWordsRef.current = {};
                setSelectedWords({});
                setErrorStatus(res.error || 'Verification failed. Please re-check your backup words.');
                await HapticsService.notificationError();
              }
              return res;
            },
          });

          const q1 = VoiceBackupService.formatVerifyQuestionSpeech(0);
          if (q1) {
            setTimeout(() => {
              if (isMounted) {
                void SonoraAIOrchestrator.getInstance().speakGuidance(
                  `Backup verification, step 2 of 2. ${q1}`
                );
              }
            }, 500);
          }
        } catch {
          SonoraAlert.alert('Error', 'Could not initialize backup challenge.');
        }
      } else {
        SonoraAlert.alert('No Wallet Found', 'No wallet found to verify.', [
          { text: 'Go Back', onPress: () => router.back() },
        ]);
      }
    })();

    return () => {
      isMounted = false;
      VoiceBackupService.clearVerifySession();
    };
  }, [createBackupChallenge, verifyBackup]);

  const handleSelectWord = async (index: number, word: string) => {
    await HapticsService.selection();
    selectedWordsRef.current = { ...selectedWordsRef.current, [index]: word };
    setSelectedWords(selectedWordsRef.current);
    setErrorStatus(null);
  };

  const handleVerify = async () => {
    if (!challenge) return;

    const answers = Object.entries(selectedWords).map(([idxStr, word]) => ({
      index: Number(idxStr),
      selectedWord: word,
    }));

    if (answers.length < challenge.challengeItems.length) {
      const msg = `Please answer all ${challenge.challengeItems.length} questions before confirming.`;
      setErrorStatus(msg);
      await TTSService.speak(msg);
      await HapticsService.notificationWarning();
      return;
    }

    const result = await verifyBackup(answers, challenge);
    if (result.success) {
      await HapticsService.notificationSuccess();
      await TTSService.speak('Backup verified. Your wallet is secured. Opening your wallet.');
      router.replace('/wallet');
    } else {
      await HapticsService.notificationError();
      setErrorStatus(result.error || 'Verification failed. Please re-check your backup words.');
      await TTSService.speak('Verification failed. One or more words did not match.');
    }
  };

  const answered = challenge ? challenge.challengeItems.filter((it) => selectedWords[it.index]).length : 0;
  const total = challenge?.challengeItems.length ?? 3;

  return (
    <Screen
      footer={
        <View style={styles.footer}>
          <Button
            label={isLoading ? 'Checking…' : answered < total ? `Answer all ${total} questions` : 'Confirm backup'}
            size="large"
            disabled={isLoading || answered < total}
            accessibilityHint="Checks your answers and finishes the backup"
            onPress={() => void handleVerify()}
          />
        </View>
      }
    >
      <ScreenReaderAnnouncement message={announcement} />
      <StepHeader step={4} total={4} />
      <View style={styles.titleCol}>
        <SText size={28} weight="800" lineHeight={32} accessibilityRole="header">
          Check your backup.
        </SText>
        <SText size={16} color={colors.textBody} lineHeight={24}>
          Pick the word for each position from your written phrase. Say &quot;option 2&quot;, say the word, or tap it.
        </SText>
      </View>

      {challenge?.challengeItems.map((item, qi) => (
        <View key={item.index} accessibilityLabel={`Question ${qi + 1} of ${total}`} style={styles.question}>
          <View style={styles.qTop}>
            <View style={styles.flex}>
              <SectionLabel>{`QUESTION ${qi + 1} OF ${total}`}</SectionLabel>
              <SText size={22} weight="800">
                What is word #{item.index}?
              </SText>
            </View>
            <IconSquareButton
              icon="volume"
              label={`Speak options for word ${item.index}`}
              strong
              onPress={() =>
                void TTSService.speak(
                  `What is word number ${item.index}? ${item.options.map((o, i) => `Option ${i + 1}: ${o}`).join('. ')}.`
                )
              }
            />
          </View>
          <View accessibilityRole="radiogroup" accessibilityLabel={`Options for word ${item.index}`} style={styles.options}>
            {item.options.map((opt, i) => {
              const selected = selectedWords[item.index] === opt;
              return (
                <Pressable
                  key={opt}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: selected }}
                  accessibilityLabel={`Option ${i + 1}: ${opt}`}
                  onPress={() => void handleSelectWord(item.index, opt)}
                  style={({ pressed }) => [styles.option, selected ? styles.optionOn : null, pressed ? styles.pressed : null]}
                >
                  <View style={[styles.optNum, selected ? styles.optNumOn : null]}>
                    <SText size={15} weight="800" color={selected ? colors.black : colors.yellow}>
                      {i + 1}
                    </SText>
                  </View>
                  <SText size={20} weight="700" style={styles.flex}>
                    {opt}
                  </SText>
                  {selected ? <Icon name="check" size={22} strokeWidth={3} /> : null}
                </Pressable>
              );
            })}
          </View>
        </View>
      ))}

      {errorStatus ? (
        <Notice kind="danger" icon="alert">
          {errorStatus}
        </Notice>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  pressed: { opacity: 0.75 },
  footer: { paddingHorizontal: 20, paddingBottom: 16, paddingTop: 8 },
  titleCol: { gap: 8 },
  question: {
    gap: 12,
    padding: 16,
    borderRadius: 22,
    backgroundColor: colors.white,
    borderWidth: 1.5,
    borderColor: colors.border,
  },
  qTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  options: { gap: 8 },
  option: {
    minHeight: 64,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingHorizontal: 16,
    borderRadius: 18,
    borderWidth: 2,
    borderColor: colors.black,
    backgroundColor: colors.white,
  },
  optionOn: { backgroundColor: colors.yellow },
  optNum: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: colors.black,
    alignItems: 'center',
    justifyContent: 'center',
  },
  optNumOn: { backgroundColor: colors.white, borderWidth: 2, borderColor: colors.black },
});
