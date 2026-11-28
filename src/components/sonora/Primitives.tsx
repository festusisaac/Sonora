import React from 'react';
import {
  Pressable,
  ScrollView,
  StyleProp,
  StyleSheet,
  Text,
  TextProps,
  TextStyle,
  View,
  ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, usePathname } from 'expo-router';
import { colors } from '../../theme/colors';
import { interFor } from '../../theme/typography';
import { highContrastTextOverride } from '../../theme/highContrast';
import { useAppTheme } from '../../providers/ThemeProvider';
import { HapticsService } from '../../services/device/haptics';
import { Icon, IconName } from './Icon';

/* ------------------------------------------------------------------ */
/* Text                                                                */
/* ------------------------------------------------------------------ */

export interface STextProps extends TextProps {
  size?: number;
  weight?: '400' | '500' | '600' | '700' | '800';
  color?: string;
  mono?: boolean;
  tracking?: number;
  center?: boolean;
  lineHeight?: number;
}

/** Design-system text: Inter, scalable to 200%, high-contrast aware. */
export type STextRef = React.ComponentRef<typeof Text>;

export const SText = React.forwardRef<STextRef, STextProps>(function SText({
  size = 16,
  weight = '400',
  color = colors.black,
  mono = false,
  tracking,
  center,
  lineHeight,
  style,
  children,
  ...rest
}, ref) {
  const { highContrast } = useAppTheme();
  const base: TextStyle = {
    fontSize: size,
    fontWeight: weight,
    color,
    letterSpacing: tracking,
    textAlign: center ? 'center' : undefined,
    lineHeight: lineHeight ?? Math.round(size * 1.4),
    fontFamily: mono ? 'monospace' : undefined,
    fontVariant: ['tabular-nums'],
  };
  return (
    <Text
      ref={ref}
      maxFontSizeMultiplier={2}
      style={[
        base,
        style,
        highContrastTextOverride(highContrast, [base, style]),
        interFor(StyleSheet.flatten([base, style])),
      ]}
      {...rest}
    >
      {children}
    </Text>
  );
});

/** Small caps label: "DRAFT PAYMENT · NOT SENT". */
export const SectionLabel: React.FC<{ children: React.ReactNode; color?: string; style?: StyleProp<TextStyle> }> = ({
  children,
  color = colors.secondary,
  style,
}) => (
  <SText size={12} weight="700" tracking={1.2} color={color} style={style}>
    {children}
  </SText>
);

/* ------------------------------------------------------------------ */
/* Screen scaffolding                                                  */
/* ------------------------------------------------------------------ */

export const Screen: React.FC<{
  children: React.ReactNode;
  scroll?: boolean;
  contentStyle?: StyleProp<ViewStyle>;
  footer?: React.ReactNode;
}> = ({ children, scroll = true, contentStyle, footer }) => (
  <SafeAreaView style={styles.screen} edges={['top', 'left', 'right', 'bottom']}>
    {scroll ? (
      <ScrollView
        contentContainerStyle={[styles.screenContent, contentStyle]}
        keyboardShouldPersistTaps="handled"
      >
        {children}
      </ScrollView>
    ) : (
      <View style={[styles.screenContent, styles.flex, contentStyle]}>{children}</View>
    )}
    {footer}
  </SafeAreaView>
);

export const TestnetBadge: React.FC = () => (
  <View
    accessible={true}
    accessibilityLabel="Stellar Testnet. Test money only."
    style={styles.testnet}
  >
    <View style={styles.testnetDot} />
    <SText size={12} weight="700" tracking={1}>
      TESTNET
    </SText>
  </View>
);

/** Square 48dp icon button (back, settings, read aloud). */
export const IconSquareButton: React.FC<{
  icon: IconName;
  label: string;
  hint?: string;
  onPress: () => void;
  strong?: boolean;
}> = ({ icon, label, hint, onPress, strong }) => (
  <Pressable
    accessibilityRole="button"
    accessibilityLabel={label}
    accessibilityHint={hint}
    onPress={() => {
      void HapticsService.selection();
      onPress();
    }}
    style={({ pressed }) => [
      styles.squareBtn,
      strong ? styles.squareBtnStrong : null,
      pressed ? styles.pressed : null,
    ]}
  >
    <Icon name={icon} size={22} strokeWidth={2.2} />
  </Pressable>
);

