import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import {
  Screen,
  ScreenHeader,
  IconSquareButton,
  SText,
  AskSonoraButton,
  BottomTabBar,
  Notice,
} from '../../src/components/sonora/Primitives';
import { Button } from '../../src/components/sonora/Button';
import { Icon, IconName } from '../../src/components/sonora/Icon';
import { askSonora } from '../../src/components/sonora/askSonora';
import { useTransactionHistory } from '../../src/hooks/useTransactionHistory';
import { ContactService, Contact } from '../../src/services/contacts/contactService';
import { ProactiveGuidance } from '../../src/services/ai/proactiveGuidance';
import { VoicePrefs } from '../../src/services/preferences/voicePreferences';
import { TTSService } from '../../src/services/speech/tts';
import { HapticsService } from '../../src/services/device/haptics';
import { TransactionHistoryItem } from '../../src/types/transaction.types';
import { colors } from '../../src/theme/colors';

type Filter = 'All' | 'Incoming' | 'Outgoing';
const FILTERS: Filter[] = ['All', 'Incoming', 'Outgoing'];

function trim(amount: string): string {
  return amount.includes('.') ? amount.replace(/0+$/, '').replace(/\.$/, '') : amount;
}

function dayLabel(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return 'TODAY';
  if (d.toDateString() === yesterday.toDateString()) return 'YESTERDAY';
  return d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' }).toUpperCase();
}

function timeLabel(iso: string): string {
  return new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

/** 31 Activity */
export default function ActivityScreen() {
  const { history, isLoading, error, hasMore, loadMore, refreshHistory } = useTransactionHistory();
  const [filter, setFilter] = useState<Filter>('All');
  const [contacts, setContacts] = useState<Contact[]>([]);

  useEffect(() => {
    ContactService.getContacts().then(setContacts).catch(() => {});
  }, [history]);

  const nameFor = (address: string) =>
    contacts.find((c) => c.address === address)?.name || `…${address.slice(-4)}`;

  const groups = useMemo(() => {
    const filtered = history.filter(
      (t) => filter === 'All' || (filter === 'Incoming' ? t.direction === 'incoming' : t.direction === 'outgoing')
    );
    const out: { day: string; items: TransactionHistoryItem[] }[] = [];
    for (const item of filtered) {
      const day = dayLabel(item.createdAt);
      const last = out[out.length - 1];
      if (last && last.day === day) last.items.push(item);
      else out.push({ day, items: [item] });
    }
    return out;
  }, [history, filter]);

  const describe = (t: TransactionHistoryItem) => {
    const who = nameFor(t.counterparty);
    if (t.type === 'create_account') {
      return t.direction === 'incoming' ? `Wallet opened by ${who}` : `Opened account for ${who}`;
    }
    return t.direction === 'incoming' ? `Received from ${who}` : `Sent to ${who}`;
  };

  const readAloud = async () => {
    await HapticsService.selection();
    if (!history.length) {
      await TTSService.speak('No activity yet on this wallet.');
      return;
    }
    const lines = history.slice(0, 5).map((t, i) => {
      const amount = ProactiveGuidance.formatAmountForSpeech(t.amount, t.assetCode);
      return `${i + 1}. ${describe(t)}, ${VoicePrefs.get().speakMoney === 'always' ? amount + ', ' : ''}${dayLabel(t.createdAt).toLowerCase()} at ${timeLabel(t.createdAt)}, verified.`;
    });
    await TTSService.speak(`Your recent activity. ${lines.join(' ')}`);
  };

  return (
    <Screen
      footer={
        <>
          <View style={styles.askWrap}>
            <AskSonoraButton label="“Who sent me money?”" onPress={() => void askSonora()} />
          </View>
          <BottomTabBar />
        </>
      }
    >
      <ScreenHeader
        title="Your activity."
        backLabel="Back to assistant"
        right={<IconSquareButton icon="volume" label="Read recent activity aloud" strong onPress={() => void readAloud()} />}
      />

      <View accessibilityLabel="Filter transactions" style={styles.filters}>
        {FILTERS.map((f) => {
          const on = f === filter;
          return (
            <Pressable
              key={f}
              accessibilityRole="button"
              accessibilityLabel={`Show ${f.toLowerCase()} transactions`}
              accessibilityState={{ selected: on }}
              onPress={() => {
                void HapticsService.selection();
                setFilter(f);
              }}
              style={[styles.filter, on ? styles.filterOn : null]}
            >
              {on ? <Icon name="check" size={16} color={colors.white} strokeWidth={3} /> : null}
              <SText size={15} weight="600" color={on ? colors.white : colors.black}>
                {f}
              </SText>
            </Pressable>
          );
        })}
      </View>

      {error ? (
        <Notice kind="danger" icon="alert">
          Could not load activity. {error}
        </Notice>
      ) : null}

      {isLoading && !history.length ? <ActivityIndicator size="large" color={colors.black} /> : null}

      {!isLoading && !groups.length && !error ? (
        <Notice icon="info">No {filter === 'All' ? '' : `${filter.toLowerCase()} `}activity yet.</Notice>
      ) : null}

      {groups.map((g) => (
        <View key={g.day} style={styles.group}>
          <SText size={14} weight="700" tracking={1.1} color={colors.secondary} accessibilityRole="header">
            {g.day}
          </SText>
          {g.items.map((t) => {
            const incoming = t.direction === 'incoming';
            const icon: IconName = incoming ? 'arrowIn' : 'arrowOut';
            const amount = `${incoming ? '+' : '−'}${trim(t.amount)} ${t.assetCode}`;
            return (
              <Pressable
                key={t.id}
                accessibilityRole="button"
                accessibilityLabel={`${describe(t)}, ${trim(t.amount)} ${t.assetCode}, ${timeLabel(t.createdAt)}, verified`}
                accessibilityHint="Opens this payment on the public Stellar explorer"
                onPress={() =>
                  void WebBrowser.openBrowserAsync(`https://stellar.expert/explorer/testnet/tx/${t.transactionHash}`)
                }
                style={({ pressed }) => [styles.item, pressed ? styles.pressed : null]}
              >
                <View style={[styles.itemIcon, { backgroundColor: incoming ? colors.successBackground : colors.milky }]}>
                  <Icon name={icon} size={20} color={incoming ? colors.success : colors.black} strokeWidth={2.4} />
                </View>
                <View style={styles.flex}>
                  <SText size={16} weight="700" numberOfLines={1}>
                    {describe(t)}
                  </SText>
                  <SText size={14} color={colors.secondary}>
                    {timeLabel(t.createdAt)} · Verified
                  </SText>
                </View>
                <SText size={17} weight="700">
                  {amount}
                </SText>
              </Pressable>
            );
          })}
        </View>
      ))}

      {hasMore ? (
        <Button label="Load older activity" variant="secondary" loading={isLoading} onPress={() => void loadMore()} />
      ) : null}
      {history.length ? (
        <Button label="Refresh" variant="secondary" size="compact" onPress={() => void refreshHistory()} />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  pressed: { opacity: 0.75 },
  askWrap: { paddingHorizontal: 20, paddingVertical: 8 },
  filters: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  filter: {
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: 999,
    borderWidth: 2,
    borderColor: colors.black,
    backgroundColor: colors.white,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  filterOn: { backgroundColor: colors.black },
  group: { gap: 8 },
  item: {
    minHeight: 76,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    borderRadius: 18,
    backgroundColor: colors.white,
    borderWidth: 1.5,
    borderColor: colors.border,
  },
  itemIcon: { width: 44, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
});
