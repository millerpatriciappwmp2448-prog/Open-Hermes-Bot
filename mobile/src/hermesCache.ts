import { File, Paths } from 'expo-file-system';
import type { ChatPreferences } from './chatPreferences';
import type { Bot, Message, Thread } from './data';
import type { ModelRef } from './modelSelection';
import { museNative } from './museNative';
import { clearHiveArtifactCache, getHiveArtifactCacheBytes } from './hiveArtifacts';

const FILE_NAME = 'hermes-snapshot-v1.json';
const MAX_CACHED_MESSAGES_PER_THREAD = 50;
export const KEEP_RECENT_THREADS_ON_CLEAN = 8;
export const KEEP_RECENT_MESSAGES_ON_CLEAN = 20;
let storageQueue: Promise<unknown> = Promise.resolve();
let cachedSnapshot: HermesSnapshot | null = null;

export type HermesSnapshot = {
  hostUrl: string;
  bots: Bot[];
  threads: Thread[];
  messages: Record<string, Message[]>;
  pinnedOrder: string[];
  localPinned: Record<string, boolean>;
  modelPicks: Record<string, ModelRef>;
  chatPreferences: Record<string, ChatPreferences>;
};

const EMPTY: HermesSnapshot = {
  hostUrl: '',
  bots: [],
  threads: [],
  messages: {},
  pinnedOrder: [],
  localPinned: {},
  modelPicks: {},
  chatPreferences: {},
};

function file(): File {
  return new File(Paths.document, FILE_NAME);
}

export function trimCachedMessages(messages: Record<string, Message[]>): Record<string, Message[]> {
  const out: Record<string, Message[]> = {};
  for (const [threadId, rows] of Object.entries(messages || {})) {
    if (!Array.isArray(rows) || !rows.length) continue;
    out[threadId] = rows.slice(-MAX_CACHED_MESSAGES_PER_THREAD);
  }
  return out;
}

export async function readHermesSnapshot(): Promise<HermesSnapshot> {
  const operation = storageQueue.then(async () => {
    try {
      const target = file();
      if (!target.exists) {
        cachedSnapshot = null;
        return { ...EMPTY };
      }
      const value = JSON.parse(await target.text()) as Partial<HermesSnapshot>;
      const parsed: HermesSnapshot = {
        hostUrl: typeof value.hostUrl === 'string' ? value.hostUrl : '',
        bots: Array.isArray(value.bots) ? value.bots : [],
        threads: Array.isArray(value.threads) ? value.threads : [],
        messages: value.messages && typeof value.messages === 'object' ? value.messages : {},
        pinnedOrder: Array.isArray(value.pinnedOrder) ? value.pinnedOrder.filter((id): id is string => typeof id === 'string') : [],
        localPinned: value.localPinned && typeof value.localPinned === 'object' ? value.localPinned : {},
        modelPicks: value.modelPicks && typeof value.modelPicks === 'object' ? value.modelPicks : {},
        chatPreferences: value.chatPreferences && typeof value.chatPreferences === 'object' ? value.chatPreferences : {},
      };
      cachedSnapshot = parsed;
      return parsed;
    } catch {
      cachedSnapshot = null;
      return { ...EMPTY };
    }
  });
  storageQueue = operation.catch(() => undefined);
  return operation;
}

export async function writeHermesSnapshot(patch: Partial<HermesSnapshot>): Promise<void> {
  const operation = storageQueue.then(async () => {
    const destination = file();
    let previous: HermesSnapshot = { ...EMPTY };
    if (!destination.exists) {
      cachedSnapshot = null;
    } else if (cachedSnapshot) {
      previous = cachedSnapshot;
    } else {
      try {
        const parsed = JSON.parse(await destination.text()) as Partial<HermesSnapshot>;
        previous = {
          hostUrl: typeof parsed.hostUrl === 'string' ? parsed.hostUrl : '',
          bots: Array.isArray(parsed.bots) ? parsed.bots : [],
          threads: Array.isArray(parsed.threads) ? parsed.threads : [],
          messages: parsed.messages && typeof parsed.messages === 'object' ? parsed.messages : {},
          pinnedOrder: Array.isArray(parsed.pinnedOrder) ? parsed.pinnedOrder : [],
          localPinned: parsed.localPinned && typeof parsed.localPinned === 'object' ? parsed.localPinned : {},
          modelPicks: parsed.modelPicks && typeof parsed.modelPicks === 'object' ? parsed.modelPicks : {},
          chatPreferences: parsed.chatPreferences && typeof parsed.chatPreferences === 'object' ? parsed.chatPreferences : {},
        };
      } catch {
        previous = { ...EMPTY };
      }
    }
    const next: HermesSnapshot = {
      ...previous,
      ...patch,
      messages: patch.messages !== undefined ? trimCachedMessages(patch.messages) : previous.messages,
    };
    const temporary = new File(Paths.document, `${FILE_NAME}.${Date.now()}.tmp`);
    await temporary.write(JSON.stringify(next));
    await temporary.move(destination, { overwrite: true });
    cachedSnapshot = next;
  });
  storageQueue = operation.catch(() => undefined);
  await operation;
}

