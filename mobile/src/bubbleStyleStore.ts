import { useEffect, useSyncExternalStore } from 'react';
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import type { ColorScheme } from './appearance';
import type { Palette } from './theme';

export type ChatBubbleStyle = 'wechat' | 'sakura' | 'starlight' | 'cloud' | 'celadon' | 'aurora';

export const CHAT_BUBBLE_STYLES: readonly ChatBubbleStyle[] = [
  'wechat',
  'sakura',
  'starlight',
  'cloud',
  'celadon',
  'aurora',
] as const;

const STORAGE_KEY = 'hermes.interface.bubble_style';

let currentBubbleStyle: ChatBubbleStyle = 'wechat';
let hydrated = false;
const listeners = new Set<() => void>();

function normalizeChatBubbleStyle(raw: string | null): ChatBubbleStyle | null {
  if (!raw) return null;
  if (
    raw === 'wechat'
    || raw === 'sakura'
    || raw === 'starlight'
    || raw === 'cloud'
    || raw === 'celadon'
    || raw === 'aurora'
  ) {
    return raw;
  }
  // Smooth migration from earlier flat bubble style IDs
  if (raw === 'classic') return 'wechat';
  if (raw === 'glass') return 'aurora';
  if (raw === 'porcelain') return 'sakura';
  if (raw === 'editorial') return 'celadon';
  if (raw === 'cobalt') return 'cloud';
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
  gradient: readonly [string, string, string];
  borderColor: string;
  borderWidth: number;
  innerFrameColor?: string;
  sheenOpacity: number;
  radius: number;
  tailCornerRadius: number;
  tailFill: string;
  shadowColor: string;
  shadowOpacity: number;
  textColor: string;
  mutedTextColor: string;
  accentColor: string;
  accentSecondary: string;
};

export type ResolvedBubbleTheme = {
  styleId: ChatBubbleStyle;
  bot: BubbleSurfaceSpec;
  user: BubbleSurfaceSpec;
};

/**
 * Resolves full WeChat-theme-level bubble visuals (multi-stop gradients,
 * speech-bubble tail fill, glossy rim borders, and corner ornament accents)
 * tuned for both light and dark themes.
 */
