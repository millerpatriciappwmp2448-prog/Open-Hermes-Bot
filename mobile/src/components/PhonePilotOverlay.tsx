import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import type { NavigationContainerRefWithCurrent } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { t, useTranslation } from '../i18n';
import type { RootStackParamList } from '../nav';
import { stopPhonePilotTask, usePhonePilot } from '../phonePilotStore';
import { themedStyles } from '../theme';
import { MonitorIcon, StopIcon } from './Icons';

export function PhonePilotOverlay({
  navigation,
  ready,
}: {
  navigation: NavigationContainerRefWithCurrent<RootStackParamList>;
  ready: boolean;
}) {
  useTranslation();
  const { styles } = useStyles();
  const insets = useSafeAreaInsets();
  const pilot = usePhonePilot();
  const [routeName, setRouteName] = useState<string>('');

  useEffect(() => {
    if (!ready || !navigation.isReady()) return;
    setRouteName(navigation.getCurrentRoute()?.name || '');
    const unsub = navigation.addListener('state', () => {
      setRouteName(navigation.getCurrentRoute()?.name || '');
    });
    return () => unsub();
  }, [navigation, ready]);

  const active = pilot.status === 'running' || pilot.status === 'waiting_user';
  if (!active || routeName === 'PhonePilot') return null;

  const isPaused = pilot.status === 'waiting_user';

  return (
    <View style={[styles.wrap, { top: Math.max(10, insets.top + 8) }]} pointerEvents="box-none">
      <View style={[styles.pill, isPaused && styles.pillPaused]}>
        <Pressable
          testID="phone-pilot-overlay-open"
          onPress={() => {
            if (ready && navigation.isReady()) {
              navigation.navigate('PhonePilot', {
                accountId: pilot.activeAccountId || undefined,
                botName: pilot.activeBotName || undefined,
              });
            }
          }}
          style={styles.body}
        >
          <View style={[styles.dot, isPaused ? styles.dotPaused : styles.dotRunning]} />
          <MonitorIcon size={14} color="#fff" />
          <Text style={styles.label} numberOfLines={1}>
            {isPaused
              ? t('手机操控暂停 · 点此确认')
              : t('Muse 操控中 · 第 {0}/{1} 步', {
                  '0': String(Math.max(1, pilot.steps.length + 1)),
                  '1': String(pilot.config.maxSteps),
                })}
          </Text>
        </Pressable>
        <Pressable
          testID="phone-pilot-overlay-stop"
          onPress={() => stopPhonePilotTask()}
          accessibilityLabel={t('停止手机操控')}
          style={({ pressed }) => [styles.stopBtn, pressed && styles.stopPressed]}
        >
          <StopIcon size={11} color="#fff" />
          <Text style={styles.stopText}>{t('停止')}</Text>
        </Pressable>
      </View>
    </View>
  );
}

const useStyles = themedStyles(() => ({
  wrap: {
    position: 'absolute',
    left: 14,
    right: 14,
    alignItems: 'center',
    zIndex: 45,
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingLeft: 12,
    paddingRight: 6,
    paddingVertical: 6,
    borderRadius: 99,
    backgroundColor: 'rgba(20, 24, 34, 0.94)',
    borderWidth: 1,
    borderColor: 'rgba(59, 130, 246, 0.55)',
    shadowColor: '#000',
    shadowOpacity: 0.28,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    elevation: 10,
  },
  pillPaused: {
    borderColor: 'rgba(245, 158, 11, 0.72)',
  },
  body: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    maxWidth: 230,
  },
  dot: { width: 7, height: 7, borderRadius: 4 },
  dotRunning: { backgroundColor: '#3b82f6' },
  dotPaused: { backgroundColor: '#f59e0b' },
  label: { color: '#fff', fontSize: 11.5, fontWeight: '600' },
  stopBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 99,
    backgroundColor: '#ef4444',
  },
  stopPressed: { opacity: 0.8 },
  stopText: { color: '#fff', fontSize: 11, fontWeight: '700' },
}));
