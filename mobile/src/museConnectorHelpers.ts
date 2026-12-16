export type MuseConnectorIconResolution = {
  iconUrl?: string;
  iconSlug?: string;
  inlineSvg?: string;
};

export type MuseConnectorBrandStyle = {
  bg: string;
  fg: string;
  glyph: string;
  vectorKey?: string;
};

const MUSE_ORIGIN = 'https://muse.ai';

const FALLBACK_PALETTE: ReadonlyArray<{ bg: string; fg: string }> = [
  { bg: '#2563EB', fg: '#FFFFFF' },
  { bg: '#7C3AED', fg: '#FFFFFF' },
  { bg: '#059669', fg: '#FFFFFF' },
  { bg: '#D97706', fg: '#FFFFFF' },
  { bg: '#DC2626', fg: '#FFFFFF' },
  { bg: '#0891B2', fg: '#FFFFFF' },
  { bg: '#4F46E5', fg: '#FFFFFF' },
  { bg: '#DB2777', fg: '#FFFFFF' },
  { bg: '#0D9488', fg: '#FFFFFF' },
  { bg: '#334155', fg: '#FFFFFF' },
];

type BrandRule = {
  matches: ReadonlyArray<string>;
  style: MuseConnectorBrandStyle;
};

const BRAND_RULES: ReadonlyArray<BrandRule> = [
  { matches: ['gmail', 'google_mail', 'googlemail'], style: { bg: '#FEE2E2', fg: '#EA4335', glyph: 'M', vectorKey: 'gmail' } },
  { matches: ['google_calendar', 'googlecalendar', 'gcal'], style: { bg: '#DBEAFE', fg: '#1D4ED8', glyph: '31', vectorKey: 'calendar' } },
  { matches: ['google_drive', 'googledrive', 'gdrive'], style: { bg: '#DCFCE7', fg: '#0F9D58', glyph: 'GD', vectorKey: 'drive' } },
  { matches: ['google_sheets', 'googlesheets', 'gsheets'], style: { bg: '#DCFCE7', fg: '#15803D', glyph: 'GS', vectorKey: 'sheets' } },
  { matches: ['google_docs', 'googledocs', 'gdocs'], style: { bg: '#DBEAFE', fg: '#2563EB', glyph: 'GD', vectorKey: 'docs' } },
  { matches: ['google_contacts', 'googlecontacts'], style: { bg: '#DBEAFE', fg: '#1A73E8', glyph: 'GC', vectorKey: 'contacts' } },
  { matches: ['google_tasks', 'googletasks'], style: { bg: '#DBEAFE', fg: '#1A73E8', glyph: '✓', vectorKey: 'tasks' } },
  { matches: ['google_slides', 'googleslides'], style: { bg: '#FEF3C7', fg: '#D97706', glyph: 'SL', vectorKey: 'slides' } },
  { matches: ['google_forms', 'googleforms'], style: { bg: '#EDE9FE', fg: '#673AB7', glyph: 'GF', vectorKey: 'forms' } },

  { matches: ['instagram', 'instagram_messages', 'instagram_dm'], style: { bg: '#FCE7F3', fg: '#E1306C', glyph: 'IG', vectorKey: 'instagram' } },
  { matches: ['facebook', 'fb'], style: { bg: '#DBEAFE', fg: '#1877F2', glyph: 'f', vectorKey: 'facebook' } },
  { matches: ['messenger', 'fb_messenger'], style: { bg: '#E0F2FE', fg: '#0084FF', glyph: 'M', vectorKey: 'messenger' } },
  { matches: ['threads', 'threads_messages'], style: { bg: '#18181B', fg: '#FFFFFF', glyph: '@', vectorKey: 'threads' } },
  { matches: ['whatsapp'], style: { bg: '#DCFCE7', fg: '#16A34A', glyph: 'WA', vectorKey: 'whatsapp' } },
  { matches: ['meta_business', 'metabusiness', 'business_suite'], style: { bg: '#DBEAFE', fg: '#0668E1', glyph: '∞', vectorKey: 'meta' } },
  { matches: ['spotify'], style: { bg: '#DCFCE7', fg: '#1DB954', glyph: '♫', vectorKey: 'spotify' } },
  { matches: ['opentable'], style: { bg: '#FEE2E2', fg: '#DA3743', glyph: 'OT', vectorKey: 'opentable' } },

  { matches: ['github'], style: { bg: '#24292F', fg: '#FFFFFF', glyph: 'GH', vectorKey: 'github' } },
  { matches: ['notion'], style: { bg: '#18181B', fg: '#FFFFFF', glyph: 'N', vectorKey: 'notion' } },
  { matches: ['slack'], style: { bg: '#F3E8FF', fg: '#4A154B', glyph: '#', vectorKey: 'slack' } },
  { matches: ['figma'], style: { bg: '#FFEDD5', fg: '#F24E1E', glyph: 'F', vectorKey: 'figma' } },
  { matches: ['linear'], style: { bg: '#E0E7FF', fg: '#5E6AD2', glyph: 'LN', vectorKey: 'linear' } },
  { matches: ['vercel'], style: { bg: '#111827', fg: '#FFFFFF', glyph: '▲', vectorKey: 'vercel' } },
  { matches: ['stripe'], style: { bg: '#EDE9FE', fg: '#635BFF', glyph: 'S', vectorKey: 'stripe' } },
  { matches: ['dropbox'], style: { bg: '#DBEAFE', fg: '#0061FF', glyph: 'DB', vectorKey: 'dropbox' } },
  { matches: ['zoom'], style: { bg: '#DBEAFE', fg: '#2D8CFF', glyph: 'Z', vectorKey: 'zoom' } },
  { matches: ['canva'], style: { bg: '#CFFAFE', fg: '#0891B2', glyph: 'C' } },
  { matches: ['shopify'], style: { bg: '#ECFCCB', fg: '#65A30D', glyph: 'SH' } },
  { matches: ['zapier'], style: { bg: '#FFEDD5', fg: '#EA580C', glyph: '*' } },
  { matches: ['asana'], style: { bg: '#FEE2E2', fg: '#F06A6A', glyph: 'AS' } },
  { matches: ['hubspot'], style: { bg: '#FFEDD5', fg: '#FF7A59', glyph: 'HS' } },
  { matches: ['zendesk'], style: { bg: '#03363D', fg: '#FFFFFF', glyph: 'ZD' } },
  { matches: ['xero'], style: { bg: '#E0F2FE', fg: '#0284C7', glyph: 'X' } },
  { matches: ['adobe'], style: { bg: '#FEE2E2', fg: '#DC2626', glyph: 'A' } },
  { matches: ['box'], style: { bg: '#DBEAFE', fg: '#0061D5', glyph: 'BX' } },
  { matches: ['klaviyo'], style: { bg: '#18181B', fg: '#FFFFFF', glyph: 'K' } },
  { matches: ['gusto'], style: { bg: '#FEE2E2', fg: '#F45D48', glyph: 'G' } },
  { matches: ['hootsuite'], style: { bg: '#143059', fg: '#FFFFFF', glyph: 'H' } },
  { matches: ['vidiq'], style: { bg: '#E0F2FE', fg: '#0284C7', glyph: 'vQ' } },
  { matches: ['replit'], style: { bg: '#FFEDD5', fg: '#F26207', glyph: 'R' } },
  { matches: ['lovable'], style: { bg: '#FFE4E6', fg: '#E11D48', glyph: '♥' } },
  { matches: ['printify'], style: { bg: '#DCFCE7', fg: '#16A34A', glyph: 'P' } },
  { matches: ['highlevel'], style: { bg: '#DBEAFE', fg: '#2563EB', glyph: 'HL' } },

  { matches: ['outlook', 'outlook_mail', 'outlook_calendar', 'outlook_contacts'], style: { bg: '#DBEAFE', fg: '#0078D4', glyph: 'O', vectorKey: 'outlook' } },
  { matches: ['tailscale'], style: { bg: '#27272A', fg: '#FFFFFF', glyph: 'TS' } },
  { matches: ['granola'], style: { bg: '#DCFCE7', fg: '#16A34A', glyph: 'GR' } },
  { matches: ['philips_hue', 'hue'], style: { bg: '#DBEAFE', fg: '#2563EB', glyph: 'HU' } },
  { matches: ['calendly'], style: { bg: '#DBEAFE', fg: '#006BFF', glyph: 'CL' } },
  { matches: ['todoist'], style: { bg: '#FEE2E2', fg: '#E44332', glyph: '✓', vectorKey: 'tasks' } },
  { matches: ['tessie'], style: { bg: '#FEE2E2', fg: '#CC0000', glyph: 'T' } },
  { matches: ['evernote'], style: { bg: '#DCFCE7', fg: '#00A82D', glyph: 'EN' } },
  { matches: ['1password', 'onepassword'], style: { bg: '#E0F2FE', fg: '#0094F5', glyph: '1P', vectorKey: 'lock' } },
  { matches: ['gumroad'], style: { bg: '#FCE7F3', fg: '#DB2777', glyph: 'GR' } },
  { matches: ['readwise'], style: { bg: '#DBEAFE', fg: '#2563EB', glyph: 'RW' } },
  { matches: ['runway'], style: { bg: '#111827', fg: '#FFFFFF', glyph: 'RW' } },
  { matches: ['eight_sleep', 'eightsleep'], style: { bg: '#1E293B', fg: '#FFFFFF', glyph: '8' } },
  { matches: ['withings'], style: { bg: '#E0F2FE', fg: '#0284C7', glyph: 'W' } },
  { matches: ['money_forward', 'moneyforward', 'money_forward_me'], style: { bg: '#FFEDD5', fg: '#F97316', glyph: 'MF' } },
  { matches: ['muse_mail', 'muse_email', 'muse_inbox', 'agent_inbox'], style: { bg: '#E0E7FF', fg: '#4F46E5', glyph: 'M', vectorKey: 'mail' } },
];

