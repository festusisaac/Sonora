import React, { useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import { ScreenReaderAnnouncement } from '../../src/components/accessibility/ScreenReaderAnnouncement';
import { useWallet } from '../../src/hooks/useWallet';
import { useStellarBalances } from '../../src/hooks/useStellarBalances';
import { useTransactionPreparation } from '../../src/hooks/useTransactionPreparation';
import { HapticsService } from '../../src/services/device/haptics';
import { TTSService } from '../../src/services/speech/tts';
import { ENV } from '../../src/config/env';
import { StellarFederationService } from '../../src/services/stellar/stellarFederationService';
import { StellarTransactionHistoryService } from '../../src/services/stellar/stellarTransactionHistoryService';
import { ProactiveGuidance } from '../../src/services/ai/proactiveGuidance';
import { useAIStore } from '../../src/store/aiStore';
import { AssetIdentifier, MemoDetails, MemoType } from '../../src/types/transaction.types';
import { colors } from '../../src/theme/colors';

import { Screen, ScreenHeader, IconSquareButton, SText, SectionLabel, Notice } from '../../src/components/sonora/Primitives';
import { Button } from '../../src/components/sonora/Button';
import { SonoraAlert } from '../../src/components/sonora/Dialog';

export default function SendScreen() {
  const { publicKey } = useWallet();
  const { reserves } = useStellarBalances();
  const { prepareTransaction, isPreparing, prepareError } = useTransactionPreparation();

  // Prefill from a scanned QR code (SEP-7). The user still reviews and authorizes everything.
  // The scanner replaces itself with a fresh /send screen, so initial state is enough.
  const params = useLocalSearchParams<{
    recipient?: string;
    amount?: string;
    asset?: string;
    memo?: string;
    memoType?: string;
    fromScan?: string;
    fromContact?: string;
    label?: string;
  }>();
  const scanned = params.fromScan === '1' && params.recipient ? params : null;
  const fromContact = params.fromContact === '1' && params.recipient ? params : null;

  const [recipient, setRecipient] = useState<string>(scanned?.recipient || fromContact?.recipient || '');
  const [recipientLabel, setRecipientLabel] = useState<string>(fromContact?.label || '');
  const [selectedAssetCode, setSelectedAssetCode] = useState<'XLM' | 'USDC'>(
    scanned?.asset === 'USDC' ? 'USDC' : 'XLM'
  );
  const [amount, setAmount] = useState<string>(scanned?.amount || '');
  const [memoType, setMemoType] = useState<MemoType>(
    scanned?.memo ? (scanned.memoType === 'id' ? 'id' : 'text') : 'none'
  );
  const [memoValue, setMemoValue] = useState<string>(scanned?.memo || '');
  const [announcement, setAnnouncement] = useState<string>(
    scanned
      ? `Details filled in from the QR code.${scanned.amount ? '' : ' Please enter the amount.'} Then double tap Review Payment.`
      : fromContact
        ? `Paying ${fromContact.label ?? 'your contact'}. Enter the amount, then double tap Review Payment.`
        : ''
  );

  const handleScanQr = async () => {
    await HapticsService.selection();
    router.push('/send/scan' as any);
  };

  const handlePasteRecipient = async () => {
    const text = await Clipboard.getStringAsync();
    if (text) {
      setRecipient(text.trim());
      await HapticsService.selection();
      const pasted = text.trim();
      const spoken = StellarFederationService.isFederationAddress(pasted)
        ? pasted
        : `an address ending in ${ProactiveGuidance.formatAddressChecksumForSpeech(pasted)}`;
      setAnnouncement(`Pasted ${spoken}.`);
    }
  };

  const handleReviewPayment = async () => {
    if (!publicKey) {
      SonoraAlert.alert('No Wallet', 'Please create or unlock a wallet first.');
      return;
    }

    if (!recipient.trim()) {
      const msg = 'Please enter a recipient address, a federation address like name star domain dot com, or scan a QR code.';
      setAnnouncement(msg);
      await TTSService.speak(msg);
      return;
    }

    if (!amount.trim()) {
      const msg = 'Please enter a payment amount.';
      setAnnouncement(msg);
      await TTSService.speak(msg);
      return;
    }

    const isNative = selectedAssetCode === 'XLM';
    const asset: AssetIdentifier = {
      code: selectedAssetCode,
      isNative,
      issuer: isNative ? undefined : ENV.usdcIssuer,
    };

    try {
      await HapticsService.impactMedium();

      // Resolve federation addresses (name*domain.com) to a G-address
      let destination = recipient.trim();
      let label = recipientLabel.trim() || undefined;
      let memoDetails: MemoDetails | undefined =
        memoType !== 'none' && memoValue.trim()
          ? { type: memoType, value: memoValue.trim() }
          : undefined;
      if (StellarFederationService.isFederationAddress(destination)) {
        setAnnouncement(`Looking up ${destination}...`);
        const fed = await StellarFederationService.resolve(destination);
        label = label || fed.federationAddress;
        destination = fed.address;
        if (!memoDetails && fed.memo && fed.memoType) {
          memoDetails = { type: fed.memoType as MemoType, value: fed.memo };
        }
      }

      const prepared = await prepareTransaction({
        sourceAddress: publicKey,
        destinationAddress: destination,
        asset,
        amount: amount.trim(),
        recipientLabel: label,
        memo: memoDetails,
      });

      // First-time recipient check (shown and spoken on the confirm screen)
      let isFirstTimeRecipient: boolean | undefined;
      try {
        const page = await StellarTransactionHistoryService.getAccountPaymentHistory(publicKey, {
          limit: 50,
        });
        isFirstTimeRecipient = !page.items.some(
          (i) => i.direction === 'outgoing' && i.counterparty === destination
        );
      } catch {
        isFirstTimeRecipient = undefined;
      }
      useAIStore.getState().setActiveDraft({
        recipient: destination,
        recipientName: label,
        amount: prepared.amount,
        asset: selectedAssetCode,
        transactionHash: prepared.transactionHash,
        isFirstTimeRecipient,
      });

      router.push('/send/confirm' as any);
    } catch (err) {
      await HapticsService.notificationError();
      const msg = err instanceof Error ? err.message : 'Transaction preparation failed.';
      setAnnouncement(`Validation error: ${msg}`);
      await TTSService.speak(msg);
    }
  };

  const handleSpokenSummary = async () => {
    const avail = reserves ? `${reserves.availableXlm} XLM` : 'loading';
    const text = `Send payment screen on Stellar Testnet. Your available balance is ${avail}. Enter recipient address and payment amount. All payments require explicit review and authorization.`;
    setAnnouncement(text);
    await TTSService.speak(text);
  };

  const trimmed = (v: string) => (v.includes('.') ? v.replace(/0+$/, '').replace(/\.$/, '') : v);

  return (
    <Screen
      footer={
        <View style={styles.footer}>
          <Button
            label={isPreparing ? 'Checking…' : 'Review payment'}
            size="large"
            loading={isPreparing}
            accessibilityHint="Checks the details and opens the payment review. Nothing is sent yet."
            onPress={() => void handleReviewPayment()}
          />
        </View>
      }
    >
      <ScreenReaderAnnouncement message={announcement} />
      <ScreenHeader
        title="Send payment."
        right={<IconSquareButton icon="volume" label="Hear available balance and guidance" strong onPress={() => void handleSpokenSummary()} />}
      />

      <View accessible={true} style={styles.balance}>
        <SectionLabel color={colors.textOnDarkMuted}>AVAILABLE TO SPEND</SectionLabel>
        <SText size={30} weight="800" color={colors.white}>
          {reserves ? trimmed(reserves.availableXlm) : '—'} <SText size={18} weight="800" color={colors.yellow}>XLM</SText>
        </SText>
      </View>

      {/* Recipient */}
      <View style={styles.card}>
        <SText size={14} weight="600">
          To
        </SText>
        <TextInput
          style={[styles.input, styles.mono]}
          value={recipient}
          onChangeText={setRecipient}
          placeholder="G… or name*domain.com"
          placeholderTextColor={colors.secondary}
          autoCapitalize="none"
          autoCorrect={false}
          accessibilityLabel="Recipient address"
          accessibilityHint="A Stellar address starting with G, or a federation address like name star domain dot com"
        />
        <View style={styles.row10}>
          <Button label="Scan QR" icon="scan" variant="secondary" size="compact" onPress={() => void handleScanQr()} style={styles.flex} />
          <Button label="Paste" icon="copy" variant="secondary" size="compact" onPress={() => void handlePasteRecipient()} style={styles.flex} />
        </View>
        <SText size={14} weight="600">
          Name (optional)
        </SText>
        <TextInput
          style={styles.input}
          value={recipientLabel}
          onChangeText={setRecipientLabel}
          placeholder="e.g. Amina"
          placeholderTextColor={colors.secondary}
          accessibilityLabel="Recipient name, optional"
          accessibilityHint="A label for your own reference. It does not prove who owns the address."
        />
      </View>

      {/* Asset + amount */}
      <View style={styles.card}>
        <SText size={14} weight="600">
          Asset
        </SText>
        <View accessibilityRole="radiogroup" accessibilityLabel="Asset" style={styles.row10}>
          {(['XLM', 'USDC'] as const).map((code) => (
            <Button
              key={code}
              label={code}
              variant={selectedAssetCode === code ? 'dark' : 'secondary'}
              size="compact"
              accessibilityLabel={`${code}${selectedAssetCode === code ? ', selected' : ''}`}
              onPress={() => setSelectedAssetCode(code)}
              style={styles.flex}
            />
          ))}
        </View>
        <SText size={14} weight="600">
          Amount ({selectedAssetCode})
        </SText>
        <TextInput
          style={[styles.input, styles.amountInput]}
          value={amount}
          onChangeText={setAmount}
          keyboardType="decimal-pad"
          placeholder="0"
          placeholderTextColor={colors.secondary}
          accessibilityLabel={`Amount in ${selectedAssetCode}`}
          accessibilityHint="Up to 7 decimal places"
        />
      </View>

      {/* Memo */}
      <View style={styles.card}>
        <SText size={14} weight="600">
          Memo
        </SText>
        <View accessibilityRole="radiogroup" accessibilityLabel="Memo type" style={styles.row8}>
          {(['none', 'text', 'id'] as MemoType[]).map((t) => (
            <Button
              key={t}
              label={t === 'none' ? 'None' : t === 'text' ? 'Text' : 'ID'}
              variant={memoType === t ? 'dark' : 'secondary'}
              size="compact"
              onPress={() => setMemoType(t)}
              style={styles.flex}
            />
          ))}
        </View>
        {memoType !== 'none' ? (
          <TextInput
            style={styles.input}
            value={memoValue}
            onChangeText={setMemoValue}
            placeholder={memoType === 'text' ? 'Up to 28 characters' : 'Number only'}
            placeholderTextColor={colors.secondary}
            keyboardType={memoType === 'id' ? 'number-pad' : 'default'}
            accessibilityLabel={memoType === 'text' ? 'Text memo' : 'ID memo'}
          />
        ) : null}
        <SText size={13} color={colors.secondary}>
          Exchanges often require a memo. Check with the person you are paying.
        </SText>
      </View>

      {prepareError ? (
        <Notice kind="danger" icon="alert" title="Nothing was sent.">
          {prepareError}
        </Notice>
      ) : null}

      <Notice kind="warning" icon="alert">
        A valid address doesn&apos;t prove who owns it. Payments can&apos;t be reversed.
      </Notice>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  footer: { paddingHorizontal: 20, paddingBottom: 16, paddingTop: 8 },
  row10: { flexDirection: 'row', gap: 10 },
  row8: { flexDirection: 'row', gap: 8 },
  balance: { backgroundColor: colors.black, borderRadius: 20, padding: 16, gap: 4 },
  card: {
    gap: 10,
    padding: 16,
    borderRadius: 20,
    backgroundColor: colors.white,
    borderWidth: 1.5,
    borderColor: colors.border,
  },
  input: {
    minHeight: 52,
    borderRadius: 16,
    borderWidth: 2,
    borderColor: colors.black,
    backgroundColor: colors.white,
    paddingHorizontal: 14,
    fontSize: 16,
    color: colors.black,
    fontFamily: 'Inter_400Regular',
  },
  mono: { fontFamily: 'monospace' },
  amountInput: { minHeight: 64, fontSize: 28, fontFamily: 'Inter_800ExtraBold' },
});
