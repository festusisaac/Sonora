import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, StyleSheet, TextInput, View } from 'react-native';
import { Screen, ScreenHeader, SText, SectionLabel, Notice } from '../../src/components/sonora/Primitives';
import { Button } from '../../src/components/sonora/Button';
import { Icon } from '../../src/components/sonora/Icon';
import { router } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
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
  const currentIndex = STEPS.findIndex((s) => s.phase.includes(phase));

  return (
    <Screen
      footer={
        <View style={styles.footer}>
          {phase === 'intro' || phase === 'failed' ? (
            <Button
              label={phase === 'failed' ? 'Try cash-out again' : 'Start cash-out'}
              size="large"
              icon="fingerprint"
              loading={busy}
              accessibilityHint="Signs in to the provider with your fingerprint, then opens their bank details form"
              onPress={() => void handleStart()}
            />
          ) : null}
          {phase === 'in_form' ? (
            <Button label="Reopen provider form" variant="secondary" onPress={() => void handleReopenForm()} />
          ) : null}
          {phase === 'done' ? (
            <Button label="Back to wallet" size="large" onPress={() => router.replace('/wallet')} />
          ) : null}
        </View>
      }
    >
      <ScreenReaderAnnouncement message={announcement} />
      <ScreenHeader title="Cash out." showTestnet />
      <SText size={18} color={colors.textBody} lineHeight={27}>
        Send USDC or XLM to a provider who pays it into your bank account. This uses Stellar&apos;s test provider, so no real money moves.
      </SText>

      <View style={styles.card}>
        <SectionLabel>WHAT TO CASH OUT</SectionLabel>
        <View accessibilityRole="radiogroup" accessibilityLabel="Asset" style={styles.row10}>
          {(['USDC', 'XLM'] as const).map((code) => (
            <Button
              key={code}
              label={code}
              variant={assetCode === code ? 'dark' : 'secondary'}
              size="compact"
              disabled={active}
              accessibilityLabel={`${code}${assetCode === code ? ', selected' : ''}`}
              onPress={() => setAssetCode(code)}
              style={styles.flex}
            />
          ))}
        </View>
        <SText size={14} weight="600">
          Amount ({CashOutService.LIMITS.min} to {CashOutService.LIMITS.max} {assetCode})
        </SText>
        <TextInput
          style={styles.amount}
          value={amount}
          onChangeText={setAmount}
          keyboardType="decimal-pad"
          editable={!active}
          accessibilityLabel={`Amount to cash out, between ${CashOutService.LIMITS.min} and ${CashOutService.LIMITS.max} ${assetCode}`}
        />
      </View>

      <View accessibilityLabel="Cash-out progress" style={styles.card}>
        <SectionLabel>STEPS</SectionLabel>
        {STEPS.map((step, i) => {
          const done = phase === 'done' || (currentIndex > -1 && i < currentIndex);
          const current = i === currentIndex && phase !== 'done';
          return (
            <View
              key={step.label}
              accessible={true}
              accessibilityLabel={`${step.label.replace(/^\d\.\s*/, '')}: ${done ? 'done' : current ? 'in progress' : 'waiting'}`}
              style={styles.stepRow}
            >
              {done ? (
                <View style={styles.stepDone}>
                  <Icon name="check" size={16} color={colors.yellow} strokeWidth={3} />
                </View>
              ) : current ? (
                <View style={styles.stepNow}>
                  <View style={styles.stepNowDot} />
                </View>
              ) : (
                <View style={styles.stepWait} />
              )}
              <SText
                size={16}
                weight={current ? '700' : '400'}
                color={done || current ? colors.black : colors.secondary}
                lineHeight={22}
                style={styles.flex}
              >
                {step.label.replace(/^\d\.\s*/, '')}
              </SText>
            </View>
          );
        })}
      </View>

      {statusText ? (
        <Notice
          kind={phase === 'failed' ? 'danger' : phase === 'done' ? 'dashed' : 'dark'}
          icon={phase === 'failed' ? 'alert' : phase === 'done' ? 'check' : 'info'}
        >
          {statusText}
        </Notice>
      ) : null}

      <Notice kind="warning" icon="alert">
        The provider&apos;s form is run by them, not SONORA, and may not work fully with your screen reader. SONORA keeps checking and tells you when it is ready.
      </Notice>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  footer: { paddingHorizontal: 20, paddingBottom: 16, paddingTop: 8, gap: 10 },
  row10: { flexDirection: 'row', gap: 10 },
  card: {
    gap: 12,
    padding: 16,
    borderRadius: 20,
    backgroundColor: colors.white,
    borderWidth: 1.5,
    borderColor: colors.border,
  },
  amount: {
    minHeight: 64,
    borderRadius: 16,
    borderWidth: 2,
    borderColor: colors.black,
    backgroundColor: colors.white,
    paddingHorizontal: 14,
    fontSize: 28,
    color: colors.black,
    fontFamily: 'Inter_800ExtraBold',
  },
  stepRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  stepDone: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: colors.black,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepNow: {
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: 3,
    borderColor: colors.yellow,
    backgroundColor: colors.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepNowDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.black },
  stepWait: { width: 32, height: 32, borderRadius: 16, borderWidth: 2, borderStyle: 'dashed', borderColor: colors.disabled },
});
