import React, { useMemo } from 'react';
import { View, StyleSheet } from 'react-native';
import QRCode from 'qrcode';
import { colors } from '../../theme/colors';

export interface QrCodeDisplayProps {
  value: string;
  size?: number;
  accessibilityLabel?: string;
}

/**
 * Pure-JS High-Contrast QR Code Renderer
 * Generates a crisp black-on-white QR matrix with zero native dependencies.
 */
export const QrCodeDisplay: React.FC<QrCodeDisplayProps> = ({
  value,
  size = 200,
  accessibilityLabel = 'Stellar payment QR code',
}) => {
  const matrix = useMemo(() => {
    if (!value || !value.trim()) return null;
    try {
      const qr = QRCode.create(value, { errorCorrectionLevel: 'M' });
      const count = qr.modules.size;
      const rows: boolean[][] = [];
      for (let r = 0; r < count; r++) {
        const row: boolean[] = [];
        for (let c = 0; c < count; c++) {
          row.push(Boolean(qr.modules.get(r, c)));
        }
        rows.push(row);
      }
      return { count, rows };
    } catch {
      return null;
    }
  }, [value]);

  if (!matrix) return null;

  const cellSize = Math.floor(size / matrix.count);
  const actualSize = cellSize * matrix.count;

  return (
    <View
      accessible={true}
      accessibilityRole="image"
      accessibilityLabel={accessibilityLabel}
      style={[styles.wrapper, { padding: cellSize * 2 }]}
    >
      <View style={{ width: actualSize, height: actualSize }}>
        {matrix.rows.map((row, rIdx) => (
          <View key={rIdx} style={styles.row}>
            {row.map((dark, cIdx) => (
              <View
                key={cIdx}
                style={{
                  width: cellSize,
                  height: cellSize,
                  backgroundColor: dark ? colors.black : colors.white,
                }}
              />
            ))}
          </View>
        ))}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  wrapper: {
    backgroundColor: colors.white,
    borderWidth: 2,
    borderColor: colors.black,
    borderRadius: 12,
    alignSelf: 'center',
    alignItems: 'center',
    justifyContent: 'center',
  },
  row: {
    flexDirection: 'row',
  },
});
