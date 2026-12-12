import { memo, useEffect, useId, useRef, useState } from 'react';
import { Animated, Easing, Image, Platform, View } from 'react-native';
import { requireNativeViewManager } from 'expo-modules-core';
import Svg, { Circle, Defs, LinearGradient, Stop } from 'react-native-svg';
import { useSafeIsFocused } from '../nav';
import { MUSE_DEFAULT_AVATAR_POSTER_DATA_URI } from '../museAvatarAsset';
import { museNative } from '../museNative';
import { useTheme } from '../theme';
import { useAvatarMotion } from './AvatarMotion';

type MuseAvatarNativeProps = {
  style?: object;
  videoUri: string;
  posterUri: string;
  playing: boolean;
  cornerRadius: number;
};

let MuseAvatarNativeView: React.ComponentType<MuseAvatarNativeProps> | null = null;
if (Platform.OS === 'ios') {
  try {
    MuseAvatarNativeView = requireNativeViewManager<MuseAvatarNativeProps>('HermesMuse', 'MuseAvatarView');
  } catch {
    MuseAvatarNativeView = null;
  }
}

export type MuseLiveAvatarAsset = {
  videoUri: string;
  posterUri: string;
  darkVideoUri?: string;
  darkImageUri?: string;
  workingVideoUri?: string;
  darkWorkingVideoUri?: string;
  name?: string;
  accentColor?: string;
  hasCustomAvatar?: boolean;
};

const avatarCache = new Map<string, MuseLiveAvatarAsset>();
const inFlight = new Map<string, Promise<MuseLiveAvatarAsset>>();

export function clearMuseAvatarMemoryCache(): void {
  avatarCache.clear();
}

export async function resolveMuseLiveAvatarAsset(accountId?: string): Promise<MuseLiveAvatarAsset> {
  const cleanId = (accountId || '').trim();
  const fallback: MuseLiveAvatarAsset = {
    videoUri: '',
    posterUri: MUSE_DEFAULT_AVATAR_POSTER_DATA_URI,
    hasCustomAvatar: false,
  };
  if (!cleanId || Platform.OS !== 'ios' || typeof museNative.resolveAccountAvatar !== 'function') {
    return fallback;
  }
  const cached = avatarCache.get(cleanId);
  if (cached) return cached;
  const pending = inFlight.get(cleanId);
  if (pending) return pending;

  const task = (async () => {
    try {
      const res = await museNative.resolveAccountAvatar(cleanId);
      const asset: MuseLiveAvatarAsset = {
        videoUri: typeof res?.videoUri === 'string' ? res.videoUri : '',
        posterUri: typeof res?.imageUri === 'string' && res.imageUri ? res.imageUri : MUSE_DEFAULT_AVATAR_POSTER_DATA_URI,
        ...(typeof res?.darkVideoUri === 'string' && res.darkVideoUri ? { darkVideoUri: res.darkVideoUri } : {}),
        ...(typeof res?.darkImageUri === 'string' && res.darkImageUri ? { darkImageUri: res.darkImageUri } : {}),
        ...(typeof res?.workingVideoUri === 'string' && res.workingVideoUri ? { workingVideoUri: res.workingVideoUri } : {}),
        ...(typeof res?.darkWorkingVideoUri === 'string' && res.darkWorkingVideoUri ? { darkWorkingVideoUri: res.darkWorkingVideoUri } : {}),
        ...(typeof res?.name === 'string' && res.name ? { name: res.name } : {}),
        ...(typeof res?.accentColor === 'string' && res.accentColor ? { accentColor: res.accentColor } : {}),
        hasCustomAvatar: Boolean(res?.hasCustomAvatar),
      };
      if (asset.videoUri || asset.hasCustomAvatar || (asset.posterUri && asset.posterUri !== MUSE_DEFAULT_AVATAR_POSTER_DATA_URI)) {
        avatarCache.set(cleanId, asset);
      }
      return asset;
    } catch {
      return fallback;
    } finally {
      inFlight.delete(cleanId);
    }
  })();
  inFlight.set(cleanId, task);
  return task;
}

export function useMuseLiveAvatarAsset(accountId?: string): MuseLiveAvatarAsset {
  const cleanId = (accountId || '').trim();
  const [asset, setAsset] = useState<MuseLiveAvatarAsset>(() => (
    (cleanId && avatarCache.get(cleanId)) || {
      videoUri: '',
      posterUri: MUSE_DEFAULT_AVATAR_POSTER_DATA_URI,
      hasCustomAvatar: false,
    }
  ));

  useEffect(() => {
    let cancelled = false;
    if (!cleanId) {
      setAsset({ videoUri: '', posterUri: MUSE_DEFAULT_AVATAR_POSTER_DATA_URI, hasCustomAvatar: false });
      return;
    }
    const cached = avatarCache.get(cleanId);
    if (cached) {
      setAsset(cached);
      return;
    }
    void resolveMuseLiveAvatarAsset(cleanId).then(resolved => {
      if (!cancelled) setAsset(resolved);
    });
    return () => { cancelled = true; };
  }, [cleanId]);

  return asset;
}

