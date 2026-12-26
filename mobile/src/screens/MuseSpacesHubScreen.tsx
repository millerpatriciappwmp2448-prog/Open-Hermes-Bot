import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Image,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as SecureStore from 'expo-secure-store';
import { openSmartUrl } from '../smartBrowser';
import { setDraftText } from '../drafts';
import * as Haptics from 'expo-haptics';
import { Page } from '../components/Page';
import { getCachedMuseLiveAvatarAsset } from '../components/MuseLiveAvatar';
import { MuseFeedCard } from '../components/MuseFeedCard';
import { MuseDocumentViewerModal } from '../components/MuseRichCards';
import { MuseSpaceWebModal, resolveMuseSpaceWebUrl } from '../components/MuseSpaceWebModal';
import {
  ChevronIcon,
  CloseIcon,
  FileIcon,
  GridIcon,
  MonitorIcon,
  RefreshIcon,
  SparklesIcon,
} from '../components/Icons';
import { t, useTranslation } from '../i18n';
import { useAppNavigation } from '../nav';
import { useStore } from '../store';
import { themedStyles } from '../theme';
import {
  deleteMuseFeedUnit,
  fetchMuseSpaceHtml,
  fetchMuseSpaceMediaUri,
  isMuseHtmlWebApp,
  listMuseFeed,
  listMuseSpaces,
  listMuseWebArtifacts,
  listMuseWorkspaceFiles,
  reactMuseFeedUnit,
  readMuseWorkspaceFile,
  type MuseFeedItem,
  type MuseSpaceSummary,
  type MuseWorkspaceFile,
} from '../museNative';
import { listMuseSharedPeerSpaces, type MuseSharedPeerSpace } from '../museConnections';

const SPACES_CACHE_KEY = 'hermes.mobile.muse-spaces-cache.v2';
const FEED_CACHE_KEY = 'hermes.mobile.muse-feed-cache.v1';
const MAX_CACHED_SPACES = 40;
const MAX_CACHED_FEED = 36;
let memorySpacesCache: AggregatedSpaceCard[] = [];
let memorySyncedAccountIds = new Set<string>();
let memoryFeedCache: AggregatedFeedCard[] = [];

type MuseAccountEntry = {
  accountId: string;
  botId: string;
  threadId: string;
  name: string;
  color: string;
  shape: any;
  avatarStyle?: any;
};

type AggregatedSpaceCard = {
  key: string;
  kind: 'space' | 'shared_space' | 'web_artifact';
  title: string;
  subtitle?: string;
  accountId: string;
  accountName: string;
  threadId: string;
  botColor: string;
  botShape: any;
  botAvatarStyle?: any;
  slug?: string;
  spaceId?: string;
  hostMuse?: string;
  sessionId?: string;
  path?: string;
  url?: string;
  imageUrl?: string;
  previewImageUrl?: string;
  iconUrl?: string;
  constructionStatus?: string;
  runtime?: string;
  hasServerActions?: boolean;
  htmlContent?: string;
  modifiedAtMs?: number;
};

type AggregatedFeedCard = {
  key: string;
  accountId: string;
  accountName: string;
  threadId: string;
  botColor: string;
  botShape: any;
  botAvatarStyle?: any;
  entry: MuseFeedItem;
};

export function isWebOrSpaceArtifact(file: MuseWorkspaceFile): boolean {
  return isMuseHtmlWebApp(file);
}

export function isExplicitSpaceChatCard(art: { cardType?: string } | null | undefined): boolean {
  return (
    art?.cardType === 'space_proposal'
    || art?.cardType === 'space_build_completed'
    || art?.cardType === 'shared_space'
    || art?.cardType === 'shared_game'
  );
}

function formatSpaceRelativeTime(ms?: number): string {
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

const MiniAccountAvatar = memo(function MiniAccountAvatar({
  accountId,
  color,
  size = 13,
}: {
  accountId: string;
  color?: string;
  size?: number;
}) {
  const posterUri = getCachedMuseLiveAvatarAsset(accountId)?.posterUri;
  if (posterUri) {
    return (
      <Image
        source={{ uri: posterUri }}
        style={{ width: size, height: size, borderRadius: size / 2 }}
        resizeMode="cover"
      />
    );
  }
  return (
    <View
      style={{
        width: Math.max(8, size - 3),
        height: Math.max(8, size - 3),
        borderRadius: size / 2,
        backgroundColor: color || '#2563eb',
      }}
    />
  );
});

const SpaceCardThumb = memo(function SpaceCardThumb({
  accountId,
  rawUrl,
  slug,
  hostMuse,
  spaceId,
  title,
  url,
  mode = 'cover',
}: {
  accountId: string;
  rawUrl?: string;
  slug?: string;
  hostMuse?: string;
  spaceId?: string;
  title?: string;
  url?: string;
  mode?: 'cover' | 'icon';
}) {
  const { styles, C } = useStyles();
  const clean = String(rawUrl || '').trim();
  const isGlyph = mode === 'icon' && /^\/api\/spaces\/icons\/[A-Za-z0-9][A-Za-z0-9_-]{0,127}\.png(\?|$)/i.test(clean);
  const isDirect = /^(https?:\/\/|data:image\/)/i.test(clean)
    && !/\.metaaivm\.com\//i.test(clean)
    && !/\/api\/session\/fileserver-read/i.test(clean);
  const [uri, setUri] = useState<string | null>(isDirect ? clean : null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
    if (isDirect) { setUri(clean); return; }
    if (!accountId || (!clean && !slug && !hostMuse && !spaceId && !title)) {
      setUri(null);
      return;
    }
    let alive = true;
    void fetchMuseSpaceMediaUri(accountId, {
      rawUrl: clean || undefined,
      slug,
      hostMuse,
      spaceId,
      title,
      url,
      kind: mode,
    })
      .then(res => { if (alive) setUri(res); })
      .catch(() => { if (alive) setUri(null); });
    return () => { alive = false; };
  }, [accountId, clean, hostMuse, isDirect, mode, slug, spaceId, title, url]);

  if (!uri || failed) return null;
  return (
    <Image
      source={{ uri }}
      style={[mode === 'icon' ? styles.spaceGlyphImg : styles.spaceThumbImg, isGlyph ? { tintColor: C.text } : null]}
      resizeMode={mode === 'icon' ? 'contain' : 'cover'}
      onError={() => setFailed(true)}
    />
  );
});

