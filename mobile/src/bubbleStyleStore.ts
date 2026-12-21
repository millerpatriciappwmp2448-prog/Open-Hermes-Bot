import { useEffect, useSyncExternalStore } from 'react';
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import type { ColorScheme } from './appearance';
import type { Palette } from './theme';

export type ChatBubbleStyle = 'minimal' | 'glass' | 'editorial' | 'linear' | 'ink' | 'cobalt';

export const CHAT_BUBBLE_STYLES: readonly ChatBubbleStyle[] = [
  'minimal',
  'glass',
  'editorial',
  'linear',
  'ink',
  'cobalt',
] as const;

const STORAGE_KEY = 'hermes.interface.bubble_style';

let currentBubbleStyle: ChatBubbleStyle = 'minimal';
let hydrated = false;
const listeners = new Set<() => void>();

function normalizeChatBubbleStyle(raw: string | null): ChatBubbleStyle | null {
  if (!raw) return null;
  if (
    raw === 'minimal'
    || raw === 'glass'
    || raw === 'editorial'
    || raw === 'linear'
    || raw === 'ink'
    || raw === 'cobalt'
  ) {
    return raw;
  }
  // Smooth migration from earlier bubble style IDs
  if (raw === 'wechat' || raw === 'classic') return 'minimal';
  if (raw === 'aurora') return 'glass';
  if (raw === 'porcelain' || raw === 'celadon' || raw === 'sakura') return 'editorial';
  if (raw === 'starlight') return 'ink';
  if (raw === 'cloud') return 'cobalt';
  return null;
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
    const saved = normalizeChatBubbleStyle(await SecureStore.getItemAsync(STORAGE_KEY));
    if (saved && saved !== currentBubbleStyle) {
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

export type BubbleSurfaceSpec = {
  gradient: readonly [string, string];
  borderColor: string;
  borderWidth: number;
  sheenOpacity: number;
  radius: number;
  clusterRadius: number;
  shadowColor: string;
  shadowOpacity: number;
  textColor: string;
  mutedTextColor: string;
};

export type ResolvedBubbleTheme = {
  styleId: ChatBubbleStyle;
  bot: BubbleSurfaceSpec;
  user: BubbleSurfaceSpec;
};

/**
 * Resolves clean, modern iOS-native bubble surface tokens (Crisp Minimal,
 * Liquid Glass, Editorial Paper, Linear Crisp, Ink & Chalk, Cobalt Pill)
 * tuned for both light and dark themes with zero decorative clutter.
 */
export function resolveBubbleTheme(
  styleId: ChatBubbleStyle,
  palette: Palette,
  scheme: ColorScheme,
): ResolvedBubbleTheme {
  const isDark = scheme === 'dark';
  const { C, INK, atmosphere } = palette;

  switch (styleId) {
    case 'glass':
      return {
        styleId,
        user: isDark
          ? {
              gradient: ['rgba(255,255,255,0.16)', 'rgba(255,255,255,0.10)'],
              borderColor: 'rgba(255,255,255,0.24)',
              borderWidth: 1,
              sheenOpacity: 0.22,
              radius: 20,
              clusterRadius: 7,
              shadowColor: '#000000',
              shadowOpacity: 0.26,
              textColor: '#f8fafc',
              mutedTextColor: 'rgba(241,245,249,0.72)',
            }
          : {
              gradient: ['rgba(255,255,255,0.82)', 'rgba(244,248,255,0.68)'],
              borderColor: 'rgba(255,255,255,0.92)',
              borderWidth: 1,
              sheenOpacity: 0.65,
              radius: 20,
              clusterRadius: 7,
              shadowColor: '#0f172a',
              shadowOpacity: 0.08,
              textColor: '#0f172a',
              mutedTextColor: 'rgba(51,65,85,0.76)',
            },
        bot: isDark
          ? {
              gradient: ['rgba(255,255,255,0.08)', 'rgba(255,255,255,0.04)'],
              borderColor: 'rgba(255,255,255,0.14)',
              borderWidth: 1,
              sheenOpacity: 0.14,
              radius: 20,
              clusterRadius: 7,
              shadowColor: '#000000',
              shadowOpacity: 0.20,
              textColor: INK.body,
              mutedTextColor: INK.quiet,
            }
          : {
              gradient: [atmosphere?.glassSurface ?? 'rgba(255,255,255,0.72)', 'rgba(255,255,255,0.56)'],
              borderColor: atmosphere?.glassBorder ?? 'rgba(255,255,255,0.85)',
              borderWidth: 1,
              sheenOpacity: 0.55,
              radius: 20,
              clusterRadius: 7,
              shadowColor: '#0f172a',
              shadowOpacity: 0.06,
              textColor: INK.body,
              mutedTextColor: INK.quiet,
            },
      };

    case 'editorial':
      return {
        styleId,
        user: isDark
          ? {
              gradient: ['#2a2622', '#25211d'],
              borderColor: 'rgba(231,222,208,0.18)',
              borderWidth: 1,
              sheenOpacity: 0,
              radius: 17,
              clusterRadius: 6,
              shadowColor: '#000000',
              shadowOpacity: 0.20,
              textColor: '#f5efe6',
              mutedTextColor: 'rgba(229,220,206,0.72)',
            }
          : {
              gradient: ['#f3ede2', '#ede5d7'],
              borderColor: 'rgba(92,74,48,0.16)',
              borderWidth: 1,
              sheenOpacity: 0,
              radius: 17,
              clusterRadius: 6,
              shadowColor: '#43341d',
              shadowOpacity: 0.05,
              textColor: '#2d251b',
              mutedTextColor: 'rgba(92,78,59,0.76)',
            },
        bot: isDark
          ? {
              gradient: ['#1d1c1a', '#191816'],
              borderColor: 'rgba(255,255,255,0.10)',
              borderWidth: 1,
              sheenOpacity: 0,
              radius: 17,
              clusterRadius: 6,
              shadowColor: '#000000',
              shadowOpacity: 0.16,
              textColor: '#ece7df',
              mutedTextColor: 'rgba(214,207,197,0.68)',
            }
          : {
              gradient: ['#fffdf8', '#fcf9f2'],
              borderColor: 'rgba(92,74,48,0.12)',
              borderWidth: 1,
              sheenOpacity: 0,
              radius: 17,
              clusterRadius: 6,
              shadowColor: '#43341d',
              shadowOpacity: 0.04,
              textColor: '#25211b',
              mutedTextColor: 'rgba(98,88,73,0.74)',
            },
      };

    case 'linear':
      return {
        styleId,
        user: isDark
          ? {
              gradient: ['#232733', '#1d202a'],
              borderColor: 'rgba(255,255,255,0.16)',
              borderWidth: 1,
              sheenOpacity: 0.12,
              radius: 14,
              clusterRadius: 5,
              shadowColor: '#000000',
              shadowOpacity: 0.22,
              textColor: '#f8fafc',
              mutedTextColor: 'rgba(226,232,240,0.72)',
            }
          : {
              gradient: ['#eef1f6', '#e7ebf2'],
              borderColor: 'rgba(15,23,42,0.12)',
              borderWidth: 1,
              sheenOpacity: 0,
              radius: 14,
              clusterRadius: 5,
              shadowColor: '#0f172a',
              shadowOpacity: 0.04,
              textColor: '#0f172a',
              mutedTextColor: 'rgba(51,65,85,0.74)',
            },
        bot: isDark
          ? {
              gradient: ['#151820', '#12151c'],
              borderColor: 'rgba(255,255,255,0.10)',
              borderWidth: 1,
              sheenOpacity: 0,
              radius: 14,
              clusterRadius: 5,
              shadowColor: '#000000',
              shadowOpacity: 0.16,
              textColor: '#eef2f6',
              mutedTextColor: 'rgba(148,163,184,0.78)',
            }
          : {
              gradient: ['#ffffff', '#fafbfc'],
              borderColor: 'rgba(15,23,42,0.10)',
              borderWidth: 1,
              sheenOpacity: 0,
              radius: 14,
              clusterRadius: 5,
              shadowColor: '#0f172a',
              shadowOpacity: 0.03,
              textColor: '#111827',
              mutedTextColor: 'rgba(75,85,99,0.76)',
            },
      };

    case 'ink':
      return {
        styleId,
        user: isDark
          ? {
              gradient: ['#f4f5f7', '#e7e9ee'],
              borderColor: 'rgba(255,255,255,0.22)',
              borderWidth: 1,
              sheenOpacity: 0,
              radius: 19,
              clusterRadius: 6,
              shadowColor: '#000000',
              shadowOpacity: 0.24,
              textColor: '#0b0c0e',
              mutedTextColor: 'rgba(15,17,21,0.68)',
            }
          : {
              gradient: ['#14161a', '#0d0e11'],
              borderColor: 'rgba(255,255,255,0.10)',
              borderWidth: 1,
              sheenOpacity: 0.08,
              radius: 19,
              clusterRadius: 6,
              shadowColor: '#000000',
              shadowOpacity: 0.14,
              textColor: '#ffffff',
              mutedTextColor: 'rgba(229,231,235,0.74)',
            },
        bot: isDark
          ? {
              gradient: ['#181a20', '#14161b'],
              borderColor: 'rgba(255,255,255,0.11)',
              borderWidth: 1,
              sheenOpacity: 0,
              radius: 19,
              clusterRadius: 6,
              shadowColor: '#000000',
              shadowOpacity: 0.18,
              textColor: '#f3f4f6',
              mutedTextColor: 'rgba(156,163,175,0.76)',
            }
          : {
              gradient: ['#ffffff', '#fbfcfd'],
              borderColor: 'rgba(17,24,39,0.10)',
              borderWidth: 1,
              sheenOpacity: 0,
              radius: 19,
              clusterRadius: 6,
              shadowColor: '#000000',
              shadowOpacity: 0.04,
              textColor: '#111827',
              mutedTextColor: 'rgba(107,114,128,0.80)',
            },
      };

    case 'cobalt':
      return {
        styleId,
        user: {
          gradient: ['#2563eb', '#1d4ed8'],
          borderColor: 'rgba(147,197,253,0.34)',
          borderWidth: 1,
          sheenOpacity: 0.18,
          radius: 20,
          clusterRadius: 6,
          shadowColor: '#1d4ed8',
          shadowOpacity: isDark ? 0.30 : 0.16,
          textColor: '#ffffff',
          mutedTextColor: 'rgba(224,238,255,0.82)',
        },
        bot: isDark
          ? {
              gradient: ['#182032', '#141b2b'],
              borderColor: 'rgba(148,163,184,0.16)',
              borderWidth: 1,
              sheenOpacity: 0,
              radius: 20,
              clusterRadius: 6,
              shadowColor: '#000000',
              shadowOpacity: 0.18,
              textColor: '#f1f5f9',
              mutedTextColor: 'rgba(148,163,184,0.78)',
            }
          : {
              gradient: ['#f8fafc', '#f1f5f9'],
              borderColor: 'rgba(15,23,42,0.08)',
              borderWidth: 1,
              sheenOpacity: 0,
              radius: 20,
              clusterRadius: 6,
              shadowColor: '#0f172a',
              shadowOpacity: 0.04,
              textColor: '#0f172a',
              mutedTextColor: 'rgba(71,85,105,0.78)',
            },
      };

    case 'minimal':
    default:
      return {
        styleId: 'minimal',
        user: {
          gradient: [C.paper, C.paper],
          borderColor: isDark ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.06)',
          borderWidth: 1,
          sheenOpacity: 0,
          radius: 19,
          clusterRadius: 6,
          shadowColor: '#000000',
          shadowOpacity: isDark ? 0.18 : 0.05,
          textColor: INK.onPaper,
          mutedTextColor: INK.onPaperQuiet,
        },
        bot: {
          gradient: [C.bubble, C.bubble],
          borderColor: atmosphere?.glassBorder ?? C.line,
          borderWidth: 1,
          sheenOpacity: 0,
          radius: 19,
          clusterRadius: 6,
          shadowColor: '#000000',
          shadowOpacity: isDark ? 0.12 : 0.03,
          textColor: INK.body,
          mutedTextColor: INK.quiet,
        },
      };
  }
}
