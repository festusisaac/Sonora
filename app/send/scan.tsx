import React, { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import { AccessibleButton } from '../../src/components/common/AccessibleButton';
import { AccessibleText } from '../../src/components/common/AccessibleText';
import { Card } from '../../src/components/common/Card';
import { ScreenHeader } from '../../src/components/sonora/Primitives';
import { ScreenReaderAnnouncement } from '../../src/components/accessibility/ScreenReaderAnnouncement';
import { parsePaymentQr } from '../../src/services/stellar/sep7';
import { ProactiveGuidance } from '../../src/services/ai/proactiveGuidance';
import { HapticsService } from '../../src/services/device/haptics';
import { TTSService } from '../../src/services/speech/tts';
import { colors } from '../../src/theme/colors';
import { spacing } from '../../src/theme/spacing';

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
  const [permission, requestPermission] = useCameraPermissions();
  const [torchOn, setTorchOn] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const lockedRef = useRef(false);
  const ticksRef = useRef(0);

  const granted = Boolean(permission?.granted);

  // Opening instructions
  useEffect(() => {
    if (!granted) return;
    const intro =
      `QR scanner ready${forContact ? ' to save a contact' : ''}. Hold your phone upright, about 20 centimeters from the code, and move it slowly. You will feel a light tap every few seconds while I search, and a strong vibration when I find it.`;
    // TTSService routes this through TalkBack automatically when a screen reader is on
    void TTSService.speak(intro);
  }, [granted, forContact]);

  // Searching feedback
  useEffect(() => {
    if (!granted) return;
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
  }, [granted]);

  const handleScanned = useCallback(async (result: BarcodeScanningResult) => {
    if (lockedRef.current) return;
    lockedRef.current = true;

    try {
      const request = parsePaymentQr(result.data);
      await HapticsService.notificationSuccess();

      if (forContact) {
        const who = request.isFederation
          ? request.destination
          : `an address ending in ${ProactiveGuidance.formatAddressChecksumForSpeech(request.destination)}`;
        const msg = `Code found: ${who}. Opening contacts. Type the person's name, then double tap Save Contact.`;
        setAnnouncement(msg);
        await TTSService.speak(msg);
        router.replace({
          pathname: '/contacts' as any,
          params: { address: request.destination, fromScan: '1' },
        });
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

  if (!permission) {
    return <SafeAreaView style={styles.safeArea} />;
  }

  if (!granted) {
    return (
      <SafeAreaView style={styles.safeArea}>
        <ScreenReaderAnnouncement message={announcement} />
        <View style={styles.permissionContainer}>
          <AccessibleText variant="title" accessibilityRole="header" style={styles.title}>
            Camera Access Needed
          </AccessibleText>
          <AccessibleText variant="body" style={styles.body}>
            SONORA uses the camera only to read Stellar payment QR codes. Nothing is recorded or uploaded.
          </AccessibleText>
          <AccessibleButton
            label="Allow Camera"
            accessibilityHint="Shows the system prompt to allow camera access for QR scanning"
            onPress={async () => {
              const res = await requestPermission();
              if (!res.granted) {
                const msg =
                  'Camera access was not allowed. You can enable it in your phone settings, or type the address on the send screen instead.';
                setAnnouncement(msg);
                await TTSService.speak(msg);
              }
            }}
            style={styles.button}
          />
          <AccessibleButton
            label="Back"
            variant="secondary"
            onPress={() => router.back()}
            style={styles.button}
          />
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScreenReaderAnnouncement message={announcement} />
      <View style={styles.headerWrap}>
        <ScreenHeader title={forContact ? 'Scan a contact.' : 'Scan to pay.'} backLabel="Close scanner" />
      </View>
      <View
        style={styles.cameraWrapper}
        accessible={true}
        accessibilityLabel="Camera view. Point the back camera at a Stellar QR code."
      >
        <CameraView
          style={StyleSheet.absoluteFill}
          facing="back"
          enableTorch={torchOn}
          barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
          onBarcodeScanned={handleScanned}
        />
      </View>

      <Card style={styles.controls}>
        <AccessibleText variant="body" style={styles.body}>
          Hold the phone about 20 cm from the code and move slowly. A strong vibration means the code was found.
        </AccessibleText>
        <View style={styles.row}>
          <AccessibleButton
            label={torchOn ? 'Turn Light Off' : 'Turn Light On'}
            accessibilityHint="Toggles the camera flashlight to help read codes in the dark"
            variant="secondary"
            onPress={() => setTorchOn((v) => !v)}
            style={styles.flexBtn}
          />
          <AccessibleButton
            label="Cancel"
            accessibilityHint="Closes the scanner"
            variant="secondary"
            onPress={() => router.back()}
            style={styles.flexBtn}
          />
        </View>
      </Card>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.milky,
  },
  permissionContainer: {
    flex: 1,
    padding: spacing.lg,
    justifyContent: 'center',
  },
  title: {
    marginBottom: spacing.md,
  },
  body: {
    marginBottom: spacing.md,
  },
  button: {
    marginTop: spacing.sm,
  },
  headerWrap: {
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
  },
  cameraWrapper: {
    flex: 1,
    margin: spacing.md,
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: colors.black,
  },
  controls: {
    margin: spacing.md,
  },
  row: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  flexBtn: {
    flex: 1,
  },
});
