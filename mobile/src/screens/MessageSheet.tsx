import { t, useTranslation } from '../i18n';
import { useEffect, useState } from 'react';
import { Pressable, Share, Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { Sheet } from '../components/Sheet';
import {
  CheckIcon,
  CloseIcon,
  CopyIcon,
  ExportIcon,
  RefreshIcon,
  ReplyIcon,
  TrashIcon,
} from '../components/Icons';
import type { Message } from '../data';
import { useStore } from '../store';
import { themedStyles } from '../theme';

const EMOJI = ['👍', '❤️', '😂', '😮', '🎯', '👀'];

function formatShortTime(timestamp?: number): string {
  if (!timestamp) return '';
  try {
    const date = new Date(timestamp);
    return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  } catch {
    return '';
  }
}

/**
 * Grok Bot / iOS context menu for a chat bubble: floating emoji reaction pill,
 * quoted message preview, icon-left action card, and an isolated red danger card.
 */
export function MessageSheet({
  visible,
  onClose,
  threadId,
  message,
  authorName,
  accentColor,
  canResend,
  onReply,
  onResend,
}: {
  visible: boolean;
  onClose: () => void;
  threadId: string;
  message: Message | null;
  authorName?: string;
  accentColor?: string;
  canResend?: boolean;
  onReply?: (message: Message) => void;
  onResend?: (message: Message) => void;
}) {
  const { styles, C, INK } = useStyles();
  useTranslation();
  const { react, removeMessage, chatPreferences, threadById, botById } = useStore();
  const thread = threadById(threadId);
  const botId = thread?.botId ?? '';
  const tapbacks = chatPreferences[botId]?.tapbacks !== false;
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setCopied(false);
  }, [visible, message?.id]);

  if (!message) return null;

  const isUser = message.from === 'user';
  const senderLabel = authorName
    || (isUser ? t('你') : botById(message.from)?.name || thread?.name || t('智能体'));
  const previewText = message.kind === 'attachment' && message.attachment
    ? `${message.attachment.name}${message.attachment.size ? ` · ${message.attachment.size}` : ''}`
    : message.kind === 'voice'
      ? `${t('语音消息')}${message.duration ? ` ${message.duration}` : ''}`
      : message.text.trim();
  const timeText = formatShortTime(message.createdAt);
  const hasCopyableText = Boolean(message.text?.trim());
  const showReply = Boolean(onReply && previewText);
  const showResend = Boolean(onResend && canResend && (isUser || message.failed));

  const handleCopy = async () => {
    await Clipboard.setStringAsync(message.text || previewText);
    if (Haptics.notificationAsync && Haptics.NotificationFeedbackType?.Success) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    } else {
      void Haptics.selectionAsync?.().catch(() => undefined);
    }
    setCopied(true);
    setTimeout(() => onClose(), 320);
  };

  return (
    <Sheet visible={visible} onClose={onClose}>
      <View style={styles.container} testID="message-context-menu">
        {/* Top bar: sender meta + dismiss */}
        <View style={styles.topRow}>
          <View style={styles.senderMeta}>
            <View
              style={[
                styles.senderDot,
                { backgroundColor: isUser ? C.paper : accentColor || C.text2 },
              ]}
            />
            <Text style={styles.senderName} numberOfLines={1}>
              {senderLabel}
            </Text>
            {timeText ? <Text style={styles.timeText}>{timeText}</Text> : null}
          </View>
          <Pressable
            style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}
            onPress={onClose}
            accessibilityRole="button"
            accessibilityLabel={t('关闭')}
          >
            <CloseIcon size={12} color={INK.quiet} />
          </Pressable>
        </View>

        {/* Compact quoted message preview */}
        {previewText ? (
          <View style={styles.previewCard} testID="message-preview-card">
            <View
              style={[
                styles.previewBar,
                { backgroundColor: isUser ? C.paper : accentColor || C.text2 },
              ]}
            />
            <Text style={styles.previewText} numberOfLines={3}>
              {previewText}
            </Text>
          </View>
        ) : null}

        {/* Floating 6-emoji reaction pill bar */}
        {tapbacks ? (
          <View style={styles.reactionPill} testID="message-reaction-bar">
            {EMOJI.map(emoji => {
              const selected = message.reaction?.emoji === emoji;
              return (
                <Pressable
                  key={emoji}
                  style={({ pressed }) => [
                    styles.emojiBtn,
                    selected && styles.emojiBtnSelected,
                    pressed && styles.emojiBtnPressed,
                  ]}
                  onPress={() => {
                    void Haptics.selectionAsync().catch(() => undefined);
                    react(threadId, message.id, emoji);
                    onClose();
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={t('回应 {0}', { '0': emoji })}
                >
                  <Text style={styles.emojiText}>{emoji}</Text>
                </Pressable>
              );
            })}
          </View>
        ) : null}

        {/* Primary icon-left grouped actions */}
        <View style={styles.actionCard} testID="message-action-card">
          {hasCopyableText ? (
            <Pressable
              style={({ pressed }) => [styles.actionRow, pressed && styles.rowPressed]}
              onPress={handleCopy}
              accessibilityRole="button"
            >
              <View style={[styles.iconBadge, copied && styles.iconBadgeSuccess]}>
                {copied ? <CheckIcon size={15} color={C.green} /> : <CopyIcon size={15} color={C.text} />}
              </View>
              <Text style={[styles.actionLabel, copied && { color: C.green }]}>
                {copied ? t('已复制') : t('复制文本')}
              </Text>
            </Pressable>
          ) : null}

          {showReply ? (
            <>
              {hasCopyableText ? <View style={styles.divider} /> : null}
              <Pressable
                style={({ pressed }) => [styles.actionRow, pressed && styles.rowPressed]}
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => undefined);
                  onReply?.(message);
                  onClose();
                }}
                accessibilityRole="button"
              >
                <View style={styles.iconBadge}>
                  <ReplyIcon size={15} color={C.text} />
                </View>
                <Text style={styles.actionLabel}>{t('引用回复')}</Text>
              </Pressable>
            </>
          ) : null}

          {showResend ? (
            <>
              <View style={styles.divider} />
              <Pressable
                style={({ pressed }) => [styles.actionRow, pressed && styles.rowPressed]}
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => undefined);
                  onResend?.(message);
                  onClose();
                }}
                accessibilityRole="button"
              >
                <View style={styles.iconBadge}>
                  <RefreshIcon size={15} color={C.text} />
                </View>
                <Text style={styles.actionLabel}>{isUser ? t('重新发送') : t('重新生成')}</Text>
              </Pressable>
            </>
          ) : null}

          {hasCopyableText ? (
            <>
              <View style={styles.divider} />
              <Pressable
                style={({ pressed }) => [styles.actionRow, pressed && styles.rowPressed]}
                onPress={() => {
                  void Share.share({ message: message.text }).catch(() => undefined);
                  onClose();
                }}
                accessibilityRole="button"
              >
                <View style={styles.iconBadge}>
                  <ExportIcon size={15} color={C.text} />
                </View>
                <Text style={styles.actionLabel}>{t('分享')}</Text>
              </Pressable>
            </>
          ) : null}
        </View>

        {/* Isolated red danger card */}
        <View style={styles.dangerCard} testID="message-danger-card">
          <Pressable
            style={({ pressed }) => [styles.actionRow, pressed && styles.rowPressed]}
            onPress={() => {
              if (Haptics.notificationAsync && Haptics.NotificationFeedbackType?.Warning) {
                void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => undefined);
              } else {
                void Haptics.selectionAsync?.().catch(() => undefined);
              }
              removeMessage(threadId, message.id);
              onClose();
            }}
            accessibilityRole="button"
          >
            <View style={styles.dangerIconBadge}>
              <TrashIcon size={15} color={C.red} />
            </View>
            <Text style={styles.dangerLabel}>{t('删除消息')}</Text>
          </Pressable>
        </View>

        <Text style={styles.hint}>
          {t('表情回应和本页删除操作仅在当前应用运行期间有效，不会写入服务器。')}
        </Text>
      </View>
    </Sheet>
  );
}

