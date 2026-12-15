import { useMemo, useState } from 'react';
import { Image, Linking, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { t, useTranslation } from '../i18n';
import type { Message } from '../data';
import { searchThreadMessages } from '../chatSearch';
import { themedStyles } from '../theme';
import { Sheet } from './Sheet';
import { CloseIcon, ExportIcon, FileIcon, PhotoIcon, SearchIcon } from './Icons';

function isImageName(name?: string, mime?: string): boolean {
  if (mime?.toLowerCase().startsWith('image/')) return true;
  return /\.(png|jpe?g|gif|webp|heic|heif|bmp)$/i.test(name || '');
}

function extractUrls(text: string): string[] {
  const matches = text.match(/https?:\/\/[^\s<>()]+[^\s<>().,!?;:'"]/g);
  return matches ? [...new Set(matches)] : [];
}

function formatDateBadge(timestamp?: number): string {
  if (!timestamp) return '';
  const d = new Date(timestamp);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function ChatMediaSearchSheet({
  visible,
  onClose,
  threadName,
  messages,
  initialTab = 'search',
  onPreviewImage,
  onSelectMessage,
}: {
  visible: boolean;
  onClose: () => void;
  threadName: string;
  messages: Message[];
  initialTab?: 'search' | 'media';
  onPreviewImage?: (url: string, title: string) => void;
  onSelectMessage?: (messageId: string) => void;
}) {
  useTranslation();
  const { styles, C, INK, scheme } = useStyles();
  const [tab, setTab] = useState<'search' | 'media'>(initialTab);
  const [query, setQuery] = useState('');

  const needle = query.trim().toLowerCase();

  const searchMatches = useMemo(() => {
    const clean = messages.filter(m => !m.notice && (m.text.trim() || m.attachment?.name || (m.artifacts && m.artifacts.length > 0)));
    if (!needle) {
      return clean.slice(-20).reverse().map(m => ({
        message: m,
        preview: m.text.trim() || m.attachment?.name || m.artifacts?.[0]?.name || '',
      }));
    }
    const byId = new Map(clean.map(m => [m.id, m]));
    return searchThreadMessages(messages, needle)
      .reverse()
      .slice(0, 60)
      .map(hit => {
        const message = byId.get(hit.messageId);
        return message ? { message, preview: hit.preview } : null;
      })
      .filter((row): row is { message: Message; preview: string } => Boolean(row));
  }, [messages, needle]);

  const mediaSummary = useMemo(() => {
    const images: { id: string; uri: string; name: string; size?: string }[] = [];
    const files: { id: string; name: string; size?: string; uri?: string }[] = [];
    const links: { id: string; url: string }[] = [];
    const seenUrls = new Set<string>();

    for (const m of messages) {
      if (m.kind === 'attachment' && m.attachment) {
        if (m.attachment.uri && isImageName(m.attachment.name, m.attachment.mimeType)) {
          images.push({ id: m.id, uri: m.attachment.uri, name: m.attachment.name, size: m.attachment.size });
        } else {
          files.push({ id: m.id, name: m.attachment.name, size: m.attachment.size, uri: m.attachment.uri });
        }
      }
      if (m.text) {
        const inlineImgRegex = /!\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)/g;
        let match: RegExpExecArray | null;
        while ((match = inlineImgRegex.exec(m.text)) !== null) {
          if (!seenUrls.has(match[2])) {
            seenUrls.add(match[2]);
            images.push({ id: `${m.id}:img:${images.length}`, uri: match[2], name: match[1] || t('图片预览') });
          }
        }
        for (const url of extractUrls(m.text)) {
          if (!seenUrls.has(url)) {
            seenUrls.add(url);
            links.push({ id: `${m.id}:url:${links.length}`, url });
          }
        }
      }
    }
    return { images: images.reverse(), files: files.reverse(), links: links.reverse() };
  }, [messages]);

  const NativeImage = Image;

  return (
    <Sheet visible={visible} onClose={onClose}>
      <View style={styles.container} testID="chat-media-search-sheet">
        <View style={styles.header}>
          <View style={styles.headerCopy}>
            <Text style={styles.title}>{t('聊天记录与媒体')}</Text>
            <Text style={styles.sub} numberOfLines={1}>{threadName}</Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('关闭')}
            onPress={onClose}
            style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}
          >
            <CloseIcon size={12} color={INK.quiet} />
          </Pressable>
        </View>

        {/* Segmented tabs */}
        <View style={styles.tabs}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: tab === 'search' }}
            onPress={() => {
              void Haptics.selectionAsync?.().catch(() => undefined);
              setTab('search');
            }}
            style={[styles.tab, tab === 'search' && styles.tabActive]}
          >
            <Text style={[styles.tabText, tab === 'search' && styles.tabTextActive]}>
              {t('搜索消息')}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: tab === 'media' }}
            onPress={() => {
              void Haptics.selectionAsync?.().catch(() => undefined);
              setTab('media');
            }}
            style={[styles.tab, tab === 'media' && styles.tabActive]}
          >
            <Text style={[styles.tabText, tab === 'media' && styles.tabTextActive]}>
              {t('媒体与链接')} ({mediaSummary.images.length + mediaSummary.files.length + mediaSummary.links.length})
            </Text>
          </Pressable>
        </View>

        {tab === 'search' ? (
          <>
            <View style={styles.searchBox}>
              <SearchIcon size={14} color={INK.quiet} />
              <TextInput
                keyboardAppearance={scheme}
                value={query}
                onChangeText={setQuery}
                placeholder={t('搜索本会话消息内容…')}
                placeholderTextColor={INK.meta}
                style={styles.searchInput}
                autoCapitalize="none"
                autoCorrect={false}
              />
              {query ? (
                <Pressable onPress={() => setQuery('')} accessibilityLabel={t('清除搜索')}>
                  <CloseIcon size={11} color={INK.quiet} />
                </Pressable>
              ) : null}
            </View>
            <ScrollView style={styles.list} contentContainerStyle={styles.listBody} keyboardShouldPersistTaps="handled">
              {searchMatches.length === 0 ? (
                <Text style={styles.empty}>{t('没有找到匹配的消息。')}</Text>
              ) : (
                searchMatches.map(({ message: item, preview }) => (
                  <Pressable
                    key={item.id}
                    disabled={!onSelectMessage}
                    onPress={() => {
                      if (!onSelectMessage) return;
                      onClose();
                      onSelectMessage(item.id);
                    }}
                    style={({ pressed }) => [styles.resultRow, onSelectMessage && pressed && styles.pressed]}
                  >
                    <View style={styles.resultTop}>
                      <Text style={styles.resultAuthor}>
                        {item.from === 'user' ? t('你') : threadName}
                      </Text>
                      <Text style={styles.resultTime}>{formatDateBadge(item.createdAt)}</Text>
                    </View>
                    <Text style={styles.resultText} numberOfLines={3}>
                      {preview}
                    </Text>
                  </Pressable>
                ))
              )}
            </ScrollView>
          </>
        ) : (
          <ScrollView style={styles.list} contentContainerStyle={styles.listBody}>
            {mediaSummary.images.length === 0 && mediaSummary.files.length === 0 && mediaSummary.links.length === 0 ? (
              <Text style={styles.empty}>{t('此会话暂无共享的图片、文件或链接。')}</Text>
            ) : (
              <>
                {mediaSummary.images.length > 0 ? (
                  <View style={styles.mediaSection}>
                    <Text style={styles.mediaLabel}>{t('图片')} ({mediaSummary.images.length})</Text>
                    <View style={styles.imageGrid}>
                      {mediaSummary.images.map(img => (
                        <Pressable
                          key={img.id}
                          style={styles.imageThumbWrap}
                          onPress={() => {
                            if (onPreviewImage) {
                              onClose();
                              onPreviewImage(img.uri, img.name);
                            } else {
                              void Linking?.openURL?.(img.uri)?.catch?.(() => undefined);
                            }
                          }}
                        >
                          {NativeImage ? (
                            <NativeImage source={{ uri: img.uri }} style={styles.imageThumb} resizeMode="cover" />
                          ) : (
                            <View style={styles.imageFallback}>
                              <PhotoIcon size={18} color={INK.quiet} />
                            </View>
                          )}
                        </Pressable>
                      ))}
                    </View>
                  </View>
                ) : null}

                {mediaSummary.files.length > 0 ? (
                  <View style={styles.mediaSection}>
                    <Text style={styles.mediaLabel}>{t('文件')} ({mediaSummary.files.length})</Text>
                    {mediaSummary.files.map(file => (
                      <View key={file.id} style={styles.fileRow}>
                        <View style={styles.fileBadge}>
                          <FileIcon size={15} color={C.text} />
                        </View>
                        <View style={styles.fileCopy}>
                          <Text style={styles.fileName} numberOfLines={1}>{file.name}</Text>
                          {file.size ? <Text style={styles.fileMeta}>{file.size}</Text> : null}
                        </View>
                      </View>
                    ))}
                  </View>
                ) : null}

                {mediaSummary.links.length > 0 ? (
                  <View style={styles.mediaSection}>
                    <Text style={styles.mediaLabel}>{t('链接')} ({mediaSummary.links.length})</Text>
                    {mediaSummary.links.map(link => (
                      <Pressable
                        key={link.id}
                        style={({ pressed }) => [styles.fileRow, pressed && styles.pressed]}
                        onPress={() => void Linking?.openURL?.(link.url)?.catch?.(() => undefined)}
                      >
                        <View style={styles.fileBadge}>
                          <ExportIcon size={14} color={C.blue} />
                        </View>
                        <Text style={[styles.fileName, { color: C.blue }]} numberOfLines={1}>
                          {link.url}
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                ) : null}
              </>
            )}
          </ScrollView>
        )}
      </View>
    </Sheet>
  );
}

const useStyles = themedStyles(({ C, INK }) => ({
  container: { paddingHorizontal: 16, paddingTop: 4, paddingBottom: 10 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 },
  headerCopy: { flex: 1, minWidth: 0, gap: 2 },
  title: { fontSize: 17, fontWeight: '700', color: C.text, letterSpacing: -0.25 },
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
  tabs: {
    flexDirection: 'row',
    backgroundColor: C.card,
    borderRadius: 12,
    padding: 3,
    gap: 4,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: C.hairline,
  },
  tab: { flex: 1, paddingVertical: 8, borderRadius: 9, alignItems: 'center' },
  tabActive: { backgroundColor: C.cardRaised },
  tabText: { fontSize: 13, fontWeight: '600', color: INK.quiet },
  tabTextActive: { color: C.text },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    height: 40,
    borderRadius: 12,
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.hairline,
    marginBottom: 10,
  },
  searchInput: { flex: 1, color: C.text, fontSize: 14, paddingVertical: 0 },
  list: { maxHeight: 360 },
  listBody: { gap: 8, paddingBottom: 8 },
  empty: { textAlign: 'center', color: INK.quiet, fontSize: 13, paddingVertical: 28 },
  resultRow: {
    padding: 12,
    borderRadius: 14,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.hairline,
    gap: 4,
  },
  resultTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  resultAuthor: { fontSize: 12, fontWeight: '700', color: C.text },
  resultTime: { fontSize: 11, color: INK.meta, fontVariant: ['tabular-nums'] },
  resultText: { fontSize: 13.5, lineHeight: 19, color: C.text2 },
  mediaSection: { gap: 8, marginBottom: 8 },
  mediaLabel: { fontSize: 12, fontWeight: '600', color: INK.quiet, paddingHorizontal: 2 },
  imageGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  imageThumbWrap: { width: 96, height: 96, borderRadius: 12, overflow: 'hidden', backgroundColor: C.field },
  imageThumb: { width: '100%', height: '100%' },
  imageFallback: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  fileRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 11,
    borderRadius: 13,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.hairline,
  },
  fileBadge: {
    width: 32,
    height: 32,
    borderRadius: 9,
    backgroundColor: C.hover,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fileCopy: { flex: 1, minWidth: 0, gap: 1 },
  fileName: { flex: 1, fontSize: 13.5, fontWeight: '500', color: C.text },
  fileMeta: { fontSize: 11.5, color: INK.meta },
}));
