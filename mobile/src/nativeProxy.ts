import * as SecureStore from 'expo-secure-store';

export type NativeProxyScheme = 'http' | 'socks5';

export type NativeProxyConfig = {
  enabled: boolean;
  scheme: NativeProxyScheme;
  host: string;
  port: number;
  username?: string;
  password?: string;
};

export const NATIVE_PROXY_STORAGE_KEY = 'hermes.native.proxy.v1';

export const NATIVE_PROXY_DOMAINS = [
  'cue.im',
  'manus.im',
  'manus.ai',
  'manuscdn.com',
  'muse.ai',
  'metaaivm.com',
] as const;

export const DEFAULT_NATIVE_PROXY_CONFIG: NativeProxyConfig = {
  enabled: false,
  scheme: 'http',
  host: '',
  port: 7890,
};

export function parseNativeProxyInput(raw: string, fallbackScheme: NativeProxyScheme = 'http'): NativeProxyConfig | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const withScheme = /^[a-z0-9]+:\/\//i.test(trimmed) ? trimmed : `${fallbackScheme}://${trimmed}`;
  try {
    const parsed = new URL(withScheme);
    const protocol = parsed.protocol.replace(/:$/, '').toLowerCase();
    const scheme: NativeProxyScheme = protocol.startsWith('socks') ? 'socks5' : 'http';
    const host = parsed.hostname.replace(/^\[|\]$/g, '').trim();
    const port = Number(parsed.port || (scheme === 'socks5' ? 1080 : 7890));
    if (!host || !Number.isInteger(port) || port < 1 || port > 65535) return null;
    const username = parsed.username ? decodeURIComponent(parsed.username) : undefined;
    const password = parsed.password ? decodeURIComponent(parsed.password) : undefined;
    return { enabled: true, scheme, host, port, username, password };
  } catch {
    return null;
  }
}

export function formatNativeProxyAddress(config: NativeProxyConfig): string {
  if (!config.host || !config.port) return '';
  const auth = config.username
    ? `${encodeURIComponent(config.username)}${config.password ? `:${encodeURIComponent(config.password)}` : ''}@`
    : '';
  return `${config.scheme}://${auth}${config.host}:${config.port}`;
}

export function formatRuleProxySnippet(format: 'clash' | 'surge' | 'qx'): string {
  if (format === 'clash') {
    return NATIVE_PROXY_DOMAINS.map(domain => `  - DOMAIN-SUFFIX,${domain},PROXY`).join('\n');
  }
  if (format === 'qx') {
    return NATIVE_PROXY_DOMAINS.map(domain => `HOST-SUFFIX,${domain},PROXY`).join('\n');
  }
  return NATIVE_PROXY_DOMAINS.map(domain => `DOMAIN-SUFFIX,${domain},PROXY`).join('\n');
}

export async function readNativeProxyConfig(): Promise<NativeProxyConfig> {
  try {
    const raw = await SecureStore.getItemAsync(NATIVE_PROXY_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_NATIVE_PROXY_CONFIG };
    const parsed = JSON.parse(raw) as Partial<NativeProxyConfig>;
    const scheme: NativeProxyScheme = parsed.scheme === 'socks5' ? 'socks5' : 'http';
    const host = typeof parsed.host === 'string' ? parsed.host.trim() : '';
    const port = typeof parsed.port === 'number' && Number.isInteger(parsed.port) && parsed.port >= 1 && parsed.port <= 65535 ? parsed.port : 7890;
    return {
      enabled: Boolean(parsed.enabled && host && port),
      scheme,
      host,
      port,
      username: typeof parsed.username === 'string' && parsed.username ? parsed.username : undefined,
      password: typeof parsed.password === 'string' && parsed.password ? parsed.password : undefined,
    };
  } catch {
    return { ...DEFAULT_NATIVE_PROXY_CONFIG };
  }
}

export async function applyNativeProxyConfig(config: NativeProxyConfig): Promise<void> {
  const payload = config.enabled && config.host && config.port
    ? {
        enabled: true,
        scheme: config.scheme,
        host: config.host.trim(),
        port: config.port,
        username: config.username || '',
        password: config.password || '',
      }
    : { enabled: false, scheme: 'http', host: '', port: 0, username: '', password: '' };
  const [{ cueNative }, { museNative }] = await Promise.all([
    import('./cueNative'),
    import('./museNative'),
  ]);
  await Promise.all([
    typeof cueNative.setProxyConfig === 'function' ? cueNative.setProxyConfig(payload).catch(() => undefined) : Promise.resolve(),
    typeof museNative.setProxyConfig === 'function' ? museNative.setProxyConfig(payload).catch(() => undefined) : Promise.resolve(),
  ]);
}

export async function saveNativeProxyConfig(config: NativeProxyConfig): Promise<NativeProxyConfig> {
  const normalized: NativeProxyConfig = {
    enabled: Boolean(config.enabled && config.host.trim() && config.port >= 1 && config.port <= 65535),
    scheme: config.scheme === 'socks5' ? 'socks5' : 'http',
    host: config.host.trim(),
    port: config.port >= 1 && config.port <= 65535 ? config.port : 7890,
    ...(config.username ? { username: config.username } : {}),
    ...(config.password ? { password: config.password } : {}),
  };
  await SecureStore.setItemAsync(NATIVE_PROXY_STORAGE_KEY, JSON.stringify(normalized));
  await applyNativeProxyConfig(normalized);
  return normalized;
}