const VisualSpaceCard = memo(function VisualSpaceCard({
  item,
  synced,
  onOpen,
}: {
  item: AggregatedSpaceCard;
  synced?: boolean;
  onOpen: (item: AggregatedSpaceCard) => void;
}) {
  const { styles } = useStyles();
  const isShared = item.kind === 'shared_space';
  const isBuilding = /^(building|constructing|creating|in[_\s-]?progress|running|queued)$/i.test(
    String(item.constructionStatus || '').trim(),
  );
  const relTime = formatSpaceRelativeTime(item.modifiedAtMs);
  const previewRaw = item.previewImageUrl || item.imageUrl;
  const glyphRaw = item.iconUrl && item.iconUrl !== previewRaw ? item.iconUrl : undefined;
  const shouldFetchCover = Boolean(previewRaw) || !synced || isShared;
  const shouldFetchIcon = Boolean(glyphRaw) || !synced || isShared;
  const typeText = isBuilding ? t('构建中') : isShared ? t('共享') : t('空间');
  const detailLine = relTime ? `${typeText} · ${relTime}` : typeText;
  return (
    <Pressable
      onPress={() => onOpen(item)}
      style={({ pressed }) => [styles.visualSpaceCard, pressed && styles.pressed]}
    >
      <View style={[styles.visualPreviewBox, { backgroundColor: isShared ? '#8b5cf618' : '#2563eb14' }]}>
        <View style={styles.visualPlaceholderCenter}>
          {isShared ? (
            <SparklesIcon size={26} color="#8b5cf6" />
          ) : (
            <GridIcon size={26} color="#2563eb" />
          )}
        </View>
        {shouldFetchCover && (previewRaw || item.slug || item.hostMuse || item.spaceId) ? (
          <SpaceCardThumb
            accountId={item.accountId}
            rawUrl={previewRaw}
            slug={item.slug}
            hostMuse={item.hostMuse}
            spaceId={item.spaceId}
            title={item.title}
            url={item.url}
            mode="cover"
          />
        ) : null}
        <View style={styles.visualAccountPill}>
          <MiniAccountAvatar accountId={item.accountId} color={item.botColor} size={12} />
          <Text style={styles.visualAccountPillText} numberOfLines={1}>{item.accountName}</Text>
        </View>
      </View>
      <View style={styles.visualSpaceFooter}>
        <View style={[styles.visualGlyphBox, !glyphRaw && { backgroundColor: isShared ? '#8b5cf618' : '#2563eb16' }]}>
          {shouldFetchIcon && (glyphRaw || item.slug || item.hostMuse || item.spaceId) ? (
            <SpaceCardThumb
              accountId={item.accountId}
              rawUrl={glyphRaw}
              slug={item.slug}
              hostMuse={item.hostMuse}
              spaceId={item.spaceId}
              title={item.title}
              url={item.url}
              mode="icon"
            />
          ) : isShared ? (
            <SparklesIcon size={15} color="#8b5cf6" />
          ) : (
            <GridIcon size={15} color="#2563eb" />
          )}
        </View>
        <View style={styles.visualSpaceCopy}>
          <Text style={styles.visualSpaceTitle} numberOfLines={1}>{item.title}</Text>
          <Text style={[styles.visualSpaceSub, isBuilding && { color: '#f59e0b' }]} numberOfLines={1}>
            {detailLine}
          </Text>
        </View>
      </View>
    </Pressable>
  );
});

const SpaceItemCard = memo(function SpaceItemCard({
  item,
  onOpen,
}: {
  item: AggregatedSpaceCard;
  onOpen: (item: AggregatedSpaceCard) => void;
}) {
  const { styles, INK } = useStyles();
  const isWeb = item.kind === 'web_artifact';
  const isShared = item.kind === 'shared_space';
  return (
    <Pressable
      onPress={() => onOpen(item)}
      style={({ pressed }) => [styles.itemCard, pressed && styles.pressed]}
    >
      <View style={[styles.iconBox, { backgroundColor: isWeb ? '#0ea5e918' : isShared ? '#8b5cf618' : '#2563eb18' }]}>
        {isWeb ? (
          <MonitorIcon size={18} color="#0ea5e9" />
        ) : isShared ? (
          <SparklesIcon size={18} color="#8b5cf6" />
        ) : (
          <GridIcon size={18} color="#2563eb" />
        )}
      </View>
      <View style={styles.itemCopy}>
        <Text style={styles.itemTitle} numberOfLines={1}>{item.title}</Text>
        <View style={styles.itemMetaRow}>
          <View style={styles.accBadge}>
            <MiniAccountAvatar accountId={item.accountId} color={item.botColor} size={13} />
            <Text style={styles.accBadgeText} numberOfLines={1}>{item.accountName}</Text>
          </View>
          <Text style={styles.kindTag}>
            {isWeb ? t('网页') : isShared ? t('共享') : t('空间')}
          </Text>
        </View>
        {item.subtitle ? (
          <Text style={styles.itemSub} numberOfLines={1}>{item.subtitle}</Text>
        ) : null}
      </View>
      <ChevronIcon size={14} color={INK.meta} />
    </Pressable>
  );
});

function compactSpaceForCache(item: AggregatedSpaceCard): AggregatedSpaceCard {
  const { htmlContent: _drop, ...rest } = item;
  return rest;
}

function compactFeedForCache(item: AggregatedFeedCard): AggregatedFeedCard {
  const { widgetHtml: _w, bodyMd: _b, ...entryRest } = item.entry;
  return {
    ...item,
    entry: {
      ...entryRest,
      ...(entryRest.summary ? { summary: entryRest.summary.slice(0, 260) } : {}),
    },
  };
}

function isHiddenOrInternalSpaceEntry(name: string): boolean {
  const clean = String(name || '').trim().toLowerCase();
  if (!clean) return true;
  if (clean.startsWith('.')) return true;
  return clean === 'audits' || clean === 'node_modules' || clean === 'dist' || clean === 'build' || clean === 'tmp';
}