/** "SONORA  [• TESTNET]  ......  [right]" */
export const BrandHeader: React.FC<{ right?: React.ReactNode; size?: number }> = ({ right, size = 20 }) => (
  <View style={styles.brandHeader}>
    <View style={styles.row10}>
      <SText size={size} weight="800" tracking={size * 0.16} accessibilityRole="header">
        SONORA
      </SText>
      <TestnetBadge />
    </View>
    {right}
  </View>
);

/** Back button + screen title + optional right control. */
export const ScreenHeader: React.FC<{
  title: string;
  onBack?: () => void;
  backLabel?: string;
  right?: React.ReactNode;
  showTestnet?: boolean;
}> = ({ title, onBack, backLabel = 'Back', right, showTestnet }) => (
  <View style={styles.screenHeader}>
    <IconSquareButton icon="chevronLeft" label={backLabel} onPress={onBack ?? (() => router.back())} />
    <SText size={24} weight="800" style={styles.flex} accessibilityRole="header">
      {title}
    </SText>
    {showTestnet ? <TestnetBadge /> : null}
    {right}
  </View>
);

/** Onboarding step bars: "▬ ▬ ▭ ▭  2/4". */
export const StepHeader: React.FC<{ step: number; total: number; onBack?: () => void }> = ({
  step,
  total,
  onBack,
}) => (
  <View style={styles.brandHeader}>
    <IconSquareButton icon="chevronLeft" label="Back" onPress={onBack ?? (() => router.back())} />
    <View
      accessible={true}
      accessibilityRole="progressbar"
      accessibilityLabel={`Setup step ${step} of ${total}`}
      accessibilityValue={{ min: 1, max: total, now: step }}
      style={styles.stepBars}
    >
      {Array.from({ length: total }, (_, i) => (
        <View key={i} style={[styles.stepBar, { backgroundColor: i < step ? colors.black : colors.border }]} />
      ))}
    </View>
    <SText size={14} weight="700" style={styles.stepCount} accessibilityElementsHidden importantForAccessibility="no">
      {step}/{total}
    </SText>
  </View>
);

/* ------------------------------------------------------------------ */
/* Status & notices                                                    */
/* ------------------------------------------------------------------ */

export type PillKind = 'verified' | 'pending' | 'failed' | 'unknown' | 'awaiting' | 'neutral';

const PILL: Record<PillKind, { bg: string; fg: string; icon?: IconName; border?: string }> = {
  verified: { bg: colors.successBackground, fg: colors.successText, icon: 'check' },
  pending: { bg: colors.warningBackground, fg: colors.warningText, icon: 'clock' },
  awaiting: { bg: colors.warningBackground, fg: colors.warningText, icon: 'clock' },
  unknown: { bg: colors.warningBackground, fg: colors.warningText, icon: 'info' },
  failed: { bg: colors.dangerBackground, fg: colors.danger, icon: 'x' },
  neutral: { bg: colors.white, fg: colors.black, border: colors.black },
};

/** Status is always icon + word (never colour alone). */
export const StatusPill: React.FC<{ kind: PillKind; label: string; style?: StyleProp<ViewStyle> }> = ({
  kind,
  label,
  style,
}) => {
  const p = PILL[kind];
  return (
    <View
      accessible={true}
      accessibilityLabel={`Status: ${label}`}
      style={[
        styles.pill,
        { backgroundColor: p.bg, borderColor: p.border ?? p.bg, borderWidth: p.border ? 1.5 : 0 },
        style,
      ]}
    >
      {p.icon ? <Icon name={p.icon} size={14} color={p.fg} strokeWidth={3} /> : null}
      <SText size={13} weight="700" color={p.fg}>
        {label}
      </SText>
    </View>
  );
};

export type NoticeKind = 'dashed' | 'warning' | 'danger' | 'dark';

