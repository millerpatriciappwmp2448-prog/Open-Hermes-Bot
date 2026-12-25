import { memo, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { getCachedMuseLiveAvatarAsset } from './MuseLiveAvatar';
import { ChatBubbleIcon, ExportIcon, HeartIcon, SparklesIcon, TrashIcon } from './Icons';
import { t, useTranslation } from '../i18n';
import { themedStyles } from '../theme';
import { fetchMuseFeedMediaUri, type MuseFeedItem } from '../museNative';
import {
  getCachedFeedTranslation,
  needsChineseTranslation,
  translateFeedEntryToZh,
  type FeedTranslationResult,
} from '../feedTranslate';
import { openSmartUrl } from '../smartBrowser';

export type MuseFeedCardAccountMeta = {
  accountId: string;
  accountName: string;
  botColor: string;
  botShape: any;
  botAvatarStyle?: any;
};

function formatRelativeFeedTime(ms?: number): string {
  if (!ms || !Number.isFinite(ms)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return t('刚刚');
  if (diffSec < 3600) return t('{0} 分钟前', { '0': String(Math.floor(diffSec / 60)) });
  if (diffSec < 86400) return t('{0} 小时前', { '0': String(Math.floor(diffSec / 3600)) });
  if (diffSec < 7 * 86400) return t('{0} 天前', { '0': String(Math.floor(diffSec / 86400)) });
  try {
    const d = new Date(ms);
    return `${d.getMonth() + 1}/${d.getDate()}`;
  } catch {
    return '';
  }
}

const MuseFeedMediaThumb = memo(function MuseFeedMediaThumb({
  accountId,
  rawUrl,
  multi,
  badgeText,
  onPreview,
}: {
  accountId: string;
  rawUrl: string;
  multi: boolean;
  badgeText?: string;
  onPreview?: (uri: string) => void;
}) {
  const { styles, C, INK } = useStyles();
  const isDirect = /^(https?:\/\/|data:image\/)/i.test(rawUrl)
    && !/\.metaaivm\.com\//i.test(rawUrl)
    && !/^https?:\/\/[^/]*muse\.ai\/(?:api\/|feed\/|spaces\/|peer-spaces\/|fs\/|media\/|podcasts\/|idea-cards\/)/i.test(rawUrl)
    && !/\/api\/session\/fileserver-read/i.test(rawUrl);
  const [uri, setUri] = useState<string | null>(isDirect ? rawUrl : null);
  const [loading, setLoading] = useState(!isDirect);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (isDirect) {
      setUri(rawUrl);
      setLoading(false);
      setFailed(false);
      return;
    }
    let alive = true;
    setLoading(true);
    setFailed(false);
    void fetchMuseFeedMediaUri(accountId, rawUrl, undefined, { preferThumbnail: multi })
      .then(resolved => {
        if (!alive) return;
        if (resolved) setUri(resolved);
        else setFailed(true);
      })
      .catch(() => {
        if (alive) setFailed(true);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => { alive = false; };
  }, [accountId, rawUrl, isDirect, multi]);

  if (failed) return null;

  return (
    <Pressable
      disabled={!uri || !onPreview}
      onPress={() => {
        if (uri && onPreview) {
          void Haptics.selectionAsync?.().catch(() => undefined);
          onPreview(uri);
        }
      }}
      style={({ pressed }) => [
        multi ? styles.carouselImgWrap : styles.heroImgWrap,
        pressed && onPreview && styles.pressed,
      ]}
    >
      {loading ? (
        <View style={styles.imgSkeleton}>
          <ActivityIndicator size="small" color={C.text2} />
        </View>
      ) : uri ? (
        <Image
          source={{ uri }}
          resizeMode="cover"
          onError={() => setFailed(true)}
          style={styles.imgFill}
        />
      ) : null}
      {badgeText && uri ? (
        <View style={styles.imgCountBadge}>
          <Text style={styles.imgCountBadgeText}>{badgeText}</Text>
        </View>
      ) : null}
    </Pressable>
  );
});

export const MuseFeedCard = memo(function MuseFeedCard({
  entry,
  accountId,
  accountMeta,
  accentColor = '#8b5cf6',
  onToggleReaction,
  onOpenWidget,
  onDiscuss,
  onPreviewImage,
  onDelete,
}: {
  entry: MuseFeedItem;
  accountId: string;
  accountMeta?: MuseFeedCardAccountMeta;
  accentColor?: string;
  onToggleReaction?: (next: 'love' | null) => void;
  onOpenWidget?: (html: string, title: string) => void;
  onDiscuss?: (entry: MuseFeedItem, displayTitle: string) => void;
  onPreviewImage?: (uri: string, title: string) => void;
  onDelete?: () => void;
}) {
  useTranslation();
  const { styles, C, INK } = useStyles();
  const [showWhy, setShowWhy] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const cachedAvatarUri = accountMeta ? getCachedMuseLiveAvatarAsset(accountMeta.accountId)?.posterUri : undefined;

  const translatable = useMemo(
    () => needsChineseTranslation(`${entry.kicker || ''} ${entry.title || ''} ${entry.summary || ''}`),
    [entry.kicker, entry.title, entry.summary],
  );
  const initialCached = useMemo(
    () => (translatable ? getCachedFeedTranslation(entry.id, entry.title, entry.summary, entry.kicker) : null),
    [translatable, entry.id, entry.title, entry.summary, entry.kicker],
  );
  const [translated, setTranslated] = useState<FeedTranslationResult | null>(initialCached);
  const [showTranslated, setShowTranslated] = useState(false);
  const [translating, setTranslating] = useState(false);
  const [translateError, setTranslateError] = useState(false);

  useEffect(() => {
    setTranslated(initialCached);
    setShowTranslated(false);
    setTranslating(false);
    setTranslateError(false);
    setExpanded(false);
  }, [entry.id, initialCached]);

  const handleToggleTranslate = async () => {
    void Haptics.selectionAsync?.().catch(() => undefined);
    if (showTranslated) {
      setShowTranslated(false);
      return;
    }
    if (translated) {
      setShowTranslated(true);
      return;
    }
    if (translating) return;
    setTranslating(true);
    setTranslateError(false);
    try {
      const res = await translateFeedEntryToZh({
        id: entry.id,
        title: entry.title,
        summary: entry.summary,
        kicker: entry.kicker,
      });
      setTranslated(res);
      setShowTranslated(true);
    } catch {
      setTranslateError(true);
    } finally {
      setTranslating(false);
    }
  };

  const displayTitle = showTranslated && translated?.title ? translated.title : entry.title;
  const displaySummary = showTranslated && translated?.summary ? translated.summary : entry.summary;
  const displayKicker = showTranslated && translated?.kicker ? translated.kicker : entry.kicker;
  const isLongSummary = Boolean(displaySummary && (displaySummary.length > 140 || displaySummary.split('\n').length > 4));
  const loved = entry.reaction === 'love' || entry.reaction === 'like';
  const images = Array.isArray(entry.imageUrls) ? entry.imageUrls.filter(Boolean) : [];
  const timeText = formatRelativeFeedTime(entry.createdAtMs);

  return (
    <View style={styles.card} testID={`muse-feed-card-${entry.id}`}>
      {/* Row 1: Editorial top metadata strip (flush left-to-right, no left-column indentation) */}
      <View style={styles.metaBar}>
        <View style={styles.metaLeft}>
          {entry.emoji ? (
            <Text style={styles.emojiInline}>{entry.emoji}</Text>
          ) : (
            <SparklesIcon size={13} color={accentColor} />
          )}
          {accountMeta ? (
            <View style={styles.accBadge}>
              {cachedAvatarUri ? (
                <Image source={{ uri: cachedAvatarUri }} style={styles.miniAvatarImg} resizeMode="cover" />
              ) : (
                <View style={[styles.miniAvatarDot, { backgroundColor: accountMeta.botColor || '#2563eb' }]} />
              )}
              <Text style={styles.accBadgeText} numberOfLines={1}>{accountMeta.accountName}</Text>
            </View>
          ) : null}
          {displayKicker || entry.category ? (
            <View style={[styles.topicTag, { backgroundColor: `${accentColor}16` }]}>
              <Text numberOfLines={1} style={[styles.kickerText, { color: accentColor }]}>
                {[displayKicker, entry.category].filter(Boolean).join(' · ')}
              </Text>
            </View>
          ) : null}
        </View>
        {timeText ? (
          <Text style={styles.timeText} numberOfLines={1}>{timeText}</Text>
        ) : null}
      </View>

      {/* Row 2: Full-width flush-left headline */}
      <Text selectable numberOfLines={3} style={styles.title}>{displayTitle}</Text>

      {/* Row 3: Body summary (aligned cleanly with headline) */}
      {displaySummary ? (
        <Text selectable numberOfLines={expanded ? undefined : 5} style={styles.summary}>{displaySummary}</Text>
      ) : null}

      {/* Row 4: Expand long text + X/Twitter-style inline translation toggle */}
      {isLongSummary || translatable ? (
        <View style={styles.translateRow}>
          {isLongSummary ? (
            <Pressable
              testID={`muse-feed-expand-${entry.id}`}
              accessibilityRole="button"
              onPress={() => {
                void Haptics.selectionAsync?.().catch(() => undefined);
                setExpanded(v => !v);
              }}
              style={({ pressed }) => [styles.translateBtn, pressed && styles.pressed]}
            >
              <Text style={styles.translateText}>{expanded ? t('收起') : t('展开全文')}</Text>
            </Pressable>
          ) : null}
          {translatable ? (
            <Pressable
              testID={`muse-feed-translate-${entry.id}`}
              accessibilityRole="button"
              disabled={translating}
              onPress={() => void handleToggleTranslate()}
              style={({ pressed }) => [styles.translateBtn, pressed && styles.pressed]}
            >
              {translating ? (
                <>
                  <ActivityIndicator size="small" color={C.blue} />
                  <Text style={styles.translateText}>{t('正在翻译…')}</Text>
                </>
              ) : translateError ? (
                <Text style={[styles.translateText, { color: C.warning }]}>{t('翻译失败，轻点重试')}</Text>
              ) : showTranslated ? (
                <Text style={styles.translateText}>
                  <Text style={styles.translateHint}>{t('已翻译为中文')} · </Text>
                  {t('查看原文')}
                </Text>
              ) : (
                <Text style={styles.translateText}>
                  {translated ? t('查看中文译文') : t('翻译动态')}
                </Text>
              )}
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {/* Row 5: Images (single hero or horizontal carousel) */}
      {images.length === 1 ? (
        <MuseFeedMediaThumb
          accountId={accountId}
          rawUrl={images[0]}
          multi={false}
          onPreview={onPreviewImage ? uri => onPreviewImage(uri, displayTitle) : undefined}
        />
      ) : images.length > 1 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.carouselRow}
        >
          {images.map((rawUrl, idx) => (
            <MuseFeedMediaThumb
              key={`${entry.id}-img-${idx}`}
              accountId={accountId}
              rawUrl={rawUrl}
              multi
              badgeText={`${idx + 1}/${images.length}`}
              onPreview={onPreviewImage ? uri => onPreviewImage(uri, displayTitle) : undefined}
            />
          ))}
        </ScrollView>
      ) : null}

      {/* Row 6: Clean hairline-separated action bar */}
      <View style={styles.footerRow}>
        <View style={styles.footerLeft}>
          {onToggleReaction ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={loved ? t('已喜欢') : t('喜欢')}
              onPress={() => {
                void Haptics.selectionAsync?.().catch(() => undefined);
                onToggleReaction(loved ? null : 'love');
              }}
              style={({ pressed }) => [
                styles.actionChip,
                loved && styles.actionChipLoved,
                pressed && styles.pressed,
              ]}
            >
              <HeartIcon size={13} filled={loved} color={loved ? '#f43f5e' : C.text2} />
              <Text style={[styles.actionChipText, loved && styles.actionChipTextLoved]}>
                {loved ? t('已喜欢') : t('喜欢')}
              </Text>
            </Pressable>
          ) : null}
          {entry.sourceUrl ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                void Haptics.selectionAsync?.().catch(() => undefined);
                void openSmartUrl(entry.sourceUrl!);
              }}
              style={({ pressed }) => [styles.actionChip, pressed && styles.pressed]}
            >
              <ExportIcon size={12} color={C.text2} />
              <Text style={styles.actionChipText}>{t('原文')}</Text>
            </Pressable>
          ) : null}
          {entry.widgetHtml && onOpenWidget ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                void Haptics.selectionAsync?.().catch(() => undefined);
                onOpenWidget(entry.widgetHtml!, displayTitle);
              }}
              style={({ pressed }) => [styles.actionChip, pressed && styles.pressed]}
            >
              <Text style={styles.actionChipText}>{t('图表')}</Text>
            </Pressable>
          ) : null}
          {entry.whyCreated ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => setShowWhy(v => !v)}
              style={({ pressed }) => [styles.actionChip, pressed && styles.pressed]}
            >
              <Text style={styles.actionChipText}>{t('为何推荐')}</Text>
            </Pressable>
          ) : null}
          {onDelete ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('删除')}
              onPress={() => {
                void Haptics.selectionAsync?.().catch(() => undefined);
                onDelete();
              }}
              style={({ pressed }) => [styles.actionChip, pressed && styles.pressed]}
            >
              <TrashIcon size={12} color={C.text2} />
            </Pressable>
          ) : null}
        </View>

        {onDiscuss ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              void Haptics.selectionAsync?.().catch(() => undefined);
              onDiscuss(entry, displayTitle);
            }}
            style={({ pressed }) => [styles.primaryPillBtn, pressed && styles.pressed]}
          >
            <ChatBubbleIcon size={12} color={INK.onPaper} />
            <Text style={styles.primaryPillText}>
              {entry.isIdea ? t('立即开始') : t('讨论')}
            </Text>
          </Pressable>
        ) : null}
      </View>

      {showWhy && entry.whyCreated ? (
        <View style={styles.whyBox}>
          <Text style={styles.whyLabel}>{t('我为何创建此内容')}</Text>
          <Text style={styles.whyText}>{entry.whyCreated}</Text>
        </View>
      ) : null}
    </View>
  );
});

