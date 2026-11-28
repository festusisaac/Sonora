import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { ScreenHeader } from '../../src/components/sonora/Primitives';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { AccessibleButton } from '../../src/components/common/AccessibleButton';
import { AccessibleText } from '../../src/components/common/AccessibleText';
import { Card } from '../../src/components/common/Card';
import { ScreenReaderAnnouncement } from '../../src/components/accessibility/ScreenReaderAnnouncement';
import {
  AnchorEndpoints,
  CashOutService,
  CashOutSession,
  CashOutTransaction,
} from '../../src/services/anchor/cashOutService';
import { StellarTransactionBuilderService } from '../../src/services/stellar/stellarTransactionBuilder';
import { ProactiveGuidance } from '../../src/services/ai/proactiveGuidance';
import { HapticsService } from '../../src/services/device/haptics';
import { TTSService } from '../../src/services/speech/tts';
import { useWalletStore } from '../../src/store/walletStore';
import { useTransactionStore } from '../../src/store/transactionStore';
import { useAIStore } from '../../src/store/aiStore';
import { ENV } from '../../src/config/env';
import { AssetIdentifier } from '../../src/types/transaction.types';
import { colors } from '../../src/theme/colors';
import { spacing } from '../../src/theme/spacing';

type Phase = 'intro' | 'starting' | 'in_form' | 'awaiting_payment' | 'processing' | 'done' | 'failed';

const POLL_MS = 4000;
const PROVIDER_LABEL = 'Cash-out provider (Stellar test anchor)';

const STEPS: { phase: Phase[]; label: string }[] = [
  { phase: ['starting'], label: '1. Sign in to the provider with your fingerprint' },
  { phase: ['in_form'], label: '2. Fill in the provider form (bank details)' },
  { phase: ['awaiting_payment'], label: '3. Review and confirm the payment to the provider' },
  { phase: ['processing', 'done'], label: '4. Provider sends the money to your bank' },
];