/** Banner notices: dashed (calm info), warning (amber), danger (red, alert), dark. */
export const Notice: React.FC<{
  kind?: NoticeKind;
  icon?: IconName;
  title?: string;
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}> = ({ kind = 'dashed', icon, title, children, style }) => {
  const look = {
    dashed: { bg: 'transparent', fg: colors.black, iconColor: colors.black, border: colors.black, dashed: true },
    warning: { bg: colors.warningBackground, fg: colors.warningTextStrong, iconColor: colors.warning, border: colors.warningBackground, dashed: false },
    danger: { bg: colors.dangerBackground, fg: colors.dangerText, iconColor: colors.danger, border: colors.dangerBackground, dashed: false },
    dark: { bg: colors.black, fg: colors.white, iconColor: colors.yellow, border: colors.black, dashed: false },
  }[kind];
  return (
    <View
      accessible={true}
      accessibilityRole={kind === 'danger' ? 'alert' : undefined}
      style={[
        styles.notice,
        {
          backgroundColor: look.bg,
          borderColor: look.border,
          borderStyle: look.dashed ? 'dashed' : 'solid',
          borderWidth: look.dashed ? 1.5 : 0,
        },
        style,
      ]}
    >
      {icon ? (
        <View style={styles.noticeIcon}>
          <Icon name={icon} size={20} color={look.iconColor} strokeWidth={2.2} />
        </View>
      ) : null}
      <SText size={15} color={look.fg} lineHeight={21} style={styles.flex}>
        {title ? <SText size={15} weight="700" color={look.fg}>{`${title} `}</SText> : null}
        {children}
      </SText>
    </View>
  );
};

/* ------------------------------------------------------------------ */
/* Addresses                                                           */
/* ------------------------------------------------------------------ */

function groupsOf(address: string): string[] {
  return address.match(/.{1,4}/g) ?? [address];
}

/** Spoken checksum line: "ends in 8, K, Q, 2". */
export function spokenEnding(address: string, n = 4): string {
  return address.slice(-n).split('').join(', ');
}

/**
 * Address in 4-character groups; the last group is highlighted yellow.
 * compact: "GDQP 2KXM … 7HTA [8KQ2]"; full: every group on a 4-column grid.
 */
export const AddressDisplay: React.FC<{ address: string; full?: boolean; size?: number }> = ({
  address,
  full = false,
  size = 16,
}) => {
  const groups = groupsOf(address);
  const last = groups[groups.length - 1];
  const label = `Address ending in ${spokenEnding(address)}`;
  if (!full) {
    const lead = groups.length > 3 ? `${groups[0]} ${groups[1]} … ${groups[groups.length - 2]} ` : `${groups.slice(0, -1).join(' ')} `;
    return (
      <View accessible={true} accessibilityLabel={label} style={styles.addressRow}>
        <SText size={size} weight="600" mono tracking={0.6}>
          {lead}
        </SText>
        <View style={styles.addressHighlight}>
          <SText size={size} weight="700" mono tracking={0.6}>
            {last}
          </SText>
        </View>
      </View>
    );
  }
  return (
    <View
      accessible={true}
      accessibilityLabel={`${label}. Full address: ${groups.join(', ')}`}
      style={styles.addressGrid}
    >
      {groups.map((g, i) => (
        <View
          key={`${g}-${i}`}
          style={[styles.addressCell, i === groups.length - 1 ? styles.addressHighlight : null]}
        >
          <SText size={size + 2} weight="700" mono tracking={1}>
            {g}
          </SText>
        </View>
      ))}
    </View>
  );
};

/* ------------------------------------------------------------------ */
/* Navigation                                                          */
/* ------------------------------------------------------------------ */

