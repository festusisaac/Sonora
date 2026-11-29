import Constants from 'expo-constants';
import { NativeModules } from 'react-native';

/**
 * Safe Environment Configuration
 * Only public Testnet parameters and gateway endpoints are exposed to the client bundle.
 */

function extractHost(uri?: string | null): string | null {
  if (!uri || typeof uri !== 'string') return null;
  const cleaned = uri.replace(/^https?:\/\//, '').split('/')[0];
  const host = cleaned.split(':')[0]?.trim();
  if (!host || host === 'localhost' || host === '127.0.0.1') return null;
  return host;
}

function resolveDefaultGatewayUrl(): string {
  const publicUrl = process.env.EXPO_PUBLIC_AI_GATEWAY_URL?.trim();
  if (publicUrl) {
    return publicUrl.replace(/\/+$/, '');
  }

  try {
    const candidates = [
      Constants.expoConfig?.hostUri,
      Constants.expoGoConfig?.debuggerHost,
      (NativeModules as { SourceCode?: { getConstants?: () => { scriptURL?: string }; scriptURL?: string } })?.SourceCode?.getConstants?.()?.scriptURL,
      (NativeModules as { SourceCode?: { scriptURL?: string } })?.SourceCode?.scriptURL,
    ];
    for (const candidate of candidates) {
      const host = extractHost(candidate);
      if (host) {
        return `http://${host}:3001`;
      }
    }
  } catch {
    // ignore
  }

  return 'http://192.168.1.101:3001';
}

export interface AppConfig {
  stellarNetwork: 'TESTNET';
  horizonUrl: string;
  networkPassphrase: string;
  usdcIssuer: string;
  isTestnet: boolean;
  aiGatewayUrl: string;
  aiGatewayToken: string;
  /** Domain that hosts .well-known/assetlinks.json for SONORA passkeys. */
  passkeyRpId: string;
}

function resolvePasskeyRpId(): string {
  const explicit = process.env.EXPO_PUBLIC_PASSKEY_RP_ID?.trim();
  if (explicit) return explicit;
  const gateway = process.env.EXPO_PUBLIC_AI_GATEWAY_URL?.trim();
  if (gateway && gateway.startsWith('https://')) {
    return gateway.replace(/^https:\/\//, '').split('/')[0].split(':')[0];
  }
  return 'sonora-ai-gateway.vercel.app';
}

export const ENV: AppConfig = {
  stellarNetwork: 'TESTNET',
  horizonUrl:
    process.env.EXPO_PUBLIC_HORIZON_URL || 'https://horizon-testnet.stellar.org',
  networkPassphrase:
    process.env.EXPO_PUBLIC_STELLAR_NETWORK_PASSPHRASE ||
    'Test SDF Network ; September 2015',
  usdcIssuer:
    process.env.EXPO_PUBLIC_USDC_TESTNET_ISSUER ||
    'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5',
  isTestnet: true,
  aiGatewayUrl: resolveDefaultGatewayUrl(),
  aiGatewayToken:
    process.env.EXPO_PUBLIC_AI_GATEWAY_TOKEN ||
    'sonora_dev_secret_auth_token_replace_in_prod',
  passkeyRpId: resolvePasskeyRpId(),
};