async function readSpacesCache(): Promise<AggregatedSpaceCard[]> {
  if (memorySpacesCache.length > 0) return memorySpacesCache;
  if (Platform.OS === 'web') return [];
  try {
    const raw = await SecureStore.getItemAsync?.(SPACES_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const clean = parsed.filter((row: any) =>
      row && typeof row === 'object' && row.key && row.accountId && row.title && !isHiddenOrInternalSpaceEntry(row.title)
    ) as AggregatedSpaceCard[];
    memorySpacesCache = clean;
    return clean;
  } catch {
    return [];
  }
}

async function writeSpacesCache(items: AggregatedSpaceCard[]): Promise<void> {
  const compact = items.slice(0, MAX_CACHED_SPACES).map(compactSpaceForCache);
  memorySpacesCache = compact;
  if (Platform.OS === 'web') return;
  try {
    if (compact.length === 0) {
      await SecureStore.deleteItemAsync?.(SPACES_CACHE_KEY);
      return;
    }
    let slice = compact;
    let json = JSON.stringify(slice);
    while (json.length > 24000 && slice.length > 1) {
      slice = slice.slice(0, Math.max(1, Math.floor(slice.length * 0.75)));
      json = JSON.stringify(slice);
    }
    if (json.length <= 24000) {
      await SecureStore.setItemAsync?.(SPACES_CACHE_KEY, json);
    }
  } catch {
    // Ignore cache write errors; live fetch still works.
  }
}

export function invalidateMuseSpacesHubCache(opts?: {
  accountId?: string;
  slug?: string;
  remove?: boolean;
  nextTitle?: string;
}): void {
  if (opts?.accountId && opts?.slug) {
    const targetSlug = opts.slug.trim().toLowerCase();
    if (opts.remove) {
      memorySpacesCache = memorySpacesCache.filter(
        row => !(row.accountId === opts.accountId && (row.slug || '').trim().toLowerCase() === targetSlug),
      );
    } else if (opts.nextTitle) {
      memorySpacesCache = memorySpacesCache.map(row =>
        row.accountId === opts.accountId && (row.slug || '').trim().toLowerCase() === targetSlug
          ? { ...row, title: opts.nextTitle! }
          : row,
      );
    }
  } else {
    memorySpacesCache = [];
    memorySyncedAccountIds.clear();
  }
  void writeSpacesCache(memorySpacesCache);
}

async function readFeedCache(): Promise<AggregatedFeedCard[]> {
  if (memoryFeedCache.length > 0) return memoryFeedCache;
  if (Platform.OS === 'web') return [];
  try {
    const raw = await SecureStore.getItemAsync?.(FEED_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const clean = parsed.filter((row: any) => row && typeof row === 'object' && row.key && row.accountId && row.entry?.id) as AggregatedFeedCard[];
    memoryFeedCache = clean;
    return clean;
  } catch {
    return [];
  }
}

async function writeFeedCache(items: AggregatedFeedCard[]): Promise<void> {
  const compact = items.slice(0, MAX_CACHED_FEED).map(compactFeedForCache);
  memoryFeedCache = compact;
  if (Platform.OS === 'web') return;
  try {
    const json = JSON.stringify(compact);
    if (json.length <= 28000) {
      await SecureStore.setItemAsync?.(FEED_CACHE_KEY, json);
    }
  } catch {
    // Ignore cache write errors; live fetch still works.
  }
}

export function MuseSpacesHubScreen() {
  useTranslation();
  const { styles, C, INK } = useStyles();
  const insets = useSafeAreaInsets();
  const navigation = useAppNavigation();
  const { bots, threads, messages } = useStore();

  const museAccounts = useMemo<MuseAccountEntry[]>(() => {
    const byAcc = new Map<string, MuseAccountEntry>();
    for (const bot of bots) {
      const nb = bot.nativeBinding;
      if (nb?.provider !== 'muse' || !nb.accountId || byAcc.has(nb.accountId)) continue;
      const th = threads.find(row => row.kind === 'bot' && row.botId === bot.id);
      byAcc.set(nb.accountId, {
        accountId: nb.accountId,
        botId: bot.id,
        threadId: th?.id || `bot:${bot.id}`,
        name: bot.name || nb.accountName || nb.accountEmail || 'Muse',
        color: bot.color || '#2563eb',
        shape: bot.shape,
        avatarStyle: bot.avatarStyle || nb.avatarStyle || 'muse-live',
      });
    }
    return Array.from(byAcc.values());
  }, [bots, threads]);

  const museAccountsRef = useRef<MuseAccountEntry[]>(museAccounts);
  museAccountsRef.current = museAccounts;
  const museAccountKey = useMemo(
    () => museAccounts.map(a => a.accountId).sort().join('|'),
    [museAccounts],
  );
  const autoLoadedKeyRef = useRef('');

  const [selectedAccountId, setSelectedAccountId] = useState<string>('all');
  const [filterKind, setFilterKind] = useState<'all' | 'space' | 'web_artifact' | 'feed'>('all');
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [remoteItems, setRemoteItems] = useState<AggregatedSpaceCard[]>(() =>
    memorySpacesCache.filter(row => !isHiddenOrInternalSpaceEntry(row.title)),
  );
  const [syncedAccountIds, setSyncedAccountIds] = useState<string[]>(() => Array.from(memorySyncedAccountIds));
  const [feedItems, setFeedItems] = useState<AggregatedFeedCard[]>(() => memoryFeedCache);
  const [feedLoading, setFeedLoading] = useState(false);
  const [feedLoadedOnce, setFeedLoadedOnce] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [previewImage, setPreviewImage] = useState<{ uri: string; title: string } | null>(null);
  const loadGenRef = useRef(0);
  const feedGenRef = useRef(0);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      loadGenRef.current += 1;
      feedGenRef.current += 1;
    };
  }, []);
  const [spaceWeb, setSpaceWeb] = useState<{
    visible: boolean;
    title: string;
    accountId: string;
    url: string;
    slug?: string;
    hostMuse?: string;
    spaceId?: string;
    isShared?: boolean;
    runtime?: string;
    hasServerActions?: boolean;
  }>({ visible: false, title: '', accountId: '', url: '' });
  const [viewer, setViewer] = useState<{
    visible: boolean;
    title: string;
    loading: boolean;
    text?: string;
    extBadge?: string;
    error?: string;
    url?: string;
    accountId?: string;
    spaceTarget?: { slug?: string; hostMuse?: string; spaceId?: string };
  }>({ visible: false, title: '', loading: false });

  // Only include explicit Muse space cards from chat (never transient web links / html previews)
  const localChatItems = useMemo<AggregatedSpaceCard[]>(() => {
    const out: AggregatedSpaceCard[] = [];
    const seen = new Set<string>();
    for (const acc of museAccounts) {
      const rows = messages[acc.threadId] || [];
      for (let i = rows.length - 1; i >= 0; i -= 1) {
        const msg = rows[i];
        const arts = Array.isArray(msg.artifacts) ? msg.artifacts : [];
        for (const art of arts) {
          if (!isExplicitSpaceChatCard(art)) continue;
          const cd = art.cardData && typeof art.cardData === 'object' ? art.cardData : {};
          const slug = typeof cd.slug === 'string' && cd.slug ? cd.slug : undefined;
          const spaceId = typeof cd.spaceId === 'string' && cd.spaceId ? cd.spaceId : undefined;
          const hostMuse = typeof cd.hostMuse === 'string' && cd.hostMuse ? cd.hostMuse : undefined;
          const dedup = `${acc.accountId}:${slug || art.path || art.url || art.name}`;
          if (seen.has(dedup)) continue;
          seen.add(dedup);
          out.push({
            key: `chat:${acc.accountId}:${art.id || dedup}`,
            kind: art.cardType === 'shared_space' || art.cardType === 'shared_game' ? 'shared_space' : 'space',
            title: art.name || t('Muse 空间'),
            subtitle: (typeof cd.description === 'string' && cd.description) || art.subtitle || slug || art.path || art.url,
            accountId: acc.accountId,
            accountName: acc.name,
            threadId: acc.threadId,
            botColor: acc.color,
            botShape: acc.shape,
            botAvatarStyle: acc.avatarStyle,
            slug,
            spaceId,
            hostMuse,
            path: art.path || (typeof cd.indexPath === 'string' ? cd.indexPath : undefined),
            url: art.url,
            imageUrl: art.imageUrl,
            previewImageUrl: typeof cd.previewImageUrl === 'string' ? cd.previewImageUrl : art.imageUrl,
            iconUrl: typeof cd.iconUrl === 'string' ? cd.iconUrl : undefined,
            constructionStatus: typeof cd.state === 'string' ? cd.state : undefined,
            htmlContent: art.htmlContent,
            modifiedAtMs: msg.createdAt,
          });
        }
      }
    }
    return out;
  }, [museAccounts, messages]);

  const loadAllAccounts = useCallback(async (isRefresh = false) => {
    const accounts = museAccountsRef.current;
    if (accounts.length === 0) return;
    const gen = ++loadGenRef.current;
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setErrors([]);

    // Hydrate cached snapshot immediately for instant open
    if (!isRefresh && memorySpacesCache.length === 0) {
      const cached = await readSpacesCache();
      if (loadGenRef.current !== gen) return;
      if (cached.length > 0) setRemoteItems(cached);
    }

    const byAccount = new Map<string, AggregatedSpaceCard[]>();
    const syncedSet = new Set<string>(memorySyncedAccountIds);
    const seedItems = memorySpacesCache.length > 0 ? memorySpacesCache.filter(r => !isHiddenOrInternalSpaceEntry(r.title)) : [];
    for (const row of seedItems) {
      const list = byAccount.get(row.accountId) || [];
      list.push(row);
      byAccount.set(row.accountId, list);
    }
    const errList: string[] = [];

    let flushTimer: ReturnType<typeof setTimeout> | null = null;
    const commitFlush = () => {
      if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; }
      if (!mountedRef.current || loadGenRef.current !== gen) return;
      const merged: AggregatedSpaceCard[] = [];
      for (const acc of accounts) {
        const rows = byAccount.get(acc.accountId);
        if (rows) merged.push(...rows);
      }
      memorySyncedAccountIds = new Set(syncedSet);
      setRemoteItems(merged);
      setSyncedAccountIds(Array.from(syncedSet));
    };
    const flush = () => {
      if (flushTimer) return;
      flushTimer = setTimeout(commitFlush, 120);
    };

    // Match MuseGatewayPool's warm cap (2) so 6+ accounts never trigger simultaneous Noise handshakes / OOM spikes
    const CONCURRENCY = Math.min(2, accounts.length);
    let nextIndex = 0;
    const worker = async () => {
      while (mountedRef.current && loadGenRef.current === gen) {
        const idx = nextIndex++;
        if (idx >= accounts.length) break;
        const acc = accounts[idx];
        try {
          // Two-phase progressive fetch: flush official Spaces + peer shared spaces IMMEDIATELY
          // before starting web-artifact / fallback legacy directory scans.
          const [spacesRes, sharedRes] = await Promise.allSettled([
            listMuseSpaces(acc.accountId),
            listMuseSharedPeerSpaces(acc.accountId),
          ]);
          const accItems: AggregatedSpaceCard[] = [];

          if (spacesRes.status === 'fulfilled' && Array.isArray(spacesRes.value)) {
            syncedSet.add(acc.accountId);
            for (const sp of spacesRes.value as MuseSpaceSummary[]) {
              accItems.push({
                key: `sp:${acc.accountId}:${sp.slug || sp.id || sp.name}`,
                kind: sp.isShared ? 'shared_space' : 'space',
                title: sp.name || sp.slug || t('Muse 空间'),
                subtitle: sp.description || sp.slug,
                accountId: acc.accountId,
                accountName: acc.name,
                threadId: acc.threadId,
                botColor: acc.color,
                botShape: acc.shape,
                botAvatarStyle: acc.avatarStyle,
                slug: sp.slug,
                spaceId: sp.spaceId,
                hostMuse: sp.hostMuse,
                sessionId: sp.sessionId,
                path: sp.indexPath,
                url: sp.url,
                imageUrl: sp.imageUrl,
                previewImageUrl: sp.previewImageUrl || sp.imageUrl,
                iconUrl: sp.iconUrl,
                constructionStatus: sp.constructionStatus,
                runtime: sp.runtime,
                hasServerActions: sp.hasServerActions,
                modifiedAtMs: sp.updatedAtMs,
              });
            }
          }

          if (sharedRes.status === 'fulfilled' && Array.isArray(sharedRes.value)) {
            for (const sp of sharedRes.value as MuseSharedPeerSpace[]) {
              accItems.push({
                key: `shared:${acc.accountId}:${sp.hostMuse}:${sp.spaceId || sp.slug}`,
                kind: 'shared_space',
                title: sp.spaceName || sp.slug,
                subtitle: sp.memberCount
                  ? t('共享空间 · {0} 位协作者', { 0: String(sp.memberCount) })
                  : t('与我共享的空间'),
                accountId: acc.accountId,
                accountName: acc.name,
                threadId: acc.threadId,
                botColor: acc.color,
                botShape: acc.shape,
                botAvatarStyle: acc.avatarStyle,
                slug: sp.slug,
                spaceId: sp.spaceId,
                hostMuse: sp.hostMuse,
                modifiedAtMs: sp.sharedAtMs,
              });
            }
          }

          // Stream primary Space cards to the UI right away
          byAccount.set(acc.accountId, accItems.slice());
          flush();

          // Phase 2: fetch web artifacts after Phase 1 settles, and only probe legacy dirs if spaces.list failed/empty.
          const needLegacyDir = !(spacesRes.status === 'fulfilled' && Array.isArray(spacesRes.value) && spacesRes.value.length > 0);
          const [artifactsRes, tsSpacesDirRes, spacesDirRes] = await Promise.allSettled([
            listMuseWebArtifacts(acc.accountId),
            needLegacyDir ? listMuseWorkspaceFiles(acc.accountId, 'workspace/ts-spaces') : Promise.resolve([]),
            needLegacyDir ? listMuseWorkspaceFiles(acc.accountId, 'workspace/spaces') : Promise.resolve([]),
          ]);

          for (const dirRes of [tsSpacesDirRes, spacesDirRes]) {
            if (dirRes.status !== 'fulfilled' || !Array.isArray(dirRes.value)) continue;
            for (const entry of dirRes.value) {
              if (isHiddenOrInternalSpaceEntry(entry.name)) continue;
              if (!entry.isDir && !isWebOrSpaceArtifact(entry)) continue;
              const slugGuess = entry.name.replace(/\.[^.]+$/, '');
              if (isHiddenOrInternalSpaceEntry(slugGuess)) continue;
              accItems.push({
                key: `spdir:${acc.accountId}:${entry.path}`,
                kind: entry.isDir ? 'space' : 'web_artifact',
                title: entry.name,
                subtitle: entry.path,
                accountId: acc.accountId,
                accountName: acc.name,
                threadId: acc.threadId,
                botColor: acc.color,
                botShape: acc.shape,
                botAvatarStyle: acc.avatarStyle,
                slug: entry.isDir ? slugGuess : undefined,
                path: entry.isDir ? `${entry.path.replace(/\/+$/, '')}/index.html` : entry.path,
                modifiedAtMs: entry.modifiedAtMs,
              });
            }
          }

          if (artifactsRes.status === 'fulfilled' && Array.isArray(artifactsRes.value)) {
            for (const file of artifactsRes.value) {
              if (!isWebOrSpaceArtifact(file)) continue;
              accItems.push({
                key: `art:${acc.accountId}:${file.path}`,
                kind: 'web_artifact',
                title: file.name || file.path,
                subtitle: file.path,
                accountId: acc.accountId,
                accountName: acc.name,
                threadId: acc.threadId,
                botColor: acc.color,
                botShape: acc.shape,
                botAvatarStyle: acc.avatarStyle,
                path: file.path,
                url: file.url,
                modifiedAtMs: file.modifiedAtMs,
              });
            }
          }

          byAccount.set(acc.accountId, accItems);
          flush();
        } catch (err) {
          errList.push(`${acc.name}: ${err instanceof Error ? err.message : t('同步失败')}`);
        }
      }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
    if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; }

    if (!mountedRef.current || loadGenRef.current !== gen) return;
    const finalItems: AggregatedSpaceCard[] = [];
    for (const acc of accounts) {
      const rows = byAccount.get(acc.accountId);
      if (rows) finalItems.push(...rows);
    }
    memorySyncedAccountIds = new Set(syncedSet);
    setRemoteItems(finalItems);
    setSyncedAccountIds(Array.from(syncedSet));
    void writeSpacesCache(finalItems);
    setErrors(errList);
    setLoading(false);
    setRefreshing(false);
  }, []);

  const loadAllFeeds = useCallback(async (isRefresh = false) => {
    const accounts = museAccountsRef.current;
    if (accounts.length === 0) return;
    const gen = ++feedGenRef.current;
    if (isRefresh) setRefreshing(true);
    else setFeedLoading(true);
    setErrors([]);

    if (!isRefresh && memoryFeedCache.length === 0) {
      const cached = await readFeedCache();
      if (!mountedRef.current || feedGenRef.current !== gen) return;
      if (cached.length > 0) setFeedItems(cached);
    }

    // Prioritize currently selected account first so its feed appears immediately
    const orderedAccounts = selectedAccountId !== 'all'
      ? [
          ...accounts.filter(a => a.accountId === selectedAccountId),
          ...accounts.filter(a => a.accountId !== selectedAccountId),
        ]
      : accounts;

    const byAccount = new Map<string, AggregatedFeedCard[]>();
    for (const row of memoryFeedCache) {
      const list = byAccount.get(row.accountId) || [];
      list.push(row);
      byAccount.set(row.accountId, list);
    }
    const errList: string[] = [];

    const flushFeed = () => {
      if (!mountedRef.current || feedGenRef.current !== gen) return;
      const merged: AggregatedFeedCard[] = [];
      for (const acc of accounts) {
        const rows = byAccount.get(acc.accountId);
        if (rows) merged.push(...rows);
      }
      merged.sort((a, b) => (b.entry.createdAtMs || 0) - (a.entry.createdAtMs || 0));
      setFeedItems(merged);
    };

    const CONCURRENCY = Math.min(2, orderedAccounts.length);
    let nextIndex = 0;
    const worker = async () => {
      while (mountedRef.current && feedGenRef.current === gen) {
        const idx = nextIndex++;
        if (idx >= orderedAccounts.length) break;
        const acc = orderedAccounts[idx];
        try {
          const rows = await listMuseFeed(acc.accountId, undefined, { primaryOnly: true });
          const accCards: AggregatedFeedCard[] = rows.map(entry => ({
            key: `feed:${acc.accountId}:${entry.id}`,
            accountId: acc.accountId,
            accountName: acc.name,
            threadId: acc.threadId,
            botColor: acc.color,
            botShape: acc.shape,
            botAvatarStyle: acc.avatarStyle,
            entry,
          }));
          byAccount.set(acc.accountId, accCards);
          flushFeed();
        } catch (err) {
          errList.push(`${acc.name}: ${err instanceof Error ? err.message : t('同步失败')}`);
        }
      }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));

    if (!mountedRef.current || feedGenRef.current !== gen) return;
    const finalFeed: AggregatedFeedCard[] = [];
    for (const acc of accounts) {
      const rows = byAccount.get(acc.accountId);
      if (rows) finalFeed.push(...rows);
    }
    finalFeed.sort((a, b) => (b.entry.createdAtMs || 0) - (a.entry.createdAtMs || 0));
    setFeedItems(finalFeed);
    void writeFeedCache(finalFeed);
    setFeedLoadedOnce(true);
    setErrors(errList);
    setFeedLoading(false);
    setRefreshing(false);
  }, [selectedAccountId]);

  useEffect(() => {
    if (!museAccountKey || autoLoadedKeyRef.current === museAccountKey) return;
    autoLoadedKeyRef.current = museAccountKey;
    void loadAllAccounts(false);
  }, [museAccountKey, loadAllAccounts]);

  useEffect(() => {
    if (filterKind === 'feed' && !feedLoadedOnce && !feedLoading) {
      void loadAllFeeds(false);
    }
  }, [filterKind, feedLoadedOnce, feedLoading, loadAllFeeds]);

  const handleRefreshActive = useCallback(() => {
    if (filterKind === 'feed') {
      void loadAllFeeds(true);
    } else {
      void loadAllAccounts(true);
    }
  }, [filterKind, loadAllFeeds, loadAllAccounts]);

  const filteredFeedItems = useMemo(() => {
    const seen = new Set<string>();
    const out: AggregatedFeedCard[] = [];
    for (const item of feedItems) {
      if (selectedAccountId !== 'all' && item.accountId !== selectedAccountId) continue;
      const dedup = `${item.accountId}:${item.entry.id}`;
      if (seen.has(dedup)) continue;
      seen.add(dedup);
      out.push(item);
    }
    return out;
  }, [feedItems, selectedAccountId]);

  const allItems = useMemo(() => {
    const syncedSet = new Set(syncedAccountIds);
    const map = new Map<string, AggregatedSpaceCard>();
    const keyToSlot = new Map<string, string>();
    const keysFor = (item: AggregatedSpaceCard) => {
      const keys: string[] = [];
      const acc = item.accountId;
      if (item.spaceId) keys.push(`${acc}:id:${item.spaceId.toLowerCase()}`);
      if (item.slug) keys.push(`${acc}:slug:${item.slug.toLowerCase()}`);
      if (item.path) keys.push(`${acc}:path:${item.path.toLowerCase()}`);
      if (item.url) keys.push(`${acc}:url:${item.url.toLowerCase()}`);
      if (keys.length === 0) keys.push(`${acc}:title:${(item.title || '').toLowerCase()}`);
      return keys;
    };
    const mergeInto = (item: AggregatedSpaceCard) => {
      const keys = keysFor(item);
      let slot: string | undefined;
      for (const k of keys) {
        const hit = keyToSlot.get(k);
        if (hit) { slot = hit; break; }
      }
      if (!slot) {
        slot = keys[0];
        map.set(slot, item);
        for (const k of keys) keyToSlot.set(k, slot);
        return;
      }
      const prev = map.get(slot)!;
      map.set(slot, {
        ...prev,
        kind: prev.kind === 'shared_space' || item.kind === 'shared_space' ? 'shared_space' : prev.kind,
        hostMuse: prev.hostMuse || item.hostMuse,
        spaceId: prev.spaceId || item.spaceId,
        slug: prev.slug || item.slug,
        url: prev.url || item.url,
        previewImageUrl: prev.previewImageUrl || item.previewImageUrl,
        imageUrl: prev.imageUrl || item.imageUrl,
        iconUrl: prev.iconUrl || item.iconUrl,
        runtime: prev.runtime || item.runtime,
        hasServerActions: prev.hasServerActions ?? item.hasServerActions,
        htmlContent: prev.htmlContent || item.htmlContent,
        modifiedAtMs: Math.max(prev.modifiedAtMs || 0, item.modifiedAtMs || 0) || undefined,
      });
      for (const k of keys) keyToSlot.set(k, slot);
    };
    for (const item of remoteItems) {
      if (isHiddenOrInternalSpaceEntry(item.title)) continue;
      mergeInto(item);
    }
    for (const item of localChatItems) {
      if (isHiddenOrInternalSpaceEntry(item.title)) continue;
      const keys = keysFor(item);
      const existingSlot = keys.map(k => keyToSlot.get(k)).find(Boolean);
      if (existingSlot) {
        const prev = map.get(existingSlot)!;
        if (!prev.htmlContent && item.htmlContent) {
          map.set(existingSlot, { ...prev, htmlContent: item.htmlContent });
        }
        continue;
      }
      // Once an account's live `spaces.list` has synced, never resurrect deleted own-space chat cards.
      if (syncedSet.has(item.accountId) && item.kind !== 'shared_space') {
        continue;
      }
      mergeInto(item);
    }
    return Array.from(map.values()).sort((a, b) => (b.modifiedAtMs || 0) - (a.modifiedAtMs || 0));
  }, [remoteItems, localChatItems, syncedAccountIds]);

  const filteredItems = useMemo(() => {
    const scoped = allItems.filter(item => {
      if (selectedAccountId !== 'all' && item.accountId !== selectedAccountId) return false;
      if (filterKind === 'space' && item.kind === 'web_artifact') return false;
      if (filterKind === 'web_artifact' && item.kind !== 'web_artifact') return false;
      return true;
    });
    if (selectedAccountId !== 'all') return scoped;
    // Across all accounts, collapse a Space shared between multiple owned Muse accounts
    // into a single card — always preferring the owner copy (`kind !== 'shared_space'`).
    const byCanonical = new Map<string, AggregatedSpaceCard>();
    const canonicalKeysFor = (item: AggregatedSpaceCard): string[] => {
      const keys: string[] = [];
      if (item.spaceId) keys.push(`id:${item.spaceId.toLowerCase()}`);
      if (item.hostMuse && item.slug) keys.push(`peer:${item.hostMuse.toLowerCase()}:${item.slug.toLowerCase()}`);
      if (item.slug && item.kind !== 'web_artifact') keys.push(`slug:${item.slug.toLowerCase()}`);
      if (item.kind !== 'web_artifact' && item.title) {
        const normTitle = item.title.trim().toLowerCase();
        if (normTitle.length >= 2) keys.push(`title:${normTitle}`);
      }
      return keys;
    };
    const keyToSlot = new Map<string, string>();
    const isOwned = (item: AggregatedSpaceCard) => item.kind !== 'shared_space';
    for (const item of scoped) {
      if (item.kind === 'web_artifact') {
        byCanonical.set(item.key, item);
        continue;
      }
      const cKeys = canonicalKeysFor(item);
      let existingSlot: string | undefined;
      for (const k of cKeys) {
        const found = keyToSlot.get(k);
        if (found) { existingSlot = found; break; }
      }
      if (!existingSlot) {
        const slot = cKeys[0] || item.key;
        byCanonical.set(slot, item);
        for (const k of cKeys) keyToSlot.set(k, slot);
      } else {
        const prev = byCanonical.get(existingSlot)!;
        // Prefer the owner copy over a shared duplicate; among shared copies prefer the one with hostMuse+spaceId.
        // NEVER copy hostMuse/spaceId/url from a different account onto winner, or the WebView will open
        // account B's peer-space URL with account A's cookies ("This Space is not shared with you").
        const prevScore = (isOwned(prev) ? 4 : 0) + (prev.hostMuse && prev.spaceId ? 2 : 0) + (prev.url ? 1 : 0);
        const nextScore = (isOwned(item) ? 4 : 0) + (item.hostMuse && item.spaceId ? 2 : 0) + (item.url ? 1 : 0);
        const preferNext = nextScore > prevScore;
        const winner = preferNext ? item : prev;
        const other = preferNext ? prev : item;
        const sameAccount = winner.accountId === other.accountId;
        byCanonical.set(existingSlot, {
          ...winner,
          previewImageUrl: winner.previewImageUrl || other.previewImageUrl,
          imageUrl: winner.imageUrl || other.imageUrl,
          iconUrl: winner.iconUrl || other.iconUrl,
          ...(sameAccount ? {
            url: winner.url || other.url,
            spaceId: winner.spaceId || other.spaceId,
            hostMuse: winner.hostMuse || other.hostMuse,
            runtime: winner.runtime || other.runtime,
            hasServerActions: winner.hasServerActions ?? other.hasServerActions,
          } : {}),
          modifiedAtMs: Math.max(winner.modifiedAtMs || 0, other.modifiedAtMs || 0) || undefined,
        });
        for (const k of cKeys) keyToSlot.set(k, existingSlot);
      }
    }
    return Array.from(byCanonical.values()).sort((a, b) => (b.modifiedAtMs || 0) - (a.modifiedAtMs || 0));
  }, [allItems, selectedAccountId, filterKind]);

  const handleOpenItem = useCallback(async (item: AggregatedSpaceCard) => {
    void Haptics.selectionAsync?.().catch(() => undefined);
    // Open real Muse Spaces directly as live authenticated web apps inside MuseAccountWebView
    // (zero Noise HTML scraping, zero "loading document preview", full CVM/peer-space parity).
    if (item.kind === 'space' || item.kind === 'shared_space') {
      const liveUrl = resolveMuseSpaceWebUrl({
        slug: item.slug,
        hostMuse: item.hostMuse,
        spaceId: item.spaceId,
        url: item.url,
      });
      if (liveUrl) {
        setSpaceWeb({
          visible: true,
          title: item.title,
          accountId: item.accountId,
          url: liveUrl,
          slug: item.slug,
          hostMuse: item.hostMuse,
          spaceId: item.spaceId,
          isShared: item.kind === 'shared_space',
          runtime: item.runtime,
          hasServerActions: item.hasServerActions,
        });
        return;
      }
    }
    const spaceTarget = (item.slug || item.hostMuse || item.spaceId)
      ? { slug: item.slug, hostMuse: item.hostMuse, spaceId: item.spaceId }
      : undefined;
    if (item.htmlContent && item.htmlContent.trim().length > 0) {
      setViewer({
        visible: true,
        title: item.title,
        loading: false,
        text: item.htmlContent,
        extBadge: 'HTML',
        url: item.url,
        accountId: item.accountId,
        spaceTarget,
      });
      return;
    }
    if (item.slug || item.hostMuse) {
      // Load official Muse space bundle via `/spaces/cvm/{slug}/` -> `/spaces/{slug}/export.html` -> `workspace/spaces/{slug}/index.html`
      setViewer({
        visible: true,
        title: item.title,
        loading: true,
        extBadge: 'HTML',
        url: item.url,
        accountId: item.accountId,
        spaceTarget,
      });
      try {
        const res = await fetchMuseSpaceHtml(item.accountId, {
          slug: item.slug,
          hostMuse: item.hostMuse,
          spaceId: item.spaceId,
          indexPath: item.path,
          url: item.url,
        });
        if (res?.html && res.html.trim().length > 0) {
          setViewer({
            visible: true,
            title: item.title,
            loading: false,
            text: res.html,
            extBadge: 'HTML',
            url: item.url,
            accountId: item.accountId,
            spaceTarget,
          });
          return;
        }
      } catch {
        // Fall back to published URL or explicit error inside viewer below.
      }
      if (item.url && /^https?:\/\//i.test(item.url)) {
        setViewer({ visible: false, title: '', loading: false });
        void openSmartUrl(item.url, { preferInAppSafari: true });
        return;
      }
      setViewer({
        visible: true,
        title: item.title,
        loading: false,
        extBadge: 'HTML',
        error: item.kind === 'shared_space'
          ? t('无法打开此共享空间：对方的 Muse 可能已离线，请稍后重试。')
          : t('未能加载该空间页面，请下拉刷新重试或前往对话查看。'),
        url: item.url,
        accountId: item.accountId,
        spaceTarget,
      });
      return;
    }
    if (item.path && /\.(html?|htm|svg|md|markdown|txt|json)$/i.test(item.path)) {
      const ext = (item.path.split('.').pop() || 'HTML').toUpperCase();
      setViewer({ visible: true, title: item.title, loading: true, extBadge: ext, url: item.url });
      try {
        const res = await readMuseWorkspaceFile(item.accountId, item.path);
        const body = res.text || '';
        if (body.trim().length > 0) {
          setViewer({
            visible: true,
            title: item.title,
            loading: false,
            text: body,
            extBadge: ext,
            url: item.url,
          });
          return;
        }
        throw new Error(t('未能加载该空间网页内容（内容为空）。'));
      } catch (err) {
        if (item.url && /^https?:\/\//i.test(item.url)) {
          setViewer({ visible: false, title: '', loading: false });
          void openSmartUrl(item.url, { preferInAppSafari: true });
          return;
        }
        setViewer({
          visible: true,
          title: item.title,
          loading: false,
          extBadge: ext,
          error: err instanceof Error ? err.message : t('无法打开该空间网页。'),
          url: item.url,
        });
      }
      return;
    }
    if (item.url && /^https?:\/\//i.test(item.url)) {
      void openSmartUrl(item.url, { preferInAppSafari: true });
      return;
    }
    navigation.navigate('Chat', { threadId: item.threadId });
  }, [navigation]);

  const spaceGridItems = useMemo(
    () => filteredItems.filter(item => item.kind !== 'web_artifact'),
    [filteredItems],
  );
  const webArtifactItems = useMemo(
    () => filteredItems.filter(item => item.kind === 'web_artifact'),
    [filteredItems],
  );

  type HubListRow =
    | { kind: 'space_pair'; key: string; items: AggregatedSpaceCard[] }
    | { kind: 'web_artifact'; key: string; item: AggregatedSpaceCard }
    | { kind: 'feed'; key: string; item: AggregatedFeedCard };

  const hubRows = useMemo<HubListRow[]>(() => {
    if (museAccounts.length === 0) return [];
    if (filterKind === 'feed') {
      return filteredFeedItems.map(item => ({ kind: 'feed', key: item.key, item }));
    }
    const rows: HubListRow[] = [];
    for (let i = 0; i < spaceGridItems.length; i += 2) {
      const pair = spaceGridItems.slice(i, i + 2);
      rows.push({ kind: 'space_pair', key: `sp-row-${pair.map(p => p.key).join('|')}`, items: pair });
    }
    for (const art of webArtifactItems) {
      rows.push({ kind: 'web_artifact', key: art.key, item: art });
    }
    return rows;
  }, [filterKind, filteredFeedItems, museAccounts.length, spaceGridItems, webArtifactItems]);

  const handleOpenSpaceCallback = useCallback((item: AggregatedSpaceCard) => {
    void handleOpenItem(item);
  }, [handleOpenItem]);

  const syncedAccountSet = useMemo(() => new Set(syncedAccountIds), [syncedAccountIds]);

  const renderHubRow = useCallback(({ item: row }: { item: HubListRow }) => {
    if (row.kind === 'space_pair') {
      return (
        <View style={styles.visualGridRow}>
          {row.items.map(card => (
            <VisualSpaceCard
              key={card.key}
              item={card}
              synced={syncedAccountSet.has(card.accountId)}
              onOpen={handleOpenSpaceCallback}
            />
          ))}
          {row.items.length === 1 ? <View style={styles.visualGridSpacer} /> : null}
        </View>
      );
    }
    if (row.kind === 'web_artifact') {
      return <SpaceItemCard item={row.item} onOpen={handleOpenSpaceCallback} />;
    }
    const feedItem = row.item;
    return (
      <MuseFeedCard
        entry={feedItem.entry}
        accountId={feedItem.accountId}
        accountMeta={{
          accountId: feedItem.accountId,
          accountName: feedItem.accountName,
          botColor: feedItem.botColor,
          botShape: feedItem.botShape,
          botAvatarStyle: feedItem.botAvatarStyle,
        }}
        onToggleReaction={next => {
          setFeedItems(prev =>
            prev.map(r =>
              r.key === feedItem.key
                ? { ...r, entry: { ...r.entry, reaction: next } }
                : r,
            ),
          );
          void reactMuseFeedUnit(feedItem.accountId, feedItem.entry.id, next).catch(() => undefined);
        }}
        onDelete={() => {
          setFeedItems(prev => prev.filter(r => r.key !== feedItem.key));
          void deleteMuseFeedUnit(feedItem.accountId, feedItem.entry.id).catch(() => undefined);
        }}
        onOpenWidget={(html, title) => {
          setViewer({
            visible: true,
            title,
            loading: false,
            text: html,
            extBadge: 'HTML',
          });
        }}
        onPreviewImage={(uri, title) => {
          setPreviewImage({ uri, title });
        }}
        onDiscuss={(entry, displayTitle) => {
          const prompt = entry.isIdea
            ? t('请立即开始处理这条动态建议：「{0}」', { '0': displayTitle })
            : t('请帮我展开解读这条 Muse 动态：「{0}」', { '0': displayTitle });
          setDraftText(feedItem.threadId, prompt);
          navigation.navigate('Chat', { threadId: feedItem.threadId });
        }}
      />
    );
  }, [handleOpenSpaceCallback, navigation, styles.visualGridRow, styles.visualGridSpacer, syncedAccountSet]);

  const listHeader = useMemo(() => {
    if (museAccounts.length === 0) return null;
    return (
      <View style={styles.headerBlock}>
        {/* Account filter pills */}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterRow}>
          <Pressable
            onPress={() => setSelectedAccountId('all')}
            style={[styles.chip, selectedAccountId === 'all' && styles.chipActive]}
          >
            <Text style={[styles.chipText, selectedAccountId === 'all' && styles.chipTextActive]}>
              {t('全部账号')} · {museAccounts.length}
            </Text>
          </Pressable>
          {museAccounts.map(acc => {
            const active = selectedAccountId === acc.accountId;
            return (
              <Pressable
                key={acc.accountId}
                onPress={() => setSelectedAccountId(acc.accountId)}
                style={[styles.chip, active && styles.chipActive]}
              >
                <MiniAccountAvatar accountId={acc.accountId} color={acc.color} size={16} />
                <Text style={[styles.chipText, active && styles.chipTextActive]} numberOfLines={1}>
                  {acc.name}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>

        {/* Category filter */}
        <View style={styles.segRow}>
          {([
            { id: 'all', label: t('全部') },
            { id: 'space', label: t('空间') },
            { id: 'web_artifact', label: t('网页应用') },
            { id: 'feed', label: t('动态') },
          ] as const).map(seg => {
            const active = filterKind === seg.id;
            return (
              <Pressable
                key={seg.id}
                testID={`spaces-hub-tab-${seg.id}`}
                onPress={() => {
                  void Haptics.selectionAsync?.().catch(() => undefined);
                  setFilterKind(seg.id);
                }}
                style={[styles.segBtn, active && styles.segBtnActive]}
              >
                <Text
                  style={[styles.segText, active && styles.segTextActive]}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.85}
                >
                  {seg.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {errors.length > 0 ? (
          <View style={styles.warnCard}>
            <Text style={styles.warnText}>{errors.join(' · ')}</Text>
          </View>
        ) : null}

        {filterKind === 'feed' && feedLoading && filteredFeedItems.length > 0 ? (
          <View style={styles.syncStrip}>
            <ActivityIndicator size="small" color={C.text2} />
            <Text style={styles.syncStripText}>{t('正在后台同步最新动态…')}</Text>
          </View>
        ) : filterKind !== 'feed' && loading && filteredItems.length > 0 ? (
          <View style={styles.syncStrip}>
            <ActivityIndicator size="small" color={C.text2} />
            <Text style={styles.syncStripText}>{t('正在后台同步最新空间…')}</Text>
          </View>
        ) : null}
      </View>
    );
  }, [C.text2, errors, feedLoading, filterKind, filteredFeedItems.length, filteredItems.length, loading, museAccounts, selectedAccountId, styles]);

  const listEmpty = useMemo(() => {
    if (museAccounts.length === 0) {
      return (
        <View style={styles.emptyCard}>
          <GridIcon size={28} color={C.blue} />
          <Text style={styles.emptyTitle}>{t('尚未连接 Muse 账号')}</Text>
          <Text style={styles.emptySub}>{t('在设置中登录一个或多个 Muse 账号后，所有账号创建的空间与网页应用都会汇总到这里。')}</Text>
          <Pressable
            onPress={() => navigation.navigate('NativeAccounts', { provider: 'muse' })}
            style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}
          >
            <Text style={styles.primaryBtnText}>{t('前往账号管理')}</Text>
          </Pressable>
        </View>
      );
    }
    if (filterKind === 'feed') {
      return feedLoading ? (
        <View style={styles.emptyCard}>
          <ActivityIndicator size="small" color={C.text} />
          <Text style={styles.emptySub}>{t('正在汇总全部 Muse 账号的动态…')}</Text>
        </View>
      ) : (
        <View style={styles.emptyCard}>
          <SparklesIcon size={24} color={C.blue} />
          <Text style={styles.emptyTitle}>{t('暂无 Muse 动态')}</Text>
          <Text style={styles.emptySub}>{t('当任意一个 Muse 账号生成每日动态、简报或发现卡片后，会汇总到这里并支持图片预览与中英切换。')}</Text>
        </View>
      );
    }
    return loading ? (
      <View style={styles.emptyCard}>
        <ActivityIndicator size="small" color={C.text} />
        <Text style={styles.emptySub}>{t('正在汇总全部 Muse 账号的空间与网页产物…')}</Text>
      </View>
    ) : (
      <View style={styles.emptyCard}>
        <SparklesIcon size={24} color={C.blue} />
        <Text style={styles.emptyTitle}>{t('暂无已创建的空间或网页')}</Text>
        <Text style={styles.emptySub}>{t('让任意一个 Muse 帮你创建交互空间、看板或 HTML 网页后，下拉刷新即可在这里一键打开使用。')}</Text>
      </View>
    );
  }, [C.blue, C.text, feedLoading, filterKind, loading, museAccounts.length, navigation, styles]);

  return (
    <Page
      title={t('空间中心')}
      right={
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('刷新')}
          onPress={handleRefreshActive}
          style={({ pressed }) => [styles.refreshBtn, pressed && styles.pressed]}
        >
          {loading || feedLoading || refreshing ? (
            <ActivityIndicator size="small" color={C.text} />
          ) : (
            <RefreshIcon size={15} color={C.text} />
          )}
        </Pressable>
      }
    >
      <FlatList
        data={hubRows}
        keyExtractor={row => row.key}
        renderItem={renderHubRow}
        ListHeaderComponent={listHeader ?? undefined}
        ListEmptyComponent={listEmpty}
        contentContainerStyle={styles.body}
        showsVerticalScrollIndicator={false}
        removeClippedSubviews={Platform.OS === 'ios'}
        initialNumToRender={5}
        maxToRenderPerBatch={5}
        windowSize={5}
        updateCellsBatchingPeriod={40}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={handleRefreshActive} tintColor={C.text2} />
        }
      />

      {spaceWeb.visible ? (
        <MuseSpaceWebModal
          visible
          title={spaceWeb.title}
          accountId={spaceWeb.accountId}
          sourceUrl={spaceWeb.url}
          slug={spaceWeb.slug}
          hostMuse={spaceWeb.hostMuse}
          spaceId={spaceWeb.spaceId}
          isShared={spaceWeb.isShared}
          runtime={spaceWeb.runtime}
          hasServerActions={spaceWeb.hasServerActions}
          onClose={() => setSpaceWeb({ visible: false, title: '', accountId: '', url: '' })}
        />
      ) : null}

      {viewer.visible ? (
        <MuseDocumentViewerModal
          visible
          title={viewer.title}
          extBadge={viewer.extBadge}
          loading={viewer.loading}
          text={viewer.text}
          error={viewer.error}
          accountId={viewer.accountId}
          spaceTarget={viewer.spaceTarget}
          onOpenExternal={viewer.url && /^https?:\/\//i.test(viewer.url) ? () => {
            const targetUrl = viewer.url!;
            setViewer({ visible: false, title: '', loading: false });
            void openSmartUrl(targetUrl, { preferInAppSafari: true });
          } : undefined}
          onClose={() => setViewer({ visible: false, title: '', loading: false })}
        />
      ) : null}

      {previewImage ? (
        <Modal
          visible
          transparent
          animationType="fade"
          onRequestClose={() => setPreviewImage(null)}
        >
        <View style={styles.lightboxBackdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setPreviewImage(null)} />
          <View style={[styles.lightboxHeader, { top: Math.max(16, insets.top + 8) }]}>
            <Text style={styles.lightboxTitle} numberOfLines={1}>{previewImage?.title || ''}</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              {previewImage?.uri ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('分享')}
                  onPress={() => void Share.share({ url: previewImage.uri, title: previewImage.title }).catch(() => undefined)}
                  style={({ pressed }) => [styles.lightboxBtn, pressed && styles.pressed]}
                >
                  <Text style={styles.lightboxBtnText}>{t('分享')}</Text>
                </Pressable>
              ) : null}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('关闭')}
                onPress={() => setPreviewImage(null)}
                style={({ pressed }) => [styles.lightboxClose, pressed && styles.pressed]}
              >
                <CloseIcon size={14} color="#ffffff" />
              </Pressable>
            </View>
          </View>
          {previewImage?.uri ? (
            <Image
              source={{ uri: previewImage.uri }}
              resizeMode="contain"
              style={styles.lightboxImg}
            />
          ) : null}
        </View>
      </Modal>
      ) : null}
    </Page>
  );
}

