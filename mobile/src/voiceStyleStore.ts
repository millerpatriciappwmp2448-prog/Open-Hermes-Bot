import { useEffect, useSyncExternalStore } from 'react';
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

export type VoiceCallVisualStyle = 'nebula' | 'fireworks' | 'skywheel';

const STORAGE_KEY = 'hermes.interface.voiceCallStyle';

let currentStyle: VoiceCallVisualStyle = 'nebula';
let hydrated = false;
const listeners = new Set<() => void>();

function notify() {
  listeners.forEach(listener => listener());
}

function isVoiceCallVisualStyle(value: string | null): value is VoiceCallVisualStyle {
  return value === 'nebula' || value === 'fireworks' || value === 'skywheel';
}

export async function hydrateVoiceCallStyle(): Promise<VoiceCallVisualStyle> {
  if (hydrated) return currentStyle;
  hydrated = true;
  if (Platform.OS === 'web') return currentStyle;
  try {
    const saved = await SecureStore.getItemAsync(STORAGE_KEY);
    if (isVoiceCallVisualStyle(saved) && saved !== currentStyle) {
      currentStyle = saved;
      notify();
    }
  } catch {
    // Keep default nebula style if secure storage is unavailable.
  }
  return currentStyle;
}

export async function setVoiceCallStyle(next: VoiceCallVisualStyle): Promise<void> {
  if (currentStyle !== next) {
    currentStyle = next;
    hydrated = true;
    notify();
  }
  if (Platform.OS === 'web') return;
  try {
    await SecureStore.setItemAsync(STORAGE_KEY, next);
  } catch {
    // Keep in-memory selection even if disk write fails.
  }
}

export function getVoiceCallStyle(): VoiceCallVisualStyle {
  return currentStyle;
}

export function useVoiceCallStyle() {
  const style = useSyncExternalStore(
    listener => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getVoiceCallStyle,
    getVoiceCallStyle,
  );

  useEffect(() => {
    void hydrateVoiceCallStyle();
  }, []);

  return {
    voiceStyle: style,
    setVoiceStyle: setVoiceCallStyle,
  };
}
