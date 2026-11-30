import React from 'react';
import { StyleProp, View, ViewStyle } from 'react-native';
import Svg, { G, Path } from 'react-native-svg';
import { colors } from '../../theme/colors';

/**
 * SONORA "Dialogue" identity.
 *
 * Two staggered half-discs form an S: you speak, SONORA answers.
 * Rules from the brand guidelines:
 * - Full colour (milky + yellow) only on Ink Black.
 * - On milky, white or yellow, use the one-colour black mark.
 * - The wordmark is drawn, never typed: always use <SonoraWordmark />.
 * - Symbol minimum 16 px; horizontal lockup minimum 120 px wide.
 */

/** Which ground the logo sits on. */
export type LogoTone = 'onLight' | 'onDark' | 'mono';

const TOP_HALF = 'M14 45 A27 27 0 0 1 68 45 Z';
const BOTTOM_HALF = 'M32 55 A27 27 0 0 0 86 55 Z';

const WORDMARK_PATHS = [
  'M45 25 H23 A12.5 12.5 0 0 0 23 50 H27 A12.5 12.5 0 0 1 27 75 H3', // S
  'M61 50 A25 25 0 0 1 111 50', // O (upper half)
  'M65 50 A25 25 0 0 0 115 50', // O (lower half, staggered like the symbol)
  'M199 50 A25 25 0 0 1 249 50', // second O, upper
  'M203 50 A25 25 0 0 0 253 50', // second O, lower
  'M275 80 V25 H293 A12.5 12.5 0 0 1 293 50 H275', // R bowl
  'M290 50 L312 80', // R leg
  'M326 80 L350 33 L374 80', // A
];
const WORDMARK_N = 'M137 80 V20 L177 80 V20';
const WORDMARK_RATIO = 100 / 380;

function symbolColors(tone: LogoTone, color?: string): [string, string] {
  if (color) return [color, color];
  if (tone === 'onDark') return [colors.milky, colors.yellow];
  if (tone === 'mono') return [colors.white, colors.white];
  return [colors.black, colors.black];
}

/** The Dialogue symbol on its own. Decorative unless a label is given. */
export const SonoraSymbol: React.FC<{
  size?: number;
  tone?: LogoTone;
  /** Overrides both halves (e.g. for themed / high-contrast use). */
  color?: string;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
}> = ({ size = 40, tone = 'onLight', color, accessibilityLabel, style }) => {
  const [top, bottom] = symbolColors(tone, color);
  return (
    <View
      style={[{ width: size, height: size }, style]}
      accessible={Boolean(accessibilityLabel)}
      accessibilityRole={accessibilityLabel ? 'image' : undefined}
      accessibilityLabel={accessibilityLabel}
      importantForAccessibility={accessibilityLabel ? 'yes' : 'no-hide-descendants'}
      accessibilityElementsHidden={!accessibilityLabel}
    >
      <Svg width={size} height={size} viewBox="0 0 100 100">
        <Path d={TOP_HALF} fill={top} />
        <Path d={BOTTOM_HALF} fill={bottom} />
      </Svg>
    </View>
  );
};

/** The custom-drawn SONORA wordmark. Always decorative: the lockup carries the label. */
export const SonoraWordmark: React.FC<{ width?: number; color?: string }> = ({
  width = 136,
  color = colors.black,
}) => (
  <View
    style={{ width, height: width * WORDMARK_RATIO }}
    importantForAccessibility="no-hide-descendants"
    accessibilityElementsHidden
  >
    <Svg width={width} height={width * WORDMARK_RATIO} viewBox="0 0 380 100">
      <G fill="none" stroke={color} strokeWidth={10} strokeMiterlimit={4}>
        {WORDMARK_PATHS.map((d) => (
          <Path key={d} d={d} />
        ))}
        <Path d={WORDMARK_N} strokeLinejoin="bevel" />
      </G>
    </Svg>
  </View>
);

/**
 * Symbol + wordmark. Proportions follow the brand sheet:
 * horizontal gap ≈ a third of the symbol, wordmark ≈ 3.4× the symbol's width.
 */
export const SonoraLogo: React.FC<{
  /** Symbol height in px; the wordmark scales with it. */
  size?: number;
  tone?: LogoTone;
  layout?: 'horizontal' | 'vertical';
  /** Screen readers hear this once, for the whole lockup. */
  accessibilityLabel?: string;
  accessibilityRole?: 'header' | 'image';
  style?: StyleProp<ViewStyle>;
}> = ({
  size = 40,
  tone = 'onLight',
  layout = 'horizontal',
  accessibilityLabel = 'SONORA',
  accessibilityRole = 'image',
  style,
}) => {
  const vertical = layout === 'vertical';
  const wordColor = tone === 'onDark' ? colors.milky : tone === 'mono' ? colors.white : colors.black;
  return (
    <View
      accessible
      accessibilityRole={accessibilityRole}
      accessibilityLabel={accessibilityLabel}
      style={[
        vertical
          ? { flexDirection: 'column', alignItems: 'center', gap: size * 0.28 }
          : { flexDirection: 'row', alignItems: 'center', gap: size * 0.32 },
        style,
      ]}
    >
      <SonoraSymbol size={size} tone={tone} />
      <SonoraWordmark width={vertical ? size * 2.1 : size * 3.4} color={wordColor} />
    </View>
  );
};
