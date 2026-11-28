import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import {
  Screen,
  BrandHeader,
  IconSquareButton,
  SText,
  SectionLabel,
  StatusPill,
  Notice,
  AddressDisplay,
  TestnetBadge,
} from '../../src/components/sonora/Primitives';
import { Button } from '../../src/components/sonora/Button';
import { Icon } from '../../src/components/sonora/Icon';
import { useTransactionSubmission } from '../../src/hooks/useTransactionSubmission';
import { useAccessibilityFocus } from '../../src/hooks/useAccessibilityFocus';
import { useTransactionStore } from '../../src/store/transactionStore';
import { useAIStore } from '../../src/store/aiStore';
import { SonoraAIOrchestrator } from '../../src/services/ai/SonoraAIOrchestrator';
import { ProactiveGuidance } from '../../src/services/ai/proactiveGuidance';
import { ReceiptService } from '../../src/services/receipts/receiptService';
import { ContactService } from '../../src/services/contacts/contactService';
import { StellarTransactionVerificationService } from '../../src/services/stellar/stellarTransactionVerificationService';
import { say } from '../../src/services/i18n/phrases';
import { HapticsService } from '../../src/services/device/haptics';
import { TTSService } from '../../src/services/speech/tts';
import { stroopsToDecimal } from '../../src/utils/stroop';
import { colors } from '../../src/theme/colors';

type Outcome =
  | { kind: 'success'; hash: string; ledger?: number }
  | { kind: 'unknown'; hash: string; detail: string }
  | { kind: 'failed'; detail: string };

const EXPLORER = 'https://stellar.expert/explorer/testnet/tx/';

function isCashOut(label?: string): boolean {
  return Boolean(label?.startsWith('Cash-out provider'));
}

