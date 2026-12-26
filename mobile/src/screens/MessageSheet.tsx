import { t, useTranslation } from '../i18n';
import { useEffect, useRef, useState } from 'react';
import { Animated, Modal, Platform, Pressable, ScrollView, Share, StyleSheet, Text, TextInput, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  CheckIcon,
  CloseIcon,
  CopyIcon,
  ExportIcon,
  FileIcon,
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
 * Native iOS / Grok Bot floating context menu for a chat bubble:
 * dimmed backdrop, floating emoji tapback pill, highlighted bubble preview,
 * and a compact iOS `.contextMenu` popover (label left, monochrome icon right).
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
  const { styles, C } = useStyles();
  useTranslation();
  const insets = useSafeAreaInsets();
  const { react, removeMessage, chatPreferences, threadById, botById } = useStore();
  const thread = threadById(threadId);
  const botId = thread?.botId ?? '';
  const tapbacks = chatPreferences[botId]?.tapbacks !== false;
  const [copied, setCopied] = useState(false);
  const [selectMode, setSelectMode] = useState(false);
  const [selectionRange, setSelectionRange] = useState<{ start: number; end: number }>({ start: 0, end: 0 });
  const anim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    setCopied(false);
    setSelectMode(false);
    setSelectionRange({ start: 0, end: 0 });
    if (!visible) {
      anim.setValue(0);
      return;
    }
    anim.setValue(0);
    Animated.spring(anim, {
      toValue: 1,
      useNativeDriver: true,
      speed: 26,
      bounciness: 5,
    }).start();
  }, [visible, message?.id, anim]);

  if (!visible || !message) return null;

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

  const selectableFullText = message.text || previewText;
  const selectedSlice =
    selectionRange.end > selectionRange.start
      ? selectableFullText.slice(selectionRange.start, selectionRange.end)
      : '';

  const handleCopy = async (overrideText?: string) => {
    const target = overrideText !== undefined ? overrideText : selectableFullText;
    if (!target) return;
    await Clipboard.setStringAsync(target);
    if (Haptics.notificationAsync && Haptics.NotificationFeedbackType?.Success) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    } else {
      void Haptics.selectionAsync?.().catch(() => undefined);
    }
    setCopied(true);
    setTimeout(() => onClose(), 260);
  };

  if (selectMode) {
    return (
      <Modal visible={visible} transparent animationType="slide" onRequestClose={() => setSelectMode(false)} statusBarTranslucent>
        <View style={[styles.selectBackdrop, { paddingTop: insets.top + 16, paddingBottom: Math.max(20, insets.bottom + 14) }]}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setSelectMode(false)} />
          <View style={styles.selectSheet} testID="message-select-text-sheet">
            <View style={styles.selectHeader}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={styles.selectTitle}>{t('自由选择文字')}</Text>
                <Text style={styles.selectHint}>{t('长按或拖动光标，精确选中任意一句话复制')}</Text>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('关闭')}
                onPress={() => setSelectMode(false)}
                style={({ pressed }) => [styles.selectCloseBtn, pressed && styles.menuRowPressed]}
              >
                <CloseIcon size={15} color={C.text2} />
              </Pressable>
            </View>

            <ScrollView style={styles.selectScroll} contentContainerStyle={styles.selectScrollContent}>
              {Platform.OS === 'ios' ? (
                <TextInput
                  testID="message-select-text-input"
                  value={selectableFullText}
                  editable={false}
                  multiline
                  scrollEnabled={false}
                  selectTextOnFocus={false}
                  onSelectionChange={e => setSelectionRange(e.nativeEvent.selection)}
                  style={styles.selectTextInput}
                />
              ) : (
                <Text selectable style={styles.selectTextInput}>
                  {selectableFullText}
                </Text>
              )}
            </ScrollView>

            <View style={styles.selectFooter}>
              <Pressable
                accessibilityRole="button"
                onPress={() => void handleCopy(selectableFullText)}
                style={({ pressed }) => [styles.selectSecondaryBtn, pressed && styles.menuRowPressed]}
              >
                <Text style={styles.selectSecondaryBtnText}>{t('复制全文')}</Text>
              </Pressable>
              {selectedSlice ? (
                <Pressable
                  testID="message-copy-selected-btn"
                  accessibilityRole="button"
                  onPress={() => void handleCopy(selectedSlice)}
                  style={({ pressed }) => [styles.selectPrimaryBtn, pressed && styles.menuRowPressed]}
                >
                  <CopyIcon size={14} color={C.bg} />
                  <Text style={styles.selectPrimaryBtnText}>
                    {copied ? t('已复制') : t('复制所选 ({0}字)', { 0: String(selectedSlice.length) })}
                  </Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        </View>
      </Modal>
    );
  }

  const scale = anim.interpolate({ inputRange: [0, 1], outputRange: [0.94, 1] });
  const translateY = anim.interpolate({ inputRange: [0, 1], outputRange: [10, 0] });

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={[styles.backdrop, { paddingTop: insets.top + 24, paddingBottom: insets.bottom + 24 }]}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel={t('关闭')}
        />
        <Animated.View
          testID="message-context-menu"
          style={[
            styles.stage,
            isUser ? styles.stageRight : styles.stageLeft,
            { opacity: anim, transform: [{ scale }, { translateY }] },
          ]}
        >
          {/* Floating 6-emoji tapback pill */}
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

          {/* Highlighted actual chat bubble preview */}
          {previewText ? (
            <View
              testID="message-preview-card"
              style={[
                styles.previewBubble,
                isUser ? styles.previewBubbleUser : styles.previewBubbleBot,
              ]}
            >
              <View style={styles.previewMetaRow}>
                {!isUser && accentColor ? (
                  <View style={[styles.previewAccentDot, { backgroundColor: accentColor }]} />
                ) : null}
                <Text
                  style={[styles.previewMeta, isUser ? styles.previewMetaUser : styles.previewMetaBot]}
                  numberOfLines={1}
                >
                  {timeText ? `${senderLabel} · ${timeText}` : senderLabel}
                </Text>
              </View>
              <Text
                selectable
                style={[styles.previewText, isUser ? styles.previewTextUser : styles.previewTextBot]}
              >
                {previewText}
              </Text>
            </View>
          ) : null}

          {/* Native iOS .contextMenu popover card (label left, monochrome icon right) */}
          <View style={styles.popoverCard} testID="message-action-card">
            {hasCopyableText ? (
              <>
                <Pressable
                  style={({ pressed }) => [styles.menuRow, pressed && styles.menuRowPressed]}
                  onPress={() => void handleCopy()}
                  accessibilityRole="button"
                >
                  <Text style={[styles.menuLabel, copied && { color: C.green }]}>
                    {copied ? t('已复制') : t('复制文本')}
                  </Text>
                  {copied ? <CheckIcon size={17} color={C.green} /> : <CopyIcon size={17} color={C.text} />}
                </Pressable>
                <View style={styles.rowDivider} />
                <Pressable
                  testID="message-select-partial-btn"
                  style={({ pressed }) => [styles.menuRow, pressed && styles.menuRowPressed]}
                  onPress={() => {
                    void Haptics.selectionAsync?.().catch(() => undefined);
                    setSelectMode(true);
                  }}
                  accessibilityRole="button"
                >
                  <Text style={styles.menuLabel}>{t('选择文字')}</Text>
                  <FileIcon size={17} color={C.text} />
                </Pressable>
              </>
            ) : null}

            {showReply ? (
              <>
                {hasCopyableText ? <View style={styles.rowDivider} /> : null}
                <Pressable
                  style={({ pressed }) => [styles.menuRow, pressed && styles.menuRowPressed]}
                  onPress={() => {
                    void Haptics.selectionAsync().catch(() => undefined);
                    onReply?.(message);
                    onClose();
                  }}
                  accessibilityRole="button"
                >
                  <Text style={styles.menuLabel}>{t('引用回复')}</Text>
                  <ReplyIcon size={17} color={C.text} />
                </Pressable>
              </>
            ) : null}

            {showResend ? (
              <>
                <View style={styles.rowDivider} />
                <Pressable
                  style={({ pressed }) => [styles.menuRow, pressed && styles.menuRowPressed]}
                  onPress={() => {
                    void Haptics.selectionAsync().catch(() => undefined);
                    onResend?.(message);
                    onClose();
                  }}
                  accessibilityRole="button"
                >
                  <Text style={styles.menuLabel}>{isUser ? t('重新发送') : t('重新生成')}</Text>
                  <RefreshIcon size={17} color={C.text} />
                </Pressable>
              </>
            ) : null}

            {hasCopyableText ? (
              <>
                <View style={styles.rowDivider} />
                <Pressable
                  style={({ pressed }) => [styles.menuRow, pressed && styles.menuRowPressed]}
                  onPress={() => {
                    void Share.share({ message: message.text }).catch(() => undefined);
                    onClose();
                  }}
                  accessibilityRole="button"
                >
                  <Text style={styles.menuLabel}>{t('分享')}</Text>
                  <ExportIcon size={17} color={C.text} />
                </Pressable>
              </>
            ) : null}

            {/* Native iOS context menu group divider before destructive row */}
            <View style={styles.sectionDivider} />
            <View testID="message-danger-card">
              <Pressable
                style={({ pressed }) => [styles.menuRow, pressed && styles.menuRowPressed]}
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
                <Text style={styles.dangerLabel}>{t('删除消息')}</Text>
                <TrashIcon size={17} color={C.red} />
              </Pressable>
            </View>
          </View>
        </Animated.View>
      </View>
    </Modal>
  );
}

