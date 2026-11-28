import React, { useEffect, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { VoiceOrb, OrbState } from '../src/components/assistant/VoiceOrb';
import {
  BrandHeader,
  BottomTabBar,
  IconSquareButton,
  SectionLabel,
  SText,
} from '../src/components/sonora/Primitives';
import { Button } from '../src/components/sonora/Button';
import { Icon, IconName } from '../src/components/sonora/Icon';
import { useSonoraAssistant } from '../src/hooks/useSonoraAssistant';
import { useWalletStore } from '../src/store/walletStore';
import { useAIStore } from '../src/store/aiStore';
import { useAppLockStore } from '../src/store/appLockStore';
import { fetchStellarAccount } from '../src/services/stellar/account';
import { StellarPaymentWatcher } from '../src/services/stellar/stellarPaymentWatcher';
import { TTSService } from '../src/services/speech/tts';
import { VoiceLoop } from '../src/services/speech/voiceLoop';
import { ProactiveGuidance } from '../src/services/ai/proactiveGuidance';
import { HapticsService } from '../src/services/device/haptics';
import { ContactService } from '../src/services/contacts/contactService';
import { ScreenReaderService } from '../src/services/accessibility/screenReader';
import { VoicePrefs } from '../src/services/preferences/voicePreferences';
import { say } from '../src/services/i18n/phrases';
import { colors } from '../src/theme/colors';

type StateLook = { label: string; caption: string; pillBg: string; pillFg: string; micText: string; micLabel: string };

type DisplayState = 'idle' | 'listening' | 'thinking' | 'speaking' | 'offline' | 'paused' | 'unavailable';

const STATE_LOOK: Record<DisplayState, StateLook> = {
  idle: {
    label: 'Ready',
    caption: "Hi, I'm here. What would you like to do?",
    pillBg: colors.white,
    pillFg: colors.black,
    micText: 'Talk',
    micLabel: 'Start talking',
  },
  listening: {
    label: 'Listening',
    caption: "I'm listening.",
    pillBg: colors.yellow,
    pillFg: colors.black,
    micText: 'Listening',
    micLabel: 'Stop listening',
  },
  thinking: {
    label: 'Thinking',
    caption: 'Let me check that for you.',
    pillBg: colors.black,
    pillFg: colors.yellow,
    micText: 'Wait',
    micLabel: 'Cancel request',
  },
  speaking: {
    label: 'Speaking',
    caption: 'Tap Stop to interrupt me.',
    pillBg: colors.black,
    pillFg: colors.white,
    micText: 'Interrupt',
    micLabel: 'Interrupt and talk',
  },
  offline: {
    label: 'Offline',
    caption: "I can't reach the network. Stop, repeat and cancel still work.",
    pillBg: colors.dangerBackground,
    pillFg: colors.danger,
    micText: 'Talk',
    micLabel: 'Start talking, basic commands only',
  },
  paused: {
    label: 'Mic off',
    caption: "I've stopped listening. Tap Talk when you're ready.",
    pillBg: colors.white,
    pillFg: colors.secondary,
    micText: 'Talk',
    micLabel: 'Turn the microphone back on',
  },
  unavailable: {
    label: 'Mic unavailable',
    caption: 'I need microphone access to hear you. You can type instead.',
    pillBg: colors.dangerBackground,
    pillFg: colors.danger,
    micText: 'Try again',
    micLabel: 'Try the microphone again',
  },
};

const THINKING_TICK_MS = 1500;
const THINKING_SPEAK_AFTER_MS = 3500;

const RoundControl: React.FC<{ icon: IconName; text: string; label: string; onPress: () => void }> = ({
  icon,
  text,
  label,
  onPress,
}) => (
  <View style={styles.controlCol}>
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [styles.roundBtn, pressed ? styles.pressed : null]}
    >
      <Icon name={icon} size={22} />
    </Pressable>
    <SText size={13} weight="600" accessibilityElementsHidden importantForAccessibility="no">
      {text}
    </SText>
  </View>
);

const DraftChip: React.FC<{ label: string; value?: string }> = ({ label, value }) => {
  const known = Boolean(value);
  return (
    <View
      accessible={true}
      accessibilityLabel={known ? `${label}: ${value}` : `${label}: still needed`}
      style={[styles.chip, known ? null : styles.chipMissing]}
    >
      <View style={styles.chipLabel}>
        {known ? <Icon name="check" size={13} color={colors.success} strokeWidth={3} /> : null}
        <SText size={12} weight={known ? '600' : '700'} color={known ? colors.success : colors.black}>
          {known ? label : `? ${label}`}
        </SText>
      </View>
      <SText size={17} weight="700" numberOfLines={1}>
        {value || '…'}
      </SText>
    </View>
  );
};

