import { Platform } from 'react-native';
import { requireNativeModule } from 'expo-modules-core';
import type { Bot, Message, Thread } from './data';

export type PersistedSearchHit = {
  threadId: string;
  messageId: string;
  botName: string;
  threadTitle: string;
  from: string;
  text: string;
  at: number;
};

export type SearchIndexStats = {
  ready: boolean;
  messages: number;
  threads: number;
};

type PilotSearchNative = {
  indexSearchMessages?: (
    threadId: string,
    botName: string,
    threadTitle: string,
    items: Array<{ id: string; from: string; text: string; at: number }>,
  ) => Promise<number>;
  searchIndexedMessages?: (query: string, limit: number) => Promise<PersistedSearchHit[]>;
  removeSearchThread?: (threadId: string) => Promise<boolean>;
  getSearchIndexStats?: () => Promise<SearchIndexStats>;
};

let cachedMod: PilotSearchNative | null = null;
function getNativeSearch(): PilotSearchNative | null {
  if (Platform.OS !== 'ios') return null;
  if (cachedMod) return cachedMod;
  try {
    cachedMod = requireNativeModule<PilotSearchNative>('HermesPilot');
  } catch {
    cachedMod = null;
  }
  return cachedMod;
}

const indexedSignatureByThread = new Map<string, string>();

export function resetSearchSyncCache(): void {
  indexedSignatureByThread.clear();
}

/**
 * Incrementally persists loaded thread messages into HermesCore's on-device SQLite FTS5 index.
 * Skips threads whose tail message signature has not changed since the last sync.
 */
export async function syncThreadsToSearchIndex(
  threads: Thread[],
  messagesByThread: Record<string, Message[]>,
  botById: (id: string) => Bot | undefined,
): Promise<number> {
  const mod = getNativeSearch();
  if (!mod?.indexSearchMessages) return 0;
  let totalIndexed = 0;

  for (const thread of threads) {
    const rows = messagesByThread[thread.id];
    if (!rows || rows.length === 0) continue;
    const tail = rows[rows.length - 1];
    const sig = `${rows.length}:${tail?.id || ''}:${(tail?.text || '').length}:${thread.name || ''}`;
    if (indexedSignatureByThread.get(thread.id) === sig) continue;

    const payload = rows
      .filter(m => !m.notice && !m.failed && typeof m.text === 'string' && m.text.trim().length > 0)
      .slice(-120)
      .map(m => ({
        id: m.id,
        from: m.from || '',
        text: m.text.slice(0, 4000),
        at: Number(m.createdAt) || 0,
      }));
    if (payload.length === 0) {
      indexedSignatureByThread.set(thread.id, sig);
      continue;
    }

    const botName = thread.kind === 'bot' && thread.botId
      ? (botById(thread.botId)?.name || thread.name || '')
      : (thread.name || '');
    try {
      const count = await mod.indexSearchMessages(thread.id, botName, thread.name || '', payload);
      totalIndexed += count;
      indexedSignatureByThread.set(thread.id, sig);
    } catch {
      // Ignore transient indexing errors.
    }
  }
  return totalIndexed;
}

export async function searchPersistedMessages(query: string, limit = 20): Promise<PersistedSearchHit[]> {
  const clean = String(query || '').trim();
  if (!clean) return [];
  const mod = getNativeSearch();
  if (!mod?.searchIndexedMessages) return [];
  try {
    const hits = await mod.searchIndexedMessages(clean, limit);
    return Array.isArray(hits) ? hits : [];
  } catch {
    return [];
  }
}

export async function removePersistedSearchThread(threadId: string): Promise<boolean> {
  indexedSignatureByThread.delete(threadId);
  const mod = getNativeSearch();
  if (!mod?.removeSearchThread) return false;
  try {
    return await mod.removeSearchThread(threadId);
  } catch {
    return false;
  }
}

export async function getPersistedSearchStats(): Promise<SearchIndexStats> {
  const mod = getNativeSearch();
  if (!mod?.getSearchIndexStats) return { ready: false, messages: 0, threads: 0 };
  try {
    return await mod.getSearchIndexStats();
  } catch {
    return { ready: false, messages: 0, threads: 0 };
  }
}
