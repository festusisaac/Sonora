import React, { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Screen, StepHeader, SText, Notice, StatusPill } from '../../src/components/sonora/Primitives';
import { Button } from '../../src/components/sonora/Button';
import { Icon } from '../../src/components/sonora/Icon';
import { TTSService } from '../../src/services/speech/tts';
import { colors } from '../../src/theme/colors';

/** 03 Wallet ready — protected by a passkey, nothing to write down */
export default function WalletReadyScreen() {
  const { funded, method } = useLocalSearchParams<{ funded?: string; method?: string }>();
  const wasFunded = funded === '1';
  const byPin = method === 'pin';

  useEffect(() => {
    void TTSService.speak(
      byPin
        ? 'Your wallet is ready. It is protected by your recovery PIN. If you lose this phone, install SONORA, choose Restore, and enter your phone number and PIN. Say check my balance, or double tap Start using SONORA.'
        : `Your wallet is ready${wasFunded ? ', with 10,000 test XLM' : ''}. It is protected by a passkey saved in your Google account. If you lose this phone, install SONORA on your new phone, sign in to the same Google account, and use your fingerprint. There are no words to remember. Say check my balance, or double tap Start using SONORA.`
    ).catch(() => {});
  }, [wasFunded, byPin]);

  return (
    <Screen
      contentStyle={styles.content}
      footer={
        <View style={styles.footer}>
          <Button label="Start using SONORA" size="large" onPress={() => router.dismissTo('/')} />
          {!byPin ? (
            <Button
              label="Add a recovery PIN too (optional)"
              variant="secondary"
              accessibilityHint="A second way back if you ever lose access to your Google account"
              onPress={() => router.push('/wallet/pin-backup' as never)}
            />
          ) : null}
          <Button
            label="Also save 24 words (optional)"
            variant="secondary"
            accessibilityHint="For people who can braille or have help. Not required — your passkey is already your backup."
            onPress={() => router.push('/wallet/create')}
          />
        </View>
      }
    >
      <StepHeader step={3} total={3} onBack={() => router.dismissTo('/')} />

      <View style={styles.center}>
        <View style={styles.halo}>
          <View style={styles.orb}>
            <Icon name="fingerprint" size={64} strokeWidth={1.8} />
          </View>
        </View>
        <StatusPill
          kind="verified"
          label={byPin ? 'Protected by recovery PIN' : 'Protected by passkey'}
          style={styles.selfCenter}
        />
        <SText size={30} weight="800" center accessibilityRole="header">
          Your wallet is ready.
        </SText>
        <SText size={18} color={colors.textBody} center lineHeight={27}>
          {wasFunded ? '10,000 test XLM is on its way. ' : ''}
          {byPin
            ? 'No words to remember — your phone number and recovery PIN are the backup.'
            : 'No words to remember — your fingerprint and your Google account are the backup.'}
        </SText>
      </View>

      <View accessibilityLabel="If you lose this phone" style={styles.card}>
        <SText size={14} weight="700" tracking={1.2} color={colors.secondary}>
          IF YOU LOSE THIS PHONE
        </SText>
        {(byPin
          ? [
              'Install SONORA on the new phone.',
              'Choose Restore, then Restore with recovery PIN.',
              'Enter your phone number and your PIN.',
            ]
          : [
              'Install SONORA on the new phone.',
              'Sign in to the same Google account.',
              'Choose Restore, then touch the fingerprint sensor.',
            ]
        ).map((line, i) => (
          <View key={line} accessible={true} accessibilityLabel={`Step ${i + 1}: ${line}`} style={styles.step}>
            <View style={styles.num}>
              <SText size={13} weight="800">
                {i + 1}
              </SText>
            </View>
            <SText size={17} style={styles.flex} lineHeight={24}>
              {line}
            </SText>
          </View>
        ))}
      </View>

      <Notice icon="alert">
        {byPin
          ? 'Remember your PIN. If you forget it, the backup cannot be used. You can change it any time in Settings.'
          : 'Keep your Google account safe: it now holds your wallet’s passkey. Use a strong password and two-step verification.'}
      </Notice>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { paddingHorizontal: 24, gap: 18 },
  footer: { paddingHorizontal: 24, paddingBottom: 16, paddingTop: 8, gap: 10 },
  center: { alignItems: 'center', gap: 12 },
  selfCenter: { alignSelf: 'center' },
  halo: { padding: 12, borderRadius: 999, backgroundColor: colors.white, borderWidth: 1.5, borderColor: colors.border },
  orb: {
    width: 128,
    height: 128,
    borderRadius: 64,
    backgroundColor: colors.yellow,
    borderWidth: 3,
    borderColor: colors.black,
    alignItems: 'center',
    justifyContent: 'center',
  },
  card: { gap: 12, padding: 18, borderRadius: 22, backgroundColor: colors.white, borderWidth: 1.5, borderColor: colors.border },
  step: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  num: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: colors.yellow,
    borderWidth: 1.5,
    borderColor: colors.black,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
