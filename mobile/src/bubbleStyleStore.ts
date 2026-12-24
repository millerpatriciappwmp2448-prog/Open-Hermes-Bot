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
  /** Optional highlight strip color (defaults to soft pearl white). */
  sheenColor?: string;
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
  void palette;

  switch (styleId) {
    case 'sakura':
      return {
        styleId: 'sakura',
        user: isDark
          ? {
          bgImage: BUBBLE_ASSETS.sakura.userDark,
          fallbackColor: '#492339',
          borderColor: 'rgba(255,190,220,0.28)',
          borderWidth: 1,
          innerBorderColor: 'rgba(255,255,255,0.09)',
          sheenColor: 'rgba(255,255,255,0.26)',
          sheenOpacity: 0.55,
          radius: 21,
          clusterRadius: 7,
          shadowColor: '#0b0714',
          shadowOpacity: 0.28,
          textColor: '#fff0f6',
          mutedTextColor: '#eec5d8',
          charm: {
            source: BUBBLE_ASSETS.sakura.charmUser,
            size: 18,
            top: -7,
            right: -6,
          },
        }
          : {
          bgImage: BUBBLE_ASSETS.sakura.userLight,
          fallbackColor: '#fad0e0',
          borderColor: 'rgba(224,92,152,0.30)',
          borderWidth: 1,
          innerBorderColor: 'rgba(255,255,255,0.52)',
          sheenColor: 'rgba(255,255,255,0.62)',
          sheenOpacity: 0.52,
          radius: 21,
          clusterRadius: 7,
          shadowColor: '#0b0714',
          shadowOpacity: 0.09,
          textColor: '#3d1629',
          mutedTextColor: '#6b2b47',
          charm: {
            source: BUBBLE_ASSETS.sakura.charmUser,
            size: 18,
            top: -7,
            right: -6,
          },
        },
        bot: isDark
          ? {
          bgImage: BUBBLE_ASSETS.sakura.botDark,
          fallbackColor: '#261925',
          borderColor: 'rgba(249,168,212,0.20)',
          borderWidth: 1,
          innerBorderColor: 'rgba(255,255,255,0.09)',
          sheenColor: 'rgba(255,255,255,0.26)',
          sheenOpacity: 0.55,
          radius: 21,
          clusterRadius: 7,
          shadowColor: '#0b0714',
          shadowOpacity: 0.28,
          textColor: '#fbeaf2',
          mutedTextColor: '#d4b2c3',
          charm: {
            source: BUBBLE_ASSETS.sakura.charmBot,
            size: 15,
            top: -6,
            left: -6,
          },
        }
          : {
          bgImage: BUBBLE_ASSETS.sakura.botLight,
          fallbackColor: '#fdf1f6',
          borderColor: 'rgba(214,120,162,0.24)',
          borderWidth: 1,
          innerBorderColor: 'rgba(255,255,255,0.52)',
          sheenColor: 'rgba(255,255,255,0.62)',
          sheenOpacity: 0.52,
          radius: 21,
          clusterRadius: 7,
          shadowColor: '#0b0714',
          shadowOpacity: 0.07,
          textColor: '#2d1623',
          mutedTextColor: '#6d4258',
          charm: {
            source: BUBBLE_ASSETS.sakura.charmBot,
            size: 15,
            top: -6,
            left: -6,
          },
        },
      };
    case 'starlight':
      return {
        styleId: 'starlight',
        user: isDark
          ? {
          bgImage: BUBBLE_ASSETS.starlight.userDark,
          fallbackColor: '#202552',
          borderColor: 'rgba(216,183,120,0.40)',
          borderWidth: 1,
          innerBorderColor: 'rgba(255,236,184,0.16)',
          sheenColor: 'rgba(255,255,255,0.26)',
          sheenOpacity: 0.55,
          radius: 20,
          clusterRadius: 7,
          shadowColor: '#0b0714',
          shadowOpacity: 0.28,
          textColor: '#f5efe2',
          mutedTextColor: '#c8c9ee',
          charm: {
            source: BUBBLE_ASSETS.starlight.charmUser,
            size: 18,
            top: -7,
            right: -6,
          },
        }
          : {
          bgImage: BUBBLE_ASSETS.starlight.userLight,
          fallbackColor: '#d8dfff',
          borderColor: 'rgba(98,108,196,0.30)',
          borderWidth: 1,
          innerBorderColor: 'rgba(255,255,255,0.52)',
          sheenColor: 'rgba(255,255,255,0.62)',
          sheenOpacity: 0.52,
          radius: 20,
          clusterRadius: 7,
          shadowColor: '#0b0714',
          shadowOpacity: 0.09,
          textColor: '#1e244d',
          mutedTextColor: '#444c7d',
          charm: {
            source: BUBBLE_ASSETS.starlight.charmUser,
            size: 18,
            top: -7,
            right: -6,
          },
        },
        bot: isDark
          ? {
          bgImage: BUBBLE_ASSETS.starlight.botDark,
          fallbackColor: '#14182f',
          borderColor: 'rgba(216,183,120,0.26)',
          borderWidth: 1,
          innerBorderColor: 'rgba(255,236,184,0.16)',
          sheenColor: 'rgba(255,255,255,0.26)',
          sheenOpacity: 0.55,
          radius: 20,
          clusterRadius: 7,
          shadowColor: '#0b0714',
          shadowOpacity: 0.28,
          textColor: '#eceef8',
          mutedTextColor: '#bac1e8',
          charm: {
            source: BUBBLE_ASSETS.starlight.charmBot,
            size: 15,
            top: -6,
            left: -6,
          },
        }
          : {
          bgImage: BUBBLE_ASSETS.starlight.botLight,
          fallbackColor: '#f4f3fb',
          borderColor: 'rgba(120,116,180,0.24)',
          borderWidth: 1,
          innerBorderColor: 'rgba(255,255,255,0.52)',
          sheenColor: 'rgba(255,255,255,0.62)',
          sheenOpacity: 0.52,
          radius: 20,
          clusterRadius: 7,
          shadowColor: '#0b0714',
          shadowOpacity: 0.07,
          textColor: '#1b1d3d',
          mutedTextColor: '#4f537c',
          charm: {
            source: BUBBLE_ASSETS.starlight.charmBot,
            size: 15,
            top: -6,
            left: -6,
          },
        },
      };
    case 'celadon':
      return {
        styleId: 'celadon',
        user: isDark
          ? {
          bgImage: BUBBLE_ASSETS.celadon.userDark,
          fallbackColor: '#244b41',
          borderColor: 'rgba(168,138,82,0.38)',
          borderWidth: 1,
          innerBorderColor: 'rgba(255,255,255,0.09)',
          sheenColor: 'rgba(255,255,255,0.26)',
          sheenOpacity: 0.55,
          radius: 19,
          clusterRadius: 7,
          shadowColor: '#0b0714',
          shadowOpacity: 0.28,
          textColor: '#eaf8f2',
          mutedTextColor: '#bce5d7',
          charm: {
            source: BUBBLE_ASSETS.celadon.charmUser,
            size: 18,
            top: -7,
            right: -6,
          },
        }
          : {
          bgImage: BUBBLE_ASSETS.celadon.userLight,
          fallbackColor: '#c6e6d9',
          borderColor: 'rgba(52,128,108,0.30)',
          borderWidth: 1,
          innerBorderColor: 'rgba(255,255,255,0.52)',
          sheenColor: 'rgba(255,255,255,0.62)',
          sheenOpacity: 0.52,
          radius: 19,
          clusterRadius: 7,
          shadowColor: '#0b0714',
          shadowOpacity: 0.09,
          textColor: '#14332b',
          mutedTextColor: '#356256',
          charm: {
            source: BUBBLE_ASSETS.celadon.charmUser,
            size: 18,
            top: -7,
            right: -6,
          },
        },
        bot: isDark
          ? {
          bgImage: BUBBLE_ASSETS.celadon.botDark,
          fallbackColor: '#152d28',
          borderColor: 'rgba(154,222,204,0.20)',
          borderWidth: 1,
          innerBorderColor: 'rgba(255,255,255,0.09)',
          sheenColor: 'rgba(255,255,255,0.26)',
          sheenOpacity: 0.55,
          radius: 19,
          clusterRadius: 7,
          shadowColor: '#0b0714',
          shadowOpacity: 0.28,
          textColor: '#e4f2ed',
          mutedTextColor: '#b0d8cb',
          charm: {
            source: BUBBLE_ASSETS.celadon.charmBot,
            size: 15,
            top: -6,
            left: -6,
          },
        }
          : {
          bgImage: BUBBLE_ASSETS.celadon.botLight,
          fallbackColor: '#f0f8f3',
          borderColor: 'rgba(88,148,130,0.24)',
          borderWidth: 1,
          innerBorderColor: 'rgba(255,255,255,0.52)',
          sheenColor: 'rgba(255,255,255,0.62)',
          sheenOpacity: 0.52,
          radius: 19,
          clusterRadius: 7,
          shadowColor: '#0b0714',
          shadowOpacity: 0.07,
          textColor: '#1c322b',
          mutedTextColor: '#4a6d62',
          charm: {
            source: BUBBLE_ASSETS.celadon.charmBot,
            size: 15,
            top: -6,
            left: -6,
          },
        },
      };
    case 'pet':
      return {
        styleId: 'pet',
        user: isDark
          ? {
          bgImage: BUBBLE_ASSETS.pet.userDark,
          fallbackColor: '#3a291c',
          borderColor: 'rgba(246,204,158,0.30)',
          borderWidth: 1,
          innerBorderColor: 'rgba(255,255,255,0.09)',
          sheenColor: 'rgba(255,255,255,0.26)',
          sheenOpacity: 0.55,
          radius: 22,
          clusterRadius: 7,
          shadowColor: '#0b0714',
          shadowOpacity: 0.28,
          textColor: '#fff4e6',
          mutedTextColor: '#e6c8aa',
          charm: {
            source: BUBBLE_ASSETS.pet.charmUser,
            size: 18,
            top: -7,
            right: -6,
          },
        }
          : {
          bgImage: BUBBLE_ASSETS.pet.userLight,
          fallbackColor: '#f9d8b6',
          borderColor: 'rgba(186,120,62,0.30)',
          borderWidth: 1,
          innerBorderColor: 'rgba(255,255,255,0.52)',
          sheenColor: 'rgba(255,255,255,0.62)',
          sheenOpacity: 0.52,
          radius: 22,
          clusterRadius: 7,
          shadowColor: '#0b0714',
          shadowOpacity: 0.09,
          textColor: '#3b2414',
          mutedTextColor: '#6f492e',
          charm: {
            source: BUBBLE_ASSETS.pet.charmUser,
            size: 18,
            top: -7,
            right: -6,
          },
        },
        bot: isDark
          ? {
          bgImage: BUBBLE_ASSETS.pet.botDark,
          fallbackColor: '#241b15',
          borderColor: 'rgba(242,202,164,0.20)',
          borderWidth: 1,
          innerBorderColor: 'rgba(255,255,255,0.09)',
          sheenColor: 'rgba(255,255,255,0.26)',
          sheenOpacity: 0.55,
          radius: 22,
          clusterRadius: 7,
          shadowColor: '#0b0714',
          shadowOpacity: 0.28,
          textColor: '#f8efe6',
          mutedTextColor: '#dbc2aa',
          charm: {
            source: BUBBLE_ASSETS.pet.charmBot,
            size: 15,
            top: -6,
            left: -6,
          },
        }
          : {
          bgImage: BUBBLE_ASSETS.pet.botLight,
          fallbackColor: '#fdf6ec',
          borderColor: 'rgba(192,140,92,0.25)',
          borderWidth: 1,
          innerBorderColor: 'rgba(255,255,255,0.52)',
          sheenColor: 'rgba(255,255,255,0.62)',
          sheenOpacity: 0.52,
          radius: 22,
          clusterRadius: 7,
          shadowColor: '#0b0714',
          shadowOpacity: 0.07,
          textColor: '#332216',
          mutedTextColor: '#73553d',
          charm: {
            source: BUBBLE_ASSETS.pet.charmBot,
            size: 15,
            top: -6,
            left: -6,
          },
        },
      };
    case 'aurora':
      return {
        styleId: 'aurora',
        user: isDark
          ? {
          bgImage: BUBBLE_ASSETS.aurora.userDark,
          fallbackColor: '#17364f',
          borderColor: 'rgba(125,211,252,0.30)',
          borderWidth: 1,
          innerBorderColor: 'rgba(255,255,255,0.09)',
          sheenColor: 'rgba(255,255,255,0.26)',
          sheenOpacity: 0.55,
          radius: 21,
          clusterRadius: 7,
          shadowColor: '#0b0714',
          shadowOpacity: 0.28,
          textColor: '#eef7ff',
          mutedTextColor: '#b9def5',
          charm: {
            source: BUBBLE_ASSETS.aurora.charmUser,
            size: 18,
            top: -7,
            right: -6,
          },
        }
          : {
          bgImage: BUBBLE_ASSETS.aurora.userLight,
          fallbackColor: '#c9eaf7',
          borderColor: 'rgba(64,144,214,0.30)',
          borderWidth: 1,
          innerBorderColor: 'rgba(255,255,255,0.52)',
          sheenColor: 'rgba(255,255,255,0.62)',
          sheenOpacity: 0.52,
          radius: 21,
          clusterRadius: 7,
          shadowColor: '#0b0714',
          shadowOpacity: 0.09,
          textColor: '#10233d',
          mutedTextColor: '#36587e',
          charm: {
            source: BUBBLE_ASSETS.aurora.charmUser,
            size: 18,
            top: -7,
            right: -6,
          },
        },
        bot: isDark
          ? {
          bgImage: BUBBLE_ASSETS.aurora.botDark,
          fallbackColor: '#13233a',
          borderColor: 'rgba(147,197,253,0.22)',
          borderWidth: 1,
          innerBorderColor: 'rgba(255,255,255,0.09)',
          sheenColor: 'rgba(255,255,255,0.26)',
          sheenOpacity: 0.55,
          radius: 21,
          clusterRadius: 7,
          shadowColor: '#0b0714',
          shadowOpacity: 0.28,
          textColor: '#e6f1ff',
          mutedTextColor: '#b5d4f2',
          charm: {
            source: BUBBLE_ASSETS.aurora.charmBot,
            size: 15,
            top: -6,
            left: -6,
          },
        }
          : {
          bgImage: BUBBLE_ASSETS.aurora.botLight,
          fallbackColor: '#f0f8ff',
          borderColor: 'rgba(96,164,232,0.25)',
          borderWidth: 1,
          innerBorderColor: 'rgba(255,255,255,0.52)',
          sheenColor: 'rgba(255,255,255,0.62)',
          sheenOpacity: 0.52,
          radius: 21,
          clusterRadius: 7,
          shadowColor: '#0b0714',
          shadowOpacity: 0.07,
          textColor: '#14263f',
          mutedTextColor: '#46688c',
          charm: {
            source: BUBBLE_ASSETS.aurora.charmBot,
            size: 15,
            top: -6,
            left: -6,
          },
        },
      };
    case 'sunset':
    default:
      return {
        styleId: 'sunset',
        user: isDark
          ? {
          bgImage: BUBBLE_ASSETS.sunset.userDark,
          fallbackColor: '#56291f',
          borderColor: 'rgba(251,166,110,0.32)',
          borderWidth: 1,
          innerBorderColor: 'rgba(255,255,255,0.09)',
          sheenColor: 'rgba(255,255,255,0.26)',
          sheenOpacity: 0.55,
          radius: 22,
          clusterRadius: 7,
          shadowColor: '#0b0714',
          shadowOpacity: 0.28,
          textColor: '#fff3ea',
          mutedTextColor: '#f3c9b4',
          charm: {
            source: BUBBLE_ASSETS.sunset.charmUser,
            size: 18,
            top: -7,
            right: -6,
          },
        }
          : {
          bgImage: BUBBLE_ASSETS.sunset.userLight,
          fallbackColor: '#ffc8b1',
          borderColor: 'rgba(226,102,74,0.32)',
          borderWidth: 1,
          innerBorderColor: 'rgba(255,255,255,0.52)',
          sheenColor: 'rgba(255,255,255,0.62)',
          sheenOpacity: 0.52,
          radius: 22,
          clusterRadius: 7,
          shadowColor: '#0b0714',
          shadowOpacity: 0.09,
          textColor: '#4a1e12',
          mutedTextColor: '#803d2c',
          charm: {
            source: BUBBLE_ASSETS.sunset.charmUser,
            size: 18,
            top: -7,
            right: -6,
          },
        },
        bot: isDark
          ? {
          bgImage: BUBBLE_ASSETS.sunset.botDark,
          fallbackColor: '#281915',
          borderColor: 'rgba(253,186,116,0.22)',
          borderWidth: 1,
          innerBorderColor: 'rgba(255,255,255,0.09)',
          sheenColor: 'rgba(255,255,255,0.26)',
          sheenOpacity: 0.55,
          radius: 22,
          clusterRadius: 7,
          shadowColor: '#0b0714',
          shadowOpacity: 0.28,
          textColor: '#fceee6',
          mutedTextColor: '#e5c0ae',
          charm: {
            source: BUBBLE_ASSETS.sunset.charmBot,
            size: 15,
            top: -6,
            left: -6,
          },
        }
          : {
          bgImage: BUBBLE_ASSETS.sunset.botLight,
          fallbackColor: '#fff3eb',
          borderColor: 'rgba(222,128,96,0.25)',
          borderWidth: 1,
          innerBorderColor: 'rgba(255,255,255,0.52)',
          sheenColor: 'rgba(255,255,255,0.62)',
          sheenOpacity: 0.52,
          radius: 22,
          clusterRadius: 7,
          shadowColor: '#0b0714',
          shadowOpacity: 0.07,
          textColor: '#3a2018',
          mutedTextColor: '#7b4d3d',
          charm: {
            source: BUBBLE_ASSETS.sunset.charmBot,
            size: 15,
            top: -6,
            left: -6,
          },
        },
      };
  }
}
