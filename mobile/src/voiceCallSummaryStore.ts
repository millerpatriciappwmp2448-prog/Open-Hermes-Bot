import { useEffect, useSyncExternalStore } from 'react';
import { Platform } from 'react-native';
import { File, Paths } from 'expo-file-system';
import type { Message } from './data';
import type { VoiceCallSummaryPayload, VoiceCallTranscriptTurn } from './components/VoiceCallSummaryCard';

export type StoredVoiceCallSummary = VoiceCallSummaryPayload & {
  id: string;
  threadId: string;
  startedAt?: number;
  endedAt: number;
  /** Optional last message id present when the call ended, used as fallback ordering when messages lack timestamps. */
  afterMessageId?: string;
};

export type AddVoiceCallSummaryInput = {
  id?: string;
  durationSec: number;
  turns: VoiceCallTranscriptTurn[];
  startedAt?: number;
  endedAt?: number;
  afterMessageId?: string;
};

export type ChatTimelineEntry =
  | { kind: 'message'; message: Message; messageIndex: number }
  | { kind: 'call_summary'; summary: StoredVoiceCallSummary };

const FILE_NAME = 'voice-call-summaries-v1.json';
const MAX_SUMMARIES_PER_THREAD = 30;
const MAX_THREADS = 100;
const MAX_TURNS_PER_CALL = 80;
const EMPTY_SUMMARIES: StoredVoiceCallSummary[] = [];

let summariesByThread: Record<string, StoredVoiceCallSummary[]> = {};
let hydrated = false;
let hydrating: Promise<void> | null = null;
let storageQueue: Promise<unknown> = Promise.resolve();
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // Ignore subscriber errors.
    }
  }
}

function normalizeEpochMs(raw?: number): number | undefined {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) return undefined;
  return raw < 1_000_000_000_000 ? raw * 1000 : raw;
}

function sanitizeTurns(raw: unknown): VoiceCallTranscriptTurn[] {
  if (!Array.isArray(raw)) return [];
  const out: VoiceCallTranscriptTurn[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    const role = row.role === 'user' ? 'user' : row.role === 'assistant' ? 'assistant' : null;
    const text = typeof row.text === 'string' ? row.text.trim() : '';
    if (!role || !text) continue;
    out.push({ role, text: text.slice(0, 2000) });
    if (out.length >= MAX_TURNS_PER_CALL) break;
  }
  return out;
}

function sanitizeEntry(threadId: string, raw: unknown): StoredVoiceCallSummary | null {
  if (!raw || typeof raw !== 'object') return null;
  const row = raw as Record<string, unknown>;
  const id = typeof row.id === 'string' && row.id.trim() ? row.id.trim() : '';
  const durationSec = typeof row.durationSec === 'number' && Number.isFinite(row.durationSec)
    ? Math.max(0, Math.round(row.durationSec))
    : 0;
  const turns = sanitizeTurns(row.turns);
  if (!id || (durationSec <= 0 && turns.length === 0)) return null;
  const endedAt = normalizeEpochMs(typeof row.endedAt === 'number' ? row.endedAt : undefined) ?? Date.now();
  const startedAt = normalizeEpochMs(typeof row.startedAt === 'number' ? row.startedAt : undefined);
  const afterMessageId = typeof row.afterMessageId === 'string' && row.afterMessageId.trim()
    ? row.afterMessageId.trim()
    : undefined;
  return {
    id,
    threadId,
    durationSec,
    turns,
    endedAt,
    ...(startedAt ? { startedAt } : {}),
    ...(afterMessageId ? { afterMessageId } : {}),
  };
}

function getStorageFile(): File | null {
  if (Platform.OS === 'web') return null;
  try {
    if (!Paths?.document || typeof File !== 'function') return null;
    return new File(Paths.document, FILE_NAME);
  } catch {
    return null;
  }
}

function persistSnapshot(): void {
  const destination = getStorageFile();
  if (!destination) return;
  const entries = Object.entries(summariesByThread)
    .filter(([, list]) => list.length > 0)
    .slice(-MAX_THREADS);
  const snapshot: Record<string, StoredVoiceCallSummary[]> = {};
  for (const [tid, list] of entries) {
    snapshot[tid] = list.slice(-MAX_SUMMARIES_PER_THREAD);
  }
  const serialized = JSON.stringify(snapshot);
  const operation = storageQueue.then(async () => {
    try {
      const temp = new File(Paths.document, `${FILE_NAME}.${Date.now()}.tmp`);
      await temp.write(serialized);
      await temp.move(destination, { overwrite: true });
    } catch {
      try {
        await destination.write(serialized);
      } catch {
        // Keep in-memory call cards even if disk persistence fails.
      }
    }
  });
  storageQueue = operation.catch(() => undefined);
}

