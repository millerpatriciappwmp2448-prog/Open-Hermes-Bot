export type ParsedCookieEntry = {
  name: string;
  value: string;
  domain: string;
  path: string;
  expires?: number;
  secure?: boolean;
  httpOnly?: boolean;
};

export type CookieExportFormat = 'json' | 'header' | 'netscape';

function looksLikeCueSessionCookie(name: string): boolean {
  const n = name.trim();
  if (!n) return false;
  return (
    n === 'cue_session_id' ||
    n === 'session_id' ||
    n === 'cue_session' ||
    n === '__Secure-cue.session_token' ||
    n === '__Secure-better-auth.session_token' ||
    /^(?:cue|manus)[_.-]?(?:session|token|auth)/i.test(n)
  );
}

function parseCookieHeaderPairs(raw: string, defaultDomain: string): ParsedCookieEntry[] {
  const cleaned = raw.replace(/^Cookie\s*:\s*/i, '').trim();
  const entries: ParsedCookieEntry[] = [];
  for (const part of cleaned.split(/[;\r\n]+/)) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const name = part.slice(0, eq).trim();
    const value = part.slice(eq + 1).trim();
    if (name && value) {
      entries.push({ name, value, domain: defaultDomain, path: '/', secure: true });
    }
  }
  return entries;
}

function looksLikeNetscapeCookieText(raw: string): boolean {
  if (/^#\s*(?:Netscape|HTTP Cookie)/im.test(raw)) return true;
  return raw.split(/\r?\n/).some(line => {
    const trimmed = line.trim();
    if (!trimmed || (trimmed.startsWith('#') && !trimmed.startsWith('#HttpOnly_'))) return false;
    return trimmed.split('\t').length >= 7;
  });
}

export function parseNetscapeCookies(raw: string, defaultDomain = '.muse.ai'): ParsedCookieEntry[] {
  const entries: ParsedCookieEntry[] = [];
  for (const rawLine of (raw ?? '').split(/\r?\n/)) {
    let line = rawLine.trim();
    if (!line) continue;
    let httpOnly = false;
    if (line.startsWith('#HttpOnly_')) {
      httpOnly = true;
      line = line.slice('#HttpOnly_'.length);
    } else if (line.startsWith('#')) {
      continue;
    }
    const parts = line.split('\t');
    if (parts.length < 7) continue;
    const domain = (parts[0] || '').trim() || defaultDomain;
    const path = (parts[2] || '').trim() || '/';
    const secure = (parts[3] || '').trim().toUpperCase() === 'TRUE';
    const rawExpires = Number((parts[4] || '').trim());
    const name = (parts[5] || '').trim();
    const value = parts.slice(6).join('\t').trim();
    if (!name || !value) continue;
    const entry: ParsedCookieEntry = { name, value, domain, path, secure, httpOnly };
    if (Number.isFinite(rawExpires) && rawExpires > 0) entry.expires = rawExpires;
    entries.push(entry);
  }
  return entries;
}

function parseJsonCookieArray(items: unknown[], defaultDomain: string): ParsedCookieEntry[] {
  const cookies: ParsedCookieEntry[] = [];
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    if (typeof row.name === 'string' && typeof row.value === 'string' && row.name.trim() && row.value.trim()) {
      const domain = typeof row.domain === 'string' && row.domain.trim() ? row.domain.trim() : defaultDomain;
      const rawExpiry = Number(row.expires ?? row.expirationDate ?? 0);
      const entry: ParsedCookieEntry = {
        name: row.name.trim(),
        value: row.value.trim(),
        domain,
        path: typeof row.path === 'string' && row.path.trim() ? row.path.trim() : '/',
      };
      if (Number.isFinite(rawExpiry) && rawExpiry > 0) entry.expires = rawExpiry;
      if (typeof row.secure === 'boolean') entry.secure = row.secure;
      if (typeof row.httpOnly === 'boolean') entry.httpOnly = row.httpOnly;
      cookies.push(entry);
    }
  }
  return cookies;
}

