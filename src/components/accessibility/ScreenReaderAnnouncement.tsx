import React, { useEffect } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { ScreenReaderService } from '../../services/accessibility/screenReader';
import { TTSService } from '../../services/speech/tts';

export interface ScreenReaderAnnouncementProps {
  message: string;
}

/**
 * ScreenReaderAnnouncement
 *
 * - When TalkBack/VoiceOver is ON: the message is announced through the screen reader
 *   (unless SONORA just spoke the exact same text through it, to avoid duplicates).
 * - When the screen reader is OFF: SONORA's own voice handles spoken feedback, so this
 *   component stays silent and only keeps the latest status in the accessibility tree.
 *
 * No `accessibilityLiveRegion` is used, because live regions plus SONORA's voice would
 * produce two voices at once.
 */
export const ScreenReaderAnnouncement: React.FC<ScreenReaderAnnouncementProps> = ({
  message,
}) => {
  useEffect(() => {
    if (!message) return;
    if (!ScreenReaderService.isEnabled()) return;
    if (TTSService.wasRecentlyAnnounced(message)) return;
    ScreenReaderService.announce(message);
  }, [message]);

  if (!message) return null;

  return (
    <View
      accessible={true}
      accessibilityLabel={`Status: ${message}`}
      style={styles.srOnly}
    >
      <Text>{message}</Text>
    </View>
  );
};

const styles = StyleSheet.create({
  srOnly: {
    position: 'absolute',
    left: -10000,
    top: -10000,
    width: 1,
    height: 1,
    overflow: 'hidden',
  },
});
