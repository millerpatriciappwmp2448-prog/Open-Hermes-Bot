import { memo, useEffect, useId, useRef, useState } from 'react';
import { Animated, Easing, Image, Platform, View } from 'react-native';
import { requireNativeViewManager } from 'expo-modules-core';
import Svg, { Circle, Defs, LinearGradient, Stop } from 'react-native-svg';
import { useSafeIsFocused } from '../nav';
import { MUSE_DEFAULT_AVATAR_POSTER_DATA_URI } from '../museAvatarAsset';
import { museNative, type MuseAccountAvatarPayload } from '../museNative';
import { useTheme } from '../theme';
import { useAvatarMotion } from './AvatarMotion';

type MuseAvatarNativeProps = {
  style?: object;
  videoUri: string;
  posterUri: string;
  playing: boolean;
  cornerRadius: number;
  allowDefaultVideo?: boolean;
  onVideoError?: () => void;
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
  activeAvatarId?: string;
  selectedAvatarStem?: string;
  switchingTo?: string;
  waitingFor?: string[];
  name?: string;
  accentColor?: string;
  hasCustomAvatar?: boolean;
  updatedAt?: number;
};

export const DEFAULT_MUSE_AVATAR_ASSET: MuseLiveAvatarAsset = {
  videoUri: '',
  posterUri: MUSE_DEFAULT_AVATAR_POSTER_DATA_URI,
  hasCustomAvatar: false,
};

const avatarCache = new Map<string, MuseLiveAvatarAsset>();
const cloudSyncedAccounts = new Set<string>();
const diskCacheCheckedAccounts = new Set<string>();
const inFlight = new Map<string, Promise<MuseLiveAvatarAsset>>();
const refreshInFlight = new Map<string, Promise<MuseLiveAvatarAsset>>();
const avatarListeners = new Map<string, Set<(asset: MuseLiveAvatarAsset) => void>>();

async function resolveDiskCachedAvatarAsset(cleanId: string): Promise<MuseLiveAvatarAsset | null> {
  if (!cleanId || Platform.OS !== 'ios' || typeof museNative.getCachedAccountAvatar !== 'function') {
    return null;
  }
  const diskCached = await museNative.getCachedAccountAvatar(cleanId).catch(() => null);
  diskCacheCheckedAccounts.add(cleanId);
  const diskAccountId = typeof diskCached?.accountId === 'string' ? diskCached.accountId.trim() : '';
  if (diskCached && (!diskAccountId || diskAccountId === cleanId)) {
    const cachedAsset = payloadToAvatarAsset(diskCached);
    if (hasCustomMediaAsset(cachedAsset)) {
      avatarCache.set(cleanId, cachedAsset);
      notifyAvatarListeners(cleanId, cachedAsset);
      return cachedAsset;
    }
  }
  return null;
}

function payloadToAvatarAsset(res: MuseAccountAvatarPayload | null | undefined): MuseLiveAvatarAsset {
  return {
    videoUri: typeof res?.videoUri === 'string' ? res.videoUri : '',
    posterUri: typeof res?.imageUri === 'string' && res.imageUri ? res.imageUri : MUSE_DEFAULT_AVATAR_POSTER_DATA_URI,
    ...(typeof res?.darkVideoUri === 'string' && res.darkVideoUri ? { darkVideoUri: res.darkVideoUri } : {}),
    ...(typeof res?.darkImageUri === 'string' && res.darkImageUri ? { darkImageUri: res.darkImageUri } : {}),
    ...(typeof res?.workingVideoUri === 'string' && res.workingVideoUri ? { workingVideoUri: res.workingVideoUri } : {}),
    ...(typeof res?.darkWorkingVideoUri === 'string' && res.darkWorkingVideoUri ? { darkWorkingVideoUri: res.darkWorkingVideoUri } : {}),
    ...(typeof res?.activeAvatarId === 'string' && res.activeAvatarId ? { activeAvatarId: res.activeAvatarId } : {}),
    ...(typeof res?.selectedAvatarStem === 'string' && res.selectedAvatarStem ? { selectedAvatarStem: res.selectedAvatarStem } : {}),
    ...(typeof res?.switchingTo === 'string' && res.switchingTo ? { switchingTo: res.switchingTo } : {}),
    ...(Array.isArray(res?.waitingFor) && res.waitingFor.length > 0 ? { waitingFor: res.waitingFor.map((item: unknown) => String(item)) } : {}),
    ...(typeof res?.name === 'string' && res.name ? { name: res.name } : {}),
    ...(typeof res?.accentColor === 'string' && res.accentColor ? { accentColor: res.accentColor } : {}),
    hasCustomAvatar: Boolean(res?.hasCustomAvatar),
    ...(typeof res?.updatedAt === 'number' ? { updatedAt: res.updatedAt } : {}),
  };
}

