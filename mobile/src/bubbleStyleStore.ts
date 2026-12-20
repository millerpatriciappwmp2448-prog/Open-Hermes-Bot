import { useEffect, useSyncExternalStore } from 'react';
import { Platform, StyleSheet, type TextStyle, type ViewStyle } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import type { ColorScheme } from './appearance';
import type { Palette } from './theme';

export type ChatBubbleStyle = 'classic' | 'glass' | 'porcelain' | 'editorial' | 'cobalt';

export const CHAT_BUBBLE_STYLES: readonly ChatBubbleStyle[] = [
  'classic',
  'glass',
  'porcelain',
  'editorial',
  'cobalt',
] as const;

const STORAGE_KEY = 'hermes.interface.bubble_style';

let currentBubbleStyle: ChatBubbleStyle = 'classic';
let hydrated = false;
const listeners = new Set<() => void>();

function isChatBubbleStyle(raw: string | null): raw is ChatBubbleStyle {
  return (
    raw === 'classic'
    || raw === 'glass'
    || raw === 'porcelain'
    || raw === 'editorial'
    || raw === 'cobalt'
  );
}

function notify() {
  listeners.forEach(fn => fn());
}

export function getBubbleStyle(): ChatBubbleStyle {
  return currentBubbleStyle;
}

export async function restoreBubbleStyle(): Promise<ChatBubbleStyle> {
  if (hydrated) return currentBubbleStyle;
  hydrated = true;
  if (Platform.OS === 'web') return currentBubbleStyle;
  try {
    const saved = await SecureStore.getItemAsync(STORAGE_KEY);
    if (isChatBubbleStyle(saved) && saved !== currentBubbleStyle) {
      currentBubbleStyle = saved;
      notify();
    }
  } catch {
    // Keep default style if SecureStore is unavailable.
  }
  return currentBubbleStyle;
}

