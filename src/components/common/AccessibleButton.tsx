import React from 'react';
import { StyleProp, TextStyle, ViewStyle } from 'react-native';
import { Button } from '../sonora/Button';
import { IconName } from '../sonora/Icon';

export interface AccessibleButtonProps {
  label: string;
  onPress: () => void;
  accessibilityHint?: string;
  variant?: 'primary' | 'secondary' | 'danger' | 'dark';
  size?: 'large' | 'default' | 'compact';
  icon?: IconName;
  disabled?: boolean;
  loading?: boolean;
  style?: StyleProp<ViewStyle>;
  textStyle?: TextStyle;
}

/**
 * AccessibleButton
 * Thin wrapper around the SONORA design-system Button:
 * - Minimum touch target 56dp (48dp compact)
 * - accessibilityRole="button", spoken label and hint
 * - Haptic feedback on touch
 */
export const AccessibleButton: React.FC<AccessibleButtonProps> = (props) => <Button {...props} />;