const CJK_BRAND_REGEXES: ReadonlyArray<{ re: RegExp; style: MuseConnectorBrandStyle }> = [
  { re: /google\s*\u65e5\u5386/i, style: { bg: '#DBEAFE', fg: '#1D4ED8', glyph: '31', vectorKey: 'calendar' } },
  { re: /google\s*\u4e91\u7aef\u786c\u76d8/i, style: { bg: '#DCFCE7', fg: '#0F9D58', glyph: 'GD', vectorKey: 'drive' } },
  { re: /google\s*\u8868\u683c/i, style: { bg: '#DCFCE7', fg: '#15803D', glyph: 'GS', vectorKey: 'sheets' } },
  { re: /google\s*\u6587\u6863/i, style: { bg: '#DBEAFE', fg: '#2563EB', glyph: 'GD', vectorKey: 'docs' } },
  { re: /google\s*\u901a\u8baf\u5f55/i, style: { bg: '#DBEAFE', fg: '#1A73E8', glyph: 'GC', vectorKey: 'contacts' } },
  { re: /google\s*\u4efb\u52a1/i, style: { bg: '#DBEAFE', fg: '#1A73E8', glyph: '✓', vectorKey: 'tasks' } },
  { re: /google\s*\u5e7b\u706f\u7247/i, style: { bg: '#FEF3C7', fg: '#D97706', glyph: 'SL', vectorKey: 'slides' } },
  { re: /google\s*\u8868\u5355/i, style: { bg: '#EDE9FE', fg: '#673AB7', glyph: 'GF', vectorKey: 'forms' } },
  { re: /outlook\s*\u90ae\u4ef6|outlook\s*\u65e5\u5386|outlook\s*\u8054\u7cfb\u4eba/i, style: { bg: '#DBEAFE', fg: '#0078D4', glyph: 'O', vectorKey: 'outlook' } },
  { re: /instagram\s*\u6d88\u606f/i, style: { bg: '#FCE7F3', fg: '#E1306C', glyph: 'IG', vectorKey: 'instagram' } },
  { re: /threads\s*\u6d88\u606f/i, style: { bg: '#18181B', fg: '#FFFFFF', glyph: '@', vectorKey: 'threads' } },
  { re: /meta\s*\u5546\u52a1\u7ba1\u7406/i, style: { bg: '#DBEAFE', fg: '#0668E1', glyph: '∞', vectorKey: 'meta' } },
  { re: /muse\s*\u90ae\u7bb1/i, style: { bg: '#E0E7FF', fg: '#4F46E5', glyph: 'M', vectorKey: 'mail' } },
  { re: /\u30de\u30cd\u30fc\u30d5\u30a9\u30ef\u30fc\u30c9/i, style: { bg: '#FFEDD5', fg: '#F97316', glyph: 'MF' } },
];

