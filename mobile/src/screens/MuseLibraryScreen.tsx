import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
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
  TextInput,
  View,
} from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import Svg, { Path, Rect } from 'react-native-svg';
import { Page } from '../components/Page';
import { SafeSvgXml } from '../components/SafeSvgXml';
import { MuseFeedCard } from '../components/MuseFeedCard';
import { MuseGoalsPanel } from '../components/MuseGoalsPanel';
import { MuseDocumentViewerModal } from '../components/MuseRichCards';
import { MuseSpaceWebModal, resolveMuseSpaceWebUrl } from '../components/MuseSpaceWebModal';
import {
  BackIcon,
  ChatBubbleIcon,
  CheckIcon,
  ChevronIcon,
  CloseIcon,
  FileIcon,
  FolderIcon,
  GridIcon,
  LightbulbIcon,
  MonitorIcon,
  PhotoIcon,
  PinIcon,
  PlusIcon,
  RefreshIcon,
  SearchIcon,
  SparklesIcon,
  TrashIcon,
} from '../components/Icons';
import { setDraftText } from '../drafts';
import { t, useTranslation } from '../i18n';
import type { RootStackParamList } from '../nav';
import { openSmartUrl } from '../smartBrowser';
import { useStore } from '../store';
import { themedStyles } from '../theme';
import {
  addMuseAudioPlaybackListener,
  clearCachedMuseStaticSpaceHtml,
  createMuseWorkspaceFolder,
  decodeBase64ToUtf8,
  deleteMuseFeedUnit,
  deleteMusePodcastEpisode,
  deleteMuseSpace,
  deleteMuseWorkspaceEntry,
  executeMuseIdeaCard,
  fetchMuseChatDocumentFile,
  fetchMuseFeedMediaUri,
  fetchMusePodcastFeed,
  fetchMuseSpaceMediaUri,
  getMuseFeedPrompt,
  getMuseIdeaDetail,
  listMuseArtifacts,
  listMuseFeed,
  listMuseIdeas,
  listMuseLibraryMedia,
  listMusePodcasts,
  listMuseSpaces,
  listMuseWorkspaceFiles,
  looksTextReadable,
  museNative,
  pinMuseArtifact,
  presentMuseNativeFilePreview,
  reactMuseFeedUnit,
  readAttachmentBase64,
  readMuseChatDocumentBase64,
  readMuseWorkspaceFile,
  regenerateMuseFeed,
  removeMuseArtifact,
  renameMuseSpace,
  renameMuseWorkspaceEntry,
  resetMuseIdeas,
  searchMuseWorkspace,
  sendMuseIdeaFeedback,
  updateMuseFeedPrompt,
  uploadMuseWorkspaceFile,
  writeMuseWorkspaceTextFile,
  type MuseFeedItem,
  type MuseIdeaCard,
  type MusePodcastEpisode,
  type MusePodcastFeedInfo,
  type MuseSpaceSummary,
  type MuseWorkspaceFile,
} from '../museNative';
import { listMuseSharedPeerSpaces, type MuseSharedPeerSpace } from '../museConnections';
import { invalidateMuseSpacesHubCache } from './MuseSpacesHubScreen';

export type MuseLibrarySection =
  | 'spaces'
  | 'documents'
  | 'images'
  | 'video'
  | 'podcasts'
  | 'files'
  | 'feed'
  | 'ideas'
  | 'goals';

type Props = NativeStackScreenProps<RootStackParamList, 'MuseLibrary'>;

type LibrarySpaceRow = {
  key: string;
  title: string;
  subtitle?: string;
  slug?: string;
  spaceId?: string;
  hostMuse?: string;
  url?: string;
  previewImageUrl?: string;
  iconUrl?: string;
  isShared: boolean;
  runtime?: string;
  hasServerActions?: boolean;
  updatedAtMs?: number;
};

const LIBRARY_SUBTABS: Array<{ id: 'spaces' | 'documents' | 'images' | 'video' | 'podcasts' | 'files'; label: string }> = [
  { id: 'spaces', label: '空间' },
  { id: 'documents', label: '文档' },
  { id: 'images', label: '图片' },
  { id: 'video', label: '视频' },
  { id: 'podcasts', label: '播客' },
  { id: 'files', label: '系统文件' },
];

const TOP_MODES: Array<{ id: 'library' | 'feed' | 'ideas' | 'goals'; label: string; defaultSection: MuseLibrarySection }> = [
  { id: 'library', label: '资源库', defaultSection: 'spaces' },
  { id: 'feed', label: '动态', defaultSection: 'feed' },
  { id: 'ideas', label: '点子', defaultSection: 'ideas' },
  { id: 'goals', label: '目标', defaultSection: 'goals' },
];

function isLibrarySubSection(sec: MuseLibrarySection): sec is 'spaces' | 'documents' | 'images' | 'video' | 'podcasts' | 'files' {
  return sec === 'spaces' || sec === 'documents' || sec === 'images' || sec === 'video' || sec === 'podcasts' || sec === 'files';
}

