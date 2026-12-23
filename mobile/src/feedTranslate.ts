export type FeedTranslationResult = {
  title: string;
  summary?: string;
  kicker?: string;
  provider: 'google' | 'mymemory';
};

const MAX_CACHE_ENTRIES = 120;
const translationCache = new Map<string, FeedTranslationResult>();

/**
 * Detect whether a feed card is predominantly non-Chinese (English / Latin text)
 * so we display an X/Twitter-style inline "翻译动态" toggle on English cards
 * while keeping native Chinese cards uncluttered.
 */
export function needsChineseTranslation(text: string): boolean {
  const cleaned = String(text || '')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/[0-9._:/\\@#%&*+=~`|()[\]{}<>"'?!,;—–-]+/g, ' ')
    .trim();
  if (!cleaned) return false;
  const latinMatches = cleaned.match(/[A-Za-z]/g);
  const cjkMatches = cleaned.match(/[\u4e00-\u9fff]/g);
  const enWordMatches = cleaned.match(/[A-Za-z]{2,}/g);
  const lowerWordMatches = cleaned.match(/\b[a-z]{2,}\b/g);
  const latin = latinMatches ? latinMatches.length : 0;
  const cjk = cjkMatches ? cjkMatches.length : 0;
  const enWords = enWordMatches ? enWordMatches.length : 0;
  const lowerWords = lowerWordMatches ? lowerWordMatches.length : 0;
  if (latin < 12 || enWords < 3) return false;
  if (cjk === 0) return true;
  return lowerWords >= 4 && latin / cjk >= 3.5;
}

function buildCacheKey(id: string, title: string, summary?: string, kicker?: string): string {
  return `${id}::${kicker || ''}::${title}::${(summary || '').slice(0, 120)}`;
}

export function getCachedFeedTranslation(
  id: string,
  title: string,
  summary?: string,
  kicker?: string,
): FeedTranslationResult | null {
  return translationCache.get(buildCacheKey(id, title, summary, kicker)) ?? null;
}

export function clearFeedTranslationCache(): void {
  translationCache.clear();
}

async function fetchWithTimeout(
  url: string,
  timeoutMs: number,
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    return await fetchImpl(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      ...(controller ? { signal: controller.signal } : {}),
    });
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function translateViaGoogleGtx(
  text: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string | null> {
  const clean = text.trim();
  if (!clean) return '';
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=zh-CN&dt=t&q=${encodeURIComponent(clean)}`;
  const res = await fetchWithTimeout(url, 4500, fetchImpl);
  if (!res.ok) return null;
  const data = (await res.json()) as unknown;
  if (!Array.isArray(data) || !Array.isArray(data[0])) return null;
  const translated = (data[0] as unknown[])
    .map(seg => (Array.isArray(seg) && typeof seg[0] === 'string' ? seg[0] : ''))
    .join('')
    .trim();
  return translated || null;
}

function splitForMyMemory(text: string, maxLen = 450): string[] {
  const clean = text.trim();
  if (clean.length <= maxLen) return [clean];
  const chunks: string[] = [];
  let rest = clean;
  while (rest.length > maxLen) {
    let cut = rest.lastIndexOf('. ', maxLen);
    if (cut < 120) cut = rest.lastIndexOf('\n', maxLen);
    if (cut < 120) cut = rest.lastIndexOf(' ', maxLen);
    if (cut < 80) cut = maxLen;
    else cut += 1;
    chunks.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) chunks.push(rest);
  return chunks;
}

async function translateViaMyMemory(
  text: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string | null> {
  const parts = splitForMyMemory(text);
  const out: string[] = [];
  for (const part of parts) {
    const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(part)}&langpair=en|zh-CN`;
    const res = await fetchWithTimeout(url, 6000, fetchImpl);
    if (!res.ok) return null;
    const data = (await res.json()) as { responseData?: { translatedText?: string } };
    const translated = String(data?.responseData?.translatedText || '').trim();
    if (!translated || /MYMEMORY WARNING/i.test(translated)) return null;
    out.push(translated);
  }
  return out.join(' ').trim() || null;
}

async function translateSingleText(
  text: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ text: string; provider: 'google' | 'mymemory' }> {
  const clean = text.trim();
  if (!clean) return { text: '', provider: 'google' };
  try {
    const g = await translateViaGoogleGtx(clean, fetchImpl);
    if (g) return { text: g, provider: 'google' };
  } catch {
    // Fall back to MyMemory when Google Translate is unreachable.
  }
  try {
    const mm = await translateViaMyMemory(clean, fetchImpl);
    if (mm) return { text: mm, provider: 'mymemory' };
  } catch {
    // Handled below.
  }
  throw new Error('Translation service unavailable');
}

export async function translateFeedEntryToZh(
  entry: { id: string; title: string; summary?: string; kicker?: string },
  fetchImpl: typeof fetch = fetch,
): Promise<FeedTranslationResult> {
  const key = buildCacheKey(entry.id, entry.title, entry.summary, entry.kicker);
  const cached = translationCache.get(key);
  if (cached) return cached;

  const needTitle = Boolean(entry.title && needsChineseTranslation(entry.title));
  const needSummary = Boolean(entry.summary && needsChineseTranslation(entry.summary));
  const needKicker = Boolean(entry.kicker && needsChineseTranslation(entry.kicker));

  const [titleRes, summaryRes, kickerRes] = await Promise.all([
    needTitle || (!needSummary && entry.title)
      ? translateSingleText(entry.title, fetchImpl)
      : Promise.resolve({ text: entry.title, provider: 'google' as const }),
    needSummary && entry.summary
      ? translateSingleText(entry.summary, fetchImpl)
      : Promise.resolve(entry.summary ? { text: entry.summary, provider: 'google' as const } : null),
    needKicker && entry.kicker
      ? translateSingleText(entry.kicker, fetchImpl)
      : Promise.resolve(entry.kicker ? { text: entry.kicker, provider: 'google' as const } : null),
  ]);

  const result: FeedTranslationResult = {
    title: titleRes.text || entry.title,
    ...(summaryRes ? { summary: summaryRes.text || entry.summary } : {}),
    ...(kickerRes ? { kicker: kickerRes.text || entry.kicker } : {}),
    provider: titleRes.provider === 'mymemory' || summaryRes?.provider === 'mymemory' ? 'mymemory' : 'google',
  };

  if (translationCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = translationCache.keys().next().value;
    if (oldest) translationCache.delete(oldest);
  }
  translationCache.set(key, result);
  return result;
}