export async function setBubbleStyle(next: ChatBubbleStyle): Promise<void> {
  hydrated = true;
  if (currentBubbleStyle !== next) {
    currentBubbleStyle = next;
    notify();
  }
  if (Platform.OS === 'web') return;
  try {
    await SecureStore.setItemAsync(STORAGE_KEY, next);
  } catch {
    // Keep in-memory choice even if persistence fails.
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useBubbleStyle() {
  const bubbleStyle = useSyncExternalStore(subscribe, getBubbleStyle, getBubbleStyle);
  useEffect(() => {
    void restoreBubbleStyle();
  }, []);
  return { bubbleStyle, setBubbleStyle };
}

export type ResolvedBubbleVisual = {
  botContainer: ViewStyle;
  botTextColor: string;
  userContainer: ViewStyle;
  userTextColor: string;
  userMutedTextColor: string;
  userMetaStyle?: TextStyle;
};

/**
 * Computes theme-safe, high-contrast visual overrides for both AI (bot) and user
 * chat bubbles across all 7 themes and 5 Stringers-inspired bubble styles.
 */
export function resolveBubbleVisual(
  styleId: ChatBubbleStyle,
  palette: Palette,
  scheme: ColorScheme,
  accentColor?: string,
): ResolvedBubbleVisual {
  const { C, atmosphere } = palette;
  const isDark = scheme === 'dark';
  const railAccent = accentColor && /^#[0-9a-f]{6}$/i.test(accentColor) ? accentColor : C.blue;

  switch (styleId) {
    case 'glass':
      return {
        botContainer: {
          borderRadius: 22,
          borderBottomLeftRadius: 7,
          backgroundColor: isDark
            ? (atmosphere ? atmosphere.glassSurface : 'rgba(255,255,255,0.09)')
            : (atmosphere ? 'rgba(255,255,255,0.78)' : 'rgba(248,250,254,0.88)'),
          borderWidth: 1.15,
          borderColor: isDark
            ? (atmosphere ? atmosphere.glassBorder : 'rgba(255,255,255,0.22)')
            : (atmosphere ? 'rgba(255,255,255,0.96)' : 'rgba(15,23,42,0.11)'),
          shadowColor: isDark ? '#000000' : '#0f172a',
          shadowOpacity: isDark ? 0.24 : 0.08,
          shadowRadius: 14,
          shadowOffset: { width: 0, height: 4 },
        },
        botTextColor: C.text,
        userContainer: {
          borderRadius: 22,
          borderBottomRightRadius: 7,
          backgroundColor: isDark ? 'rgba(148,184,255,0.22)' : 'rgba(20,33,58,0.86)',
          borderWidth: 1.15,
          borderColor: isDark ? 'rgba(199,218,255,0.34)' : 'rgba(255,255,255,0.22)',
          shadowColor: isDark ? '#000000' : '#0f172a',
          shadowOpacity: isDark ? 0.22 : 0.14,
          shadowRadius: 14,
          shadowOffset: { width: 0, height: 4 },
        },
        userTextColor: '#f8fbff',
        userMutedTextColor: 'rgba(248,251,255,0.78)',
      };

    case 'porcelain':
      return {
        botContainer: {
          borderRadius: 14,
          borderBottomLeftRadius: 5,
          paddingVertical: 12,
          paddingHorizontal: 15,
          backgroundColor: isDark ? '#1c1f26' : '#fffdf9',
          borderWidth: 1,
          borderColor: isDark ? 'rgba(255,255,255,0.14)' : 'rgba(30,28,24,0.13)',
          shadowColor: '#0f172a',
          shadowOpacity: isDark ? 0.18 : 0.05,
          shadowRadius: 8,
          shadowOffset: { width: 0, height: 2 },
        },
        botTextColor: C.text,
        userContainer: {
          borderRadius: 14,
          borderBottomRightRadius: 5,
          paddingVertical: 12,
          paddingHorizontal: 15,
          backgroundColor: isDark ? '#4f46e5' : '#584cd2',
          borderWidth: 1,
          borderColor: isDark ? 'rgba(165,180,252,0.34)' : 'rgba(88,76,210,0.20)',
          shadowColor: '#4338ca',
          shadowOpacity: isDark ? 0.28 : 0.18,
          shadowRadius: 10,
          shadowOffset: { width: 0, height: 3 },
        },
        userTextColor: '#ffffff',
        userMutedTextColor: 'rgba(255,255,255,0.80)',
      };

    case 'editorial':
      return {
        botContainer: {
          borderRadius: 12,
          borderTopLeftRadius: 4,
          borderBottomLeftRadius: 4,
          paddingVertical: 11.5,
          paddingHorizontal: 14,
          backgroundColor: isDark
            ? (atmosphere ? atmosphere.glassSurface : C.cardRaised)
            : (atmosphere ? 'rgba(255,255,255,0.90)' : '#ffffff'),
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: isDark ? 'rgba(255,255,255,0.13)' : 'rgba(15,23,42,0.10)',
          borderLeftWidth: 3.5,
          borderLeftColor: railAccent,
          shadowColor: '#0f172a',
          shadowOpacity: isDark ? 0.12 : 0.04,
          shadowRadius: 8,
          shadowOffset: { width: 0, height: 2 },
        },
        botTextColor: C.text,
        userContainer: {
          borderRadius: 12,
          borderBottomRightRadius: 4,
          paddingVertical: 11,
          paddingHorizontal: 14,
          backgroundColor: isDark ? '#272b35' : '#ebe9e3',
          borderWidth: 1,
          borderColor: isDark ? 'rgba(255,255,255,0.12)' : 'rgba(28,27,24,0.11)',
          shadowOpacity: 0,
        },
        userTextColor: isDark ? '#f4f5f8' : '#1b1a17',
        userMutedTextColor: isDark ? 'rgba(244,245,248,0.72)' : 'rgba(27,26,23,0.68)',
      };

    case 'cobalt':
      return {
        botContainer: {
          borderRadius: 21,
          borderBottomLeftRadius: 6,
          backgroundColor: isDark ? '#182235' : '#f8fbff',
          borderWidth: 1,
          borderColor: isDark ? 'rgba(125,211,252,0.20)' : 'rgba(37,99,235,0.14)',
          shadowColor: '#1d4ed8',
          shadowOpacity: isDark ? 0.16 : 0.05,
          shadowRadius: 10,
          shadowOffset: { width: 0, height: 3 },
        },
        botTextColor: C.text,
        userContainer: {
          borderRadius: 21,
          borderBottomRightRadius: 6,
          backgroundColor: isDark ? '#2f6ef6' : '#2563eb',
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: isDark ? 'rgba(191,219,254,0.32)' : 'rgba(255,255,255,0.18)',
          shadowColor: '#2563eb',
          shadowOpacity: isDark ? 0.30 : 0.22,
          shadowRadius: 10,
          shadowOffset: { width: 0, height: 4 },
        },
        userTextColor: '#ffffff',
        userMutedTextColor: 'rgba(255,255,255,0.82)',
      };

    case 'classic':
    default:
      return {
        botContainer: {
          borderRadius: 20,
          borderBottomLeftRadius: 6,
          backgroundColor: atmosphere
            ? (isDark ? atmosphere.glassSurface : C.bubble)
            : C.bubble,
          borderWidth: atmosphere ? 1 : StyleSheet.hairlineWidth,
          borderColor: atmosphere ? atmosphere.glassBorder : C.hairline,
          ...(atmosphere
            ? {
                shadowColor: '#0f172a',
                shadowOpacity: isDark ? 0.16 : 0.055,
                shadowRadius: 10,
                shadowOffset: { width: 0, height: 3 },
              }
            : {}),
        },
        botTextColor: C.text,
        userContainer: {
          borderRadius: 20,
          borderBottomRightRadius: 6,
          backgroundColor: atmosphere ? C.paper : C.text,
          shadowColor: '#000',
          shadowOpacity: 0.08,
          shadowRadius: 6,
          shadowOffset: { width: 0, height: 2 },
        },
        userTextColor: atmosphere ? palette.INK.onPaper : C.bg,
        userMutedTextColor: atmosphere ? palette.INK.onPaperQuiet : C.bg,
      };
  }
}