function hasCustomMediaAsset(asset: MuseLiveAvatarAsset): boolean {
  return Boolean(
    asset.videoUri
    || asset.hasCustomAvatar
    || (asset.posterUri && asset.posterUri !== MUSE_DEFAULT_AVATAR_POSTER_DATA_URI),
  );
}

function notifyAvatarListeners(accountId: string, asset: MuseLiveAvatarAsset): void {
  const listeners = avatarListeners.get(accountId);
  if (!listeners) return;
  for (const listener of listeners) {
    try {
      listener(asset);
    } catch {
      // Ignore individual subscriber errors.
    }
  }
}

export function getCachedMuseLiveAvatarAsset(accountId?: string): MuseLiveAvatarAsset | null {
  const cleanId = (accountId || '').trim();
  if (!cleanId) return null;
  return avatarCache.get(cleanId) ?? null;
}

export function clearMuseAvatarMemoryCache(accountId?: string): void {
  const cleanId = (accountId || '').trim();
  if (cleanId) {
    avatarCache.delete(cleanId);
    cloudSyncedAccounts.delete(cleanId);
    diskCacheCheckedAccounts.delete(cleanId);
    notifyAvatarListeners(cleanId, DEFAULT_MUSE_AVATAR_ASSET);
    return;
  }
  const affected = new Set<string>([...avatarCache.keys(), ...avatarListeners.keys()]);
  avatarCache.clear();
  cloudSyncedAccounts.clear();
  diskCacheCheckedAccounts.clear();
  for (const id of affected) {
    notifyAvatarListeners(id, DEFAULT_MUSE_AVATAR_ASSET);
  }
}

