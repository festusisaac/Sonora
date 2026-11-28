import React from 'react';
import { View, StyleSheet, ViewProps } from 'react-native';
import { colors } from '../../theme/colors';
import { useAppTheme } from '../../providers/ThemeProvider';
import { highContrastBorderOverride } from '../../theme/highContrast';

export interface CardProps extends ViewProps {
  children: React.ReactNode;
}

export const Card: React.FC<CardProps> = ({ children, style, ...props }) => {
  const { highContrast } = useAppTheme();
  return (
    <View
      style={[styles.card, style, highContrastBorderOverride(highContrast, [styles.card, style])]}
      {...props}
    >
      {children}
    </View>
  );
};

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.white,
    borderRadius: 20,
    padding: 18,
    borderWidth: 1.5,
    borderColor: colors.border,
  },
});