/** Black pill at the bottom of secondary screens: talk to SONORA from anywhere. */
export const AskSonoraButton: React.FC<{ label?: string; onPress: () => void }> = ({
  label = 'Ask SONORA',
  onPress,
}) => (
  <Pressable
    accessibilityRole="button"
    accessibilityLabel={`Talk to SONORA. ${label}`}
    accessibilityHint="Opens the assistant and starts listening"
    onPress={() => {
      void HapticsService.impactMedium();
      onPress();
    }}
    style={({ pressed }) => [styles.askBtn, pressed ? styles.askPressed : null]}
  >
    <View style={styles.askMic}>
      <Icon name="mic" size={20} strokeWidth={2.2} />
    </View>
    <SText size={16} weight="700" color={colors.white}>
      {label}
    </SText>
  </Pressable>
);

type TabKey = 'assistant' | 'activity' | 'contacts' | 'settings';
const TABS: { key: TabKey; label: string; icon: IconName; route: string }[] = [
  { key: 'assistant', label: 'Assistant', icon: 'assistant', route: '/' },
  { key: 'activity', label: 'Activity', icon: 'list', route: '/wallet/history' },
  { key: 'contacts', label: 'Contacts', icon: 'users', route: '/contacts' },
  { key: 'settings', label: 'Settings', icon: 'settings', route: '/settings' },
];

/** Bottom navigation: Assistant · Activity · Contacts · Settings. */
export const BottomTabBar: React.FC = () => {
  const pathname = usePathname();
  return (
    <View accessibilityRole="tablist" style={styles.tabBar}>
      {TABS.map((t) => {
        const active = t.route === '/' ? pathname === '/' : pathname.startsWith(t.route);
        return (
          <Pressable
            key={t.key}
            accessibilityRole="tab"
            accessibilityLabel={t.label}
            accessibilityState={{ selected: active }}
            onPress={() => {
              if (active) return;
              void HapticsService.selection();
              if (t.route === '/') router.dismissTo('/');
              else router.navigate(t.route as never);
            }}
            style={[styles.tab, active ? styles.tabActive : null]}
          >
            <Icon name={t.icon} size={22} color={active ? colors.black : colors.secondary} strokeWidth={active ? 2.2 : 2} />
            <SText size={12} weight={active ? '700' : '600'} color={active ? colors.black : colors.secondary}>
              {t.label}
            </SText>
          </Pressable>
        );
      })}
    </View>
  );
};

/* ------------------------------------------------------------------ */

const styles = StyleSheet.create({
  flex: { flex: 1 },
  pressed: { opacity: 0.7 },
  screen: { flex: 1, backgroundColor: colors.milky },
  screenContent: { paddingHorizontal: 20, paddingTop: 12, paddingBottom: 24, gap: 14 },
  row10: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  testnet: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 26,
    paddingHorizontal: 10,
    borderWidth: 1.5,
    borderColor: colors.black,
    borderRadius: 999,
  },
  testnetDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.black },
  squareBtn: {
    width: 48,
    height: 48,
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: colors.border,
    backgroundColor: colors.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  squareBtnStrong: { borderColor: colors.black },
  brandHeader: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  screenHeader: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 12 },
  stepBars: { flexDirection: 'row', gap: 6 },
  stepBar: { width: 28, height: 6, borderRadius: 3 },
  stepCount: { width: 48, textAlign: 'right' },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 6,
    minHeight: 30,
    paddingHorizontal: 12,
    borderRadius: 999,
  },
  notice: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: 16,
  },
  noticeIcon: { marginTop: 1 },
  addressRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' },
  addressHighlight: { backgroundColor: colors.yellow, borderRadius: 4, paddingHorizontal: 4 },
  addressGrid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 6 },
  addressCell: { width: '25%', paddingVertical: 2 },
  askBtn: {
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 56,
    paddingLeft: 8,
    paddingRight: 22,
    borderRadius: 999,
    borderWidth: 2,
    borderColor: colors.black,
    backgroundColor: colors.black,
  },
  askPressed: { opacity: 0.85 },
  askMic: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.yellow,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabBar: {
    flexDirection: 'row',
    minHeight: 68,
    borderTopWidth: 1.5,
    borderTopColor: colors.border,
    backgroundColor: colors.white,
  },
  tab: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingVertical: 8,
    borderTopWidth: 3,
    borderTopColor: 'transparent',
    marginTop: -1.5,
  },
  tabActive: { borderTopColor: colors.black },
});