/**
 * Renders the authentic Muse cartoon character using the original unmodified
 * looping video from the Muse web experience (and custom avatar if configured),
 * falling back cleanly to the official static poster when reduced-motion or non-iOS.
 */
export const MuseLiveAvatar = memo(function MuseLiveAvatar({
  accountId,
  size = 38,
  animated = size >= 30,
  active = false,
  ringColor,
}: {
  accountId?: string;
  size?: number;
  animated?: boolean;
  active?: boolean;
  ringColor?: string;
}) {
  const allowed = useAvatarMotion();
  const focused = useSafeIsFocused();
  const moving = animated && allowed && focused;
  const asset = useMuseLiveAvatarAsset(accountId);
  const { themeName } = useTheme();
  const isDark = themeName === 'dark';
  const selectedVideoUri = isDark
    ? (active ? (asset.darkWorkingVideoUri || asset.workingVideoUri || asset.darkVideoUri || asset.videoUri) : (asset.darkVideoUri || asset.videoUri))
    : (active ? (asset.workingVideoUri || asset.videoUri) : asset.videoUri);
  const selectedPosterUri = (isDark ? asset.darkImageUri : undefined) || asset.posterUri || MUSE_DEFAULT_AVATAR_POSTER_DATA_URI;
  const [posterFailed, setPosterFailed] = useState(false);
  useEffect(() => {
    setPosterFailed(false);
  }, [selectedPosterUri]);
  const effectivePosterUri = posterFailed ? MUSE_DEFAULT_AVATAR_POSTER_DATA_URI : selectedPosterUri;
  const rawId = useId();
  const haloId = `muse-live-halo-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const haloSpin = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!moving || !active || size < 36) {
      haloSpin.setValue(0);
      return;
    }
    const linear = typeof Easing.linear === 'function' ? Easing.linear : undefined;
    const loop = Animated.loop(
      Animated.timing(haloSpin, {
        toValue: 1,
        duration: 1800,
        ...(linear ? { easing: linear } : {}),
        useNativeDriver: Platform.OS !== 'web',
        isInteraction: false,
      }),
    );
    loop.start();
    return () => {
      loop.stop();
      haloSpin.setValue(0);
    };
  }, [active, haloSpin, moving, size]);

  const showHalo = moving && active && size >= 36;
  const haloPad = 4;
  const haloSize = size + haloPad * 2;
  const haloRadius = haloSize / 2 - 1.5;
  const haloCircumference = 2 * Math.PI * haloRadius;

  return (
    <View
      testID={moving ? (active ? 'muse-live-avatar-active' : 'muse-live-avatar-idle') : 'muse-live-avatar-still'}
      style={{
        width: size,
        height: size,
        alignItems: 'center',
        justifyContent: 'center',
        overflow: 'visible',
      }}
    >
      {showHalo ? (
        <Animated.View
          pointerEvents="none"
          style={{
            position: 'absolute',
            width: haloSize,
            height: haloSize,
            transform: [
              {
                rotate: haloSpin.interpolate({
                  inputRange: [0, 1],
                  outputRange: ['0deg', '360deg'],
                }),
              },
            ],
          }}
        >
          <Svg width={haloSize} height={haloSize} viewBox={`0 0 ${haloSize} ${haloSize}`} fill="none">
            <Defs>
              <LinearGradient id={haloId} x1="0" y1="0" x2={String(haloSize)} y2={String(haloSize)} gradientUnits="userSpaceOnUse">
                <Stop offset="0" stopColor="#38bdf8" stopOpacity="0.95" />
                <Stop offset="0.55" stopColor="#2563eb" stopOpacity="0.65" />
                <Stop offset="1" stopColor="#818cf8" stopOpacity="0.1" />
              </LinearGradient>
            </Defs>
            <Circle
              cx={haloSize / 2}
              cy={haloSize / 2}
              r={haloRadius}
              stroke={`url(#${haloId})`}
              strokeWidth={1.8}
              strokeLinecap="round"
              strokeDasharray={`${(haloCircumference * 0.34).toFixed(2)} ${(haloCircumference * 0.66).toFixed(2)}`}
            />
          </Svg>
        </Animated.View>
      ) : null}

      <View
        style={{
          width: size,
          height: size,
          borderRadius: size / 2,
          overflow: 'hidden',
          backgroundColor: isDark ? '#000000' : '#f1ebe0',
          ...(ringColor ? { borderWidth: Math.max(1, Math.min(2, size * 0.04)), borderColor: ringColor } : {}),
        }}
      >
        {Image ? (
          <Image
            source={{ uri: effectivePosterUri }}
            onError={() => setPosterFailed(true)}
            style={{ width: size, height: size, borderRadius: size / 2 }}
            resizeMode="cover"
          />
        ) : null}
        {Platform.OS === 'ios' && moving && (typeof MuseAvatarNativeView === 'function' || typeof MuseAvatarNativeView === 'string') ? (
          <MuseAvatarNativeView
            videoUri={selectedVideoUri}
            posterUri={effectivePosterUri}
            playing={moving}
            cornerRadius={size / 2}
            style={{ position: 'absolute', top: 0, left: 0, width: size, height: size }}
          />
        ) : null}
      </View>
    </View>
  );
});
