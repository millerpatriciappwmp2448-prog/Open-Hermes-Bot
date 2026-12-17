import { useEffect, useState } from 'react';
import { Linking, Modal, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { requireNativeViewManager } from 'expo-modules-core';
import * as Haptics from 'expo-haptics';
import Svg, { Path } from 'react-native-svg';
import { t, useTranslation } from '../i18n';
import { themedStyles } from '../theme';
import { CloseIcon, ExportIcon, RefreshIcon } from './Icons';

export type MuseLiveMapTarget = {
  title: string;
  subtitle?: string;
  query?: string;
  latitude?: number;
  longitude?: number;
  mapUrl?: string;
};

type MuseNavStep = {
  instruction: string;
  distanceMeters?: number;
};

type MuseNavUpdateEvent = {
  nativeEvent?: {
    transportMode?: string;
    permissionDenied?: boolean;
    destLat?: number;
    destLng?: number;
    userLat?: number;
    userLng?: number;
    userAddress?: string;
    headingDeg?: number;
    cardinalDirection?: string;
    distanceMeters?: number;
    expectedTravelTimeSec?: number;
    bearingDeg?: number;
    targetCardinal?: string;
    relativeTurnDeg?: number;
    directionHint?: string;
    nextStepInstruction?: string;
    nextStepDistanceMeters?: number;
    steps?: MuseNavStep[];
  };
};

type NativeLiveMapProps = {
  style?: object;
  latitude: number;
  longitude: number;
  destinationName: string;
  destinationQuery: string;
  transportMode: 'walking' | 'driving';
  recenterSignal: number;
  onNavigationUpdate?: (event: MuseNavUpdateEvent) => void;
};

let NativeLiveMapView: React.ComponentType<NativeLiveMapProps> | null = null;
if (Platform.OS === 'ios') {
  try {
    NativeLiveMapView = requireNativeViewManager<NativeLiveMapProps>('HermesMuse', 'MuseLiveMapView');
  } catch {
    NativeLiveMapView = null;
  }
}

export function formatDistanceLabel(meters?: number): string {
  if (typeof meters !== 'number' || !Number.isFinite(meters) || meters < 0) return '';
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(meters >= 10000 ? 0 : 1)} km`;
}

function formatDurationLabel(seconds?: number): string {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) return '';
  const mins = Math.max(1, Math.round(seconds / 60));
  if (mins < 60) return t('约 {0} 分钟', { '0': String(mins) });
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem > 0 ? t('约 {0} 小时 {1} 分钟', { '0': String(hrs), '1': String(rem) }) : t('约 {0} 小时', { '0': String(hrs) });
}

export function MuseLiveMapModal({
  visible,
  target,
  onAskMuseRoute,
  onClose,
}: {
  visible: boolean;
  target: MuseLiveMapTarget | null;
  onAskMuseRoute: (prompt: string) => void;
  onClose: () => void;
}) {
  useTranslation();
  const { styles, C } = useStyles();
  const insets = useSafeAreaInsets();
  const [mode, setMode] = useState<'walking' | 'driving'>('walking');
  const [recenterSignal, setRecenterSignal] = useState(0);
  const [nav, setNav] = useState<NonNullable<MuseNavUpdateEvent['nativeEvent']> | null>(null);

  useEffect(() => {
    setNav(null);
    setMode('walking');
    setRecenterSignal(0);
  }, [target?.title, target?.latitude, target?.longitude, target?.query, visible]);

  if (!visible || !target) return null;

  const distText = formatDistanceLabel(nav?.distanceMeters);
  const etaText = formatDurationLabel(nav?.expectedTravelTimeSec);
  const arrowAngle = typeof nav?.relativeTurnDeg === 'number' && Number.isFinite(nav.relativeTurnDeg)
    ? nav.relativeTurnDeg
    : 0;
  const fallbackAppleUrl = target.mapUrl
    || (typeof target.latitude === 'number' && typeof target.longitude === 'number'
      ? `https://maps.apple.com/?daddr=${target.latitude},${target.longitude}`
      : `https://maps.apple.com/?q=${encodeURIComponent(target.query || target.title)}`);

  const handleAskMuse = () => {
    void Haptics.selectionAsync?.().catch(() => undefined);
    const locParts: string[] = [];
    if (nav?.userAddress) locParts.push(nav.userAddress);
    if (typeof nav?.userLat === 'number' && typeof nav?.userLng === 'number') {
      locParts.push(`(${nav.userLat.toFixed(5)}, ${nav.userLng.toFixed(5)})`);
    }
    const facingText = nav?.cardinalDirection
      ? t('，手机当前朝向「{0}」（{1}°）', {
          '0': nav.cardinalDirection,
          '1': String(Math.round(nav.headingDeg || 0)),
        })
      : '';
    const originDesc = locParts.length
      ? t('我现在位于 {0}{1}。', { '0': locParts.join(' '), '1': facingText })
      : '';
    const distDesc = distText ? t('（当前距离约 {0}）', { '0': distText }) : '';
    const prompt = `${originDesc}${t('我想前往「{0}」{1}，请直接告诉我现在第一步应该往哪边走、后续路线怎么规划，以及需要注意的出入口或公交/步行建议。', {
      '0': target.title,
      '1': distDesc,
    })}`;
    onClose();
    onAskMuseRoute(prompt);
  };

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="fullScreen" onRequestClose={onClose}>
      <View style={[styles.root, { paddingTop: Math.max(8, insets.top), paddingBottom: Math.max(10, insets.bottom) }]}>
        <View style={styles.header}>
          <View style={styles.headerMeta}>
            <Text numberOfLines={1} style={styles.title}>{target.title}</Text>
            {target.subtitle ? <Text numberOfLines={1} style={styles.subtitle}>{target.subtitle}</Text> : null}
          </View>
          <Pressable
            testID="muse-live-map-close"
            accessibilityRole="button"
            accessibilityLabel={t('关闭')}
            onPress={onClose}
            style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}
          >
            <CloseIcon size={16} color={C.text} />
          </Pressable>
        </View>

        <View style={styles.compassCard} testID="muse-live-compass-card">
          <View style={styles.compassArrowBadge}>
            <View style={{ transform: [{ rotate: `${arrowAngle}deg` }] }}>
              <Svg width={22} height={22} viewBox="0 0 24 24" fill="none">
                <Path d="M12 2L19 20L12 16L5 20L12 2Z" fill="#ffffff" />
              </Svg>
            </View>
          </View>
          <View style={styles.compassCopy}>
            <Text style={styles.compassTitle} numberOfLines={2}>
              {nav?.permissionDenied
                ? t('需要定位权限才能显示“现在往哪边走”实时指引')
                : (nav?.directionHint || t('正在获取定位与手机罗盘方向…'))}
            </Text>
            <Text style={styles.compassSub} numberOfLines={2}>
              {[
                distText ? t('距离 {0}', { '0': distText }) : '',
                etaText ? `${mode === 'walking' ? t('步行') : t('驾车')} ${etaText}` : '',
                nav?.cardinalDirection ? t('当前面向{0}', { '0': nav.cardinalDirection }) : '',
              ].filter(Boolean).join(' · ') || t('转动手机可实时校准前方指示箭头')}
            </Text>
          </View>
        </View>

        <View style={styles.mapContainer}>
          {NativeLiveMapView ? (
            <NativeLiveMapView
              style={styles.nativeMap}
              latitude={typeof target.latitude === 'number' ? target.latitude : 0}
              longitude={typeof target.longitude === 'number' ? target.longitude : 0}
              destinationName={target.title}
              destinationQuery={target.query || target.subtitle || target.title}
              transportMode={mode}
              recenterSignal={recenterSignal}
              onNavigationUpdate={ev => {
                if (ev?.nativeEvent) setNav(ev.nativeEvent);
              }}
            />
          ) : (
            <View style={styles.fallbackBox}>
              <Text style={styles.fallbackText}>{t('原生实时地图与罗盘指引仅在 iPhone 应用内可用。')}</Text>
            </View>
          )}

          <View style={styles.floatingControls}>
            <Pressable
              onPress={() => setMode('walking')}
              style={({ pressed }) => [styles.modePill, mode === 'walking' && styles.modePillOn, pressed && styles.pressed]}
            >
              <Text style={[styles.modePillText, mode === 'walking' && styles.modePillTextOn]}>{t('步行')}</Text>
            </Pressable>
            <Pressable
              onPress={() => setMode('driving')}
              style={({ pressed }) => [styles.modePill, mode === 'driving' && styles.modePillOn, pressed && styles.pressed]}
            >
              <Text style={[styles.modePillText, mode === 'driving' && styles.modePillTextOn]}>{t('驾车')}</Text>
            </Pressable>
            <Pressable
              onPress={() => setRecenterSignal(n => n + 1)}
              style={({ pressed }) => [styles.recenterBtn, pressed && styles.pressed]}
            >
              <RefreshIcon size={14} color={C.text} />
              <Text style={styles.modePillText}>{t('总览')}</Text>
            </Pressable>
          </View>
        </View>

        {nav?.steps?.length ? (
          <ScrollView style={styles.stepsScroll} contentContainerStyle={styles.stepsList}>
            {nav.steps.slice(0, 4).map((st, idx) => (
              <View key={`${idx}:${st.instruction}`} style={styles.stepRow}>
                <View style={styles.stepNum}><Text style={styles.stepNumText}>{idx + 1}</Text></View>
                <Text numberOfLines={2} style={styles.stepText}>
                  {st.instruction}
                  {st.distanceMeters && st.distanceMeters >= 5 ? `（${formatDistanceLabel(st.distanceMeters)}）` : ''}
                </Text>
              </View>
            ))}
          </ScrollView>
        ) : null}

        <View style={styles.footer}>
          <Pressable
            testID="muse-live-map-ask-route"
            onPress={handleAskMuse}
            style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}
          >
            <Text style={styles.primaryBtnText}>{t('让 Muse 结合当前朝向规划路线')}</Text>
          </Pressable>
          <Pressable
            testID="muse-live-map-apple-maps"
            onPress={() => void Linking.openURL(fallbackAppleUrl).catch(() => undefined)}
            style={({ pressed }) => [styles.secondaryBtn, pressed && styles.pressed]}
          >
            <ExportIcon size={14} color={C.text} />
            <Text style={styles.secondaryBtnText}>{t('苹果地图')}</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const useStyles = themedStyles(({ C, INK }) => ({
  root: { flex: 1, backgroundColor: C.bg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: C.line,
    gap: 10,
  },
  headerMeta: { flex: 1, minWidth: 0, gap: 2 },
  title: { color: C.text, fontSize: 16, fontWeight: '700' },
  subtitle: { color: INK.quiet, fontSize: 12 },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: C.field,
    alignItems: 'center',
    justifyContent: 'center',
  },
  compassCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginHorizontal: 12,
    marginTop: 10,
    marginBottom: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 14,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.line,
  },
  compassArrowBadge: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: C.blue,
    alignItems: 'center',
    justifyContent: 'center',
  },
  compassCopy: { flex: 1, minWidth: 0, gap: 2 },
  compassTitle: { color: C.text, fontSize: 14.5, fontWeight: '700', lineHeight: 19 },
  compassSub: { color: INK.quiet, fontSize: 12, lineHeight: 16 },
  mapContainer: {
    flex: 1,
    marginHorizontal: 12,
    borderRadius: 16,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: C.line,
    backgroundColor: C.field,
  },
  nativeMap: { flex: 1 },
  fallbackBox: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  fallbackText: { color: INK.quiet, fontSize: 13, textAlign: 'center' },
  floatingControls: {
    position: 'absolute',
    top: 10,
    left: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  modePill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.line,
  },
  modePillOn: { backgroundColor: C.blue, borderColor: C.blue },
  modePillText: { color: C.text, fontSize: 12, fontWeight: '700' },
  modePillTextOn: { color: '#ffffff' },
  recenterBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.line,
  },
  stepsScroll: { maxHeight: 112, marginTop: 8, marginHorizontal: 12 },
  stepsList: { gap: 6, paddingBottom: 4 },
  stepRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.line,
  },
  stepNum: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: `${C.blue}18`,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepNumText: { color: C.blue, fontSize: 11, fontWeight: '700' },
  stepText: { flex: 1, color: C.text, fontSize: 12.5, lineHeight: 17 },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingTop: 10,
  },
  primaryBtn: {
    flex: 1,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: 12,
    backgroundColor: C.blue,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: { color: '#ffffff', fontSize: 13, fontWeight: '700' },
  secondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 11,
    borderRadius: 12,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.line,
  },
  secondaryBtnText: { color: C.text, fontSize: 12.5, fontWeight: '600' },
  pressed: { opacity: 0.72 },
}));
