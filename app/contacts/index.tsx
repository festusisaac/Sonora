import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import { useContactDraftStore } from '../../src/store/contactDraftStore';
import { SonoraAIOrchestrator } from '../../src/services/ai/SonoraAIOrchestrator';
import * as Clipboard from 'expo-clipboard';
import {
  Screen,
  ScreenHeader,
  SText,
  Notice,
  AskSonoraButton,
  BottomTabBar,
} from '../../src/components/sonora/Primitives';
import { Button } from '../../src/components/sonora/Button';
import { Icon } from '../../src/components/sonora/Icon';
import { askSonora } from '../../src/components/sonora/askSonora';
import { ScreenReaderAnnouncement } from '../../src/components/accessibility/ScreenReaderAnnouncement';
import { ContactService, Contact } from '../../src/services/contacts/contactService';
import { HapticsService } from '../../src/services/device/haptics';
import { TTSService } from '../../src/services/speech/tts';
import { ProactiveGuidance } from '../../src/services/ai/proactiveGuidance';
import { useWalletStore } from '../../src/store/walletStore';
import { StellarTransactionHistoryService } from '../../src/services/stellar/stellarTransactionHistoryService';
import { colors } from '../../src/theme/colors';
import { SonoraAlert } from '../../src/components/sonora/Dialog';

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');
}

/** 32 Contacts */

