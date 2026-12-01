import React, { useState } from 'react';
import { Pressable, Share, StyleSheet, TextInput, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import {
  Screen,
  ScreenHeader,
  SText,
  SectionLabel,
  Notice,
  AddressDisplay,
  AskSonoraButton,
} from '../../src/components/sonora/Primitives';
import { Button } from '../../src/components/sonora/Button';
import { Icon, IconName } from '../../src/components/sonora/Icon';
import { askSonora } from '../../src/components/sonora/askSonora';
import { ENV } from '../../src/config/env';
import { QrCodeDisplay } from '../../src/components/common/QrCodeDisplay';
import { ScreenReaderAnnouncement } from '../../src/components/accessibility/ScreenReaderAnnouncement';
import { useWalletStore } from '../../src/store/walletStore';
import { TTSService } from '../../src/services/speech/tts';
import { HapticsService } from '../../src/services/device/haptics';
import { colors } from '../../src/theme/colors';

const ExpandRow: React.FC<{ icon: IconName; label: string; open: boolean; onPress: () => void }> = ({
  icon,
  label,
  open,
  onPress,
}) => (
  <Pressable
    accessibilityRole="button"
    accessibilityLabel={label}
    accessibilityState={{ expanded: open }}
    onPress={onPress}
    style={({ pressed }) => [styles.expandRow, pressed ? styles.pressed : null]}
  >
    <Icon name={icon} size={22} />
    <SText size={16} weight="600" style={styles.flex}>
      {label}
    </SText>
    <Icon name={open ? 'chevronDown' : 'chevronRight'} size={22} />
  </Pressable>
);

/** SEP-0007 payment request link. */
function buildRequestUri(address: string, amount: string, asset: 'XLM' | 'USDC', memo: string): string {
  let uri = `web+stellar:pay?destination=${address}`;
  if (amount.trim()) uri += `&amount=${encodeURIComponent(amount.trim())}`;
  if (asset !== 'XLM') {
    // SEP-7 requires the issuer for non-native assets
    uri += `&asset_code=${encodeURIComponent(asset)}&asset_issuer=${encodeURIComponent(ENV.usdcIssuer)}`;
  }
  if (memo.trim()) uri += `&memo=${encodeURIComponent(memo.trim())}&memo_type=MEMO_TEXT`;
  return uri;
}

/** 30 Receive */
export default function ReceiveScreen() {
  const { publicKey } = useWalletStore();
  // Opened by voice: "show my QR code" (view=qr) or "request 20 XLM" (request=1 + details).
  // The assistant already said what is on screen, so nothing is spoken here.
  const params = useLocalSearchParams<{ view?: string; request?: string; amount?: string; asset?: string; memo?: string }>();
  const fromVoiceRequest = params.request === '1';
  const voiceAsset: 'XLM' | 'USDC' = params.asset?.toUpperCase() === 'USDC' ? 'USDC' : 'XLM';
  const [announcement, setAnnouncement] = useState('');
  const [showQr, setShowQr] = useState(params.view === 'qr');
  const [showRequest, setShowRequest] = useState(fromVoiceRequest);
  const [reqAmount, setReqAmount] = useState(fromVoiceRequest ? params.amount ?? '' : '');
  const [reqMemo, setReqMemo] = useState(fromVoiceRequest ? params.memo ?? '' : '');
  const [reqAsset, setReqAsset] = useState<'XLM' | 'USDC'>(fromVoiceRequest ? voiceAsset : 'XLM');
  const [generatedUri, setGeneratedUri] = useState<string | null>(() =>
    fromVoiceRequest && publicKey
      ? buildRequestUri(publicKey, params.amount ?? '', voiceAsset, params.memo ?? '')
      : null
  );

  const address = publicKey || '';

  if (!address) {
    return (
      <Screen>
        <ScreenHeader title="Receive funds." showTestnet />
        <SText size={18} color={colors.textBody} lineHeight={27}>
          Create or restore a wallet first, so you never share an address that cannot receive money.
        </SText>
        <Button label="Create new wallet" size="large" onPress={() => router.push('/wallet/create')} />
        <Button label="Restore existing wallet" variant="secondary" onPress={() => router.push('/wallet/restore')} />
      </Screen>
    );
  }

  const readAloud = async () => {
    await HapticsService.impactMedium();
    const groups = (address.match(/.{1,4}/g) ?? []).map((g) => g.split('').join(' '));
    await TTSService.speak(
      `Your Stellar address, in groups of four. ${groups.join('. ')}. That was the whole address. It ends in ${address.slice(-4).split('').join(' ')}.`
    );
  };

  const copy = async () => {
    await Clipboard.setStringAsync(address);
    await HapticsService.notificationSuccess();
    const msg = 'Address copied.';
    setAnnouncement(msg);
    await TTSService.speak(msg);
  };

  const share = async () => {
    await HapticsService.selection();
    try {
      await Share.share({ message: address, title: 'My Stellar address' });
    } catch {
      setAnnouncement('Could not open the share menu.');
    }
  };

  const createRequest = async () => {
    const uri = buildRequestUri(address, reqAmount, reqAsset, reqMemo);
    setGeneratedUri(uri);
    await HapticsService.notificationSuccess();
    const msg = `Payment request ready for ${reqAmount || 'any amount'} ${reqAsset}. Double tap Share request, or show the QR code to the sender.`;
    setAnnouncement(msg);
    await TTSService.speak(msg);
  };

  return (
    <Screen
      footer={
        <View style={styles.footer}>
          <AskSonoraButton onPress={() => void askSonora()} />
        </View>
      }
    >
      <ScreenReaderAnnouncement message={announcement} />
      <ScreenHeader title="Receive funds." backLabel="Back to assistant" showTestnet />

      <View accessibilityLabel="Your Stellar receiving address" style={styles.addressCard}>
        <SectionLabel>YOUR STELLAR ADDRESS · 56 CHARACTERS</SectionLabel>
        <AddressDisplay address={address} full />
        <SText size={14} color={colors.textBody}>
          Read aloud in groups of four. Say &quot;again&quot; to repeat.
        </SText>
      </View>

      <Button label="Read address aloud" size="large" icon="volume" onPress={() => void readAloud()} />
      <View style={styles.row10}>
        <Button label="Copy" variant="secondary" icon="copy" onPress={() => void copy()} style={styles.flex} />
        <Button label="Share" variant="secondary" icon="share" onPress={() => void share()} style={styles.flex} />
      </View>

      <ExpandRow
        icon="qr"
        label="Show QR code for a sighted sender"
        open={showQr}
        onPress={() => setShowQr((v) => !v)}
      />
      {showQr ? (
        <View style={styles.qrCard}>
          <QrCodeDisplay value={address} size={240} accessibilityLabel="QR code of your Stellar address. Show it to the sender." />
        </View>
      ) : null}

      <ExpandRow
        icon="plus"
        label="Request a specific amount"
        open={showRequest}
        onPress={() => setShowRequest((v) => !v)}
      />
      {showRequest ? (
        <View style={styles.requestCard}>
          <SText size={14} weight="600">
            Amount
          </SText>
          <TextInput
            value={reqAmount}
            onChangeText={setReqAmount}
            keyboardType="decimal-pad"
            placeholder="Any amount"
            placeholderTextColor={colors.secondary}
            accessibilityLabel="Requested amount"
            style={styles.input}
          />
          <View style={styles.row10}>
            <Button
              label="XLM"
              variant={reqAsset === 'XLM' ? 'dark' : 'secondary'}
              size="compact"
              onPress={() => setReqAsset('XLM')}
              style={styles.flex}
            />
            <Button
              label="USDC"
              variant={reqAsset === 'USDC' ? 'dark' : 'secondary'}
              size="compact"
              onPress={() => setReqAsset('USDC')}
              style={styles.flex}
            />
          </View>
          <SText size={14} weight="600">
            Memo (optional)
          </SText>
          <TextInput
            value={reqMemo}
            onChangeText={setReqMemo}
            placeholder="For example: rent June"
            placeholderTextColor={colors.secondary}
            accessibilityLabel="Memo for the request"
            style={styles.input}
          />
          <Button label="Create request" onPress={() => void createRequest()} />
          {generatedUri ? (
            <View style={styles.qrCard}>
              <QrCodeDisplay
                value={generatedUri}
                size={220}
                accessibilityLabel={`Payment request QR code for ${reqAmount || 'any amount'} ${reqAsset}`}
              />
              <Button
                label="Share request"
                variant="secondary"
                icon="share"
                onPress={() => void Share.share({ message: generatedUri, title: 'Stellar payment request' })}
              />
            </View>
          ) : null}
        </View>
      ) : null}

      <Notice icon="info">
        Only send from the <SText size={15} weight="700">Stellar Testnet</SText>. This wallet accepts XLM; USDC works after you enable it.
      </Notice>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  pressed: { opacity: 0.75 },
  row10: { flexDirection: 'row', gap: 10 },
  footer: { paddingHorizontal: 20, paddingBottom: 16, paddingTop: 8 },
  addressCard: {
    padding: 18,
    borderRadius: 24,
    backgroundColor: colors.white,
    borderWidth: 2,
    borderColor: colors.black,
    gap: 14,
  },
  expandRow: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: colors.border,
    backgroundColor: colors.white,
  },
  qrCard: {
    alignItems: 'center',
    gap: 12,
    padding: 16,
    borderRadius: 20,
    backgroundColor: colors.white,
    borderWidth: 1.5,
    borderColor: colors.border,
  },
  requestCard: {
    gap: 10,
    padding: 16,
    borderRadius: 20,
    backgroundColor: colors.white,
    borderWidth: 1.5,
    borderColor: colors.border,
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
});
