import * as SecureStore from 'expo-secure-store';
import type { PushRelayConfig } from './api';

export const PUSH_RELAY_KEY = 'hermes.mobile.push-relay';

export const DEFAULT_PUSH_RELAY: PushRelayConfig = {
  enabled: false,
  kind: 'bark',
  url: '',
  token: '',
  group: 'Hermes Bot',
};

export function normalizePushRelayUrl(raw?: string | null): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return parsed.toString();
  } catch {
    return '';
  }
}

export function normalizePushRelayConfig(raw?: Partial<PushRelayConfig> | null): PushRelayConfig {
  const kind = raw?.kind === 'ntfy' || raw?.kind === 'webhook' ? raw.kind : 'bark';
  const url = normalizePushRelayUrl(raw?.url);
  return {
    enabled: Boolean(raw?.enabled && url),
    kind,
    url,
    token: (raw?.token || '').trim(),
    group: (raw?.group || 'Hermes Bot').trim().slice(0, 40) || 'Hermes Bot',
  };
}

export async function readLocalPushRelay(): Promise<PushRelayConfig> {
  try {
    const raw = await SecureStore.getItemAsync(PUSH_RELAY_KEY);
    if (!raw) return { ...DEFAULT_PUSH_RELAY };
    return normalizePushRelayConfig(JSON.parse(raw) as Partial<PushRelayConfig>);
  } catch {
    return { ...DEFAULT_PUSH_RELAY };
  }
}

export async function writeLocalPushRelay(config: PushRelayConfig): Promise<PushRelayConfig> {
  const normalized = normalizePushRelayConfig(config);
  await SecureStore.setItemAsync(PUSH_RELAY_KEY, JSON.stringify(normalized));
  return normalized;
}
