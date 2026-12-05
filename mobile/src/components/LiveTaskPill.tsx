import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { NavigationContainerRefWithCurrent } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import { t, useTranslation } from '../i18n';
import type { RootStackParamList } from '../nav';
import { useStore } from '../store';
import { BotAvatar } from './BotAvatar';
import { ChevronIcon } from './Icons';

/**
 * Dynamic Island–inspired floating live task pill:
 * Whenever a bot is running in the background while you view another screen,
 * floats a compact pill with animated avatar, live status, elapsed timer, and 1-tap jump.
 */
export function LiveTaskPill({
  navigation,
  ready,
  currentRouteName,
  currentThreadId,
}: {
  navigation: NavigationContainerRefWithCurrent<RootStackParamList>;
  ready: boolean;
  currentRouteName?: string;
  currentThreadId?: string;
}) {
  useTranslation();
  const insets = useSafeAreaInsets();
  const { threads, botById } = useStore();
  const [elapsed, setElapsed] = useState(0);

  const activeThread = threads.find(
    row => row.typing && !(currentRouteName === 'Chat' && currentThreadId === row.id),
  );
  const activeId = activeThread?.id || '';

  useEffect(() => {
    if (!activeId) {
      setElapsed(0);
      return;
    }
    setElapsed(1);
    const timer = setInterval(() => setElapsed(s => s + 1), 1000);
    return () => clearInterval(timer);
  }, [activeId]);

  if (!ready || !activeThread) return null;

  const bot = activeThread.kind === 'bot' ? botById(activeThread.botId) : undefined;
  const mins = Math.floor(elapsed / 60);
  const secs = elapsed % 60;
  const timeLabel = `${mins}:${String(secs).padStart(2, '0')}`;

  return (
    <View pointerEvents="box-none" style={[styles.anchor, { top: Math.max(8, insets.top + 4) }]}>
      <Pressable
        testID="live-task-pill"
        accessibilityRole="button"
        accessibilityLabel={t('返回正在生成的对话：{0}', { '0': activeThread.name })}
        onPress={() => {
          void Haptics.selectionAsync?.().catch(() => undefined);
          if (navigation.isReady()) {
            navigation.navigate('Chat', { threadId: activeThread.id });
          }
        }}
        style={({ pressed }) => [styles.pill, pressed && styles.pillPressed]}
      >
        <BotAvatar
          shape={bot?.shape ?? 'cercle'}
          color={bot?.color ?? '#4f9d8f'}
          provider={bot?.nativeBinding?.provider}
          avatarStyle={bot?.avatarStyle || bot?.nativeBinding?.avatarStyle}
          size={22}
          animated
          active
          ringColor="#111318"
        />
        <Text style={styles.name} numberOfLines={1}>{activeThread.name}</Text>
        <Text style={styles.status} numberOfLines={1}>
          {activeThread.tool ? t('执行中') : t('思考中')}
        </Text>
        <Text style={styles.timer}>{timeLabel}</Text>
        <ChevronIcon size={11} color="#9ca3af" />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  anchor: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 999,
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    maxWidth: '84%',
    paddingVertical: 6,
    paddingLeft: 8,
    paddingRight: 11,
    borderRadius: 999,
    backgroundColor: '#111318',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.16)',
    shadowColor: '#000000',
    shadowOpacity: 0.28,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
  },
  pillPressed: { opacity: 0.82, transform: [{ scale: 0.97 }] },
  name: { color: '#f9fafb', fontSize: 12.5, fontWeight: '700', maxWidth: 110 },
  status: { color: '#34d399', fontSize: 11.5, fontWeight: '600' },
  timer: {
    color: '#9ca3af',
    fontSize: 11,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
});
