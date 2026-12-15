import type { Message } from './data';

export type ChatSearchHit = {
  messageId: string;
  index: number;
  preview: string;
  matchedIn: 'text' | 'attachment' | 'artifact';
};

type SearchPart = {
  source: 'text' | 'attachment' | 'artifact';
  text: string;
};

export function collectMessageSearchParts(message: Message): SearchPart[] {
  const parts: SearchPart[] = [];
  if (message.text && message.text.trim()) {
    parts.push({ source: 'text', text: message.text.trim() });
  }
  if (message.attachment?.name && message.attachment.name.trim()) {
    parts.push({ source: 'attachment', text: message.attachment.name.trim() });
  }
  for (const art of message.artifacts || []) {
    if (!art) continue;
    const chunks: string[] = [];
    if (art.name) chunks.push(art.name);
    if (art.subtitle) chunks.push(art.subtitle);
    if (art.path) chunks.push(art.path);
    if (art.url) chunks.push(art.url);
    const cd = art.cardData;
    if (cd && typeof cd === 'object') {
      if (typeof cd.text === 'string') chunks.push(cd.text);
      if (typeof cd.markdown === 'string') chunks.push(cd.markdown);
      if (typeof cd.destination === 'string') chunks.push(cd.destination);
      for (const arr of [cd.items, cd.places, cd.ideas, cd.classes]) {
        if (!Array.isArray(arr)) continue;
        for (const entry of arr) {
          if (!entry || typeof entry !== 'object') continue;
          if (typeof entry.title === 'string') chunks.push(entry.title);
          if (typeof entry.name === 'string') chunks.push(entry.name);
          if (typeof entry.subtitle === 'string') chunks.push(entry.subtitle);
          if (typeof entry.summary === 'string') chunks.push(entry.summary);
        }
      }
    }
    const joined = chunks.map(s => String(s || '').trim()).filter(Boolean).join(' · ');
    if (joined) parts.push({ source: 'artifact', text: joined });
  }
  return parts;
}

function buildMatchSnippet(fullText: string, matchIndex: number, queryLen: number): string {
  const compact = fullText.replace(/\s+/g, ' ').trim();
  if (compact.length <= 120) return compact;
  const start = Math.max(0, matchIndex - 28);
  const end = Math.min(compact.length, start + Math.max(96, queryLen + 40));
  const prefix = start > 0 ? '…' : '';
  const suffix = end < compact.length ? '…' : '';
  return `${prefix}${compact.slice(start, end)}${suffix}`;
}

/**
 * Search conversation messages across body text, attachments, files, media names, and rich cards.
 */
export function searchThreadMessages(messages: Message[], rawQuery: string): ChatSearchHit[] {
  const needle = String(rawQuery || '').trim().toLowerCase();
  if (!needle) return [];
  const hits: ChatSearchHit[] = [];
  for (let i = 0; i < messages.length; i += 1) {
    const msg = messages[i];
    if (!msg || msg.notice) continue;
    const parts = collectMessageSearchParts(msg);
    for (const part of parts) {
      const idx = part.text.toLowerCase().indexOf(needle);
      if (idx >= 0) {
        hits.push({
          messageId: msg.id,
          index: i,
          preview: buildMatchSnippet(part.text, idx, needle.length),
          matchedIn: part.source,
        });
        break;
      }
    }
  }
  return hits;
}