const useStyles = themedStyles(({ C, INK }) => ({
  container: {
    paddingHorizontal: 16,
    paddingTop: 4,
    paddingBottom: 8,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  senderMeta: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  senderDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  senderName: {
    fontSize: 15,
    fontWeight: '600',
    color: C.text,
    flexShrink: 1,
  },
  timeText: {
    fontSize: 12,
    color: INK.meta,
    fontVariant: ['tabular-nums'],
  },
  closeBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: C.hover,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: { opacity: 0.72 },
  previewCard: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: 10,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 14,
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.hairline,
    marginBottom: 12,
  },
  previewBar: {
    width: 3,
    borderRadius: 2,
  },
  previewText: {
    flex: 1,
    fontSize: 13.5,
    lineHeight: 19,
    color: C.text2,
  },
  reactionPill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 6,
    paddingHorizontal: 8,
    borderRadius: 999,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.hairline,
    marginBottom: 12,
  },
  emojiBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emojiBtnSelected: {
    backgroundColor: C.hover,
    borderWidth: 1.5,
    borderColor: C.paper,
  },
  emojiBtnPressed: {
    transform: [{ scale: 0.92 }],
    backgroundColor: C.hover,
  },
  emojiText: {
    fontSize: 22,
  },
  actionCard: {
    borderRadius: 16,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.hairline,
    overflow: 'hidden',
  },
  dangerCard: {
    marginTop: 10,
    borderRadius: 16,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.hairline,
    overflow: 'hidden',
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
    paddingHorizontal: 14,
  },
  rowPressed: {
    backgroundColor: C.hover,
  },
  iconBadge: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: C.hover,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconBadgeSuccess: {
    backgroundColor: 'rgba(48, 209, 88, 0.14)',
  },
  dangerIconBadge: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: 'rgba(229, 72, 77, 0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionLabel: {
    flex: 1,
    fontSize: 15.5,
    fontWeight: '500',
    color: C.text,
  },
  dangerLabel: {
    flex: 1,
    fontSize: 15.5,
    fontWeight: '600',
    color: C.red,
  },
  divider: {
    height: 1,
    marginLeft: 58,
    backgroundColor: C.hairline,
  },
  hint: {
    marginTop: 12,
    paddingHorizontal: 4,
    fontSize: 11.5,
    lineHeight: 16,
    color: INK.meta,
    textAlign: 'center',
  },
}));
