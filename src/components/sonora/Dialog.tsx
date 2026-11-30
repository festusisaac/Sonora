import React, { useEffect } from 'react';
import { BackHandler, Modal, StyleSheet, View } from 'react-native';
import { create } from 'zustand';
import { SText } from './Primitives';
import { Button } from './Button';
import { Icon } from './Icon';
import { useAccessibilityFocus } from '../../hooks/useAccessibilityFocus';
import { TTSService } from '../../services/speech/tts';
import { HapticsService } from '../../services/device/haptics';
import { colors } from '../../theme/colors';

export interface DialogButton {
  text: string;
  style?: 'default' | 'cancel' | 'destructive';
  onPress?: () => void | Promise<void>;
}

interface DialogRequest {
  id: number;
  title: string;
  message?: string;
  buttons: DialogButton[];
}

interface DialogState {
  queue: DialogRequest[];
  push: (req: Omit<DialogRequest, 'id'>) => void;
  shift: () => void;
  remove: (id: number) => void;
}

let nextId = 1;

const useDialogStore = create<DialogState>((set) => ({
  queue: [],
  push: (req) => set((s) => ({ queue: [...s.queue, { ...req, id: nextId++ }] })),
  shift: () => set((s) => ({ queue: s.queue.slice(1) })),
  remove: (id) => set((s) => ({ queue: s.queue.filter((r) => r.id !== id) })),
}));

/**
 * SONORA-styled replacement for `Alert.alert` (same call signature).
 *
 * Accessibility:
 * - The title and message are spoken (ElevenLabs first, TalkBack as fallback).
 * - Screen-reader focus moves to the title when the dialog opens.
 * - The safe choice (cancel / keep) is always listed FIRST, so it is what TalkBack
 *   reaches first; destructive choices come last and are drawn in red.
 * - The Android back button chooses the safe option, never the destructive one.
 */
export const SonoraAlert = {
  /** Shows a dialog. Returns its id, so it can be closed when the user answers by voice. */
  alert(title: string, message?: string, buttons?: DialogButton[]): number {
    const id = nextId;
    useDialogStore.getState().push({
      title,
      message,
      buttons: buttons && buttons.length ? buttons : [{ text: 'OK' }],
    });
    return id;
  },
  /** Closes a dialog without running any button (the choice was made another way). */
  dismiss(id: number): void {
    useDialogStore.getState().remove(id);
  },
};

function orderSafeFirst(buttons: DialogButton[]): DialogButton[] {
  const rank = (b: DialogButton) => (b.style === 'cancel' ? 0 : b.style === 'destructive' ? 2 : 1);
  return [...buttons].sort((a, b) => rank(a) - rank(b));
}

/** Mount once at the app root. */
export const DialogHost: React.FC = () => {
  const current = useDialogStore((s) => s.queue[0]);
  const shift = useDialogStore((s) => s.shift);
  const titleRef = useAccessibilityFocus(current?.id);

  useEffect(() => {
    if (!current) return;
    void HapticsService.needsApproval();
    void TTSService.speak(current.message ? `${current.title}. ${current.message}` : current.title).catch(() => {});
  }, [current]);

  const choose = (b?: DialogButton) => {
    shift();
    if (b?.onPress) void b.onPress();
  };

  const safe = current?.buttons.find((b) => b.style === 'cancel');

  useEffect(() => {
    if (!current) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      choose(safe ?? (current.buttons.length === 1 ? current.buttons[0] : undefined));
      return true;
    });
    return () => sub.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current]);

  if (!current) return null;
  const ordered = orderSafeFirst(current.buttons);
  const hasDestructive = ordered.some((b) => b.style === 'destructive');
  const single = ordered.length === 1;

  return (
    <Modal
      visible
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={() => choose(safe ?? (single ? ordered[0] : undefined))}
    >
      <View style={styles.overlay}>
        <View accessibilityViewIsModal style={styles.sheet}>
          <View style={styles.head}>
            {hasDestructive ? (
              <View style={styles.warnIcon} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                <Icon name="alert" size={24} color={colors.danger} strokeWidth={2.2} />
              </View>
            ) : null}
            <SText ref={titleRef} size={22} weight="800" lineHeight={28} accessibilityRole="header" style={styles.flex}>
              {current.title}
            </SText>
          </View>
          {current.message ? (
            <SText size={17} color={colors.textBody} lineHeight={25}>
              {current.message}
            </SText>
          ) : null}
          <View style={styles.actions}>
            {ordered.map((b, i) => {
              const variant =
                b.style === 'destructive'
                  ? 'danger'
                  : b.style === 'cancel'
                    ? hasDestructive
                      ? 'primary'
                      : 'secondary'
                    : single || (!hasDestructive && i === ordered.length - 1)
                      ? 'primary'
                      : 'secondary';
              return (
                <Button
                  key={`${b.text}-${i}`}
                  label={b.text}
                  variant={variant}
                  onPress={() => choose(b)}
                />
              );
            })}
          </View>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  flex: { flex: 1 },
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(23,23,23,0.6)',
    justifyContent: 'flex-end',
    padding: 12,
  },
  sheet: {
    backgroundColor: colors.milky,
    borderRadius: 28,
    borderWidth: 2,
    borderColor: colors.black,
    padding: 22,
    gap: 14,
    marginBottom: 12,
  },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  warnIcon: {
    width: 44,
    height: 44,
    borderRadius: 14,
    backgroundColor: colors.dangerBackground,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actions: { gap: 10, marginTop: 4 },
});
