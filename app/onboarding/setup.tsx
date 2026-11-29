import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Screen, StepHeader, SText, Notice } from '../../src/components/sonora/Primitives';
import { Icon, IconName } from '../../src/components/sonora/Icon';
import { TTSService } from '../../src/services/speech/tts';
import { HapticsService } from '../../src/services/device/haptics';
import { colors } from '../../src/theme/colors';
import { PasskeyWalletService, PasskeyWalletError } from '../../src/services/wallet/passkeyWalletService';
import { WalletCreationService, WalletExistsError } from '../../src/services/wallet/walletCreationService';
import { WalletKeyStorage } from '../../src/services/security/walletKeyStorage';
import { StellarTestnetFundingService } from '../../src/services/stellar/stellarTestnetFundingService';
import { useWalletStore } from '../../src/store/walletStore';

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

/** 03 Wallet setup — passkey first: nothing to memorize or write down */
export default function SetupChoiceScreen() {
  const { auto } = useLocalSearchParams<{ auto?: string }>();
  const passkeys = PasskeyWalletService.isSupported();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const autoRanRef = useRef(false);

  /** Phones without passkeys: create the wallet, then protect it with a recovery PIN (no words). */
  const createWithPin = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const creation = await WalletCreationService.createWallet();
      const store = useWalletStore.getState();
      store.setPublicKey(creation.publicKey);
      store.setBackedUp(false);
      await WalletKeyStorage.setRecoveryMethod('phrase');
      void StellarTestnetFundingService.fundAccount(creation.publicKey).catch(() => {});
      await HapticsService.notificationSuccess();
      await TTSService.speak('Your wallet is created. Now choose a recovery PIN, so you can get it back if you lose this phone.');
      router.replace({ pathname: '/wallet/pin-backup' as never, params: { onboarding: '1' } } as never);
    } catch (err) {
      await HapticsService.notificationError();
      const msg =
        err instanceof WalletExistsError
          ? 'You already have a wallet on this phone, so I did not create a new one.'
          : 'Could not create the wallet. Please try again.';
      setError(msg);
      await TTSService.speak(msg);
    } finally {
      setBusy(false);
    }
  }, [busy]);

  const createWithPasskey = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await TTSService.speak(
        'Your phone will now ask for your fingerprint or screen lock to create a passkey. That passkey is your backup, so there are no words to remember.'
      );
      const { publicKey } = await PasskeyWalletService.createWallet();
      const store = useWalletStore.getState();
      store.setPublicKey(publicKey);
      store.setBackedUp(true);
      await HapticsService.notificationSuccess();
      // Test money (best effort)
      const funded = await StellarTestnetFundingService.fundAccount(publicKey).catch(() => ({ success: false }));
      router.replace({ pathname: '/onboarding/ready' as never, params: { funded: funded.success ? '1' : '0' } } as never);
    } catch (err) {
      await HapticsService.notificationError();
      if (err instanceof WalletExistsError) {
        const msg = 'You already have a wallet on this phone, so I did not create a new one.';
        setError(msg);
        await TTSService.speak(msg);
        return;
      }
      const e = err instanceof PasskeyWalletError ? err : null;
      const msg = e?.message ?? 'Could not create the passkey wallet.';
      setError(msg);
      await TTSService.speak(
        e?.code === 'unsupported'
          ? `${msg} I will protect your wallet with a recovery PIN instead.`
          : `${msg} You can try again.`
      );
      if (e?.code === 'unsupported') void createWithPin();
    } finally {
      setBusy(false);
    }
  }, [busy, createWithPin]);

  useEffect(() => {
    if (auto === 'create' && !passkeys && !autoRanRef.current) {
      autoRanRef.current = true;
      void createWithPin();
      return;
    }
    if (auto === 'create' && passkeys && !autoRanRef.current) {
      autoRanRef.current = true;
      void createWithPasskey();
      return;
    }
    void TTSService.speak(
      passkeys
        ? "Let's set up your wallet. No email, password, or words to remember. Your fingerprint and your Google account keep it safe. Say create a wallet, or restore my wallet."
        : "Let's set up your wallet. No email, username or password. Say create a wallet, or restore my wallet."
    ).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <Screen contentStyle={styles.content}>
      <StepHeader step={2} total={3} />
      <View style={styles.titleCol}>
        <SText size={30} weight="800" lineHeight={34} accessibilityRole="header">
          Let&apos;s set up your wallet.
        </SText>
        <SText size={18} color={colors.textBody} lineHeight={27}>
          {passkeys
            ? 'No email, password, or words to remember. Your fingerprint and your Google account keep it safe.'
            : 'No email, username or password. Your keys are created and stored on this phone.'}
        </SText>
      </View>

      <ChoiceCard
        icon={passkeys ? 'fingerprint' : 'plus'}
        title={busy ? 'Creating your wallet…' : 'Create new wallet'}
        body={
          passkeys
            ? 'One fingerprint. A passkey is saved to your Google account — that is your backup.'
            : 'Create a new secure Stellar wallet. You will protect it with a recovery PIN — no words to remember.'
        }
        strong
        onPress={() => void (passkeys ? createWithPasskey() : createWithPin())}
      />
      <ChoiceCard
        icon="restore"
        title="Restore existing wallet"
        body={
          passkeys
            ? 'On a new phone: sign in to the same Google account and use your fingerprint. Or use your 24 words.'
            : 'Use your phone number and recovery PIN, or your 24 words.'
        }
        onPress={() => router.push('/wallet/restore')}
      />

      {error ? (
        <Notice kind="danger" icon="alert">
          {error}
        </Notice>
      ) : null}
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
