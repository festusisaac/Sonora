import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { Screen, ScreenHeader, SText, BottomTabBar } from '../../src/components/sonora/Primitives';
import { Icon } from '../../src/components/sonora/Icon';
import { ScreenReaderAnnouncement } from '../../src/components/accessibility/ScreenReaderAnnouncement';
import { useAppTheme } from '../../src/providers/ThemeProvider';
import { useAIStore } from '../../src/store/aiStore';
import { useWalletStore } from '../../src/store/walletStore';
import { useAppLockStore } from '../../src/store/appLockStore';
import { TTSService } from '../../src/services/speech/tts';
import { HapticsService } from '../../src/services/device/haptics';
import { StellarTestnetFundingService } from '../../src/services/stellar/stellarTestnetFundingService';
import { LocalPreferencesService, PREFERENCE_KEYS } from '../../src/services/storage/localStorage';
import { fetchStellarAccount } from '../../src/services/stellar/account';
import { LanguageService, AppLanguage } from '../../src/services/i18n/language';
import { VoicePrefs, VoicePreferences, SpeakMoneyMode } from '../../src/services/preferences/voicePreferences';
import { say } from '../../src/services/i18n/phrases';
import { WalletKeyStorage } from '../../src/services/security/walletKeyStorage';
import { PinBackupService } from '../../src/services/backup/pinBackupService';
import { colors } from '../../src/theme/colors';
import { SonoraAlert } from '../../src/components/sonora/Dialog';

/* ------------------------------ building blocks ------------------------------ */

const Section: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <View style={styles.section}>
    <SText size={14} weight="700" tracking={1.1} color={colors.secondary} accessibilityRole="header">
      {title}
    </SText>
    <View style={styles.group}>{children}</View>
  </View>
);

const Row: React.FC<{
  title: string;
  detail?: string;
  value?: React.ReactNode;
  onPress?: () => void;
  hint?: string;
  last?: boolean;
  chevron?: boolean;
}> = ({ title, detail, value, onPress, hint, last, chevron }) => {
  const body = (
    <>
      <View style={styles.rowText}>
        <SText size={16} weight="700">
          {title}
        </SText>
        {detail ? (
          <SText size={14} color={colors.secondary}>
            {detail}
          </SText>
        ) : null}
      </View>
      {value}
      {chevron ? <Icon name="chevronRight" size={20} /> : null}
    </>
  );
  if (!onPress) {
    return (
      <View accessible={true} style={[styles.row, last ? null : styles.rule]}>
        {body}
      </View>
    );
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityHint={hint}
      onPress={() => {
        void HapticsService.selection();
        onPress();
      }}
      style={({ pressed }) => [styles.row, last ? null : styles.rule, pressed ? styles.pressed : null]}
    >
      {body}
    </Pressable>
  );
};

/** Segmented single-choice control (radio group). */
function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={styles.segmented}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable
            key={o.value}
            accessibilityRole="radio"
            accessibilityState={{ checked: on }}
            accessibilityLabel={o.label}
            onPress={() => onChange(o.value)}
            style={[styles.segment, on ? styles.segmentOn : null]}
          >
            <SText size={14} weight="600" color={on ? colors.white : colors.black} center numberOfLines={1}>
              {o.label}
            </SText>
          </Pressable>
        );
      })}
    </View>
  );
}

/** On/off switch drawn from the design (word + knob, never colour alone). */
const Toggle: React.FC<{ label: string; value: boolean; onChange: (v: boolean) => void }> = ({
  label,
  value,
  onChange,
}) => (
  <Pressable
    accessibilityRole="switch"
    accessibilityLabel={label}
    accessibilityState={{ checked: value }}
    onPress={() => onChange(!value)}
    style={[styles.switch, { backgroundColor: value ? colors.yellow : colors.white, justifyContent: value ? 'flex-end' : 'flex-start' }]}
  >
    {value ? (
      <SText size={13} weight="700" style={styles.switchOn}>
        On
      </SText>
    ) : null}
    <View style={styles.knob} />
    {!value ? (
      <SText size={13} weight="700" style={styles.switchOff}>
        Off
      </SText>
    ) : null}
  </Pressable>
);