export default function ConfirmScreen() {
  const { autoAuthorize } = useLocalSearchParams<{ autoAuthorize?: string }>();
  const { currentPreparedTransaction: tx } = useTransactionStore();
  const { executePayment, isProcessing, status } = useTransactionSubmission();
  const workflowStep = useAIStore((s) => s.workflowStep);

  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [showFull, setShowFull] = useState(false);
  const [savedContact, setSavedContact] = useState(false);
  const [checking, setChecking] = useState(false);
  const autoTriggeredRef = useRef(false);
  // Screen reader focus follows the payment: Review → Processing → Verified / Issue
  const phaseKey = outcome?.kind ?? (isProcessing ? 'processing' : 'review');
  const headingRef = useAccessibilityFocus(phaseKey);
  const prevStepRef = useRef(workflowStep);
  const readOnOpenRef = useRef(false);

  const feeDecimal = tx ? stroopsToDecimal(BigInt(tx.estimatedFeeStroops)) : '0';
  const totalDecimal = tx ? stroopsToDecimal(BigInt(tx.totalEstimatedDebitStroops)) : '0';
  const activeDraft = useAIStore.getState().activeDraft;
  const isFirstTimeRecipient = Boolean(
    tx && activeDraft?.isFirstTimeRecipient && activeDraft.transactionHash === tx.transactionHash
  );
  const recipientName =
    tx?.recipientLabel || (tx ? `address ending ${tx.destinationAddress.slice(-4)}` : '');

  useEffect(() => {
    if (!tx) return;
    ContactService.findByAddress(tx.destinationAddress)
      .then((c) => setSavedContact(Boolean(c)))
      .catch(() => {});
  }, [tx]);

  const leave = useCallback(() => {
    if (tx && isCashOut(tx.recipientLabel)) router.back();
    else router.dismissTo('/');
  }, [tx]);

  const summaryText = useCallback(() => {
    if (!tx) return '';
    const memo = tx.memo.type !== 'none' && tx.memo.value ? ` Memo: ${tx.memo.value}.` : '';
    const firstTime = isFirstTimeRecipient
      ? ' Caution: you have never paid this address before. Stellar payments cannot be reversed.'
      : '';
    return `Review your payment. ${ProactiveGuidance.formatExactAmountForSpeech(tx.amount, tx.asset.code)} to ${recipientName}. The address ends in ${ProactiveGuidance.formatAddressChecksumForSpeech(tx.destinationAddress)}. Network fee ${feeDecimal} XLM.${memo}${firstTime} To approve, double tap Approve, or say confirm payment, then use your fingerprint or PIN.`;
  }, [tx, isFirstTimeRecipient, recipientName, feeDecimal]);

  const readSummary = useCallback(async () => {
    setReading(true);
    try {
      await TTSService.speak(summaryText());
    } finally {
      setReading(false);
    }
  }, [summaryText]);

  // Read the summary on arrival from the Send form (the voice flow has already read it)
  useEffect(() => {
    if (readOnOpenRef.current || !tx || autoAuthorize === '1') return;
    if (useAIStore.getState().workflowStep === 'awaiting_review') {
      readOnOpenRef.current = true;
      return;
    }
    const timer = setTimeout(() => {
      readOnOpenRef.current = true;
      void readSummary();
    }, 300);
    return () => clearTimeout(timer);
  }, [tx, autoAuthorize, readSummary]);

  const approve = useCallback(async () => {
    if (!tx || isProcessing) return;
    setAuthError(null);
    await HapticsService.impactHeavy();

    try {
      const result = await executePayment(tx);
      if (result.status === 'successful') {
        await HapticsService.notificationSuccess();
        useAIStore.getState().setWorkflowStep('idle');
        useAIStore.getState().setActiveDraft(null);
        SonoraAIOrchestrator.getInstance().getContextManager().reset();
        ReceiptService.setLast({
          direction: 'outgoing',
          amount: tx.amount,
          assetCode: tx.asset.code,
          counterparty: tx.destinationAddress,
          counterpartyName: tx.recipientLabel,
          memo: tx.memo.type !== 'none' ? tx.memo.value : undefined,
          feeXlm: feeDecimal,
          ledger: result.ledger,
          transactionHash: result.transactionHash,
          createdAt: result.timestamp || new Date().toISOString(),
        });
        setOutcome({ kind: 'success', hash: result.transactionHash, ledger: result.ledger });
        await TTSService.speak(
          say('paymentSent', { amount: ProactiveGuidance.formatExactAmountForSpeech(tx.amount, tx.asset.code) })
        );
      } else if (result.status === 'pending') {
        await HapticsService.notificationWarning();
        setOutcome({
          kind: 'unknown',
          hash: result.transactionHash,
          detail: result.errorMessage || 'The network stopped responding while I was checking.',
        });
        await TTSService.speak(
          "I couldn't confirm your payment yet. It may or may not have completed. I will not send it again. Double tap Check status now in a moment."
        );
      } else {
        await HapticsService.notificationError();
        useAIStore.getState().setWorkflowStep('awaiting_review');
        const detail = result.errorMessage || 'Stellar rejected the payment.';
        setOutcome({ kind: 'failed', detail });
        await TTSService.speak(`Payment failed. ${detail} No money was sent.`);
      }
    } catch (err) {
      await HapticsService.notificationError();
      const msg = err instanceof Error ? err.message : 'Transaction failed.';
      // Rejected by the network after submission → failed screen; refused before → stay on review
      if (useTransactionStore.getState().submissionResult) {
        useAIStore.getState().setWorkflowStep('awaiting_review');
        setOutcome({ kind: 'failed', detail: msg });
        await TTSService.speak(`Payment failed. ${msg} No money was sent.`);
      } else {
        useAIStore.getState().setWorkflowStep('awaiting_review');
        setAuthError(msg);
        await TTSService.speak(`${msg} No money was sent. You can try again, or say cancel.`);
      }
    }
  }, [tx, isProcessing, executePayment, feeDecimal]);

  // "confirm payment" by voice: from another screen (autoAuthorize) or said right here
  useEffect(() => {
    if (autoAuthorize === '1' && tx && !autoTriggeredRef.current && !isProcessing && !outcome) {
      autoTriggeredRef.current = true;
      void approve();
    }
  }, [autoAuthorize, tx, isProcessing, outcome, approve]);

  useEffect(() => {
    const prev = prevStepRef.current;
    prevStepRef.current = workflowStep;
    if (
      workflowStep === 'awaiting_authorization' &&
      prev !== 'awaiting_authorization' &&
      tx &&
      !isProcessing &&
      !outcome
    ) {
      void approve();
    }
  }, [workflowStep, tx, isProcessing, outcome, approve]);

  const cancelPayment = async () => {
    await SonoraAIOrchestrator.getInstance().cancelActiveWorkflow();
    leave();
  };

  const checkStatus = async (hash: string) => {
    setChecking(true);
    try {
      const v = await StellarTransactionVerificationService.verifyTransaction(hash);
      if (v.status === 'successful') {
        await HapticsService.notificationSuccess();
        setOutcome({ kind: 'success', hash, ledger: v.ledger });
        await TTSService.speak('Good news. Your payment is verified on the Stellar network.');
      } else if (v.status === 'failed') {
        await HapticsService.notificationError();
        setOutcome({ kind: 'failed', detail: v.errorMessage || 'The payment failed on the network.' });
        await TTSService.speak('The payment failed on the network. No money was sent.');
      } else {
        await TTSService.speak('Still not confirmed. I will not send it again. Try again in a minute.');
      }
    } finally {
      setChecking(false);
    }
  };

  const speakFullAddress = async () => {
    if (!tx) return;
    setShowFull(true);
    const groups = (tx.destinationAddress.match(/.{1,4}/g) ?? []).map((g) => g.split('').join(' '));
    await TTSService.speak(`Full address, in groups of four. ${groups.join('. ')}.`);
  };

  /* ------------------------------ empty ------------------------------ */
  if (!tx) {
    return (
      <Screen>
        <BrandHeader size={18} />
        <SText size={28} weight="800" accessibilityRole="header" ref={headingRef}>
          No payment to review.
        </SText>
        <SText size={18} color={colors.textBody}>
          Ask SONORA to send money, or fill in the Send form.
        </SText>
        <Button label="Back to SONORA" size="large" onPress={() => router.dismissTo('/')} />
      </Screen>
    );
  }

  /* ---------------------------- processing --------------------------- */
  if (isProcessing && !outcome) {
    const signed = ['signed', 'submitting', 'pending_verification'].includes(status);
    const submitted = status === 'pending_verification';
    const steps: { label: string; done: boolean; current: boolean }[] = [
      { label: 'Approved by you', done: status !== 'signing', current: status === 'signing' },
      { label: 'Signed on this phone', done: signed, current: false },
      { label: 'Submitted to Stellar', done: submitted, current: status === 'submitting' },
      { label: 'Verifying on the network', done: false, current: submitted },
      { label: 'Verified', done: false, current: false },
    ];
    return (
      <Screen scroll={false} contentStyle={styles.gap24}>
        <BrandHeader size={18} />
        <View style={styles.centerCol}>
          <ProcessingOrb />
          <SText size={28} weight="800" center accessibilityRole="header" ref={headingRef}>
            Processing your payment.
          </SText>
          <SText size={18} color={colors.textBody} center lineHeight={26} accessibilityLiveRegion="polite">
            {status === 'signing'
              ? 'Confirm with your fingerprint or PIN.'
              : "Submitted. I'm checking with Stellar — I'll tell you as soon as it's verified."}
          </SText>
        </View>
        <View accessibilityLabel="Payment progress" style={styles.stepsCard}>
          {steps.map((s) => (
            <View
              key={s.label}
              accessible={true}
              accessibilityLabel={`${s.label}: ${s.done ? 'done' : s.current ? 'in progress' : 'waiting'}`}
              style={styles.stepRow}
            >
              {s.done ? (
                <View style={styles.stepDone}>
                  <Icon name="check" size={16} color={colors.yellow} strokeWidth={3} />
                </View>
              ) : s.current ? (
                <View style={styles.stepNow}>
                  <View style={styles.stepNowDot} />
                </View>
              ) : (
                <View style={styles.stepWait} />
              )}
              <SText
                size={17}
                weight={s.current ? '700' : '400'}
                color={s.done || s.current ? colors.black : colors.secondary}
                style={styles.flex}
              >
                {s.label}
              </SText>
              <SText size={13} weight={s.current ? '700' : '400'} color={s.current ? colors.black : colors.secondary}>
                {s.done ? 'Done' : s.current ? 'Now' : 'Waiting'}
              </SText>
            </View>
          ))}
        </View>
        <View style={styles.flex} />
        <Notice icon="info">
          {ProactiveGuidance.formatExactAmountForSpeech(tx.amount, tx.asset.code).replace(' point ', '.')} to {recipientName}. Not confirmed yet — please don&apos;t retry; I&apos;ll never resubmit without checking first.
        </Notice>
      </Screen>
    );
  }

  /* ----------------------------- success ----------------------------- */
  if (outcome?.kind === 'success') {
    const amountText = `${tx.amount} ${tx.asset.code}`;
    return (
      <Screen contentStyle={styles.gap22}>
        <BrandHeader size={18} />
        <View style={styles.centerCol}>
          <View style={styles.successHalo}>
            <View style={styles.successOrb}>
              <Icon name="check" size={60} strokeWidth={3} />
            </View>
          </View>
          <StatusPill kind="verified" label="Verified on Stellar Testnet" style={styles.selfCenter} />
          <SText size={30} weight="800" center accessibilityRole="header" ref={headingRef}>
            Payment successful.
          </SText>
          <SText size={17} color={colors.textBody} center lineHeight={24}>
            Your payment of {amountText} to {recipientName} has been verified on the network.
          </SText>
        </View>
        <View accessibilityLabel="Receipt" style={styles.receipt}>
          <ReceiptRow label="Sent" value={amountText} />
          <ReceiptRow label="To" value={`${tx.recipientLabel ?? 'Address'} · ${tx.destinationAddress.slice(-4)}`} />
          <ReceiptRow label="Fee paid" value={`${feeDecimal} XLM`} />
          <ReceiptRow label="Reference" value={`${outcome.hash.slice(0, 8)} …`} mono last />
        </View>
        <Button label="Back to SONORA" size="large" onPress={leave} />
        <View style={styles.row10}>
          <Button
            label="View details"
            variant="secondary"
            accessibilityHint="Opens the public Stellar explorer page for this payment"
            onPress={() => void WebBrowser.openBrowserAsync(`${EXPLORER}${outcome.hash}`)}
            style={styles.flex}
          />
          <Button
            label="Share reference"
            variant="secondary"
            accessibilityHint="Shares a text receipt by WhatsApp, messages or email"
            onPress={() => {
              const r = ReceiptService.getLast();
              if (r) void ReceiptService.share(r);
            }}
            style={styles.flex}
          />
        </View>
      </Screen>
    );
  }

  /* -------------------------- unknown / failed ------------------------ */
  if (outcome?.kind === 'unknown' || outcome?.kind === 'failed') {
    const unknown = outcome.kind === 'unknown';
    return (
      <Screen contentStyle={styles.gap16}>
        <BrandHeader
          size={18}
          right={<StatusPill kind={unknown ? 'unknown' : 'failed'} label={unknown ? 'Status unknown' : 'Failed'} />}
        />
        <SText size={28} weight="800" lineHeight={32} accessibilityRole="header" ref={headingRef}>
          {unknown ? "I couldn't confirm your payment yet." : 'Your payment did not go through.'}
        </SText>
        <View style={styles.receipt}>
          <ExplainRow
            label="WHAT HAPPENED"
            text={
              unknown
                ? `The network stopped responding while I was checking your ${tx.amount} ${tx.asset.code} payment to ${recipientName}.`
                : outcome.detail
            }
          />
          <ExplainRow
            label="DID MONEY MOVE?"
            text={unknown ? 'Not confirmed. It may or may not have completed.' : 'No. Nothing was sent.'}
            strong
          />
          <ExplainRow
            label="WHAT HAPPENS NEXT"
            text={
              unknown
                ? "I'll keep checking the original transaction. I won't send it again."
                : 'Ask SONORA to send it again when you are ready. It will be prepared fresh for your review.'
            }
            last
          />
        </View>
        {unknown ? (
          <>
            <Button
              label="Check status now"
              size="large"
              loading={checking}
              onPress={() => void checkStatus(outcome.hash)}
            />
            <Button label="Back to SONORA" variant="secondary" onPress={leave} />
          </>
        ) : (
          <Button label="Back to SONORA" size="large" onPress={leave} />
        )}
      </Screen>
    );
  }

  /* ------------------------------ review ----------------------------- */
  return (
    <Screen
      contentStyle={styles.gap14}
      footer={
        <View style={styles.footer}>
          <Button
            label={`Approve ${tx.amount} ${tx.asset.code} to ${tx.recipientLabel ?? `…${tx.destinationAddress.slice(-4)}`}`}
            size="large"
            icon="fingerprint"
            accessibilityHint="Asks for your fingerprint or device PIN, then sends the payment"
            onPress={() => void approve()}
          />
          <Button
            label="Cancel payment"
            variant="danger"
            accessibilityHint="Cancels this payment. Nothing is sent."
            onPress={() => void cancelPayment()}
          />
        </View>
      }
    >
      <View style={styles.reviewTop}>
        <IconSquareButton icon="chevronLeft" label="Back to conversation" onPress={() => router.back()} />
        <StatusPill kind="awaiting" label="Awaiting your approval" />
        <TestnetBadge />
      </View>

      <SText size={28} weight="800" accessibilityRole="header" ref={headingRef}>
        Review your payment.
      </SText>

      <View style={styles.readBanner}>
        <View style={styles.miniBars} accessibilityElementsHidden importantForAccessibility="no">
          {[10, 18, 13, 8].map((h, i) => (
            <View key={i} style={[styles.miniBar, { height: h }]} />
          ))}
        </View>
        <SText size={14} color={colors.white} style={styles.flex}>
          {reading ? 'Reading the summary aloud…' : 'Tap Repeat to hear the summary again.'}
        </SText>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Repeat payment summary"
          onPress={() => void readSummary()}
          style={styles.repeatBtn}
        >
          <SText size={14} weight="600" color={colors.white}>
            Repeat
          </SText>
        </Pressable>
      </View>

      {authError ? (
        <Notice kind="danger" icon="alert" title="Not approved.">
          {authError} No money was sent.
        </Notice>
      ) : null}

      {isFirstTimeRecipient ? (
        <Notice kind="warning" icon="alert" title="New recipient.">
          You have never sent money to this address. Check the last characters with them.
        </Notice>
      ) : null}

      <View accessibilityLabel="Recipient" style={styles.card}>
        <SectionLabel>TO</SectionLabel>
        <View style={styles.rowBetween}>
          <SText size={22} weight="700" style={styles.flex}>
            {tx.recipientLabel ?? 'Stellar address'}
          </SText>
          {savedContact ? (
            <View style={styles.savedPill}>
              <SText size={13} weight="600">
                Saved contact
              </SText>
            </View>
          ) : null}
        </View>
        <AddressDisplay address={tx.destinationAddress} full={showFull} />
        <Pressable
          accessibilityRole="button"
          accessibilityHint="Shows the whole address and reads it aloud in groups of four"
          onPress={() => void speakFullAddress()}
          style={styles.linkBtn}
        >
          <SText size={14} weight="600" style={styles.underline}>
            Show or read full address
          </SText>
        </Pressable>
      </View>

      <View accessibilityLabel="Amount and fees" style={styles.card}>
        <SectionLabel>AMOUNT</SectionLabel>
        <SText size={44} weight="800" lineHeight={48} tracking={-0.8}>
          {tx.amount} <SText size={24} weight="800">{tx.asset.code}</SText>
        </SText>
        <View style={styles.divider} />
        <View style={styles.rowBetween}>
          <SText size={16} color={colors.textBody}>
            Network fee (estimated)
          </SText>
          <SText size={16} weight="700">
            {feeDecimal} XLM
          </SText>
        </View>
        <View style={styles.rowBetween}>
          <SText size={17} weight="600">
            Total debit
          </SText>
          <SText size={17} weight="700">
            {tx.asset.isNative ? `${totalDecimal} XLM` : `${tx.amount} ${tx.asset.code} + ${feeDecimal} XLM`}
          </SText>
        </View>
        {tx.memo.type !== 'none' && tx.memo.value ? (
          <View style={styles.rowBetween}>
            <SText size={16} color={colors.textBody}>
              Memo
            </SText>
            <SText size={16} weight="700">
              {tx.memo.value}
            </SText>
          </View>
        ) : null}
        <View style={styles.rowBetween}>
          <SText size={16} color={colors.textBody}>
            Network
          </SText>
          <SText size={16} weight="700">
            Stellar Testnet
          </SText>
        </View>
      </View>

      <SText size={14} color={colors.textBody} lineHeight={20}>
        SONORA can&apos;t approve for you. If anything changes, this approval is cancelled and you review again.
      </SText>
    </Screen>
  );
}

