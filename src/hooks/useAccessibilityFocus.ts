import React, { useEffect, useRef } from 'react';
import { AccessibilityInfo, findNodeHandle, Text } from 'react-native';

/**
 * Moves the screen reader (TalkBack / VoiceOver) focus to the returned element
 * whenever `key` changes — e.g. a payment going from Review to Processing to Verified.
 * Without this, TalkBack keeps focus on a button that no longer exists and the user
 * does not know the screen changed.
 */
export function useAccessibilityFocus(key: unknown) {
  const ref = useRef<React.ComponentRef<typeof Text>>(null);
  useEffect(() => {
    const timer = setTimeout(() => {
      const node = ref.current ? findNodeHandle(ref.current) : null;
      if (node) AccessibilityInfo.setAccessibilityFocus(node);
    }, 400);
    return () => clearTimeout(timer);
  }, [key]);
  return ref;
}
