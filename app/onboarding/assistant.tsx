import React, { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { Screen, StepHeader, SText } from '../../src/components/sonora/Primitives';
import { Button } from '../../src/components/sonora/Button';
import { TTSService } from '../../src/services/speech/tts';
import { colors } from '../../src/theme/colors';

const EXAMPLES = ["What's my balance?", 'Send money to Daniel.', 'Who sent me money?'];
const BARS = [14, 26, 34, 22, 12];

/** 02 Meet your assistant */
export default function MeetAssistantScreen() {
  useEffect(() => {
    void TTSService.speak(
      `Meet your personal wallet assistant. Just speak, there are no menus to learn. Try saying: ${EXAMPLES.join(' ')} Interrupt me any time. Say repeat, go back, or help. I prepare payments, but only you approve them. Say continue, or double tap Continue.`
    ).catch(() => {});
  }, []);

  return (
    <Screen
      contentStyle={styles.content}
      footer={
        <View style={styles.footer}>
          <Button label="Continue" size="large" onPress={() => router.push('/onboarding/setup' as never)} />
        </View>
      }
    >
      <StepHeader step={1} total={4} />

      <View style={styles.titleRow}>
        <View style={styles.avatar} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          {BARS.map((h, i) => (
            <View key={i} style={[styles.avatarBar, { height: h }]} />
          ))}
        </View>
        <SText size={28} weight="800" lineHeight={32} style={styles.flex} accessibilityRole="header">
          Meet your personal wallet assistant.
        </SText>
      </View>
      <SText size={18} color={colors.textBody} lineHeight={27}>
        Just speak. No menus to learn. Try saying:
      </SText>

      <View accessibilityLabel="Example things you can say" style={styles.list}>
        {EXAMPLES.map((e, i) => (
          <View key={e} accessible={true} accessibilityLabel={`Example ${i + 1}: ${e}`} style={styles.example}>
            <View style={styles.num}>
              <SText size={13} weight="800">
                {i + 1}
              </SText>
            </View>
            <SText size={18} weight="600" style={styles.flex}>
              “{e}”
            </SText>
          </View>
        ))}
      </View>

      <View accessible={true} style={styles.darkCard}>
        <SText size={15} color={colors.white} lineHeight={22}>
          Interrupt me any time. Say <SText size={15} weight="700" color={colors.white}>“repeat”</SText>,{' '}
          <SText size={15} weight="700" color={colors.white}>“go back”</SText> or{' '}
          <SText size={15} weight="700" color={colors.white}>“help”</SText>.
        </SText>
        <SText size={15} weight="600" color={colors.yellow} lineHeight={22}>
          I prepare payments — only you approve them.
        </SText>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { paddingHorizontal: 24, gap: 24 },
  footer: { paddingHorizontal: 24, paddingBottom: 16, paddingTop: 8 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  avatar: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: colors.black,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  avatarBar: { width: 4, borderRadius: 2, backgroundColor: colors.yellow },
  list: { gap: 10 },
  example: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    minHeight: 64,
    paddingHorizontal: 18,
    borderRadius: 18,
    backgroundColor: colors.white,
    borderWidth: 1.5,
    borderColor: colors.border,
  },
  num: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: colors.yellow,
    borderWidth: 1.5,
    borderColor: colors.black,
    alignItems: 'center',
    justifyContent: 'center',
  },
  darkCard: { gap: 10, paddingVertical: 16, paddingHorizontal: 18, borderRadius: 18, backgroundColor: colors.black },
});
