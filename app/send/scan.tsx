import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Linking, StyleSheet, View } from 'react-native';
import { Screen, ScreenHeader, SText, Notice } from '../../src/components/sonora/Primitives';
import { Button } from '../../src/components/sonora/Button';
import { Icon } from '../../src/components/sonora/Icon';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import { ScreenReaderAnnouncement } from '../../src/components/accessibility/ScreenReaderAnnouncement';
import { parsePaymentQr } from '../../src/services/stellar/sep7';
import { ProactiveGuidance } from '../../src/services/ai/proactiveGuidance';
import { HapticsService } from '../../src/services/device/haptics';
import { TTSService } from '../../src/services/speech/tts';
import { VoiceLoop } from '../../src/services/speech/voiceLoop';
import { ScreenCommands } from '../../src/services/ai/screenCommands';
import { SonoraAIOrchestrator } from '../../src/services/ai/SonoraAIOrchestrator';
import { colors } from '../../src/theme/colors';

const SEARCH_TICK_MS = 2500;
const SPOKEN_HINT_EVERY_TICKS = 4; // ~10 seconds

/**
 * Audio-guided QR scanner for blind and low-vision users.
 *
 * - Spoken instructions on open.
 * - A soft haptic "tick" every 2.5 s while searching, so the user knows it is working.
 * - A spoken coaching hint every ~10 s.
 * - Strong haptic + spoken summary the moment a code is read.
 */