const ProcessingOrb: React.FC = () => (
  <View accessibilityElementsHidden importantForAccessibility="no" style={styles.procWrap}>
    <View style={styles.procRing} />
    <View style={styles.procOrb}>
      <View style={styles.procDot} />
      <View style={[styles.procDot, { opacity: 0.6 }]} />
      <View style={[styles.procDot, { opacity: 0.3 }]} />
    </View>
  </View>
);

const ReceiptRow: React.FC<{ label: string; value: string; mono?: boolean; last?: boolean }> = ({
  label,
  value,
  mono,
  last,
}) => (
  <View accessible={true} accessibilityLabel={`${label}: ${value}`} style={[styles.receiptRow, last ? null : styles.rowRule]}>
    <SText size={15} color={colors.textBody}>
      {label}
    </SText>
    <SText size={16} weight="700" mono={mono}>
      {value}
    </SText>
  </View>
);

const ExplainRow: React.FC<{ label: string; text: string; strong?: boolean; last?: boolean }> = ({
  label,
  text,
  strong,
  last,
}) => (
  <View accessible={true} style={[styles.explainRow, last ? null : styles.rowRule]}>
    <SectionLabel>{label}</SectionLabel>
    <SText size={17} weight={strong ? '600' : '400'} lineHeight={24}>
      {text}
    </SText>
  </View>
);