const useStyles = themedStyles(({ C, INK, atmosphere }) => ({
  pressed: { opacity: 0.72 },
  card: {
    paddingHorizontal: 15,
    paddingTop: 14,
    paddingBottom: 12,
    borderRadius: 20,
    gap: 9,
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.cardRaised,
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.line,
  },
  metaBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  metaLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
    minWidth: 0,
    flexWrap: 'wrap',
  },
  emojiInline: { fontSize: 13.5 },
  accBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 999,
    backgroundColor: C.field,
  },
  accBadgeText: { color: C.text2, fontSize: 11, fontWeight: '600', maxWidth: 108 },
  miniAvatarImg: { width: 14, height: 14, borderRadius: 7 },
  miniAvatarDot: { width: 10, height: 10, borderRadius: 5 },
  whyBox: {
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 11,
    backgroundColor: C.field,
    gap: 3,
  },
  whyLabel: { color: INK.quiet, fontSize: 11, fontWeight: '700' },
  whyText: { color: C.text2, fontSize: 12, lineHeight: 17 },
  topicTag: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
    maxWidth: 150,
  },
  kickerText: { fontSize: 11, fontWeight: '700' },
  timeText: { color: INK.meta, fontSize: 11.5, flexShrink: 0 },
  title: {
    color: C.text,
    fontSize: 16,
    fontWeight: '700',
    lineHeight: 22.5,
    letterSpacing: -0.2,
  },
  summary: { color: C.text2, fontSize: 13.5, lineHeight: 20.5 },
  translateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 12,
    marginTop: -2,
  },
  translateBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingVertical: 3,
    paddingHorizontal: 2,
  },
  translateText: {
    color: C.blue,
    fontSize: 12.5,
    fontWeight: '600',
  },
  translateHint: {
    color: INK.meta,
    fontWeight: '500',
  },
  heroImgWrap: {
    width: '100%',
    height: 192,
    borderRadius: 14,
    overflow: 'hidden',
    backgroundColor: C.field,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: C.line,
  },
  carouselRow: { gap: 8, paddingVertical: 1 },
  carouselImgWrap: {
    width: 236,
    height: 156,
    borderRadius: 14,
    overflow: 'hidden',
    backgroundColor: C.field,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: C.line,
  },
  imgSkeleton: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.field,
  },
  imgFill: {
    width: '100%',
    height: '100%',
  },
  imgCountBadge: {
    position: 'absolute',
    right: 7,
    bottom: 7,
    paddingHorizontal: 6.5,
    paddingVertical: 2,
    borderRadius: 999,
    backgroundColor: 'rgba(15, 23, 42, 0.72)',
  },
  imgCountBadgeText: {
    color: '#ffffff',
    fontSize: 10.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginTop: 2,
    paddingTop: 9,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: atmosphere ? atmosphere.glassBorder : C.hairline,
  },
  footerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
    flex: 1,
  },
  actionChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4.5,
    paddingHorizontal: 10,
    paddingVertical: 5.5,
    borderRadius: 999,
    backgroundColor: C.field,
  },
  actionChipLoved: {
    backgroundColor: '#f43f5e1a',
  },
  actionChipText: { color: C.text2, fontSize: 12, fontWeight: '600' },
  actionChipTextLoved: { color: '#f43f5e' },
  primaryPillBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4.5,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: C.paper,
  },
  primaryPillText: { color: INK.onPaper, fontSize: 12, fontWeight: '700' },
}), false);
