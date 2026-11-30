import React, { useEffect } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { Screen, SText } from '../../src/components/sonora/Primitives';
import { Button } from '../../src/components/sonora/Button';
import { Icon } from '../../src/components/sonora/Icon';
import { SonoraLogo } from '../../src/components/sonora/Logo';
import { TTSService } from '../../src/services/speech/tts';
import { VoiceLoop } from '../../src/services/speech/voiceLoop';
import { ScreenReaderService } from '../../src/services/accessibility/screenReader';
import { colors } from '../../src/theme/colors';

const INTRO =
  'Welcome to SONORA. Your voice. Your money. Your control. Manage your digital money through simple conversations. Say create a wallet to begin, or double tap Get started for a short tour. If you already have a wallet, say restore my wallet.';

const BARS = [30, 62, 96, 70, 104, 54, 26];

/** 01 Welcome */
export default function WelcomeScreen() {
  useEffect(() => {
    let mounted = true;
    void (async () => {
      await TTSService.speak(INTRO).catch(() => {});
      if (mounted && !ScreenReaderService.isEnabled()) void VoiceLoop.start();
    })();
    return () => {
      mounted = false;
    };
  }, []);

  return (
    <Screen scroll={false} contentStyle={styles.content}>
      <View style={styles.top}>
        <SonoraLogo size={30} accessibilityLabel="Welcome to SONORA" accessibilityRole="header" />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Hear this screen read aloud"
          onPress={() => void TTSService.speak(INTRO)}
          style={({ pressed }) => [styles.listen, pressed ? styles.pressed : null]}
        >
          <Icon name="volume" size={18} />
          <SText size={14} weight="600">
            Listen
          </SText>
        </Pressable>
      </View>

      <View style={styles.hero} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <View style={styles.heroRing} />
        <View style={styles.heroOrb}>
          {BARS.map((h, i) => (
            <View key={i} style={[styles.heroBar, { height: h }]} />
          ))}
        </View>
      </View>

      <View style={styles.copy}>
        <SText size={36} weight="800" lineHeight={40} tracking={-0.7}>
          {'Your voice.\nYour money.\nYour control.'}
        </SText>
        <SText size={18} color={colors.textBody} lineHeight={27}>
          Manage your digital money through simple conversations — check, send and receive using your voice.
        </SText>
      </View>

      <View style={styles.actions}>
        <Button label="Get started" size="large" onPress={() => router.push('/onboarding/assistant' as never)} />
        <Button
          label="Restore existing wallet"
          variant="secondary"
          size="large"
          onPress={() => router.push('/onboarding/setup' as never)}
        />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: 24, paddingTop: 16, paddingBottom: 24 },
  pressed: { opacity: 0.75 },
  top: { minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  listen: {
    minHeight: 48,
    paddingHorizontal: 16,
    borderRadius: 999,
    borderWidth: 1.5,
    borderColor: colors.black,
    backgroundColor: colors.white,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  hero: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  heroRing: {
    position: 'absolute',
    width: 264,
    height: 264,
    borderRadius: 132,
    borderWidth: 1.5,
    borderColor: colors.border,
  },
  heroOrb: {
    width: 220,
    height: 220,
    borderRadius: 110,
    backgroundColor: colors.yellow,
    borderWidth: 3,
    borderColor: colors.black,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  heroBar: { width: 8, borderRadius: 4, backgroundColor: colors.black },
  copy: { gap: 14, marginBottom: 32 },
  actions: { gap: 12 },
});