const styles = StyleSheet.create({
  flex: { flex: 1 },
  gap14: { gap: 14 },
  gap16: { gap: 16 },
  gap22: { gap: 22 },
  gap24: { gap: 24 },
  row10: { flexDirection: 'row', gap: 10 },
  selfCenter: { alignSelf: 'center' },
  centerCol: { alignItems: 'center', gap: 14, paddingTop: 8 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  reviewTop: { minHeight: 56, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  readBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
    paddingLeft: 14,
    paddingRight: 10,
    borderRadius: 16,
    backgroundColor: colors.black,
  },
  miniBars: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  miniBar: { width: 3, borderRadius: 2, backgroundColor: colors.yellow },
  repeatBtn: {
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: colors.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  card: {
    padding: 16,
    borderRadius: 20,
    backgroundColor: colors.white,
    borderWidth: 1.5,
    borderColor: colors.border,
    gap: 10,
  },
  savedPill: { paddingVertical: 4, paddingHorizontal: 10, borderRadius: 999, borderWidth: 1.5, borderColor: colors.black },
  linkBtn: { alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center' },
  underline: { textDecorationLine: 'underline' },
  divider: { height: 1.5, backgroundColor: colors.border },
  footer: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 16, gap: 10 },
  procWrap: { width: 128, height: 128, alignItems: 'center', justifyContent: 'center' },
  procRing: {
    position: 'absolute',
    width: 128,
    height: 128,
    borderRadius: 64,
    borderWidth: 5,
    borderColor: colors.border,
    borderTopColor: colors.black,
  },
  procOrb: {
    width: 92,
    height: 92,
    borderRadius: 46,
    backgroundColor: colors.black,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  procDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.yellow },
  stepsCard: {
    padding: 18,
    borderRadius: 22,
    backgroundColor: colors.white,
    borderWidth: 1.5,
    borderColor: colors.border,
    gap: 14,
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
  successHalo: {
    padding: 12,
    borderRadius: 999,
    backgroundColor: colors.white,
    borderWidth: 1.5,
    borderColor: colors.border,
  },
  successOrb: {
    width: 132,
    height: 132,
    borderRadius: 66,
    backgroundColor: colors.yellow,
    borderWidth: 3,
    borderColor: colors.black,
    alignItems: 'center',
    justifyContent: 'center',
  },
  receipt: {
    paddingVertical: 4,
    paddingHorizontal: 18,
    borderRadius: 22,
    backgroundColor: colors.white,
    borderWidth: 1.5,
    borderColor: colors.border,
  },
  receiptRow: { minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  rowRule: { borderBottomWidth: 1.5, borderBottomColor: colors.border },
  explainRow: { paddingVertical: 14, gap: 4 },
});
