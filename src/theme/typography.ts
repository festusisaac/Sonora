import { Platform, TextStyle } from 'react-native';

/**
 * Typography with Accessible Scaling & Hierarchy — Inter
 *
 * React Native on Android does not synthesize weights for custom fonts, so each
 * weight maps to its own loaded font family (see `fontFamilyForWeight`).
 */
export const fontFamilies = {
  regular: 'Inter_400Regular',
  medium: 'Inter_500Medium',
  semibold: 'Inter_600SemiBold',
  bold: 'Inter_700Bold',
  heavy: 'Inter_800ExtraBold',
  mono: 'monospace',
} as const;

export const typography = {
  fontSizes: {
    xs: 12,
    sm: 14,
    md: 16,
    lg: 20,
    xl: 24,
    xxl: 32,
    display: 40,
  },
  fontWeights: {
    regular: '400' as const,
    medium: '500' as const,
    semibold: '600' as const,
    bold: '700' as const,
    heavy: '800' as const,
  },
  lineHeights: {
    tight: 1.2,
    normal: 1.5,
    relaxed: 1.7,
  },
  families: fontFamilies,
};

/** Maps a numeric/keyword font weight to the matching Inter family. */
export function fontFamilyForWeight(weight?: TextStyle['fontWeight']): string {
  switch (String(weight ?? '400')) {
    case '800':
    case '900':
      return fontFamilies.heavy;
    case '700':
    case 'bold':
      return fontFamilies.bold;
    case '600':
      return fontFamilies.semibold;
    case '500':
      return fontFamilies.medium;
    default:
      return fontFamilies.regular;
  }
}

/**
 * Returns the Inter family override for a (flattened) text style, unless the style
 * already chose a family (e.g. monospace for addresses).
 */
export function interFor(style: TextStyle | undefined | null): TextStyle {
  if (style?.fontFamily) return {};
  const family = fontFamilyForWeight(style?.fontWeight);
  // Android would otherwise fake-bold an already-bold family
  return Platform.OS === 'android' ? { fontFamily: family, fontWeight: 'normal' } : { fontFamily: family };
}
