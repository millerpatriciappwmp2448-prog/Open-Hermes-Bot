import { useSyncExternalStore } from 'react';
import * as SecureStore from 'expo-secure-store';

export type ChatLayoutMode = 'bubble' | 'plain';

export type ChatDisplayPrefs = {
  collapseThinkingByDefault: boolean;
  chatLayoutMode: ChatLayoutMode;
};

const STORAGE_KEY = 'hermes.mobile.chat-display-prefs.v1';

const DEFAULT_PREFS: ChatDisplayPrefs = {
  collapseThinkingByDefault: false,
  chatLayoutMode: 'bubble',
};

let currentPrefs: ChatDisplayPrefs = DEFAULT_PREFS;
let hydrated = false;
let hydratePromise: Promise<void> | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) {
    listener();
  }
}

function sanitize(raw: unknown): ChatDisplayPrefs {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    collapseThinkingByDefault: Boolean(obj.collapseThinkingByDefault),
    chatLayoutMode: obj.chatLayoutMode === 'plain' ? 'plain' : 'bubble',
  };
}

export async function hydrateChatDisplayPrefs(): Promise<void> {
  if (hydrated) return;
  if (hydratePromise) return hydratePromise;
  hydratePromise = (async () => {
    try {
      const raw = await SecureStore.getItemAsync(STORAGE_KEY);
      if (raw) {
        currentPrefs = sanitize(JSON.parse(raw));
      }
    } catch {
      // Ignore storage read errors and keep defaults.
    } finally {
      hydrated = true;
      emit();
      hydratePromise = null;
    }
  })();
  return hydratePromise;
}

export function getChatDisplayPrefs(): ChatDisplayPrefs {
  return currentPrefs;
}

export async function updateChatDisplayPrefs(patch: Partial<ChatDisplayPrefs>): Promise<ChatDisplayPrefs> {
  const next = sanitize({ ...currentPrefs, ...patch });
  currentPrefs = next;
  hydrated = true;
  emit();
  try {
    await SecureStore.setItemAsync(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Non-fatal persistence error.
  }
  return next;
}

export function useChatDisplayPrefs(): ChatDisplayPrefs & {
  setCollapseThinkingByDefault: (value: boolean) => void;
  setChatLayoutMode: (mode: ChatLayoutMode) => void;
} {
  const snap = useSyncExternalStore(
    listener => {
      listeners.add(listener);
      if (!hydrated) {
        void hydrateChatDisplayPrefs();
      }
      return () => { listeners.delete(listener); };
    },
    () => currentPrefs,
    () => currentPrefs,
  );
  return {
    ...snap,
    setCollapseThinkingByDefault: (value: boolean) => {
      void updateChatDisplayPrefs({ collapseThinkingByDefault: value });
    },
    setChatLayoutMode: (mode: ChatLayoutMode) => {
      void updateChatDisplayPrefs({ chatLayoutMode: mode });
    },
  };
}