export function resolveMuseUrl(raw: unknown): string | undefined {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return undefined;
  if (/^data:image\//i.test(trimmed)) return trimmed;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (trimmed.startsWith('//')) return `https:${trimmed}`;
  if (trimmed.startsWith('/')) return `${MUSE_ORIGIN}${trimmed}`;
  return undefined;
}

export function resolveMuseConnectorIconSource(raw: Record<string, any>): MuseConnectorIconResolution {
  const urlFields = [
    raw.icon_url,
    raw.iconUrl,
    raw.logo_url,
    raw.logoUrl,
    raw.image_url,
    raw.imageUrl,
    raw.light_icon_url,
    raw.lightIconUrl,
    raw.dark_icon_url,
    raw.darkIconUrl,
    raw.icon,
  ];

  let iconUrl: string | undefined;
  let inlineSvg: string | undefined;
  let iconSlug: string | undefined;

  for (const candidate of urlFields) {
    if (typeof candidate !== 'string') continue;
    const trimmed = candidate.trim();
    if (!trimmed) continue;
    if (/^<svg[\s>]/i.test(trimmed)) {
      inlineSvg = inlineSvg || trimmed;
      continue;
    }
    const resolved = resolveMuseUrl(trimmed);
    if (resolved) {
      iconUrl = iconUrl || resolved;
      continue;
    }
    if (!iconSlug && /^[a-z0-9_.:-]+$/i.test(trimmed) && !trimmed.includes('://')) {
      iconSlug = trimmed.toLowerCase();
    }
  }

  return {
    ...(iconUrl ? { iconUrl } : {}),
    ...(iconSlug ? { iconSlug } : {}),
    ...(inlineSvg ? { inlineSvg } : {}),
  };
}

export function isMuseSvgUrl(url?: string): boolean {
  const clean = String(url || '').trim();
  if (!clean) return false;
  return /^data:image\/svg\+xml/i.test(clean) || /\.svg(\?|#|$)/i.test(clean);
}

export function decodeSvgDataUri(uri: string): string | null {
  const clean = String(uri || '').trim();
  if (!/^data:image\/svg\+xml/i.test(clean)) return null;
  const commaIdx = clean.indexOf(',');
  if (commaIdx < 0) return null;
  const header = clean.slice(0, commaIdx).toLowerCase();
  const body = clean.slice(commaIdx + 1);
  try {
    if (header.includes(';base64')) {
      const normalized = body.replace(/\s+/g, '');
      if (typeof atob === 'function') {
        const binary = atob(normalized);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
        const decoded = typeof TextDecoder === 'function' ? new TextDecoder('utf-8').decode(bytes) : binary;
        return /<svg[\s>]/i.test(decoded) ? decoded : null;
      }
      const nodeBuffer = (globalThis as { Buffer?: { from: (s: string, enc: string) => { toString: (enc: string) => string } } }).Buffer;
      if (nodeBuffer) {
        const decoded = nodeBuffer.from(normalized, 'base64').toString('utf8');
        return /<svg[\s>]/i.test(decoded) ? decoded : null;
      }
      return null;
    }
    const decoded = decodeURIComponent(body);
    return /<svg[\s>]/i.test(decoded) ? decoded : null;
  } catch {
    return null;
  }
}

function normalizeToken(value?: string): string {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[\s\-]+/g, '_')
    .replace(/[^a-z0-9_]/g, '')
    .replace(/^_+|_+$/g, '');
}

function deriveMonogram(name?: string, id?: string): string {
  const source = String(name || id || '?').trim();
  if (!source) return '?';
  const words = source.split(/[\s_-]+/).filter(Boolean);
  if (words.length >= 2 && /^[a-z0-9]/i.test(words[0]) && /^[a-z0-9]/i.test(words[1])) {
    return `${words[0][0]}${words[1][0]}`.toUpperCase();
  }
  const ascii = source.replace(/[^a-z0-9]/gi, '');
  if (ascii.length >= 2) return ascii.slice(0, 2).toUpperCase();
  if (ascii.length === 1) return ascii.toUpperCase();
  return Array.from(source)[0] || '?';
}

export function getMuseConnectorBrandStyle(connector: {
  id?: string;
  name?: string;
  iconSlug?: string;
  category?: string;
}): MuseConnectorBrandStyle {
  const tokens = [
    normalizeToken(connector.id),
    normalizeToken(connector.iconSlug),
    normalizeToken(connector.name),
  ].filter(Boolean);

  for (const rule of BRAND_RULES) {
    if (tokens.some(token => rule.matches.includes(token))) {
      return rule.style;
    }
  }

  const rawName = `${connector.name || ''} ${connector.id || ''}`;
  for (const cjkRule of CJK_BRAND_REGEXES) {
    if (cjkRule.re.test(rawName)) {
      return cjkRule.style;
    }
  }

  const hashSeed = String(connector.id || connector.name || 'muse').toLowerCase();
  let hash = 0;
  for (let i = 0; i < hashSeed.length; i += 1) {
    hash = (hash * 31 + hashSeed.charCodeAt(i)) >>> 0;
  }
  const palette = FALLBACK_PALETTE[hash % FALLBACK_PALETTE.length];
  return {
    bg: palette.bg,
    fg: palette.fg,
    glyph: deriveMonogram(connector.name, connector.id),
  };
}

export function isMuseHost(url: string): boolean {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    return host === 'muse.ai' || host.endsWith('.muse.ai');
  } catch {
    return false;
  }
}

