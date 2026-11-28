import React from 'react';
import { StyleProp, TextStyle, ViewStyle } from 'react-native';
import { Button } from '../sonora/Button';
import { IconName } from '../sonora/Icon';

export interface SonoraButtonProps {
  label: string;
  onPress: () => void;
  accessibilityHint?: string;
  variant?: 'primary' | 'secondary' | 'dark' | 'danger';
  size?: 'default' | 'large' | 'compact';
  icon?: IconName;
  disabled?: boolean;
  loading?: boolean;
  style?: StyleProp<ViewStyle>;
  textStyle?: StyleProp<TextStyle>;
  leftIcon?: React.ReactNode;
}

/**
 * SonoraButton — the design-system Button under its original name.
 */
export const SonoraButton: React.FC<SonoraButtonProps> = (props) => <Button {...props} />;
