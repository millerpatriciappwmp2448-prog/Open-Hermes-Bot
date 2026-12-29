import { useEffect, useRef } from 'react';
import {
  Animated,
  Easing,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  Vibration,
  View,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { NavigationContainerRefWithCurrent } from '@react-navigation/native';
import {
  answerInAppCallReminder,
  dismissInAppCallReminder,
  openCallReminderFromNotification,
  useCallReminders,
} from '../callReminder';
import { listenForCallReminderNotification } from '../notificationDevice';
import { museNative } from '../museNative';
import { t, useTranslation } from '../i18n';
import type { RootStackParamList } from '../nav';
import { useStore } from '../store';
import { BotAvatar } from './BotAvatar';
import { ChatBubbleIcon, HangUpIcon, PhoneIcon, VolumeIcon } from './Icons';

export function IncomingCallOverlay({
  navigation,
  ready,
}: {
  navigation: NavigationContainerRefWithCurrent<RootStackParamList>;
  ready: boolean;
}) {
  useTranslation();
  const insets = useSafeAreaInsets();
  const { inAppCall } = useCallReminders();
  const { threadById, botById, startVoiceCall } = useStore();
  const pulseAnim = useRef(new Animated.Value(0)).current;

  const isRinging = inAppCall?.phase === 'ringing';
  const callId = inAppCall?.item.id ?? '';

  useEffect(() => listenForCallReminderNotification(openCallReminderFromNotification), []);

  useEffect(() => {
    if (!inAppCall || !isRinging) {
      pulseAnim.setValue(0);
      return;
    }

    const pulseLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, {
          toValue: 1,
          duration: 950,
          easing: Easing.out(Easing.quad),
          useNativeDriver: Platform.OS !== 'web',
          isInteraction: false,
        }),
        Animated.timing(pulseAnim, {
          toValue: 0,
          duration: 50,
          useNativeDriver: Platform.OS !== 'web',
          isInteraction: false,
        }),
      ]),
    );
    pulseLoop.start();

    const triggerPulseFeedback = () => {
      if (Platform.OS !== 'web') {
        try {
          Vibration.vibrate(400);
        } catch {
          // Ignore vibration restriction errors.
        }
      }
      void Haptics.notificationAsync?.(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    };
    triggerPulseFeedback();
    const buzzTimer = setInterval(triggerPulseFeedback, 1600);
    const timeoutTimer = setTimeout(() => {
      dismissInAppCallReminder('timeout');
    }, 28_000);
    (buzzTimer as { unref?: () => void })?.unref?.();
    (timeoutTimer as { unref?: () => void })?.unref?.();

    return () => {
      pulseLoop.stop();
      clearInterval(buzzTimer);
      clearTimeout(timeoutTimer);
      pulseAnim.setValue(0);
      if (Platform.OS !== 'web') {
        try {
          Vibration.cancel();
        } catch {
          // Ignore vibration cleanup errors.
        }
      }
    };
  }, [callId, inAppCall, isRinging, pulseAnim]);

  const thread = inAppCall?.item.threadId ? threadById(inAppCall.item.threadId) : undefined;
  const bot = (thread?.kind === 'bot' ? botById(thread.botId) : undefined)
    || (inAppCall?.item.botId ? botById(inAppCall.item.botId) : undefined);
  const museAccountId = bot?.nativeBinding?.provider === 'muse'
    ? bot.nativeBinding.accountId
    : (inAppCall?.item.accountId || '');

  useEffect(() => {
    if (!inAppCall || !isRinging || !museAccountId) return;
    if (typeof museNative.prewarmOfficialVoiceCall === 'function') {
      void museNative.prewarmOfficialVoiceCall(museAccountId, thread?.sessionId ?? null).catch(() => undefined);
    }
  }, [callId, inAppCall, isRinging, museAccountId, thread?.sessionId]);

  if (!inAppCall) return null;

  const canStartLiveVoice = Boolean(thread && typeof startVoiceCall === 'function');
  const effectiveAvatarStyle = bot?.avatarStyle
    || bot?.nativeBinding?.avatarStyle
    || (bot?.nativeBinding?.provider === 'muse' ? 'muse-live' : undefined);
  const isCallKitFallback = inAppCall.reason.startsWith('failed:') || inAppCall.reason === 'callkit_failed';

  const statusText = isRinging
    ? (isCallKitFallback ? t('应用内来电提醒 · 系统 CallKit 不可用') : t('AI 语音来电提醒…'))
    : t('已接听 · 正在播报提醒');

  const handleLiveVoice = () => {
    if (!thread) return;
    const reminderMsg = inAppCall.item.message?.trim() || undefined;
    dismissInAppCallReminder('voice_handoff');
    startVoiceCall?.(thread.id, reminderMsg ? { incomingReminder: reminderMsg } : undefined);
  };

  const handleOpenChat = () => {
    dismissInAppCallReminder('ended');
    if (thread && ready && navigation.isReady()) {
      navigation.navigate('Chat', { threadId: thread.id });
    }
  };

  const ringScale = pulseAnim.interpolate({ inputRange: [0, 1], outputRange: [1, 1.55] });
  const ringOpacity = pulseAnim.interpolate({ inputRange: [0, 1], outputRange: [0.55, 0] });

  return (
    <Modal
      visible
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={() => dismissInAppCallReminder('declined')}
    >
      <View
        testID="incoming-call-overlay"
        style={[
          styles.root,
          {
            paddingTop: Math.max(insets.top + 36, 56),
            paddingBottom: Math.max(insets.bottom + 28, 42),
          },
        ]}
      >
        <View style={styles.topSection}>
          <Text style={styles.badgeText}>{statusText}</Text>

          <View style={styles.avatarStage}>
            {isRinging ? (
              <Animated.View
                pointerEvents="none"
                style={[
                  styles.pulseRing,
                  {
                    opacity: ringOpacity,
                    transform: [{ scale: ringScale }],
                  },
                ]}
              />
            ) : null}
            <View style={styles.avatarCircle}>
              {bot ? (
                <BotAvatar
                  shape={bot.shape}
                  color={bot.color ?? '#3b82f6'}
                  provider={bot.nativeBinding?.provider}
                  accountId={bot.nativeBinding?.accountId}
                  avatarStyle={effectiveAvatarStyle}
                  size={92}
                  animated={false}
                  ringColor="#0f172a"
                />
              ) : (
                <PhoneIcon size={38} color="#ffffff" />
              )}
            </View>
          </View>

          <Text style={styles.callerName} numberOfLines={2}>
            {inAppCall.item.callerName || t('Muse')}
          </Text>

          <View style={styles.messageCard}>
            <Text style={styles.messageText} numberOfLines={5}>
              {inAppCall.item.message}
            </Text>
          </View>
        </View>

        <View style={styles.bottomSection}>
          {isRinging ? (
            <>
              {canStartLiveVoice && inAppCall.item.message ? (
                <Pressable
                  testID="incoming-call-speak-only-btn"
                  accessibilityRole="button"
                  onPress={answerInAppCallReminder}
                  style={({ pressed }) => [styles.liveVoicePill, pressed && styles.pressed]}
                >
                  <VolumeIcon size={18} color="#ffffff" />
                  <Text style={styles.liveVoicePillText}>{t('仅语音播报提醒')}</Text>
                </Pressable>
              ) : null}

              <View style={styles.roundActionsRow}>
                <View style={styles.roundActionCol}>
                  <Pressable
                    testID="incoming-call-decline-btn"
                    accessibilityRole="button"
                    accessibilityLabel={t('挂断')}
                    onPress={() => dismissInAppCallReminder('declined')}
                    style={({ pressed }) => [styles.roundBtn, styles.declineBtn, pressed && styles.pressed]}
                  >
                    <HangUpIcon size={28} color="#ffffff" />
                  </Pressable>
                  <Text style={styles.actionLabel}>{t('挂断')}</Text>
                </View>

                <View style={styles.roundActionCol}>
                  <Pressable
                    testID={canStartLiveVoice ? 'incoming-call-live-voice-btn' : 'incoming-call-answer-btn'}
                    accessibilityRole="button"
                    accessibilityLabel={canStartLiveVoice ? t('接听') : t('接听播报')}
                    onPress={canStartLiveVoice ? handleLiveVoice : answerInAppCallReminder}
                    style={({ pressed }) => [styles.roundBtn, styles.answerBtn, pressed && styles.pressed]}
                  >
                    {canStartLiveVoice ? (
                      <PhoneIcon size={28} color="#ffffff" />
                    ) : (
                      <VolumeIcon size={26} color="#ffffff" />
                    )}
                  </Pressable>
                  <Text style={styles.actionLabel}>{canStartLiveVoice ? t('接听') : t('接听播报')}</Text>
                </View>
              </View>
            </>
          ) : (
            <>
              <View style={styles.answeredRow}>
                {canStartLiveVoice ? (
                  <Pressable
                    testID="incoming-call-live-voice-btn"
                    accessibilityRole="button"
                    onPress={handleLiveVoice}
                    style={({ pressed }) => [styles.secondaryPill, styles.secondaryPillBlue, pressed && styles.pressed]}
                  >
                    <PhoneIcon size={16} color="#ffffff" />
                    <Text style={styles.secondaryPillText}>{t('转入实时语音')}</Text>
                  </Pressable>
                ) : null}
                {thread ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={handleOpenChat}
                    style={({ pressed }) => [styles.secondaryPill, pressed && styles.pressed]}
                  >
                    <ChatBubbleIcon size={16} color="#e2e8f0" />
                    <Text style={styles.secondaryPillText}>{t('打开对话')}</Text>
                  </Pressable>
                ) : null}
              </View>

              <View style={styles.roundActionCol}>
                <Pressable
                  testID="incoming-call-decline-btn"
                  accessibilityRole="button"
                  accessibilityLabel={t('挂断')}
                  onPress={() => dismissInAppCallReminder('ended')}
                  style={({ pressed }) => [styles.roundBtn, styles.declineBtn, pressed && styles.pressed]}
                >
                  <HangUpIcon size={28} color="#ffffff" />
                </Pressable>
                <Text style={styles.actionLabel}>{t('挂断')}</Text>
              </View>
            </>
          )}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: 'rgba(10, 14, 24, 0.96)',
    paddingHorizontal: 24,
    justifyContent: 'space-between',
  },
  topSection: {
    alignItems: 'center',
    gap: 18,
  },
  badgeText: {
    color: 'rgba(148, 163, 184, 0.95)',
    fontSize: 13,
    fontWeight: '600',
    letterSpacing: 0.2,
  },
  avatarStage: {
    width: 136,
    height: 136,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 12,
  },
  pulseRing: {
    position: 'absolute',
    width: 108,
    height: 108,
    borderRadius: 54,
    borderWidth: 2,
    borderColor: '#38bdf8',
    backgroundColor: 'rgba(56, 189, 248, 0.16)',
  },
  avatarCircle: {
    width: 104,
    height: 104,
    borderRadius: 52,
    backgroundColor: '#1e293b',
    borderWidth: 2,
    borderColor: 'rgba(255, 255, 255, 0.14)',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  callerName: {
    color: '#ffffff',
    fontSize: 28,
    fontWeight: '700',
    textAlign: 'center',
    letterSpacing: -0.3,
  },
  messageCard: {
    width: '100%',
    borderRadius: 18,
    paddingHorizontal: 18,
    paddingVertical: 14,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.12)',
    marginTop: 4,
  },
  messageText: {
    color: '#f1f5f9',
    fontSize: 15,
    lineHeight: 22,
    textAlign: 'center',
  },
  bottomSection: {
    alignItems: 'center',
    gap: 22,
  },
  liveVoicePill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 9,
    width: '100%',
    paddingVertical: 14,
    borderRadius: 999,
    backgroundColor: '#2563eb',
  },
  liveVoicePillText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '700',
  },
  roundActionsRow: {
    width: '100%',
    flexDirection: 'row',
    justifyContent: 'space-around',
    alignItems: 'center',
    paddingHorizontal: 12,
  },
  roundActionCol: {
    alignItems: 'center',
    gap: 10,
  },
  roundBtn: {
    width: 72,
    height: 72,
    borderRadius: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  declineBtn: {
    backgroundColor: '#ef4444',
  },
  answerBtn: {
    backgroundColor: '#22c55e',
  },
  actionLabel: {
    color: 'rgba(241, 245, 249, 0.9)',
    fontSize: 13,
    fontWeight: '600',
  },
  answeredRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    width: '100%',
  },
  secondaryPill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingVertical: 12,
    borderRadius: 999,
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.16)',
  },
  secondaryPillBlue: {
    backgroundColor: '#2563eb',
    borderColor: '#3b82f6',
  },
  secondaryPillText: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '600',
  },
  pressed: {
    opacity: 0.78,
  },
});
