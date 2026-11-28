import React, { useEffect } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { Screen, StepHeader, SText, Notice } from '../../src/components/sonora/Primitives';
import { Icon, IconName } from '../../src/components/sonora/Icon';
import { TTSService } from '../../src/services/speech/tts';
import { HapticsService } from '../../src/services/device/haptics';
import { colors } from '../../src/theme/colors';

const ChoiceCard: React.FC<{
  icon: IconName;
  title: string;
  body: string;
  strong?: boolean;
  onPress: () => void;
}> = ({ icon, title, body, strong, onPress }) => (
  <Pressable
    accessibilityRole="button"
    accessibilityLabel={title}
    accessibilityHint={body}
    onPress={() => {
      void HapticsService.impactMedium();
      onPress();
    }}
    style={({ pressed }) => [styles.choice, strong ? styles.choiceStrong : null, pressed ? styles.pressed : null]}
  >
    <View style={styles.choiceTop}>
      <View style={[styles.choiceIcon, strong ? styles.choiceIconStrong : null]}>
        <Icon name={icon} size={26} strokeWidth={2.2} />
      </View>
      <Icon name="chevronRight" size={24} strokeWidth={2.2} />
    </View>
    <View style={styles.choiceText}>
      <SText size={22} weight="700">
        {title}
      </SText>
      <SText size={16} color={colors.secondary} lineHeight={23}>
        {body}
      </SText>
    </View>
  </Pressable>
);

/** 03 Wallet setup */
export default function SetupChoiceScreen() {
  useEffect(() => {
    void TTSService.speak(
      "Let's set up your wallet. No email, username or password. Your keys are created and stored on this phone. Say create a wallet, or restore my wallet."
    ).catch(() => {});
  }, []);

  return (
    <Screen contentStyle={styles.content}>
      <StepHeader step={2} total={4} />
      <View style={styles.titleCol}>
        <SText size={30} weight="800" lineHeight={34} accessibilityRole="header">
          Let&apos;s set up your wallet.
        </SText>
        <SText size={18} color={colors.textBody} lineHeight={27}>
          No email, username or password. Your keys are created and stored on this phone.
        </SText>
      </View>

      <ChoiceCard
        icon="plus"
        title="Create new wallet"
        body="Create a new secure Stellar wallet. Takes about 3 minutes."
        strong
        onPress={() => router.push('/wallet/create')}
      />
      <ChoiceCard
        icon="restore"
        title="Restore existing wallet"
        body="Use your 12- or 24-word recovery phrase. Type or paste it — it never leaves this phone."
        onPress={() => router.push('/wallet/restore')}
      />

      <Notice icon="shield">Stellar Testnet — test tokens with no real money value.</Notice>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: 24, gap: 20 },
  pressed: { opacity: 0.8 },
  titleCol: { gap: 10 },
  choice: {
    gap: 14,
    padding: 22,
    borderRadius: 24,
    backgroundColor: colors.white,
    borderWidth: 1.5,
    borderColor: colors.border,
  },
  choiceStrong: { borderWidth: 2, borderColor: colors.black },
  choiceTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  choiceIcon: {
    width: 56,
    height: 56,
    borderRadius: 18,
    backgroundColor: colors.milky,
    alignItems: 'center',
    justifyContent: 'center',
  },
  choiceIconStrong: { backgroundColor: colors.yellow, borderWidth: 2, borderColor: colors.black },
  choiceText: { gap: 4 },
});
