import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { openSmartUrl } from '../smartBrowser';
import * as Haptics from 'expo-haptics';
import { Page } from '../components/Page';
import { BotAvatar } from '../components/BotAvatar';
import { MuseDocumentViewerModal } from '../components/MuseRichCards';
import {
  ChevronIcon,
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
  isMuseHtmlWebApp,
  listMuseSpaces,
  listMuseWebArtifacts,
  listMuseWorkspaceFiles,
  readMuseWorkspaceFile,
  type MuseSpaceSummary,
  type MuseWorkspaceFile,
} from '../museNative';
import { listMuseSharedPeerSpaces, type MuseSharedPeerSpace } from '../museConnections';

const SPACES_CACHE_KEY = 'hermes.mobile.muse-spaces-cache.v1';
const MAX_CACHED_SPACES = 40;
let memorySpacesCache: AggregatedSpaceCard[] = [];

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
  sessionId?: string;
  path?: string;
  url?: string;
  htmlContent?: string;
  modifiedAtMs?: number;
};

export function isWebOrSpaceArtifact(file: MuseWorkspaceFile): boolean {
  return isMuseHtmlWebApp(file);
}

export function isExplicitSpaceChatCard(art: { cardType?: string } | null | undefined): boolean {
  return art?.cardType === 'space_proposal' || art?.cardType === 'shared_space';
}

function compactSpaceForCache(item: AggregatedSpaceCard): AggregatedSpaceCard {
  const { htmlContent: _drop, ...rest } = item;
  return rest;
}

