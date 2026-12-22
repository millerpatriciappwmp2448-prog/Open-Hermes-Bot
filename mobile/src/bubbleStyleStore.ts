import { useEffect, useSyncExternalStore } from 'react';
import { Platform, type ImageSourcePropType } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import type { ColorScheme } from './appearance';
import type { Palette } from './theme';

export type ChatBubbleStyle = 'sakura' | 'starlight' | 'celadon' | 'pet' | 'aurora' | 'sunset';

export const CHAT_BUBBLE_STYLES: readonly ChatBubbleStyle[] = [
  'sakura',
  'starlight',
  'celadon',
  'pet',
  'aurora',
  'sunset',
] as const;

const STORAGE_KEY = 'hermes.interface.bubble_style';

// Default to Sakura Petals so the new boutique illustrated skins shine immediately.
let currentBubbleStyle: ChatBubbleStyle = 'sakura';
let hydrated = false;
const listeners = new Set<() => void>();

function normalizeChatBubbleStyle(raw: string | null): ChatBubbleStyle | null {
  if (!raw) return null;
  if (
    raw === 'sakura'
    || raw === 'starlight'
    || raw === 'celadon'
    || raw === 'pet'
    || raw === 'aurora'
    || raw === 'sunset'
  ) {
    return raw;
  }
  // Smooth migration from earlier bubble style IDs
  if (raw === 'minimal' || raw === 'wechat' || raw === 'classic' || raw === 'linear') return 'sunset';
  if (raw === 'glass') return 'aurora';
  if (raw === 'porcelain' || raw === 'editorial') return 'celadon';
  if (raw === 'ink') return 'starlight';
  if (raw === 'cobalt' || raw === 'cloud') return 'pet';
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

export type BubbleCharmPlacement = {
  source: ImageSourcePropType;
  size: number;
  top?: number;
  bottom?: number;
  left?: number;
  right?: number;
  /** Subtle extra top margin when a peeking mascot (like the Ragdoll kitten) perches above the bubble. */
  reserveTop?: number;
};

export type BubbleSurfaceSpec = {
  /** High-resolution 960x480 painted texture image (omitted for minimal adaptive mode). */
  bgImage?: ImageSourcePropType;
  /** Fallback flat background fill color while decoding or for minimal mode. */
  fallbackColor: string;
  /** Crisp border around the rounded bubble frame. */
  borderColor: string;
  borderWidth: number;
  /** Optional inner gilded/pearl hairline accent ring. */
  innerBorderColor?: string;
  /** Subtle liquid-glass highlight strip opacity along the top rim. */
  sheenOpacity: number;
  radius: number;
  clusterRadius: number;
  shadowColor: string;
  shadowOpacity: number;
  textColor: string;
  mutedTextColor: string;
  /** Optional high-resolution 512x512 transparent RGBA PNG corner ornament / peeking mascot. */
  charm?: BubbleCharmPlacement;
};

export type ResolvedBubbleTheme = {
  styleId: ChatBubbleStyle;
  bot: BubbleSurfaceSpec;
  user: BubbleSurfaceSpec;
};

const BUBBLE_ASSETS = {
  sakura: {
    userLight: require('../assets/bubbles/sakura/user-light.jpg'),
    userDark: require('../assets/bubbles/sakura/user-dark.jpg'),
    botLight: require('../assets/bubbles/sakura/bot-light.jpg'),
    botDark: require('../assets/bubbles/sakura/bot-dark.jpg'),
    charmUser: require('../assets/bubbles/sakura/charm-user.png'),
    charmBot: require('../assets/bubbles/sakura/charm-bot.png'),
  },
  starlight: {
    userLight: require('../assets/bubbles/starlight/user-light.jpg'),
    userDark: require('../assets/bubbles/starlight/user-dark.jpg'),
    botLight: require('../assets/bubbles/starlight/bot-light.jpg'),
    botDark: require('../assets/bubbles/starlight/bot-dark.jpg'),
    charmUser: require('../assets/bubbles/starlight/charm-user.png'),
    charmBot: require('../assets/bubbles/starlight/charm-bot.png'),
  },
  celadon: {
    userLight: require('../assets/bubbles/celadon/user-light.jpg'),
    userDark: require('../assets/bubbles/celadon/user-dark.jpg'),
    botLight: require('../assets/bubbles/celadon/bot-light.jpg'),
    botDark: require('../assets/bubbles/celadon/bot-dark.jpg'),
    charmUser: require('../assets/bubbles/celadon/charm-user.png'),
    charmBot: require('../assets/bubbles/celadon/charm-bot.png'),
  },
  pet: {
    userLight: require('../assets/bubbles/pet/user-light.jpg'),
    userDark: require('../assets/bubbles/pet/user-dark.jpg'),
    botLight: require('../assets/bubbles/pet/bot-light.jpg'),
    botDark: require('../assets/bubbles/pet/bot-dark.jpg'),
    charmUser: require('../assets/bubbles/pet/charm-user.png'),
    charmBot: require('../assets/bubbles/pet/charm-bot.png'),
  },
  aurora: {
    userLight: require('../assets/bubbles/aurora/user-light.jpg'),
    userDark: require('../assets/bubbles/aurora/user-dark.jpg'),
    botLight: require('../assets/bubbles/aurora/bot-light.jpg'),
    botDark: require('../assets/bubbles/aurora/bot-dark.jpg'),
    charmUser: require('../assets/bubbles/aurora/charm-user.png'),
    charmBot: require('../assets/bubbles/aurora/charm-bot.png'),
  },
  sunset: {
    userLight: require('../assets/bubbles/sunset/user-light.jpg'),
    userDark: require('../assets/bubbles/sunset/user-dark.jpg'),
    botLight: require('../assets/bubbles/sunset/bot-light.jpg'),
    botDark: require('../assets/bubbles/sunset/bot-dark.jpg'),
    charmUser: require('../assets/bubbles/sunset/charm-user.png'),
    charmBot: require('../assets/bubbles/sunset/charm-bot.png'),
  },
} as const;

/**
 * Resolves HD illustrated bubble theme skins (960x480 painted textures + 512x512
 * transparent PNG corner ornaments & peeking kitten) tuned for both light & dark modes.
 */
export function resolveBubbleTheme(
  styleId: ChatBubbleStyle,
  palette: Palette,
  scheme: ColorScheme,
): ResolvedBubbleTheme {
  const isDark = scheme === 'dark';
  const { C, INK, atmosphere } = palette;

  switch (styleId) {
    case 'sakura':
      return {
        styleId,
        user: {
          bgImage: isDark ? BUBBLE_ASSETS.sakura.userDark : BUBBLE_ASSETS.sakura.userLight,
          fallbackColor: isDark ? '#5d1c3f' : '#ffe0ed',
          borderColor: isDark ? 'rgba(255,196,225,0.44)' : 'rgba(244,114,182,0.40)',
          borderWidth: 1.1,
          innerBorderColor: isDark ? 'rgba(255,228,240,0.18)' : 'rgba(255,255,255,0.72)',
          sheenOpacity: isDark ? 0.20 : 0.45,
          radius: 21,
          clusterRadius: 7,
          shadowColor: '#ec4899',
          shadowOpacity: isDark ? 0.26 : 0.14,
          textColor: isDark ? '#fff5f9' : '#3d1629',
          mutedTextColor: isDark ? 'rgba(255,232,243,0.78)' : 'rgba(98,37,66,0.76)',
          charm: {
            source: BUBBLE_ASSETS.sakura.charmUser,
            size: 32,
            top: -12,
            right: -10,
          },
        },
        bot: {
          bgImage: isDark ? BUBBLE_ASSETS.sakura.botDark : BUBBLE_ASSETS.sakura.botLight,
          fallbackColor: isDark ? '#251a26' : '#fff8fb',
          borderColor: isDark ? 'rgba(249,168,212,0.28)' : 'rgba(244,114,182,0.28)',
          borderWidth: 1,
          sheenOpacity: isDark ? 0.12 : 0.50,
          radius: 21,
          clusterRadius: 7,
          shadowColor: '#db2777',
          shadowOpacity: isDark ? 0.22 : 0.08,
          textColor: isDark ? '#fdf2f8' : '#2d1623',
          mutedTextColor: isDark ? 'rgba(249,213,231,0.72)' : 'rgba(103,66,86,0.78)',
          charm: {
            source: BUBBLE_ASSETS.sakura.charmBot,
            size: 25,
            top: -9,
            left: -9,
          },
        },
      };

    case 'starlight':
      return {
        styleId,
        user: {
          bgImage: isDark ? BUBBLE_ASSETS.starlight.userDark : BUBBLE_ASSETS.starlight.userLight,
          fallbackColor: '#1e225c',
          borderColor: '#e5be6d',
          borderWidth: 1.25,
          innerBorderColor: 'rgba(255,236,184,0.32)',
          sheenOpacity: 0.24,
          radius: 20,
          clusterRadius: 7,
          shadowColor: '#312e81',
          shadowOpacity: isDark ? 0.36 : 0.22,
          textColor: '#fff9ec',
          mutedTextColor: 'rgba(255,243,214,0.80)',
          charm: {
            source: BUBBLE_ASSETS.starlight.charmUser,
            size: 31,
            top: -13,
            right: -10,
          },
        },
        bot: {
          bgImage: isDark ? BUBBLE_ASSETS.starlight.botDark : BUBBLE_ASSETS.starlight.botLight,
          fallbackColor: isDark ? '#1a1c3a' : '#fafbff',
          borderColor: isDark ? 'rgba(235,198,118,0.38)' : 'rgba(198,155,72,0.34)',
          borderWidth: 1,
          sheenOpacity: isDark ? 0.14 : 0.45,
          radius: 20,
          clusterRadius: 7,
          shadowColor: '#1e1b4b',
          shadowOpacity: isDark ? 0.26 : 0.08,
          textColor: isDark ? '#f5f6ff' : '#1b1d3d',
          mutedTextColor: isDark ? 'rgba(199,210,254,0.74)' : 'rgba(67,72,112,0.78)',
          charm: {
            source: BUBBLE_ASSETS.starlight.charmBot,
            size: 24,
            top: -9,
            left: -8,
          },
        },
      };

    case 'celadon':
      return {
        styleId,
        user: {
          bgImage: isDark ? BUBBLE_ASSETS.celadon.userDark : BUBBLE_ASSETS.celadon.userLight,
          fallbackColor: isDark ? '#17312d' : '#dff0ea',
          borderColor: isDark ? 'rgba(167,227,211,0.36)' : 'rgba(182,148,88,0.44)',
          borderWidth: 1.15,
          innerBorderColor: isDark ? 'rgba(218,245,238,0.16)' : 'rgba(255,255,255,0.68)',
          sheenOpacity: isDark ? 0.16 : 0.42,
          radius: 19,
          clusterRadius: 6,
          shadowColor: '#0f4c45',
          shadowOpacity: isDark ? 0.28 : 0.12,
          textColor: isDark ? '#effaf7' : '#16332e',
          mutedTextColor: isDark ? 'rgba(199,235,227,0.76)' : 'rgba(42,84,76,0.76)',
          charm: {
            source: BUBBLE_ASSETS.celadon.charmUser,
            size: 32,
            top: -12,
            right: -10,
          },
        },
        bot: {
          bgImage: isDark ? BUBBLE_ASSETS.celadon.botDark : BUBBLE_ASSETS.celadon.botLight,
          fallbackColor: isDark ? '#15201f' : '#fafcf9',
          borderColor: isDark ? 'rgba(167,227,211,0.22)' : 'rgba(148,176,166,0.34)',
          borderWidth: 1,
          sheenOpacity: isDark ? 0.10 : 0.42,
          radius: 19,
          clusterRadius: 6,
          shadowColor: '#0f3d37',
          shadowOpacity: isDark ? 0.22 : 0.07,
          textColor: isDark ? '#eaf4f1' : '#1e302c',
          mutedTextColor: isDark ? 'rgba(179,212,204,0.72)' : 'rgba(67,92,86,0.76)',
          charm: {
            source: BUBBLE_ASSETS.celadon.charmBot,
            size: 26,
            bottom: -7,
            left: -9,
          },
        },
      };

    case 'pet':
      return {
        styleId,
        user: {
          bgImage: isDark ? BUBBLE_ASSETS.pet.userDark : BUBBLE_ASSETS.pet.userLight,
          fallbackColor: isDark ? '#4c3524' : '#fde8cc',
          borderColor: isDark ? 'rgba(246,204,158,0.40)' : 'rgba(198,142,92,0.44)',
          borderWidth: 1.2,
          innerBorderColor: isDark ? 'rgba(255,235,212,0.18)' : 'rgba(255,255,255,0.68)',
          sheenOpacity: isDark ? 0.18 : 0.46,
          radius: 22,
          clusterRadius: 7,
          shadowColor: '#9a5a2b',
          shadowOpacity: isDark ? 0.26 : 0.14,
          textColor: isDark ? '#fff7ee' : '#3d2616',
          mutedTextColor: isDark ? 'rgba(252,226,198,0.78)' : 'rgba(110,72,44,0.76)',
          charm: {
            source: BUBBLE_ASSETS.pet.charmUser,
            size: 38,
            top: -27,
            right: 12,
            reserveTop: 15,
          },
        },
        bot: {
          bgImage: isDark ? BUBBLE_ASSETS.pet.botDark : BUBBLE_ASSETS.pet.botLight,
          fallbackColor: isDark ? '#241e19' : '#fffdf8',
          borderColor: isDark ? 'rgba(242,202,164,0.26)' : 'rgba(196,154,116,0.34)',
          borderWidth: 1,
          sheenOpacity: isDark ? 0.10 : 0.44,
          radius: 22,
          clusterRadius: 7,
          shadowColor: '#784824',
          shadowOpacity: isDark ? 0.22 : 0.08,
          textColor: isDark ? '#fcf4eb' : '#332216',
          mutedTextColor: isDark ? 'rgba(232,206,182,0.74)' : 'rgba(108,82,60,0.76)',
          charm: {
            source: BUBBLE_ASSETS.pet.charmBot,
            size: 23,
            top: -8,
            left: -8,
          },
        },
      };

    case 'aurora':
      return {
        styleId,
        user: {
          bgImage: isDark ? BUBBLE_ASSETS.aurora.userDark : BUBBLE_ASSETS.aurora.userLight,
          fallbackColor: isDark ? '#152248' : '#e4f2ff',
          borderColor: isDark ? 'rgba(125,211,252,0.44)' : 'rgba(125,180,255,0.46)',
          borderWidth: 1.15,
          innerBorderColor: isDark ? 'rgba(224,242,254,0.24)' : 'rgba(255,255,255,0.82)',
          sheenOpacity: isDark ? 0.30 : 0.62,
          radius: 21,
          clusterRadius: 7,
          shadowColor: isDark ? '#38bdf8' : '#6366f1',
          shadowOpacity: isDark ? 0.26 : 0.13,
          textColor: isDark ? '#f8fbff' : '#10213d',
          mutedTextColor: isDark ? 'rgba(207,232,255,0.78)' : 'rgba(42,68,108,0.76)',
          charm: {
            source: BUBBLE_ASSETS.aurora.charmUser,
            size: 32,
            top: -13,
            right: -10,
          },
        },
        bot: {
          bgImage: isDark ? BUBBLE_ASSETS.aurora.botDark : BUBBLE_ASSETS.aurora.botLight,
          fallbackColor: isDark ? '#131b31' : '#f9fcff',
          borderColor: isDark ? 'rgba(147,197,253,0.26)' : 'rgba(165,202,245,0.42)',
          borderWidth: 1,
          sheenOpacity: isDark ? 0.18 : 0.56,
          radius: 21,
          clusterRadius: 7,
          shadowColor: '#3b82f6',
          shadowOpacity: isDark ? 0.24 : 0.08,
          textColor: isDark ? '#f1f6ff' : '#14223b',
          mutedTextColor: isDark ? 'rgba(186,210,248,0.74)' : 'rgba(62,84,118,0.76)',
          charm: {
            source: BUBBLE_ASSETS.aurora.charmBot,
            size: 25,
            top: -10,
            left: -9,
          },
        },
      };

    case 'sunset':
    default:
      return {
        styleId: 'sunset',
        user: {
          bgImage: isDark ? BUBBLE_ASSETS.sunset.userDark : BUBBLE_ASSETS.sunset.userLight,
          fallbackColor: isDark ? '#4a202e' : '#ffe3d2',
          borderColor: isDark ? 'rgba(251,146,60,0.44)' : 'rgba(249,145,112,0.52)',
          borderWidth: 1.15,
          innerBorderColor: isDark ? 'rgba(254,215,170,0.22)' : 'rgba(255,255,255,0.78)',
          sheenOpacity: isDark ? 0.24 : 0.56,
          radius: 22,
          clusterRadius: 7,
          shadowColor: isDark ? '#fb7185' : '#f97316',
          shadowOpacity: isDark ? 0.28 : 0.14,
          textColor: isDark ? '#fff7f2' : '#4a1f16',
          mutedTextColor: isDark ? 'rgba(254,215,190,0.78)' : 'rgba(138,58,42,0.76)',
          charm: {
            source: BUBBLE_ASSETS.sunset.charmUser,
            size: 32,
            top: -13,
            right: -10,
          },
        },
        bot: {
          bgImage: isDark ? BUBBLE_ASSETS.sunset.botDark : BUBBLE_ASSETS.sunset.botLight,
          fallbackColor: isDark ? '#241a20' : '#fff9f5',
          borderColor: isDark ? 'rgba(253,186,116,0.26)' : 'rgba(244,182,156,0.42)',
          borderWidth: 1,
          sheenOpacity: isDark ? 0.14 : 0.48,
          radius: 22,
          clusterRadius: 7,
          shadowColor: '#ea580c',
          shadowOpacity: isDark ? 0.22 : 0.08,
          textColor: isDark ? '#fef3ed' : '#3a201a',
          mutedTextColor: isDark ? 'rgba(242,204,186,0.74)' : 'rgba(122,74,60,0.76)',
          charm: {
            source: BUBBLE_ASSETS.sunset.charmBot,
            size: 26,
            top: -10,
            left: -9,
          },
        },
      };
  }
}
