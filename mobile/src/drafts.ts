import * as SecureStore from 'expo-secure-store';

const DRAFTS_KEY = 'hermes.mobile.thread-drafts.v1';
const MAX_THREADS = 40;
const MAX_DRAFT_LENGTH = 4000;

type Listener = () => void;

const drafts = new Map<string, string>();
const listeners = new Set<Listener>();
let hydrated = false;
let hydrating: Promise<void> | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;

function notify() {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // Ignore subscriber errors.
    }
  }
}

function schedulePersist() {
  if (saveTimer !== null) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    const entries = [...drafts.entries()].slice(-MAX_THREADS);
    const payload: Record<string, string> = {};
    for (const [id, text] of entries) {
      if (text.trim()) payload[id] = text.slice(0, MAX_DRAFT_LENGTH);
    }
    try {
      if (Object.keys(payload).length === 0) {
        void SecureStore.deleteItemAsync?.(DRAFTS_KEY)?.catch?.(() => undefined);
      } else {
        void SecureStore.setItemAsync?.(DRAFTS_KEY, JSON.stringify(payload))?.catch?.(() => undefined);
      }
    } catch {
      // Ignore SecureStore unavailability in headless environments.
    }
  }, 240);
}

export async function hydrateDrafts(): Promise<void> {
  if (hydrated) return;
  if (hydrating) return hydrating;
  hydrating = (async () => {
    try {
      const raw = await SecureStore.getItemAsync?.(DRAFTS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          let changed = false;
          for (const [id, value] of Object.entries(parsed as Record<string, unknown>)) {
            if (typeof value === 'string' && value.trim() && !drafts.has(id)) {
              drafts.set(id, value.slice(0, MAX_DRAFT_LENGTH));
              changed = true;
            }
          }
          if (changed) notify();
        }
      }
    } catch {
      // Ignore corrupt or unavailable draft storage.
    } finally {
      hydrated = true;
      hydrating = null;
    }
  })();
  return hydrating;
}

export function getDraft(threadId: string): string {
  return drafts.get(threadId) ?? '';
}

export function getAllDrafts(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [id, text] of drafts.entries()) {
    if (text.trim()) out[id] = text;
  }
  return out;
}

export function setDraftText(threadId: string, text: string): void {
  if (!threadId) return;
  const trimmed = text.trim();
  const prev = drafts.get(threadId) ?? '';
  if (!trimmed) {
    if (!drafts.has(threadId)) return;
    drafts.delete(threadId);
  } else {
    const capped = text.slice(0, MAX_DRAFT_LENGTH);
    if (prev === capped) return;
    // Move to most-recent position for LRU capping.
    drafts.delete(threadId);
    drafts.set(threadId, capped);
    while (drafts.size > MAX_THREADS) {
      const oldest = drafts.keys().next().value;
      if (oldest === undefined) break;
      drafts.delete(oldest);
    }
  }
  notify();
  schedulePersist();
}

export function clearDraft(threadId: string): void {
  setDraftText(threadId, '');
}

export function subscribeDrafts(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Test helper to reset in-memory draft state cleanly between unit test cases. */
export function _resetDraftsForTest(): void {
  if (saveTimer !== null) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  drafts.clear();
  hydrated = false;
  hydrating = null;
}
