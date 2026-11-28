import { StyleSheet, StyleProp, TextStyle, ViewStyle } from 'react-native';
import { colors } from './colors';

/**
 * High-contrast mode helpers.
 *
 * The base palette is already AA/AAA for primary text. High-contrast mode removes
 * the remaining low-contrast greys (supporting/muted text, light borders) so that
 * low-vision users get pure black text and strong outlines everywhere.
 */
const LOW_CONTRAST_TEXT = new Set<string>(
  [colors.secondary, colors.textSecondary, colors.textMuted, colors.brandSecondaryText].map((c) =>
    c.toLowerCase()
  )
);

const LIGHT_BORDERS = new Set<string>(
  [colors.border, colors.surfaceBorder, colors.brandBorder].map((c) => c.toLowerCase())
);

export const HIGH_CONTRAST_TEXT = '#000000';

/** Returns a style override for text when high contrast is enabled, or null. */
export function highContrastTextOverride(
  enabled: boolean,
  style: StyleProp<TextStyle>
): TextStyle | null {
  if (!enabled) return null;
  const flat = StyleSheet.flatten(style) || {};
  const color = typeof flat.color === 'string' ? flat.color.toLowerCase() : undefined;
  if (color && LOW_CONTRAST_TEXT.has(color)) {
    return { color: HIGH_CONTRAST_TEXT };
  }
  return null;
}

/** Returns a strong outline override for containers when high contrast is enabled. */
export function highContrastBorderOverride(
  enabled: boolean,
  style: StyleProp<ViewStyle>
): ViewStyle | null {
  if (!enabled) return null;
  const flat = StyleSheet.flatten(style) || {};
  const width = Math.max(2, Number(flat.borderWidth) || 0);
  const border = typeof flat.borderColor === 'string' ? flat.borderColor.toLowerCase() : undefined;
  if (!border || LIGHT_BORDERS.has(border)) {
    return { borderColor: HIGH_CONTRAST_TEXT, borderWidth: width };
  }
  return { borderWidth: width };
}
