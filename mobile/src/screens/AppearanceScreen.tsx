import { useEffect, useId, useState } from 'react';
import { t, useTranslation } from '../i18n';
import { ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import Svg, { Circle, Defs, Ellipse, Line, LinearGradient, RadialGradient, Rect, Stop } from 'react-native-svg';
import { Page } from '../components/Page';
import { CheckIcon, SparklesIcon } from '../components/Icons';
import { SpringPressable } from '../components/SpringPressable';
import { ThemeBackdrop } from '../components/ThemeBackdrop';
import { palettes, themedStyles } from '../theme';
import type { ThemeName } from '../appearance';
import { readSoundEffectsEnabled, setSoundEffectsEnabled } from '../soundEffects';
import { useVoiceCallStyle, type VoiceCallVisualStyle } from '../voiceStyleStore';

function themeDisplayName(mode: ThemeName): string {
  switch (mode) {
    case 'mist': return t('雾岚琉璃');
    case 'tide': return t('潮汐暖瓷');
    case 'sakura': return t('绯樱初霞');
    case 'dusk': return t('暮光星海');
    case 'amber': return t('落日琥珀');
    case 'aurora': return t('极光松影');
    case 'celadon': return t('青瓷朝露');
    case 'lavender': return t('紫藤云雾');
    case 'ivory': return t('象牙金');
    case 'light': return t('白天');
    case 'dark': return t('夜间');
  }
}

type PreviewGrain = { cx: string; cy: string; r: string; color: string; opacity: number };

function buildStardustPreviewGrains(): PreviewGrain[] {
  const palette = ['#4d38f2', '#b344b3', '#f75280', '#ff8052', '#ffc275', '#fff2db'];
  const grains: PreviewGrain[] = [];
  const tilt = -0.56;
  const roll = -0.24;
  const ct = Math.cos(tilt), st = Math.sin(tilt);
  const cr = Math.cos(roll), sr = Math.sin(roll);
  for (let i = 0; i < 260; i++) {
    const a = (i * 2.39996323) % (Math.PI * 2);
    const s1 = ((i * 73) % 251) / 251;
    const s2 = ((i * 131) % 241) / 241;
    const tubeA = s2 * Math.PI * 2;
    const tubeR = 0.045 + 0.14 * s1;
    const rr = 1.14 + tubeR * Math.cos(tubeA) + 0.02 * Math.sin(a * 3);
    const x3 = rr * Math.cos(a);
    const z3 = rr * Math.sin(a);
    const y3 = tubeR * 0.44 * Math.sin(tubeA);
    const y1 = y3 * ct - z3 * st;
    const z1 = y3 * st + z3 * ct;
    const x2 = x3 * cr - y1 * sr;
    const y2 = x3 * sr + y1 * cr;
    const persp = 3.6 / (3.6 - z1);
    const cx = 80 + x2 * persp * 25.5;
    const cy = 50 + y2 * persp * 25.5;
    const depth = Math.max(0, Math.min(1, z1 * 0.42 + 0.5));
    const colorIdx = Math.min(palette.length - 1, Math.floor(Math.min(1, Math.max(0, 0.35 + x2 * 0.22 - y2 * 0.45 + s1 * 0.3)) * palette.length));
    grains.push({
      cx: cx.toFixed(2),
      cy: cy.toFixed(2),
      r: (0.45 + depth * 0.95).toFixed(2),
      color: palette[colorIdx],
      opacity: Number((0.28 + depth * 0.72).toFixed(2)),
    });
  }
  return grains;
}

const STARDUST_PREVIEW_GRAINS = buildStardustPreviewGrains();

function buildSkyWheelPreviewTicks(): Array<{ x1: string; y1: string; x2: string; y2: string; opacity: number; w: string }> {
  const cx = 80, cy = 45, r = 41;
  const ticks: Array<{ x1: string; y1: string; x2: string; y2: string; opacity: number; w: string }> = [];
  for (let deg = -108; deg <= 108; deg += 6) {
    const absDeg = Math.abs(deg);
    if (absDeg < 22) continue;
    const rad = ((deg - 90) * Math.PI) / 180;
    const major = deg % 24 === 0;
    const len = major ? 5.5 : 2.8;
    ticks.push({
      x1: (cx + Math.cos(rad) * r).toFixed(2),
      y1: (cy + Math.sin(rad) * r).toFixed(2),
      x2: (cx + Math.cos(rad) * (r + len)).toFixed(2),
      y2: (cy + Math.sin(rad) * (r + len)).toFixed(2),
      opacity: major ? 0.52 : 0.26,
      w: major ? '0.9' : '0.6',
    });
  }
  return ticks;
}

const SKYWHEEL_PREVIEW_TICKS = buildSkyWheelPreviewTicks();

export function AppearanceScreen() {
  useTranslation();
  const { styles, C, preference, scheme, saveError, setAppearance } = useStyles();
  const { voiceStyle, setVoiceStyle } = useVoiceCallStyle();
  const [soundEffects, setSoundEffects] = useState(true);
  useEffect(() => {
    let active = true;
    void readSoundEffectsEnabled().then(enabled => { if (active) setSoundEffects(enabled); });
    return () => { active = false; };
  }, []);
  const toggleSoundEffects = (next: boolean) => {
    setSoundEffects(next);
    void setSoundEffectsEnabled(next);
  };

  const activeThemeLabel = preference === 'system'
    ? (scheme === 'light' ? t('白天') : t('夜间'))
    : themeDisplayName(preference);

  return (
    <Page title={t('主题')}>
      <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
        <Text style={styles.title}>{t('选择你喜欢的主题')}</Text>
        <Text style={styles.description}>{t('流光氛围与经典质感自由切换，让每一次对话都看得舒服。')}</Text>

        <View style={styles.sectionHeader}>
          <SparklesIcon size={13} color={C.green} />
          <Text style={styles.sectionTitle}>{t('流光氛围主题')}</Text>
        </View>
        <ThemePreview mode="ivory" selected={preference === 'ivory'} onPress={() => { void setAppearance('ivory'); }} />
        <View style={styles.previews}>
          <ThemePreview mode="sakura" selected={preference === 'sakura'} onPress={() => { void setAppearance('sakura'); }} />
          <ThemePreview mode="mist" selected={preference === 'mist'} onPress={() => { void setAppearance('mist'); }} />
        </View>
        <View style={styles.previews}>
          <ThemePreview mode="celadon" selected={preference === 'celadon'} onPress={() => { void setAppearance('celadon'); }} />
          <ThemePreview mode="lavender" selected={preference === 'lavender'} onPress={() => { void setAppearance('lavender'); }} />
        </View>
        <View style={styles.previews}>
          <ThemePreview mode="tide" selected={preference === 'tide'} onPress={() => { void setAppearance('tide'); }} />
          <ThemePreview mode="amber" selected={preference === 'amber'} onPress={() => { void setAppearance('amber'); }} />
        </View>
        <View style={styles.previews}>
          <ThemePreview mode="dusk" selected={preference === 'dusk'} onPress={() => { void setAppearance('dusk'); }} />
          <ThemePreview mode="aurora" selected={preference === 'aurora'} onPress={() => { void setAppearance('aurora'); }} />
        </View>

        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>{t('经典质感主题')}</Text>
        </View>
        <View style={styles.previews}>
          {(['light', 'dark'] as const).map(mode => (
            <ThemePreview key={mode} mode={mode} selected={preference === mode} onPress={() => { void setAppearance(mode); }} />
          ))}
        </View>

        <SpringPressable
          haptic
          scaleTo={0.982}
          accessibilityRole="radio"
          aria-checked={preference === 'system'}
          accessibilityLabel={t('跟随系统')}
          onPress={() => { void setAppearance('system'); }}
          style={[styles.system, preference === 'system' && styles.selected]}
        >
          <View style={styles.systemSymbol}><View style={styles.halfMoon} /></View>
          <View style={styles.flex}>
            <Text style={styles.name}>{t('跟随系统')}</Text>
            <Text style={styles.meta}>{t('随 iPhone 外观自动切换')}</Text>
          </View>
          <View style={[styles.radio, preference === 'system' && styles.checked]}>
            {preference === 'system' ? <CheckIcon size={10} color={C.bg} /> : null}
          </View>
        </SpringPressable>

        <View style={[styles.sectionHeader, styles.sectionSpacer]}>
          <SparklesIcon size={13} color={C.green} />
          <Text style={styles.sectionTitle}>{t('通话界面样式')}</Text>
        </View>
        <View style={styles.previews}>
          <VoiceStyleCard
            styleId="fireworks"
            selected={voiceStyle === 'fireworks'}
            onPress={() => { void setVoiceStyle('fireworks'); }}
          />
          <VoiceStyleCard
            styleId="skywheel"
            selected={voiceStyle === 'skywheel'}
            onPress={() => { void setVoiceStyle('skywheel'); }}
          />
        </View>
        <VoiceStyleCard
          styleId="nebula"
          featured
          selected={voiceStyle === 'nebula'}
          onPress={() => { void setVoiceStyle('nebula'); }}
        />

        <View style={styles.feedbackCard}>
          <View style={styles.flex}>
            <Text style={styles.name}>{t('交互触感与反馈')}</Text>
            <Text style={styles.meta}>{t('发送消息、收到回复与快捷操作时的轻微触感反馈')}</Text>
          </View>
          <Switch
            accessibilityLabel={t('交互触感与反馈')}
            value={soundEffects}
            onValueChange={toggleSoundEffects}
            trackColor={{ false: C.field2, true: C.green }}
            ios_backgroundColor={C.field2}
          />
        </View>

        <Text accessibilityLiveRegion="polite" style={styles.note}>
          {t('当前为{0}模式', { 0: activeThemeLabel })}
        </Text>
        <Text style={styles.note}>{t('设置会保存在这台设备上，重新打开仍然生效。')}</Text>
        {saveError ? <Text accessibilityRole="alert" style={styles.error}>{t('无法保存主题设置，请重新选择一次。')}</Text> : null}
      </ScrollView>
    </Page>
  );
}

function ThemePreview({ mode, selected, onPress }: { mode: ThemeName; selected: boolean; onPress: () => void }) {
  const { styles, C } = useStyles();
  const preview = palettes[mode];
  const featured = mode === 'ivory';
  const atmospheric = Boolean(preview.atmosphere);
  const label = themeDisplayName(mode);
  const subtitle = mode === 'ivory'
    ? t('珠光象牙丝绸 · 香槟流金')
    : mode === 'mist'
      ? t('冰川雾蓝 · 暮霞柔光')
      : mode === 'tide'
        ? t('天青潮汐 · 暖瓷晨曦')
        : mode === 'sakura'
          ? t('樱雾花瓣 · 珍珠粉霞')
          : mode === 'dusk'
            ? t('深空星海 · 极光流影')
            : mode === 'amber'
              ? t('暖橘晚霞 · 琥珀云海')
              : mode === 'aurora'
                ? t('北境极光 · 苍松星夜')
                : mode === 'celadon'
                  ? t('青瓷薄雾 · 晨露微风')
                  : mode === 'lavender'
                    ? t('淡紫云纱 · 珍珠柔光')
                    : null;
  const avatarTint = mode === 'ivory'
    ? '#c5a059'
    : mode === 'mist'
      ? '#0b6e6e'
      : mode === 'tide'
        ? '#d9714e'
        : mode === 'sakura'
          ? '#d94682'
          : mode === 'dusk'
            ? '#7dd3fc'
            : mode === 'amber'
              ? '#d96b34'
              : mode === 'aurora'
                ? '#2dd4bf'
                : mode === 'celadon'
                  ? '#158068'
                  : mode === 'lavender'
                    ? '#7c5ce0'
                    : '#8b5cf6';

  return (
    <View style={featured ? undefined : styles.regular}>
      <SpringPressable
        haptic
        scaleTo={0.97}
        accessibilityRole="radio"
        accessibilityLabel={label}
        aria-checked={selected}
        onPress={onPress}
        style={[styles.option, featured && styles.featured, selected && styles.selected]}
      >
        <View
          style={[
            styles.miniature,
            featured && styles.featuredPreview,
            atmospheric && styles.atmosphericPreview,
            { backgroundColor: preview.C.bg },
          ]}
          importantForAccessibility="no-hide-descendants"
          accessibilityElementsHidden
        >
          {atmospheric ? <ThemeBackdrop themeOverride={mode} intensity={1.15} /> : null}
          <View style={[styles.miniHeader, { borderBottomColor: preview.C.line }]}>
            <View style={[styles.miniAvatar, { backgroundColor: avatarTint }]} />
            <View style={[styles.miniLine, { backgroundColor: preview.C.text2 }]} />
          </View>
          <View
            style={[
              styles.miniBubble,
              {
                backgroundColor: preview.atmosphere ? preview.atmosphere.glassSurface : preview.C.bubble,
                borderWidth: preview.atmosphere ? StyleSheet.hairlineWidth : 0,
                borderColor: preview.atmosphere?.glassBorder,
              },
            ]}
          >
            <View style={[styles.bubbleLine, { backgroundColor: preview.C.text2 }]} />
          </View>
          <View style={[styles.miniReply, { backgroundColor: preview.C.paper }]}>
            <View style={[styles.bubbleLine, { backgroundColor: preview.INK.onPaper }]} />
          </View>
          <View
            style={[
              styles.miniInput,
              {
                backgroundColor: preview.atmosphere ? preview.atmosphere.glassSurface : preview.C.field,
                borderWidth: preview.atmosphere ? StyleSheet.hairlineWidth : 0,
                borderColor: preview.atmosphere?.glassBorder,
              },
            ]}
          >
            <View style={[styles.miniSend, { backgroundColor: preview.C.paper }]} />
          </View>
        </View>
        <View style={[styles.optionLabel, featured && styles.featuredCopy, atmospheric && styles.atmosphericLabel]}>
          <View style={styles.labelCopy}>
            <Text style={styles.name}>{label}</Text>
            {subtitle ? <Text style={styles.meta} numberOfLines={1}>{subtitle}</Text> : null}
          </View>
          <View style={[styles.radio, selected && styles.checked]}>
            {selected ? <CheckIcon size={10} color={C.bg} /> : null}
          </View>
        </View>
      </SpringPressable>
    </View>
  );
}

function VoiceStyleCard({
  styleId,
  selected,
  featured = false,
  onPress,
}: {
  styleId: VoiceCallVisualStyle;
  selected: boolean;
  featured?: boolean;
  onPress: () => void;
}) {
  const { styles, C } = useStyles();
  const rawId = useId();
  const prefix = `vstyle-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const isFireworks = styleId === 'fireworks';
  const isSkyWheel = styleId === 'skywheel';
  const label = isFireworks
    ? t('午夜星城烟花')
    : isSkyWheel
      ? t('午夜星轮')
      : t('星尘声环');
  const subtitle = isFireworks
    ? t('60fps 粒子盛典 · 摩天轮港湾')
    : isSkyWheel
      ? t('60fps 星轨环绕 · 立体星象仪')
      : t('60fps 粒子声环 · 随声聚散');

  return (
    <View style={featured ? undefined : styles.regular}>
      <SpringPressable
        haptic
        scaleTo={0.97}
        testID={`voice-style-card-${styleId}`}
        accessibilityRole="radio"
        accessibilityLabel={label}
        aria-checked={selected}
        onPress={onPress}
        style={[styles.option, featured && styles.featured, selected && styles.selected]}
      >
        <View
          style={[styles.voicePreview, featured && styles.featuredPreview]}
          importantForAccessibility="no-hide-descendants"
          accessibilityElementsHidden
        >
          {isFireworks ? (
            <Svg width="100%" height="100%" viewBox="0 0 160 112" preserveAspectRatio="xMidYMid slice">
              <Defs>
                <LinearGradient id={`${prefix}-sky`} x1="0" y1="0" x2="0" y2="1">
                  <Stop offset="0%" stopColor="#030514" />
                  <Stop offset="58%" stopColor="#1c1140" />
                  <Stop offset="82%" stopColor="#462b5a" />
                  <Stop offset="100%" stopColor="#08091b" />
                </LinearGradient>
                <RadialGradient id={`${prefix}-gold`} cx="50%" cy="50%" r="50%">
                  <Stop offset="0%" stopColor="#fff4d2" stopOpacity="0.95" />
                  <Stop offset="38%" stopColor="#ffcf78" stopOpacity="0.65" />
                  <Stop offset="100%" stopColor="#ff8946" stopOpacity="0" />
                </RadialGradient>
                <RadialGradient id={`${prefix}-cyan`} cx="50%" cy="50%" r="50%">
                  <Stop offset="0%" stopColor="#ffffff" stopOpacity="0.9" />
                  <Stop offset="42%" stopColor="#49e8ce" stopOpacity="0.58" />
                  <Stop offset="100%" stopColor="#69acff" stopOpacity="0" />
                </RadialGradient>
              </Defs>
              <Rect x="0" y="0" width="160" height="112" fill={`url(#${prefix}-sky)`} />
              {/* Starfield */}
              <Circle cx="20" cy="18" r="0.9" fill="#dde3ff" opacity="0.8" />
              <Circle cx="58" cy="12" r="0.8" fill="#dde3ff" opacity="0.7" />
              <Circle cx="128" cy="16" r="1.0" fill="#fff2d8" opacity="0.9" />
              <Circle cx="144" cy="36" r="0.8" fill="#dde3ff" opacity="0.7" />
              {/* Cyan firework burst (left) */}
              <Circle cx="44" cy="34" r="22" fill={`url(#${prefix}-cyan)`} />
              {[0, 36, 72, 108, 144, 180, 216, 252, 288, 324].map(deg => {
                const rad = (deg * Math.PI) / 180;
                return (
                  <Line
                    key={`c-${deg}`}
                    x1="44"
                    y1="34"
                    x2={String(44 + Math.cos(rad) * 16)}
                    y2={String(34 + Math.sin(rad) * 16)}
                    stroke="#67e8f9"
                    strokeWidth="1.1"
                    strokeLinecap="round"
                    opacity="0.82"
                  />
                );
              })}
              {/* Champagne gold crown burst (right-center) */}
              <Circle cx="98" cy="38" r="28" fill={`url(#${prefix}-gold)`} />
              {[0, 24, 48, 72, 96, 120, 144, 168, 192, 216, 240, 264, 288, 312, 336].map(deg => {
                const rad = (deg * Math.PI) / 180;
                return (
                  <Line
                    key={`g-${deg}`}
                    x1="98"
                    y1="38"
                    x2={String(98 + Math.cos(rad) * 21)}
                    y2={String(38 + Math.sin(rad) * 21)}
                    stroke={deg % 48 === 0 ? '#fff2d8' : '#ffcf78'}
                    strokeWidth="1.2"
                    strokeLinecap="round"
                    opacity="0.9"
                  />
                );
              })}
              {/* Harbor city skyline + Ferris wheel */}
              <Rect x="6" y="70" width="14" height="20" fill="#1d183b" />
              <Rect x="22" y="62" width="16" height="28" fill="#141333" />
              <Rect x="42" y="72" width="14" height="18" fill="#1a1738" />
              <Rect x="58" y="66" width="18" height="24" fill="#121330" />
              <Rect x="78" y="75" width="16" height="15" fill="#191636" />
              <Circle cx="114" cy="74" r="13" fill="none" stroke="#c4b5fd" strokeWidth="1.1" opacity="0.82" />
              <Circle cx="114" cy="74" r="2" fill="#ffd89b" />
              <Rect x="132" y="68" width="18" height="22" fill="#131433" />
              {/* Bay water + warm shimmer */}
              <Rect x="0" y="90" width="160" height="22" fill="#090b1d" />
              <Line x1="28" y1="95" x2="54" y2="95" stroke="#49e8ce" strokeWidth="1" opacity="0.45" />
              <Line x1="82" y1="96" x2="118" y2="96" stroke="#ffcf78" strokeWidth="1.2" opacity="0.58" />
              <Line x1="90" y1="101" x2="112" y2="101" stroke="#ff8946" strokeWidth="1" opacity="0.4" />
            </Svg>
          ) : isSkyWheel ? (
            <Svg width="100%" height="100%" viewBox="0 0 160 112" preserveAspectRatio="xMidYMid slice">
              <Defs>
                <RadialGradient id={`${prefix}-swbg`} cx="50%" cy="40%" r="68%">
                  <Stop offset="0%" stopColor="#102244" />
                  <Stop offset="52%" stopColor="#07142c" />
                  <Stop offset="100%" stopColor="#02050e" />
                </RadialGradient>
                <RadialGradient id={`${prefix}-halo`} cx="50%" cy="50%" r="50%">
                  <Stop offset="0%" stopColor="#2d5a9e" stopOpacity="0.34" />
                  <Stop offset="100%" stopColor="#2d5a9e" stopOpacity="0" />
                </RadialGradient>
              </Defs>
              <Rect x="0" y="0" width="160" height="112" fill={`url(#${prefix}-swbg)`} />
              {/* Star trails centered on the avatar pole */}
              <Circle cx="80" cy="45" r="18" fill="none" stroke="#fff4de" strokeWidth="0.6" strokeDasharray="5 9 3 11 7 12" opacity="0.42" />
              <Circle cx="80" cy="45" r="24" fill="none" stroke="#b8d4ff" strokeWidth="0.6" strokeDasharray="9 14 4 18 12 16" opacity="0.48" />
              <Circle cx="80" cy="45" r="30" fill="none" stroke="#fff4de" strokeWidth="0.7" strokeDasharray="14 22 6 19 11 26" opacity="0.52" />
              <Circle cx="80" cy="45" r="37" fill="none" stroke="#d8e8ff" strokeWidth="0.55" strokeDasharray="19 28 8 24 13 31" opacity="0.34" />
              <Circle cx="80" cy="45" r="47" fill="none" stroke="#fff4de" strokeWidth="0.5" strokeDasharray="22 38 12 34" opacity="0.24" />
              {/* Tilted 3D armillary ellipses */}
              <Ellipse cx={80} cy={45} rx={49} ry={19} transform="rotate(-20 80 45)" fill="none" stroke="#ffe9c2" strokeWidth="0.7" strokeDasharray="185 60" opacity={0.38} />
              <Ellipse cx={80} cy={45} rx={59} ry={33} transform="rotate(26 80 45)" fill="none" stroke="#9cc8ff" strokeWidth="0.6" strokeDasharray="260 80" opacity={0.28} />
              {/* Pearl companion star */}
              <Circle cx="124" cy="31" r="1.6" fill="#fff8eb" />
              <Circle cx="124" cy="31" r="4" fill="#ffe9c2" opacity="0.18" />
              {/* Precision ivory arc dial ticks on upper-left & upper-right */}
              <Circle cx="80" cy="45" r="41" fill="none" stroke="#fff4de" strokeWidth="0.35" strokeDasharray="55 85 55 63" transform="rotate(-170 80 45)" opacity="0.22" />
              {SKYWHEEL_PREVIEW_TICKS.map((tk, idx) => (
                <Line key={`tick-${idx}`} x1={tk.x1} y1={tk.y1} x2={tk.x2} y2={tk.y2} stroke="#fff4de" strokeWidth={tk.w} opacity={tk.opacity} />
              ))}
              {/* Clean avatar core */}
              <Circle cx="80" cy="45" r="14" fill="url(#${prefix}-halo)" />
              <Circle cx="80" cy="45" r="11.5" fill="#0d1f3d" stroke="rgba(255,244,222,0.35)" strokeWidth="0.8" />
              <Circle cx="80" cy="45" r="7.5" fill="#1c3d6e" />
              <Circle cx="77.5" cy="42.5" r="2.4" fill="#8ec5ff" opacity="0.65" />
            </Svg>
          ) : (
            <Svg width="100%" height="100%" viewBox="0 0 160 112" preserveAspectRatio="xMidYMid slice">
              <Defs>
                <RadialGradient id={`${prefix}-plum`} cx="50%" cy="45%" r="60%">
                  <Stop offset="0%" stopColor="#4a183f" stopOpacity="0.95" />
                  <Stop offset="45%" stopColor="#240d2e" stopOpacity="0.9" />
                  <Stop offset="100%" stopColor="#090512" stopOpacity="1" />
                </RadialGradient>
                <RadialGradient id={`${prefix}-coral`} cx="50%" cy="50%" r="50%">
                  <Stop offset="0%" stopColor="#ff8a5c" stopOpacity="0.46" />
                  <Stop offset="60%" stopColor="#e8467c" stopOpacity="0.16" />
                  <Stop offset="100%" stopColor="#e8467c" stopOpacity="0" />
                </RadialGradient>
              </Defs>
              <Rect x="0" y="0" width="160" height="112" fill={`url(#${prefix}-plum)`} />
              <Circle cx="80" cy="50" r="48" fill={`url(#${prefix}-coral)`} />
              {STARDUST_PREVIEW_GRAINS.map((g, idx) => (
                <Circle key={`sd-${idx}`} cx={g.cx} cy={g.cy} r={g.r} fill={g.color} opacity={g.opacity} />
              ))}
              <Circle cx="80" cy="50" r="14.5" fill="#1b0b22" stroke="rgba(255,196,160,0.38)" strokeWidth="0.8" />
              <Circle cx="80" cy="50" r="10" fill="#35143a" />
              <Circle cx="76.5" cy="46.5" r="3" fill="#ff9eb5" opacity="0.55" />
            </Svg>
          )}
        </View>
        <View style={[styles.optionLabel, featured ? styles.featuredCopy : styles.atmosphericLabel]}>
          <View style={styles.labelCopy}>
            <Text style={styles.name} numberOfLines={1}>{label}</Text>
            <Text style={styles.meta} numberOfLines={1}>{subtitle}</Text>
          </View>
          <View style={[styles.radio, selected && styles.checked]}>
            {selected ? <CheckIcon size={10} color={C.bg} /> : null}
          </View>
        </View>
      </SpringPressable>
    </View>
  );
}