export default function HomeScreen() {
  const {
    assistantState,
    workflowStep,
    activeDraft,
    lastSpokenMessage,
    messages,
    suggestedQuickReplies,
    startListening,
    stopListening,
    stopSpeaking,
    repeatLastResponse,
    cancelWorkflow,
    processUserInput,
  } = useSonoraAssistant();

  const { publicKey, setBalances, isHydrated } = useWalletStore();
  const micStatus = useAIStore((s) => s.micStatus);
  const micPaused = useAIStore((s) => s.micPaused);
  const isOffline = useAIStore((s) => s.isOffline);
  const lockDecided = useAppLockStore((s) => s.decided);
  const locked = useAppLockStore((s) => s.locked);

  const [typing, setTyping] = useState(false);
  const [typed, setTyped] = useState('');
  const hasGreetedRef = useRef(false);
  const reviewedHashRef = useRef<string | null>(null);
  const startListeningRef = useRef(startListening);
  useEffect(() => {
    startListeningRef.current = startListening;
  }, [startListening]);

  // Background balance sync + live incoming-payment voice alerts.
  // The VoiceLoop pauses the microphone while an alert is spoken.
  useEffect(() => {
    if (!publicKey) return;

    fetchStellarAccount(publicKey)
      .then((res) => setBalances(res.balances))
      .catch(() => {});

    const watcher = new StellarPaymentWatcher();
    watcher.start(publicKey, async (payment) => {
      await HapticsService.notificationSuccess();
      fetchStellarAccount(publicKey)
        .then((res) => setBalances(res.balances))
        .catch(() => {});

      const amountSpeech = ProactiveGuidance.formatAmountForSpeech(payment.amount, payment.assetCode || 'XLM');
      let fromSpeech = '';
      let saveHint = '';
      try {
        const sender = await ContactService.findByAddress(payment.counterparty);
        if (sender) {
          fromSpeech = ` from ${sender.name}`;
        } else if (payment.counterparty) {
          fromSpeech = ` from an address ending in ${ProactiveGuidance.formatAddressChecksumForSpeech(payment.counterparty, 4)}`;
          saveHint = say('saveSenderHint');
        }
      } catch {
        // contact lookup is best-effort
      }
      const full = say('paymentReceived', { amount: amountSpeech, from: fromSpeech, hint: saveHint });
      if (VoicePrefs.get().speakMoney === 'always') {
        await TTSService.speak(full).catch(() => {});
      } else {
        // Privacy: announce the arrival, keep the amount on screen only
        useAIStore.getState().setLastSpokenMessage(full);
        await TTSService.speak(`Payment received${fromSpeech}. The amount is on your screen.`).catch(() => {});
      }
    });

    return () => watcher.stop();
  }, [publicKey, setBalances]);

  // First launch: greet (after unlock), or start onboarding when there is no wallet
  useEffect(() => {
    if (hasGreetedRef.current) return;
    if (!isHydrated || !lockDecided || locked) return;
    hasGreetedRef.current = true;

    if (!useWalletStore.getState().publicKey) {
      router.push('/onboarding');
      return;
    }

    let mounted = true;
    const timer = setTimeout(async () => {
      if (!mounted) return;
      const pushToTalk = ScreenReaderService.isEnabled() || !VoicePrefs.get().continuousListening;
      const howToTalk = pushToTalk ? say('howToTalkTap') : say('howToTalkListening');
      await TTSService.speak(say('welcomeBack', { howToTalk })).catch(() => {});
      if (mounted && !pushToTalk) startListeningRef.current().catch(() => {});
    }, 500);
    return () => {
      mounted = false;
      clearTimeout(timer);
    };
  }, [isHydrated, lockDecided, locked]);

  // Never silent while thinking: a soft tick, then a spoken "one moment" if it is slow
  useEffect(() => {
    if (assistantState !== 'thinking') return;
    const tick = setInterval(() => void HapticsService.selection(), THINKING_TICK_MS);
    const slow = setTimeout(() => {
      if (useAIStore.getState().assistantState === 'thinking') {
        void TTSService.speak("One moment, I'm still working on it.").catch(() => {});
      }
    }, THINKING_SPEAK_AFTER_MS);
    return () => {
      clearInterval(tick);
      clearTimeout(slow);
    };
  }, [assistantState]);

  // Mic unavailable: say so once and open the typing box
  const announcedMicRef = useRef(false);
  useEffect(() => {
    if (micStatus !== 'unavailable') {
      announcedMicRef.current = false;
      return;
    }
    if (announcedMicRef.current) return;
    announcedMicRef.current = true;
    void TTSService.speak(STATE_LOOK.unavailable.caption).catch(() => {});
    const t = setTimeout(() => setTyping(true), 300);
    return () => clearTimeout(t);
  }, [micStatus]);

  // Network lost / back: spoken once per change
  const wasOfflineRef = useRef(isOffline);
  useEffect(() => {
    if (wasOfflineRef.current === isOffline) return;
    wasOfflineRef.current = isOffline;
    void TTSService.speak(
      isOffline ? STATE_LOOK.offline.caption : "I'm back online."
    ).catch(() => {});
  }, [isOffline]);

  // A prepared payment opens the full-screen review (once per draft)
  useEffect(() => {
    const hash = activeDraft?.transactionHash;
    if (workflowStep === 'awaiting_review' && hash && reviewedHashRef.current !== hash) {
      reviewedHashRef.current = hash;
      void HapticsService.needsApproval();
      router.push('/send/confirm');
    }
  }, [workflowStep, activeDraft]);

  // Mic problems and connectivity override the resting state (shape + word + caption)
  const displayState: DisplayState =
    micStatus === 'unavailable' && assistantState !== 'speaking'
      ? 'unavailable'
      : assistantState === 'idle' && isOffline
        ? 'offline'
        : assistantState === 'idle' && micPaused
          ? 'paused'
          : assistantState;
  const orbState: OrbState = displayState;
  const look = STATE_LOOK[displayState];
  const pushToTalk = ScreenReaderService.isEnabled() || !VoicePrefs.get().continuousListening;
  const caption =
    displayState === 'idle' && pushToTalk ? 'Tap Talk whenever you want to speak.' : look.caption;
  const listening = assistantState === 'listening';
  const speaking = assistantState === 'speaking';

  const lastUser = [...messages].reverse().find((m) => m.role === 'user')?.content;
  const inDraft =
    workflowStep === 'collecting_payment_details' || workflowStep === 'disambiguating_recipient';
  const candidates = activeDraft?.disambiguationCandidates || [];
  const replies = suggestedQuickReplies.slice(0, 4);

  const handleMic = async () => {
    if (speaking) {
      await stopSpeaking();
      await startListening();
      return;
    }
    if (listening) await stopListening();
    else await startListening();
  };

  const submitTyped = async () => {
    const text = typed.trim();
    if (!text) return;
    setTyped('');
    setTyping(false);
    await processUserInput(text);
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
      <Pressable style={styles.flex} onLongPress={handleMic} delayLongPress={450} accessible={false}>
        <View style={styles.header}>
          <BrandHeader
            right={
              inDraft ? (
                <Button
                  label="Cancel"
                  variant="danger"
                  size="compact"
                  accessibilityLabel="Cancel payment and return"
                  onPress={() => void cancelWorkflow()}
                  style={styles.headerCancel}
                />
              ) : (
                <IconSquareButton icon="settings" label="Settings" onPress={() => router.push('/settings')} />
              )
            }
          />
        </View>

        <ScrollView
          style={styles.flex}
          contentContainerStyle={styles.middle}
          keyboardShouldPersistTaps="handled"
        >
        {/* Payment draft (20 · Send — resolve recipient) */}
        {inDraft ? (
          <View accessible={true} accessibilityLabel="Draft payment, not sent" style={styles.draftCard}>
            <SectionLabel>DRAFT PAYMENT · NOT SENT</SectionLabel>
            <View style={styles.chipRow}>
              <DraftChip label="Amount" value={activeDraft?.amount} />
              <DraftChip label="Asset" value={activeDraft?.asset} />
              <DraftChip
                label="To"
                value={activeDraft?.recipientName || (activeDraft?.recipient ? `…${activeDraft.recipient.slice(-4)}` : undefined)}
              />
            </View>
          </View>
        ) : null}

        {/* Orb + state */}
        <View style={[styles.orbSection, inDraft ? styles.orbCompact : null]}>
          {!inDraft ? <VoiceOrb state={orbState} /> : null}
          <View style={styles.stateCol}>
            <View
              accessible={true}
              accessibilityLiveRegion="polite"
              accessibilityLabel={`${look.label}. ${caption}`}
              style={[
                styles.statePill,
                { backgroundColor: look.pillBg, borderColor: look.pillBg === colors.white ? colors.border : look.pillBg },
              ]}
            >
              <View style={[styles.stateDot, { backgroundColor: look.pillFg }]} />
              <SText size={14} weight="700" color={look.pillFg}>
                {look.label}
              </SText>
            </View>
            <SText size={18} weight="500" center lineHeight={25} accessibilityElementsHidden importantForAccessibility="no">
              {caption}
            </SText>
          </View>
        </View>

        {/* Conversation — hidden from TalkBack while SONORA speaks (no double voice) */}
        {lastSpokenMessage || lastUser ? (
          <View
            accessibilityLabel="Conversation"
            importantForAccessibility={speaking ? 'no-hide-descendants' : 'auto'}
            accessibilityElementsHidden={speaking}
            style={styles.convoCard}
          >
            {lastUser ? (
              <View style={styles.turn}>
                <SectionLabel>YOU</SectionLabel>
                <SText size={16}>{lastUser}</SText>
              </View>
            ) : null}
            {lastSpokenMessage ? (
              <View style={styles.turn}>
                <SectionLabel>SONORA</SectionLabel>
                <SText size={inDraft ? 20 : 18} weight="600" lineHeight={inDraft ? 27 : 25} numberOfLines={6}>
                  {lastSpokenMessage}
                </SText>
              </View>
            ) : null}

            {workflowStep === 'disambiguating_recipient' && candidates.length ? (
              <View accessibilityLabel="Choose a recipient" style={styles.candidates}>
                {candidates.map((c) => (
                  <Pressable
                    key={c.id}
                    accessibilityRole="button"
                    accessibilityLabel={`Option ${c.index}: ${c.name}, address ending in ${c.address.slice(-4).split('').join(', ')}`}
                    onPress={() => void processUserInput(`option ${c.index}`)}
                    style={({ pressed }) => [styles.candidate, pressed ? styles.pressed : null]}
                  >
                    <View style={styles.candidateNum}>
                      <SText size={15} weight="800" color={colors.yellow}>
                        {c.index}
                      </SText>
                    </View>
                    <View style={styles.flex}>
                      <SText size={18} weight="700">
                        {c.name}
                      </SText>
                      <SText size={14} color={colors.secondary}>
                        Address ends {c.address.slice(-4)}
                      </SText>
                    </View>
                    <Icon name="chevronRight" size={22} />
                  </Pressable>
                ))}
                <SText size={15} color={colors.secondary}>
                  Say &quot;option 1&quot;, a name, or &quot;cancel&quot;.
                </SText>
              </View>
            ) : replies.length ? (
              <View style={styles.replyGrid}>
                {replies.map((r, i) => (
                  <Pressable
                    key={r}
                    accessibilityRole="button"
                    accessibilityLabel={r}
                    accessibilityHint="Sends this to SONORA"
                    onPress={() => void processUserInput(r)}
                    style={({ pressed }) => [styles.reply, i === 0 ? styles.replyPrimary : null, pressed ? styles.pressed : null]}
                  >
                    <SText size={15} weight="600" color={i === 0 ? colors.white : colors.black} center>
                      {r}
                    </SText>
                  </Pressable>
                ))}
              </View>
            ) : null}
          </View>
        ) : null}

        </ScrollView>

        {/* Voice controls */}
        <View accessibilityLabel="Voice controls" style={styles.controls}>
          <RoundControl icon="repeat" text="Repeat" label="Repeat last response" onPress={() => void repeatLastResponse()} />
          <View style={styles.micCol}>
            <View style={[styles.micHalo, listening ? styles.micHaloOn : null]}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={look.micLabel}
                accessibilityState={{ selected: listening }}
                onPress={() => void handleMic()}
                style={[styles.mic, { backgroundColor: listening ? colors.yellow : colors.black }]}
              >
                <Icon name="mic" size={34} color={listening ? colors.black : colors.yellow} />
              </Pressable>
            </View>
            <SText size={13} weight="700" accessibilityElementsHidden importantForAccessibility="no">
              {look.micText}
            </SText>
          </View>
          {speaking ? (
            <RoundControl icon="stop" text="Stop" label="Stop speaking" onPress={() => void stopSpeaking()} />
          ) : (
            <RoundControl
              icon="keyboard"
              text="Type"
              label="Type instead of speaking"
              onPress={() => {
                void VoiceLoop.stop();
                setTyping(true);
              }}
            />
          )}
        </View>
      </Pressable>

      <BottomTabBar />

      {/* Type instead of speaking */}
      <Modal visible={typing} transparent animationType="slide" onRequestClose={() => setTyping(false)}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.modalWrap}>
          <View style={styles.sheet} accessibilityViewIsModal>
            <SText size={20} weight="700" accessibilityRole="header">
              Type to SONORA
            </SText>
            <TextInput
              value={typed}
              onChangeText={setTyped}
              autoFocus
              placeholder="For example: send 5 XLM to Amina"
              placeholderTextColor={colors.secondary}
              accessibilityLabel="Message to SONORA"
              returnKeyType="send"
              onSubmitEditing={() => void submitTyped()}
              style={styles.input}
            />
            <View style={styles.sheetRow}>
              <Button label="Close" variant="secondary" onPress={() => setTyping(false)} style={styles.flex} />
              <Button label="Send" icon="chevronRight" onPress={() => void submitTyped()} style={styles.flex} />
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.milky },
  flex: { flex: 1 },
  pressed: { opacity: 0.75 },
  header: { paddingRight: 16, paddingLeft: 20, paddingTop: 8 },
  headerCancel: { minHeight: 48, paddingHorizontal: 16 },
  middle: { flexGrow: 1, paddingBottom: 12 },
  orbSection: { alignItems: 'center', gap: 14, paddingTop: 4 },
  orbCompact: { paddingTop: 12 },
  stateCol: { alignItems: 'center', gap: 8, paddingHorizontal: 28 },
  statePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 30,
    paddingHorizontal: 14,
    borderRadius: 999,
    borderWidth: 1.5,
  },
  stateDot: { width: 8, height: 8, borderRadius: 4 },
  convoCard: {
    marginTop: 16,
    marginHorizontal: 16,
    backgroundColor: colors.white,
    borderWidth: 1.5,
    borderColor: colors.border,
    borderRadius: 24,
    paddingVertical: 16,
    paddingHorizontal: 18,
    gap: 12,
  },
  turn: { gap: 2 },
  replyGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  reply: {
    flexGrow: 1,
    flexBasis: '45%',
    minHeight: 48,
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: colors.black,
    backgroundColor: colors.white,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  replyPrimary: { backgroundColor: colors.black },
  draftCard: {
    marginHorizontal: 16,
    marginTop: 4,
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: 20,
    backgroundColor: colors.white,
    borderWidth: 1.5,
    borderColor: colors.border,
    gap: 10,
  },
  chipRow: { flexDirection: 'row', gap: 8 },
  chip: { flex: 1, gap: 4, padding: 10, borderRadius: 12, backgroundColor: colors.milky },
  chipMissing: { backgroundColor: colors.yellow, borderWidth: 2, borderColor: colors.black },
  chipLabel: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  candidates: { gap: 10 },
  candidate: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    minHeight: 72,
    paddingHorizontal: 16,
    borderRadius: 18,
    borderWidth: 2,
    borderColor: colors.black,
    backgroundColor: colors.white,
  },
  candidateNum: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: colors.black,
    alignItems: 'center',
    justifyContent: 'center',
  },
  controls: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'center',
    gap: 28,
    paddingHorizontal: 16,
    paddingBottom: 12,
  },
  controlCol: { alignItems: 'center', gap: 6, width: 72 },
  roundBtn: {
    width: 56,
    height: 56,
    borderRadius: 28,
    borderWidth: 1.5,
    borderColor: colors.black,
    backgroundColor: colors.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  micCol: { alignItems: 'center', gap: 6 },
  micHalo: { padding: 6, borderRadius: 999 },
  micHaloOn: { backgroundColor: 'rgba(245,200,66,0.45)' },
  mic: {
    width: 88,
    height: 88,
    borderRadius: 44,
    borderWidth: 3,
    borderColor: colors.black,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalWrap: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(23,23,23,0.5)' },
  sheet: {
    backgroundColor: colors.milky,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 20,
    gap: 14,
  },
  input: {
    minHeight: 56,
    borderRadius: 16,
    borderWidth: 2,
    borderColor: colors.black,
    backgroundColor: colors.white,
    paddingHorizontal: 16,
    fontSize: 18,
    color: colors.black,
    fontFamily: 'Inter_400Regular',
  },
  sheetRow: { flexDirection: 'row', gap: 10 },
});
