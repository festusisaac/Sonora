import React from 'react';
import {
  ActivityIndicator,
  AccessibilityState,
  Pressable,
  StyleProp,
  StyleSheet,
  Text,
  TextStyle,
  View,
  ViewStyle,
} from 'react-native';
import { colors } from '../../theme/colors';
import { interFor } from '../../theme/typography';
import { useAppTheme } from '../../providers/ThemeProvider';
import { HapticsService } from '../../services/device/haptics';
import { Icon, IconName } from './Icon';

export type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'dark' | 'ghost';
export type ButtonSize = 'large' | 'default' | 'compact';

export interface ButtonProps {
  label: string;
  onPress: () => void;
  accessibilityHint?: string;
  accessibilityLabel?: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: IconName;
  leftIcon?: React.ReactNode;
  disabled?: boolean;
  loading?: boolean;
  style?: StyleProp<ViewStyle>;
  textStyle?: StyleProp<TextStyle>;
}

/**
 * SONORA button — the design system's four button styles:
 * - primary:   yellow fill + 2dp black outline (yellow is a fill, never text)
 * - secondary: white + 2dp black outline
 * - danger:    white + 2dp red outline, red label ("Cancel payment")
 * - dark:      black fill, white label
 * Disabled: dashed grey outline on milky, with the label still readable.
 */
export const Button: React.FC<ButtonProps> = ({
  label,
  onPress,
  accessibilityHint,
  accessibilityLabel,
  variant = 'primary',
  size = 'default',
  icon,
  leftIcon,
  disabled = false,
  loading = false,
  style,
  textStyle,
}) => {
  const { highContrast } = useAppTheme();
  const inactive = disabled || loading;

  const handlePress = () => {
    if (inactive) return;
    void HapticsService.impactMedium();
    onPress();
  };

  const accessibilityState: AccessibilityState = { disabled: inactive, busy: loading };
  const palette = disabled ? PALETTE.disabled : PALETTE[variant];
  const height = size === 'large' ? 60 : size === 'compact' ? 48 : 56;
  const labelStyle: TextStyle = {
    color: palette.fg,
    fontSize: size === 'large' ? 18 : size === 'compact' ? 15 : 17,
    fontWeight: variant === 'primary' && !disabled ? '700' : '600',
  };

  return (
    <Pressable
      accessible={true}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel || label}
      accessibilityHint={accessibilityHint}
      accessibilityState={accessibilityState}
      onPress={handlePress}
      disabled={inactive}
      style={({ pressed }) => [
        styles.base,
        {
          minHeight: height,
          borderRadius: size === 'large' ? 18 : 16,
          backgroundColor: pressed && !inactive ? palette.pressed : palette.bg,
          borderColor: palette.border,
          borderStyle: disabled ? 'dashed' : 'solid',
          borderWidth: variant === 'ghost' ? 1.5 : 2,
        },
        highContrast && !disabled ? styles.highContrast : null,
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={palette.fg} accessibilityLabel="Loading" />
      ) : (
        <View style={styles.content}>
          {leftIcon}
          {icon ? <Icon name={icon} size={22} color={palette.fg} strokeWidth={2.2} /> : null}
          <Text
            maxFontSizeMultiplier={2.0}
            style={[styles.label, labelStyle, interFor(labelStyle), textStyle]}
          >
            {label}
          </Text>
        </View>
      )}
    </Pressable>
  );
};

const PALETTE: Record<ButtonVariant | 'disabled', { bg: string; fg: string; border: string; pressed: string }> = {
  primary: { bg: colors.yellow, fg: colors.black, border: colors.black, pressed: colors.primaryHover },
  secondary: { bg: colors.white, fg: colors.black, border: colors.black, pressed: colors.milky },
  danger: { bg: colors.white, fg: colors.danger, border: colors.danger, pressed: colors.dangerBackground },
  dark: { bg: colors.black, fg: colors.white, border: colors.black, pressed: '#000000' },
  ghost: { bg: colors.white, fg: colors.black, border: colors.border, pressed: colors.milky },
  disabled: { bg: colors.milky, fg: colors.secondary, border: colors.disabled, pressed: colors.milky },
};

const styles = StyleSheet.create({
  base: {
    paddingHorizontal: 18,
    paddingVertical: 8,
    justifyContent: 'center',
    alignItems: 'center',
  },
  content: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    flexWrap: 'wrap',
  },
  label: {
    textAlign: 'center',
  },
  highContrast: {
    borderWidth: 3,
  },
});