export default function CashOutScreen() {
  const publicKey = useWalletStore((s) => s.publicKey);
  const [assetCode, setAssetCode] = useState<'USDC' | 'XLM'>('USDC');
  const [amount, setAmount] = useState('5');
  const [phase, setPhase] = useState<Phase>('intro');
  const [statusText, setStatusText] = useState('');
  const [announcement, setAnnouncement] = useState('');

  const anchorRef = useRef<AnchorEndpoints | null>(null);
  const sessionRef = useRef<CashOutSession | null>(null);
  const lastStatusRef = useRef<string | null>(null);
  const paymentPreparedRef = useRef(false);
  const pollTimer = useRef<ReturnType<typeof setInterval> | null>(null);

  const announce = useCallback(async (text: string) => {
    setStatusText(text);
    setAnnouncement(text);
    await TTSService.speak(text);
  }, []);

  const stopPolling = useCallback(() => {
    if (pollTimer.current) {
      clearInterval(pollTimer.current);
      pollTimer.current = null;
    }
  }, []);

  const preparePaymentToProvider = useCallback(
    async (tx: CashOutTransaction) => {
      if (!publicKey || !tx.withdrawAnchorAccount || !tx.amountIn) {
        throw new Error('The provider did not send payment instructions.');
      }
      const asset: AssetIdentifier =
        assetCode === 'USDC'
          ? { code: 'USDC', isNative: false, issuer: ENV.usdcIssuer }
          : { code: 'XLM', isNative: true };

      const prepared = await StellarTransactionBuilderService.preparePaymentTransaction({
        sourceAddress: publicKey,
        destinationAddress: tx.withdrawAnchorAccount,
        asset,
        amount: tx.amountIn,
        memo: CashOutService.toMemoDetails(tx),
        recipientLabel: PROVIDER_LABEL,
      });
      useTransactionStore.getState().setPreparedTransaction(prepared);
      useAIStore.getState().setActiveDraft({
        recipient: tx.withdrawAnchorAccount,
        recipientName: PROVIDER_LABEL,
        amount: prepared.amount,
        asset: assetCode,
        transactionHash: prepared.transactionHash,
        isFirstTimeRecipient: false,
      });

      setPhase('awaiting_payment');
      await announce(
        `The provider is ready. To finish, you send them ${ProactiveGuidance.formatExactAmountForSpeech(tx.amountIn, assetCode)}. Opening the payment review. Check it, then double tap Authorize and Sign Payment.`
      );
      router.push('/send/confirm' as any);
    },
    [publicKey, assetCode, announce]
  );

  const pollOnce = useCallback(async () => {
    const anchor = anchorRef.current;
    const session = sessionRef.current;
    if (!anchor || !session) return;

    let tx: CashOutTransaction;
    try {
      tx = await CashOutService.getTransaction(anchor, session);
    } catch {
      return; // transient network issue: try again on the next tick
    }
    if (tx.status === lastStatusRef.current) return;
    lastStatusRef.current = tx.status;

    if (tx.status === 'pending_user_transfer_start' && !paymentPreparedRef.current) {
      paymentPreparedRef.current = true;
      try {
        await WebBrowser.dismissBrowser();
      } catch {
        // not supported on every platform; the user can close the form
      }
      try {
        await preparePaymentToProvider(tx);
      } catch (err) {
        paymentPreparedRef.current = false;
        setPhase('failed');
        stopPolling();
        await HapticsService.notificationError();
        await announce(
          `I could not prepare the payment to the provider: ${err instanceof Error ? err.message : 'unknown error'}. No money was sent.`
        );
      }
      return;
    }

    if (tx.status === 'incomplete') return;

    if (CashOutService.isFinal(tx.status)) {
      stopPolling();
      setPhase(tx.status === 'completed' ? 'done' : 'failed');
      if (tx.status === 'completed') await HapticsService.notificationSuccess();
      else await HapticsService.notificationError();
    } else if (paymentPreparedRef.current) {
      setPhase('processing');
    }
    await announce(CashOutService.describeStatus(tx));
  }, [announce, preparePaymentToProvider, stopPolling]);

  const startPolling = useCallback(() => {
    stopPolling();
    pollTimer.current = setInterval(() => {
      void pollOnce();
    }, POLL_MS);
  }, [pollOnce, stopPolling]);

  // Check immediately when the user returns from the provider's form
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active' && sessionRef.current) void pollOnce();
    });
    return () => {
      sub.remove();
      stopPolling();
    };
  }, [pollOnce, stopPolling]);

  const handleStart = async () => {
    if (!publicKey) {
      await announce('You need a wallet before you can cash out. Say create a wallet to get started.');
      return;
    }
    const n = Number(amount);
    if (!Number.isFinite(n) || n < CashOutService.LIMITS.min || n > CashOutService.LIMITS.max) {
      await announce(
        `Please enter an amount between ${CashOutService.LIMITS.min} and ${CashOutService.LIMITS.max} ${assetCode}. That is the test provider's limit.`
      );
      return;
    }

    setPhase('starting');
    lastStatusRef.current = null;
    paymentPreparedRef.current = false;
    await HapticsService.impactMedium();
    await announce('Step 1. Confirm with your fingerprint or PIN to sign in to the cash-out provider.');

    try {
      const { anchor, session } = await CashOutService.startWithdrawal(publicKey, assetCode, amount);
      anchorRef.current = anchor;
      sessionRef.current = session;

      setPhase('in_form');
      await announce(
        'Signed in. Step 2. The provider form opens next. It is run by the provider, not SONORA, and may not work fully with your screen reader. Fill in your bank details, submit, then close the form. I will keep checking and tell you when it is ready.'
      );
      startPolling();
      await WebBrowser.openBrowserAsync(session.interactiveUrl);
      void pollOnce();
    } catch (err) {
      stopPolling();
      setPhase('failed');
      await HapticsService.notificationError();
      await announce(
        `Cash-out could not start: ${err instanceof Error ? err.message : 'unknown error'}. No money was sent.`
      );
    }
  };

  const handleReopenForm = async () => {
    if (!sessionRef.current) return;
    await WebBrowser.openBrowserAsync(sessionRef.current.interactiveUrl);
    void pollOnce();
  };

  const busy = phase === 'starting';
  const active = phase !== 'intro' && phase !== 'done' && phase !== 'failed';

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScreenReaderAnnouncement message={announcement} />
      <ScrollView contentContainerStyle={styles.container}>
        <ScreenHeader title="Cash out." showTestnet />
        <AccessibleText variant="body" style={styles.subtitle}>
          Send USDC or XLM to a provider who pays it into your bank account. This uses Stellar&apos;s test provider on Testnet, so no real money moves.
        </AccessibleText>

        <Card style={styles.card}>
          <AccessibleText variant="label" style={styles.cardTitle}>
            WHAT TO CASH OUT
          </AccessibleText>
          <View style={styles.row}>
            <AccessibleButton
              label="USDC"
              accessibilityHint="Cash out USDC"
              variant={assetCode === 'USDC' ? 'primary' : 'secondary'}
              onPress={() => setAssetCode('USDC')}
              disabled={active}
              style={styles.flexBtn}
            />
            <AccessibleButton
              label="XLM"
              accessibilityHint="Cash out XLM"
              variant={assetCode === 'XLM' ? 'primary' : 'secondary'}
              onPress={() => setAssetCode('XLM')}
              disabled={active}
              style={styles.flexBtn}
            />
          </View>
          <AccessibleText variant="label" style={styles.inputLabel}>
            AMOUNT ({CashOutService.LIMITS.min} to {CashOutService.LIMITS.max} {assetCode})
          </AccessibleText>
          <TextInput
            style={styles.input}
            value={amount}
            onChangeText={setAmount}
            keyboardType="decimal-pad"
            editable={!active}
            accessibilityLabel={`Amount to cash out, between ${CashOutService.LIMITS.min} and ${CashOutService.LIMITS.max} ${assetCode}`}
          />
        </Card>

        <Card style={styles.card}>
          <AccessibleText variant="label" style={styles.cardTitle}>
            STEPS
          </AccessibleText>
          {STEPS.map((step) => {
            const current = step.phase.includes(phase);
            return (
              <AccessibleText
                key={step.label}
                variant="body"
                style={[styles.step, current && styles.stepCurrent]}
                accessibilityLabel={`${step.label}${current ? ', current step' : ''}`}
              >
                {current ? '▶ ' : ''}
                {step.label}
              </AccessibleText>
            );
          })}
          {statusText ? (
            <AccessibleText variant="body" style={styles.status}>
              {statusText}
            </AccessibleText>
          ) : null}
        </Card>

        {phase === 'intro' || phase === 'failed' ? (
          <AccessibleButton
            label={phase === 'failed' ? 'Try Cash-Out Again' : 'Start Cash-Out'}
            accessibilityHint="Signs in to the provider with your fingerprint, then opens their bank details form"
            onPress={handleStart}
            loading={busy}
            style={styles.primaryBtn}
          />
        ) : null}

        {phase === 'in_form' ? (
          <AccessibleButton
            label="Reopen Provider Form"
            accessibilityHint="Opens the provider's bank details form again"
            variant="secondary"
            onPress={handleReopenForm}
            style={styles.primaryBtn}
          />
        ) : null}

        {phase === 'done' ? (
          <AccessibleButton
            label="Done"
            accessibilityHint="Returns to your wallet"
            onPress={() => router.replace('/wallet' as any)}
            style={styles.primaryBtn}
          />
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.milky,
  },
  container: {
    padding: spacing.lg,
    paddingBottom: spacing.xxl,
  },
  title: {
    marginBottom: spacing.sm,
  },
  subtitle: {
    marginBottom: spacing.lg,
  },
  card: {
    marginBottom: spacing.md,
  },
  cardTitle: {
    marginBottom: spacing.sm,
  },
  row: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  flexBtn: {
    flex: 1,
  },
  inputLabel: {
    marginTop: spacing.md,
    marginBottom: spacing.xs,
  },
  input: {
    minHeight: 56,
    borderWidth: 2,
    borderColor: colors.black,
    borderRadius: 12,
    backgroundColor: colors.white,
    paddingHorizontal: spacing.md,
    fontSize: 20,
    color: colors.black,
  },
  step: {
    marginBottom: spacing.sm,
  },
  stepCurrent: {
    fontWeight: '700',
  },
  status: {
    marginTop: spacing.sm,
    fontWeight: '600',
  },
  primaryBtn: {
    marginTop: spacing.md,
  },
});