const useStyles = themedStyles(({ C, INK }) => ({
  backdrop: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: 18,
    backgroundColor: C.scrim,
  },
  stage: {
    width: '100%',
    gap: 10,
  },
  stageLeft: {
    alignItems: 'flex-start',
  },
  stageRight: {
    alignItems: 'flex-end',
  },
  reactionPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingVertical: 5,
    paddingHorizontal: 7,
    borderRadius: 999,
    backgroundColor: C.cardRaised,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: C.hairline,
    shadowColor: '#000',
    shadowOpacity: 0.2,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 6 },
    elevation: 8,
  },
  emojiBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emojiBtnSelected: {
    backgroundColor: C.selected,
    borderWidth: 1.5,
    borderColor: C.paper,
  },
  emojiBtnPressed: {
    transform: [{ scale: 0.9 }],
    backgroundColor: C.hover,
  },
  emojiText: {
    fontSize: 22,
  },
  previewBubble: {
    maxWidth: '86%',
    minWidth: 160,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: 20,
    gap: 4,
    shadowColor: '#000',
    shadowOpacity: 0.2,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 8 },
    elevation: 8,
  },
  previewBubbleUser: {
    backgroundColor: C.text,
    borderBottomRightRadius: 6,
  },
  previewBubbleBot: {
    backgroundColor: C.bubble,
    borderBottomLeftRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: C.hairline,
  },
  previewMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  previewAccentDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  previewMeta: {
    fontSize: 11,
    fontWeight: '600',
  },
  previewMetaUser: {
    color: C.bg,
    opacity: 0.72,
  },
  previewMetaBot: {
    color: INK.quiet,
  },
  previewText: {
    fontSize: 15.5,
    lineHeight: 22,
  },
  previewTextUser: {
    color: C.bg,
  },
  previewTextBot: {
    color: C.text,
  },
  popoverCard: {
    width: 252,
    borderRadius: 14,
    backgroundColor: C.cardRaised,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: C.hairline,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOpacity: 0.24,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 10 },
    elevation: 10,
  },
  menuRow: {
    minHeight: 45,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 11,
  },
  menuRowPressed: {
    backgroundColor: C.hover,
  },
  menuLabel: {
    flex: 1,
    fontSize: 16,
    fontWeight: '400',
    color: C.text,
    letterSpacing: -0.2,
  },
  dangerLabel: {
    flex: 1,
    fontSize: 16,
    fontWeight: '400',
    color: C.red,
    letterSpacing: -0.2,
  },
  rowDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: C.hairline,
  },
  sectionDivider: {
    height: 7,
    backgroundColor: C.field,
  },
  selectBackdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: C.scrim,
    paddingHorizontal: 10,
  },
  selectSheet: {
    backgroundColor: C.sheet,
    borderRadius: 24,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: C.border,
    maxHeight: '82%',
    minHeight: 260,
    overflow: 'hidden',
  },
  selectHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 18,
    paddingTop: 16,
    paddingBottom: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: C.line,
  },
  selectTitle: {
    color: C.text,
    fontSize: 16,
    fontWeight: '700',
  },
  selectHint: {
    color: C.text2,
    fontSize: 12,
  },
  selectCloseBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: C.field,
    alignItems: 'center',
    justifyContent: 'center',
  },
  selectScroll: {
    flexGrow: 0,
  },
  selectScrollContent: {
    paddingHorizontal: 18,
    paddingVertical: 14,
  },
  selectTextInput: {
    color: C.text,
    fontSize: 16,
    lineHeight: 25,
    padding: 0,
    textAlignVertical: 'top',
  },
  selectFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: C.line,
  },
  selectSecondaryBtn: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 999,
    backgroundColor: C.field,
  },
  selectSecondaryBtnText: {
    color: C.text,
    fontSize: 13.5,
    fontWeight: '600',
  },
  selectPrimaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 15,
    paddingVertical: 9,
    borderRadius: 999,
    backgroundColor: C.text,
  },
  selectPrimaryBtnText: {
    color: C.bg,
    fontSize: 13.5,
    fontWeight: '600',
  },
}));
