import { memo, useEffect, useId, useRef, useState } from 'react';
import { useSafeIsFocused } from '../nav';
import { Animated, Easing, Platform, Text, View } from 'react-native';
import Svg, { Circle, Defs, LinearGradient, Stop } from 'react-native-svg';
import { Bloub } from './Bloub';
import { useAvatarMotion } from './AvatarMotion';
import { PlatformIconTile, type CueMood } from './PlatformIcons';
import { MuseLiveAvatar } from './MuseLiveAvatar';
import type { BloubShape } from '../bloubFrames';
import type { NativeProvider } from '../nativeAgents';
import type { GroupAvatarMember } from '../utils/groupAvatar';

export type BotAvatarStyle = 'bloub' | 'brand' | 'muse-live';

const CUE_IDLE_SEQUENCE: readonly { mood: CueMood; ms: number }[] = [
  { mood: 'normal', ms: 2200 },
  { mood: 'lookLeft', ms: 1300 },
  { mood: 'blink', ms: 180 },
  { mood: 'normal', ms: 1900 },
  { mood: 'flipWink', ms: 1100 },
  { mood: 'lookRight', ms: 1200 },
  { mood: 'blink', ms: 180 },
  { mood: 'happy', ms: 1200 },
  { mood: 'normal', ms: 2100 },
  { mood: 'wide', ms: 950 },
  { mood: 'lookUp', ms: 1200 },
];

const CUE_ACTIVE_SEQUENCE: readonly { mood: CueMood; ms: number }[] = [
  { mood: 'lookUp', ms: 1350 },
  { mood: 'wide', ms: 1150 },
  { mood: 'lookLeft', ms: 1300 },
  { mood: 'blink', ms: 180 },
  { mood: 'lookRight', ms: 1300 },
  { mood: 'flipWink', ms: 1050 },
];

const CUE_REACTIONS: readonly CueMood[] = ['happy', 'flipWink', 'wide', 'lookUp'];

const BRAND_RING_MIN_PX = 36;