const useStyles = themedStyles(({ C, atmosphere }) => ({
  body: { paddingHorizontal: 20, paddingTop: 22, paddingBottom: 38, gap: 12 },
  title: { color: C.text, fontSize: 23, fontWeight: '700', lineHeight: 31, letterSpacing: -0.3 },
  description: { color: C.text2, fontSize: 13.5, lineHeight: 20, marginBottom: 4 },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4, marginBottom: -2, paddingHorizontal: 2 },
  sectionSpacer: { marginTop: 10 },
  sectionTitle: { color: C.text2, fontSize: 12, fontWeight: '700', letterSpacing: 0.4 },
  previews: { flexDirection: 'row', gap: 12, marginBottom: 2 },
  option: {
    padding: 9,
    borderRadius: 20,
    borderWidth: 2,
    borderColor: atmosphere ? atmosphere.glassBorder : C.line,
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.cardRaised,
    shadowColor: '#0f172a',
    shadowOpacity: 0.06,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
  },
  regular: { flex: 1 },
  selected: { borderColor: C.green },
  featured: { minHeight: 114, flexDirection: 'row', alignItems: 'center', gap: 16 },
  featuredPreview: { width: '45%', height: 92 },
  atmosphericPreview: { height: 104 },
  featuredCopy: { flex: 1, flexDirection: 'column', alignItems: 'flex-start', justifyContent: 'center', gap: 8, paddingRight: 5 },
  atmosphericLabel: { minHeight: 50, alignItems: 'center', paddingTop: 4 },
  labelCopy: { flex: 1, minWidth: 0, paddingRight: 6 },
  miniature: { height: 92, borderRadius: 12, padding: 8, overflow: 'hidden', gap: 4 },
  voicePreview: { height: 104, borderRadius: 12, overflow: 'hidden', backgroundColor: '#050712' },
  miniHeader: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingBottom: 4, borderBottomWidth: 1 },
  miniAvatar: { width: 12, height: 12, borderRadius: 5 },
  miniLine: { width: '45%', height: 4, borderRadius: 2, opacity: 0.6 },
  miniBubble: { width: '83%', height: 15, borderRadius: 6, justifyContent: 'center', paddingHorizontal: 7 },
  miniReply: { width: '70%', height: 15, borderRadius: 6, alignSelf: 'flex-end', justifyContent: 'center', paddingHorizontal: 7 },
  bubbleLine: { width: '75%', height: 2, borderRadius: 2, opacity: 0.65 },
  miniInput: { height: 15, marginTop: 'auto', borderRadius: 8, alignItems: 'flex-end', padding: 3 },
  miniSend: { height: 9, width: 9, borderRadius: 5 },
  optionLabel: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 4, minHeight: 42, paddingHorizontal: 3 },
  name: { fontSize: 14.5, lineHeight: 20, fontWeight: '600', color: C.text },
  radio: { width: 21, height: 21, borderRadius: 11, borderWidth: 1.5, borderColor: C.text3, justifyContent: 'center', alignItems: 'center' },
  checked: { backgroundColor: C.green, borderColor: C.green },
  system: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 15,
    borderRadius: 18,
    borderWidth: 2,
    borderColor: atmosphere ? atmosphere.glassBorder : C.line,
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.cardRaised,
  },
  feedbackCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 15,
    marginTop: 4,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.line,
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.cardRaised,
  },
  flex: { flex: 1, minWidth: 0 },
  meta: { color: C.text2, fontSize: 11.5, lineHeight: 16, marginTop: 2 },
  systemSymbol: { width: 25, height: 25, borderRadius: 13, borderWidth: 1.5, borderColor: C.text2, overflow: 'hidden' },
  halfMoon: { width: '50%', height: '100%', backgroundColor: C.text2 },
  note: { color: C.text2, fontSize: 12, lineHeight: 19, textAlign: 'center' },
  error: { color: C.red, fontSize: 13, lineHeight: 20 },
}), false);
