import { t, useTranslation } from "../i18n";
import { useEffect, useState } from 'react';
import { Pressable, Share, Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { Sheet } from '../components/Sheet';
import { Hint, Row, SheetHeader } from '../components/UI';
import { CheckIcon, CopyIcon, ExportIcon, TrashIcon } from '../components/Icons';
import type { Message } from '../data';
import { useStore } from '../store';
import { themedStyles } from '../theme';

const EMOJI = ['👍', '❤️', '🎯', '👀'];

/**
 * What a hand can do to a bubble: a tapback, a copy, or nothing at all. The
 * tapback is the same four the round uses; pressing it again takes it back.
 */
export function MessageSheet({
  visible,
  onClose,
  threadId,
  message,
}: {
  visible: boolean;
  onClose: () => void;
  threadId: string;
  message: Message | null;
}) {
  const { styles, C } = useStyles();
  useTranslation();
  const { react, removeMessage, chatPreferences, threadById } = useStore();
  const botId = threadById(threadId)?.botId ?? '';
  const tapbacks = chatPreferences[botId]?.tapbacks !== false;
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setCopied(false);
  }, [visible, message?.id]);

  if (!message) return null;

  return (
    <Sheet visible={visible} onClose={onClose}>
      <SheetHeader
        title={t("消息")}
        sub={message.from === 'user' ? t("你发送的消息") : t("智能体的消息")}
        onClose={onClose}
      />

      {tapbacks ? <View style={styles.emojiRow}>
        {EMOJI.map((emoji) => (
          <Pressable
            key={emoji}
            style={[styles.emojiButton, message.reaction?.emoji === emoji && styles.emojiOn]}
            onPress={() => {
              void Haptics.selectionAsync().catch(() => undefined);
              react(threadId, message.id, emoji);
              onClose();
            }}
            accessibilityLabel={t("回应 {0}", {"0": emoji})}
          >
            <Text style={styles.emoji}>{emoji}</Text>
          </Pressable>
        ))}
      </View> : null}

      <View style={styles.actions}>
        <Row
          name={copied ? t("已复制") : t("复制文本")}
          chevron={false}
          onPress={async () => {
            await Clipboard.setStringAsync(message.text);
            void Haptics.selectionAsync().catch(() => undefined);
            setCopied(true);
          }}
          right={copied ? <CheckIcon size={16} color={C.green} /> : <CopyIcon />}
        />
        <View style={styles.line} />
        <Row
          name={t("分享")}
          chevron={false}
          onPress={() => {
            void Share.share({ message: message.text }).catch(() => undefined);
            onClose();
          }}
          right={<ExportIcon />}
        />
        <View style={styles.line} />
        <Row
          name={t("删除")}
          chevron={false}
          onPress={() => {
            void Haptics.selectionAsync().catch(() => undefined);
            removeMessage(threadId, message.id);
            onClose();
          }}
          right={<TrashIcon />}
        />
      </View>

      <View style={styles.hint}>
        <Hint>{t("表情回应和本页删除操作仅在当前应用运行期间有效，不会写入服务器。")}</Hint>
      </View>
    </Sheet>
  );
}

const useStyles = themedStyles(({ C }) => ({
  emojiRow: { flexDirection: 'row', gap: 8, paddingTop: 14, paddingHorizontal: 16 },
  emojiButton: {
    flex: 1,
    height: 46,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    backgroundColor: C.card,
  },
  emojiOn: { borderWidth: 1, borderColor: C.paper },
  emoji: { fontSize: 20 },
  actions: { marginTop: 14, marginHorizontal: 12, borderRadius: 13, backgroundColor: C.cardRaised, overflow: 'hidden' },
  line: { height: 1, backgroundColor: C.hairline },
  hint: { paddingHorizontal: 16 },
}));
