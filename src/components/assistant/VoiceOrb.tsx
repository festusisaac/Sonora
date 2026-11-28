import React, { useEffect, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, StyleSheet, View } from 'react-native';
import { colors } from '../../theme/colors';
import { Icon } from '../sonora/Icon';

export type OrbState = 'idle' | 'listening' | 'thinking' | 'speaking' | 'offline' | 'paused' | 'unavailable';

export interface VoiceOrbProps {
  state: OrbState;
  /** Optional; the microphone button is the primary control in the design. */
  onPress?: () => void;
  size?: number;
}

const LISTEN_BARS = [44, 64, 36, 56, 30];
const SPEAK_BARS = [28, 52, 70, 44, 60, 34, 22];
const IDLE_BARS = [12, 20, 28, 20, 12];

function useReduceMotion(): boolean {
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled()
      .then(setReduce)
      .catch(() => {});
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduce);
    return () => sub.remove();
  }, []);
  return reduce;
}

function useLoop(active: boolean, duration: number, delay = 0): Animated.Value {
  const [value] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (!active) {
      value.stopAnimation();
      value.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.delay(delay),
        Animated.timing(value, {
          toValue: 1,
          duration,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(value, {
          toValue: 0,
          duration: 0,
          useNativeDriver: true,
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [active, duration, delay, value]);
  return value;
}

const Bar: React.FC<{ height: number; color: string; width?: number; animate: boolean; delay: number; speed: number }> = ({
  height,
  color,
  width = 6,
  animate,
  delay,
  speed,
}) => {
  const t = useLoop(animate, speed, delay);
  const scaleY = animate
    ? t.interpolate({ inputRange: [0, 0.5, 1], outputRange: [0.35, 1, 0.35] })
    : 1;
  return (
    <Animated.View
      style={{ width, height, borderRadius: width / 2, backgroundColor: color, transform: [{ scaleY }] }}
    />
  );
};

/**
 * Voice orb — the assistant's state, drawn from the SONORA voice-state system:
 * - idle: black orb, low static bars, slow breathe
 * - listening: yellow orb, black bars, black ripples
 * - thinking: black orb, three yellow dots, spinning ring
 * - speaking: black orb, live yellow equalizer, quiet rings
 * - offline: white orb, dashed outline, wifi-off
 * Shape + state label (rendered by the screen) always carry the meaning; Reduce
 * Motion keeps the shapes and drops the movement.
 */
export const VoiceOrb: React.FC<VoiceOrbProps> = ({ state, size = 200 }) => {
  const reduce = useReduceMotion();
  const move = !reduce;
  const orb = Math.round(size * 0.74);

  const ripple1 = useLoop(move && state === 'listening', 1800);
  const ripple2 = useLoop(move && state === 'listening', 1800, 900);
  const spin = useLoop(move && state === 'thinking', 1600);
  const breathe = useLoop(move && state === 'idle', 4000);

  const rippleStyle = (v: Animated.Value) => ({
    opacity: v.interpolate({ inputRange: [0, 1], outputRange: [0.7, 0] }),
    transform: [{ scale: v.interpolate({ inputRange: [0, 1], outputRange: [0.8, 1.35] }) }],
  });

  const label = {
    idle: 'Ready',
    listening: 'Listening',
    thinking: 'Thinking',
    speaking: 'Speaking',
    offline: 'Offline',
    paused: 'Paused, microphone off',
    unavailable: 'Unable to use the microphone',
  }[state];

  return (
    <View
      accessible={true}
      accessibilityRole="image"
      accessibilityLabel={`SONORA is ${label.toLowerCase()}`}
      style={[styles.frame, { width: size, height: size }]}
    >
      {state === 'listening' ? (
        <>
          <Animated.View style={[styles.ring, styles.rippleRing, { inset: 10 }, rippleStyle(ripple1)]} />
          <Animated.View style={[styles.ring, styles.rippleRing, { inset: 10 }, rippleStyle(ripple2)]} />
          <View style={[styles.orb, { width: orb, height: orb, borderRadius: orb / 2 }, styles.orbListening]}>
            {LISTEN_BARS.map((h, i) => (
              <Bar key={i} height={h} color={colors.black} animate={move} delay={i * 150} speed={900} />
            ))}
          </View>
        </>
      ) : null}

      {state === 'speaking' ? (
        <>
          <View style={[styles.ring, styles.quietRing, { inset: 0 }]} />
          <View style={[styles.ring, styles.quietRing, { inset: 18 }]} />
          <View style={[styles.orb, styles.orbDark, { width: orb, height: orb, borderRadius: orb / 2 }]}>
            {SPEAK_BARS.map((h, i) => (
              <Bar key={i} height={h} color={colors.yellow} animate={move} delay={i * 100} speed={700} />
            ))}
          </View>
        </>
      ) : null}

      {state === 'thinking' ? (
        <>
          <Animated.View
            style={[
              styles.ring,
              styles.spinRing,
              { inset: 14 },
              { transform: [{ rotate: spin.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] }) }] },
            ]}
          />
          <View style={[styles.orb, styles.orbDark, { width: orb, height: orb, borderRadius: orb / 2, gap: 10 }]}>
            <View style={styles.dot} />
            <View style={[styles.dot, { opacity: 0.6 }]} />
            <View style={[styles.dot, { opacity: 0.3 }]} />
          </View>
        </>
      ) : null}

      {state === 'idle' ? (
        <>
          <View style={[styles.ring, styles.quietRing, { inset: 18 }]} />
          <Animated.View
            style={[
              styles.orb,
              styles.orbDark,
              { width: orb, height: orb, borderRadius: orb / 2 },
              { transform: [{ scale: breathe.interpolate({ inputRange: [0, 0.5, 1], outputRange: [1, 1.04, 1] }) }] },
            ]}
          >
            {IDLE_BARS.map((h, i) => (
              <Bar key={i} height={h} color={colors.yellow} animate={false} delay={0} speed={0} />
            ))}
          </Animated.View>
        </>
      ) : null}

      {state === 'paused' || state === 'unavailable' ? (
        <View
          style={[
            styles.orb,
            state === 'paused' ? styles.orbPaused : styles.orbUnavailable,
            { width: orb, height: orb, borderRadius: orb / 2 },
          ]}
        >
          {state === 'paused' ? (
            [6, 6, 6, 6, 6].map((h, i) => (
              <Bar key={i} height={h} color={colors.secondary} animate={false} delay={0} speed={0} />
            ))
          ) : (
            <Icon name="mic" size={48} color={colors.danger} />
          )}
        </View>
      ) : null}

      {state === 'offline' ? (
        <View style={[styles.orb, styles.orbOffline, { width: orb, height: orb, borderRadius: orb / 2 }]}>
          <Icon name="wifiOff" size={48} />
        </View>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  frame: { alignItems: 'center', justifyContent: 'center' },
  ring: { position: 'absolute', borderRadius: 999 },
  rippleRing: { borderWidth: 2, borderColor: colors.black },
  quietRing: { borderWidth: 1.5, borderColor: colors.border },
  spinRing: { borderWidth: 3, borderColor: colors.border, borderTopColor: colors.black },
  orb: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  orbListening: { backgroundColor: colors.yellow, borderWidth: 3, borderColor: colors.black },
  orbDark: { backgroundColor: colors.black },
  orbPaused: { backgroundColor: colors.milky, borderWidth: 2, borderColor: colors.secondary },
  orbUnavailable: { backgroundColor: colors.dangerBackground, borderWidth: 3, borderColor: colors.danger },
  orbOffline: { backgroundColor: colors.white, borderWidth: 3, borderColor: colors.black, borderStyle: 'dashed' },
  dot: { width: 12, height: 12, borderRadius: 6, backgroundColor: colors.yellow },
});