function formatRelTime(ms?: number): string {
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

function formatBytes(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDuration(sec?: number): string {
  if (!sec || !Number.isFinite(sec) || sec <= 0) return '';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

function fileExtBadge(file: Pick<MuseWorkspaceFile, 'name' | 'path' | 'isDir' | 'kind' | 'mimeType'>): string {
  if (file.isDir) return 'DIR';
  const target = (file.name || file.path || '').toLowerCase();
  if (/\.(png|jpe?g|webp|gif|heic|heif|bmp)$/i.test(target) || file.kind === 'image') return 'IMG';
  if (/\.(mp4|mov|m4v|webm|avi|mkv)$/i.test(target)) return 'VID';
  if (/\.(mp3|wav|m4a|aac|ogg|flac)$/i.test(target)) return 'AUDIO';
  if (/\.(html?|svg)$/i.test(target)) return 'HTML';
  if (/\.(md|markdown)$/i.test(target)) return 'MD';
  if (/\.pdf$/i.test(target)) return 'PDF';
  const m = /\.([a-z0-9]{1,5})(\?|$)/i.exec(target);
  return m ? m[1].toUpperCase().slice(0, 4) : 'FILE';
}

function parentDirOf(dirPath: string): string {
  const clean = dirPath.replace(/\/+$/, '');
  if (!clean || clean === '/' || clean === 'workspace') return '/';
  const idx = clean.lastIndexOf('/');
  return idx > 0 ? clean.slice(0, idx) : '/';
}

function formatMinutesLabel(sec?: number): string {
  if (!sec || !Number.isFinite(sec) || sec <= 0) return '';
  const mins = Math.max(1, Math.round(sec / 60));
  return t('{0}分钟', { '0': String(mins) });
}

function PlayGlyph({ size = 18, color }: { size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path d="M7.5 5.25v13.5l11.25-6.75z" fill={color} />
    </Svg>
  );
}

function PauseGlyph({ size = 18, color }: { size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Rect x={6.5} y={5.5} width={4} height={13} rx={1.3} fill={color} />
      <Rect x={13.5} y={5.5} width={4} height={13} rx={1.3} fill={color} />
    </Svg>
  );
}

const PODCAST_RATES = [1, 1.25, 1.5, 2, 0.75] as const;

function decodeSvgDataUri(uri: string): string | null {
  const s = String(uri || '').trim();
  const match = /^data:image\/svg\+xml([^,]*),(.*)$/i.exec(s);
  if (!match) return null;
  const meta = match[1].toLowerCase();
  const payload = match[2];
  try {
    if (meta.includes(';base64')) {
      if (typeof atob !== 'function') return null;
      const bin = atob(payload);
      const bytes = Uint8Array.from(bin, ch => ch.charCodeAt(0));
      if (typeof TextDecoder === 'function') return new TextDecoder('utf-8').decode(bytes);
      return bin;
    }
    return decodeURIComponent(payload);
  } catch {
    return null;
  }
}

const MuseIdeaIcon = memo(function MuseIdeaIcon({
  accountId,
  rawUrl,
  size = 44,
}: {
  accountId: string;
  rawUrl?: string;
  size?: number;
}) {
  const { C } = useStyles();
  const clean = String(rawUrl || '').trim();
  const [uri, setUri] = useState<string | null>(null);
  const [loading, setLoading] = useState(Boolean(clean));
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    setFailed(false);
    if (!accountId || !clean) {
      setUri(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    void fetchMuseFeedMediaUri(accountId, clean, undefined, { preferThumbnail: false })
      .then(res => { if (alive) { setUri(res); setLoading(false); } })
      .catch(() => { if (alive) { setUri(null); setLoading(false); } });
    return () => { alive = false; };
  }, [accountId, clean]);

  if (uri && !failed) {
    const svgXml = decodeSvgDataUri(uri);
    if (svgXml) {
      return (
        <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
          <SafeSvgXml
            xml={svgXml}
            width={size}
            height={size}
            fallback={
              <View style={{ width: size, height: size, borderRadius: Math.round(size * 0.28), backgroundColor: C.bg, opacity: 0.7 }} />
            }
          />
        </View>
      );
    }
    return (
      <Image
        source={{ uri }}
        style={{ width: size, height: size }}
        resizeMode="contain"
        onError={() => setFailed(true)}
      />
    );
  }
  if (clean && loading) {
    return (
      <View style={{ width: size, height: size, borderRadius: Math.round(size * 0.28), backgroundColor: C.bg, opacity: 0.7 }} />
    );
  }
  return (
    <View style={{ width: size, height: size, borderRadius: Math.round(size * 0.28), backgroundColor: '#d9770616', alignItems: 'center', justifyContent: 'center' }}>
      <LightbulbIcon size={Math.round(size * 0.44)} color="#d97706" />
    </View>
  );
});

const AsyncMediaThumb = memo(function AsyncMediaThumb({
  accountId,
  rawUrl,
  slug,
  hostMuse,
  spaceId,
  title,
  url,
  mode,
  style,
}: {
  accountId: string;
  rawUrl?: string;
  slug?: string;
  hostMuse?: string;
  spaceId?: string;
  title?: string;
  url?: string;
  mode: 'cover' | 'icon' | 'media';
  style: any;
}) {
  const { C } = useStyles();
  const clean = String(rawUrl || '').trim();
  const isGlyph = mode === 'icon' && /^\/api\/spaces\/icons\/[A-Za-z0-9][A-Za-z0-9_-]{0,127}\.png(\?|$)/i.test(clean);
  const [uri, setUri] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    setFailed(false);
    if (!accountId) { setUri(null); return; }
    const load = mode === 'media'
      ? (clean ? fetchMuseFeedMediaUri(accountId, clean, undefined, { preferThumbnail: true }) : Promise.resolve(null))
      : fetchMuseSpaceMediaUri(accountId, {
          rawUrl: clean || undefined,
          slug,
          hostMuse,
          spaceId,
          title,
          url,
          kind: mode,
        });
    void load
      .then(res => { if (alive) setUri(res); })
      .catch(() => { if (alive) setUri(null); });
    return () => { alive = false; };
  }, [accountId, clean, hostMuse, mode, slug, spaceId, title, url]);

  if (!uri || failed) return null;
  return (
    <Image
      source={{ uri }}
      style={[style, isGlyph ? { tintColor: C.text } : null]}
      resizeMode={mode === 'icon' ? 'contain' : 'cover'}
      onError={() => setFailed(true)}
    />
  );
});

export function MuseLibraryScreen({ route, navigation }: Props) {
  useTranslation();
  const { styles, C, INK } = useStyles();
  const insets = useSafeAreaInsets();
  const { send, bots } = useStore();

  const { accountId, botId, threadId, botName, initialSection = 'spaces' } = route.params;
  const boundBot = useMemo(
    () => bots.find(b => (botId && b.id === botId) || b.nativeBinding?.accountId === accountId),
    [bots, botId, accountId],
  );
  const sessionId = boundBot?.nativeBinding?.sessionId && boundBot.nativeBinding.sessionId !== 'muse:auto'
    ? boundBot.nativeBinding.sessionId
    : undefined;

  const [section, setSection] = useState<MuseLibrarySection>(initialSection);
  const [lastLibraryTab, setLastLibraryTab] = useState<'spaces' | 'documents' | 'images' | 'video' | 'podcasts' | 'files'>(
    isLibrarySubSection(initialSection) ? initialSection : 'spaces',
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  // Spaces state
  const [spaces, setSpaces] = useState<LibrarySpaceRow[]>([]);
  const [spacesLoading, setSpacesLoading] = useState(false);
  const [spacesError, setSpacesError] = useState('');
  const [spaceSort, setSpaceSort] = useState<'recent' | 'title'>('recent');
  const [spaceLayout, setSpaceLayout] = useState<'grid' | 'list'>('grid');
  const [renamingSpace, setRenamingSpace] = useState<LibrarySpaceRow | null>(null);
  const [renameSpaceDraft, setRenameSpaceDraft] = useState('');

  // Documents / Artifacts state
  const [docs, setDocs] = useState<MuseWorkspaceFile[]>([]);
  const [docsLoading, setDocsLoading] = useState(false);
  const [docsError, setDocsError] = useState('');
  const [pinnedDocKeys, setPinnedDocKeys] = useState<Record<string, boolean>>({});

  // Media (Images & Videos) state
  const [images, setImages] = useState<MuseWorkspaceFile[]>([]);
  const [videos, setVideos] = useState<MuseWorkspaceFile[]>([]);
  const [mediaLoading, setMediaLoading] = useState(false);
  const [mediaError, setMediaError] = useState('');
  const [videoLoadingPath, setVideoLoadingPath] = useState('');

  // Podcasts state
  const [podcasts, setPodcasts] = useState<MusePodcastEpisode[]>([]);
  const [podcastFeed, setPodcastFeed] = useState<MusePodcastFeedInfo | null>(null);
  const [podcastsLoading, setPodcastsLoading] = useState(false);
  const [podcastsError, setPodcastsError] = useState('');
  const [selectedPodcastId, setSelectedPodcastId] = useState('');
  const [playingPodcastId, setPlayingPodcastId] = useState('');
  const [podcastPaused, setPodcastPaused] = useState(false);
  const [podcastRate, setPodcastRate] = useState<number>(1);
  const [podcastBusyId, setPodcastBusyId] = useState('');
  const [heroTrackWidth, setHeroTrackWidth] = useState(0);
  const [podcastPlaybackProgress, setPodcastPlaybackProgress] = useState<{
    clipId: string;
    positionMs: number;
    durationMs: number;
  } | null>(null);

  // System VM Files state
  const [dirPath, setDirPath] = useState('/');
  const [files, setFiles] = useState<MuseWorkspaceFile[]>([]);
  const [filesLoading, setFilesLoading] = useState(false);
  const [filesError, setFilesError] = useState('');
  const [filesBusy, setFilesBusy] = useState(false);
  const [mkdirOpen, setMkdirOpen] = useState(false);
  const [mkdirDraft, setMkdirDraft] = useState('');
  const [renameFileTarget, setRenameFileTarget] = useState<MuseWorkspaceFile | null>(null);
  const [renameFileDraft, setRenameFileDraft] = useState('');
  const [fileEditor, setFileEditor] = useState<{ path: string; name: string; content: string; saving: boolean } | null>(null);
  const [fileSearchHits, setFileSearchHits] = useState<MuseWorkspaceFile[] | null>(null);

  // Feed state
  const [feedItems, setFeedItems] = useState<MuseFeedItem[]>([]);
  const [feedLoading, setFeedLoading] = useState(false);
  const [feedError, setFeedError] = useState('');
  const [feedPromptOpen, setFeedPromptOpen] = useState(false);
  const [feedPromptDraft, setFeedPromptDraft] = useState('');
  const [feedPromptSaving, setFeedPromptSaving] = useState(false);

  // Ideas state
  const [ideas, setIdeas] = useState<MuseIdeaCard[]>([]);
  const [ideasLoading, setIdeasLoading] = useState(false);
  const [ideasError, setIdeasError] = useState('');
  const [ideasBusyId, setIdeasBusyId] = useState('');
  const [ideaDetail, setIdeaDetail] = useState<MuseIdeaCard | null>(null);
  const [ideaDetailLoading, setIdeaDetailLoading] = useState(false);
  const [selectedPackItemIds, setSelectedPackItemIds] = useState<Record<string, boolean>>({});

  // Goals refresh nonce
  const [goalsNonce, setGoalsNonce] = useState(0);

  // Fullscreen modals (Space, Document, Image Lightbox)
  const [spaceWeb, setSpaceWeb] = useState<{
    visible: boolean;
    title: string;
    url: string;
    slug?: string;
    hostMuse?: string;
    spaceId?: string;
    isShared?: boolean;
    runtime?: string;
    hasServerActions?: boolean;
  }>({ visible: false, title: '', url: '' });
  const [docViewer, setDocViewer] = useState<{
    visible: boolean;
    title: string;
    extBadge?: string;
    loading: boolean;
    text?: string;
    localUri?: string;
    error?: string;
    url?: string;
    filePath?: string;
  }>({ visible: false, title: '', loading: false });
  const [lightbox, setLightbox] = useState<{ uri: string; title: string; filePath?: string } | null>(null);

  const loadedSectionsRef = useRef<Set<string>>(new Set());

  const prefillChatAndReturn = useCallback((prompt: string) => {
    setDraftText(threadId, prompt);
    navigation.goBack();
  }, [navigation, threadId]);

  const sendChatAndReturn = useCallback((prompt: string) => {
    const clean = prompt.trim();
    if (!clean) return;
    send(threadId, { text: clean });
    navigation.goBack();
  }, [navigation, send, threadId]);

  const loadSpaces = useCallback(async () => {
    if (!accountId) return;
    setSpacesLoading(true);
    setSpacesError('');
    try {
      const [ownRes, sharedRes] = await Promise.allSettled([
        listMuseSpaces(accountId),
        listMuseSharedPeerSpaces(accountId),
      ]);
      const rows: LibrarySpaceRow[] = [];
      const rowIndexByKey = new Map<string, number>();
      if (ownRes.status === 'fulfilled') {
        for (const sp of ownRes.value as MuseSpaceSummary[]) {
          const slugKey = sp.slug ? `slug:${sp.slug.toLowerCase()}` : '';
          const idKey = sp.spaceId ? `id:${sp.spaceId.toLowerCase()}` : '';
          const fallbackKey = `name:${(sp.id || sp.name).toLowerCase()}`;
          const existingIdx = (slugKey ? rowIndexByKey.get(slugKey) : undefined)
            ?? (idKey ? rowIndexByKey.get(idKey) : undefined)
            ?? rowIndexByKey.get(fallbackKey);
          if (existingIdx !== undefined) continue;
          const nextIdx = rows.length;
          rows.push({
            key: `sp:${sp.slug || sp.spaceId || sp.id || sp.name}`,
            title: sp.name || sp.slug || t('Muse 空间'),
            subtitle: sp.description || sp.slug,
            slug: sp.slug,
            spaceId: sp.spaceId,
            hostMuse: sp.hostMuse,
            url: sp.url,
            previewImageUrl: sp.previewImageUrl || sp.imageUrl,
            iconUrl: sp.iconUrl,
            isShared: Boolean(sp.isShared),
            runtime: sp.runtime,
            hasServerActions: sp.hasServerActions,
            updatedAtMs: sp.updatedAtMs,
          });
          if (slugKey) rowIndexByKey.set(slugKey, nextIdx);
          if (idKey) rowIndexByKey.set(idKey, nextIdx);
          rowIndexByKey.set(fallbackKey, nextIdx);
        }
      }
      if (sharedRes.status === 'fulfilled') {
        for (const sp of sharedRes.value as MuseSharedPeerSpace[]) {
          const slugKey = sp.slug ? `slug:${sp.slug.toLowerCase()}` : '';
          const idKey = sp.spaceId ? `id:${sp.spaceId.toLowerCase()}` : '';
          const peerKey = `peer:${sp.hostMuse}:${sp.spaceId || sp.slug}`.toLowerCase();
          const existingIdx = (idKey ? rowIndexByKey.get(idKey) : undefined)
            ?? (slugKey ? rowIndexByKey.get(slugKey) : undefined)
            ?? rowIndexByKey.get(peerKey);
          const sharedSubtitle = sp.memberCount
            ? t('共享空间 · {0} 位协作者', { '0': String(sp.memberCount) })
            : t('与我共享的空间');
          if (existingIdx !== undefined) {
            const prev = rows[existingIdx];
            rows[existingIdx] = {
              ...prev,
              hostMuse: prev.hostMuse || sp.hostMuse,
              spaceId: prev.spaceId || sp.spaceId,
              slug: prev.slug || sp.slug,
              isShared: true,
              subtitle: prev.subtitle || sharedSubtitle,
              updatedAtMs: Math.max(prev.updatedAtMs || 0, sp.sharedAtMs || 0) || undefined,
            };
            rowIndexByKey.set(peerKey, existingIdx);
            continue;
          }
          const nextIdx = rows.length;
          rows.push({
            key: peerKey,
            title: sp.spaceName || sp.slug,
            subtitle: sharedSubtitle,
            slug: sp.slug,
            spaceId: sp.spaceId,
            hostMuse: sp.hostMuse,
            isShared: true,
            updatedAtMs: sp.sharedAtMs,
          });
          if (slugKey) rowIndexByKey.set(slugKey, nextIdx);
          if (idKey) rowIndexByKey.set(idKey, nextIdx);
          rowIndexByKey.set(peerKey, nextIdx);
        }
      }
      setSpaces(rows);
      loadedSectionsRef.current.add('spaces');
    } catch (err) {
      setSpacesError(err instanceof Error ? err.message : t('读取空间列表失败。'));
    } finally {
      setSpacesLoading(false);
    }
  }, [accountId]);

  const loadDocuments = useCallback(async () => {
    if (!accountId) return;
    setDocsLoading(true);
    setDocsError('');
    try {
      const list = await listMuseArtifacts(accountId);
      setDocs(list);
      loadedSectionsRef.current.add('documents');
    } catch (err) {
      setDocsError(err instanceof Error ? err.message : t('读取文档产物失败。'));
    } finally {
      setDocsLoading(false);
    }
  }, [accountId]);

  const loadMedia = useCallback(async () => {
    if (!accountId) return;
    setMediaLoading(true);
    setMediaError('');
    try {
      const [imgs, vids] = await Promise.all([
        listMuseLibraryMedia(accountId, 'images'),
        listMuseLibraryMedia(accountId, 'video'),
      ]);
      setImages(imgs);
      setVideos(vids);
      loadedSectionsRef.current.add('images');
      loadedSectionsRef.current.add('video');
    } catch (err) {
      setMediaError(err instanceof Error ? err.message : t('读取影音媒体失败。'));
    } finally {
      setMediaLoading(false);
    }
  }, [accountId]);

  const loadPodcasts = useCallback(async () => {
    if (!accountId) return;
    setPodcastsLoading(true);
    setPodcastsError('');
    try {
      const [epRes, feedRes] = await Promise.allSettled([
        listMusePodcasts(accountId),
        fetchMusePodcastFeed(accountId),
      ]);
      const feedInfo = feedRes.status === 'fulfilled' ? feedRes.value : null;
      setPodcastFeed(feedInfo);
      const rawList = epRes.status === 'fulfilled' ? epRes.value : [];
      const merged = rawList.map(ep => ({
        ...ep,
        coverUrl: ep.coverUrl || feedInfo?.coverUrl,
        feedName: ep.feedName || feedInfo?.title,
      }));
      setPodcasts(merged);
      setSelectedPodcastId(curr => (curr && merged.some(e => e.id === curr) ? curr : (merged[0]?.id || '')));
      loadedSectionsRef.current.add('podcasts');
    } catch (err) {
      setPodcastsError(err instanceof Error ? err.message : t('读取播客剧集失败。'));
    } finally {
      setPodcastsLoading(false);
    }
  }, [accountId]);

  const loadFiles = useCallback(async (targetDir = dirPath) => {
    if (!accountId) return;
    setFilesLoading(true);
    setFilesError('');
    setFileSearchHits(null);
    try {
      const list = await listMuseWorkspaceFiles(accountId, targetDir);
      setDirPath(targetDir);
      setFiles(list);
      loadedSectionsRef.current.add('files');
    } catch (err) {
      if (targetDir === '/') {
        try {
          const fallbackList = await listMuseWorkspaceFiles(accountId, 'workspace');
          setDirPath('workspace');
          setFiles(fallbackList);
          loadedSectionsRef.current.add('files');
          return;
        } catch {
          // Report original root error below if workspace fallback also fails.
        }
      }
      setFilesError(err instanceof Error ? err.message : t('读取系统文件失败。'));
    } finally {
      setFilesLoading(false);
    }
  }, [accountId, dirPath]);

  const loadFeed = useCallback(async () => {
    if (!accountId) return;
    setFeedLoading(true);
    setFeedError('');
    try {
      const list = await listMuseFeed(accountId, undefined, { primaryOnly: true });
      setFeedItems(list);
      loadedSectionsRef.current.add('feed');
    } catch (err) {
      setFeedError(err instanceof Error ? err.message : t('读取 Muse 动态失败。'));
    } finally {
      setFeedLoading(false);
    }
  }, [accountId]);

  const loadIdeas = useCallback(async () => {
    if (!accountId) return;
    setIdeasLoading(true);
    setIdeasError('');
    try {
      const list = await listMuseIdeas(accountId, undefined, { colorIcons: true });
      setIdeas(list);
      loadedSectionsRef.current.add('ideas');
    } catch (err) {
      setIdeasError(err instanceof Error ? err.message : t('读取 Muse 点子失败。'));
    } finally {
      setIdeasLoading(false);
    }
  }, [accountId]);

  const loadCurrentSection = useCallback(async (force = false) => {
    if (!force && loadedSectionsRef.current.has(section)) return;
    if (section === 'spaces') await loadSpaces();
    else if (section === 'documents') await loadDocuments();
    else if (section === 'images' || section === 'video') await loadMedia();
    else if (section === 'podcasts') await loadPodcasts();
    else if (section === 'files') await loadFiles(dirPath);
    else if (section === 'feed') await loadFeed();
    else if (section === 'ideas') await loadIdeas();
    else if (section === 'goals' && force) setGoalsNonce(n => n + 1);
  }, [dirPath, loadDocuments, loadFeed, loadFiles, loadIdeas, loadMedia, loadPodcasts, loadSpaces, section]);

  useEffect(() => {
    void loadCurrentSection(false);
  }, [loadCurrentSection]);

  const podcastsRef = useRef<MusePodcastEpisode[]>(podcasts);
  podcastsRef.current = podcasts;
  const playingPodcastIdRef = useRef(playingPodcastId);
  playingPodcastIdRef.current = playingPodcastId;

  useEffect(() => {
    const sub = addMuseAudioPlaybackListener(ev => {
      if (!ev || !ev.clipId) return;
      if (!podcastsRef.current.some(p => p.id === ev.clipId)) return;
      if (ev.status === 'ended' || ev.status === 'stopped' || ev.status === 'error') {
        setPlayingPodcastId(curr => (curr === ev.clipId ? '' : curr));
        setPodcastPaused(false);
        setPodcastPlaybackProgress(curr => (curr?.clipId === ev.clipId ? null : curr));
      } else if (ev.status === 'paused') {
        setPlayingPodcastId(ev.clipId);
        setPodcastPaused(true);
        if (typeof ev.durationMs === 'number' && ev.durationMs > 0) {
          setPodcastPlaybackProgress({
            clipId: ev.clipId,
            positionMs: Math.max(0, Number(ev.positionMs) || 0),
            durationMs: ev.durationMs,
          });
        }
      } else if (ev.status === 'playing') {
        setPlayingPodcastId(ev.clipId);
        setPodcastPaused(false);
        if (typeof ev.durationMs === 'number' && ev.durationMs > 0) {
          setPodcastPlaybackProgress({
            clipId: ev.clipId,
            positionMs: Math.max(0, Number(ev.positionMs) || 0),
            durationMs: ev.durationMs,
          });
        }
      }
      if (typeof ev.rate === 'number' && Number.isFinite(ev.rate) && ev.rate > 0) {
        setPodcastRate(ev.rate);
      }
    });
    return () => {
      sub.remove();
    };
  }, []);

  useEffect(() => {
    return () => {
      const id = playingPodcastIdRef.current;
      if (id) {
        void museNative.stopAudioFile?.(id).catch(() => undefined);
      }
    };
  }, []);

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await loadCurrentSection(true);
    } finally {
      setRefreshing(false);
    }
  }, [loadCurrentSection]);

  const handleSwitchSection = useCallback((next: MuseLibrarySection) => {
    void Haptics.selectionAsync?.().catch(() => undefined);
    setSearchQuery('');
    setFileSearchHits(null);
    setSection(next);
    if (isLibrarySubSection(next)) {
      setLastLibraryTab(next);
    }
  }, []);

  const handleOpenSpace = useCallback((sp: LibrarySpaceRow) => {
    void Haptics.selectionAsync?.().catch(() => undefined);
    const liveUrl = resolveMuseSpaceWebUrl({
      slug: sp.slug,
      hostMuse: sp.hostMuse,
      spaceId: sp.spaceId,
      url: sp.url,
    });
    if (!liveUrl) return;
    setSpaceWeb({
      visible: true,
      title: sp.title,
      url: liveUrl,
      slug: sp.slug,
      hostMuse: sp.hostMuse,
      spaceId: sp.spaceId,
      isShared: sp.isShared,
      runtime: sp.runtime,
      hasServerActions: sp.hasServerActions,
    });
  }, []);

  const handleOpenWorkspaceFile = useCallback(async (file: MuseWorkspaceFile) => {
    void Haptics.selectionAsync?.().catch(() => undefined);
    if (file.isDir) {
      await loadFiles(file.path);
      return;
    }
    const badge = fileExtBadge(file);
    if (badge === 'VID') {
      if (videoLoadingPath) return;
      setVideoLoadingPath(file.path);
      try {
        const fetched = await museNative.fetchChatMedia?.(accountId, file.url || file.path, 'video');
        if (fetched?.localUri) {
          const played = await museNative.presentVideoPlayer?.(fetched.localUri);
          if (played) return;
        }
      } catch { /* fall through */ } finally {
        setVideoLoadingPath(curr => (curr === file.path ? '' : curr));
      }
      if (file.url && /^https?:\/\//i.test(file.url)) {
        void openSmartUrl(file.url, { preferInAppSafari: true });
        return;
      }
      Alert.alert(t('无法播放视频'), t('暂未能加载该视频文件，请稍后重试。'));
      return;
    }
    if (badge === 'IMG') {
      const uri = await fetchMuseFeedMediaUri(accountId, file.url || file.path);
      if (uri) {
        setLightbox({ uri, title: file.name, filePath: file.path });
        return;
      }
    }
    if (looksTextReadable(file.name, file.mimeType || '') || badge === 'HTML' || badge === 'MD') {
      setDocViewer({ visible: true, title: file.name, extBadge: badge, loading: true, url: file.url, filePath: file.path });
      let primaryErr: unknown = null;
      try {
        const res = await readMuseWorkspaceFile(accountId, file.path);
        if (res.text !== undefined) {
          setDocViewer({
            visible: true,
            title: file.name,
            extBadge: badge,
            loading: false,
            text: res.text,
            url: file.url,
            filePath: file.path,
          });
          return;
        }
      } catch (err) {
        primaryErr = err;
      }
      try {
        const cached = await fetchMuseChatDocumentFile(accountId, file.url || file.path, file.name, file.mimeType);
        if (cached?.localUri) {
          const b64 = await readMuseChatDocumentBase64(cached.localUri).catch(() => null);
          const decodedText = b64 !== null ? decodeBase64ToUtf8(b64) : undefined;
          setDocViewer({
            visible: true,
            title: file.name,
            extBadge: badge,
            loading: false,
            ...(decodedText !== undefined ? { text: decodedText } : {}),
            localUri: cached.localUri,
            url: file.url,
            filePath: file.path,
          });
          return;
        }
      } catch {
        // Fall through to report primaryErr below.
      }
      setDocViewer({
        visible: true,
        title: file.name,
        extBadge: badge,
        loading: false,
        error: primaryErr instanceof Error ? primaryErr.message : t('无法读取该文件内容。'),
        url: file.url,
        filePath: file.path,
      });
      return;
    }
    // Binary document (PDF / PPTX / DOCX / XLSX)
    setDocViewer({ visible: true, title: file.name, extBadge: badge, loading: true, url: file.url, filePath: file.path });
    try {
      const res = await fetchMuseChatDocumentFile(accountId, file.url || file.path, file.name, file.mimeType);
      setDocViewer({
        visible: true,
        title: file.name,
        extBadge: badge,
        loading: false,
        localUri: res?.localUri,
        error: res?.localUri ? undefined : t('无法预览该文档。'),
        url: file.url,
        filePath: file.path,
      });
    } catch (err) {
      setDocViewer({
        visible: true,
        title: file.name,
        extBadge: badge,
        loading: false,
        error: err instanceof Error ? err.message : t('无法预览该文档。'),
        url: file.url,
        filePath: file.path,
      });
    }
  }, [accountId, loadFiles]);

  const handleOpenTextEditor = useCallback(async (file: MuseWorkspaceFile) => {
    setFilesBusy(true);
    let primaryErr: unknown = null;
    try {
      const res = await readMuseWorkspaceFile(accountId, file.path);
      if (res.text !== undefined) {
        setFileEditor({ path: res.path || file.path, name: file.name, content: res.text, saving: false });
        return;
      }
    } catch (err) {
      primaryErr = err;
    }
    try {
      const cached = await fetchMuseChatDocumentFile(accountId, file.url || file.path, file.name, file.mimeType);
      if (cached?.localUri) {
        const b64 = await readMuseChatDocumentBase64(cached.localUri).catch(() => null);
        if (b64 !== null) {
          setFileEditor({ path: file.path, name: file.name, content: decodeBase64ToUtf8(b64), saving: false });
          return;
        }
      }
      setFilesError(primaryErr instanceof Error ? primaryErr.message : t('读取文件失败。'));
    } catch (err) {
      setFilesError(err instanceof Error ? err.message : (primaryErr instanceof Error ? primaryErr.message : t('读取文件失败。')));
    } finally {
      setFilesBusy(false);
    }
  }, [accountId]);

  const handleUploadFile = useCallback(async () => {
    if (!accountId || filesBusy) return;
    setFilesBusy(true);
    setFilesError('');
    try {
      const picker = await import('expo-document-picker');
      const res = await picker.getDocumentAsync({ type: '*/*', copyToCacheDirectory: true });
      if (res.canceled || !res.assets?.[0]) return;
      const asset = res.assets[0];
      const { base64 } = await readAttachmentBase64({ uri: asset.uri, name: asset.name, file: asset.file });
      await uploadMuseWorkspaceFile(accountId, asset.name || 'file', base64, undefined, {
        targetDir: dirPath === '/' ? 'workspace/user/files' : dirPath,
        uniqueSuffix: false,
      });
      await loadFiles(dirPath);
    } catch (err) {
      setFilesError(err instanceof Error ? err.message : t('上传文件失败。'));
    } finally {
      setFilesBusy(false);
    }
  }, [accountId, dirPath, filesBusy, loadFiles]);

  const handleTogglePlayPodcast = useCallback(async (ep: MusePodcastEpisode) => {
    if (podcastBusyId) return;
    void Haptics.selectionAsync?.().catch(() => undefined);
    setSelectedPodcastId(ep.id);
    if (playingPodcastId === ep.id && typeof museNative.togglePlayAudioFile === 'function') {
      const source = ep.audioPath || ep.audioUrl || '';
      const res = await museNative.togglePlayAudioFile(ep.id, source, true).catch(() => null);
      if (res?.ok) {
        setPodcastPaused(res.status === 'paused');
        if (res.status === 'playing') setPlayingPodcastId(ep.id);
        return;
      }
      await museNative.stopAudioFile?.(ep.id).catch(() => undefined);
      setPlayingPodcastId('');
      setPodcastPaused(false);
      return;
    }
    if (playingPodcastId) {
      await museNative.stopAudioFile?.(playingPodcastId).catch(() => undefined);
      setPlayingPodcastId('');
      setPodcastPaused(false);
    }
    const source = ep.audioPath || ep.audioUrl || '';
    if (!source) {
      Alert.alert(t('无法播放'), t('该剧集暂未提供音频地址。'));
      return;
    }
    setPodcastBusyId(ep.id);
    try {
      let localUri = source;
      if (!/^file:\/\//i.test(source)) {
        const fetched = await museNative.fetchChatMedia?.(accountId, source, 'audio');
        if (fetched?.localUri) localUri = fetched.localUri;
      }
      if (/^file:\/\//i.test(localUri) && typeof museNative.togglePlayAudioFile === 'function') {
        const res = await museNative.togglePlayAudioFile(ep.id, localUri, true);
        if (res?.ok && res.status === 'playing') {
          setPlayingPodcastId(ep.id);
          setPodcastPaused(false);
          if (podcastRate !== 1) {
            void museNative.controlAudioFile?.(ep.id, null, null, podcastRate).catch(() => undefined);
          }
          return;
        }
      }
      if (/^https?:\/\//i.test(source)) {
        void openSmartUrl(source, { preferInAppSafari: true });
      }
    } catch (err) {
      setPodcastsError(err instanceof Error ? err.message : t('播放播客失败。'));
    } finally {
      setPodcastBusyId('');
    }
  }, [accountId, playingPodcastId, podcastBusyId, podcastRate]);

  const handlePodcastSeek = useCallback(async (ep: MusePodcastEpisode, targetMs: number) => {
    void Haptics.selectionAsync?.().catch(() => undefined);
    const clamped = Math.max(0, Math.round(targetMs));
    if (playingPodcastId !== ep.id) {
      await handleTogglePlayPodcast(ep);
    }
    const res = await museNative.controlAudioFile?.(ep.id, clamped, null, null).catch(() => null);
    if (res && typeof res.positionMs === 'number') {
      setPodcastPlaybackProgress(curr => ({
        clipId: ep.id,
        positionMs: res.positionMs ?? clamped,
        durationMs: (res.durationMs && res.durationMs > 0) ? res.durationMs : (curr?.durationMs || Math.round((ep.durationSec || 0) * 1000)),
      }));
    }
  }, [handleTogglePlayPodcast, playingPodcastId]);

  const handlePodcastSkip = useCallback(async (ep: MusePodcastEpisode, deltaMs: number) => {
    void Haptics.selectionAsync?.().catch(() => undefined);
    if (playingPodcastId !== ep.id) {
      if (deltaMs > 0) {
        await handleTogglePlayPodcast(ep);
        await museNative.controlAudioFile?.(ep.id, null, deltaMs, null).catch(() => undefined);
      }
      return;
    }
    await museNative.controlAudioFile?.(ep.id, null, deltaMs, null).catch(() => undefined);
  }, [handleTogglePlayPodcast, playingPodcastId]);

  const handleCyclePodcastRate = useCallback(async (ep: MusePodcastEpisode) => {
    void Haptics.selectionAsync?.().catch(() => undefined);
    const idx = PODCAST_RATES.indexOf(podcastRate as typeof PODCAST_RATES[number]);
    const nextRate = PODCAST_RATES[(idx + 1) % PODCAST_RATES.length];
    setPodcastRate(nextRate);
    if (playingPodcastId === ep.id) {
      await museNative.controlAudioFile?.(ep.id, null, null, nextRate).catch(() => undefined);
    }
  }, [playingPodcastId, podcastRate]);

  const handleOpenIdeaDetail = useCallback(async (card: MuseIdeaCard) => {
    void Haptics.selectionAsync?.().catch(() => undefined);
    setIdeaDetail(card);
    const initialSel: Record<string, boolean> = {};
    (card.packItems || []).forEach(it => { initialSel[it.id] = it.isSelected !== false; });
    setSelectedPackItemIds(initialSel);
    setIdeaDetailLoading(true);
    try {
      const full = await getMuseIdeaDetail(accountId, card.id);
      if (full) {
        const merged: MuseIdeaCard = {
          ...card,
          ...full,
          title: full.title || card.title,
          summary: full.summary || card.summary,
          section: full.section || card.section,
          category: full.category || card.category,
          iconUrl: full.iconUrl || card.iconUrl,
          previewImageUrl: full.previewImageUrl || card.previewImageUrl,
        };
        setIdeaDetail(merged);
        const nextSel: Record<string, boolean> = {};
        (merged.packItems || []).forEach(it => { nextSel[it.id] = it.isSelected !== false; });
        setSelectedPackItemIds(nextSel);
      }
    } finally {
      setIdeaDetailLoading(false);
    }
  }, [accountId]);

  const handleExecuteIdea = useCallback(async (card: MuseIdeaCard, selectedIds?: string[]) => {
    if (ideasBusyId) return;
    void Haptics.selectionAsync?.().catch(() => undefined);
    setIdeasBusyId(card.id);
    try {
      const useSelected = Array.isArray(selectedIds) && selectedIds.length > 0 && card.packItems && selectedIds.length < card.packItems.length;
      const res = await executeMuseIdeaCard(accountId, card.id, {
        mode: useSelected ? 'selectedItems' : 'full',
        itemIds: useSelected ? selectedIds : undefined,
        sessionId,
      });
      setIdeaDetail(null);
      if (res.ok) {
        navigation.goBack();
        return;
      }
      // Graceful fallback: dispatch prompt directly to chat
      sendChatAndReturn(card.prompt || card.title);
    } catch {
      setIdeaDetail(null);
      sendChatAndReturn(card.prompt || card.title);
    } finally {
      setIdeasBusyId('');
    }
  }, [accountId, ideasBusyId, navigation, sendChatAndReturn, sessionId]);

  const handleIdeaFeedback = useCallback(async (card: MuseIdeaCard, fb: 'feedback_up' | 'feedback_down') => {
    void Haptics.selectionAsync?.().catch(() => undefined);
    if (fb === 'feedback_down') {
      setIdeas(prev => prev.filter(x => x.id !== card.id));
      if (ideaDetail?.id === card.id) setIdeaDetail(null);
    }
    await sendMuseIdeaFeedback(accountId, card.id, fb).catch(() => false);
  }, [accountId, ideaDetail?.id]);

  const handleOpenFeedPromptEditor = useCallback(async () => {
    setFeedPromptOpen(true);
    const current = await getMuseFeedPrompt(accountId).catch(() => '');
    setFeedPromptDraft(current);
  }, [accountId]);

  const handleSaveFeedPrompt = useCallback(async () => {
    setFeedPromptSaving(true);
    try {
      const ok = await updateMuseFeedPrompt(accountId, feedPromptDraft);
      if (!ok) throw new Error(t('保存动态说明失败，请稍后重试。'));
      setFeedPromptOpen(false);
    } catch (err) {
      Alert.alert(t('保存失败'), err instanceof Error ? err.message : t('保存动态说明失败。'));
    } finally {
      setFeedPromptSaving(false);
    }
  }, [accountId, feedPromptDraft]);

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredSpaces = useMemo(() => {
    const base = normalizedQuery
      ? spaces.filter(s =>
          s.title.toLowerCase().includes(normalizedQuery)
          || (s.subtitle || '').toLowerCase().includes(normalizedQuery)
          || (s.slug || '').toLowerCase().includes(normalizedQuery),
        )
      : spaces;
    return base.slice().sort((a, b) => {
      if (spaceSort === 'title') return a.title.localeCompare(b.title);
      return (b.updatedAtMs || 0) - (a.updatedAtMs || 0);
    });
  }, [normalizedQuery, spaceSort, spaces]);

  const filteredDocs = useMemo(() => {
    const base = docs.filter(d => {
      const b = fileExtBadge(d);
      if (b === 'IMG' || b === 'VID') return false;
      if (!normalizedQuery) return true;
      return d.name.toLowerCase().includes(normalizedQuery) || d.path.toLowerCase().includes(normalizedQuery);
    });
    return base.slice().sort((a, b) => {
      const pa = pinnedDocKeys[a.path] ? 1 : 0;
      const pb = pinnedDocKeys[b.path] ? 1 : 0;
      if (pa !== pb) return pb - pa;
      return (b.modifiedAtMs || 0) - (a.modifiedAtMs || 0);
    });
  }, [docs, normalizedQuery, pinnedDocKeys]);

  const filteredImages = useMemo(
    () => (normalizedQuery ? images.filter(f => f.name.toLowerCase().includes(normalizedQuery)) : images),
    [images, normalizedQuery],
  );

  const filteredVideos = useMemo(
    () => (normalizedQuery ? videos.filter(f => f.name.toLowerCase().includes(normalizedQuery)) : videos),
    [videos, normalizedQuery],
  );

  const filteredPodcasts = useMemo(
    () => (normalizedQuery
      ? podcasts.filter(p =>
          p.title.toLowerCase().includes(normalizedQuery)
          || (p.summary || '').toLowerCase().includes(normalizedQuery)
          || (p.feedName || '').toLowerCase().includes(normalizedQuery),
        )
      : podcasts),
    [normalizedQuery, podcasts],
  );

  const filteredFeedItems = useMemo(
    () => (normalizedQuery
      ? feedItems.filter(item =>
          item.title.toLowerCase().includes(normalizedQuery)
          || (item.summary || '').toLowerCase().includes(normalizedQuery)
          || (item.kicker || '').toLowerCase().includes(normalizedQuery)
          || (item.category || '').toLowerCase().includes(normalizedQuery),
        )
      : feedItems),
    [feedItems, normalizedQuery],
  );

  const filteredIdeas = useMemo(
    () => (normalizedQuery
      ? ideas.filter(i =>
          i.title.toLowerCase().includes(normalizedQuery)
          || (i.summary || '').toLowerCase().includes(normalizedQuery)
          || (i.category || '').toLowerCase().includes(normalizedQuery)
          || (i.section || '').toLowerCase().includes(normalizedQuery),
        )
      : ideas),
    [ideas, normalizedQuery],
  );

  const groupedIdeaRows = useMemo(() => {
    const out: Array<{ type: 'header'; key: string; title: string } | { type: 'idea'; key: string; idea: MuseIdeaCard }> = [];
    const buckets = new Map<string, MuseIdeaCard[]>();
    for (const idea of filteredIdeas) {
      const sec = idea.section || '';
      const arr = buckets.get(sec);
      if (arr) arr.push(idea);
      else buckets.set(sec, [idea]);
    }
    const showHeaders = buckets.size > 1 || (buckets.size === 1 && !buckets.has(''));
    for (const [secTitle, list] of buckets.entries()) {
      if (showHeaders && secTitle) {
        out.push({ type: 'header', key: `hdr:${secTitle}`, title: secTitle });
      }
      for (const idea of list) {
        out.push({ type: 'idea', key: `idea:${idea.id}`, idea });
      }
    }
    return out;
  }, [filteredIdeas]);

  const heroPodcast = useMemo(
    () => filteredPodcasts.find(p => p.id === (playingPodcastId || selectedPodcastId)) || filteredPodcasts[0] || null,
    [filteredPodcasts, playingPodcastId, selectedPodcastId],
  );

  const activeTopMode: 'library' | 'feed' | 'ideas' | 'goals' = isLibrarySubSection(section) ? 'library' : section;
  const pageTitle = activeTopMode === 'library'
    ? t('资源库')
    : activeTopMode === 'feed'
      ? t('动态')
      : activeTopMode === 'ideas'
        ? t('点子')
        : t('目标');

  const isCurrentLoading =
    (section === 'spaces' && spacesLoading)
    || (section === 'documents' && docsLoading)
    || ((section === 'images' || section === 'video') && mediaLoading)
    || (section === 'podcasts' && podcastsLoading)
    || (section === 'files' && filesLoading)
    || (section === 'feed' && feedLoading)
    || (section === 'ideas' && ideasLoading);

  return (
    <Page
      title={botName ? `${botName} · ${pageTitle}` : pageTitle}
      right={
        <Pressable
          testID="muse-library-refresh"
          accessibilityRole="button"
          accessibilityLabel={t('刷新')}
          onPress={() => void handleRefresh()}
          style={({ pressed }) => [styles.navBtn, pressed && styles.pressed]}
        >
          {isCurrentLoading || refreshing ? (
            <ActivityIndicator size="small" color={C.text} />
          ) : (
            <RefreshIcon size={15} color={C.text} />
          )}
        </Pressable>
      }
    >
      <View style={styles.container} testID="muse-library-screen">
        {/* Top Mode Switcher: 资源库 / 动态 / 点子 / 目标 */}
        <View style={styles.topModeBar}>
          {TOP_MODES.map(m => {
            const active = activeTopMode === m.id;
            return (
              <Pressable
                key={m.id}
                testID={`muse-lib-mode-${m.id}`}
                onPress={() => handleSwitchSection(m.id === 'library' ? lastLibraryTab : m.defaultSection)}
                style={[styles.topModeBtn, active && styles.topModeBtnActive]}
              >
                <Text style={[styles.topModeText, active && styles.topModeTextActive]} numberOfLines={1}>
                  {t(m.label)}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {/* Sub-tabs inside 资源库 (matching live muse.ai/library) */}
        {activeTopMode === 'library' ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.subTabRow}
            style={styles.subTabWrap}
          >
            {LIBRARY_SUBTABS.map(tab => {
              const active = section === tab.id;
              return (
                <Pressable
                  key={tab.id}
                  testID={`muse-lib-tab-${tab.id}`}
                  onPress={() => handleSwitchSection(tab.id)}
                  style={[styles.subTabPill, active && styles.subTabPillActive]}
                >
                  <Text style={[styles.subTabText, active && styles.subTabTextActive]}>{t(tab.label)}</Text>
                </Pressable>
              );
            })}
          </ScrollView>
        ) : null}

        {/* Global Search Bar (for Library, Feed & Ideas) */}
        {section !== 'goals' ? (
          <View style={styles.searchRow}>
            <SearchIcon size={14} color={INK.meta} />
            <TextInput
              testID="muse-library-search"
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder={
                section === 'files'
                  ? t('搜索系统文件（回车全库搜索）…')
                  : section === 'podcasts'
                    ? t('搜索播客剧集…')
                    : section === 'feed'
                      ? t('搜索动态内容…')
                      : section === 'ideas'
                        ? t('搜索点子灵感…')
                        : t('搜索资源库…')
              }
              placeholderTextColor={INK.meta}
              style={styles.searchInput}
              returnKeyType="search"
              onSubmitEditing={() => {
                if (section === 'files' && searchQuery.trim()) {
                  setFilesLoading(true);
                  void searchMuseWorkspace(accountId, searchQuery.trim())
                    .then(res => setFileSearchHits(res.files || []))
                    .catch(err => setFilesError(err instanceof Error ? err.message : t('搜索失败。')))
                    .finally(() => setFilesLoading(false));
                }
              }}
            />
            {searchQuery ? (
              <Pressable
                onPress={() => {
                  setSearchQuery('');
                  setFileSearchHits(null);
                }}
                hitSlop={8}
              >
                <CloseIcon size={13} color={INK.meta} />
              </Pressable>
            ) : null}
          </View>
        ) : null}

        {/* SECTION: SPACES */}
        {section === 'spaces' ? (
          <FlatList
            data={spaceLayout === 'grid'
              ? Array.from({ length: Math.ceil(filteredSpaces.length / 2) }, (_, i) => filteredSpaces.slice(i * 2, i * 2 + 2))
              : filteredSpaces.map(item => [item])}
            keyExtractor={pair => pair.map(p => p.key).join('|')}
            contentContainerStyle={styles.listContent}
            showsVerticalScrollIndicator={false}
            removeClippedSubviews={Platform.OS === 'ios'}
            initialNumToRender={6}
            maxToRenderPerBatch={6}
            windowSize={5}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void handleRefresh()} tintColor={C.text2} />}
            ListHeaderComponent={
              <View style={styles.sectionToolbar}>
                <View style={styles.toolbarLeft}>
                  <Pressable
                    onPress={() => setSpaceSort(s => (s === 'recent' ? 'title' : 'recent'))}
                    style={({ pressed }) => [styles.toolChip, pressed && styles.pressed]}
                  >
                    <Text style={styles.toolChipText}>
                      {spaceSort === 'recent' ? t('按最近排序') : t('按标题排序')}
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() => setSpaceLayout(l => (l === 'grid' ? 'list' : 'grid'))}
                    style={({ pressed }) => [styles.toolChip, pressed && styles.pressed]}
                  >
                    <Text style={styles.toolChipText}>
                      {spaceLayout === 'grid' ? t('列表视图') : t('网格视图')}
                    </Text>
                  </Pressable>
                </View>
                <Pressable
                  testID="muse-lib-create-space"
                  onPress={() => prefillChatAndReturn(t('请帮我创建一个新的交互空间：'))}
                  style={({ pressed }) => [styles.createCtaBtn, pressed && styles.pressed]}
                >
                  <PlusIcon size={12} color={INK.onPaper} />
                  <Text style={styles.createCtaText}>{t('创建空间')}</Text>
                </Pressable>
              </View>
            }
            ListEmptyComponent={
              spacesLoading ? (
                <View style={styles.emptyCard}>
                  <ActivityIndicator size="small" color={C.text} />
                  <Text style={styles.emptySub}>{t('正在加载空间…')}</Text>
                </View>
              ) : (
                <View style={styles.emptyCard}>
                  <GridIcon size={24} color={C.blue} />
                  <Text style={styles.emptyTitle}>{spacesError || t('暂无空间')}</Text>
                  <Text style={styles.emptySub}>{t('点击右上角「创建空间」，让 Muse 为你生成专属交互网页与应用。')}</Text>
                </View>
              )
            }
            renderItem={({ item: pair }) =>
              spaceLayout === 'grid' ? (
                <View style={styles.gridRow}>
                  {pair.map(sp => (
                    <View key={sp.key} style={styles.spaceGridCard}>
                      <Pressable onPress={() => handleOpenSpace(sp)} style={({ pressed }) => [pressed && styles.pressed]}>
                        <View style={[styles.spacePreviewBox, { backgroundColor: sp.isShared ? '#8b5cf616' : '#2563eb14' }]}>
                          {sp.isShared ? <SparklesIcon size={24} color="#8b5cf6" /> : <GridIcon size={24} color="#2563eb" />}
                          <AsyncMediaThumb
                            accountId={accountId}
                            rawUrl={sp.previewImageUrl}
                            slug={sp.slug}
                            hostMuse={sp.hostMuse}
                            spaceId={sp.spaceId}
                            title={sp.title}
                            url={sp.url}
                            mode="cover"
                            style={styles.thumbFill}
                          />
                        </View>
                        <View style={styles.spaceCardFooter}>
                          <View style={styles.spaceGlyphBox}>
                            <AsyncMediaThumb
                              accountId={accountId}
                              rawUrl={sp.iconUrl}
                              slug={sp.slug}
                              hostMuse={sp.hostMuse}
                              spaceId={sp.spaceId}
                              title={sp.title}
                              url={sp.url}
                              mode="icon"
                              style={styles.glyphImg}
                            />
                          </View>
                          <View style={{ flex: 1, minWidth: 0 }}>
                            <Text numberOfLines={1} style={styles.cardTitle}>{sp.title}</Text>
                            <Text numberOfLines={1} style={styles.cardSub}>
                              {[sp.isShared ? t('共享') : t('空间'), formatRelTime(sp.updatedAtMs)].filter(Boolean).join(' · ')}
                            </Text>
                          </View>
                        </View>
                      </Pressable>
                      <View style={styles.cardActionStrip}>
                        {!sp.isShared && sp.slug ? (
                          <Pressable
                            onPress={() => {
                              setRenamingSpace(sp);
                              setRenameSpaceDraft(sp.title);
                            }}
                            style={({ pressed }) => [styles.microBtn, pressed && styles.pressed]}
                          >
                            <Text style={styles.microBtnText}>{t('重命名')}</Text>
                          </Pressable>
                        ) : null}
                        <Pressable
                          onPress={() => prefillChatAndReturn(t('关于空间「{0}」，请帮我优化：', { '0': sp.title }))}
                          style={({ pressed }) => [styles.microBtn, pressed && styles.pressed]}
                        >
                          <Text style={styles.microBtnText}>{t('对话')}</Text>
                        </Pressable>
                        {sp.slug ? (
                          <Pressable
                            onPress={() => {
                              Alert.alert(
                                sp.isShared ? t('退出共享空间') : t('删除空间'),
                                sp.isShared
                                  ? t('确定退出共享空间「{0}」吗？', { '0': sp.title })
                                  : t('确定删除空间「{0}」吗？此操作不可恢复。', { '0': sp.title }),
                                [
                                  { text: t('取消'), style: 'cancel' },
                                  {
                                    text: sp.isShared ? t('退出') : t('删除'),
                                    style: 'destructive',
                                    onPress: () => {
                                      void deleteMuseSpace(accountId, sp.slug!, sp.isShared)
                                        .then(ok => {
                                          if (ok) {
                                            clearCachedMuseStaticSpaceHtml(accountId, sp.slug!);
                                            invalidateMuseSpacesHubCache({ accountId, slug: sp.slug!, remove: true });
                                            setSpaces(prev => prev.filter(x => x.key !== sp.key));
                                          } else {
                                            Alert.alert(t('操作失败'), t('未能移除该空间，请稍后重试。'));
                                          }
                                        });
                                    },
                                  },
                                ],
                              );
                            }}
                            style={({ pressed }) => [styles.microDangerBtn, pressed && styles.pressed]}
                          >
                            <TrashIcon size={11} color="#dc2626" />
                          </Pressable>
                        ) : null}
                      </View>
                    </View>
                  ))}
                  {pair.length === 1 ? <View style={{ flex: 1 }} /> : null}
                </View>
              ) : (
                pair.map(sp => (
                  <View key={sp.key} style={styles.rowCard}>
                    <Pressable
                      onPress={() => handleOpenSpace(sp)}
                      style={({ pressed }) => [{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 11, minWidth: 0 }, pressed && styles.pressed]}
                    >
                      <View style={styles.rowIconBox}>
                        {sp.isShared ? <SparklesIcon size={17} color="#8b5cf6" /> : <GridIcon size={17} color="#2563eb" />}
                        <AsyncMediaThumb
                          accountId={accountId}
                          rawUrl={sp.iconUrl}
                          slug={sp.slug}
                          hostMuse={sp.hostMuse}
                          spaceId={sp.spaceId}
                          title={sp.title}
                          url={sp.url}
                          mode="icon"
                          style={styles.glyphImgAbs}
                        />
                      </View>
                      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                        <Text numberOfLines={1} style={styles.cardTitle}>{sp.title}</Text>
                        <Text numberOfLines={1} style={styles.cardSub}>
                          {sp.subtitle || (sp.isShared ? t('共享空间') : t('Muse 空间'))}
                        </Text>
                      </View>
                    </Pressable>
                    <View style={styles.rowActions}>
                      {!sp.isShared && sp.slug ? (
                        <Pressable
                          onPress={() => {
                            setRenamingSpace(sp);
                            setRenameSpaceDraft(sp.title);
                          }}
                          style={({ pressed }) => [styles.microBtn, pressed && styles.pressed]}
                        >
                          <Text style={styles.microBtnText}>{t('重命名')}</Text>
                        </Pressable>
                      ) : null}
                      {sp.slug ? (
                        <Pressable
                          onPress={() => {
                            Alert.alert(
                              sp.isShared ? t('退出共享空间') : t('删除空间'),
                              sp.isShared
                                ? t('确定退出共享空间「{0}」吗？', { '0': sp.title })
                                : t('确定删除空间「{0}」吗？此操作不可恢复。', { '0': sp.title }),
                              [
                                { text: t('取消'), style: 'cancel' },
                                {
                                  text: sp.isShared ? t('退出') : t('删除'),
                                  style: 'destructive',
                                  onPress: () => {
                                    void deleteMuseSpace(accountId, sp.slug!, sp.isShared)
                                      .then(ok => {
                                        if (ok) {
                                          clearCachedMuseStaticSpaceHtml(accountId, sp.slug!);
                                          invalidateMuseSpacesHubCache({ accountId, slug: sp.slug!, remove: true });
                                          setSpaces(prev => prev.filter(x => x.key !== sp.key));
                                        } else {
                                          Alert.alert(t('操作失败'), t('未能移除该空间，请稍后重试。'));
                                        }
                                      });
                                  },
                                },
                              ],
                            );
                          }}
                          style={({ pressed }) => [styles.microDangerBtn, pressed && styles.pressed]}
                        >
                          <TrashIcon size={11} color="#dc2626" />
                        </Pressable>
                      ) : null}
                    </View>
                  </View>
                ))
              )
            }
          />
        ) : null}

        {/* SECTION: DOCUMENTS */}
        {section === 'documents' ? (
          <FlatList
            data={filteredDocs}
            keyExtractor={item => item.path}
            contentContainerStyle={styles.listContent}
            showsVerticalScrollIndicator={false}
            removeClippedSubviews={Platform.OS === 'ios'}
            initialNumToRender={10}
            maxToRenderPerBatch={10}
            windowSize={5}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void handleRefresh()} tintColor={C.text2} />}
            ListHeaderComponent={
              <View style={styles.sectionToolbar}>
                <Text style={styles.sectionCountText}>{t('共 {0} 份文档与产物', { '0': String(filteredDocs.length) })}</Text>
                <Pressable
                  testID="muse-lib-create-doc"
                  onPress={() => prefillChatAndReturn(t('请帮我起草一份文档：'))}
                  style={({ pressed }) => [styles.createCtaBtn, pressed && styles.pressed]}
                >
                  <PlusIcon size={12} color={INK.onPaper} />
                  <Text style={styles.createCtaText}>{t('创建文档')}</Text>
                </Pressable>
              </View>
            }
            ListEmptyComponent={
              docsLoading ? (
                <View style={styles.emptyCard}><ActivityIndicator size="small" color={C.text} /></View>
              ) : (
                <View style={styles.emptyCard}>
                  <FileIcon size={24} color="#4f46e5" />
                  <Text style={styles.emptyTitle}>{docsError || t('暂无文档产物')}</Text>
                  <Text style={styles.emptySub}>{t('Muse 生成的报告、幻灯片、PDF 和网页文档都会汇总在这里。')}</Text>
                </View>
              )
            }
            renderItem={({ item: doc }) => {
              const badge = fileExtBadge(doc);
              const isPinned = Boolean(pinnedDocKeys[doc.path]);
              return (
                <View style={styles.rowCard}>
                  <Pressable
                    onPress={() => void handleOpenWorkspaceFile(doc)}
                    style={({ pressed }) => [{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 11, minWidth: 0 }, pressed && styles.pressed]}
                  >
                    <View style={styles.extBadgeBox}>
                      <Text style={styles.extBadgeText}>{badge}</Text>
                    </View>
                    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                      <Text numberOfLines={1} style={styles.cardTitle}>
                        {isPinned ? `📌 ${doc.name}` : doc.name}
                      </Text>
                      <Text numberOfLines={1} style={styles.cardSub}>
                        {[formatBytes(doc.sizeBytes), formatRelTime(doc.modifiedAtMs), doc.path].filter(Boolean).join(' · ')}
                      </Text>
                    </View>
                  </Pressable>
                  <View style={styles.rowActions}>
                    <Pressable
                      onPress={() => {
                        const next = !isPinned;
                        setPinnedDocKeys(prev => ({ ...prev, [doc.path]: next }));
                        void pinMuseArtifact(accountId, doc.path, next).catch(() => false);
                      }}
                      style={({ pressed }) => [styles.microBtn, isPinned && styles.microBtnActive, pressed && styles.pressed]}
                    >
                      <PinIcon size={11} color={isPinned ? C.blue : C.text2} />
                    </Pressable>
                    <Pressable
                      onPress={() => {
                        Alert.alert(t('删除文档'), t('确定删除「{0}」吗？', { '0': doc.name }), [
                          { text: t('取消'), style: 'cancel' },
                          {
                            text: t('删除'),
                            style: 'destructive',
                            onPress: () => {
                              void removeMuseArtifact(accountId, doc.path)
                                .then(ok => (ok ? true : deleteMuseWorkspaceEntry(accountId, doc.path, false).then(() => true).catch(() => false)))
                                .then(() => setDocs(prev => prev.filter(x => x.path !== doc.path)));
                            },
                          },
                        ]);
                      }}
                      style={({ pressed }) => [styles.microDangerBtn, pressed && styles.pressed]}
                    >
                      <TrashIcon size={11} color="#dc2626" />
                    </Pressable>
                  </View>
                </View>
              );
            }}
          />
        ) : null}

        {/* SECTION: IMAGES */}
        {section === 'images' ? (
          <FlatList
            data={Array.from({ length: Math.ceil(filteredImages.length / 2) }, (_, i) => filteredImages.slice(i * 2, i * 2 + 2))}
            keyExtractor={pair => pair.map(p => p.path).join('|')}
            contentContainerStyle={styles.listContent}
            showsVerticalScrollIndicator={false}
            removeClippedSubviews={Platform.OS === 'ios'}
            initialNumToRender={6}
            maxToRenderPerBatch={6}
            windowSize={5}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void handleRefresh()} tintColor={C.text2} />}
            ListHeaderComponent={
              <View style={styles.sectionToolbar}>
                <Text style={styles.sectionCountText}>{t('共 {0} 张图片', { '0': String(filteredImages.length) })}</Text>
                <Pressable
                  onPress={() => prefillChatAndReturn(t('请帮我生成一张图片：'))}
                  style={({ pressed }) => [styles.createCtaBtn, pressed && styles.pressed]}
                >
                  <PlusIcon size={12} color={INK.onPaper} />
                  <Text style={styles.createCtaText}>{t('创建图片')}</Text>
                </Pressable>
              </View>
            }
            ListEmptyComponent={
              mediaLoading ? (
                <View style={styles.emptyCard}><ActivityIndicator size="small" color={C.text} /></View>
              ) : (
                <View style={styles.emptyCard}>
                  <PhotoIcon size={24} color="#0891b2" />
                  <Text style={styles.emptyTitle}>{mediaError || t('暂无图片媒体')}</Text>
                  <Text style={styles.emptySub}>{t('Muse 生成或保存的图片会显示在这里，轻点可高清预览与分享。')}</Text>
                </View>
              )
            }
            renderItem={({ item: pair }) => (
              <View style={styles.gridRow}>
                {pair.map(img => (
                  <Pressable
                    key={img.path}
                    onPress={() => void handleOpenWorkspaceFile(img)}
                    style={({ pressed }) => [styles.mediaGridCard, pressed && styles.pressed]}
                  >
                    <View style={styles.mediaThumbBox}>
                      <PhotoIcon size={22} color={INK.meta} />
                      <AsyncMediaThumb
                        accountId={accountId}
                        rawUrl={img.url || img.path}
                        mode="media"
                        style={styles.thumbFill}
                      />
                    </View>
                    <Text numberOfLines={1} style={styles.mediaCaption}>{img.name}</Text>
                  </Pressable>
                ))}
                {pair.length === 1 ? <View style={{ flex: 1 }} /> : null}
              </View>
            )}
          />
        ) : null}

        {/* SECTION: VIDEO */}
        {section === 'video' ? (
          <FlatList
            data={filteredVideos}
            keyExtractor={item => item.path}
            contentContainerStyle={styles.listContent}
            showsVerticalScrollIndicator={false}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void handleRefresh()} tintColor={C.text2} />}
            ListHeaderComponent={
              <View style={styles.sectionToolbar}>
                <Text style={styles.sectionCountText}>{t('共 {0} 个视频', { '0': String(filteredVideos.length) })}</Text>
                <Pressable
                  onPress={() => prefillChatAndReturn(t('请帮我生成一段视频：'))}
                  style={({ pressed }) => [styles.createCtaBtn, pressed && styles.pressed]}
                >
                  <PlusIcon size={12} color={INK.onPaper} />
                  <Text style={styles.createCtaText}>{t('创建视频')}</Text>
                </Pressable>
              </View>
            }
            ListEmptyComponent={
              mediaLoading ? (
                <View style={styles.emptyCard}><ActivityIndicator size="small" color={C.text} /></View>
              ) : (
                <View style={styles.emptyCard}>
                  <MonitorIcon size={24} color="#0ea5e9" />
                  <Text style={styles.emptyTitle}>{mediaError || t('暂无视频内容')}</Text>
                  <Text style={styles.emptySub}>{t('Muse 生成的视频片段将展示在这里并支持原生全屏播放。')}</Text>
                </View>
              )
            }
            renderItem={({ item: vid }) => {
              const isVidLoading = videoLoadingPath === vid.path;
              return (
                <View style={styles.rowCard}>
                  <Pressable
                    disabled={isVidLoading}
                    onPress={() => void handleOpenWorkspaceFile(vid)}
                    style={({ pressed }) => [{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 11, minWidth: 0 }, pressed && styles.pressed]}
                  >
                    <View style={[styles.extBadgeBox, { backgroundColor: '#0ea5e918', overflow: 'hidden', position: 'relative' }]}>
                      <Text style={[styles.extBadgeText, { color: '#0ea5e9' }]}>VID</Text>
                      <AsyncMediaThumb
                        accountId={accountId}
                        rawUrl={vid.url || vid.path}
                        mode="media"
                        style={styles.thumbFill}
                      />
                    </View>
                    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                      <Text numberOfLines={1} style={styles.cardTitle}>{vid.name}</Text>
                      <Text numberOfLines={1} style={styles.cardSub}>
                        {[formatBytes(vid.sizeBytes), formatRelTime(vid.modifiedAtMs)].filter(Boolean).join(' · ') || vid.path}
                      </Text>
                    </View>
                    {isVidLoading ? (
                      <ActivityIndicator size="small" color="#0ea5e9" />
                    ) : null}
                  </Pressable>
                  <Pressable
                    onPress={() => {
                      Alert.alert(t('删除视频'), t('确定删除「{0}」吗？', { '0': vid.name }), [
                        { text: t('取消'), style: 'cancel' },
                        {
                          text: t('删除'),
                          style: 'destructive',
                          onPress: () => {
                            void deleteMuseWorkspaceEntry(accountId, vid.path, false)
                              .then(() => setVideos(prev => prev.filter(x => x.path !== vid.path)))
                              .catch(() => undefined);
                          },
                        },
                      ]);
                    }}
                    style={({ pressed }) => [styles.microDangerBtn, pressed && styles.pressed]}
                  >
                    <TrashIcon size={11} color="#dc2626" />
                  </Pressable>
                </View>
              );
            }}
          />
        ) : null}

        {/* SECTION: PODCASTS */}
        {section === 'podcasts' ? (
          <FlatList
            data={filteredPodcasts}
            keyExtractor={item => item.id}
            contentContainerStyle={styles.listContent}
            showsVerticalScrollIndicator={false}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void handleRefresh()} tintColor={C.text2} />}
            ListHeaderComponent={
              <View style={{ gap: 12 }}>
                {heroPodcast ? (() => {
                  const isActiveHero = playingPodcastId === heroPodcast.id;
                  const isPlayingHero = isActiveHero && !podcastPaused;
                  const isBusyHero = podcastBusyId === heroPodcast.id;
                  const progressMatch = podcastPlaybackProgress?.clipId === heroPodcast.id ? podcastPlaybackProgress : null;
                  const totalMs = Math.max(
                    progressMatch?.durationMs || 0,
                    heroPodcast.durationSec ? Math.round(heroPodcast.durationSec * 1000) : 0,
                  );
                  const posMs = progressMatch ? progressMatch.positionMs : 0;
                  const ratio = totalMs > 0 ? Math.min(1, Math.max(0, posMs / totalMs)) : 0;
                  const rateLabel = `${podcastRate % 1 === 0 ? podcastRate.toFixed(0) : podcastRate}x`;
                  return (
                    <View testID="muse-podcast-hero-player" style={styles.podHeroCard}>
                      <View style={styles.podHeroTop}>
                        <View style={styles.podHeroArtBox}>
                          <SparklesIcon size={28} color="rgba(255,255,255,0.85)" />
                          {heroPodcast.coverUrl ? (
                            <AsyncMediaThumb
                              accountId={accountId}
                              rawUrl={heroPodcast.coverUrl}
                              mode="media"
                              style={styles.thumbFill}
                            />
                          ) : null}
                        </View>
                        <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
                          <Text numberOfLines={1} style={styles.podHeroShowLabel}>
                            {heroPodcast.feedName || podcastFeed?.title || t('Muse 播客')}
                          </Text>
                          <Text numberOfLines={2} style={styles.podHeroTitle}>{heroPodcast.title}</Text>
                          {heroPodcast.summary ? (
                            <Text numberOfLines={2} style={styles.podHeroSub}>{heroPodcast.summary}</Text>
                          ) : null}
                        </View>
                      </View>
                      <Pressable
                        accessibilityRole="adjustable"
                        accessibilityLabel={t('播客进度条')}
                        onLayout={ev => setHeroTrackWidth(ev.nativeEvent.layout.width)}
                        onPress={ev => {
                          if (!heroTrackWidth || totalMs <= 0) return;
                          const pct = Math.min(1, Math.max(0, ev.nativeEvent.locationX / heroTrackWidth));
                          void handlePodcastSeek(heroPodcast, pct * totalMs);
                        }}
                        style={styles.podHeroSeekHit}
                      >
                        <View style={styles.podHeroTrack}>
                          <View style={[styles.podHeroFill, { width: `${Math.round(ratio * 1000) / 10}%` }]} />
                          <View style={[styles.podHeroKnob, { left: `${Math.min(97, Math.max(0, Math.round(ratio * 1000) / 10))}%` }]} />
                        </View>
                      </Pressable>
                      <View style={styles.podHeroTimeRow}>
                        <Text style={styles.podHeroTimeText}>{formatDuration(posMs / 1000) || '0:00'}</Text>
                        <Text style={styles.podHeroTimeText}>{formatDuration(totalMs / 1000) || '--:--'}</Text>
                      </View>
                      <View style={styles.podHeroControls}>
                        <Pressable
                          testID="muse-podcast-rate-btn"
                          accessibilityRole="button"
                          onPress={() => void handleCyclePodcastRate(heroPodcast)}
                          style={({ pressed }) => [styles.podHeroRatePill, pressed && styles.pressed]}
                        >
                          <Text style={styles.podHeroRateText}>{rateLabel}</Text>
                        </Pressable>
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={t('后退 15 秒')}
                          onPress={() => void handlePodcastSkip(heroPodcast, -15000)}
                          style={({ pressed }) => [styles.podHeroSkipPill, !isActiveHero && { opacity: 0.48 }, pressed && styles.pressed]}
                        >
                          <Text style={styles.podHeroSkipText}>-15s</Text>
                        </Pressable>
                        <Pressable
                          testID="muse-podcast-hero-play-btn"
                          accessibilityRole="button"
                          accessibilityLabel={isPlayingHero ? t('暂停播客') : t('播放播客')}
                          disabled={isBusyHero}
                          onPress={() => void handleTogglePlayPodcast(heroPodcast)}
                          style={({ pressed }) => [styles.podHeroPlayBtn, pressed && styles.pressed]}
                        >
                          {isBusyHero ? (
                            <ActivityIndicator size="small" color="#0A84FF" />
                          ) : isPlayingHero ? (
                            <PauseGlyph size={20} color="#0A84FF" />
                          ) : (
                            <PlayGlyph size={20} color="#0A84FF" />
                          )}
                        </Pressable>
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={t('前进 15 秒')}
                          onPress={() => void handlePodcastSkip(heroPodcast, 15000)}
                          style={({ pressed }) => [styles.podHeroSkipPill, !isActiveHero && { opacity: 0.48 }, pressed && styles.pressed]}
                        >
                          <Text style={styles.podHeroSkipText}>+15s</Text>
                        </Pressable>
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={t('在会话中讨论')}
                          onPress={() => prefillChatAndReturn(t('关于播客「{0}」，我想和你聊聊：', { '0': heroPodcast.title }))}
                          style={({ pressed }) => [styles.podHeroIconPill, pressed && styles.pressed]}
                        >
                          <ChatBubbleIcon size={15} color="#ffffff" />
                        </Pressable>
                      </View>
                    </View>
                  );
                })() : null}

                {(podcastFeed?.rssUrl || podcastFeed?.spotifyUrl || podcastFeed?.appleUrl) ? (
                  <View style={styles.podSubscribeCard}>
                    <Text style={styles.podSubscribeLabel}>{t('订阅播客')}</Text>
                    <View style={styles.toolbarLeft}>
                      {podcastFeed.spotifyUrl ? (
                        <Pressable
                          onPress={() => void openSmartUrl(podcastFeed.spotifyUrl!, { preferInAppSafari: true })}
                          style={({ pressed }) => [styles.podSubChip, pressed && styles.pressed]}
                        >
                          <Text style={styles.podSubChipText}>Spotify</Text>
                        </Pressable>
                      ) : null}
                      {podcastFeed.appleUrl ? (
                        <Pressable
                          onPress={() => void openSmartUrl(podcastFeed.appleUrl!, { preferInAppSafari: true })}
                          style={({ pressed }) => [styles.podSubChip, pressed && styles.pressed]}
                        >
                          <Text style={styles.podSubChipText}>Apple Podcasts</Text>
                        </Pressable>
                      ) : null}
                      {podcastFeed.rssUrl ? (
                        <Pressable
                          onPress={() => {
                            void Clipboard.setStringAsync(podcastFeed.rssUrl!).catch(() => undefined);
                            Alert.alert(t('已复制 RSS 订阅地址'));
                          }}
                          style={({ pressed }) => [styles.podSubChip, pressed && styles.pressed]}
                        >
                          <Text style={styles.podSubChipText}>{t('复制 RSS')}</Text>
                        </Pressable>
                      ) : null}
                    </View>
                  </View>
                ) : null}

                <View style={styles.sectionToolbar}>
                  <Text style={styles.sectionCountText}>{t('所有剧集 · {0}', { '0': String(filteredPodcasts.length) })}</Text>
                  <Pressable
                    onPress={() => prefillChatAndReturn(t('请帮我制作一期播客，主题是：'))}
                    style={({ pressed }) => [styles.createCtaBtn, pressed && styles.pressed]}
                  >
                    <PlusIcon size={12} color={INK.onPaper} />
                    <Text style={styles.createCtaText}>{t('创建播客')}</Text>
                  </Pressable>
                </View>
              </View>
            }
            ListEmptyComponent={
              podcastsLoading ? (
                <View style={styles.emptyCard}><ActivityIndicator size="small" color={C.text} /></View>
              ) : (
                <View style={styles.emptyCard}>
                  <SparklesIcon size={24} color="#0A84FF" />
                  <Text style={styles.emptyTitle}>{podcastsError || t('暂无播客剧集')}</Text>
                  <Text style={styles.emptySub}>{t('让 Muse 为你生成每日简报播客后，可在这里随时收听与管理。')}</Text>
                </View>
              )
            }
            renderItem={({ item: ep, index }) => {
              const isSelected = heroPodcast?.id === ep.id;
              const isActive = playingPodcastId === ep.id;
              const isPlaying = isActive && !podcastPaused;
              const isBusy = podcastBusyId === ep.id;
              const durLabel = formatMinutesLabel(ep.durationSec) || formatDuration(ep.durationSec);
              return (
                <Pressable
                  testID={`muse-podcast-row-${ep.id}`}
                  onPress={() => void handleTogglePlayPodcast(ep)}
                  style={({ pressed }) => [
                    styles.podEpisodeRow,
                    isSelected && styles.podEpisodeRowActive,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={[styles.podEpisodeIdx, isActive && { color: '#0A84FF' }]}>{index + 1}</Text>
                  <View style={styles.podEpisodeArt}>
                    <SparklesIcon size={18} color="#0A84FF" />
                    {ep.coverUrl ? (
                      <AsyncMediaThumb
                        accountId={accountId}
                        rawUrl={ep.coverUrl}
                        mode="media"
                        style={styles.thumbFill}
                      />
                    ) : null}
                  </View>
                  <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                    <Text numberOfLines={1} style={[styles.cardTitle, isActive && { color: '#0A84FF' }]}>{ep.title}</Text>
                    {ep.summary ? (
                      <Text numberOfLines={1} style={styles.cardSub}>{ep.summary}</Text>
                    ) : ep.publishedAtMs ? (
                      <Text numberOfLines={1} style={styles.cardSub}>{formatRelTime(ep.publishedAtMs)}</Text>
                    ) : null}
                  </View>
                  {isBusy ? (
                    <ActivityIndicator size="small" color="#0A84FF" />
                  ) : isPlaying ? (
                    <View style={styles.podPlayingPill}>
                      <Text style={styles.podPlayingPillText}>{t('播放中')}</Text>
                    </View>
                  ) : durLabel ? (
                    <View style={styles.podDurPill}>
                      <Text style={styles.podDurPillText}>{durLabel}</Text>
                    </View>
                  ) : null}
                  {ep.slug ? (
                    <Pressable
                      hitSlop={8}
                      onPress={ev => {
                        ev.stopPropagation?.();
                        Alert.alert(t('删除播客'), t('确定删除剧集「{0}」吗？', { '0': ep.title }), [
                          { text: t('取消'), style: 'cancel' },
                          {
                            text: t('删除'),
                            style: 'destructive',
                            onPress: () => {
                              void deleteMusePodcastEpisode(accountId, ep.slug!)
                                .then(ok => {
                                  if (!ok) return;
                                  if (playingPodcastId === ep.id) {
                                    void museNative.stopAudioFile?.(ep.id).catch(() => undefined);
                                    setPlayingPodcastId('');
                                    setPodcastPaused(false);
                                    setPodcastPlaybackProgress(null);
                                  }
                                  setPodcasts(prev => {
                                    const next = prev.filter(x => x.id !== ep.id);
                                    setSelectedPodcastId(curr => (curr === ep.id ? (next[0]?.id || '') : curr));
                                    return next;
                                  });
                                });
                            },
                          },
                        ]);
                      }}
                      style={({ pressed }) => [styles.microDangerBtn, { marginLeft: 0 }, pressed && styles.pressed]}
                    >
                      <TrashIcon size={12} color="#dc2626" />
                    </Pressable>
                  ) : null}
                </Pressable>
              );
            }}
          />
        ) : null}

        {/* SECTION: SYSTEM VM FILES */}
        {section === 'files' ? (
          <FlatList
            data={fileSearchHits ?? files}
            keyExtractor={item => item.path}
            contentContainerStyle={styles.listContent}
            showsVerticalScrollIndicator={false}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void handleRefresh()} tintColor={C.text2} />}
            ListHeaderComponent={
              <View style={{ gap: 8 }}>
                <View style={styles.sectionToolbar}>
                  <View style={styles.toolbarLeft}>
                    {dirPath !== '/' ? (
                      <Pressable
                        onPress={() => void loadFiles(parentDirOf(dirPath))}
                        style={({ pressed }) => [styles.toolChip, pressed && styles.pressed]}
                      >
                        <Text style={styles.toolChipText}>{t('上级目录')}</Text>
                      </Pressable>
                    ) : null}
                    <Pressable
                      onPress={() => void loadFiles(dirPath === '/' ? 'workspace' : '/')}
                      style={({ pressed }) => [styles.toolChip, pressed && styles.pressed]}
                    >
                      <Text style={styles.toolChipText}>{dirPath === '/' ? 'workspace' : t('根目录 /')}</Text>
                    </Pressable>
                  </View>
                  <View style={styles.toolbarLeft}>
                    <Pressable
                      onPress={() => { setMkdirOpen(v => !v); setMkdirDraft(''); }}
                      style={({ pressed }) => [styles.toolChip, pressed && styles.pressed]}
                    >
                      <Text style={styles.toolChipText}>{t('+ 文件夹')}</Text>
                    </Pressable>
                    <Pressable
                      disabled={filesBusy}
                      onPress={() => void handleUploadFile()}
                      style={({ pressed }) => [styles.createCtaBtn, pressed && styles.pressed]}
                    >
                      <Text style={styles.createCtaText}>{t('上传')}</Text>
                    </Pressable>
                  </View>
                </View>
                <Text numberOfLines={1} style={styles.pathBreadcrumb}>
                  {fileSearchHits ? t('搜索结果：{0}', { '0': searchQuery }) : dirPath}
                </Text>
                {mkdirOpen ? (
                  <View style={styles.inlineForm}>
                    <TextInput
                      value={mkdirDraft}
                      onChangeText={setMkdirDraft}
                      placeholder={t('输入新文件夹名称…')}
                      placeholderTextColor={INK.meta}
                      style={styles.inlineInput}
                    />
                    <Pressable
                      disabled={!mkdirDraft.trim() || filesBusy}
                      onPress={() => {
                        const name = mkdirDraft.trim().replace(/^\/+|\/+$/g, '');
                        if (!name) return;
                        const target = dirPath === '/' ? name : `${dirPath.replace(/\/+$/, '')}/${name}`;
                        setFilesBusy(true);
                        void createMuseWorkspaceFolder(accountId, target)
                          .then(() => { setMkdirOpen(false); setMkdirDraft(''); return loadFiles(dirPath); })
                          .catch(err => setFilesError(err instanceof Error ? err.message : t('创建文件夹失败。')))
                          .finally(() => setFilesBusy(false));
                      }}
                      style={({ pressed }) => [styles.primaryMiniBtn, pressed && styles.pressed]}
                    >
                      <Text style={styles.primaryMiniBtnText}>{t('创建')}</Text>
                    </Pressable>
                  </View>
                ) : null}
                {filesError ? <Text style={styles.errorText}>{filesError}</Text> : null}
              </View>
            }
            ListEmptyComponent={
              filesLoading ? (
                <View style={styles.emptyCard}><ActivityIndicator size="small" color={C.text} /></View>
              ) : (
                <View style={styles.emptyCard}>
                  <FolderIcon size={24} color="#2563eb" />
                  <Text style={styles.emptyTitle}>{t('当前目录为空')}</Text>
                </View>
              )
            }
            renderItem={({ item: entry }) => {
              const badge = fileExtBadge(entry);
              const editable = !entry.isDir && looksTextReadable(entry.name, entry.mimeType || '');
              return (
                <View style={styles.rowCard}>
                  <Pressable
                    onPress={() => void handleOpenWorkspaceFile(entry)}
                    style={({ pressed }) => [{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, minWidth: 0 }, pressed && styles.pressed]}
                  >
                    <View style={[styles.extBadgeBox, entry.isDir && { backgroundColor: '#2563eb18' }]}>
                      {entry.isDir ? <FolderIcon size={14} color="#2563eb" /> : <Text style={styles.extBadgeText}>{badge}</Text>}
                    </View>
                    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                      <Text numberOfLines={1} style={styles.cardTitle}>{entry.name}</Text>
                      <Text numberOfLines={1} style={styles.cardSub}>
                        {[entry.isDir ? t('目录') : formatBytes(entry.sizeBytes), formatRelTime(entry.modifiedAtMs)].filter(Boolean).join(' · ')}
                      </Text>
                    </View>
                  </Pressable>
                  <View style={styles.rowActions}>
                    {editable ? (
                      <Pressable
                        onPress={() => void handleOpenTextEditor(entry)}
                        style={({ pressed }) => [styles.microBtn, pressed && styles.pressed]}
                      >
                        <Text style={styles.microBtnText}>{t('编辑')}</Text>
                      </Pressable>
                    ) : null}
                    <Pressable
                      onPress={() => {
                        setRenameFileTarget(entry);
                        setRenameFileDraft(entry.name);
                      }}
                      style={({ pressed }) => [styles.microBtn, pressed && styles.pressed]}
                    >
                      <Text style={styles.microBtnText}>{t('改名')}</Text>
                    </Pressable>
                    <Pressable
                      onPress={() => {
                        Alert.alert(t('删除文件'), t('确定删除「{0}」吗？', { '0': entry.name }), [
                          { text: t('取消'), style: 'cancel' },
                          {
                            text: t('删除'),
                            style: 'destructive',
                            onPress: () => {
                              setFilesBusy(true);
                              void deleteMuseWorkspaceEntry(accountId, entry.path, entry.isDir)
                                .then(() => loadFiles(dirPath))
                                .catch(err => setFilesError(err instanceof Error ? err.message : t('删除失败。')))
                                .finally(() => setFilesBusy(false));
                            },
                          },
                        ]);
                      }}
                      style={({ pressed }) => [styles.microDangerBtn, pressed && styles.pressed]}
                    >
                      <TrashIcon size={11} color="#dc2626" />
                    </Pressable>
                  </View>
                </View>
              );
            }}
          />
        ) : null}

        {/* SECTION: FEED (动态) */}
        {section === 'feed' ? (
          <FlatList
            data={filteredFeedItems}
            keyExtractor={item => item.id}
            contentContainerStyle={styles.listContent}
            showsVerticalScrollIndicator={false}
            removeClippedSubviews={Platform.OS === 'ios'}
            initialNumToRender={5}
            maxToRenderPerBatch={5}
            windowSize={5}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void handleRefresh()} tintColor={C.text2} />}
            ListHeaderComponent={
              <View style={styles.sectionToolbar}>
                <Pressable
                  testID="muse-feed-prompt-btn"
                  onPress={() => void handleOpenFeedPromptEditor()}
                  style={({ pressed }) => [styles.toolChip, pressed && styles.pressed]}
                >
                  <Text style={styles.toolChipText}>{t('编辑版块说明')}</Text>
                </Pressable>
                <Pressable
                  testID="muse-feed-regen-btn"
                  disabled={feedLoading}
                  onPress={() => {
                    void Haptics.selectionAsync?.().catch(() => undefined);
                    setFeedLoading(true);
                    void regenerateMuseFeed(accountId).catch(() => false).finally(() => void loadFeed());
                  }}
                  style={({ pressed }) => [styles.createCtaBtn, pressed && styles.pressed]}
                >
                  <Text style={styles.createCtaText}>{t('刷新动态')}</Text>
                </Pressable>
              </View>
            }
            ListEmptyComponent={
              feedLoading ? (
                <View style={styles.emptyCard}>
                  <ActivityIndicator size="small" color={C.text} />
                  <Text style={styles.emptySub}>{t('正在加载 Muse 动态…')}</Text>
                </View>
              ) : (
                <View style={styles.emptyCard}>
                  <SparklesIcon size={24} color="#7c3aed" />
                  <Text style={styles.emptyTitle}>{feedError || t('暂无动态更新')}</Text>
                  <Text style={styles.emptySub}>{t('可点击「编辑版块说明」定制每日推送偏好，或点击「刷新动态」生成最新内容。')}</Text>
                </View>
              )
            }
            renderItem={({ item: entry }) => (
              <MuseFeedCard
                entry={entry}
                accountId={accountId}
                accentColor="#7c3aed"
                onToggleReaction={next => {
                  setFeedItems(prev => prev.map(x => (x.id === entry.id ? { ...x, reaction: next } : x)));
                  void reactMuseFeedUnit(accountId, entry.id, next).catch(() => undefined);
                }}
                onDelete={() => {
                  setFeedItems(prev => prev.filter(x => x.id !== entry.id));
                  void deleteMuseFeedUnit(accountId, entry.id).catch(() => undefined);
                }}
                onOpenWidget={(html, title) => {
                  setDocViewer({ visible: true, title, extBadge: 'HTML', loading: false, text: html });
                }}
                onPreviewImage={(uri, title) => {
                  setLightbox({ uri, title });
                }}
                onDiscuss={(item, displayTitle) => {
                  const prompt = item.isIdea
                    ? t('请立即开始处理这条动态建议：「{0}」', { '0': displayTitle })
                    : t('请帮我展开解读这条 Muse 动态：「{0}」', { '0': displayTitle });
                  prefillChatAndReturn(prompt);
                }}
              />
            )}
          />
        ) : null}

        {/* SECTION: IDEAS (点子) */}
        {section === 'ideas' ? (
          <FlatList
            data={groupedIdeaRows}
            keyExtractor={item => item.key}
            contentContainerStyle={styles.listContent}
            showsVerticalScrollIndicator={false}
            removeClippedSubviews={Platform.OS === 'ios'}
            initialNumToRender={8}
            maxToRenderPerBatch={8}
            windowSize={5}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void handleRefresh()} tintColor={C.text2} />}
            ListHeaderComponent={
              <View style={styles.sectionToolbar}>
                <Text style={styles.sectionCountText}>{t('共 {0} 个创意点子', { '0': String(filteredIdeas.length) })}</Text>
                <View style={styles.toolbarLeft}>
                  <Pressable
                    testID="muse-ideas-reset-btn"
                    disabled={ideasLoading}
                    onPress={() => {
                      void Haptics.selectionAsync?.().catch(() => undefined);
                      setIdeasLoading(true);
                      void resetMuseIdeas(accountId).catch(() => false).finally(() => void loadIdeas());
                    }}
                    style={({ pressed }) => [styles.toolChip, pressed && styles.pressed]}
                  >
                    <Text style={styles.toolChipText}>{t('换一批')}</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => sendChatAndReturn(t('结合我最近的工作与空间，给我推荐 5 个值得做的创意点子。'))}
                    style={({ pressed }) => [styles.createCtaBtn, pressed && styles.pressed]}
                  >
                    <Text style={styles.createCtaText}>{t('定制点子')}</Text>
                  </Pressable>
                </View>
              </View>
            }
            ListEmptyComponent={
              ideasLoading ? (
                <View style={styles.emptyCard}>
                  <ActivityIndicator size="small" color={C.text} />
                  <Text style={styles.emptySub}>{t('正在加载 Muse 点子灵感…')}</Text>
                </View>
              ) : (
                <View style={styles.emptyCard}>
                  <LightbulbIcon size={24} color="#d97706" />
                  <Text style={styles.emptyTitle}>{ideasError || t('暂无点子卡片')}</Text>
                  <Text style={styles.emptySub}>{t('可点击「换一批」或「定制点子」让 Muse 推荐专属自动化与空间方案。')}</Text>
                </View>
              )
            }
            renderItem={({ item }) => {
              if (item.type === 'header') {
                return <Text style={styles.ideaSectionHeader}>{item.title}</Text>;
              }
              const idea = item.idea;
              const busy = ideasBusyId === idea.id;
              return (
                <View style={styles.ideaCard} testID={`muse-idea-card-${idea.id}`}>
                  <Pressable
                    onPress={() => void handleOpenIdeaDetail(idea)}
                    style={({ pressed }) => [{ gap: 6 }, pressed && styles.pressed]}
                  >
                    <View style={styles.rowHeader}>
                      <MuseIdeaIcon accountId={accountId} rawUrl={idea.iconUrl} size={44} />
                      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                        <Text numberOfLines={2} style={styles.cardTitle}>{idea.title}</Text>
                        {idea.category ? (
                          <Text numberOfLines={1} style={[styles.cardSub, { color: '#d97706' }]}>
                            {idea.category}
                          </Text>
                        ) : null}
                      </View>
                    </View>
                    {idea.summary ? <Text numberOfLines={3} style={styles.bodyCopy}>{idea.summary}</Text> : null}
                  </Pressable>
                  <View style={styles.rowActionsWrap}>
                    <Pressable
                      testID={`muse-idea-execute-${idea.id}`}
                      disabled={busy}
                      onPress={() => void handleExecuteIdea(idea)}
                      style={({ pressed }) => [styles.primaryMiniBtn, pressed && styles.pressed]}
                    >
                      {busy ? (
                        <ActivityIndicator size="small" color={INK.onPaper} />
                      ) : (
                        <Text style={styles.primaryMiniBtnText}>{t('立即执行')}</Text>
                      )}
                    </Pressable>
                    <Pressable
                      onPress={() => void handleOpenIdeaDetail(idea)}
                      style={({ pressed }) => [styles.microBtn, pressed && styles.pressed]}
                    >
                      <Text style={styles.microBtnText}>{t('查看详情')}</Text>
                    </Pressable>
                    <Pressable
                      onPress={() => void handleIdeaFeedback(idea, 'feedback_up')}
                      style={({ pressed }) => [styles.microBtn, pressed && styles.pressed]}
                    >
                      <Text style={styles.microBtnText}>{t('更多类似')}</Text>
                    </Pressable>
                    <Pressable
                      onPress={() => void handleIdeaFeedback(idea, 'feedback_down')}
                      style={({ pressed }) => [styles.microBtn, pressed && styles.pressed]}
                    >
                      <Text style={styles.microBtnText}>{t('不感兴趣')}</Text>
                    </Pressable>
                  </View>
                </View>
              );
            }}
          />
        ) : null}

        {/* SECTION: GOALS (目标) */}
        {section === 'goals' ? (
          <ScrollView
            contentContainerStyle={styles.listContent}
            showsVerticalScrollIndicator={false}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void handleRefresh()} tintColor={C.text2} />}
          >
            <MuseGoalsPanel
              accountId={accountId}
              refreshNonce={goalsNonce}
              onSendPrompt={prompt => sendChatAndReturn(prompt)}
            />
          </ScrollView>
        ) : null}
      </View>

      {/* Live / Fast-Static Fullscreen Space Viewer */}
      {spaceWeb.visible ? (
        <MuseSpaceWebModal
          visible
          title={spaceWeb.title}
          accountId={accountId}
          sourceUrl={spaceWeb.url}
          slug={spaceWeb.slug}
          hostMuse={spaceWeb.hostMuse}
          spaceId={spaceWeb.spaceId}
          isShared={spaceWeb.isShared}
          runtime={spaceWeb.runtime}
          hasServerActions={spaceWeb.hasServerActions}
          onClose={() => setSpaceWeb({ visible: false, title: '', url: '' })}
        />
      ) : null}

      {/* Fullscreen Document / HTML / PPTX / PDF Viewer */}
      {docViewer.visible ? (
        <MuseDocumentViewerModal
          visible
          title={docViewer.title}
          extBadge={docViewer.extBadge}
          loading={docViewer.loading}
          text={docViewer.text}
          localUri={docViewer.localUri}
          error={docViewer.error}
          accountId={accountId}
          onOpenQuickLook={docViewer.localUri ? () => {
            void presentMuseNativeFilePreview(docViewer.localUri!, docViewer.title);
          } : undefined}
          onOpenExternal={docViewer.url && /^https?:\/\//i.test(docViewer.url) ? () => {
            const u = docViewer.url!;
            setDocViewer({ visible: false, title: '', loading: false });
            void openSmartUrl(u, { preferInAppSafari: true });
          } : undefined}
          onSummarize={docViewer.filePath ? () => {
            const p = docViewer.filePath!;
            const name = docViewer.title;
            setDocViewer({ visible: false, title: '', loading: false });
            sendChatAndReturn(t('请帮我总结文件「{0}」（{1}）的核心要点。', { '0': name, '1': p }));
          } : undefined}
          onClose={() => setDocViewer({ visible: false, title: '', loading: false })}
        />
      ) : null}

      {/* Fullscreen Text File Editor */}
      {fileEditor ? (
        <Modal
          visible
          animationType="slide"
          presentationStyle="fullScreen"
          onRequestClose={() => setFileEditor(null)}
        >
        <View style={[styles.fullModal, { paddingTop: Math.max(12, insets.top + 4), paddingBottom: Math.max(12, insets.bottom) }]}>
          <View style={styles.fullModalHeader}>
            <Pressable onPress={() => setFileEditor(null)} style={styles.navBtn}>
              <BackIcon size={16} color={C.text} />
            </Pressable>
            <Text numberOfLines={1} style={styles.fullModalTitle}>{fileEditor?.name || ''}</Text>
            <Pressable
              disabled={!fileEditor || fileEditor.saving}
              onPress={() => {
                if (!fileEditor) return;
                setFileEditor(curr => (curr ? { ...curr, saving: true } : null));
                void writeMuseWorkspaceTextFile(accountId, fileEditor.path, fileEditor.content)
                  .then(() => {
                    setFileEditor(null);
                    return loadFiles(dirPath);
                  })
                  .catch(err => {
                    Alert.alert(t('保存失败'), err instanceof Error ? err.message : t('保存文件失败。'));
                    setFileEditor(curr => (curr ? { ...curr, saving: false } : null));
                  });
              }}
              style={({ pressed }) => [styles.createCtaBtn, pressed && styles.pressed]}
            >
              {fileEditor?.saving ? (
                <ActivityIndicator size="small" color={INK.onPaper} />
              ) : (
                <Text style={styles.createCtaText}>{t('保存')}</Text>
              )}
            </Pressable>
          </View>
          <TextInput
            value={fileEditor?.content || ''}
            onChangeText={txt => setFileEditor(curr => (curr ? { ...curr, content: txt } : null))}
            multiline
            textAlignVertical="top"
            style={styles.editorInput}
          />
        </View>
      </Modal>
      ) : null}

      {/* Idea Detail Fullscreen Modal */}
      {ideaDetail ? (
        <Modal
          visible
          animationType="slide"
          presentationStyle="fullScreen"
          onRequestClose={() => setIdeaDetail(null)}
        >
        <View style={[styles.fullModal, { paddingTop: Math.max(12, insets.top + 4), paddingBottom: Math.max(12, insets.bottom) }]}>
          <View style={styles.fullModalHeader}>
            <Pressable onPress={() => setIdeaDetail(null)} style={styles.navBtn}>
              <BackIcon size={16} color={C.text} />
            </Pressable>
            <Text numberOfLines={1} style={styles.fullModalTitle}>{ideaDetail?.title || t('点子详情')}</Text>
            <Pressable onPress={() => setIdeaDetail(null)} style={styles.navBtn}>
              <CloseIcon size={15} color={C.text} />
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={styles.modalBodyScroll}>
            {ideaDetail ? (
              <View style={styles.rowHeader}>
                <MuseIdeaIcon accountId={accountId} rawUrl={ideaDetail.iconUrl} size={56} />
                <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                  <Text selectable style={[styles.cardTitle, { fontSize: 17, lineHeight: 22 }]}>{ideaDetail.title}</Text>
                  {(ideaDetail.section || ideaDetail.category) ? (
                    <Text numberOfLines={1} style={[styles.cardSub, { color: '#d97706', fontWeight: '600' }]}>
                      {[ideaDetail.section, ideaDetail.category].filter(Boolean).join(' · ')}
                    </Text>
                  ) : null}
                </View>
              </View>
            ) : null}
            {ideaDetail?.summary ? <Text selectable style={styles.modalLead}>{ideaDetail.summary}</Text> : null}
            {ideaDetailLoading ? <ActivityIndicator size="small" color={C.blue} /> : null}
            {ideaDetail?.howItWorks ? (
              <View style={styles.modalSection}>
                <Text style={styles.modalSectionTitle}>{t('工作原理')}</Text>
                <Text selectable style={styles.bodyCopy}>{ideaDetail.howItWorks}</Text>
              </View>
            ) : null}
            {ideaDetail?.packItems?.length ? (
              <View style={styles.modalSection}>
                <Text style={styles.modalSectionTitle}>{t('包含内容（可勾选执行项）')}</Text>
                {ideaDetail.packItems.map(item => {
                  const checked = selectedPackItemIds[item.id] !== false;
                  return (
                    <Pressable
                      key={item.id}
                      onPress={() => setSelectedPackItemIds(prev => ({ ...prev, [item.id]: !checked }))}
                      style={[styles.packItemRow, checked && styles.packItemRowActive]}
                    >
                      <View style={[styles.checkCircle, checked && styles.checkCircleOn]}>
                        {checked ? <CheckIcon size={11} color="#ffffff" /> : null}
                      </View>
                      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                        <Text style={styles.cardTitle}>{item.title}</Text>
                        {(item.kind || item.description) ? (
                          <Text style={styles.cardSub}>
                            {[item.kind, item.description].filter(Boolean).join(' · ')}
                          </Text>
                        ) : null}
                      </View>
                    </Pressable>
                  );
                })}
              </View>
            ) : null}
            <View style={styles.modalFooterActions}>
              {ideaDetail ? (
                <Pressable
                  onPress={() => {
                    const chosen = (ideaDetail.packItems || [])
                      .filter(it => selectedPackItemIds[it.id] !== false)
                      .map(it => it.id);
                    void handleExecuteIdea(ideaDetail, chosen);
                  }}
                  style={({ pressed }) => [styles.primaryFullBtn, pressed && styles.pressed]}
                >
                  <ChatBubbleIcon size={14} color={INK.onPaper} />
                  <Text style={styles.primaryFullBtnText}>{t('立即执行')}</Text>
                </Pressable>
              ) : null}
              {ideaDetail ? (
                <View style={styles.rowActionsWrap}>
                  <Pressable
                    onPress={() => void handleIdeaFeedback(ideaDetail, 'feedback_up')}
                    style={({ pressed }) => [styles.toolChip, pressed && styles.pressed]}
                  >
                    <Text style={styles.toolChipText}>{t('更多类似')}</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => void handleIdeaFeedback(ideaDetail, 'feedback_down')}
                    style={({ pressed }) => [styles.toolChip, pressed && styles.pressed]}
                  >
                    <Text style={styles.toolChipText}>{t('不感兴趣')}</Text>
                  </Pressable>
                </View>
              ) : null}
            </View>
          </ScrollView>
        </View>
      </Modal>
      ) : null}

      {/* Feed Prompt Editor Modal */}
      {feedPromptOpen ? (
        <Modal
          visible
          animationType="slide"
          presentationStyle="fullScreen"
          onRequestClose={() => setFeedPromptOpen(false)}
        >
        <View style={[styles.fullModal, { paddingTop: Math.max(12, insets.top + 4), paddingBottom: Math.max(12, insets.bottom) }]}>
          <View style={styles.fullModalHeader}>
            <Pressable onPress={() => setFeedPromptOpen(false)} style={styles.navBtn}>
              <BackIcon size={16} color={C.text} />
            </Pressable>
            <Text style={styles.fullModalTitle}>{t('动态版块说明')}</Text>
            <Pressable
              disabled={feedPromptSaving}
              onPress={() => void handleSaveFeedPrompt()}
              style={({ pressed }) => [styles.createCtaBtn, pressed && styles.pressed]}
            >
              {feedPromptSaving ? (
                <ActivityIndicator size="small" color={INK.onPaper} />
              ) : (
                <Text style={styles.createCtaText}>{t('保存')}</Text>
              )}
            </Pressable>
          </View>
          <View style={{ flex: 1, padding: 16, gap: 10 }}>
            <Text style={styles.cardSub}>
              {t('告诉 Muse 你想在每日动态里优先关注哪些领域、主题、信息源或摘要风格：')}
            </Text>
            <TextInput
              testID="muse-feed-prompt-input"
              value={feedPromptDraft}
              onChangeText={setFeedPromptDraft}
              placeholder={t('例如：重点跟踪 AI 开源项目、iOS 开发动态与科技财报，每条简明扼要…')}
              placeholderTextColor={INK.meta}
              multiline
              textAlignVertical="top"
              style={styles.editorInput}
            />
          </View>
        </View>
      </Modal>
      ) : null}

      {/* Rename Space / File Inline Modal */}
      {renamingSpace !== null || renameFileTarget !== null ? (
        <Modal
          visible
          transparent
          animationType="fade"
          onRequestClose={() => { setRenamingSpace(null); setRenameFileTarget(null); }}
        >
        <View style={styles.dialogBackdrop}>
          <View style={styles.dialogCard}>
            <Text style={styles.cardTitle}>
              {renamingSpace ? t('重命名空间') : t('重命名文件')}
            </Text>
            <TextInput
              value={renamingSpace ? renameSpaceDraft : renameFileDraft}
              onChangeText={txt => (renamingSpace ? setRenameSpaceDraft(txt) : setRenameFileDraft(txt))}
              placeholder={t('输入新名称…')}
              placeholderTextColor={INK.meta}
              style={styles.inlineInput}
              autoFocus
            />
            <View style={[styles.rowActionsWrap, { justifyContent: 'flex-end' }]}>
              <Pressable
                onPress={() => { setRenamingSpace(null); setRenameFileTarget(null); }}
                style={styles.toolChip}
              >
                <Text style={styles.toolChipText}>{t('取消')}</Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  if (renamingSpace && renamingSpace.slug && renameSpaceDraft.trim()) {
                    const nextName = renameSpaceDraft.trim();
                    const targetSlug = renamingSpace.slug;
                    const targetKey = renamingSpace.key;
                    setRenamingSpace(null);
                    void renameMuseSpace(accountId, targetSlug, nextName)
                      .then(() => {
                        clearCachedMuseStaticSpaceHtml(accountId, targetSlug);
                        invalidateMuseSpacesHubCache({ accountId, slug: targetSlug, nextTitle: nextName });
                        setSpaces(prev => prev.map(x => (x.key === targetKey ? { ...x, title: nextName } : x)));
                      })
                      .catch(err => Alert.alert(t('重命名失败'), err instanceof Error ? err.message : t('重命名空间失败。')));
                  } else if (renameFileTarget && renameFileDraft.trim()) {
                    const nextName = renameFileDraft.trim().replace(/\//g, '');
                    const srcPath = renameFileTarget.path;
                    const parent = parentDirOf(srcPath);
                    const dest = parent === '/' ? nextName : `${parent}/${nextName}`;
                    setRenameFileTarget(null);
                    void renameMuseWorkspaceEntry(accountId, srcPath, dest)
                      .then(() => loadFiles(dirPath))
                      .catch(err => setFilesError(err instanceof Error ? err.message : t('重命名失败。')));
                  }
                }}
                style={styles.primaryMiniBtn}
              >
                <Text style={styles.primaryMiniBtnText}>{t('保存')}</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
      ) : null}

      {/* Fullscreen Image Lightbox */}
      {lightbox ? (
        <Modal
          visible
          transparent
          animationType="fade"
          onRequestClose={() => setLightbox(null)}
        >
        <View style={styles.lightboxBackdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setLightbox(null)} />
          <View style={[styles.lightboxHeader, { top: Math.max(16, insets.top + 8) }]}>
            <Text style={styles.lightboxTitle} numberOfLines={1}>{lightbox?.title || ''}</Text>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              {lightbox?.uri ? (
                <Pressable
                  onPress={() => void Share.share({ url: lightbox.uri, title: lightbox.title }).catch(() => undefined)}
                  style={styles.lightboxBtn}
                >
                  <Text style={styles.lightboxBtnText}>{t('分享')}</Text>
                </Pressable>
              ) : null}
              <Pressable onPress={() => setLightbox(null)} style={styles.lightboxClose}>
                <CloseIcon size={14} color="#ffffff" />
              </Pressable>
            </View>
          </View>
          {lightbox?.uri ? (
            <Image source={{ uri: lightbox.uri }} resizeMode="contain" style={styles.lightboxImg} />
          ) : null}
        </View>
      </Modal>
      ) : null}
    </Page>
  );
}