export default function ScanScreen() {
  const { purpose } = useLocalSearchParams<{ purpose?: string }>();
  const forContact = purpose === 'contact';
  const [permission, requestPermission, getPermission] = useCameraPermissions();
  const [torchOn, setTorchOn] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const lockedRef = useRef(false);
  const ticksRef = useRef(0);
  // Voice navigation pushes the next screen on top, so this screen can stay mounted
  // underneath. Ticks, hints and the camera only run while it is the visible screen.
  const [focused, setFocused] = useState(true);
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, [])
  );

  const granted = Boolean(permission?.granted);
  const active = granted && focused;
  /** Android stops showing the camera question after the user refused it. */
  const blocked = Boolean(permission && !permission.granted && !permission.canAskAgain);

  const askForCamera = useCallback(async () => {
    if (blocked) {
      await TTSService.speak(
        'I am opening SONORA settings. Choose Permissions, then Camera, then Allow only while using the app. Then come back to SONORA.'
      );
      await Linking.openSettings().catch(() => {});
      return;
    }
    await TTSService.speak(
      'Your phone will now ask about the camera. Choose While using the app. It is the first button.'
    );
    // Keep the microphone off while the system question is open
    const res = await VoiceLoop.whileSystemPrompt(() => requestPermission());
    if (!res.granted) {
      const msg = res.canAskAgain
        ? 'Camera access was not allowed. Say allow camera to try again, or type the address on the send screen instead.'
        : 'Camera access is turned off for SONORA. Say open settings to turn it on, or type the address on the send screen instead.';
      setAnnouncement(msg);
      await TTSService.speak(msg);
    }
  }, [blocked, requestPermission]);

  // Without camera access: explain, and let the user answer by voice
  const spokenIntroRef = useRef('');
  useEffect(() => {
    if (!permission || granted || !focused) return;
    const intro = blocked
      ? 'To scan QR codes, SONORA needs the camera, but camera access is turned off. Say open settings, or double tap Open settings at the bottom of the screen.'
      : 'To scan QR codes, SONORA needs your camera. It only reads the code; nothing is recorded. Say allow camera, or double tap Allow camera at the bottom of the screen.';
    // Speak each explanation once (not again after the user answers the phone's question)
    if (spokenIntroRef.current !== intro) {
      spokenIntroRef.current = intro;
      void TTSService.speak(intro);
    }
    return ScreenCommands.register(
      'scan-camera-permission',
      /^(yes|ok|okay|sure|go ahead|allow|allow it|open settings|go to settings)$|\b(allow|enable|grant|turn on|give)\b.*\b(camera|access|permission|it)\b/,
      () => askForCamera()
    );
  }, [permission, granted, focused, blocked, askForCamera]);

  // Coming back from phone settings: check the camera permission again
  useEffect(() => {
    if (granted) return;
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void getPermission();
    });
    return () => sub.remove();
  }, [granted, getPermission]);

  // Opening instructions
  const spokenReadyRef = useRef(false);
  useEffect(() => {
    if (!active || spokenReadyRef.current) return;
    spokenReadyRef.current = true;
    const intro =
      `QR scanner ready${forContact ? ' to save a contact' : ''}. Hold your phone upright, about 20 centimeters from the code, and move it slowly. You will feel a light tap every few seconds while I search, and a strong vibration when I find it.`;
    // TTSService routes this through TalkBack automatically when a screen reader is on
    void TTSService.speak(intro);
  }, [active, forContact]);

  // Searching feedback
  useEffect(() => {
    if (!active) return;
    const interval = setInterval(() => {
      if (lockedRef.current) return;
      ticksRef.current += 1;
      void HapticsService.selection();
      if (ticksRef.current % SPOKEN_HINT_EVERY_TICKS === 0 && !TTSService.isActive()) {
        const hints = [
          'Still looking. Try moving the phone slowly closer or farther away.',
          'Still looking. Make sure the back camera faces the code.',
          'Still looking. If it is dark, double tap the light button at the bottom of the screen.',
        ];
        void TTSService.speak(hints[(ticksRef.current / SPOKEN_HINT_EVERY_TICKS) % hints.length]);
      }
    }, SEARCH_TICK_MS);
    return () => clearInterval(interval);
  }, [active]);

  const handleScanned = useCallback(async (result: BarcodeScanningResult) => {
    if (lockedRef.current) return;
    lockedRef.current = true;

    try {
      const request = parsePaymentQr(result.data);
      await HapticsService.notificationSuccess();

      if (forContact) {
        // Back to the Contacts form (the one that opened the scanner, if any); the
        // assistant then asks for the name, or reads the address back to confirm.
        router.dismissTo('/contacts' as never);
        void SonoraAIOrchestrator.getInstance().contactAddressFound(request.destination);
        return;
      }

      const who = request.isFederation
        ? request.destination
        : `an address ending in ${ProactiveGuidance.formatAddressChecksumForSpeech(request.destination)}`;
      const amountText = request.amount
        ? ` for ${ProactiveGuidance.formatExactAmountForSpeech(request.amount, request.assetCode)}`
        : '';
      const memoText = request.memo ? `, with memo ${request.memo}` : '';
      const msg = `Code found. Payment request to ${who}${amountText}${memoText}. Opening the send screen so you can review it. Nothing is sent without your confirmation.`;
      setAnnouncement(msg);
      await TTSService.speak(msg);

      router.replace({
        pathname: '/send' as any,
        params: {
          recipient: request.destination,
          amount: request.amount || '',
          asset: request.assetCode,
          memo: request.memo || '',
          memoType: request.memoType || '',
          fromScan: '1',
        },
      });
    } catch (err) {
      await HapticsService.notificationError();
      const msg = `${err instanceof Error ? err.message : 'That code could not be read.'} Keep the camera pointed at a Stellar QR code to try again.`;
      setAnnouncement(msg);
      await TTSService.speak(msg);
      // Allow another attempt after the message
      setTimeout(() => {
        lockedRef.current = false;
      }, 1500);
    }
  }, [forContact]);

  const title = forContact ? 'Scan a contact.' : 'Scan to pay.';

  if (!permission) {
    return <Screen scroll={false}>{null}</Screen>;
  }

  if (!granted) {
    return (
      <Screen
        footer={
          <View style={styles.footer}>
            <Button
              label={blocked ? 'Open settings' : 'Allow camera'}
              size="large"
              icon="scan"
              accessibilityHint={
                blocked
                  ? 'Opens SONORA settings, where you can turn on the camera'
                  : 'Shows the phone question to allow camera access for QR scanning'
              }
              onPress={() => void askForCamera()}
            />
          </View>
        }
      >
        <ScreenReaderAnnouncement message={announcement} />
        <ScreenHeader title={title} backLabel="Close scanner" />
        <View style={styles.permIcon} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Icon name="scan" size={56} strokeWidth={1.8} />
        </View>
        <SText size={26} weight="800" center accessibilityRole="header">
          Camera access needed.
        </SText>
        <SText size={18} color={colors.textBody} center lineHeight={27}>
          SONORA uses the camera only to read Stellar QR codes. Nothing is recorded or uploaded.
        </SText>
        <Notice icon="info">You can always type or paste an address instead.</Notice>
      </Screen>
    );
  }

  return (
    <Screen
      scroll={false}
      contentStyle={styles.scanContent}
      footer={
        <View style={styles.panel}>
          <View style={styles.searching}>
            <View style={styles.pulseDot} />
            <SText size={15} weight="700">
              Searching for a QR code…
            </SText>
          </View>
          <SText size={15} color={colors.textBody} lineHeight={22}>
            Hold the phone about 20 cm from the code and move slowly. A strong vibration means it was found.
          </SText>
          <View style={styles.row10}>
            <Button
              label={torchOn ? 'Light off' : 'Light on'}
              variant={torchOn ? 'dark' : 'secondary'}
              size="compact"
              accessibilityLabel={torchOn ? 'Turn light off' : 'Turn light on'}
              accessibilityHint="Toggles the camera flashlight to help read codes in the dark"
              onPress={() => setTorchOn((v) => !v)}
              style={styles.flex}
            />
            <Button label="Cancel" variant="secondary" size="compact" onPress={() => router.back()} style={styles.flex} />
          </View>
        </View>
      }
    >
      <ScreenReaderAnnouncement message={announcement} />
      <ScreenHeader title={title} backLabel="Close scanner" showTestnet />
      <View
        style={styles.camera}
        accessible={true}
        accessibilityLabel="Camera view. Point the back camera at a Stellar QR code."
      >
        {/* Camera off while another screen is on top, so it cannot read a code in the background */}
        {focused && (
          <CameraView
            style={StyleSheet.absoluteFill}
            facing="back"
            enableTorch={torchOn}
            barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
            onBarcodeScanned={handleScanned}
          />
        )}
        {/* High-contrast frame for sighted helpers */}
        <View pointerEvents="none" style={styles.frame}>
          <View style={[styles.corner, styles.tl]} />
          <View style={[styles.corner, styles.tr]} />
          <View style={[styles.corner, styles.bl]} />
          <View style={[styles.corner, styles.br]} />
        </View>
      </View>
    </Screen>
  );
}