const useStyles = themedStyles(({ C, INK, atmosphere }) => ({
  body: { paddingHorizontal: 18, paddingTop: 12, paddingBottom: 38, gap: 11 },
  headerBlock: { gap: 10, marginBottom: 2 },
  refreshBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.field,
  },
  pressed: { opacity: 0.72 },
  filterRow: { flexDirection: 'row', gap: 8, paddingVertical: 2 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.cardRaised,
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.line,
  },
  chipActive: {
    backgroundColor: C.paper,
    borderColor: C.paper,
  },
  chipText: { color: C.text2, fontSize: 12.5, fontWeight: '600', maxWidth: 110 },
  chipTextActive: { color: INK.onPaper },
  segRow: {
    flexDirection: 'row',
    gap: 4,
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.field,
    borderRadius: 12,
    padding: 3,
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.line,
  },
  segBtn: {
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
    paddingVertical: 7,
    borderRadius: 9,
  },
  segBtnActive: {
    backgroundColor: C.cardRaised,
    shadowColor: '#000',
    shadowOpacity: 0.08,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
  },
  segText: { color: C.text2, fontSize: 12.5, fontWeight: '600' },
  segTextActive: { color: C.text },
  cardList: { gap: 10 },
  itemCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 13,
    borderRadius: 18,
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.cardRaised,
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.line,
  },
  iconBox: {
    width: 42,
    height: 42,
    borderRadius: 13,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  spaceThumbImg: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    width: '100%',
    height: '100%',
    zIndex: 2,
  },
  spaceGlyphImg: {
    width: '86%',
    height: '86%',
  },
  visualGrid: {
    gap: 11,
  },
  visualGridRow: {
    flexDirection: 'row',
    gap: 11,
  },
  visualGridSpacer: {
    flex: 1,
  },
  visualSpaceCard: {
    flex: 1,
    minWidth: 0,
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.cardRaised,
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.line,
  },
  visualPreviewBox: {
    width: '100%',
    aspectRatio: 16 / 10,
    position: 'relative',
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  visualPlaceholderCenter: {
    alignItems: 'center',
    justifyContent: 'center',
    opacity: 0.72,
  },
  visualAccountPill: {
    position: 'absolute',
    top: 7,
    left: 7,
    zIndex: 3,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    maxWidth: '86%',
    paddingHorizontal: 6,
    paddingVertical: 2.5,
    borderRadius: 999,
    backgroundColor: 'rgba(12, 16, 28, 0.68)',
  },
  visualAccountPillText: {
    color: '#f8fafc',
    fontSize: 10,
    fontWeight: '600',
    flexShrink: 1,
  },
  visualSpaceFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 9,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: atmosphere ? atmosphere.glassBorder : C.line,
  },
  visualGlyphBox: {
    width: 32,
    height: 32,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    flexShrink: 0,
  },
  visualSpaceCopy: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  visualSpaceTitle: {
    color: C.text,
    fontSize: 13,
    fontWeight: '700',
  },
  visualSpaceSub: {
    color: C.text2,
    fontSize: 11,
  },
  itemCopy: { flex: 1, minWidth: 0, gap: 4 },
  itemTitle: { color: C.text, fontSize: 14.5, fontWeight: '700' },
  itemMetaRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  accBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
    backgroundColor: C.field,
  },
  accBadgeText: { color: C.text2, fontSize: 11, fontWeight: '600', maxWidth: 110 },
  kindTag: { color: INK.quiet, fontSize: 11, fontWeight: '600' },
  itemSub: { color: INK.meta, fontSize: 11.5 },
  emptyCard: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 22,
    paddingVertical: 36,
    borderRadius: 20,
    gap: 10,
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.cardRaised,
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.line,
  },
  emptyTitle: { color: C.text, fontSize: 15.5, fontWeight: '700', textAlign: 'center' },
  emptySub: { color: C.text2, fontSize: 13, lineHeight: 19, textAlign: 'center' },
  primaryBtn: {
    marginTop: 4,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 999,
    backgroundColor: C.paper,
  },
  primaryBtnText: { color: INK.onPaper, fontSize: 13.5, fontWeight: '700' },
  warnCard: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    backgroundColor: `${C.warning}18`,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: `${C.warning}44`,
  },
  warnText: { color: C.warning, fontSize: 12 },
  syncStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 4,
  },
  syncStripText: { color: C.text2, fontSize: 12, fontWeight: '500' },
  lightboxBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(3, 6, 16, 0.94)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 48,
  },
  lightboxHeader: {
    position: 'absolute',
    top: 52,
    left: 18,
    right: 18,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    zIndex: 2,
  },
  lightboxTitle: { flex: 1, color: '#f8fafc', fontSize: 14, fontWeight: '600' },
  lightboxBtn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.18)',
  },
  lightboxBtnText: { color: '#f8fafc', fontSize: 12.5, fontWeight: '600' },
  lightboxClose: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(255,255,255,0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  lightboxImg: {
    width: '100%',
    height: '78%',
  },
}), false);
