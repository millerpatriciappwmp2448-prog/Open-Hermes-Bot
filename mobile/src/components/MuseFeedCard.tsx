import { useEffect, useMemo, useState } from 'react';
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
import { BotAvatar } from './BotAvatar';
import { SparklesIcon } from './Icons';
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

function MuseFeedMediaThumb({
  accountId,
  rawUrl,
  multi,
  onPreview,
}: {
  accountId: string;
  rawUrl: string;
  multi: boolean;
  onPreview?: (uri: string) => void;
}) {
  const { styles, C } = useStyles();
  const isDirect = /^(https?:\/\/|data:image\/)/i.test(rawUrl);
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
    void fetchMuseFeedMediaUri(accountId, rawUrl)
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
  }, [accountId, rawUrl, isDirect]);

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
    </Pressable>
  );
}

export function MuseFeedCard({
  entry,
  accountId,
  accountMeta,
  accentColor = '#8b5cf6',
  onToggleReaction,
  onOpenWidget,
  onDiscuss,
  onPreviewImage,
}: {
  entry: MuseFeedItem;
  accountId: string;
  accountMeta?: MuseFeedCardAccountMeta;
  accentColor?: string;
  onToggleReaction?: (next: 'love' | null) => void;
  onOpenWidget?: (html: string, title: string) => void;
  onDiscuss?: (entry: MuseFeedItem, displayTitle: string) => void;
  onPreviewImage?: (uri: string, title: string) => void;
}) {
  useTranslation();
  const { styles, C } = useStyles();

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
  const loved = entry.reaction === 'love' || entry.reaction === 'like';
  const images = Array.isArray(entry.imageUrls) ? entry.imageUrls.filter(Boolean) : [];
  const timeText = formatRelativeFeedTime(entry.createdAtMs);

  return (
    <View style={styles.card} testID={`muse-feed-card-${entry.id}`}>
      {/* Header: optional account pill + emoji/topic + relative time */}
      <View style={styles.headerRow}>
        <View style={[styles.iconCircle, { backgroundColor: `${accentColor}1a` }]}>
          {entry.emoji ? (
            <Text style={styles.emojiText}>{entry.emoji}</Text>
          ) : (
            <SparklesIcon size={14} color={accentColor} />
          )}
        </View>
        <View style={styles.headerCopy}>
          <View style={styles.metaTopRow}>
            {accountMeta ? (
              <View style={styles.accBadge}>
                <BotAvatar
                  shape={accountMeta.botShape}
                  color={accountMeta.botColor}
                  provider="muse"
                  accountId={accountMeta.accountId}
                  avatarStyle={accountMeta.botAvatarStyle}
                  size={13}
                  animated={false}
                />
                <Text style={styles.accBadgeText} numberOfLines={1}>{accountMeta.accountName}</Text>
              </View>
            ) : null}
            {displayKicker || entry.category ? (
              <Text numberOfLines={1} style={[styles.kickerText, { color: accentColor }]}>
                {[displayKicker, entry.category].filter(Boolean).join(' · ')}
              </Text>
            ) : null}
            {timeText ? (
              <Text style={styles.timeText} numberOfLines={1}>{timeText}</Text>
            ) : null}
          </View>
          <Text numberOfLines={3} style={styles.title}>{displayTitle}</Text>
        </View>
      </View>

      {/* Body summary */}
      {displaySummary ? (
        <Text numberOfLines={6} style={styles.summary}>{displaySummary}</Text>
      ) : null}

      {/* X/Twitter-style inline translation toggle for English feed items */}
      {translatable ? (
        <View style={styles.translateRow}>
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
        </View>
      ) : null}

      {/* Images (single hero or horizontal carousel) */}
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
              onPreview={onPreviewImage ? uri => onPreviewImage(uri, displayTitle) : undefined}
            />
          ))}
        </ScrollView>
      ) : null}

      {/* Interactive footer */}
      <View style={styles.footerRow}>
        <View style={styles.footerLeft}>
          {onToggleReaction ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                void Haptics.selectionAsync?.().catch(() => undefined);
                onToggleReaction(loved ? null : 'love');
              }}
              style={({ pressed }) => [
                styles.tinyBtn,
                loved && styles.tinyBtnLoved,
                pressed && styles.pressed,
              ]}
            >
              <Text style={[styles.tinyBtnText, loved && styles.tinyBtnTextLoved]}>
                {loved ? t('已赞') : t('大爱')}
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
              style={({ pressed }) => [styles.tinyBtn, pressed && styles.pressed]}
            >
              <Text style={styles.tinyBtnText}>{t('原文')}</Text>
            </Pressable>
          ) : null}
          {entry.widgetHtml && onOpenWidget ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                void Haptics.selectionAsync?.().catch(() => undefined);
                onOpenWidget(entry.widgetHtml!, displayTitle);
              }}
              style={({ pressed }) => [styles.tinyBtn, pressed && styles.pressed]}
            >
              <Text style={styles.tinyBtnText}>{t('查看图表')}</Text>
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
            <Text style={styles.primaryPillText}>
              {entry.isIdea ? t('立即开始') : t('讨论')}
            </Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const useStyles = themedStyles(({ C, INK, atmosphere }) => ({
  pressed: { opacity: 0.72 },
  card: {
    padding: 13,
    borderRadius: 18,
    gap: 8,
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.cardRaised,
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.line,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  iconCircle: {
    width: 30,
    height: 30,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
    flexShrink: 0,
  },
  emojiText: { fontSize: 14 },
  headerCopy: { flex: 1, minWidth: 0, gap: 4 },
  metaTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  accBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 999,
    backgroundColor: C.field,
  },
  accBadgeText: { color: C.text2, fontSize: 10.5, fontWeight: '600', maxWidth: 100 },
  kickerText: { fontSize: 11, fontWeight: '700', flexShrink: 1 },
  timeText: { color: INK.meta, fontSize: 11, marginLeft: 'auto' },
  title: { color: C.text, fontSize: 14.5, fontWeight: '700', lineHeight: 20 },
  summary: { color: C.text2, fontSize: 13, lineHeight: 19.5 },
  translateRow: {
    flexDirection: 'row',
    alignItems: 'center',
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
    fontSize: 12,
    fontWeight: '600',
  },
  translateHint: {
    color: INK.meta,
    fontWeight: '500',
  },
  heroImgWrap: {
    width: '100%',
    height: 184,
    borderRadius: 13,
    overflow: 'hidden',
    backgroundColor: C.field,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: C.line,
  },
  carouselRow: { gap: 8, paddingVertical: 1 },
  carouselImgWrap: {
    width: 224,
    height: 152,
    borderRadius: 13,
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
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginTop: 2,
  },
  footerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
    flex: 1,
  },
  tinyBtn: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: C.field,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: C.line,
  },
  tinyBtnLoved: {
    backgroundColor: '#ec489920',
    borderColor: '#ec489960',
  },
  tinyBtnText: { color: C.text2, fontSize: 11.5, fontWeight: '600' },
  tinyBtnTextLoved: { color: '#ec4899' },
  primaryPillBtn: {
    paddingHorizontal: 11,
    paddingVertical: 5.5,
    borderRadius: 999,
    backgroundColor: C.paper,
  },
  primaryPillText: { color: INK.onPaper, fontSize: 11.5, fontWeight: '700' },
}), false);