export function looksLikeMuseAvatarRedesign(text?: string): boolean {
  const clean = (text || '').trim();
  if (!clean) return false;
  if (/workspace\/avatars\//i.test(clean)) return true;
  if (/(重新设计|重绘|修改|更换|换个|换一个|更新|自定义|定制|生成|增加|新增|画个|画一个|设计).{0,14}(形象|头像|卡通|外观|角色|avatar|character|mascot)/i.test(clean)) {
    return true;
  }
  if (/(形象|头像|卡通形象|角色外观).{0,14}(重新设计|重绘|修改|更换|更新|已更新|已替换|设计好|生成好|已完成|新增|增加)/i.test(clean)) {
    return true;
  }
  if (/(redesign|update|change|customize|regenerate|design|add|create|new).{0,18}(avatar|character|mascot|identity)/i.test(clean)) {
    return true;
  }
  return false;
}

export async function resolveMuseLiveAvatarAsset(
  accountId?: string,
  opts?: { forceRefresh?: boolean },
): Promise<MuseLiveAvatarAsset> {
  const cleanId = (accountId || '').trim();
  const forceRefresh = Boolean(opts?.forceRefresh);
  if (!cleanId || Platform.OS !== 'ios' || typeof museNative.resolveAccountAvatar !== 'function') {
    return DEFAULT_MUSE_AVATAR_ASSET;
  }
  if (!forceRefresh) {
    const cached = avatarCache.get(cleanId);
    if (cached && cloudSyncedAccounts.has(cleanId)) return cached;
    const pending = inFlight.get(cleanId);
    if (pending) return pending;
  } else {
    const refreshing = refreshInFlight.get(cleanId);
    if (refreshing) return refreshing;
  }

  const pendingMap = forceRefresh ? refreshInFlight : inFlight;
  const task = (async () => {
    try {
      if (!forceRefresh && !avatarCache.has(cleanId) && !diskCacheCheckedAccounts.has(cleanId)) {
        await resolveDiskCachedAvatarAsset(cleanId);
      }
      const res = forceRefresh
        ? await museNative.resolveAccountAvatar(cleanId, true)
        : await museNative.resolveAccountAvatar(cleanId);
      const resAccountId = typeof res?.accountId === 'string' ? res.accountId.trim() : '';
      if (resAccountId && resAccountId !== cleanId) {
        return avatarCache.get(cleanId) || DEFAULT_MUSE_AVATAR_ASSET;
      }
      const asset = payloadToAvatarAsset(res);
      const isFromCache = res?.fromCache === true;
      const assetHasMedia = hasCustomMediaAsset(asset);
      const isAuthoritativeCloud = !isFromCache && (res?.resolved === true || (res?.resolved !== false && (assetHasMedia || typeof res?.updatedAt === 'number')));
      if (isAuthoritativeCloud) {
        cloudSyncedAccounts.add(cleanId);
        avatarCache.set(cleanId, asset);
        notifyAvatarListeners(cleanId, asset);
        return asset;
      }
      if (assetHasMedia) {
        avatarCache.set(cleanId, asset);
        notifyAvatarListeners(cleanId, asset);
        return asset;
      }
      return avatarCache.get(cleanId) || DEFAULT_MUSE_AVATAR_ASSET;
    } catch {
      return avatarCache.get(cleanId) || DEFAULT_MUSE_AVATAR_ASSET;
    } finally {
      pendingMap.delete(cleanId);
    }
  })();
  pendingMap.set(cleanId, task);
  return task;
}

export async function selectMuseLiveAvatarStem(accountId: string, stem: string): Promise<MuseLiveAvatarAsset> {
  const cleanId = (accountId || '').trim();
  const cleanStem = (stem || '').trim();
  if (!cleanId || Platform.OS !== 'ios' || typeof museNative.setAccountAvatarOverride !== 'function') {
    return DEFAULT_MUSE_AVATAR_ASSET;
  }
  const res = await museNative.setAccountAvatarOverride(cleanId, cleanStem);
  const resAccountId = typeof res?.accountId === 'string' ? res.accountId.trim() : '';
  if (resAccountId && resAccountId !== cleanId) {
    return avatarCache.get(cleanId) || DEFAULT_MUSE_AVATAR_ASSET;
  }
  const asset: MuseLiveAvatarAsset = {
    ...payloadToAvatarAsset(res),
    updatedAt: typeof res?.updatedAt === 'number' ? res.updatedAt : Date.now(),
  };
  cloudSyncedAccounts.add(cleanId);
  avatarCache.set(cleanId, asset);
  notifyAvatarListeners(cleanId, asset);
  return asset;
}

export async function refreshMuseLiveAvatarAsset(accountId?: string): Promise<MuseLiveAvatarAsset> {
  return resolveMuseLiveAvatarAsset(accountId, { forceRefresh: true });
}

export function useMuseLiveAvatarAsset(accountId?: string, deferCloudResolve = false): MuseLiveAvatarAsset {
  const cleanId = (accountId || '').trim();
  const [state, setState] = useState<{ accountId: string; asset: MuseLiveAvatarAsset }>(() => ({
    accountId: cleanId,
    asset: (cleanId && avatarCache.get(cleanId)) || DEFAULT_MUSE_AVATAR_ASSET,
  }));

  useEffect(() => {
    let cancelled = false;
    if (!cleanId) {
      setState({ accountId: '', asset: DEFAULT_MUSE_AVATAR_ASSET });
      return;
    }
    let setForAccount = avatarListeners.get(cleanId);
    if (!setForAccount) {
      setForAccount = new Set();
      avatarListeners.set(cleanId, setForAccount);
    }
    const listener = (updated: MuseLiveAvatarAsset) => {
      if (!cancelled) setState({ accountId: cleanId, asset: updated });
    };
    setForAccount.add(listener);

    const cached = avatarCache.get(cleanId);
    setState({ accountId: cleanId, asset: cached || DEFAULT_MUSE_AVATAR_ASSET });
    if (deferCloudResolve) {
      if (!cached && !diskCacheCheckedAccounts.has(cleanId)) {
        void resolveDiskCachedAvatarAsset(cleanId).then(diskAsset => {
          if (!cancelled && diskAsset) setState({ accountId: cleanId, asset: diskAsset });
        });
      }
    } else if (!cached || !cloudSyncedAccounts.has(cleanId)) {
      void resolveMuseLiveAvatarAsset(cleanId).then(resolved => {
        if (!cancelled) setState({ accountId: cleanId, asset: resolved });
      });
    }
    return () => {
      cancelled = true;
      setForAccount?.delete(listener);
      if (setForAccount && setForAccount.size === 0) {
        avatarListeners.delete(cleanId);
      }
    };
  }, [cleanId, deferCloudResolve]);

  return state.accountId === cleanId
    ? state.asset
    : ((cleanId && avatarCache.get(cleanId)) || DEFAULT_MUSE_AVATAR_ASSET);
}

/**
 * Renders the authentic Muse cartoon character using the original unmodified
 * looping video from the Muse web experience (and custom avatar if configured),
 * falling back cleanly to living motion on custom images or static poster when
 * reduced-motion or non-iOS.
 */
export const MuseLiveAvatar = memo(function MuseLiveAvatar({
  accountId,
  size = 38,
  animated = size >= 22,
  active = false,
  ringColor,
  surface = 'auto',
  deferCloudResolve = false,
}: {
  accountId?: string;
  size?: number;
  animated?: boolean;
  active?: boolean;
  ringColor?: string;
  surface?: 'auto' | 'dark' | 'light';
  deferCloudResolve?: boolean;
}) {
  const allowed = useAvatarMotion();
  const focused = useSafeIsFocused();
  const moving = animated && allowed && focused;
  const cleanAccountId = (accountId || '').trim();
  const asset = useMuseLiveAvatarAsset(cleanAccountId, deferCloudResolve);
  const { scheme } = useTheme();
  const isDark = surface === 'dark' ? true : surface === 'light' ? false : scheme === 'dark';
  const rawSelectedVideoUri = isDark
    ? (active ? (asset.darkWorkingVideoUri || asset.workingVideoUri || asset.darkVideoUri || asset.videoUri) : (asset.darkVideoUri || asset.videoUri))
    : (active ? (asset.workingVideoUri || asset.videoUri) : asset.videoUri);
  const [failedVideoUri, setFailedVideoUri] = useState('');
  useEffect(() => {
    setFailedVideoUri('');
  }, [cleanAccountId, rawSelectedVideoUri]);
  const selectedVideoUri = rawSelectedVideoUri && rawSelectedVideoUri !== failedVideoUri
    ? rawSelectedVideoUri
    : '';
  const selectedPosterUri = (isDark ? asset.darkImageUri : undefined) || asset.posterUri || MUSE_DEFAULT_AVATAR_POSTER_DATA_URI;
  const allowDefaultVideo = !asset.hasCustomAvatar || Boolean(selectedVideoUri);
  const hasNativeVideoComponent = typeof MuseAvatarNativeView === 'function' || typeof MuseAvatarNativeView === 'string';
  const usesNativeVideo = Platform.OS === 'ios' && moving && allowDefaultVideo && hasNativeVideoComponent;
  const [posterFailed, setPosterFailed] = useState(false);
  useEffect(() => {
    setPosterFailed(false);
  }, [cleanAccountId, selectedPosterUri]);
  const effectivePosterUri = posterFailed ? MUSE_DEFAULT_AVATAR_POSTER_DATA_URI : selectedPosterUri;
  const rawId = useId();
  const haloId = `muse-live-halo-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const haloSpin = useRef(new Animated.Value(0)).current;
  const breatheAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!moving || usesNativeVideo) {
      breatheAnim.setValue(0);
      return;
    }
    const easeInOut = typeof Easing.inOut === 'function' && typeof Easing.sin === 'function'
      ? Easing.inOut(Easing.sin)
      : undefined;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(breatheAnim, {
          toValue: 1,
          duration: active ? 1300 : 2100,
          ...(easeInOut ? { easing: easeInOut } : {}),
          useNativeDriver: Platform.OS !== 'web',
          isInteraction: false,
        }),
        Animated.timing(breatheAnim, {
          toValue: 0,
          duration: active ? 1300 : 2100,
          ...(easeInOut ? { easing: easeInOut } : {}),
          useNativeDriver: Platform.OS !== 'web',
          isInteraction: false,
        }),
      ]),
    );
    loop.start();
    return () => {
      loop.stop();
      breatheAnim.setValue(0);
    };
  }, [active, breatheAnim, moving, usesNativeVideo]);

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
          <Animated.View
            style={{
              width: size,
              height: size,
                transform: moving && !usesNativeVideo
                  ? [
                      {
                        scale: breatheAnim.interpolate({
                          inputRange: [0, 1],
                          outputRange: [1, active ? 1.085 : 1.065],
                        }),
                      },
                      {
                        translateY: breatheAnim.interpolate({
                          inputRange: [0, 1],
                          outputRange: [
                            0,
                            size >= 96 ? (active ? -4.5 : -3.0) : (active ? -3.0 : -2.2),
                          ],
                        }),
                      },
                      {
                        rotate: breatheAnim.interpolate({
                          inputRange: [0, 0.5, 1],
                          outputRange: size >= 96 ? ['-2.6deg', '0deg', '2.6deg'] : ['-2.2deg', '0deg', '2.2deg'],
                        }),
                      },
                    ]
                  : [],
            }}
          >
            <Image
              source={{ uri: effectivePosterUri }}
              onError={() => setPosterFailed(true)}
              style={{ width: size, height: size, borderRadius: size / 2 }}
              resizeMode="cover"
            />
          </Animated.View>
        ) : null}
        {Platform.OS === 'ios' && moving && allowDefaultVideo && hasNativeVideoComponent && MuseAvatarNativeView ? (
          <MuseAvatarNativeView
            key={cleanAccountId || 'default'}
            videoUri={selectedVideoUri}
            posterUri={effectivePosterUri}
            playing={moving}
            cornerRadius={size / 2}
            allowDefaultVideo={allowDefaultVideo}
            onVideoError={() => {
              if (selectedVideoUri) {
                setFailedVideoUri(selectedVideoUri);
              }
            }}
            style={{ position: 'absolute', top: 0, left: 0, width: size, height: size }}
          />
        ) : null}
      </View>
    </View>
  );
});
