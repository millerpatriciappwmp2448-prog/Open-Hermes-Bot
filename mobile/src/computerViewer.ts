import * as SecureStore from 'expo-secure-store';

export const COMPUTER_VIEWER_KEY = 'hermes.mobile.computer-viewer';

export type ComputerViewerConfig = {
  defaultUrl?: string;
  perBot?: Record<string, string>;
};

export function normalizeViewerUrl(raw?: string | null): string {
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

export async function readComputerViewerConfig(): Promise<ComputerViewerConfig> {
  try {
    const raw = await SecureStore.getItemAsync(COMPUTER_VIEWER_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const row = parsed as Record<string, unknown>;
    const defaultUrl = typeof row.defaultUrl === 'string' ? normalizeViewerUrl(row.defaultUrl) : '';
    const perBot: Record<string, string> = {};
    if (row.perBot && typeof row.perBot === 'object' && !Array.isArray(row.perBot)) {
      for (const [botId, value] of Object.entries(row.perBot as Record<string, unknown>)) {
        const clean = typeof value === 'string' ? normalizeViewerUrl(value) : '';
        if (botId && clean) perBot[botId] = clean;
      }
    }
    return {
      ...(defaultUrl ? { defaultUrl } : {}),
      ...(Object.keys(perBot).length ? { perBot } : {}),
    };
  } catch {
    return {};
  }
}

export async function saveComputerViewerUrl(
  url: string,
  botId?: string,
): Promise<ComputerViewerConfig> {
  const current = await readComputerViewerConfig();
  const clean = normalizeViewerUrl(url);
  const next: ComputerViewerConfig = {
    ...(current.defaultUrl ? { defaultUrl: current.defaultUrl } : {}),
    ...(current.perBot ? { perBot: { ...current.perBot } } : {}),
  };
  if (botId) {
    if (!next.perBot) next.perBot = {};
    if (clean) next.perBot[botId] = clean;
    else delete next.perBot[botId];
    if (Object.keys(next.perBot).length === 0) delete next.perBot;
  } else if (clean) {
    next.defaultUrl = clean;
  } else {
    delete next.defaultUrl;
  }
  await SecureStore.setItemAsync(COMPUTER_VIEWER_KEY, JSON.stringify(next));
  return next;
}

export function resolveHermesViewerUrl(config: ComputerViewerConfig, botId?: string): string {
  if (botId && config.perBot?.[botId]) return config.perBot[botId];
  return config.defaultUrl || '';
}

export async function readNativeAccountStoreId(
  provider: 'cue' | 'muse',
  accountId: string,
): Promise<string> {
  const keys = provider === 'cue'
    ? ['hermes.cue.accounts', 'hermes.cue.account.v1']
    : ['hermes.muse.accounts', 'hermes.muse.account.v1'];
  for (const key of keys) {
    try {
      const raw = await SecureStore.getItemAsync(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        const found = parsed.find(
          item => item && typeof item === 'object' && (item as Record<string, unknown>).accountId === accountId,
        ) as Record<string, unknown> | undefined;
        if (typeof found?.sessionStoreId === 'string' && found.sessionStoreId) {
          return found.sessionStoreId;
        }
      } else if (parsed && typeof parsed === 'object') {
        const row = parsed as Record<string, unknown>;
        if (row.accountId === accountId && typeof row.sessionStoreId === 'string' && row.sessionStoreId) {
          return row.sessionStoreId;
        }
      }
    } catch {
      // Ignore malformed store entries.
    }
  }
  return '';
}
