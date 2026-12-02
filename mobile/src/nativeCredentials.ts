export type ParsedCookieEntry = {
  name: string;
  value: string;
  domain: string;
  path: string;
};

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
      entries.push({ name, value, domain: defaultDomain, path: '/' });
    }
  }
  return entries;
}

/**
 * Parses BotArk-compatible Cue credentials into session cookies:
 * - JSON cookie array `[{ name, value, domain, path }]`
 * - JSON object `{ accessToken | sessionId | session_id | cookie | cookieHeader | cookies }`
 * - `Cookie: cue_session_id=...; ...` or `session_id=...`
 * - `Bearer <token>` or raw JWT `eyJ...`
 */
export function parseCueCredentialCookies(rawInput: string): ParsedCookieEntry[] {
  const trimmed = (rawInput ?? '').trim();
  if (!trimmed) throw new Error('Cue credential input cannot be empty.');

  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    const parsed: unknown = JSON.parse(trimmed);
    if (Array.isArray(parsed)) {
      const cookies: ParsedCookieEntry[] = [];
      for (const item of parsed) {
        if (!item || typeof item !== 'object') continue;
        const row = item as Record<string, unknown>;
        if (typeof row.name === 'string' && typeof row.value === 'string' && row.name.trim() && row.value.trim()) {
          const domain = typeof row.domain === 'string' && row.domain.trim() ? row.domain.trim() : '.cue.im';
          cookies.push({
            name: row.name.trim(),
            value: row.value.trim(),
            domain,
            path: typeof row.path === 'string' && row.path.trim() ? row.path.trim() : '/',
          });
        }
      }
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

  throw new Error('Unrecognized Cue credential format. Paste cue_session_id Cookie, Bearer JWT, or JSON.');
}

/**
 * Parses Muse credentials (`hatch_sess=...`, Cookie header, JSON cookie array, or raw `hatch_sess` token).
 */
export function parseMuseCredentialCookies(rawInput: string): ParsedCookieEntry[] {
  const trimmed = (rawInput ?? '').trim();
  if (!trimmed) throw new Error('Muse credential input cannot be empty.');

  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    const parsed: unknown = JSON.parse(trimmed);
    if (Array.isArray(parsed)) {
      const cookies: ParsedCookieEntry[] = [];
      for (const item of parsed) {
        if (!item || typeof item !== 'object') continue;
        const row = item as Record<string, unknown>;
        if (typeof row.name === 'string' && typeof row.value === 'string' && row.name.trim() && row.value.trim()) {
          const domain = typeof row.domain === 'string' && row.domain.trim() ? row.domain.trim() : '.muse.ai';
          cookies.push({
            name: row.name.trim(),
            value: row.value.trim(),
            domain,
            path: typeof row.path === 'string' && row.path.trim() ? row.path.trim() : '/',
          });
        }
      }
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

  throw new Error('Unrecognized Muse credential format. Paste hatch_sess Cookie or JSON.');
}