async function readSpacesCache(): Promise<AggregatedSpaceCard[]> {
  if (memorySpacesCache.length > 0) return memorySpacesCache;
  if (Platform.OS === 'web') return [];
  try {
    const raw = await SecureStore.getItemAsync?.(SPACES_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const clean = parsed.filter((row: any) => row && typeof row === 'object' && row.key && row.accountId && row.title) as AggregatedSpaceCard[];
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
    const json = JSON.stringify(compact);
    if (json.length <= 24000) {
      await SecureStore.setItemAsync?.(SPACES_CACHE_KEY, json);
    }
  } catch {
    // Ignore cache write errors; live fetch still works.
  }
}

export function MuseSpacesHubScreen() {
  useTranslation();
  const { styles, C, INK } = useStyles();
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

  const [selectedAccountId, setSelectedAccountId] = useState<string>('all');
  const [filterKind, setFilterKind] = useState<'all' | 'space' | 'web_artifact'>('all');
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [remoteItems, setRemoteItems] = useState<AggregatedSpaceCard[]>(() => memorySpacesCache);
  const [errors, setErrors] = useState<string[]>([]);
  const loadGenRef = useRef(0);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      loadGenRef.current += 1;
    };
  }, []);
  const [viewer, setViewer] = useState<{
    visible: boolean;
    title: string;
    loading: boolean;
    text?: string;
    extBadge?: string;
    error?: string;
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
          const dedup = `${acc.accountId}:${art.path || art.url || art.name}`;
          if (seen.has(dedup)) continue;
          seen.add(dedup);
          out.push({
            key: `chat:${acc.accountId}:${art.id || dedup}`,
            kind: art.cardType === 'shared_space' ? 'shared_space' : 'space',
            title: art.name || t('Muse 空间'),
            subtitle: art.subtitle || art.path || art.url,
            accountId: acc.accountId,
            accountName: acc.name,
            threadId: acc.threadId,
            botColor: acc.color,
            botShape: acc.shape,
            botAvatarStyle: acc.avatarStyle,
            path: art.path,
            url: art.url,
            htmlContent: art.htmlContent,
            modifiedAtMs: msg.createdAt,
          });
        }
      }
    }
    return out;
  }, [museAccounts, messages]);

  const loadAllAccounts = useCallback(async (isRefresh = false) => {
    if (museAccounts.length === 0) return;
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
    const seedItems = memorySpacesCache.length > 0 ? memorySpacesCache : [];
    for (const row of seedItems) {
      const list = byAccount.get(row.accountId) || [];
      list.push(row);
      byAccount.set(row.accountId, list);
    }
    const errList: string[] = [];

    const flush = () => {
      if (!mountedRef.current || loadGenRef.current !== gen) return;
      const merged: AggregatedSpaceCard[] = [];
      for (const acc of museAccounts) {
        const rows = byAccount.get(acc.accountId);
        if (rows) merged.push(...rows);
      }
      setRemoteItems(merged);
    };

    // Match MuseGatewayPool's warm cap (2) so 6+ accounts never trigger simultaneous Noise handshakes / OOM spikes
    const CONCURRENCY = Math.min(2, museAccounts.length);
    let nextIndex = 0;
    const worker = async () => {
      while (mountedRef.current && loadGenRef.current === gen) {
        const idx = nextIndex++;
        if (idx >= museAccounts.length) break;
        const acc = museAccounts[idx];
        try {
          const [spacesRes, sharedRes, artifactsRes, spacesDirRes] = await Promise.allSettled([
            listMuseSpaces(acc.accountId),
            listMuseSharedPeerSpaces(acc.accountId),
            listMuseWebArtifacts(acc.accountId),
            listMuseWorkspaceFiles(acc.accountId, 'workspace/spaces'),
          ]);

          const accItems: AggregatedSpaceCard[] = [];

          if (spacesRes.status === 'fulfilled' && Array.isArray(spacesRes.value)) {
            for (const sp of spacesRes.value as MuseSpaceSummary[]) {
              accItems.push({
                key: `sp:${acc.accountId}:${sp.id || sp.slug || sp.name}`,
                kind: 'space',
                title: sp.name || sp.slug || t('Muse 空间'),
                subtitle: sp.description || sp.slug,
                accountId: acc.accountId,
                accountName: acc.name,
                threadId: acc.threadId,
                botColor: acc.color,
                botShape: acc.shape,
                botAvatarStyle: acc.avatarStyle,
                slug: sp.slug,
                sessionId: sp.sessionId,
                path: sp.indexPath,
                url: sp.url,
              });
            }
          }

          if (spacesDirRes.status === 'fulfilled' && Array.isArray(spacesDirRes.value)) {
            for (const entry of spacesDirRes.value) {
              if (!entry.isDir && !isWebOrSpaceArtifact(entry)) continue;
              const slugGuess = entry.name.replace(/\.[^.]+$/, '');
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

          if (sharedRes.status === 'fulfilled' && Array.isArray(sharedRes.value)) {
            for (const sp of sharedRes.value as MuseSharedPeerSpace[]) {
              accItems.push({
                key: `shared:${acc.accountId}:${sp.hostMuse}:${sp.slug}`,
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
                modifiedAtMs: sp.sharedAtMs,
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

          // Stream this account's results to the UI immediately upon completion
          byAccount.set(acc.accountId, accItems);
          flush();
        } catch (err) {
          errList.push(`${acc.name}: ${err instanceof Error ? err.message : t('同步失败')}`);
        }
      }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));

    if (!mountedRef.current || loadGenRef.current !== gen) return;
    const finalItems: AggregatedSpaceCard[] = [];
    for (const acc of museAccounts) {
      const rows = byAccount.get(acc.accountId);
      if (rows) finalItems.push(...rows);
    }
    setRemoteItems(finalItems);
    void writeSpacesCache(finalItems);
    setErrors(errList);
    setLoading(false);
    setRefreshing(false);
  }, [museAccounts]);

  useEffect(() => {
    void loadAllAccounts(false);
  }, [loadAllAccounts]);

  const allItems = useMemo(() => {
    const map = new Map<string, AggregatedSpaceCard>();
    for (const item of [...remoteItems, ...localChatItems]) {
      const dedupKey = `${item.accountId}:${item.slug || item.path || item.url || item.title}`.toLowerCase();
      if (!map.has(dedupKey)) {
        map.set(dedupKey, item);
      } else {
        const prev = map.get(dedupKey)!;
        if (!prev.htmlContent && item.htmlContent) {
          map.set(dedupKey, { ...prev, htmlContent: item.htmlContent });
        }
      }
    }
    return Array.from(map.values()).sort((a, b) => (b.modifiedAtMs || 0) - (a.modifiedAtMs || 0));
  }, [remoteItems, localChatItems]);

  const filteredItems = useMemo(() => {
    return allItems.filter(item => {
      if (selectedAccountId !== 'all' && item.accountId !== selectedAccountId) return false;
      if (filterKind === 'space' && item.kind === 'web_artifact') return false;
      if (filterKind === 'web_artifact' && item.kind !== 'web_artifact') return false;
      return true;
    });
  }, [allItems, selectedAccountId, filterKind]);

  async function handleOpenItem(item: AggregatedSpaceCard) {
    void Haptics.selectionAsync?.().catch(() => undefined);
    if (item.htmlContent) {
      setViewer({
        visible: true,
        title: item.title,
        loading: false,
        text: item.htmlContent,
        extBadge: 'HTML',
      });
      return;
    }
    if (item.path && /\.(html?|htm|svg|md|markdown|txt|json)$/i.test(item.path)) {
      const ext = (item.path.split('.').pop() || 'HTML').toUpperCase();
      setViewer({ visible: true, title: item.title, loading: true, extBadge: ext });
      try {
        const res = await readMuseWorkspaceFile(item.accountId, item.path);
        setViewer({
          visible: true,
          title: item.title,
          loading: false,
          text: res.text || '',
          extBadge: ext,
        });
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
        });
      }
      return;
    }
    if (item.slug && !item.url) {
      // Try loading workspace/spaces/<slug>/index.html directly inside the interactive viewer first
      setViewer({ visible: true, title: item.title, loading: true, extBadge: 'HTML' });
      try {
        const res = await readMuseWorkspaceFile(item.accountId, `workspace/spaces/${item.slug}/index.html`);
        if (res.text) {
          setViewer({
            visible: true,
            title: item.title,
            loading: false,
            text: res.text,
            extBadge: 'HTML',
          });
          return;
        }
      } catch {
        // Fall back to Muse conversation if space has no standalone index.html
      }
      setViewer({ visible: false, title: '', loading: false });
    }
    if (item.url && /^https?:\/\//i.test(item.url)) {
      void openSmartUrl(item.url, { preferInAppSafari: true });
      return;
    }
    navigation.navigate('Chat', { threadId: item.threadId });
  }

  return (
    <Page
      title={t('空间中心')}
      right={
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('刷新')}
          onPress={() => void loadAllAccounts(true)}
          style={({ pressed }) => [styles.refreshBtn, pressed && styles.pressed]}
        >
          {loading || refreshing ? (
            <ActivityIndicator size="small" color={C.text} />
          ) : (
            <RefreshIcon size={15} color={C.text} />
          )}
        </Pressable>
      }
    >
      <ScrollView
        contentContainerStyle={styles.body}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={() => void loadAllAccounts(true)} tintColor={C.text2} />
        }
      >
        {museAccounts.length === 0 ? (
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
        ) : (
          <>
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
                    <BotAvatar
                      shape={acc.shape}
                      color={acc.color}
                      provider="muse"
                      accountId={acc.accountId}
                      avatarStyle={acc.avatarStyle}
                      size={16}
                      animated={false}
                    />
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
              ] as const).map(seg => {
                const active = filterKind === seg.id;
                return (
                  <Pressable
                    key={seg.id}
                    onPress={() => setFilterKind(seg.id)}
                    style={[styles.segBtn, active && styles.segBtnActive]}
                  >
                    <Text style={[styles.segText, active && styles.segTextActive]}>{seg.label}</Text>
                  </Pressable>
                );
              })}
            </View>

            {errors.length > 0 ? (
              <View style={styles.warnCard}>
                <Text style={styles.warnText}>{errors.join(' · ')}</Text>
              </View>
            ) : null}

            {loading && filteredItems.length > 0 ? (
              <View style={styles.syncStrip}>
                <ActivityIndicator size="small" color={C.text2} />
                <Text style={styles.syncStripText}>{t('正在后台同步最新空间…')}</Text>
              </View>
            ) : null}

            {loading && filteredItems.length === 0 ? (
              <View style={styles.emptyCard}>
                <ActivityIndicator size="small" color={C.text} />
                <Text style={styles.emptySub}>{t('正在汇总全部 Muse 账号的空间与网页产物…')}</Text>
              </View>
            ) : filteredItems.length === 0 ? (
              <View style={styles.emptyCard}>
                <SparklesIcon size={24} color={C.blue} />
                <Text style={styles.emptyTitle}>{t('暂无已创建的空间或网页')}</Text>
                <Text style={styles.emptySub}>{t('让任意一个 Muse 帮你创建交互空间、看板或 HTML 网页后，下拉刷新即可在这里一键打开使用。')}</Text>
              </View>
            ) : (
              <View style={styles.cardList}>
                {filteredItems.map(item => {
                  const isWeb = item.kind === 'web_artifact';
                  const isShared = item.kind === 'shared_space';
                  return (
                    <Pressable
                      key={item.key}
                      onPress={() => void handleOpenItem(item)}
                      style={({ pressed }) => [styles.itemCard, pressed && styles.pressed]}
                    >
                      <View style={[styles.iconBox, { backgroundColor: isWeb ? '#0ea5e918' : isShared ? '#8b5cf618' : '#2563eb18' }]}>
                        {isWeb ? (
                          <MonitorIcon size={18} color="#0ea5e9" />
                        ) : isShared ? (
                          <SparklesIcon size={18} color="#8b5cf6" />
                        ) : (
                          <FileIcon size={18} color="#2563eb" />
                        )}
                      </View>
                      <View style={styles.itemCopy}>
                        <Text style={styles.itemTitle} numberOfLines={1}>{item.title}</Text>
                        <View style={styles.itemMetaRow}>
                          <View style={styles.accBadge}>
                            <BotAvatar
                              shape={item.botShape}
                              color={item.botColor}
                              provider="muse"
                              accountId={item.accountId}
                              avatarStyle={item.botAvatarStyle}
                              size={13}
                              animated={false}
                            />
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
                })}
              </View>
            )}
          </>
        )}
      </ScrollView>

      <MuseDocumentViewerModal
        visible={viewer.visible}
        title={viewer.title}
        extBadge={viewer.extBadge}
        loading={viewer.loading}
        text={viewer.text}
        error={viewer.error}
        onClose={() => setViewer({ visible: false, title: '', loading: false })}
      />
    </Page>
  );
}

const useStyles = themedStyles(({ C, INK, atmosphere }) => ({
  body: { paddingHorizontal: 18, paddingTop: 12, paddingBottom: 38, gap: 12 },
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
    gap: 6,
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.field,
    borderRadius: 12,
    padding: 3,
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.line,
  },
  segBtn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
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
    alignItems: 'center',
    justifyContent: 'center',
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
}), false);