export function formatCookiesForExport(entries: ParsedCookieEntry[], format: CookieExportFormat): string {
  const cleaned: ParsedCookieEntry[] = [];
  const seenKey = new Set<string>();
  for (const item of entries || []) {
    const name = String(item?.name || '').trim();
    const value = String(item?.value || '').trim();
    if (!name || !value) continue;
    const domain = String(item?.domain || '').trim() || '.muse.ai';
    const path = String(item?.path || '').trim() || '/';
    const sig = `${name}|${domain.toLowerCase()}|${path}`;
    if (seenKey.has(sig)) continue;
    seenKey.add(sig);
    cleaned.push({
      name,
      value,
      domain,
      path,
      secure: item.secure !== false,
      httpOnly: Boolean(item.httpOnly),
      ...(typeof item.expires === 'number' && Number.isFinite(item.expires) && item.expires > 0
        ? { expires: Math.round(item.expires) }
        : {}),
    });
  }
  if (format === 'header') {
    const byName = new Map<string, string>();
    for (const item of cleaned) {
      byName.set(item.name, item.value);
    }
    return Array.from(byName.entries()).map(([k, v]) => `${k}=${v}`).join('; ');
  }
  if (format === 'netscape') {
    const fallbackExpiry = Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 30;
    const lines = ['# Netscape HTTP Cookie File', '# Exported by Hermes'];
    for (const item of cleaned) {
      const prefix = item.httpOnly ? '#HttpOnly_' : '';
      const includeSubdomains = item.domain.startsWith('.') ? 'TRUE' : 'FALSE';
      const secureFlag = item.secure === false ? 'FALSE' : 'TRUE';
      const expires = item.expires && item.expires > 0 ? Math.round(item.expires) : fallbackExpiry;
      lines.push(`${prefix}${item.domain}\t${includeSubdomains}\t${item.path}\t${secureFlag}\t${expires}\t${item.name}\t${item.value}`);
    }
    return `${lines.join('\n')}\n`;
  }
  return JSON.stringify(cleaned, null, 2);
}

/**
 * Parses BotArk-compatible Cue credentials into session cookies:
 * - JSON cookie array `[{ name, value, domain, path, expires?, secure?, httpOnly? }]`
 * - JSON object `{ accessToken | sessionId | session_id | cookie | cookieHeader | cookies }`
 * - Netscape `cookies.txt` format
 * - `Cookie: cue_session_id=...; ...` or `session_id=...`
 * - `Bearer <token>` or raw JWT `eyJ...`
 */
export function parseCueCredentialCookies(rawInput: string): ParsedCookieEntry[] {
  const trimmed = (rawInput ?? '').trim();
  if (!trimmed) throw new Error('Cue credential input cannot be empty.');

  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    const parsed: unknown = JSON.parse(trimmed);
    if (Array.isArray(parsed)) {
      const cookies = parseJsonCookieArray(parsed, '.cue.im');
      if (!cookies.some(cookie => looksLikeCueSessionCookie(cookie.name))) {
        throw new Error('Cookie JSON does not contain a Cue session cookie (cue_session_id or session_id).');
      }
      return cookies;
    }
    if (parsed && typeof parsed === 'object') {
      const obj = parsed as Record<string, unknown>;
      if (Array.isArray(obj.cookies)) {
        return parseCueCredentialCookies(JSON.stringify(obj.cookies));
      }
      const cookieHeader = typeof obj.cookie === 'string' ? obj.cookie : typeof obj.cookieHeader === 'string' ? obj.cookieHeader : '';
      if (cookieHeader.trim()) {
        return parseCueCredentialCookies(cookieHeader);
      }
      const token = [obj.accessToken, obj.access_token, obj.sessionId, obj.session_id, obj.token]
        .find(value => typeof value === 'string' && value.trim().length > 0) as string | undefined;
      if (token) {
        const clean = token.trim();
        return [
          { name: 'cue_session_id', value: clean, domain: '.cue.im', path: '/' },
          { name: 'session_id', value: clean, domain: '.manus.im', path: '/' },
        ];
      }
    }
    throw new Error('Cue JSON must include cue_session_id, session_id, accessToken, or cookies.');
  }

  if (looksLikeNetscapeCookieText(trimmed)) {
    const parsed = parseNetscapeCookies(trimmed, '.cue.im').filter(c => {
      const d = c.domain.toLowerCase().replace(/^\.+/, '');
      return d === 'cue.im' || d.endsWith('.cue.im') || d === 'manus.im' || d.endsWith('.manus.im');
    });
    if (!parsed.some(cookie => looksLikeCueSessionCookie(cookie.name))) {
      throw new Error('Netscape cookies.txt does not contain a Cue session cookie (cue_session_id or session_id).');
    }
    return parsed;
  }

  if (/^Cookie\s*:/i.test(trimmed) || (trimmed.includes('=') && /(?:cue_session|session_id|__Secure-)/i.test(trimmed))) {
    const pairs = parseCookieHeaderPairs(trimmed, '.cue.im');
    if (!pairs.length) throw new Error('No valid Cue cookie pairs found.');
    return pairs;
  }

  if (/^Bearer\s+\S+/i.test(trimmed)) {
    const token = trimmed.replace(/^Bearer\s+/i, '').trim();
    if (token.length < 12 || /\s/.test(token)) throw new Error('Invalid Bearer token.');
    return [
      { name: 'cue_session_id', value: token, domain: '.cue.im', path: '/' },
      { name: 'session_id', value: token, domain: '.manus.im', path: '/' },
    ];
  }

  if (/^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(trimmed)) {
    return [
      { name: 'cue_session_id', value: trimmed, domain: '.cue.im', path: '/' },
      { name: 'session_id', value: trimmed, domain: '.manus.im', path: '/' },
    ];
  }

  throw new Error('Unrecognized Cue credential format. Paste cue_session_id Cookie, Netscape cookies.txt, Bearer JWT, or JSON.');
}