export async function hydrateVoiceCallSummaries(): Promise<void> {
  if (hydrated) return;
  if (hydrating) return hydrating;
  hydrating = (async () => {
    try {
      const target = getStorageFile();
      if (target && target.exists) {
        const raw = await target.text();
        const parsed = JSON.parse(raw) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          let changed = false;
          const nextMap: Record<string, StoredVoiceCallSummary[]> = { ...summariesByThread };
          for (const [tid, rows] of Object.entries(parsed as Record<string, unknown>)) {
            if (!tid || !Array.isArray(rows)) continue;
            const diskList = rows
              .map(item => sanitizeEntry(tid, item))
              .filter((item): item is StoredVoiceCallSummary => Boolean(item));
            if (!diskList.length) continue;
            const existing = nextMap[tid] ?? [];
            const seenIds = new Set(existing.map(item => item.id));
            const merged = [
              ...diskList.filter(item => !seenIds.has(item.id)),
              ...existing,
            ]
              .sort((a, b) => a.endedAt - b.endedAt)
              .slice(-MAX_SUMMARIES_PER_THREAD);
            if (merged.length !== existing.length || merged.some((item, i) => item.id !== existing[i]?.id)) {
              nextMap[tid] = merged;
              changed = true;
            }
          }
          if (changed) {
            summariesByThread = nextMap;
            notify();
          }
        }
      }
    } catch {
      // Ignore corrupt or unavailable disk storage.
    } finally {
      hydrated = true;
      hydrating = null;
    }
  })();
  return hydrating;
}

export function getVoiceCallSummaries(threadId: string): StoredVoiceCallSummary[] {
  if (!threadId) return EMPTY_SUMMARIES;
  return summariesByThread[threadId] ?? EMPTY_SUMMARIES;
}

export function addVoiceCallSummary(
  threadId: string,
  input: AddVoiceCallSummaryInput,
): StoredVoiceCallSummary | null {
  if (!threadId) return null;
  const durationSec = Math.max(0, Math.round(Number(input.durationSec) || 0));
  const turns = sanitizeTurns(input.turns);
  if (durationSec <= 0 && turns.length === 0) return null;

  const endedAt = normalizeEpochMs(input.endedAt) ?? Date.now();
  const startedAt = normalizeEpochMs(input.startedAt);
  const existing = summariesByThread[threadId] ?? EMPTY_SUMMARIES;
  const last = existing[existing.length - 1];
  if (
    last &&
    Math.abs(last.endedAt - endedAt) < 2500 &&
    last.durationSec === durationSec &&
    last.turns.length === turns.length
  ) {
    return last;
  }

  const entry: StoredVoiceCallSummary = {
    id: (input.id && input.id.trim()) || `callsum-${endedAt}-${Math.random().toString(36).slice(2, 6)}`,
    threadId,
    durationSec,
    turns,
    endedAt,
    ...(startedAt ? { startedAt } : {}),
    ...(input.afterMessageId?.trim() ? { afterMessageId: input.afterMessageId.trim() } : {}),
  };

  const nextList = [...existing, entry]
    .sort((a, b) => a.endedAt - b.endedAt)
    .slice(-MAX_SUMMARIES_PER_THREAD);
  summariesByThread = {
    ...summariesByThread,
    [threadId]: nextList,
  };
  notify();
  persistSnapshot();
  return entry;
}

export function clearVoiceCallSummaries(threadId: string): void {
  if (!threadId || !summariesByThread[threadId]) return;
  const nextMap = { ...summariesByThread };
  delete nextMap[threadId];
  summariesByThread = nextMap;
  notify();
  persistSnapshot();
}

export function useVoiceCallSummaries(threadId: string): StoredVoiceCallSummary[] {
  const summaries = useSyncExternalStore(
    listener => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    () => getVoiceCallSummaries(threadId),
    () => getVoiceCallSummaries(threadId),
  );

  useEffect(() => {
    void hydrateVoiceCallSummaries();
  }, []);

  return summaries;
}

/**
 * Interleave persisted call summary cards chronologically into a thread's message list.
 * Uses message timestamps (`createdAt`) first, with `afterMessageId` as a deterministic fallback
 * for threads whose messages do not carry timestamps.
 */
