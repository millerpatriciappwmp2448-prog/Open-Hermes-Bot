import { useEffect, useSyncExternalStore } from 'react';
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

export type HomeTopActionId = 'hive' | 'spaces' | 'search' | 'add';

export type HomeTopBarConfig = {
  order: HomeTopActionId[];
  enabled: Record<HomeTopActionId, boolean>;
};

export const ALL_HOME_TOP_ACTIONS: readonly HomeTopActionId[] = ['hive', 'spaces', 'search', 'add'] as const;

export const DEFAULT_HOME_TOP_BAR: HomeTopBarConfig = {
  order: ['hive', 'spaces', 'search', 'add'],
  enabled: {
    hive: true,
    spaces: true,
    search: true,
    add: true,
  },
};

const STORAGE_KEY = 'hermes.interface.home_top_bar.v1';

let currentConfig: HomeTopBarConfig = {
  order: [...DEFAULT_HOME_TOP_BAR.order],
  enabled: { ...DEFAULT_HOME_TOP_BAR.enabled },
};
let hydrated = false;
const listeners = new Set<() => void>();

function notify() {
  listeners.forEach(fn => {
    try { fn(); } catch { /* ignore */ }
  });
}

export function normalizeHomeTopBarConfig(raw: unknown): HomeTopBarConfig {
  const baseOrder: HomeTopActionId[] = [];
  const rawObj = raw && typeof raw === 'object' ? (raw as Record<string, any>) : null;
  if (rawObj && Array.isArray(rawObj.order)) {
    for (const item of rawObj.order) {
      if (ALL_HOME_TOP_ACTIONS.includes(item) && !baseOrder.includes(item)) {
        baseOrder.push(item);
      }
    }
  }
  for (const id of ALL_HOME_TOP_ACTIONS) {
    if (!baseOrder.includes(id)) baseOrder.push(id);
  }
  const enabledObj = rawObj?.enabled && typeof rawObj.enabled === 'object' ? rawObj.enabled : {};
  const enabled: Record<HomeTopActionId, boolean> = {
    hive: typeof enabledObj.hive === 'boolean' ? enabledObj.hive : true,
    spaces: typeof enabledObj.spaces === 'boolean' ? enabledObj.spaces : true,
    search: typeof enabledObj.search === 'boolean' ? enabledObj.search : true,
    add: typeof enabledObj.add === 'boolean' ? enabledObj.add : true,
  };
  return { order: baseOrder, enabled };
}

export function getHomeTopBarConfig(): HomeTopBarConfig {
  return currentConfig;
}

export async function restoreHomeTopBarConfig(): Promise<HomeTopBarConfig> {
  if (hydrated) return currentConfig;
  hydrated = true;
  if (Platform.OS === 'web') return currentConfig;
  try {
    const raw = await SecureStore.getItemAsync?.(STORAGE_KEY);
    if (raw) {
      currentConfig = normalizeHomeTopBarConfig(JSON.parse(raw));
      notify();
    }
  } catch {
    // Keep defaults if SecureStore is unavailable.
  }
  return currentConfig;
}

export async function saveHomeTopBarConfig(next: HomeTopBarConfig): Promise<void> {
  hydrated = true;
  currentConfig = normalizeHomeTopBarConfig(next);
  notify();
  if (Platform.OS === 'web') return;
  try {
    await SecureStore.setItemAsync?.(STORAGE_KEY, JSON.stringify(currentConfig));
  } catch {
    // Keep in-memory choice even if persistence fails.
  }
}

export function moveHomeTopAction(
  config: HomeTopBarConfig,
  id: HomeTopActionId,
  direction: 'up' | 'down',
): HomeTopBarConfig {
  const idx = config.order.indexOf(id);
  if (idx < 0) return config;
  const swapWith = direction === 'up' ? idx - 1 : idx + 1;
  if (swapWith < 0 || swapWith >= config.order.length) return config;
  const nextOrder = [...config.order];
  const tmp = nextOrder[swapWith];
  nextOrder[swapWith] = nextOrder[idx];
  nextOrder[idx] = tmp;
  return { ...config, order: nextOrder };
}

export function visibleHomeTopActions(config: HomeTopBarConfig): HomeTopActionId[] {
  return config.order.filter(id => config.enabled[id] !== false);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useHomeTopBar() {
  const config = useSyncExternalStore(subscribe, getHomeTopBarConfig, getHomeTopBarConfig);
  useEffect(() => {
    void restoreHomeTopBarConfig();
  }, []);
  return {
    config,
    visibleActions: visibleHomeTopActions(config),
    saveConfig: saveHomeTopBarConfig,
    toggleAction: (id: HomeTopActionId, value: boolean) =>
      saveHomeTopBarConfig({
        ...config,
        enabled: { ...config.enabled, [id]: value },
      }),
    moveAction: (id: HomeTopActionId, dir: 'up' | 'down') =>
      saveHomeTopBarConfig(moveHomeTopAction(config, id, dir)),
    resetDefault: () => saveHomeTopBarConfig(DEFAULT_HOME_TOP_BAR),
  };
}