const useStyles = themedStyles(({ C, INK, atmosphere }) => ({
  container: { flex: 1 },
  pressed: { opacity: 0.72 },
  navBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.field,
  },
  topModeBar: {
    flexDirection: 'row',
    gap: 4,
    marginHorizontal: 16,
    marginTop: 10,
    marginBottom: 8,
    padding: 3,
    borderRadius: 12,
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.field,
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.line,
  },
  topModeBtn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 7,
    borderRadius: 9,
  },
  topModeBtnActive: {
    backgroundColor: C.cardRaised,
    shadowColor: '#000',
    shadowOpacity: 0.08,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
  },
  topModeText: { color: C.text2, fontSize: 13, fontWeight: '600' },
  topModeTextActive: { color: C.text, fontWeight: '700' },
  subTabWrap: { flexGrow: 0, marginBottom: 8 },
  subTabRow: { flexDirection: 'row', gap: 7, paddingHorizontal: 16 },
  subTabPill: {
    paddingHorizontal: 13,
    paddingVertical: 6.5,
    borderRadius: 999,
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.cardRaised,
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.line,
  },
  subTabPillActive: {
    backgroundColor: C.paper,
    borderColor: C.paper,
  },
  subTabText: { color: C.text2, fontSize: 12.5, fontWeight: '600' },
  subTabTextActive: { color: INK.onPaper, fontWeight: '700' },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 16,
    marginBottom: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.field,
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.line,
  },
  searchInput: {
    flex: 1,
    color: C.text,
    fontSize: 13.5,
    paddingVertical: 0,
  },
  listContent: {
    paddingHorizontal: 16,
    paddingTop: 4,
    paddingBottom: 42,
    gap: 10,
  },
  sectionToolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 2,
  },
  toolbarLeft: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  sectionCountText: { color: INK.quiet, fontSize: 12, fontWeight: '600' },
  toolChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.field,
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.line,
  },
  toolChipText: { color: C.text2, fontSize: 12, fontWeight: '600' },
  createCtaBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 6.5,
    borderRadius: 999,
    backgroundColor: C.paper,
  },
  createCtaText: { color: INK.onPaper, fontSize: 12, fontWeight: '700' },
  gridRow: { flexDirection: 'row', gap: 10 },
  spaceGridCard: {
    flex: 1,
    minWidth: 0,
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.cardRaised,
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.line,
  },
  spacePreviewBox: {
    width: '100%',
    aspectRatio: 16 / 10,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
    overflow: 'hidden',
  },
  thumbFill: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    width: '100%',
    height: '100%',
    zIndex: 2,
  },
  spaceCardFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 9,
    paddingVertical: 8,
  },
  spaceGlyphBox: {
    width: 28,
    height: 28,
    borderRadius: 8,
    backgroundColor: C.field,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  glyphImg: { width: '84%', height: '84%' },
  glyphImgAbs: { position: 'absolute', width: '80%', height: '80%', zIndex: 2 },
  cardActionStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingBottom: 8,
    paddingTop: 4,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: C.hairline,
  },
  rowCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    borderRadius: 16,
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.cardRaised,
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.line,
  },
  rowIconBox: {
    width: 38,
    height: 38,
    borderRadius: 11,
    backgroundColor: C.field,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
    overflow: 'hidden',
  },
  extBadgeBox: {
    width: 40,
    height: 40,
    borderRadius: 11,
    backgroundColor: '#4f46e514',
    alignItems: 'center',
    justifyContent: 'center',
  },
  extBadgeText: { color: '#4f46e5', fontSize: 10.5, fontWeight: '800' },
  rowActions: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  rowActionsWrap: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  microBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4.5,
    borderRadius: 99,
    backgroundColor: C.field,
  },
  microBtnActive: { backgroundColor: '#2563eb1c' },
  microBtnText: { color: C.text2, fontSize: 11, fontWeight: '600' },
  microDangerBtn: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: '#dc262614',
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 'auto',
  },
  mediaGridCard: {
    flex: 1,
    minWidth: 0,
    borderRadius: 14,
    overflow: 'hidden',
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.cardRaised,
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.line,
  },
  mediaThumbBox: {
    width: '100%',
    aspectRatio: 1,
    backgroundColor: C.field,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
    overflow: 'hidden',
  },
  mediaCaption: {
    color: C.text2,
    fontSize: 11.5,
    fontWeight: '600',
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  ideaSectionHeader: {
    color: C.text,
    fontSize: 16,
    fontWeight: '800',
    letterSpacing: -0.2,
    paddingHorizontal: 4,
    paddingTop: 10,
    paddingBottom: 2,
  },
  podHeroCard: {
    backgroundColor: '#0A84FF',
    borderRadius: 24,
    padding: 18,
    gap: 12,
    shadowColor: '#0A84FF',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.28,
    shadowRadius: 18,
  },
  podHeroTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  podHeroArtBox: {
    width: 82,
    height: 82,
    borderRadius: 16,
    backgroundColor: 'rgba(255,255,255,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    position: 'relative',
  },
  podHeroShowLabel: {
    color: 'rgba(255,255,255,0.82)',
    fontSize: 11.5,
    fontWeight: '700',
    letterSpacing: 0.2,
  },
  podHeroTitle: {
    color: '#ffffff',
    fontSize: 17,
    fontWeight: '800',
    lineHeight: 22,
  },
  podHeroSub: {
    color: 'rgba(255,255,255,0.86)',
    fontSize: 12.5,
    lineHeight: 17,
  },
  podHeroSeekHit: {
    paddingVertical: 6,
  },
  podHeroTrack: {
    height: 5,
    borderRadius: 99,
    backgroundColor: 'rgba(255,255,255,0.28)',
    position: 'relative',
    justifyContent: 'center',
  },
  podHeroFill: {
    height: '100%',
    borderRadius: 99,
    backgroundColor: '#ffffff',
  },
  podHeroKnob: {
    position: 'absolute',
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: '#ffffff',
    marginLeft: -6,
    top: -3.5,
  },
  podHeroTimeRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: -10,
  },
  podHeroTimeText: {
    color: 'rgba(255,255,255,0.82)',
    fontSize: 11.5,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  podHeroControls: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 2,
  },
  podHeroRatePill: {
    minWidth: 44,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.2)',
    alignItems: 'center',
  },
  podHeroRateText: {
    color: '#ffffff',
    fontSize: 12.5,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  podHeroSkipPill: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.16)',
  },
  podHeroSkipText: {
    color: '#ffffff',
    fontSize: 12.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  podHeroPlayBtn: {
    width: 50,
    height: 50,
    borderRadius: 25,
    backgroundColor: '#ffffff',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.16,
    shadowRadius: 8,
  },
  podHeroIconPill: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(255,255,255,0.2)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  podSubscribeCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 16,
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.cardRaised,
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.line,
  },
  podSubscribeLabel: {
    color: C.text2,
    fontSize: 12.5,
    fontWeight: '700',
  },
  podSubChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: '#0A84FF16',
  },
  podSubChipText: {
    color: '#0A84FF',
    fontSize: 11.5,
    fontWeight: '700',
  },
  podEpisodeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    borderRadius: 16,
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.cardRaised,
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.line,
  },
  podEpisodeRowActive: {
    borderColor: '#0A84FF55',
    backgroundColor: '#0A84FF0C',
  },
  podEpisodeIdx: {
    width: 18,
    color: INK.quiet,
    fontSize: 13,
    fontWeight: '700',
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
  podEpisodeArt: {
    width: 48,
    height: 48,
    borderRadius: 12,
    backgroundColor: '#0A84FF18',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    position: 'relative',
  },
  podDurPill: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: C.field,
  },
  podDurPillText: {
    color: C.text2,
    fontSize: 11,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  podPlayingPill: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: '#0A84FF1E',
  },
  podPlayingPillText: {
    color: '#0A84FF',
    fontSize: 11,
    fontWeight: '700',
  },
  ideaCard: {
    padding: 14,
    borderRadius: 18,
    gap: 9,
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.cardRaised,
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.line,
  },
  rowHeader: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  ideaIconBox: {
    width: 38,
    height: 38,
    borderRadius: 11,
    backgroundColor: '#d9770618',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    position: 'relative',
  },
  cardTitle: { color: C.text, fontSize: 14, fontWeight: '700' },
  cardSub: { color: INK.quiet, fontSize: 11.5 },
  bodyCopy: { color: C.text2, fontSize: 13, lineHeight: 19 },
  primaryMiniBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: C.paper,
  },
  primaryMiniBtnText: { color: INK.onPaper, fontSize: 12, fontWeight: '700' },
  pathBreadcrumb: { color: INK.meta, fontSize: 11.5, fontWeight: '600' },
  inlineForm: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  inlineInput: {
    flex: 1,
    color: C.text,
    fontSize: 13.5,
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderRadius: 11,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.line,
  },
  errorText: { color: '#dc2626', fontSize: 12 },
  emptyCard: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 22,
    paddingVertical: 38,
    borderRadius: 18,
    gap: 10,
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.cardRaised,
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.line,
  },
  emptyTitle: { color: C.text, fontSize: 15, fontWeight: '700', textAlign: 'center' },
  emptySub: { color: C.text2, fontSize: 13, lineHeight: 19, textAlign: 'center' },
  fullModal: { flex: 1, backgroundColor: C.bg },
  fullModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 16,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: C.hairline,
  },
  fullModalTitle: { flex: 1, color: C.text, fontSize: 16, fontWeight: '700', textAlign: 'center' },
  modalBodyScroll: { padding: 18, gap: 14, paddingBottom: 44 },
  modalLead: { color: C.text, fontSize: 14.5, lineHeight: 22 },
  modalSection: { gap: 8 },
  modalSectionTitle: { color: INK.quiet, fontSize: 12.5, fontWeight: '700' },
  packItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    borderRadius: 14,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.line,
  },
  packItemRowActive: { borderColor: C.blue, backgroundColor: '#2563eb10' },
  checkCircle: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: INK.meta,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkCircleOn: { backgroundColor: C.blue, borderColor: C.blue },
  modalFooterActions: { gap: 10, marginTop: 8 },
  primaryFullBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingVertical: 12,
    borderRadius: 999,
    backgroundColor: C.paper,
  },
  primaryFullBtnText: { color: INK.onPaper, fontSize: 14, fontWeight: '700' },
  editorInput: {
    flex: 1,
    color: C.text,
    fontSize: 13.5,
    lineHeight: 20,
    padding: 14,
    borderRadius: 14,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.line,
  },
  dialogBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.48)',
    justifyContent: 'center',
    padding: 24,
  },
  dialogCard: {
    backgroundColor: C.cardRaised,
    borderRadius: 18,
    padding: 16,
    gap: 12,
    borderWidth: 1,
    borderColor: C.line,
  },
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
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(255,255,255,0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  lightboxBtnText: { color: '#ffffff', fontSize: 12.5, fontWeight: '600' },
  lightboxClose: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(255,255,255,0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  lightboxImg: { width: '100%', height: '78%' },
}), false);