export function interleaveMessagesAndCallSummaries(
  messages: Message[],
  summaries: StoredVoiceCallSummary[],
): ChatTimelineEntry[] {
  if (!summaries.length) {
    return messages.map((message, messageIndex) => ({ kind: 'message', message, messageIndex }));
  }
  const orderedSummaries = [...summaries].sort((a, b) => a.endedAt - b.endedAt);
  if (!messages.length) {
    return orderedSummaries.map(summary => ({ kind: 'call_summary', summary }));
  }

  const msgTimestamps = messages.map(msg => normalizeEpochMs(msg.createdAt));
  const hasAnyTimestamp = msgTimestamps.some(ts => ts !== undefined);
  const indexById = new Map<string, number>();
  for (let i = 0; i < messages.length; i += 1) {
    if (messages[i].id) indexById.set(messages[i].id, i);
  }

  const buckets = new Map<number, StoredVoiceCallSummary[]>();
  const pushToBucket = (slot: number, summary: StoredVoiceCallSummary) => {
    const list = buckets.get(slot);
    if (list) list.push(summary);
    else buckets.set(slot, [summary]);
  };

  for (const summary of orderedSummaries) {
    let slot = messages.length;
    if (hasAnyTimestamp) {
      const firstLaterIdx = msgTimestamps.findIndex(ts => ts !== undefined && ts > summary.endedAt);
      if (firstLaterIdx >= 0) {
        slot = firstLaterIdx;
      } else if (summary.afterMessageId && indexById.has(summary.afterMessageId)) {
        let candidate = indexById.get(summary.afterMessageId)! + 1;
        while (candidate < messages.length) {
          const ts = msgTimestamps[candidate];
          if (ts !== undefined && ts <= summary.endedAt) {
            candidate += 1;
          } else {
            break;
          }
        }
        slot = candidate;
      }
    } else if (summary.afterMessageId && indexById.has(summary.afterMessageId)) {
      slot = indexById.get(summary.afterMessageId)! + 1;
    }
    pushToBucket(slot, summary);
  }

  const timeline: ChatTimelineEntry[] = [];
  for (let i = 0; i <= messages.length; i += 1) {
    const pending = buckets.get(i);
    if (pending) {
      for (const summary of pending) {
        timeline.push({ kind: 'call_summary', summary });
      }
    }
    if (i < messages.length) {
      timeline.push({ kind: 'message', message: messages[i], messageIndex: i });
    }
  }
  return timeline;
}

/**
 * Checks whether a server-returned `call_status` marker (e.g., Muse `end_call`) already has a
 * matching local VoiceCallSummaryCard so we never render duplicate cards for the same call.
 */
export function hasMatchingVoiceCallSummary(
  summaries: StoredVoiceCallSummary[],
  messageCreatedAt?: number,
  isNearTail = false,
): boolean {
  if (!summaries.length) return false;
  const msgMs = normalizeEpochMs(messageCreatedAt);
  if (msgMs !== undefined) {
    return summaries.some(item => {
      const start = item.startedAt ?? item.endedAt;
      return msgMs >= start - 180_000 && msgMs <= item.endedAt + 180_000;
    });
  }
  if (isNearTail) {
    const latest = summaries[summaries.length - 1];
    return Boolean(latest && Date.now() - latest.endedAt < 10 * 60_000);
  }
  return false;
}

function normalizeTurnCompareText(raw: string): string {
  return String(raw || '')
    .replace(/\s+/g, '')
    .replace(/[，。！？、,.!?;；:："'“”‘’()（）]/g, '')
    .trim()
    .toLowerCase();
}

/**
 * Checks whether a regular chat message (user or assistant) is already recorded verbatim
 * inside a stored VoiceCallSummaryCard for the same call window, so we don't show both
 * the collapsible VoiceCallSummaryCard AND duplicate raw chat bubbles.
 */
export function isMessageCoveredByVoiceCallSummary(
  summaries: StoredVoiceCallSummary[],
  message: { from: string; text: string; createdAt?: number },
): boolean {
  if (!summaries.length) return false;
  const role: 'user' | 'assistant' = message.from === 'user' ? 'user' : 'assistant';
  const normMsg = normalizeTurnCompareText(message.text);
  if (normMsg.length < 2) return false;
  const msgMs = normalizeEpochMs(message.createdAt);
  for (const summary of summaries) {
    if (!summary.turns || summary.turns.length === 0) continue;
    if (msgMs !== undefined) {
      const start = summary.startedAt ?? (summary.endedAt - Math.max(60_000, (summary.durationSec ?? 0) * 1000));
      if (msgMs < start - 90_000 || msgMs > summary.endedAt + 180_000) continue;
    }
    for (const turn of summary.turns) {
      if (turn.role !== role) continue;
      const normTurn = normalizeTurnCompareText(turn.text);
      if (!normTurn) continue;
      if (normTurn === normMsg) return true;
      if (normMsg.length >= 6 && normTurn.length >= 6 && (normTurn.includes(normMsg) || normMsg.includes(normTurn))) {
        return true;
      }
    }
  }
  return false;
}

export function resetVoiceCallSummariesForTests(): void {
  summariesByThread = {};
  hydrated = false;
  hydrating = null;
  storageQueue = Promise.resolve();
  notify();
}
