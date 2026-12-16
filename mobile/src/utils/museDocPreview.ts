import { fetchMuseChatDocumentFile, museNative } from '../museNative';

export type MusePptxSlide = {
  index: number;
  title: string;
  body: string;
  notes?: string;
  imageUri?: string;
};

export type MusePptxExtractResult = {
  slideCount: number;
  slides: MusePptxSlide[];
};

const PPT_MIME_RE = /presentationml|ms-powerpoint|powerpoint|opendocument\.presentation/i;
const OFFICE_OR_PDF_EXT_RE = /\.(pptx?|pdf|docx?|xlsx?|odp|ods|odt|key)$/i;
const OFFICE_OR_PDF_MIME_RE = /pdf|presentation|powerpoint|wordprocessingml|msword|spreadsheetml|ms-excel|opendocument/i;

const thumbnailCache = new Map<string, string | null>();
const thumbnailInflight = new Map<string, Promise<string | null>>();

function cleanPathExt(raw?: string): string {
  if (!raw) return '';
  const noQuery = raw.split('?')[0].split('#')[0];
  const base = noQuery.split('/').pop() || '';
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
}

export function inferDocumentExtBadge(opts: {
  name?: string;
  path?: string;
  url?: string;
  mimeType?: string;
}): string {
  const fromPath = cleanPathExt(opts.path) || cleanPathExt(opts.url) || cleanPathExt(opts.name);
  if (fromPath && fromPath.length <= 6 && /^[a-z0-9]+$/.test(fromPath)) {
    return fromPath.toUpperCase();
  }
  const mime = String(opts.mimeType || '').toLowerCase();
  if (mime.includes('presentationml')) return 'PPTX';
  if (mime.includes('powerpoint')) return 'PPT';
  if (mime.includes('pdf')) return 'PDF';
  if (mime.includes('wordprocessingml')) return 'DOCX';
  if (mime.includes('msword')) return 'DOC';
  if (mime.includes('spreadsheetml')) return 'XLSX';
  if (mime.includes('ms-excel')) return 'XLS';
  if (mime.includes('markdown')) return 'MD';
  if (mime.includes('csv')) return 'CSV';
  if (mime.includes('json')) return 'JSON';
  if (mime.includes('html')) return 'HTML';
  if (mime.includes('text/plain')) return 'TXT';
  return 'FILE';
}

export function isPptDocument(opts: {
  name?: string;
  path?: string;
  url?: string;
  mimeType?: string;
}): boolean {
  const ext = cleanPathExt(opts.path) || cleanPathExt(opts.url) || cleanPathExt(opts.name);
  if (ext === 'ppt' || ext === 'pptx' || ext === 'odp') return true;
  return PPT_MIME_RE.test(String(opts.mimeType || ''));
}

export function isVisualOfficeOrPdfDocument(opts: {
  name?: string;
  path?: string;
  url?: string;
  mimeType?: string;
}): boolean {
  const target = `${opts.path || ''} ${opts.url || ''} ${opts.name || ''}`;
  if (OFFICE_OR_PDF_EXT_RE.test(target.split('?')[0])) return true;
  return OFFICE_OR_PDF_MIME_RE.test(String(opts.mimeType || ''));
}

export async function fetchMuseDocThumbnail(
  accountId: string,
  pathOrUrl?: string,
): Promise<string | null> {
  const cleanAcc = accountId.trim();
  const cleanTarget = String(pathOrUrl || '').trim();
  if (!cleanAcc || !cleanTarget || typeof museNative.fetchChatThumbnail !== 'function') {
    return null;
  }
  const key = `${cleanAcc}::${cleanTarget}`;
  if (thumbnailCache.has(key)) {
    return thumbnailCache.get(key) ?? null;
  }
  const existing = thumbnailInflight.get(key);
  if (existing) return existing;

  const task = museNative.fetchChatThumbnail(cleanAcc, cleanTarget)
    .then(uri => {
      const cleanUri = typeof uri === 'string' && uri.trim() ? uri.trim() : null;
      thumbnailCache.set(key, cleanUri);
      return cleanUri;
    })
    .catch(() => null)
    .finally(() => {
      thumbnailInflight.delete(key);
    });
  thumbnailInflight.set(key, task);
  return task;
}

export async function fetchMuseDocWithHints(
  accountId: string,
  pathOrUrl: string,
  fileName?: string,
  mimeType?: string,
): Promise<{ localUri: string; mimeType?: string; sizeBytes?: number } | null> {
  const cleanAcc = accountId.trim();
  const cleanSrc = pathOrUrl.trim();
  if (!cleanAcc || !cleanSrc) return null;
  if (typeof museNative.fetchChatDocument === 'function') {
    try {
      const res = await museNative.fetchChatDocument(cleanAcc, cleanSrc, fileName ?? null, mimeType ?? null);
      if (res?.localUri) return res;
    } catch {
      // Fall through to legacy helper below.
    }
  }
  return await fetchMuseChatDocumentFile(cleanAcc, cleanSrc, fileName);
}

export async function extractMusePptxSlides(fileUri: string): Promise<MusePptxExtractResult> {
  const cleanUri = String(fileUri || '').trim();
  if (!cleanUri || typeof museNative.extractPptxSlides !== 'function') {
    return { slideCount: 0, slides: [] };
  }
  try {
    const res = await museNative.extractPptxSlides(cleanUri);
    const slides = Array.isArray(res?.slides)
      ? res.slides
          .filter(s => s && typeof s === 'object')
          .map((s, idx) => ({
            index: Number.isFinite(Number(s.index)) ? Number(s.index) : idx + 1,
            title: String(s.title || '').trim(),
            body: String(s.body || '').trim(),
            notes: typeof s.notes === 'string' && s.notes.trim() ? s.notes.trim() : undefined,
            imageUri: typeof s.imageUri === 'string' && s.imageUri.trim() ? s.imageUri.trim() : undefined,
          }))
      : [];
    return {
      slideCount: Number(res?.slideCount) || slides.length,
      slides,
    };
  } catch {
    return { slideCount: 0, slides: [] };
  }
}