export default function ContactsScreen() {
  const publicKey = useWalletStore((st) => st.publicKey);
  // The contact being added, shared with the voice conversation ("add a contact")
  const draft = useContactDraftStore();
  const adding = draft.active;
  const nameInput = draft.name;
  const addressInput = draft.address;
  const setNameInput = draft.setName;
  const setAddressInput = draft.setAddress;

  // Leaving the Contacts screen ends an unfinished contact (opening the scanner does not)
  useEffect(() => () => useContactDraftStore.getState().reset(), []);

  const [contacts, setContacts] = useState<Contact[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [isFindingSender, setIsFindingSender] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState('');

  const load = useCallback(async () => {
    setIsLoading(true);
    try {
      setContacts(await ContactService.getContacts());
    } catch {
      setAnnouncement('Could not load contacts.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    let mounted = true;
    ContactService.getContacts()
      .then((list) => {
        if (mounted) setContacts(list);
      })
      .catch(() => {})
      .finally(() => {
        if (mounted) setIsLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, []);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return contacts;
    return contacts.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.address.slice(-4).toLowerCase() === q ||
        (c.federationAddress ?? '').toLowerCase().includes(q)
    );
  }, [contacts, query]);

  const speak = async (msg: string) => {
    setAnnouncement(msg);
    await TTSService.speak(msg);
  };

  const save = async () => {
    setFormError(null);
    if (!nameInput.trim()) return setFormError('Please enter a name.');
    if (!addressInput.trim()) return setFormError('Please enter, scan or fill in an address.');
    setIsSaving(true);
    try {
      const added = await ContactService.addContactFromInput(nameInput, addressInput);
      await HapticsService.notificationSuccess();
      useContactDraftStore.getState().reset();
      await load();
      await speak(
        `Saved ${added.name}, address ending in ${ProactiveGuidance.formatAddressChecksumForSpeech(added.address, 4)}. You can now say: send 5 XLM to ${added.name}.`
      );
    } catch (err) {
      await HapticsService.notificationError();
      const msg = err instanceof Error ? err.message : 'Failed to save contact.';
      setFormError(msg);
      await speak(`Could not save the contact. ${msg}`);
    } finally {
      setIsSaving(false);
    }
  };

  const fillLastSender = async () => {
    if (!publicKey) return setFormError('Create or restore a wallet first.');
    setIsFindingSender(true);
    try {
      const page = await StellarTransactionHistoryService.getAccountPaymentHistory(publicKey, { limit: 20 });
      const last = page.items.find((i) => i.direction === 'incoming');
      if (!last) {
        setFormError('No one has paid this wallet yet.');
        await speak('No one has paid this wallet yet.');
        return;
      }
      setAddressInput(last.counterparty);
      setFormError(null);
      await speak(
        `Filled in the last sender, address ending in ${ProactiveGuidance.formatAddressChecksumForSpeech(last.counterparty, 4)}. Now type their name and double tap Save contact.`
      );
    } catch {
      setFormError('Could not load your recent payments.');
    } finally {
      setIsFindingSender(false);
    }
  };

  const pay = (c: Contact) => {
    void HapticsService.selection();
    router.push({ pathname: '/send', params: { recipient: c.address, label: c.name, fromContact: '1' } });
  };

  const more = (c: Contact) => {
    SonoraAlert.alert(c.name, `Address ending in ${c.address.slice(-4)}`, [
      {
        text: 'Copy address',
        onPress: async () => {
          await Clipboard.setStringAsync(c.address);
          await speak('Address copied.');
        },
      },
      {
        text: 'Delete contact',
        style: 'destructive',
        onPress: async () => {
          await ContactService.deleteContact(c.id);
          await HapticsService.impactLight();
          await load();
          await speak(`Deleted ${c.name}.`);
        },
      },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };

  return (
    <Screen
      footer={
        <>
          <View style={styles.askWrap}>
            <AskSonoraButton label="“Add Daniel as a contact”" onPress={() => void askSonora()} />
          </View>
          <BottomTabBar />
        </>
      }
    >
      <ScreenReaderAnnouncement message={announcement} />
      <ScreenHeader
        title="Your contacts."
        backLabel="Back to assistant"
        right={
          <Button
            label={adding ? 'Close' : 'Add'}
            icon={adding ? 'x' : 'plus'}
            size="compact"
            variant={adding ? 'secondary' : 'primary'}
            accessibilityLabel={adding ? 'Close add contact' : 'Add a contact'}
            onPress={() =>
              adding
                ? useContactDraftStore.getState().reset()
                : void SonoraAIOrchestrator.getInstance().startAddContact()
            }
            style={styles.addBtn}
          />
        }
      />

      {adding ? (
        <View accessibilityLabel="Add a contact" style={styles.addCard}>
          <SText size={14} weight="600">
            Name
          </SText>
          <TextInput
            value={nameInput}
            onChangeText={setNameInput}
            placeholder="e.g. Amara or Daniel Okafor"
            placeholderTextColor={colors.secondary}
            accessibilityLabel="Contact name"
            style={styles.input}
          />
          <SText size={14} weight="600">
            Stellar address or name*domain.com
          </SText>
          <TextInput
            value={addressInput}
            onChangeText={setAddressInput}
            placeholder="G… or name*domain.com"
            placeholderTextColor={colors.secondary}
            autoCapitalize="none"
            autoCorrect={false}
            accessibilityLabel="Stellar address or federation address"
            style={[styles.input, styles.mono]}
          />
          <View style={styles.row8}>
            <Button
              label="Scan QR code"
              icon="scan"
              variant="secondary"
              size="compact"
              onPress={() => router.push({ pathname: '/send/scan', params: { purpose: 'contact' } })}
              style={styles.flex}
            />
            <Button
              label={isFindingSender ? 'Finding…' : 'Use last sender'}
              variant="secondary"
              size="compact"
              disabled={isFindingSender}
              onPress={() => void fillLastSender()}
              style={styles.flex}
            />
          </View>
          {formError ? (
            <Notice kind="danger" icon="alert">
              {formError}
            </Notice>
          ) : null}
          <Button label="Save contact" loading={isSaving} onPress={() => void save()} />
        </View>
      ) : null}

      <View style={styles.searchCol}>
        <SText size={14} weight="600">
          Search contacts
        </SText>
        <View style={styles.search}>
          <Icon name="search" size={20} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Name or last 4 characters"
            placeholderTextColor={colors.secondary}
            accessibilityLabel="Search contacts by name or last 4 characters"
            style={styles.searchInput}
          />
        </View>
      </View>

      <Notice kind="warning" icon="alert">
        A valid address doesn&apos;t prove who owns it. Check with the person before saving.
      </Notice>

      {isLoading ? <ActivityIndicator size="large" color={colors.black} /> : null}

      {!isLoading && !contacts.length ? (
        <Notice icon="info">
          No contacts yet. Scan their QR code, use the last sender, or after someone pays you, say &quot;save sender as&quot; and their name.
        </Notice>
      ) : null}

      <View style={styles.list}>
        {visible.map((c) => (
          <View key={c.id} style={styles.row}>
            <View style={styles.avatar} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              <SText size={16} weight="800" color={colors.yellow}>
                {initials(c.name)}
              </SText>
            </View>
            <View
              style={styles.flex}
              accessible={true}
              accessibilityLabel={`${c.name}, ${c.federationAddress ? `${c.federationAddress}, ` : ''}address ending in ${c.address.slice(-4).split('').join(', ')}`}
            >
              <SText size={17} weight="700" numberOfLines={1}>
                {c.name}
              </SText>
              <SText size={14} color={colors.secondary} numberOfLines={1}>
                {c.federationAddress ? `${c.federationAddress} · ` : ''}ends{' '}
                <SText size={14} weight="700" mono>
                  {c.address.slice(-4)}
                </SText>
              </SText>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Pay ${c.name}`}
              onPress={() => pay(c)}
              style={({ pressed }) => [styles.payBtn, pressed ? styles.pressed : null]}
            >
              <SText size={15} weight="600">
                Pay
              </SText>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`More options for ${c.name}`}
              onPress={() => more(c)}
              style={({ pressed }) => [styles.moreBtn, pressed ? styles.pressed : null]}
            >
              <Icon name="more" size={22} />
            </Pressable>
          </View>
        ))}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  pressed: { opacity: 0.7 },
  askWrap: { paddingHorizontal: 20, paddingVertical: 8 },
  addBtn: { minHeight: 48, paddingHorizontal: 14 },
  addCard: {
    gap: 8,
    padding: 16,
    borderRadius: 20,
    backgroundColor: colors.white,
    borderWidth: 2,
    borderColor: colors.black,
  },
  input: {
    minHeight: 52,
    borderRadius: 16,
    borderWidth: 2,
    borderColor: colors.black,
    backgroundColor: colors.white,
    paddingHorizontal: 14,
    fontSize: 16,
    color: colors.black,
    fontFamily: 'Inter_400Regular',
  },
  mono: { fontFamily: 'monospace' },
  row8: { flexDirection: 'row', gap: 8 },
  searchCol: { gap: 6 },
  search: {
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    borderRadius: 16,
    borderWidth: 2,
    borderColor: colors.black,
    backgroundColor: colors.white,
  },
  searchInput: { flex: 1, fontSize: 16, color: colors.black, fontFamily: 'Inter_400Regular', minHeight: 48 },
  list: { gap: 10 },
  row: {
    minHeight: 76,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingLeft: 14,
    paddingRight: 8,
    borderRadius: 18,
    backgroundColor: colors.white,
    borderWidth: 1.5,
    borderColor: colors.border,
  },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.black,
    alignItems: 'center',
    justifyContent: 'center',
  },
  payBtn: {
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: colors.black,
    backgroundColor: colors.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  moreBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
});
