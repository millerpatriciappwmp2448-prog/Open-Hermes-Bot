import { useEffect, useRef, useState } from 'react';
import { Animated, Pressable, Text, View } from 'react-native';
import type { NavigationContainerRefWithCurrent } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import type { RootStackParamList } from '../nav';
import {
  formatReplyNotificationPreview,
  subscribeForegroundReplyBanner,
  type ReplyNotice,
} from '../replyNotifications';
import { t } from '../i18n';
import { themedStyles } from '../theme';
import { BotAvatar } from './BotAvatar';
import { CloseIcon } from './Icons';

const DISPLAY_MS = 4800;

const SUPPRESSED_ROUTES = new Set<string>([
  'Settings',
  'Appearance',
  'Connection',
  'NativeAccounts',
  'Models',
  'Voice',
  'Updates',
  'Tools',
  'Automations',
  'Departments',
  'ServerStatus',
  'SessionHistory',
  'PhonePilot',
  'Setup',
  'LinkedAccounts',
]);

export function ForegroundReplyBanner({
  navigation,
  ready,
}: {
  navigation: NavigationContainerRefWithCurrent<RootStackParamList>;
  ready: boolean;
}) {
  const { styles, C } = useStyles();
  const insets = useSafeAreaInsets();
  const [notice, setNotice] = useState<ReplyNotice | null>(null);
  const translateY = useRef(new Animated.Value(-110)).current;
  const opacity = useRef(new Animated.Value(0)).current;
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const dismiss = () => {
    if (hideTimer.current) {
      clearTimeout(hideTimer.current);
      hideTimer.current = null;
    }
    Animated.parallel([
      Animated.timing(translateY, { toValue: -110, duration: 180, useNativeDriver: true }),
      Animated.timing(opacity, { toValue: 0, duration: 180, useNativeDriver: true }),
    ]).start(() => setNotice(null));
  };

  useEffect(() => {
    return subscribeForegroundReplyBanner(next => {
      const currentRoute = ready && navigation.isReady() ? navigation.getCurrentRoute()?.name : undefined;
      if (currentRoute && SUPPRESSED_ROUTES.has(currentRoute)) return;
      if (hideTimer.current) clearTimeout(hideTimer.current);
      setNotice(next);
      void Haptics.notificationAsync?.(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      translateY.setValue(-90);
      opacity.setValue(0);
      Animated.parallel([
        Animated.spring(translateY, { toValue: 0, useNativeDriver: true, speed: 22, bounciness: 5 }),
        Animated.timing(opacity, { toValue: 1, duration: 180, useNativeDriver: true }),
      ]).start();
      hideTimer.current = setTimeout(() => {
        dismiss();
      }, DISPLAY_MS);
    });
  }, [opacity, translateY]);

  useEffect(() => () => {
    if (hideTimer.current) clearTimeout(hideTimer.current);
  }, []);

  if (!notice) return null;

  const isGroup = Boolean(notice.groupId && notice.groupName && notice.groupName.trim());
  const title = isGroup ? notice.groupName!.trim() : notice.name;
  const preview = formatReplyNotificationPreview(notice.preview, t('[代码]'), t('[图片]')) || t('发来一条新消息');
  const body = isGroup ? `${notice.name}: ${preview}` : preview;

  return (
    <Animated.View
      pointerEvents="box-none"
      style={[
        styles.wrap,
        { top: Math.max(insets.top + 8, 14), opacity, transform: [{ translateY }] },
      ]}
    >
      <Pressable
        testID="foreground-reply-banner"
        accessibilityRole="button"
        onPress={() => {
          const targetThreadId = notice.threadId;
          dismiss();
          if (ready && navigation.isReady() && targetThreadId) {
            navigation.navigate('Chat', { threadId: targetThreadId });
          }
        }}
        style={({ pressed }) => [styles.card, pressed && styles.pressed]}
      >
        <BotAvatar
          shape={(notice.avatar?.shape as 'cercle' | 'galet' | 'squircle' | undefined) || 'cercle'}
          color={notice.avatar?.color || '#3b82f6'}
          provider={notice.avatar?.provider}
          accountId={notice.avatar?.accountId}
          avatarStyle={notice.avatar?.style}
          size={36}
          animated={notice.avatar?.style === 'muse-live' ? true : undefined}
          ringColor={C.cardRaised}
        />
        <View style={styles.copy}>
          <View style={styles.titleRow}>
            <Text style={styles.title} numberOfLines={1}>{title}</Text>
            <Text style={styles.now}>{t('刚刚')}</Text>
          </View>
          <Text style={styles.body} numberOfLines={2}>{body}</Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('关闭')}
          hitSlop={10}
          onPress={e => {
            e.stopPropagation();
            dismiss();
          }}
          style={styles.closeBtn}
        >
          <CloseIcon size={12} color={C.text2} />
        </Pressable>
      </Pressable>
    </Animated.View>
  );
}

const useStyles = themedStyles(({ C, T }) => ({
  wrap: {
    position: 'absolute',
    left: 12,
    right: 12,
    zIndex: 999,
  },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    paddingHorizontal: 13,
    paddingVertical: 11,
    borderRadius: 18,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.hairline,
    ...T.shadow.sheet,
  },
  copy: {
    flex: 1,
    gap: 2,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  title: {
    flex: 1,
    color: C.text,
    fontSize: 13.5,
    fontWeight: '700',
  },
  now: {
    color: C.text2,
    fontSize: 11,
  },
  body: {
    color: C.text2,
    fontSize: 12.5,
    lineHeight: 17,
  },
  closeBtn: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: C.field,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: {
    opacity: 0.85,
  },
}));