export async function clearHermesHostSnapshot(): Promise<void> {
  cachedSnapshot = null;
  const previous = await readHermesSnapshot();
  await writeHermesSnapshot({
    hostUrl: '',
    bots: [],
    threads: [],
    messages: Object.fromEntries(Object.entries(previous.messages).filter(([id]) => id.startsWith('bot:native:'))),
    modelPicks: {},
    chatPreferences: Object.fromEntries(Object.entries(previous.chatPreferences).filter(([id]) => id.startsWith('native:'))),
  });
}

function utf8ByteLength(text: string): number {
  if (!text) return 0;
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(text).length;
  return text.length;
}

export function formatCacheSize(bytes: number): string {
  const safe = Number.isFinite(bytes) ? Math.max(0, bytes) : 0;
  if (safe < 1024) return '0 KB';
  if (safe < 1024 * 1024) return `${Math.max(1, Math.round(safe / 1024))} KB`;
  return `${(safe / (1024 * 1024)).toFixed(1)} MB`;
}

export async function getLocalCacheBytes(): Promise<number> {
  let snapshotBytes = 0;
  try {
    const target = file();
    if (target.exists) {
      snapshotBytes = utf8ByteLength(await target.text());
    }
  } catch {
    snapshotBytes = 0;
  }
  let mediaBytes = 0;
  try {
    const raw = await museNative.getMediaCacheBytes?.();
    if (typeof raw === 'number' && Number.isFinite(raw)) mediaBytes = Math.max(0, raw);
  } catch {
    mediaBytes = 0;
  }
  let artifactBytes = 0;
  try {
    artifactBytes = await getHiveArtifactCacheBytes();
  } catch {
    artifactBytes = 0;
  }
  return snapshotBytes + mediaBytes + artifactBytes;
}

export function selectRecentProtectedThreadIds(
  threads: readonly Thread[],
  pinnedOrder: readonly string[],
  localPinned: Record<string, boolean>,
  fallbackIds: readonly string[] = [],
  limit = KEEP_RECENT_THREADS_ON_CLEAN,
): string[] {
  const orderMap = new Map(pinnedOrder.map((id, index) => [id, index]));
  const isPinned = (thread: Thread) => Boolean(localPinned[thread.id] || thread.pinned || orderMap.has(thread.id));
  const sorted = [...threads].sort((a, b) => {
    const aPin = isPinned(a);
    const bPin = isPinned(b);
    if (aPin !== bPin) return aPin ? -1 : 1;
    if (aPin && bPin) {
      const aOrd = orderMap.get(a.id) ?? Number.MAX_SAFE_INTEGER;
      const bOrd = orderMap.get(b.id) ?? Number.MAX_SAFE_INTEGER;
      if (aOrd !== bOrd) return aOrd - bOrd;
    }
    const diff = (b.lastActivityAt || 0) - (a.lastActivityAt || 0);
    if (diff !== 0) return diff;
    return 0;
  });
  const kept: string[] = [];
  for (const thread of sorted) {
    if (thread.id && !kept.includes(thread.id)) {
      kept.push(thread.id);
      if (kept.length >= limit) return kept;
    }
  }
  for (const id of fallbackIds) {
    if (id && !kept.includes(id)) {
      kept.push(id);
      if (kept.length >= limit) break;
    }
  }
  return kept;
}

export async function pruneLocalCacheKeepingRecent(
  threads: readonly Thread[],
  pinnedOrder: readonly string[],
  localPinned: Record<string, boolean>,
): Promise<{
  freedBytes: number;
  remainingBytes: number;
  keptThreadIds: string[];
  keptMessages: Record<string, Message[]>;
}> {
  const beforeBytes = await getLocalCacheBytes();
  const previous = await readHermesSnapshot();
  const keptThreadIds = selectRecentProtectedThreadIds(
    threads,
    pinnedOrder,
    localPinned,
    Object.keys(previous.messages || {}),
    KEEP_RECENT_THREADS_ON_CLEAN,
  );
  const keptSet = new Set(keptThreadIds);
  const keptMessages: Record<string, Message[]> = {};
  for (const [threadId, rows] of Object.entries(previous.messages || {})) {
    if (!keptSet.has(threadId) || !Array.isArray(rows) || !rows.length) continue;
    keptMessages[threadId] = rows.slice(-KEEP_RECENT_MESSAGES_ON_CLEAN);
  }
  await writeHermesSnapshot({ messages: keptMessages });
  try {
    await museNative.clearMediaCache?.();
  } catch {
    // Ignore optional native media cache clear errors
  }
  try {
    await clearHiveArtifactCache();
  } catch {
    // Ignore optional hive artifact cache clear errors
  }
  const remainingBytes = await getLocalCacheBytes();
  return {
    freedBytes: Math.max(0, beforeBytes - remainingBytes),
    remainingBytes,
    keptThreadIds,
    keptMessages,
  };
}