const CORNER = 44;

const styles = StyleSheet.create({
  flex: { flex: 1 },
  row10: { flexDirection: 'row', gap: 10 },
  footer: { paddingHorizontal: 20, paddingBottom: 16, paddingTop: 8 },
  permIcon: {
    alignSelf: 'center',
    width: 112,
    height: 112,
    borderRadius: 56,
    backgroundColor: colors.yellow,
    borderWidth: 3,
    borderColor: colors.black,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 24,
  },
  scanContent: { flex: 1, gap: 12 },
  camera: {
    flex: 1,
    borderRadius: 28,
    overflow: 'hidden',
    backgroundColor: colors.black,
    borderWidth: 3,
    borderColor: colors.black,
  },
  frame: { position: 'absolute', top: '18%', bottom: '18%', left: '12%', right: '12%' },
  corner: { position: 'absolute', width: CORNER, height: CORNER, borderColor: colors.yellow },
  tl: { top: 0, left: 0, borderTopWidth: 6, borderLeftWidth: 6, borderTopLeftRadius: 16 },
  tr: { top: 0, right: 0, borderTopWidth: 6, borderRightWidth: 6, borderTopRightRadius: 16 },
  bl: { bottom: 0, left: 0, borderBottomWidth: 6, borderLeftWidth: 6, borderBottomLeftRadius: 16 },
  br: { bottom: 0, right: 0, borderBottomWidth: 6, borderRightWidth: 6, borderBottomRightRadius: 16 },
  panel: {
    marginHorizontal: 16,
    marginBottom: 12,
    padding: 16,
    gap: 12,
    borderRadius: 24,
    backgroundColor: colors.white,
    borderWidth: 1.5,
    borderColor: colors.border,
  },
  searching: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  pulseDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.yellow, borderWidth: 2, borderColor: colors.black },
});
