import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import {
  Screen,
  ScreenHeader,
  IconSquareButton,
  SText,
  SectionLabel,
  Notice,
  AddressDisplay,
  BottomTabBar,
} from '../../src/components/sonora/Primitives';
import { Button } from '../../src/components/sonora/Button';
import { Icon } from '../../src/components/sonora/Icon';
import { ScreenReaderAnnouncement } from '../../src/components/accessibility/ScreenReaderAnnouncement';
import { useWallet } from '../../src/hooks/useWallet';
import { useStellarBalances } from '../../src/hooks/useStellarBalances';
import { TTSService } from '../../src/services/speech/tts';
import { HapticsService } from '../../src/services/device/haptics';
import { StellarTrustlineService } from '../../src/services/stellar/stellarTrustlineService';
import { DeviceAuthenticationService } from '../../src/services/security/deviceAuthenticationService';
import { ProactiveGuidance } from '../../src/services/ai/proactiveGuidance';
import { colors } from '../../src/theme/colors';

/** Wallet overview — balance, actions, address, USDC and test funds */
import { SonoraAlert } from '../../src/components/sonora/Dialog';

export default function WalletScreen() {
  const {
    publicKey,
    balances,
    isBackedUp,
    isLoading,
    refreshBalances,
    fundTestnetAccount,
    disconnectAndClearWallet,
    initializeFromStorage,
  } = useWallet();
  const { reserves, refresh: refreshReserves } = useStellarBalances();

  const { setup } = useLocalSearchParams<{ setup?: string }>();
  const [announcement, setAnnouncement] = useState<string>('');
  const [fundingMessage, setFundingMessage] = useState<string | null>(null);
  const [hasUsdc, setHasUsdc] = useState<boolean | null>(null);
  const [isEnablingUsdc, setIsEnablingUsdc] = useState<boolean>(false);
  const [usdcMessage, setUsdcMessage] = useState<string | null>(null);

  // Check whether the USDC trustline exists (re-checked whenever balances refresh)
  useEffect(() => {
    if (!publicKey) return;
    let active = true;
    StellarTrustlineService.hasUsdcTrustline(publicKey)
      .then((value) => {
        if (active) setHasUsdc(value);
      })
      .catch(() => {
        if (active) setHasUsdc(null);
      });
    return () => {
      active = false;
    };
  }, [publicKey, balances]);

  // Arrived here from the "enable USDC" voice command: status text for screen reader users
  const usdcSetupHint = useMemo(() => {
    if (setup !== 'usdc' || !publicKey || hasUsdc === null) return '';
    return hasUsdc
      ? 'USDC is already enabled on your wallet.'
      : 'To enable USDC, double tap the Enable USDC button, then confirm with your fingerprint or PIN. It locks 0 point 5 XLM as a reserve.';
  }, [setup, publicKey, hasUsdc]);

  const handleEnableUsdc = async () => {
    if (!publicKey || isEnablingUsdc) return;
    setIsEnablingUsdc(true);
    setUsdcMessage('Preparing USDC trustline...');
    await HapticsService.impactMedium();
    try {
      const result = await StellarTrustlineService.enableUsdc(publicKey);
      setUsdcMessage(result.message);
      setAnnouncement(result.message);
      if (result.status === 'successful') {
        await HapticsService.notificationSuccess();
        setHasUsdc(true);
        refreshBalances();
      } else {
        await HapticsService.notificationError();
      }
      await TTSService.speak(result.message);
    } catch (err) {
      await HapticsService.notificationError();
      const msg = `${err instanceof Error ? err.message : 'Could not enable USDC.'} Nothing was changed.`;
      setUsdcMessage(msg);
      setAnnouncement(msg);
      await TTSService.speak(msg);
    } finally {
      setIsEnablingUsdc(false);
    }
  };

  useEffect(() => {
    initializeFromStorage().then(() => {
      if (publicKey) {
        refreshBalances();
      }
    });
  }, [publicKey, initializeFromStorage, refreshBalances]);

  const handleSpeakBalance = async () => {
    const text = balances.length
      ? `Your balance is ${balances
          .map((b) => ProactiveGuidance.formatAmountForSpeech(b.balance, b.code))
          .join(', and ')}.`
      : 'Your account balance is currently empty on Stellar Testnet. You can fund it with Friendbot.';
    setAnnouncement(text);
    await TTSService.speak(text);
  };

  const handleCopyAddress = async () => {
    if (!publicKey) return;
    await Clipboard.setStringAsync(publicKey);
    await HapticsService.notificationSuccess();
    setAnnouncement('Public address copied to clipboard.');
    await TTSService.speak('Address copied.');
  };

  const handleFundFriendbot = async () => {
    await HapticsService.impactMedium();
    setFundingMessage('Requesting 10,000 XLM from Stellar Friendbot...');
    setAnnouncement('Requesting Testnet funds from Friendbot. Please wait.');

    const res = await fundTestnetAccount();
    if (res.success) {
      await HapticsService.notificationSuccess();
      setFundingMessage('Account funded successfully with 10,000 Testnet XLM!');
      setAnnouncement('Account funded with 10,000 Testnet XLM. Balance updated.');
      await TTSService.speak('Account funded successfully with 10,000 Testnet XLM.');
    } else {
      await HapticsService.notificationError();
      setFundingMessage(res.message);
      setAnnouncement(res.message);
      await TTSService.speak(res.message);
    }
  };

  const handleDisconnect = () => {
    SonoraAlert.alert(
      'Disconnect Wallet',
      'Are you sure you want to remove this wallet from your device? Ensure you have backed up your 24-word recovery phrase.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Disconnect',
          style: 'destructive',
          onPress: async () => {
            // Deleting keys is irreversible: require biometrics or the device PIN
            const auth = await DeviceAuthenticationService.authenticate(
              'Confirm removing this wallet from your device'
            );
            if (!auth.success) {
              const msg = auth.error || 'Authentication cancelled. Your wallet was kept.';
              setAnnouncement(msg);
              await TTSService.speak(msg);
              return;
            }
            await disconnectAndClearWallet();
            await HapticsService.notificationWarning();
            const msg = 'Wallet removed from this device. You can restore it any time with your recovery phrase.';
            setAnnouncement(msg);
            await TTSService.speak(msg);
          },
        },
      ]
    );
  };

  const usdcLine = balances.find((b) => b.code === 'USDC');
  const nativeLine = balances.find((b) => b.code === 'XLM');
  const trim = (v: string) => (v.includes('.') ? v.replace(/0+$/, '').replace(/\.$/, '') : v);
  const available = reserves ? trim(reserves.availableXlm) : nativeLine ? trim(nativeLine.balance) : '0';

  if (!publicKey) {
    return (
      <Screen footer={<BottomTabBar />}>
        <ScreenReaderAnnouncement message={announcement} />
        <ScreenHeader title="Your wallet." showTestnet />
        <SText size={18} color={colors.textBody} lineHeight={27}>
          You don&apos;t have a wallet on this phone yet. Create a new one, or restore one with your recovery phrase.
        </SText>
        <Button label="Create new wallet" size="large" icon="plus" onPress={() => router.push('/wallet/create')} />
        <Button label="Restore existing wallet" variant="secondary" icon="restore" onPress={() => router.push('/wallet/restore')} />
        <Notice icon="shield">Stellar Testnet — test tokens with no real money value.</Notice>
      </Screen>
    );
  }

  return (
    <Screen footer={<BottomTabBar />}>
      <ScreenReaderAnnouncement message={announcement || usdcSetupHint} />
      <ScreenHeader
        title="Your wallet."
        right={<IconSquareButton icon="volume" label="Read balance aloud" strong onPress={() => void handleSpeakBalance()} />}
      />

      {/* Balance */}
      <View
        accessible={true}
        accessibilityLabel={`Available to spend: ${available} XLM${usdcLine ? `. USDC: ${trim(usdcLine.balance)}` : ''}`}
        style={styles.balanceCard}
      >
        <SectionLabel color={colors.textOnDarkMuted}>AVAILABLE TO SPEND</SectionLabel>
        <SText size={44} weight="800" color={colors.white} lineHeight={50} tracking={-0.8}>
          {available} <SText size={24} weight="800" color={colors.yellow}>XLM</SText>
        </SText>
        {reserves ? (
          <SText size={14} color={colors.textOnDarkMuted} lineHeight={20}>
            Total {trim(reserves.totalXlm)} XLM · {trim(reserves.minimumReserve)} XLM held by Stellar as a reserve
          </SText>
        ) : null}
        {usdcLine ? (
          <View style={styles.assetRow}>
            <SText size={16} weight="600" color={colors.white}>
              USDC
            </SText>
            <SText size={20} weight="800" color={colors.white}>
              {trim(usdcLine.balance)}
            </SText>
          </View>
        ) : null}
        <View style={styles.row10}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Refresh balance"
            onPress={() => {
              void HapticsService.selection();
              refreshBalances();
              refreshReserves();
            }}
            style={({ pressed }) => [styles.darkBtn, pressed ? styles.pressed : null]}
          >
            <Icon name="restore" size={18} color={colors.white} />
            <SText size={15} weight="600" color={colors.white}>
              {isLoading ? 'Refreshing…' : 'Refresh'}
            </SText>
          </Pressable>
        </View>
      </View>

      {!isBackedUp ? (
        <View style={styles.stack}>
          <Notice kind="warning" icon="alert" title="Backup not verified.">
            If you lose this phone, your 24 words are the only way back to your money.
          </Notice>
          <Button label="Verify backup now" variant="secondary" onPress={() => router.push('/wallet/backup-verify')} />
        </View>
      ) : null}

      {/* Actions */}
      <View style={styles.grid}>
        <Button label="Send" icon="arrowOut" onPress={() => router.push('/send')} style={styles.cell} />
        <Button label="Receive" icon="arrowIn" variant="secondary" onPress={() => router.push('/receive')} style={styles.cell} />
        <Button label="Scan QR" icon="scan" variant="secondary" onPress={() => router.push('/send/scan')} style={styles.cell} />
        <Button label="Cash out" icon="bank" variant="secondary" onPress={() => router.push('/cashout' as never)} style={styles.cell} />
      </View>

      {/* Address */}
      <View accessibilityLabel="Your address" style={styles.card}>
        <SectionLabel>YOUR STELLAR ADDRESS</SectionLabel>
        <AddressDisplay address={publicKey} />
        <View style={styles.row10}>
          <Button label="Copy" icon="copy" variant="secondary" size="compact" onPress={() => void handleCopyAddress()} style={styles.flex} />
          <Button label="Show QR" icon="qr" variant="secondary" size="compact" onPress={() => router.push('/receive')} style={styles.flex} />
        </View>
      </View>

      {/* USDC trustline */}
      {hasUsdc === false ? (
        <View style={styles.card}>
          <SectionLabel>ENABLE USDC</SectionLabel>
          <SText size={16} color={colors.textBody} lineHeight={23}>
            To receive or send USDC, your wallet needs a one-time trustline. It holds 0.5 XLM as a reserve and needs your fingerprint or PIN.
          </SText>
          <Button
            label={isEnablingUsdc ? 'Enabling USDC…' : 'Enable USDC'}
            loading={isEnablingUsdc}
            accessibilityHint="Adds a USDC trustline after fingerprint or PIN confirmation"
            onPress={() => void handleEnableUsdc()}
          />
          {usdcMessage ? (
            <SText size={14} weight="600" accessibilityLiveRegion="polite">
              {usdcMessage}
            </SText>
          ) : null}
        </View>
      ) : null}

      {/* Testnet funding */}
      <View style={styles.card}>
        <SectionLabel>TEST MONEY</SectionLabel>
        <SText size={16} color={colors.textBody} lineHeight={23}>
          Need test funds? Request 10,000 free test XLM from Stellar&apos;s Friendbot.
        </SText>
        <Button
          label={isLoading ? 'Requesting…' : 'Get 10,000 test XLM'}
          variant="secondary"
          disabled={isLoading}
          onPress={() => void handleFundFriendbot()}
        />
        {fundingMessage ? (
          <SText size={14} weight="600">
            {fundingMessage}
          </SText>
        ) : null}
      </View>

      <Button
        label="Remove wallet from this phone"
        variant="danger"
        accessibilityHint="Deletes the keys from this phone after fingerprint or PIN. Your recovery phrase can restore it."
        onPress={handleDisconnect}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  pressed: { opacity: 0.75 },
  row10: { flexDirection: 'row', gap: 10 },
  stack: { gap: 10 },
  balanceCard: { backgroundColor: colors.black, borderRadius: 24, padding: 20, gap: 8 },
  assetRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 10,
    marginTop: 4,
    borderTopWidth: 1.5,
    borderTopColor: colors.darkTrack,
  },
  darkBtn: {
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: colors.white,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 6,
  },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  cell: { flexBasis: '47%', flexGrow: 1 },
  card: {
    padding: 16,
    borderRadius: 20,
    backgroundColor: colors.white,
    borderWidth: 1.5,
    borderColor: colors.border,
    gap: 12,
  },
});