export function isLikelyMuseOAuthCallbackUrl(url: string, hadExternalHost: boolean): boolean {
  const clean = String(url || '').trim();
  if (!clean) return false;
  if (!isMuseHost(clean)) return false;
  let parsed: URL;
  try {
    parsed = new URL(clean);
  } catch {
    return false;
  }
  const full = `${parsed.pathname}${parsed.search}${parsed.hash}`.toLowerCase();
  if (
    /oauth\/callback|connect\/callback|connector_auth|auth\/callback|consent_auth/.test(full)
    || /[?&](connected|status)=connected\b/.test(full)
    || /[?&]connector_connected=(1|true)\b/.test(full)
  ) {
    return true;
  }
  if (hadExternalHost && !/\/login|\/signin|\/auth\/start/i.test(parsed.pathname)) {
    return true;
  }
  return false;
}

export function buildMuseConnectorDeepLink(
  connectorId: string,
  action: 'connect' | 'reconnect' | 'add_account' | 'detail' = 'connect',
  connectorAccountId?: string,
): string {
  const cleanId = String(connectorId || '').trim();
  if (!cleanId) return `${MUSE_ORIGIN}/`;
  const encodedId = encodeURIComponent(cleanId);
  const lower = cleanId.toLowerCase();
  if (action === 'reconnect') {
    const cleanAccountId = String(connectorAccountId || '').trim();
    return cleanAccountId
      ? `${MUSE_ORIGIN}/connectors/reconnect/${encodedId}/${encodeURIComponent(cleanAccountId)}`
      : `${MUSE_ORIGIN}/connectors/reconnect/${encodedId}`;
  }
  if (action === 'add_account') {
    return `${MUSE_ORIGIN}/connectors/${encodedId}/accounts/link`;
  }
  if (action === 'detail') {
    return `${MUSE_ORIGIN}/c/${encodedId}`;
  }
  if (lower === 'meta_business') {
    return `${MUSE_ORIGIN}/connect/consent?service=meta_business`;
  }
  if (['instagram', 'instagram_messages', 'facebook', 'messenger', 'threads', 'threads_messages', 'whatsapp'].includes(lower)) {
    return `${MUSE_ORIGIN}/connect/ac?service=${encodedId}`;
  }
  return `${MUSE_ORIGIN}/connectors/connect/${encodedId}`;
}
