import { useEffect, useId, useState } from 'react';
import { t, useTranslation } from '../i18n';
import { ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import Svg, { Circle, Defs, Line, LinearGradient, Path, RadialGradient, Rect, Stop } from 'react-native-svg';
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
    case 'ivory': return t('象牙金');
    case 'light': return t('白天');
    case 'dark': return t('夜间');
  }
}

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
        <View style={styles.previews}>
          <ThemePreview mode="sakura" selected={preference === 'sakura'} onPress={() => { void setAppearance('sakura'); }} />
          <ThemePreview mode="mist" selected={preference === 'mist'} onPress={() => { void setAppearance('mist'); }} />
        </View>
        <View style={styles.previews}>
          <ThemePreview mode="tide" selected={preference === 'tide'} onPress={() => { void setAppearance('tide'); }} />
          <ThemePreview mode="dusk" selected={preference === 'dusk'} onPress={() => { void setAppearance('dusk'); }} />
        </View>
        <View style={styles.previews}>
          <ThemePreview mode="amber" selected={preference === 'amber'} onPress={() => { void setAppearance('amber'); }} />
          <ThemePreview mode="aurora" selected={preference === 'aurora'} onPress={() => { void setAppearance('aurora'); }} />
        </View>

        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>{t('经典质感主题')}</Text>
        </View>
        <ThemePreview mode="ivory" selected={preference === 'ivory'} onPress={() => { void setAppearance('ivory'); }} />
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
    ? t('暖象牙白 · 香槟金')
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
                : null;
  const avatarTint = mode === 'ivory'
    ? '#b68d4c'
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
      : t('冰岛极光');
  const subtitle = isFireworks
    ? t('60fps 粒子盛典 · 摩天轮港湾')
    : isSkyWheel
      ? t('60fps 旋转星轨 · 3D 新月山峦')
      : t('60fps 极地极光 · 雪山倒影');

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
                <LinearGradient id={`${prefix}-swbg`} x1="0" y1="0" x2="0" y2="1">
                  <Stop offset="0%" stopColor="#03061a" />
                  <Stop offset="48%" stopColor="#0c2748" />
                  <Stop offset="76%" stopColor="#1a4257" />
                  <Stop offset="100%" stopColor="#040812" />
                </LinearGradient>
                <RadialGradient id={`${prefix}-dusk`} cx="75%" cy="74%" r="40%">
                  <Stop offset="0%" stopColor="#ff7a33" stopOpacity="0.46" />
                  <Stop offset="100%" stopColor="#1a4257" stopOpacity="0" />
                </RadialGradient>
              </Defs>
              <Rect x="0" y="0" width="160" height="112" fill={`url(#${prefix}-swbg)`} />
              <Rect x="0" y="0" width="160" height="112" fill={`url(#${prefix}-dusk)`} />
              {/* Concentric circular star trails */}
              <Circle cx="80" cy="44" r="24" fill="none" stroke="#fff4de" strokeWidth="0.8" strokeDasharray="16 20 8 18" opacity="0.72" />
              <Circle cx="80" cy="44" r="36" fill="none" stroke="#a8cbff" strokeWidth="0.85" strokeDasharray="24 22 14 26" opacity="0.64" />
              <Circle cx="80" cy="44" r="49" fill="none" stroke="#fff4de" strokeWidth="0.75" strokeDasharray="18 28 22 24" opacity="0.50" />
              <Circle cx="80" cy="44" r="62" fill="none" stroke="#b9d6ff" strokeWidth="0.65" strokeDasharray="28 32 12 28" opacity="0.36" />
              {/* Fine celestial dial ring */}
              <Circle cx="80" cy="44" r="19" fill="none" stroke="#fff4de" strokeWidth="0.6" strokeDasharray="2 3" opacity="0.45" />
              {/* Curved side rim ticks */}
              {[28, 36, 44, 52, 60].map((yy, idx) => (
                <Line
                  key={`swl-${yy}`}
                  x1="6"
                  y1={String(yy)}
                  x2={idx === 2 ? '15' : '11'}
                  y2={String(yy)}
                  stroke="#fff4de"
                  strokeWidth={idx === 2 ? '1.2' : '0.8'}
                  opacity={idx === 2 ? '0.75' : '0.42'}
                />
              ))}
              {[28, 36, 44, 52, 60].map((yy, idx) => (
                <Line
                  key={`swr-${yy}`}
                  x1={idx === 2 ? '145' : '149'}
                  y1={String(yy)}
                  x2="154"
                  y2={String(yy)}
                  stroke="#fff4de"
                  strokeWidth={idx === 2 ? '1.2' : '0.8'}
                  opacity={idx === 2 ? '0.75' : '0.42'}
                />
              ))}
              {/* 3D crescent moon in upper-right sky */}
              <Circle cx="126" cy="24" r="7.5" fill="#fff4de" opacity="0.92" />
              <Circle cx="129.5" cy="22.5" r="6.8" fill="#0b203d" />
              {/* Layered mountain silhouettes */}
              <Path d="M 0 82 Q 36 68, 76 77 T 160 72 L 160 112 L 0 112 Z" fill="#13334f" />
              <Path d="M 0 90 Q 48 76, 98 86 T 160 83 L 160 112 L 0 112 Z" fill="#0a2036" />
              <Path d="M 0 98 L 28 89 L 58 95 L 92 88 L 128 96 L 160 91 L 160 112 L 0 112 Z" fill="#051120" />
            </Svg>
          ) : (
            <Svg width="100%" height="100%" viewBox="0 0 160 112" preserveAspectRatio="xMidYMid slice">
              <Defs>
                <LinearGradient id={`${prefix}-nbg`} x1="0" y1="0" x2="0" y2="1">
                  <Stop offset="0%" stopColor="#040a18" />
                  <Stop offset="58%" stopColor="#081b2e" />
                  <Stop offset="100%" stopColor="#050d1a" />
                </LinearGradient>
                <LinearGradient id={`${prefix}-silk1`} x1="0" y1="1" x2="0" y2="0">
                  <Stop offset="0%" stopColor="#2dd4bf" stopOpacity="0.90" />
                  <Stop offset="48%" stopColor="#38bdf8" stopOpacity="0.65" />
                  <Stop offset="100%" stopColor="#a855f7" stopOpacity="0.0" />
                </LinearGradient>
                <LinearGradient id={`${prefix}-silk2`} x1="0" y1="1" x2="0" y2="0">
                  <Stop offset="0%" stopColor="#34d399" stopOpacity="0.72" />
                  <Stop offset="55%" stopColor="#6366f1" stopOpacity="0.44" />
                  <Stop offset="100%" stopColor="#ec4899" stopOpacity="0.0" />
                </LinearGradient>
                <RadialGradient id={`${prefix}-orb`} cx="50%" cy="44%" r="48%">
                  <Stop offset="0%" stopColor="#5eead4" stopOpacity="0.40" />
                  <Stop offset="52%" stopColor="#38bdf8" stopOpacity="0.16" />
                  <Stop offset="100%" stopColor="#040a18" stopOpacity="0" />
                </RadialGradient>
              </Defs>
              <Rect x="0" y="0" width="160" height="112" fill={`url(#${prefix}-nbg)`} />
              <Circle cx="80" cy="48" r="54" fill={`url(#${prefix}-orb)`} />
              {/* Polar Aurora Borealis vertical curtain bands */}
              <Path
                d="M -6 66 Q 38 44, 82 54 T 166 42 L 166 10 Q 112 24, 72 18 T -6 26 Z"
                fill={`url(#${prefix}-silk1)`}
                opacity="0.78"
              />
              <Path
                d="M -4 56 Q 48 64, 96 44 T 164 56 L 164 16 Q 116 14, 76 26 T -4 20 Z"
                fill={`url(#${prefix}-silk2)`}
                opacity="0.62"
              />
              {/* Crisp arctic stars */}
              <Circle cx="24" cy="18" r="1.1" fill="#e0f2fe" opacity="0.9" />
              <Circle cx="62" cy="12" r="0.9" fill="#fef3c7" opacity="0.8" />
              <Circle cx="132" cy="16" r="1.1" fill="#e0f2fe" opacity="0.88" />
              <Circle cx="110" cy="28" r="0.8" fill="#fde68a" opacity="0.75" />
              {/* Nordic mountain ridge silhouette */}
              <Path
                d="M 0 84 L 28 70 L 54 78 L 88 68 L 122 76 L 146 69 L 160 75 L 160 88 L 0 88 Z"
                fill="#071322"
              />
              {/* Glacial lake reflection with aurora shimmer */}
              <Rect x="0" y="88" width="160" height="24" fill="#061220" />
              <Line x1="18" y1="93" x2="64" y2="93" stroke="#2dd4bf" strokeWidth="1.4" opacity="0.55" />
              <Line x1="78" y1="96" x2="128" y2="96" stroke="#38bdf8" strokeWidth="1.3" opacity="0.48" />
              <Line x1="42" y1="101" x2="96" y2="101" stroke="#818cf8" strokeWidth="1.1" opacity="0.40" />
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
