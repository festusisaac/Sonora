import React from 'react';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { colors } from '../../theme/colors';

/**
 * SONORA icon set — stroke icons drawn from the design system's SVG paths.
 * Icons are always decorative (hidden from screen readers): the control's
 * accessibility label carries the meaning.
 */
export type IconName =
  | 'settings'
  | 'mic'
  | 'repeat'
  | 'stop'
  | 'keyboard'
  | 'assistant'
  | 'list'
  | 'users'
  | 'chevronLeft'
  | 'chevronRight'
  | 'chevronDown'
  | 'plus'
  | 'restore'
  | 'shield'
  | 'volume'
  | 'headphones'
  | 'fingerprint'
  | 'alert'
  | 'check'
  | 'x'
  | 'clock'
  | 'arrowIn'
  | 'arrowOut'
  | 'wifiOff'
  | 'copy'
  | 'share'
  | 'qr'
  | 'search'
  | 'lock'
  | 'more'
  | 'info'
  | 'scan'
  | 'bank';

const PATHS: Record<IconName, string[]> = {
  settings: ['M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1'],
  mic: ['M19 10v1a7 7 0 0 1-14 0v-1M12 18v4M8 22h8'],
  repeat: ['M17 2l4 4-4 4', 'M3 11v-1a4 4 0 0 1 4-4h14', 'M7 22l-4-4 4-4', 'M21 13v1a4 4 0 0 1-4 4H3'],
  stop: [],
  keyboard: ['M6 9h.01M10 9h.01M14 9h.01M18 9h.01M7 15h10'],
  assistant: ['M4 10v4M8 6v12M12 3v18M16 7v10M20 10v4'],
  list: ['M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01'],
  users: ['M2 21a7 7 0 0 1 14 0M17 4a4 4 0 0 1 0 8M22 21a7 7 0 0 0-4-6.3'],
  chevronLeft: ['M15 18l-6-6 6-6'],
  chevronRight: ['M9 18l6-6-6-6'],
  chevronDown: ['M6 9l6 6 6-6'],
  plus: ['M12 5v14M5 12h14'],
  restore: ['M3 12a9 9 0 1 0 3-6.7L3 8', 'M3 3v5h5'],
  shield: ['M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z'],
  volume: ['M11 5L6 9H2v6h4l5 4V5z', 'M15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14'],
  headphones: ['M3 18v-6a9 9 0 0 1 18 0v6', 'M21 19a2 2 0 0 1-2 2h-1v-6h3zM3 19a2 2 0 0 0 2 2h1v-6H3z'],
  fingerprint: [
    'M12 10a2 2 0 0 0-2 2c0 1.02-.1 2.51-.26 4',
    'M14 13.12c0 2.38 0 6.38-1 8.88',
    'M17.29 21.02c.12-.6.43-2.3.5-3.02',
    'M2 12a10 10 0 0 1 18-6',
    'M2 16h.01',
    'M21.8 16c.2-2 .131-5.354 0-6',
    'M5 19.5C5.5 18 6 15 6 12a6 6 0 0 1 .34-2',
    'M8.65 22c.21-.66.45-1.32.57-2',
    'M9 6.8a6 6 0 0 1 9 5.2v2',
  ],
  alert: ['M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z', 'M12 9v4M12 17h.01'],
  check: ['M20 6L9 17l-5-5'],
  x: ['M18 6L6 18M6 6l12 12'],
  clock: ['M12 7v5l3 2'],
  arrowIn: ['M17 7L7 17M17 17H7V7'],
  arrowOut: ['M7 17L17 7M7 7h10v10'],
  wifiOff: ['M2 2l20 20M8.5 16.5a5 5 0 0 1 7 0M5 12.9a10 10 0 0 1 5.2-2.8M19 12.9a10 10 0 0 0-2.2-1.6M12 20h.01'],
  copy: ['M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1'],
  share: ['M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8', 'M16 6l-4-4-4 4', 'M12 2v13'],
  qr: ['M14 14h3v3h-3zM20 14v7M14 20h3'],
  search: ['M21 21l-4.3-4.3'],
  lock: ['M8 11V7a4 4 0 0 1 8 0v4'],
  more: ['M12 5h.01M12 12h.01M12 19h.01'],
  info: ['M12 8h.01M12 11v5'],
  scan: ['M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2M7 12h10'],
  bank: ['M3 10l9-6 9 6M5 10v8M9 10v8M15 10v8M19 10v8M3 21h18'],
};

export interface IconProps {
  name: IconName;
  size?: number;
  color?: string;
  strokeWidth?: number;
}

export const Icon: React.FC<IconProps> = ({
  name,
  size = 22,
  color = colors.black,
  strokeWidth = 2,
}) => {
  const common = {
    fill: 'none',
    stroke: color,
    strokeWidth: name === 'more' ? 3 : strokeWidth,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
  };

  return (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      accessibilityElementsHidden={true}
      importantForAccessibility="no-hide-descendants"
    >
      {name === 'settings' ? (
        <>
          <Circle cx="15" cy="6" r="2" {...common} />
          <Circle cx="9" cy="12" r="2" {...common} />
          <Circle cx="17" cy="18" r="2" {...common} />
        </>
      ) : null}
      {name === 'mic' ? <Rect x="9" y="2" width="6" height="12" rx="3" {...common} /> : null}
      {name === 'stop' ? <Rect x="6" y="6" width="12" height="12" rx="2" fill={color} /> : null}
      {name === 'keyboard' ? <Rect x="2" y="5" width="20" height="14" rx="2" {...common} /> : null}
      {name === 'users' ? <Circle cx="9" cy="8" r="4" {...common} /> : null}
      {name === 'clock' ? <Circle cx="12" cy="12" r="9" {...common} /> : null}
      {name === 'info' ? <Circle cx="12" cy="12" r="9" {...common} /> : null}
      {name === 'search' ? <Circle cx="11" cy="11" r="7" {...common} /> : null}
      {name === 'copy' ? <Rect x="9" y="9" width="13" height="13" rx="2" {...common} /> : null}
      {name === 'lock' ? <Rect x="4" y="11" width="16" height="10" rx="2" {...common} /> : null}
      {name === 'qr' ? (
        <>
          <Rect x="3" y="3" width="7" height="7" rx="1" {...common} />
          <Rect x="14" y="3" width="7" height="7" rx="1" {...common} />
          <Rect x="3" y="14" width="7" height="7" rx="1" {...common} />
        </>
      ) : null}
      {PATHS[name].map((d) => (
        <Path key={d} d={d} {...common} />
      ))}
    </Svg>
  );
};