/* ---------------------------------- screen ---------------------------------- */

/** 33 Settings */

export default function SettingsScreen() {
  const { highContrast, setHighContrast } = useAppTheme();
  const { speechSpeed, setSpeechSpeed, clearConversation } = useAIStore();
  const { publicKey, isBackedUp, setBalances } = useWalletStore();
  const lock = useAppLockStore((s) => s.lock);

  const [announcement, setAnnouncement] = useState('');
  const [language, setLanguage] = useState<AppLanguage>(LanguageService.get());
  const [prefs, setPrefs] = useState<VoicePreferences>(VoicePrefs.get());
  const [isFunding, setIsFunding] = useState(false);

  useEffect(() => LanguageService.subscribe(setLanguage), []);
  useEffect(() => VoicePrefs.subscribe(setPrefs), []);

  const [recovery, setRecovery] = useState<'passkey' | 'phrase'>('phrase');
  const [pinOn, setPinOn] = useState(false);
  useEffect(() => {
    if (!publicKey) return;
    WalletKeyStorage.getRecoveryMethod().then(setRecovery).catch(() => {});
    PinBackupService.isEnabled().then(setPinOn).catch(() => {});
  }, [publicKey]);

  const confirm = async (text: string) => {
    setAnnouncement(text);
    await TTSService.speak(text);
  };

  const setSpeed = async (speed: number) => {
    setSpeechSpeed(speed);
    TTSService.setDefaultRate(speed);
    await LocalPreferencesService.setPreference(PREFERENCE_KEYS.speechRate, speed);
    await HapticsService.selection();
    await TTSService.speak(
      `Speech speed set to ${speed < 1 ? 'slower' : speed > 1 ? 'faster' : 'normal'}.`,
      { rate: speed }
    );
  };

  const setLang = async (next: AppLanguage) => {
    await LanguageService.set(next);
    await confirm(say('languageSet'));
  };

  const setSpeakMoney = async (mode: SpeakMoneyMode) => {
    await VoicePrefs.set('speakMoney', mode);
    await confirm(
      mode === 'always'
        ? 'I will read amounts aloud.'
        : mode === 'ask'
          ? 'I will ask before reading amounts aloud.'
          : 'I will show amounts on screen only.'
    );
  };

  const fund = async () => {
    if (!publicKey || isFunding) return;
    setIsFunding(true);
    try {
      const result = await StellarTestnetFundingService.fundAccount(publicKey);
      if (!result.success) {
        await HapticsService.notificationError();
        await confirm(`Funding did not go through. ${result.message} No test XLM was added.`);
        return;
      }
      await HapticsService.notificationSuccess();
      fetchStellarAccount(publicKey)
        .then((res) => setBalances(res.balances))
        .catch(() => {});
      await confirm('Funding complete. 10,000 test XLM was added to your wallet.');
    } finally {
      setIsFunding(false);
    }
  };

  const clearTranscript = () =>
    SonoraAlert.alert('Clear conversation', 'Delete your conversation history from this phone?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Clear',
        style: 'destructive',
        onPress: async () => {
          clearConversation();
          await confirm('Conversation history cleared.');
        },
      },
    ]);

  return (
    <Screen footer={<BottomTabBar />}>
      <ScreenReaderAnnouncement message={announcement} />
      <ScreenHeader title="Settings" backLabel="Back to assistant" />

      <Section title="VOICE & ASSISTANT">
        <Row
          title="Voice"
          detail={language === 'pcm' ? 'Nigerian Pidgin' : 'English'}
          hint="Plays a short sample of SONORA's voice"
          value={
            <SText size={14} weight="600" style={styles.underline}>
              Preview
            </SText>
          }
          onPress={() => void TTSService.speak(say('greeting'))}
        />
        <View style={[styles.block, styles.rule]}>
          <SText size={16} weight="700">
            Speech speed
          </SText>
          <Segmented
            label="Speech speed"
            value={speechSpeed <= 0.8 ? 'slow' : speechSpeed >= 1.2 ? 'fast' : 'normal'}
            options={[
              { value: 'slow', label: '0.8× Slower' },
              { value: 'normal', label: '1.0× Normal' },
              { value: 'fast', label: '1.2× Faster' },
            ]}
            onChange={(v) => void setSpeed(v === 'slow' ? 0.8 : v === 'fast' ? 1.2 : 1.0)}
          />
        </View>
        <View style={[styles.block, styles.rule]}>
          <SText size={16} weight="700">
            Language
          </SText>
          <Segmented
            label="Spoken language"
            value={language}
            options={[
              { value: 'en', label: 'English' },
              { value: 'pcm', label: 'Pidgin' },
            ]}
            onChange={(v) => void setLang(v)}
          />
        </View>
        <View style={[styles.block, styles.rule]}>
          <View style={styles.rowText}>
            <SText size={16} weight="700">
              Speak money aloud
            </SText>
            <SText size={14} color={colors.secondary}>
              Balances, history and incoming amounts. Payment reviews are always read in full.
            </SText>
          </View>
          <Segmented
            label="Speak money aloud"
            value={prefs.speakMoney}
            options={[
              { value: 'always', label: 'Always' },
              { value: 'ask', label: 'Ask first' },
              { value: 'screen', label: 'Screen only' },
            ]}
            onChange={(v) => void setSpeakMoney(v)}
          />
        </View>
        <Row
          title="Continuous conversation"
          detail="Keep listening after I reply"
          value={
            <Toggle
              label="Continuous conversation"
              value={prefs.continuousListening}
              onChange={(v) => {
                void VoicePrefs.set('continuousListening', v);
                void confirm(v ? 'I will keep listening after I reply.' : 'Tap Talk each time you want to speak.');
              }}
            />
          }
        />
        <Row
          title="Interrupt by talking"
          detail="Say stop or wait while I am speaking, and I will stop and listen. Works best with earphones"
          value={
            <Toggle
              label="Interrupt by talking"
              value={prefs.interruptByVoice}
              onChange={(v) => {
                void VoicePrefs.set('interruptByVoice', v);
                void confirm(
                  v
                    ? 'Say stop or wait while I am talking, and I will stop and listen. This works best with earphones, and needs Continuous conversation on.'
                    : 'I will finish speaking before I listen. You can still tap Talk to stop me.'
                );
              }}
            />
          }
        />
        <Row
          title="Copied addresses"
          detail="When you open SONORA, offer to pay a Stellar address you copied"
          last
          value={
            <Toggle
              label="Offer to pay copied addresses"
              value={prefs.clipboardSuggestions}
              onChange={(v) => {
                void VoicePrefs.set('clipboardSuggestions', v);
                void confirm(
                  v
                    ? 'When you copy a Stellar address and open SONORA, I will ask if you want to send money to it.'
                    : 'I will not look at addresses you copy.'
                );
              }}
            />
          }
        />
      </Section>

      <Section title="ACCESSIBILITY">
        <Row title="Text size" value={<SText size={15} color={colors.textBody}>Follows phone</SText>} />
        <Row
          title="Haptic feedback"
          value={
            <Toggle
              label="Haptic feedback"
              value={prefs.hapticsEnabled}
              onChange={(v) => {
                void VoicePrefs.set('hapticsEnabled', v);
                HapticsService.setEnabled(v);
                void confirm(v ? 'Vibrations on.' : 'Vibrations off.');
              }}
            />
          }
        />
        <Row
          title="High contrast"
          detail="Pure black text and stronger outlines"
          value={
            <Toggle
              label="High contrast"
              value={highContrast}
              onChange={(v) => {
                setHighContrast(v);
                void confirm(v ? 'High contrast on.' : 'High contrast off.');
              }}
            />
          }
        />
        <Row title="Reduced motion" last value={<SText size={15} color={colors.textBody}>Follows phone</SText>} />
      </Section>

      <Section title="WALLET & PRIVACY">
        <Row title="Network" value={<SText size={15} weight="700">Stellar Testnet</SText>} />
        {recovery === 'passkey' ? (
          <Row
            title="Wallet backup"
            detail="Restore on a new phone with your Google account and fingerprint"
            value={
              <View style={styles.status}>
                <Icon name="fingerprint" size={16} color={colors.successText} strokeWidth={2.2} />
                <SText size={14} weight="700" color={colors.successText}>
                  Passkey
                </SText>
              </View>
            }
          />
        ) : null}
        <Row
          title="Recovery PIN"
          detail={pinOn ? 'Restore with your phone number and PIN' : 'Add a PIN backup — no words to remember'}
          onPress={() => router.push('/wallet/pin-backup' as never)}
          value={
            <SText size={14} weight="700" color={pinOn ? colors.successText : colors.warningText}>
              {pinOn ? 'On' : 'Not set'}
            </SText>
          }
        />
        <Row
          title={recovery === 'passkey' ? '24 words (optional)' : 'Recovery phrase'}
          hint={
            recovery === 'passkey'
              ? 'Optional extra backup for people who can braille or have help'
              : isBackedUp
                ? 'Opens your recovery phrase after fingerprint or PIN'
                : 'Opens your recovery phrase'
          }
          onPress={() => router.push('/wallet/create')}
          value={
            recovery === 'passkey' ? (
              <Icon name="chevronRight" size={20} />
            ) : isBackedUp ? (
              <View style={styles.status}>
                <Icon name="check" size={16} color={colors.successText} strokeWidth={3} />
                <SText size={14} weight="700" color={colors.successText}>
                  Backed up
                </SText>
              </View>
            ) : (
              <View style={styles.status}>
                <Icon name="alert" size={16} color={colors.warningText} strokeWidth={2.4} />
                <SText size={14} weight="700" color={colors.warningText}>
                  Not verified
                </SText>
              </View>
            )
          }
        />
        <Row title="Wallet overview" detail="Balances, USDC, funding" chevron onPress={() => router.push('/wallet')} />
        <Row title="Cash out to bank" detail="Test provider, 1 to 10 per cash-out" chevron onPress={() => router.push('/cashout' as never)} />
        <Row
          title={isFunding ? 'Funding…' : 'Get test XLM'}
          detail="Adds 10,000 test XLM from Friendbot"
          onPress={publicKey ? () => void fund() : undefined}
        />
        <Row title="Voice guide" detail="What you can say to SONORA" chevron onPress={() => router.push('/onboarding/assistant' as never)} />
        <Row title="Clear conversation" detail="Deletes the transcript from this phone" onPress={clearTranscript} />
        <Pressable
          accessibilityRole="button"
          accessibilityHint="Locks SONORA until you use your fingerprint or PIN"
          onPress={() => {
            void HapticsService.impactMedium();
            lock();
          }}
          style={({ pressed }) => [styles.row, pressed ? styles.pressed : null]}
        >
          <Icon name="lock" size={20} />
          <SText size={16} weight="700">
            Lock wallet now
          </SText>
        </Pressable>
      </Section>
    </Screen>
  );
}

const styles = StyleSheet.create({
  pressed: { opacity: 0.7 },
  underline: { textDecorationLine: 'underline' },
  section: { gap: 8 },
  group: {
    borderRadius: 20,
    backgroundColor: colors.white,
    borderWidth: 1.5,
    borderColor: colors.border,
    paddingHorizontal: 16,
  },
  row: { minHeight: 60, flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 },
  rule: { borderBottomWidth: 1.5, borderBottomColor: colors.border },
  rowText: { flex: 1, gap: 2 },
  block: { gap: 8, paddingVertical: 12 },
  segmented: { flexDirection: 'row', gap: 6 },
  segment: {
    flex: 1,
    minHeight: 48,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: colors.black,
    backgroundColor: colors.white,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  segmentOn: { backgroundColor: colors.black },
  switch: {
    width: 76,
    height: 40,
    borderRadius: 999,
    borderWidth: 2,
    borderColor: colors.black,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 4,
    gap: 6,
  },
  knob: { width: 28, height: 28, borderRadius: 14, backgroundColor: colors.black },
  switchOn: { paddingLeft: 6 },
  switchOff: { paddingRight: 6 },
  status: { flexDirection: 'row', alignItems: 'center', gap: 6 },
});