const AnimatedBrandAvatar = memo(function AnimatedBrandAvatar({
  provider,
  size,
  animated,
  active,
  ringColor,
  reactionKey,
}: {
  provider: 'cue' | 'muse';
  size: number;
  animated: boolean;
  active: boolean;
  ringColor?: string;
  reactionKey: number;
}) {
  const allowed = useAvatarMotion();
  const focused = useSafeIsFocused();
  const moving = animated && allowed && focused;
  const rawId = useId();
  const haloId = `brand-halo-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;

  const sway = useRef(new Animated.Value(0)).current;
  const pop = useRef(new Animated.Value(0)).current;
  const spin = useRef(new Animated.Value(0)).current;
  const haloSpin = useRef(new Animated.Value(0)).current;
  const prevActive = useRef(active);
  const prevReaction = useRef(reactionKey);
  const reactionStep = useRef(0);

  const [cueMood, setCueMood] = useState<CueMood>('normal');
  const [cueDotPhase, setCueDotPhase] = useState<number | undefined>(undefined);
  const [museShimmer, setMuseShimmer] = useState(0);
  const [celebrating, setCelebrating] = useState(false);

  const triggerBounce = (nextMood?: CueMood, withSpin = false) => {
    if (!moving) return;
    if (provider === 'cue' && nextMood) setCueMood(nextMood);
    setCelebrating(true);
    pop.setValue(0);
    const easeOut = typeof Easing.out === 'function' && typeof Easing.quad === 'function'
      ? Easing.out(Easing.quad)
      : undefined;
    const easeInOut = typeof Easing.inOut === 'function' && typeof Easing.sin === 'function'
      ? Easing.inOut(Easing.sin)
      : undefined;
    const hopAnim = Animated.sequence([
      Animated.timing(pop, {
        toValue: 1,
        duration: withSpin ? 260 : 180,
        ...(easeOut ? { easing: easeOut } : {}),
        useNativeDriver: Platform.OS !== 'web',
        isInteraction: false,
      }),
      Animated.timing(pop, {
        toValue: 0,
        duration: withSpin ? 360 : 280,
        ...(easeOut ? { easing: easeOut } : {}),
        useNativeDriver: Platform.OS !== 'web',
        isInteraction: false,
      }),
    ]);
    if (withSpin) {
      spin.setValue(0);
      Animated.parallel([
        hopAnim,
        Animated.timing(spin, {
          toValue: 1,
          duration: 980,
          ...(easeInOut ? { easing: easeInOut } : {}),
          useNativeDriver: Platform.OS !== 'web',
          isInteraction: false,
        }),
      ]).start(({ finished }) => {
        if (finished) spin.setValue(0);
      });
    } else {
      hopAnim.start();
    }
  };

  useEffect(() => {
    if (!celebrating) return;
    const timer = setTimeout(() => setCelebrating(false), 950);
    return () => clearTimeout(timer);
  }, [celebrating]);

  useEffect(() => {
    if (prevActive.current && !active && moving) {
      triggerBounce('happy', true);
    }
    prevActive.current = active;
  }, [active, moving]);

  useEffect(() => {
    if (reactionKey > prevReaction.current && moving) {
      const stepIdx = reactionStep.current;
      const mood = CUE_REACTIONS[stepIdx % CUE_REACTIONS.length] ?? 'happy';
      reactionStep.current += 1;
      triggerBounce(mood, stepIdx % 2 === 0);
    }
    prevReaction.current = reactionKey;
  }, [reactionKey, moving]);

  useEffect(() => {
    if (!moving || active) {
      spin.setValue(0);
      return;
    }
    let cancelled = false;
    let spinTimer: ReturnType<typeof setTimeout> | null = null;
    const scheduleSpin = (waitMs: number) => {
      spinTimer = setTimeout(() => {
        if (cancelled) return;
        triggerBounce(provider === 'cue' ? 'happy' : undefined, true);
        scheduleSpin(provider === 'cue' ? 8800 : 9800);
      }, waitMs);
    };
    scheduleSpin(provider === 'cue' ? 5400 : 6600);
    return () => {
      cancelled = true;
      if (spinTimer) clearTimeout(spinTimer);
      spin.setValue(0);
    };
  }, [active, moving, provider, spin]);

  useEffect(() => {
    sway.setValue(0);
    if (!moving) return;
    const duration = active ? 2200 : 2800;
    const ease = typeof Easing.inOut === 'function' && typeof Easing.sin === 'function'
      ? Easing.inOut(Easing.sin)
      : undefined;
    const step = (toValue: number) => Animated.timing(sway, {
      toValue,
      duration,
      ...(ease ? { easing: ease } : {}),
      useNativeDriver: Platform.OS !== 'web',
      isInteraction: false,
    });
    const loop = Animated.loop(Animated.sequence([step(1), step(0)]));
    loop.start();
    return () => {
      loop.stop();
      sway.setValue(0);
    };
  }, [active, moving, sway]);

  useEffect(() => {
    haloSpin.setValue(0);
    if (!moving || !active || size < BRAND_RING_MIN_PX) return;
    const linear = typeof Easing.linear === 'function' ? Easing.linear : undefined;
    const loop = Animated.loop(
      Animated.timing(haloSpin, {
        toValue: 1,
        duration: 2400,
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

  useEffect(() => {
    if (!moving) {
      setCueMood('normal');
      setCueDotPhase(undefined);
      setMuseShimmer(0);
      return;
    }

    let cancelled = false;
    let moodTimer: ReturnType<typeof setTimeout> | null = null;
    let dotTimer: ReturnType<typeof setTimeout> | null = null;

    if (provider === 'cue') {
      const seq = active ? CUE_ACTIVE_SEQUENCE : CUE_IDLE_SEQUENCE;
      let idx = 0;
      const advanceMood = () => {
        if (cancelled) return;
        const item = seq[idx % seq.length] ?? seq[0];
        idx += 1;
        setCueMood(item.mood);
        moodTimer = setTimeout(advanceMood, item.ms);
      };
      moodTimer = setTimeout(advanceMood, active ? 500 : 1200);

      let dotIdx = 0;
      const advanceDot = () => {
        if (cancelled) return;
        const phase = dotIdx % 4;
        dotIdx += 1;
        setCueDotPhase(phase < 3 ? phase : undefined);
        dotTimer = setTimeout(advanceDot, active ? 320 : phase === 3 ? 2200 : 280);
      };
      dotTimer = setTimeout(advanceDot, active ? 260 : 1400);
    } else {
      let shimmerIdx = 0;
      const advanceShimmer = () => {
        if (cancelled) return;
        shimmerIdx = (shimmerIdx + 1) % 3;
        setMuseShimmer(shimmerIdx);
        moodTimer = setTimeout(advanceShimmer, active ? 750 : 1900);
      };
      moodTimer = setTimeout(advanceShimmer, active ? 500 : 1400);
    }

    return () => {
      cancelled = true;
      if (moodTimer) clearTimeout(moodTimer);
      if (dotTimer) clearTimeout(dotTimer);
    };
  }, [active, moving, provider]);

  const showHalo = moving && active && size >= BRAND_RING_MIN_PX;
  const haloPad = 4;
  const haloSize = size + haloPad * 2;
  const haloRadius = haloSize / 2 - 1.5;
  const haloCircumference = 2 * Math.PI * haloRadius;

  const liftAmp = size * (active ? 0.042 : 0.024);
  const tiltDeg = active ? 3.2 : 2.1;

  return (
    <View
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
                <Stop offset="0.55" stopColor="#3b82f6" stopOpacity="0.6" />
                <Stop offset="1" stopColor="#8b5cf6" stopOpacity="0.08" />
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

      <Animated.View
        testID={moving ? (active ? 'avatar-thinking' : 'avatar-idle') : 'avatar-still'}
        style={
          moving
            ? {
                width: size,
                height: size,
                transform: [
                  {
                    translateY: sway.interpolate({
                      inputRange: [0, 1],
                      outputRange: [0, -liftAmp],
                    }),
                  },
                  {
                    rotate: sway.interpolate({
                      inputRange: [0, 0.5, 1],
                      outputRange: [`-${tiltDeg}deg`, '0deg', `${tiltDeg}deg`],
                    }),
                  },
                ],
              }
            : { width: size, height: size }
        }
      >
        <Animated.View
          style={
            moving
              ? {
                  width: size,
                  height: size,
                  transform: [
                    {
                      translateY: pop.interpolate({
                        inputRange: [0, 1],
                        outputRange: [0, -size * 0.085],
                      }),
                    },
                    {
                      rotate: spin.interpolate({
                        inputRange: [0, 1],
                        outputRange: ['0deg', '360deg'],
                      }),
                    },
                    {
                      scale: pop.interpolate({
                        inputRange: [0, 1],
                        outputRange: [1, 1.07],
                      }),
                    },
                  ],
                }
              : { width: size, height: size }
          }
        >
          <PlatformIconTile
            kind={provider}
            size={size}
            ringColor={ringColor}
            cueMood={moving && provider === 'cue' ? cueMood : 'normal'}
            cueDotPhase={moving && provider === 'cue' ? cueDotPhase : undefined}
            museShimmer={moving && provider === 'muse' ? museShimmer : 0}
            museSparkle={moving && provider === 'muse' && (active || celebrating)}
          />
        </Animated.View>
      </Animated.View>
    </View>
  );
});

export function BotAvatar({
  shape = 'cercle',
  color = '#8b5cf6',
  provider,
  accountId,
  avatarStyle = 'bloub',
  size = 38,
  animated,
  active = false,
  ringColor,
  reactionKey = 0,
  surface = 'auto',
  deferCloudResolve = false,
}: {
  shape?: BloubShape;
  color?: string;
  provider?: NativeProvider;
  accountId?: string;
  avatarStyle?: BotAvatarStyle;
  size?: number;
  animated?: boolean;
  active?: boolean;
  ringColor?: string;
  reactionKey?: number;
  surface?: 'auto' | 'dark' | 'light';
  deferCloudResolve?: boolean;
}) {
  if (avatarStyle === 'muse-live' && provider === 'muse') {
    const museAnimated = animated ?? size >= 22;
    return (
      <MuseLiveAvatar
        accountId={accountId}
        size={size}
        animated={museAnimated}
        active={active}
        ringColor={ringColor}
        surface={surface}
        deferCloudResolve={deferCloudResolve}
      />
    );
  }
  const resolvedAnimated = animated ?? size >= 30;
  if (avatarStyle === 'brand' && (provider === 'cue' || provider === 'muse')) {
    return (
      <AnimatedBrandAvatar
        provider={provider}
        size={size}
        animated={resolvedAnimated}
        active={active}
        ringColor={ringColor}
        reactionKey={reactionKey}
      />
    );
  }
  return (
    <Bloub
      shape={shape}
      color={color}
      size={size}
      animated={resolvedAnimated}
      active={active}
      reactionKey={reactionKey}
    />
  );
}

const GROUP_AVATAR_LAYOUT = [
  { top: 0, left: 9, scale: 0.62 },
  { bottom: 0, left: 0, scale: 0.56 },
  { bottom: 2, right: 0, scale: 0.52 },
] as const;

export function GroupAvatar({
  members,
  size = 40,
  active = false,
  ringColor,
  deferCloudResolve = true,
}: {
  members: GroupAvatarMember[];
  size?: number;
  active?: boolean;
  ringColor?: string;
  deferCloudResolve?: boolean;
}) {
  const visible = members.slice(0, 3);
  const extra = members.length - visible.length;
  const px = size;

  if (visible.length === 1) {
    const only = visible[0];
    return (
      <BotAvatar
        shape={only.shape}
        color={only.color}
        provider={only.provider}
        accountId={only.accountId}
        avatarStyle={only.avatarStyle}
        size={px}
        animated={false}
        active={active}
        ringColor={ringColor}
        deferCloudResolve={deferCloudResolve}
      />
    );
  }

  return (
    <View style={{ width: px, height: px, position: 'relative' }}>
      {visible.map((member, index) => {
        const place = GROUP_AVATAR_LAYOUT[index];
        const childSize = Math.max(12, Math.round(px * place.scale));
        return (
          <View
            key={index}
            style={{
              position: 'absolute',
              width: `${place.scale * 100}%`,
              height: `${place.scale * 100}%`,
              top: 'top' in place ? `${place.top}%` : undefined,
              bottom: 'bottom' in place ? `${place.bottom}%` : undefined,
              left: 'left' in place ? `${place.left}%` : undefined,
              right: 'right' in place ? `${place.right}%` : undefined,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <BotAvatar
              shape={member.shape}
              color={member.color}
              provider={member.provider}
              accountId={member.accountId}
              avatarStyle={member.avatarStyle}
              size={childSize}
              animated={false}
              active={active}
              ringColor={ringColor}
              deferCloudResolve={deferCloudResolve}
            />
          </View>
        );
      })}
      {extra > 0 && px >= 32 ? (
        <View
          style={{
            position: 'absolute',
            right: -2,
            bottom: -2,
            minWidth: Math.round(px * 0.32),
            height: Math.round(px * 0.32),
            borderRadius: px,
            paddingHorizontal: 3,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: '#1E293B',
            borderWidth: 1,
            borderColor: ringColor || '#FFFFFF',
          }}
        >
          <Text style={{ fontSize: Math.max(9, Math.round(px * 0.2)), fontWeight: '700', color: '#FFFFFF' }}>
            +{extra}
          </Text>
        </View>
      ) : null}
    </View>
  );
}