/**
 * Parses Muse credentials (`hatch_sess=...`, Cookie header, Netscape `cookies.txt`, JSON cookie array, or raw `hatch_sess` token).
 */
export function parseMuseCredentialCookies(rawInput: string): ParsedCookieEntry[] {
  const trimmed = (rawInput ?? '').trim();
  if (!trimmed) throw new Error('Muse credential input cannot be empty.');

  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    const parsed: unknown = JSON.parse(trimmed);
    if (Array.isArray(parsed)) {
      const cookies = parseJsonCookieArray(parsed, '.muse.ai');
      if (!cookies.some(cookie => cookie.name === 'hatch_sess')) {
        throw new Error('Cookie JSON does not contain a Muse hatch_sess cookie.');
      }
      return cookies;
    }
    if (parsed && typeof parsed === 'object') {
      const obj = parsed as Record<string, unknown>;
      if (Array.isArray(obj.cookies)) return parseMuseCredentialCookies(JSON.stringify(obj.cookies));
      const cookieHeader = typeof obj.cookie === 'string' ? obj.cookie : typeof obj.cookieHeader === 'string' ? obj.cookieHeader : '';
      if (cookieHeader.trim()) return parseMuseCredentialCookies(cookieHeader);
      const token = [obj.hatch_sess, obj.hatchSess, obj.session, obj.token]
        .find(value => typeof value === 'string' && value.trim().length > 0) as string | undefined;
      if (token) {
        return [{ name: 'hatch_sess', value: token.trim(), domain: '.muse.ai', path: '/' }];
      }
    }
    throw new Error('Muse JSON must include hatch_sess or cookies.');
  }

  if (looksLikeNetscapeCookieText(trimmed)) {
    const parsed = parseNetscapeCookies(trimmed, '.muse.ai').filter(c => {
      const d = c.domain.toLowerCase().replace(/^\.+/, '');
      return d === 'muse.ai' || d.endsWith('.muse.ai');
    });
    if (!parsed.some(cookie => cookie.name === 'hatch_sess')) {
      throw new Error('Netscape cookies.txt does not contain a Muse hatch_sess cookie.');
    }
    return parsed;
  }

  if (/^Cookie\s*:/i.test(trimmed) || trimmed.includes('=')) {
    const pairs = parseCookieHeaderPairs(trimmed, '.muse.ai');
    if (!pairs.some(cookie => cookie.name === 'hatch_sess')) {
      throw new Error('Muse Cookie must include hatch_sess=...');
    }
    return pairs;
  }

  if (!/\s/.test(trimmed) && trimmed.length >= 16) {
    return [{ name: 'hatch_sess', value: trimmed, domain: '.muse.ai', path: '/' }];
  }

  throw new Error('Unrecognized Muse credential format. Paste hatch_sess Cookie, Netscape cookies.txt, or JSON.');
}
