import { useId } from 'react';
import { Text, View } from 'react-native';
import Svg, { Circle, Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg';
import { useTheme } from '../theme';

export type BrandKind = 'cue' | 'muse' | 'codex' | 'hermes';
export type CueMood = 'normal' | 'blink' | 'flipWink' | 'happy' | 'wide' | 'lookLeft' | 'lookRight' | 'lookUp';

function safeSvgId(prefix: string, raw: string) {
  return `${prefix}-${raw.replace(/[^a-zA-Z0-9_-]/g, '')}`;
}

export function CueGlyph({
  size = 22,
  mood = 'normal',
  dotPhase,
}: {
  size?: number;
  mood?: CueMood;
  dotPhase?: number;
}) {
  const gradId = safeSvgId('cueBody', useId());
  const dots = [13.5, 16, 18.5];
  const pupil =
    mood === 'lookLeft'
      ? { cx: 11.9, cy: 17.8 }
      : mood === 'lookRight'
        ? { cx: 13.5, cy: 17.7 }
        : mood === 'lookUp'
          ? { cx: 12.7, cy: 16.9 }
          : { cx: 13.1, cy: 17.8 };

  return (
    <Svg width={size} height={size} viewBox="0 0 32 32" fill="none">
      <Defs>
        <LinearGradient id={gradId} x1="4" y1="6" x2="28" y2="28" gradientUnits="userSpaceOnUse">
          <Stop offset="0" stopColor="#3b82f6" />
          <Stop offset="1" stopColor="#1d4ed8" />
        </LinearGradient>
      </Defs>
      {/* Top tiny chat-pill crest */}
      <Rect x="10" y="3" width="12" height="5.2" rx="2.6" fill="#dbeafe" />
      {dots.map((cx, index) => {
        const lifted = dotPhase === index;
        return (
          <Circle
            key={cx}
            cx={cx}
            cy={lifted ? 4.85 : 5.6}
            r={lifted ? 1.18 : 1}
            fill={lifted ? '#1d4ed8' : '#2563eb'}
          />
        );
      })}
      {/* Friendly blocky Cue mascot body */}
      <Path
        d="M7.5 13.5C7.5 11.2 9.4 9.5 11.7 9.5h8.6c2.3 0 4.2 1.7 4.2 4v1.4l1.9 1.6c.7.6.7 1.7 0 2.3l-1.9 1.6v2.1c0 2.3-1.9 4-4.2 4h-1.8l-.8 2.2c-.3.8-1.4.8-1.7 0l-.8-2.2h-2.4l-.8 2.2c-.3.8-1.4.8-1.7 0l-.8-2.2H11.7c-2.3 0-4.2-1.7-4.2-4v-2.1l-1.9-1.6c-.7-.6-.7-1.7 0-2.3l1.9-1.6v-1.4Z"
        fill={`url(#${gradId})`}
      />
      {mood === 'blink' ? (
        <>
          <Path d="M10.7 17.8c1 .7 2.6.7 3.6 0" stroke="#ffffff" strokeWidth="2.1" strokeLinecap="round" />
          <Path d="M17.7 17.8c1 .7 2.6.7 3.6 0" stroke="#ffffff" strokeWidth="2.1" strokeLinecap="round" />
        </>
      ) : mood === 'happy' ? (
        <>
          <Path d="M10.6 18.6c.8-1.7 2.8-1.7 3.6 0" stroke="#ffffff" strokeWidth="2.1" strokeLinecap="round" />
          <Path d="M17.8 18.6c.8-1.7 2.8-1.7 3.6 0" stroke="#ffffff" strokeWidth="2.1" strokeLinecap="round" />
        </>
      ) : mood === 'wide' ? (
        <>
          <Circle cx="12.5" cy="17.7" r="2.35" fill="#ffffff" />
          <Circle cx="12.9" cy="17.4" r="1.05" fill="#1e293b" />
          <Circle cx="19.5" cy="17.7" r="2.35" fill="#ffffff" />
          <Circle cx="19.9" cy="17.4" r="1.05" fill="#1e293b" />
        </>
      ) : mood === 'flipWink' ? (
        <>
          <Path d="M11.2 16.1 14 17.8l-2.8 1.7" stroke="#ffffff" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
          <Circle cx="19.4" cy="17.8" r="2.2" fill="#ffffff" />
          <Circle cx="18.9" cy="17.8" r="1.05" fill="#1e293b" />
        </>
      ) : (
        <>
          {/* Left eye */}
          <Circle cx="12.6" cy="17.8" r="2.2" fill="#ffffff" />
          <Circle cx={pupil.cx} cy={pupil.cy} r="1.05" fill="#1e293b" />
          {/* Right playful wink "<" eye */}
          <Path d="M20.6 16.1 17.8 17.8l2.8 1.7" stroke="#ffffff" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
        </>
      )}
    </Svg>
  );
}

const MUSE_PALETTES: readonly [string, string, string][] = [
  ['#1d4ed8', '#2563eb', '#3b82f6'],
  ['#2563eb', '#0ea5e9', '#6366f1'],
  ['#1e40af', '#3b82f6', '#38bdf8'],
];

export function MuseGlyph({
  size = 22,
  shimmer = 0,
  sparkle = false,
}: {
  size?: number;
  shimmer?: number;
  sparkle?: boolean;
}) {
  const gradId = safeSvgId('museWave', useId());
  const stops = MUSE_PALETTES[Math.abs(shimmer) % MUSE_PALETTES.length] ?? MUSE_PALETTES[0];
  return (
    <Svg width={size} height={size} viewBox="0 0 32 32" fill="none">
      <Defs>
        <LinearGradient id={gradId} x1="3" y1="9" x2="29" y2="23" gradientUnits="userSpaceOnUse">
          <Stop offset="0" stopColor={stops[0]} />
          <Stop offset="0.55" stopColor={stops[1]} />
          <Stop offset="1" stopColor={stops[2]} />
        </LinearGradient>
      </Defs>
      {sparkle ? (
        <>
          <Circle cx="9.6" cy="6.2" r="1.25" fill="#38bdf8" opacity="0.9" />
          <Circle cx="23.4" cy="7.4" r="1" fill="#6366f1" opacity="0.85" />
        </>
      ) : null}
      {/* Fluid continuous Meta Muse wavy "m" ribbon */}
      <Path
        d="M4.2 21.5C5.4 16.4 7.3 10.4 9.6 10.4c2.1 0 2.2 6.2 2.9 9.5.35 1.65 1.35 1.7 2-.15 1.05-3.05 2.4-9.35 4.45-9.35 1.95 0 2.15 5.95 2.85 9.35.35 1.75 1.35 1.8 2.05-.1 1-2.75 2.3-7.75 3.9-8.85"
        stroke={`url(#${gradId})`}
        strokeWidth="3.35"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

export function CodexGlyph({ size = 20 }: { size?: number }) {
  const gradId = safeSvgId('codexGrad', useId());
  return (
    <Svg width={size} height={size} viewBox="0 0 32 32" fill="none">
      <Defs>
        <LinearGradient id={gradId} x1="5" y1="6" x2="27" y2="26" gradientUnits="userSpaceOnUse">
          <Stop offset="0" stopColor="#0ea5e9" />
          <Stop offset="1" stopColor="#10b981" />
        </LinearGradient>
      </Defs>
      <Path
        d="M11.5 10.5 6 16l5.5 5.5M20.5 10.5 26 16l-5.5 5.5M18 8.5l-4 15"
        stroke={`url(#${gradId})`}
        strokeWidth="2.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

export function HermesGlyph({ size = 20 }: { size?: number }) {
  const gradId = safeSvgId('hermesGrad', useId());
  return (
    <Svg width={size} height={size} viewBox="0 0 32 32" fill="none">
      <Defs>
        <LinearGradient id={gradId} x1="6" y1="6" x2="26" y2="26" gradientUnits="userSpaceOnUse">
          <Stop offset="0" stopColor="#10b981" />
          <Stop offset="1" stopColor="#059669" />
        </LinearGradient>
      </Defs>
      <Circle cx="16" cy="16" r="10.5" fill={`url(#${gradId})`} />
      <Circle cx="12.5" cy="14.6" r="1.7" fill="#ffffff" />
      <Circle cx="19.5" cy="14.6" r="1.7" fill="#ffffff" />
      <Path d="M12.6 19.6c1.2 1.3 2.3 1.8 3.4 1.8s2.2-.5 3.4-1.8" stroke="#ffffff" strokeWidth="1.9" strokeLinecap="round" />
    </Svg>
  );
}

export function BrandGlyph({
  kind,
  size = 18,
  cueMood,
  cueDotPhase,
  museShimmer,
  museSparkle,
}: {
  kind: BrandKind;
  size?: number;
  cueMood?: CueMood;
  cueDotPhase?: number;
  museShimmer?: number;
  museSparkle?: boolean;
}) {
  if (kind === 'cue') return <CueGlyph size={size} mood={cueMood} dotPhase={cueDotPhase} />;
  if (kind === 'muse') return <MuseGlyph size={size} shimmer={museShimmer} sparkle={museSparkle} />;
  if (kind === 'codex') return <CodexGlyph size={size} />;
  return <HermesGlyph size={size} />;
}

export function PlatformIconTile({
  kind,
  size = 46,
  status,
  ringColor,
  cueMood,
  cueDotPhase,
  museShimmer,
  museSparkle,
}: {
  kind: BrandKind;
  size?: number;
  status?: 'online' | 'warning' | 'offline';
  ringColor?: string;
  cueMood?: CueMood;
  cueDotPhase?: number;
  museShimmer?: number;
  museSparkle?: boolean;
}) {
  const { C, scheme } = useTheme();
  const isDark = scheme === 'dark';
  const tileBg =
    kind === 'codex'
      ? (isDark ? 'rgba(16,185,129,0.14)' : '#ecfdf5')
      : kind === 'hermes'
        ? (isDark ? 'rgba(16,185,129,0.14)' : '#ecfdf5')
        : (isDark ? 'rgba(59,130,246,0.14)' : '#eef4ff');
  const tileBorder =
    kind === 'codex' || kind === 'hermes'
      ? (isDark ? 'rgba(52,211,153,0.24)' : '#d1fae5')
      : (isDark ? 'rgba(96,165,250,0.24)' : '#dce8ff');
  const dotSize = Math.max(10, Math.round(size * 0.24));
  const dotColor = status === 'online' ? '#10b981' : status === 'warning' ? '#f59e0b' : '#94a3b8';

  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: Math.round(size * 0.3),
        backgroundColor: tileBg,
        borderWidth: 1,
        borderColor: tileBorder,
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
      }}
    >
      <BrandGlyph
        kind={kind}
        size={Math.round(size * 0.62)}
        cueMood={cueMood}
        cueDotPhase={cueDotPhase}
        museShimmer={museShimmer}
        museSparkle={museSparkle}
      />
      {status ? (
        <View
          style={{
            position: 'absolute',
            right: -2,
            bottom: -2,
            width: dotSize,
            height: dotSize,
            borderRadius: dotSize / 2,
            backgroundColor: dotColor,
            borderWidth: 2,
            borderColor: ringColor || C.cardRaised,
          }}
        />
      ) : null}
    </View>
  );
}

export function PlatformTagPill({
  kind,
  label,
}: {
  kind: BrandKind | 'group';
  label: string;
}) {
  const { scheme } = useTheme();
  const isDark = scheme === 'dark';
  const bg =
    kind === 'codex' || kind === 'hermes'
      ? (isDark ? 'rgba(16,185,129,0.18)' : '#e6f9f0')
      : kind === 'group'
        ? (isDark ? 'rgba(148,163,184,0.18)' : '#f1f5f9')
        : (isDark ? 'rgba(59,130,246,0.20)' : '#e8f1ff');
  const color =
    kind === 'codex' || kind === 'hermes'
      ? (isDark ? '#34d399' : '#059669')
      : kind === 'group'
        ? (isDark ? '#cbd5e1' : '#475569')
        : (isDark ? '#7db4ff' : '#2563eb');

  return (
    <View
      style={{
        paddingHorizontal: 8,
        paddingVertical: 2.5,
        borderRadius: 999,
        backgroundColor: bg,
        flexShrink: 0,
      }}
    >
      <Text style={{ color, fontSize: 11, fontWeight: '600' }}>{label}</Text>
    </View>
  );
}
