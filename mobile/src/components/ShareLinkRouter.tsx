import { useEffect, useState } from 'react';
import { Linking, Pressable, ScrollView, Text, View } from 'react-native';
import type { NavigationContainerRefWithCurrent } from '@react-navigation/native';
import * as Haptics from 'expo-haptics';
import { t, useTranslation } from '../i18n';
import type { RootStackParamList } from '../nav';
import { useStore } from '../store';
import { themedStyles } from '../theme';
import { BotAvatar } from './BotAvatar';
import { ChevronIcon, CloseIcon } from './Icons';
import { Sheet } from './Sheet';

export function parseShareLinkUrl(rawUrl: string | null | undefined): { text: string; bot?: string } | null {
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'hermesbot:') return null;
    const host = (parsed.hostname || parsed.pathname.replace(/^\/+/, '')).toLowerCase();
    if (host !== 'share' && host !== 'send') return null;
    const text = (parsed.searchParams.get('text') || parsed.searchParams.get('url') || parsed.searchParams.get('message') || '').trim();
    const url = (parsed.searchParams.get('url') || '').trim();
    const combined = text && url && text !== url ? `${text}\n${url}` : text;
    if (!combined) return null;
    const bot = (parsed.searchParams.get('bot') || '').trim() || undefined;
    return { text: combined, bot };
  } catch {
    return null;
  }
}

/**
 * Handles `hermesbot://share?text=...` deep links from iOS Shortcuts / Share Sheet,
 * letting the user pick any Bot and send immediately in 1 tap.
 */
export function ShareLinkRouter({
  navigation,
  ready,
}: {
  navigation: NavigationContainerRefWithCurrent<RootStackParamList>;
  ready: boolean;
}) {
  useTranslation();
  const { styles, C, INK } = useStyles();
  const { threads, botById, send } = useStore();
  const [incoming, setIncoming] = useState<{ text: string; bot?: string } | null>(null);

  useEffect(() => {
    const handleUrl = (url: string | null | undefined) => {
      const parsed = parseShareLinkUrl(url);
      if (parsed) setIncoming(parsed);
    };
    void Linking.getInitialURL?.().then(handleUrl).catch(() => undefined);
    const sub = Linking.addEventListener?.('url', event => handleUrl(event.url));
    return () => sub?.remove?.();
  }, []);

  if (!ready || !incoming) return null;

  const targets = threads.filter(row => row.kind === 'bot' || row.kind === 'group');

  function sendTo(threadId: string) {
    if (!incoming) return;
    const payload = incoming.text;
    void Haptics.selectionAsync?.().catch(() => undefined);
    setIncoming(null);
    if (navigation.isReady()) {
      navigation.navigate('Chat', { threadId });
    }
    setTimeout(() => send(threadId, { text: payload }), 120);
  }

  return (
    <Sheet visible={Boolean(incoming)} onClose={() => setIncoming(null)}>
      <View style={styles.wrap} testID="share-link-sheet">
        <View style={styles.header}>
          <View style={styles.headerCopy}>
            <Text style={styles.title}>{t('分享给智能体')}</Text>
            <Text style={styles.sub}>{t('选择要接收这段内容的对话')}</Text>
          </View>
          <Pressable
            style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}
            onPress={() => setIncoming(null)}
            accessibilityRole="button"
            accessibilityLabel={t('关闭')}
          >
            <CloseIcon size={12} color={INK.quiet} />
          </Pressable>
        </View>

        <View style={styles.preview}>
          <Text style={styles.previewText} numberOfLines={4}>{incoming.text}</Text>
        </View>

        <ScrollView style={styles.list} contentContainerStyle={styles.listBody}>
          {targets.map(row => {
            const bot = row.kind === 'bot' ? botById(row.botId) : undefined;
            return (
              <Pressable
                key={row.id}
                style={({ pressed }) => [styles.targetRow, pressed && styles.pressed]}
                onPress={() => sendTo(row.id)}
              >
                <BotAvatar
                  shape={bot?.shape ?? 'cercle'}
                  color={bot?.color ?? '#8b5cf6'}
                  provider={bot?.nativeBinding?.provider}
                  avatarStyle={bot?.avatarStyle || bot?.nativeBinding?.avatarStyle}
                  size={34}
                  animated={false}
                  ringColor={C.cardRaised}
                />
                <View style={styles.targetCopy}>
                  <Text style={styles.targetName} numberOfLines={1}>{row.name}</Text>
                  <Text style={styles.targetSub} numberOfLines={1}>{row.preview || t('点击立即发送')}</Text>
                </View>
                <ChevronIcon size={13} color={INK.meta} />
              </Pressable>
            );
          })}
        </ScrollView>
      </View>
    </Sheet>
  );
}

const useStyles = themedStyles(({ C, INK }) => ({
  wrap: { paddingHorizontal: 16, paddingTop: 4, paddingBottom: 10, gap: 12 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  headerCopy: { flex: 1, minWidth: 0, gap: 2 },
  title: { fontSize: 17, fontWeight: '700', color: C.text },
  sub: { fontSize: 12.5, color: INK.quiet },
  closeBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: C.hover,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: { opacity: 0.72 },
  preview: {
    padding: 12,
    borderRadius: 14,
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.hairline,
  },
  previewText: { fontSize: 13.5, lineHeight: 19, color: C.text2 },
  list: { maxHeight: 300 },
  listBody: { gap: 8 },
  targetRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    padding: 11,
    borderRadius: 14,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.hairline,
  },
  targetCopy: { flex: 1, minWidth: 0, gap: 2 },
  targetName: { fontSize: 15, fontWeight: '600', color: C.text },
  targetSub: { fontSize: 12, color: INK.quiet },
}));