export function resolveBubbleTheme(
  styleId: ChatBubbleStyle,
  palette: Palette,
  scheme: ColorScheme,
): ResolvedBubbleTheme {
  const isDark = scheme === 'dark';
  const { C } = palette;

  switch (styleId) {
    case 'sakura':
      return {
        styleId,
        user: isDark
          ? {
              gradient: ['#8d2d5b', '#6d2147', '#581a3a'],
              borderColor: 'rgba(255,196,225,0.44)',
              borderWidth: 1.15,
              innerFrameColor: 'rgba(255,228,240,0.22)',
              sheenOpacity: 0.24,
              radius: 21,
              tailCornerRadius: 6,
              tailFill: '#5d1c3d',
              shadowColor: '#ec4899',
              shadowOpacity: 0.24,
              textColor: '#fff5f9',
              mutedTextColor: 'rgba(255,235,244,0.78)',
              accentColor: '#fbcfe8',
              accentSecondary: '#fde68a',
            }
          : {
              gradient: ['#ffe7f1', '#ffd0e4', '#fdbbdd'],
              borderColor: 'rgba(244,114,182,0.42)',
              borderWidth: 1.15,
              innerFrameColor: 'rgba(255,255,255,0.68)',
              sheenOpacity: 0.55,
              radius: 21,
              tailCornerRadius: 6,
              tailFill: '#fdbede',
              shadowColor: '#ec4899',
              shadowOpacity: 0.14,
              textColor: '#3f152a',
              mutedTextColor: 'rgba(92,35,63,0.75)',
              accentColor: '#f472b6',
              accentSecondary: '#fbbf24',
            },
        bot: isDark
          ? {
              gradient: ['#2a1f2b', '#221925', '#1d1520'],
              borderColor: 'rgba(249,168,212,0.26)',
              borderWidth: 1,
              sheenOpacity: 0.16,
              radius: 21,
              tailCornerRadius: 6,
              tailFill: '#221925',
              shadowColor: '#000000',
              shadowOpacity: 0.24,
              textColor: '#fdf2f8',
              mutedTextColor: 'rgba(249,213,231,0.72)',
              accentColor: '#f9a8d4',
              accentSecondary: '#fde68a',
            }
          : {
              gradient: ['#ffffff', '#fff7fa', '#ffeff5'],
              borderColor: 'rgba(244,114,182,0.26)',
              borderWidth: 1,
              sheenOpacity: 0.65,
              radius: 21,
              tailCornerRadius: 6,
              tailFill: '#fff2f7',
              shadowColor: '#db2777',
              shadowOpacity: 0.07,
              textColor: '#2d1623',
              mutedTextColor: 'rgba(103,66,86,0.78)',
              accentColor: '#f472b6',
              accentSecondary: '#fde68a',
            },
      };

    case 'starlight':
      return {
        styleId,
        user: {
          gradient: ['#1e225c', '#322b7d', '#4c3599'],
          borderColor: '#e7c57c',
          borderWidth: 1.25,
          innerFrameColor: 'rgba(246,219,158,0.34)',
          sheenOpacity: 0.28,
          radius: 19,
          tailCornerRadius: 5,
          tailFill: '#45328f',
          shadowColor: '#312e81',
          shadowOpacity: isDark ? 0.36 : 0.24,
          textColor: '#fff9ec',
          mutedTextColor: 'rgba(255,243,214,0.78)',
          accentColor: '#f7d788',
          accentSecondary: '#fff4d2',
        },
        bot: isDark
          ? {
              gradient: ['#1d2140', '#171b36', '#14172e'],
              borderColor: 'rgba(231,197,124,0.44)',
              borderWidth: 1.1,
              innerFrameColor: 'rgba(231,197,124,0.18)',
              sheenOpacity: 0.16,
              radius: 19,
              tailCornerRadius: 5,
              tailFill: '#171b36',
              shadowColor: '#000000',
              shadowOpacity: 0.28,
              textColor: '#f8f5ec',
              mutedTextColor: 'rgba(226,216,192,0.76)',
              accentColor: '#e7c57c',
              accentSecondary: '#fff4d2',
            }
          : {
              gradient: ['#fffef9', '#fcf6ea', '#f7eedb'],
              borderColor: 'rgba(196,154,78,0.48)',
              borderWidth: 1.1,
              innerFrameColor: 'rgba(255,255,255,0.75)',
              sheenOpacity: 0.55,
              radius: 19,
              tailCornerRadius: 5,
              tailFill: '#f9f1e0',
              shadowColor: '#926a27',
              shadowOpacity: 0.10,
              textColor: '#292217',
              mutedTextColor: 'rgba(104,88,61,0.78)',
              accentColor: '#c9973b',
              accentSecondary: '#f3d082',
            },
      };

    case 'cloud':
      return {
        styleId,
        user: isDark
          ? {
              gradient: ['#2a528a', '#354892', '#423c8c'],
              borderColor: 'rgba(219,238,255,0.52)',
              borderWidth: 1.4,
              innerFrameColor: 'rgba(255,255,255,0.22)',
              sheenOpacity: 0.30,
              radius: 24,
              tailCornerRadius: 7,
              tailFill: '#3b418e',
              shadowColor: '#38bdf8',
              shadowOpacity: 0.22,
              textColor: '#f5faff',
              mutedTextColor: 'rgba(224,242,254,0.80)',
              accentColor: '#bae6fd',
              accentSecondary: '#fde68a',
            }
          : {
              gradient: ['#ddf1ff', '#c6e5ff', '#d5d8ff'],
              borderColor: 'rgba(255,255,255,0.96)',
              borderWidth: 1.5,
              innerFrameColor: 'rgba(125,180,255,0.26)',
              sheenOpacity: 0.68,
              radius: 24,
              tailCornerRadius: 7,
              tailFill: '#cedeff',
              shadowColor: '#3b82f6',
              shadowOpacity: 0.14,
              textColor: '#13284d',
              mutedTextColor: 'rgba(35,66,118,0.76)',
              accentColor: '#60a5fa',
              accentSecondary: '#ffffff',
            },
        bot: isDark
          ? {
              gradient: ['#20293d', '#1c2436', '#181f30'],
              borderColor: 'rgba(186,230,253,0.28)',
              borderWidth: 1.15,
              sheenOpacity: 0.18,
              radius: 24,
              tailCornerRadius: 7,
              tailFill: '#1c2436',
              shadowColor: '#000000',
              shadowOpacity: 0.24,
              textColor: '#f0f7ff',
              mutedTextColor: 'rgba(191,219,254,0.74)',
              accentColor: '#93c5fd',
              accentSecondary: '#fde68a',
            }
          : {
              gradient: ['#ffffff', '#f8fbff', '#eef5ff'],
              borderColor: 'rgba(147,197,253,0.48)',
              borderWidth: 1.25,
              sheenOpacity: 0.72,
              radius: 24,
              tailCornerRadius: 7,
              tailFill: '#f3f8ff',
              shadowColor: '#3b82f6',
              shadowOpacity: 0.08,
              textColor: '#17253d',
              mutedTextColor: 'rgba(71,94,132,0.78)',
              accentColor: '#60a5fa',
              accentSecondary: '#fbbf24',
            },
      };

    case 'celadon':
      return {
        styleId,
        user: isDark
          ? {
              gradient: ['#184f46', '#13403a', '#0f332e'],
              borderColor: 'rgba(167,243,208,0.46)',
              borderWidth: 1.15,
              innerFrameColor: 'rgba(243,216,158,0.26)',
              sheenOpacity: 0.20,
              radius: 16,
              tailCornerRadius: 5,
              tailFill: '#113732',
              shadowColor: '#10b981',
              shadowOpacity: 0.22,
              textColor: '#effdf8',
              mutedTextColor: 'rgba(209,250,229,0.78)',
              accentColor: '#86efac',
              accentSecondary: '#f3d89e',
            }
          : {
              gradient: ['#e1f6ee', '#caeadd', '#b8e2d4'],
              borderColor: 'rgba(42,135,112,0.40)',
              borderWidth: 1.15,
              innerFrameColor: 'rgba(255,255,255,0.62)',
              sheenOpacity: 0.48,
              radius: 16,
              tailCornerRadius: 5,
              tailFill: '#c0e5d8',
              shadowColor: '#0f766e',
              shadowOpacity: 0.12,
              textColor: '#0f332c',
              mutedTextColor: 'rgba(28,82,70,0.76)',
              accentColor: '#1f7a68',
              accentSecondary: '#c79e54',
            },
        bot: isDark
          ? {
              gradient: ['#1c2725', '#17211f', '#141c1a'],
              borderColor: 'rgba(167,243,208,0.24)',
              borderWidth: 1,
              innerFrameColor: 'rgba(243,216,158,0.14)',
              sheenOpacity: 0.14,
              radius: 16,
              tailCornerRadius: 5,
              tailFill: '#17211f',
              shadowColor: '#000000',
              shadowOpacity: 0.24,
              textColor: '#f1f7f4',
              mutedTextColor: 'rgba(186,216,205,0.74)',
              accentColor: '#6ee7b7',
              accentSecondary: '#e4c280',
            }
          : {
              gradient: ['#fffef9', '#faf5ea', '#f3ecde'],
              borderColor: 'rgba(130,152,136,0.34)',
              borderWidth: 1,
              innerFrameColor: 'rgba(255,255,255,0.72)',
              sheenOpacity: 0.50,
              radius: 16,
              tailCornerRadius: 5,
              tailFill: '#f6f0e3',
              shadowColor: '#4b5e54',
              shadowOpacity: 0.08,
              textColor: '#202b27',
              mutedTextColor: 'rgba(79,98,90,0.78)',
              accentColor: '#3f8a78',
              accentSecondary: '#c79e54',
            },
      };

    case 'aurora':
      return {
        styleId,
        user: {
          gradient: ['#3b82f6', '#6366f1', '#9333ea'],
          borderColor: 'rgba(255,255,255,0.46)',
          borderWidth: 1.2,
          innerFrameColor: 'rgba(255,255,255,0.22)',
          sheenOpacity: 0.42,
          radius: 22,
          tailCornerRadius: 6,
          tailFill: '#7f47ee',
          shadowColor: '#6366f1',
          shadowOpacity: isDark ? 0.34 : 0.24,
          textColor: '#ffffff',
          mutedTextColor: 'rgba(240,244,255,0.82)',
          accentColor: '#bae6fd',
          accentSecondary: '#f5d0fe',
        },
        bot: isDark
          ? {
              gradient: ['rgba(36,45,76,0.90)', 'rgba(28,36,64,0.88)', 'rgba(23,30,54,0.88)'],
              borderColor: 'rgba(186,214,255,0.30)',
              borderWidth: 1.15,
              sheenOpacity: 0.22,
              radius: 22,
              tailCornerRadius: 6,
              tailFill: 'rgba(28,36,64,0.90)',
              shadowColor: '#020617',
              shadowOpacity: 0.28,
              textColor: '#f3f6ff',
              mutedTextColor: 'rgba(196,210,242,0.78)',
              accentColor: '#7dd3fc',
              accentSecondary: '#c4b5fd',
            }
          : {
              gradient: ['rgba(255,255,255,0.94)', 'rgba(245,250,255,0.90)', 'rgba(239,243,255,0.90)'],
              borderColor: 'rgba(255,255,255,0.98)',
              borderWidth: 1.3,
              innerFrameColor: 'rgba(125,211,252,0.20)',
              sheenOpacity: 0.72,
              radius: 22,
              tailCornerRadius: 6,
              tailFill: 'rgba(243,248,255,0.94)',
              shadowColor: '#4f46e5',
              shadowOpacity: 0.10,
              textColor: C.text,
              mutedTextColor: C.text2,
              accentColor: '#60a5fa',
              accentSecondary: '#a78bfa',
            },
      };

    case 'wechat':
    default:
      return {
        styleId: 'wechat',
        user: isDark
          ? {
              gradient: ['#34a062', '#26874f', '#1f7443'],
              borderColor: 'rgba(134,239,172,0.34)',
              borderWidth: 1,
              sheenOpacity: 0.22,
              radius: 18,
              tailCornerRadius: 5,
              tailFill: '#237f4a',
              shadowColor: '#15803d',
              shadowOpacity: 0.26,
              textColor: '#f5fff8',
              mutedTextColor: 'rgba(220,252,231,0.80)',
              accentColor: '#bbf7d0',
              accentSecondary: '#ffffff',
            }
          : {
              gradient: ['#a4f275', '#88e75f', '#72db4f'],
              borderColor: 'rgba(67,168,46,0.30)',
              borderWidth: 1,
              innerFrameColor: 'rgba(255,255,255,0.44)',
              sheenOpacity: 0.45,
              radius: 18,
              tailCornerRadius: 5,
              tailFill: '#7ee157',
              shadowColor: '#16a34a',
              shadowOpacity: 0.14,
              textColor: '#102813',
              mutedTextColor: 'rgba(24,68,28,0.74)',
              accentColor: '#ffffff',
              accentSecondary: '#dcfce7',
            },
        bot: isDark
          ? {
              gradient: ['#292e3b', '#222733', '#1e222d'],
              borderColor: 'rgba(255,255,255,0.14)',
              borderWidth: 1,
              sheenOpacity: 0.14,
              radius: 18,
              tailCornerRadius: 5,
              tailFill: '#222733',
              shadowColor: '#000000',
              shadowOpacity: 0.24,
              textColor: '#f3f5f9',
              mutedTextColor: 'rgba(182,190,206,0.76)',
              accentColor: '#86efac',
              accentSecondary: '#ffffff',
            }
          : {
              gradient: ['#ffffff', '#fbfcfe', '#f4f7fb'],
              borderColor: 'rgba(15,23,42,0.09)',
              borderWidth: 1,
              sheenOpacity: 0.65,
              radius: 18,
              tailCornerRadius: 5,
              tailFill: '#f9fbfd',
              shadowColor: '#0f172a',
              shadowOpacity: 0.06,
              textColor: '#141923',
              mutedTextColor: 'rgba(82,92,109,0.78)',
              accentColor: '#86efac',
              accentSecondary: '#ffffff',
            },
      };
  }
}
