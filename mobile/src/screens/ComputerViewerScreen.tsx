import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  KeyboardAvoidingView,
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Share,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { requireNativeViewManager } from 'expo-modules-core';
import { BotAvatar } from '../components/BotAvatar';
import { BackIcon, CloseIcon, ExportIcon, FileIcon, FolderIcon, KeyboardIcon, MonitorIcon, PhotoIcon, PlusIcon, RefreshIcon } from '../components/Icons';
import { MuseDocumentViewerModal } from '../components/MuseRichCards';
import { Card, Field, Hint, PrimaryButton, SectionLabel } from '../components/UI';
import {
  normalizeViewerUrl,
  readComputerViewerConfig,
  readNativeAccountStoreId,
  resolveHermesViewerUrl,
  saveComputerViewerUrl,
} from '../computerViewer';
import { createNativeLoginStoreId } from '../nativeLoginStore';
import { cueNative, hardRestartCueSandbox, startCueSandbox } from '../cueNative';
import {
  closeMuseBrowserTask,
  fetchMuseBrowserPreview,
  fetchMuseWorkspaceOverview,
  getMuseBrowserTask,
  heartbeatMuseBrowserTakeover,
  isMuseDocumentPreviewCandidate,
  leaseMuseCloudBrowser,
  listMuseArtifacts,
  listMuseBrowserTasks,
  listMusePermissionsAndConnectors,
  listMuseWorkspaceFiles,
  museNative,
  pasteMuseBrowserClipboard,
  presentMuseBrowserTask,
  presentMuseNativeFilePreview,
  readAttachmentBase64,
  readMuseWorkspaceFile,
  releaseMuseBrowserTask,
  resizeMuseBrowserViewer,
  takeoverMuseBrowserTask,
  unwrapMuseWorkspaceFilePath,
  uploadMuseWorkspaceFile,
  wakeMuseVm,
  type MuseBrowserTaskDetail,
  type MuseBrowserTaskSummary,
  type MuseConnectorItem,
  type MuseOverviewSnapshot,
  type MusePermissionItem,
  type MuseWorkspaceFile,
} from '../museNative';
import { fetchMuseDocWithHints, inferDocumentExtBadge } from '../utils/museDocPreview';
import { nativeQuotaLabel, nativeQuotaRemainingPercent } from '../nativeAgents';
import { t, useTranslation } from '../i18n';
import type { RootStackParamList } from '../nav';
import { useStore } from '../store';
import { themedStyles } from '../theme';

type Props = NativeStackScreenProps<RootStackParamList, 'ComputerViewer'>;

type NativeAccountWebViewProps = {
  style?: object;
  storeId: string;
  sourceUrl: string;
  allowedHosts: string[];
  backSignal?: number;
  forwardSignal?: number;
  reloadSignal?: number;
  closePopupSignal?: number;
  onLoadEnd?: () => void;
  onError?: (event: { nativeEvent?: { message?: string } }) => void;
};

type MuseCloudBrowserViewProps = {
  style?: object;
  accountId: string;
  taskId: string;
  viewOnly?: boolean;
  interactionMode?: 'scroll' | 'drag';
  reloadSignal?: number;
  onBrowserState?: (event: { nativeEvent?: { state?: string; hasVideo?: boolean; width?: number; height?: number; message?: string } }) => void;
};

const CueAccountWebView = Platform.OS === 'ios'
  ? (() => {
      try {
        return requireNativeViewManager<NativeAccountWebViewProps>('HermesCue', 'CueAccountWebView');
      } catch {
        return null;
      }
    })()
  : null;

const MuseCloudBrowserView = Platform.OS === 'ios'
  ? (() => {
      try {
        return requireNativeViewManager<MuseCloudBrowserViewProps>('HermesMuse', 'MuseCloudBrowserView');
      } catch {
        return null;
      }
    })()
  : null;

function getWebViewComponent(): React.ComponentType<any> | null {
  if (Platform.OS === 'web') return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const mod = require('react-native-webview');
    return mod?.WebView || mod?.default || null;
  } catch {
    return null;
  }
}

type MuseConsoleTab = 'browser' | 'overview' | 'artifacts' | 'files' | 'permissions';

type MuseReaderState = {
  path: string;
  name: string;
  loading: boolean;
  text?: string;
  error?: string;
};

function isMuseImageCandidate(name: string, mimeType?: string): boolean {
  if (mimeType?.toLowerCase().startsWith('image/')) return true;
  return /\.(png|jpe?g|webp|gif|heic|heif|bmp)$/i.test(name);
}

function formatMuseBytes(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

async function copyMuseText(value: string): Promise<boolean> {
  if (!value) return false;
  try {
    const mod = require('expo-clipboard') as { setStringAsync?: (s: string) => Promise<void> };
    if (typeof mod?.setStringAsync === 'function') {
      await mod.setStringAsync(value);
      return true;
    }
  } catch { /* ignore in Node test harness */ }
  return false;
}

const CUE_VIEWER_HOSTS = [
  'cue.im',
  'www.cue.im',
  'app.cue.im',
  'manus.im',
  'www.manus.im',
  'api.manus.im',
  'manus.ai',
  'manuscdn.com',
  'cloudflare.com',
  'challenges.cloudflare.com',
  'google.com',
  'googleusercontent.com',
  'gstatic.com',
];

export function ComputerViewerScreen({ route, navigation }: Props) {
  useTranslation();
  const { styles, C, INK } = useStyles();
  const insets = useSafeAreaInsets();
  const { threadById, botById, connection } = useStore();
  const thread = threadById(route.params.threadId);
  const bot = thread ? botById(thread.botId) : undefined;
  const nativeBinding = bot?.nativeBinding;
  const provider = nativeBinding?.provider;
  const museAccountId = provider === 'muse' ? (nativeBinding?.accountId || '') : '';

  const [storeId, setStoreId] = useState('');
  const [nativeReady, setNativeReady] = useState(false);
  const [cueViewMode, setCueViewMode] = useState<'session' | 'home'>('session');
  const [reloadSignal, setReloadSignal] = useState(0);
  const [backSignal, setBackSignal] = useState(0);
  const [forwardSignal, setForwardSignal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [cueWaking, setCueWaking] = useState(false);
  const [cueRestarting, setCueRestarting] = useState(false);
  const [error, setError] = useState('');

  // Native Muse cloud console & live browser state
  const [museTab, setMuseTab] = useState<MuseConsoleTab>('browser');
  const [museLoading, setMuseLoading] = useState(false);
  const [museOverview, setMuseOverview] = useState<MuseOverviewSnapshot | null>(null);
  const [museArtifacts, setMuseArtifacts] = useState<MuseWorkspaceFile[]>([]);
  const [museDirPath, setMuseDirPath] = useState('workspace');
  const [museFiles, setMuseFiles] = useState<MuseWorkspaceFile[]>([]);
  const [musePermissions, setMusePermissions] = useState<MusePermissionItem[]>([]);
  const [museConnectors, setMuseConnectors] = useState<MuseConnectorItem[]>([]);
  const [museBrowserTasks, setMuseBrowserTasks] = useState<MuseBrowserTaskSummary[]>([]);
  const [activeBrowserTaskId, setActiveBrowserTaskId] = useState('');
  const [museTaskDetail, setMuseTaskDetail] = useState<MuseBrowserTaskDetail | null>(null);
  const [museBrowserPreviewUri, setMuseBrowserPreviewUri] = useState<string | null>(null);
  const [museTakeoverId, setMuseTakeoverId] = useState('');
  const [museTakeoverBusy, setMuseTakeoverBusy] = useState(false);
  const [museBrowserInteractionMode, setMuseBrowserInteractionMode] = useState<'scroll' | 'drag'>('scroll');
  const [museLaunchingBrowser, setMuseLaunchingBrowser] = useState(false);
  const [museClosingBrowser, setMuseClosingBrowser] = useState(false);
  const [museBrowserTextDraft, setMuseBrowserTextDraft] = useState('');
  const [museBrowserKeyboardOpen, setMuseBrowserKeyboardOpen] = useState(false);
  const [museBrowserFullscreen, setMuseBrowserFullscreen] = useState(false);
  const [museBrowserLandscape, setMuseBrowserLandscape] = useState(false);
  const { width: winWidth, height: winHeight } = useWindowDimensions?.() ?? { width: 390, height: 844 };
  const [museBrowserState, setMuseBrowserState] = useState<{ state: string; hasVideo?: boolean; width?: number; height?: number; message?: string }>({ state: 'idle' });
  const [museWaking, setMuseWaking] = useState(false);
  const [museUploading, setMuseUploading] = useState(false);
  const [museReader, setMuseReader] = useState<MuseReaderState | null>(null);
  const [museDocViewer, setMuseDocViewer] = useState<{
    title: string;
    extBadge?: string;
    localUri?: string;
    text?: string;
    path?: string;
  } | null>(null);
  const [museCopied, setMuseCopied] = useState(false);
  const [musePreviewImage, setMusePreviewImage] = useState<{ url: string; title: string } | null>(null);

  // Hermes configurable noVNC / computer-viewer URL state
  const [hermesUrl, setHermesUrl] = useState('');
  const [urlDraft, setUrlDraft] = useState('');
  const [saveScope, setSaveScope] = useState<'global' | 'bot'>('global');
  const [editingUrl, setEditingUrl] = useState(false);
  const [savingUrl, setSavingUrl] = useState(false);

  const mountedRef = useRef(true);
  const museConsoleScopeRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadNativeMuseConsole = async (targetDir = museDirPath) => {
    if (!museAccountId) return;
    const scope = ++museConsoleScopeRef.current;
    setMuseLoading(true);
    setError('');
    try {
      const [ovRes, artRes, filesRes, permRes, taskRes] = await Promise.allSettled([
        fetchMuseWorkspaceOverview(museAccountId),
        listMuseArtifacts(museAccountId),
        listMuseWorkspaceFiles(museAccountId, targetDir),
        listMusePermissionsAndConnectors(museAccountId),
        listMuseBrowserTasks(museAccountId, nativeBinding?.sessionId),
      ]);
      if (!mountedRef.current || scope !== museConsoleScopeRef.current) return;
      if (ovRes.status === 'fulfilled') setMuseOverview(ovRes.value);
      if (artRes.status === 'fulfilled') setMuseArtifacts(artRes.value);
      if (filesRes.status === 'fulfilled') setMuseFiles(filesRes.value);
      if (permRes.status === 'fulfilled') {
        setMusePermissions(permRes.value.permissions);
        setMuseConnectors(permRes.value.connectors);
      }
      if (taskRes.status === 'fulfilled') {
        setMuseBrowserTasks(taskRes.value);
        setActiveBrowserTaskId(prev => (prev && taskRes.value.some(item => item.taskId === prev)) ? prev : (taskRes.value[0]?.taskId || ''));
      }
      const settled = [ovRes, artRes, filesRes, permRes, taskRes];
      if (settled.every(r => r.status === 'rejected')) {
        const firstErr = (settled.find(r => r.status === 'rejected') as PromiseRejectedResult | undefined)?.reason;
        setError(firstErr instanceof Error ? firstErr.message : t('无法读取 Muse 云端主机状态。'));
      }
    } catch (err) {
      if (mountedRef.current && scope === museConsoleScopeRef.current) {
        setError(err instanceof Error ? err.message : t('无法读取 Muse 云端主机状态。'));
      }
    } finally {
      if (mountedRef.current && scope === museConsoleScopeRef.current) {
        setMuseLoading(false);
      }
    }
  };

  useEffect(() => {
    let active = true;
    const scope = ++museConsoleScopeRef.current;
    setError('');
    if (provider === 'muse') {
      if (museAccountId) {
        void (async () => {
          setMuseLoading(true);
          try {
            const [ovRes, artRes, filesRes, permRes, taskRes] = await Promise.allSettled([
              fetchMuseWorkspaceOverview(museAccountId),
              listMuseArtifacts(museAccountId),
              listMuseWorkspaceFiles(museAccountId, 'workspace'),
              listMusePermissionsAndConnectors(museAccountId),
              listMuseBrowserTasks(museAccountId, nativeBinding?.sessionId),
            ]);
            if (!active || !mountedRef.current || scope !== museConsoleScopeRef.current) return;
            if (ovRes.status === 'fulfilled') setMuseOverview(ovRes.value);
            if (artRes.status === 'fulfilled') setMuseArtifacts(artRes.value);
            if (filesRes.status === 'fulfilled') setMuseFiles(filesRes.value);
            if (permRes.status === 'fulfilled') {
              setMusePermissions(permRes.value.permissions);
              setMuseConnectors(permRes.value.connectors);
            }
            if (taskRes.status === 'fulfilled') {
              setMuseBrowserTasks(taskRes.value);
              setActiveBrowserTaskId(prev => (prev && taskRes.value.some(item => item.taskId === prev)) ? prev : (taskRes.value[0]?.taskId || ''));
            }
            const settled = [ovRes, artRes, filesRes, permRes, taskRes];
            if (settled.every(r => r.status === 'rejected')) {
              const firstErr = (settled.find(r => r.status === 'rejected') as PromiseRejectedResult | undefined)?.reason;
              setError(firstErr instanceof Error ? firstErr.message : t('无法读取 Muse 云端主机状态。'));
            }
          } finally {
            if (active && mountedRef.current && scope === museConsoleScopeRef.current) {
              setMuseLoading(false);
            }
          }
        })();
      }
      return () => { active = false; };
    }
    if (provider === 'cue') {
      setNativeReady(false);
      setLoading(true);
      void (async () => {
        try {
          const savedStoreId = await readNativeAccountStoreId('cue', nativeBinding!.accountId);
          const resolvedStoreId = savedStoreId || createNativeLoginStoreId();
          await cueNative.selectLoginSession(resolvedStoreId, nativeBinding!.accountId).catch(() => undefined);
          if (!active) return;
          setStoreId(resolvedStoreId);
          setNativeReady(true);
        } catch (err) {
          if (!active) return;
          setError(err instanceof Error ? err.message : t('无法加载云端工作区。'));
          setLoading(false);
        }
      })();
      return () => { active = false; };
    }
    void readComputerViewerConfig().then(config => {
      if (!active) return;
      const resolved = resolveHermesViewerUrl(config, bot?.id);
      setHermesUrl(resolved);
      setUrlDraft(resolved || (connection.url ? `${connection.url.replace(/\/+$/, '')}/vnc.html` : ''));
      setSaveScope(bot?.id && config.perBot?.[bot.id] ? 'bot' : 'global');
      setEditingUrl(!resolved);
    });
    return () => { active = false; };
  }, [bot?.id, connection.url, museAccountId, nativeBinding?.accountId, provider]);

  const activeBrowserTask = useMemo(
    () => museBrowserTasks.find(item => item.taskId === activeBrowserTaskId) || museBrowserTasks[0],
    [museBrowserTasks, activeBrowserTaskId],
  );

  // Sync active cloud browser presentation, metadata snapshot, and static preview fallback
  useEffect(() => {
    if (provider !== 'muse' || !museAccountId || !activeBrowserTaskId) {
      setMuseTaskDetail(null);
      setMuseBrowserPreviewUri(null);
      setMuseTakeoverId('');
      setMuseBrowserState({ state: 'idle' });
      return;
    }
    let active = true;
    void presentMuseBrowserTask(museAccountId, activeBrowserTaskId).catch(() => undefined);
    void resizeMuseBrowserViewer(museAccountId, activeBrowserTaskId, 1280, 800, 2).catch(() => undefined);
    void getMuseBrowserTask(museAccountId, activeBrowserTaskId)
      .then(detail => {
        if (!active || !mountedRef.current || !detail) return;
        setMuseTaskDetail(detail);
        if (detail.controlOwner === 'user' && detail.takeoverId) {
          setMuseTakeoverId(detail.takeoverId);
        } else {
          setMuseTakeoverId('');
        }
      })
      .catch(() => undefined);
    if (activeBrowserTask?.latestScreenshotSha256 || activeBrowserTask?.latestActionId) {
      void fetchMuseBrowserPreview(museAccountId, {
        taskId: activeBrowserTaskId,
        sha256: activeBrowserTask?.latestScreenshotSha256,
        actionId: activeBrowserTask?.latestActionId,
      })
        .then(uri => {
          if (active && mountedRef.current && uri) setMuseBrowserPreviewUri(uri);
        })
        .catch(() => undefined);
    } else {
      setMuseBrowserPreviewUri(null);
    }
    return () => { active = false; };
  }, [provider, museAccountId, activeBrowserTaskId, reloadSignal, activeBrowserTask?.latestScreenshotSha256, activeBrowserTask?.latestActionId]);

  // Keep user takeover lease alive every 20s while controlling the cloud browser
  useEffect(() => {
    if (provider !== 'muse' || !museAccountId || !activeBrowserTaskId || !museTakeoverId) return;
    const timer = setInterval(() => {
      void heartbeatMuseBrowserTakeover(museAccountId, activeBrowserTaskId).catch(() => undefined);
    }, 20_000);
    return () => {
      clearInterval(timer);
    };
  }, [provider, museAccountId, activeBrowserTaskId, museTakeoverId]);

  const cueUrl = useMemo(() => {
    const sid = nativeBinding?.sessionId?.trim();
    if (cueViewMode === 'session' && sid && !sid.includes('/')) {
      return `https://cue.im/app/${encodeURIComponent(sid)}`;
    }
    return 'https://cue.im/';
  }, [cueViewMode, nativeBinding?.sessionId]);

  async function toggleMuseBrowserTakeover() {
    if (!museAccountId || !activeBrowserTaskId || museTakeoverBusy) return;
    setMuseTakeoverBusy(true);
    setError('');
    try {
      if (museTakeoverId) {
        await releaseMuseBrowserTask(museAccountId, activeBrowserTaskId, museTakeoverId);
        setMuseTakeoverId('');
      } else {
        await presentMuseBrowserTask(museAccountId, activeBrowserTaskId).catch(() => undefined);
        const res = await takeoverMuseBrowserTask(museAccountId, activeBrowserTaskId);
        setMuseTakeoverId(res.takeoverId || 'active');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t('切换 Muse 云端浏览器控制权失败。'));
    } finally {
      setMuseTakeoverBusy(false);
    }
  }

  async function handleLaunchMuseBrowser() {
    if (!museAccountId || museLaunchingBrowser) return;
    setMuseLaunchingBrowser(true);
    setError('');
    try {
      await wakeMuseVm(museAccountId).catch(() => false);
      const leased = await leaseMuseCloudBrowser(museAccountId, undefined, {
        sessionId: nativeBinding?.sessionId,
      });
      const tasks = await listMuseBrowserTasks(museAccountId, nativeBinding?.sessionId);
      if (!mountedRef.current) return;
      setMuseBrowserTasks(tasks);
      const chosenId = leased.taskId || tasks[0]?.taskId || '';
      if (chosenId) {
        setActiveBrowserTaskId(chosenId);
        await presentMuseBrowserTask(museAccountId, chosenId).catch(() => undefined);
      }
      setReloadSignal(n => n + 1);
    } catch (err) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : t('启动 Muse 云端浏览器失败（HTTP {0}）。', { '0': 503 }));
      }
    } finally {
      if (mountedRef.current) setMuseLaunchingBrowser(false);
    }
  }

  async function handleCloseActiveBrowser() {
    if (!museAccountId || !activeBrowserTaskId || museClosingBrowser) return;
    setMuseClosingBrowser(true);
    setError('');
    try {
      await closeMuseBrowserTask(museAccountId, activeBrowserTaskId);
      setMuseTakeoverId('');
      const tasks = await listMuseBrowserTasks(museAccountId, nativeBinding?.sessionId);
      if (!mountedRef.current) return;
      setMuseBrowserTasks(tasks);
      setActiveBrowserTaskId(tasks[0]?.taskId || '');
    } catch (err) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : t('关闭 Muse 云端浏览器失败（HTTP {0}）。', { '0': 503 }));
      }
    } finally {
      if (mountedRef.current) setMuseClosingBrowser(false);
    }
  }

  async function ensureBrowserTakeover(): Promise<string> {
    if (museTakeoverId) return museTakeoverId;
    if (!museAccountId || !activeBrowserTaskId) return '';
    setMuseTakeoverBusy(true);
    try {
      await presentMuseBrowserTask(museAccountId, activeBrowserTaskId).catch(() => undefined);
      const res = await takeoverMuseBrowserTask(museAccountId, activeBrowserTaskId);
      const id = res.takeoverId || 'active';
      setMuseTakeoverId(id);
      return id;
    } catch (err) {
      setError(err instanceof Error ? err.message : t('切换 Muse 云端浏览器控制权失败。'));
      return '';
    } finally {
      setMuseTakeoverBusy(false);
    }
  }

  async function handleOpenBrowserKeyboard() {
    if (!activeBrowserTaskId) return;
    if (museBrowserKeyboardOpen) {
      setMuseBrowserKeyboardOpen(false);
      return;
    }
    const tkId = await ensureBrowserTakeover();
    if (tkId) setMuseBrowserKeyboardOpen(true);
  }

  async function handleSendCloudBrowserText() {
    const clean = museBrowserTextDraft.trim();
    if (!clean || !activeBrowserTaskId) return;
    const tkId = museTakeoverId || (await ensureBrowserTakeover());
    if (!tkId) return;
    setMuseBrowserTextDraft('');
    const pasted = museAccountId
      ? await pasteMuseBrowserClipboard(museAccountId, activeBrowserTaskId, clean, tkId).catch(() => false)
      : false;
    if (!pasted) {
      await museNative.sendCloudBrowserText?.(activeBrowserTaskId, clean).catch(() => undefined);
    }
  }

  async function handlePasteClipboardToCloudBrowser() {
    if (!activeBrowserTaskId) return;
    const tkId = museTakeoverId || (await ensureBrowserTakeover());
    if (!tkId) return;
    let clipText = '';
    try {
      const mod = require('expo-clipboard') as { getStringAsync?: () => Promise<string> };
      if (typeof mod?.getStringAsync === 'function') {
        clipText = (await mod.getStringAsync()).trim();
      }
    } catch { /* ignore */ }
    if (!clipText) {
      setError(t('剪贴板为空'));
      return;
    }
    const pasted = museAccountId
      ? await pasteMuseBrowserClipboard(museAccountId, activeBrowserTaskId, clipText, tkId).catch(() => false)
      : false;
    if (!pasted) {
      await museNative.sendCloudBrowserText?.(activeBrowserTaskId, clipText).catch(() => undefined);
    }
  }

  const activeExternalUrl =
    provider === 'cue'
      ? cueUrl
      : provider === 'muse'
        ? ''
        : hermesUrl;

  async function openMuseEntry(entry: MuseWorkspaceFile) {
    const scope = museConsoleScopeRef.current;
    if (entry.isDir) {
      setMuseDirPath(entry.path);
      setMuseReader(null);
      setMuseLoading(true);
      try {
        const rows = await listMuseWorkspaceFiles(museAccountId, entry.path);
        if (!mountedRef.current || scope !== museConsoleScopeRef.current) return;
        setMuseFiles(rows);
      } catch (err) {
        if (mountedRef.current && scope === museConsoleScopeRef.current) {
          setError(err instanceof Error ? err.message : t('无法读取目录内容。'));
        }
      } finally {
        if (mountedRef.current && scope === museConsoleScopeRef.current) {
          setMuseLoading(false);
        }
      }
      return;
    }
    if (!museAccountId) return;
    setMuseCopied(false);
    const sourceCandidate = String(entry.url || entry.path || entry.name || '').trim();
    const mime = entry.mimeType || '';
    const isImg = /\.(png|jpe?g|webp|gif|heic|heif|bmp)$/i.test(entry.name || sourceCandidate) || mime.toLowerCase().startsWith('image/');
    const isVideo = /\.(mp4|mov|m4v|webm|avi|mkv)(\?|#|$)/i.test(entry.name || sourceCandidate) || mime.toLowerCase().startsWith('video/');
    const isAudio = /\.(mp3|m4a|wav|aac|ogg|opus|flac)(\?|#|$)/i.test(entry.name || sourceCandidate) || mime.toLowerCase().startsWith('audio/');
    const isRichDoc = isMuseDocumentPreviewCandidate(entry.name || sourceCandidate);

    if (isImg) {
      if (typeof museNative.fetchChatMedia === 'function') {
        const media = await museNative.fetchChatMedia(museAccountId, sourceCandidate, 'image').catch(() => null);
        if (mountedRef.current && scope === museConsoleScopeRef.current && media?.localUri) {
          setMusePreviewImage({ url: media.localUri, title: entry.name });
          return;
        }
      }
    }

    if (isVideo) {
      try {
        const localUri = /^file:\/\//i.test(sourceCandidate)
          ? sourceCandidate
          : (typeof museNative.fetchChatMedia === 'function'
              ? (await museNative.fetchChatMedia(museAccountId, sourceCandidate, 'video'))?.localUri || ''
              : '');
        if (!mountedRef.current || scope !== museConsoleScopeRef.current) return;
        if (localUri && typeof museNative.presentVideoPlayer === 'function') {
          await museNative.presentVideoPlayer(localUri);
          return;
        }
      } catch { /* fall through to reader error */ }
    }

    if (isAudio) {
      try {
        const localUri = /^file:\/\//i.test(sourceCandidate)
          ? sourceCandidate
          : (typeof museNative.fetchChatMedia === 'function'
              ? (await museNative.fetchChatMedia(museAccountId, sourceCandidate, 'audio'))?.localUri || ''
              : '');
        if (!mountedRef.current || scope !== museConsoleScopeRef.current) return;
        if (localUri && typeof museNative.togglePlayAudioFile === 'function') {
          await museNative.togglePlayAudioFile(`cv:${entry.path}`, localUri, true);
          return;
        }
      } catch { /* fall through */ }
    }

    setMuseReader({ path: entry.path, name: entry.name, loading: true });
    try {
      const unwrapped = unwrapMuseWorkspaceFilePath(sourceCandidate);
      let loaded: Awaited<ReturnType<typeof readMuseWorkspaceFile>> | null = null;
      if (unwrapped && !/^https?:\/\//i.test(unwrapped)) {
        loaded = await readMuseWorkspaceFile(museAccountId, unwrapped).catch(() => null);
      }
      if (!mountedRef.current || scope !== museConsoleScopeRef.current) return;
      if (loaded) {
        if (isImg && loaded.dataBase64) {
          setMuseReader(null);
          setMusePreviewImage({ url: `data:${loaded.mimeType || 'image/png'};base64,${loaded.dataBase64}`, title: loaded.name });
          return;
        }
        if (loaded.text !== undefined) {
          setMuseReader(null);
          setMuseDocViewer({
            title: loaded.name || entry.name,
            extBadge: inferDocumentExtBadge({ name: loaded.name || entry.name, path: entry.path, mimeType: loaded.mimeType || mime }),
            text: loaded.text,
            path: entry.path,
          });
          return;
        }
        if (loaded.dataBase64 && typeof museNative.cacheChatDocument === 'function') {
          const cached = await museNative.cacheChatDocument(museAccountId, entry.name || loaded.name, loaded.dataBase64, null).catch(() => null);
          if (cached?.localUri && mountedRef.current && scope === museConsoleScopeRef.current) {
            setMuseReader(null);
            setMuseDocViewer({
              title: loaded.name || entry.name,
              extBadge: inferDocumentExtBadge({ name: loaded.name || entry.name, path: entry.path, mimeType: cached.mimeType || mime }),
              localUri: cached.localUri,
              path: entry.path,
            });
            return;
          }
        }
      }
      if (isRichDoc || !loaded) {
        const fetched = await fetchMuseDocWithHints(museAccountId, sourceCandidate, entry.name, mime).catch(() => null);
        if (!mountedRef.current || scope !== museConsoleScopeRef.current) return;
        if (fetched?.localUri) {
          setMuseReader(null);
          setMuseDocViewer({
            title: entry.name,
            extBadge: inferDocumentExtBadge({ name: entry.name, path: entry.path, mimeType: fetched.mimeType || mime }),
            localUri: fetched.localUri,
            path: entry.path,
          });
          return;
        }
      }
      setMuseReader({
        path: entry.path,
        name: entry.name,
        loading: false,
        error: t('无法下载或打开该文件，请检查网络或代理后重试。'),
      });
    } catch (err) {
      if (mountedRef.current && scope === museConsoleScopeRef.current) {
        setMuseReader({
          path: entry.path,
          name: entry.name,
          loading: false,
          error: err instanceof Error ? err.message : t('无法读取文件内容。'),
        });
      }
    }
  }

  async function handleMuseUploadFile() {
    if (!museAccountId || museUploading) return;
    setMuseUploading(true);
    setError('');
    try {
      const picker = await import('expo-document-picker');
      const picked = await picker.getDocumentAsync({ type: '*/*', copyToCacheDirectory: true });
      if (picked.canceled || !picked.assets?.[0]) return;
      const asset = picked.assets[0];
      const { base64 } = await readAttachmentBase64({ uri: asset.uri, name: asset.name, file: asset.file });
      await uploadMuseWorkspaceFile(museAccountId, asset.name || 'file', base64, undefined, {
        targetDir: museDirPath || 'workspace/user/files',
        uniqueSuffix: false,
      });
      const rows = await listMuseWorkspaceFiles(museAccountId, museDirPath);
      setMuseFiles(rows);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('上传工作区文件失败。'));
    } finally {
      setMuseUploading(false);
    }
  }

  async function saveHermesViewer() {
    const clean = normalizeViewerUrl(urlDraft);
    if (!clean) {
      setError(t('请输入有效的 http:// 或 https:// 远程桌面地址。'));
      return;
    }
    setSavingUrl(true);
    setError('');
    try {
      const next = await saveComputerViewerUrl(clean, saveScope === 'bot' ? bot?.id : undefined);
      setHermesUrl(resolveHermesViewerUrl(next, bot?.id));
      setEditingUrl(false);
      setReloadSignal(n => n + 1);
    } catch {
      setError(t('地址保存失败，请重试。'));
    } finally {
      setSavingUrl(false);
    }
  }

  async function clearHermesViewer() {
    setSavingUrl(true);
    setError('');
    try {
      const next = await saveComputerViewerUrl('', saveScope === 'bot' ? bot?.id : undefined);
      const resolved = resolveHermesViewerUrl(next, bot?.id);
      setHermesUrl(resolved);
      setUrlDraft(resolved);
      setEditingUrl(true);
    } finally {
      setSavingUrl(false);
    }
  }

  const WebView = useMemo(() => getWebViewComponent(), []);

  const badgeLabel =
    provider === 'cue'
      ? t('Cue 云端电脑')
      : provider === 'muse'
        ? t('Muse 云端主机控制台')
        : t('Hermes 远程桌面');

  const isBrowserImmersive = provider === 'muse' && museTab === 'browser' && museBrowserFullscreen && Boolean(activeBrowserTaskId);
  const rotatedStageW = Math.max(240, winHeight - insets.top - insets.bottom - 96);
  const rotatedStageH = Math.max(240, winWidth - 16);

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
    <View style={[styles.root, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
      {!isBrowserImmersive ? (
      <View style={styles.header}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('返回')}
          onPress={() => navigation.goBack()}
          style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
        >
          <BackIcon size={17} color={C.text} />
        </Pressable>

        <View style={styles.headerCenter}>
          <BotAvatar
            shape={bot?.shape || 'cercle'}
            color={bot?.color || '#8b5cf6'}
            provider={provider}
            accountId={nativeBinding?.accountId}
            avatarStyle={bot?.avatarStyle || nativeBinding?.avatarStyle}
            size={24}
            animated={false}
            ringColor={C.bg}
          />
          <View style={styles.headerCopy}>
            <Text numberOfLines={1} style={styles.headerTitle}>
              {bot?.name || thread?.name || t('远程电脑画面')}
            </Text>
            <Text numberOfLines={1} style={styles.headerSub}>
              {badgeLabel}
            </Text>
          </View>
        </View>

        <View style={styles.headerActions}>
          {provider === 'cue' || provider === 'muse' || (hermesUrl && !editingUrl) ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('刷新画面')}
              onPress={() => {
                setError('');
                if (provider === 'muse') {
                  void loadNativeMuseConsole(museDirPath);
                  if (museTab === 'browser') setReloadSignal(n => n + 1);
                  return;
                }
                setLoading(true);
                setReloadSignal(n => n + 1);
              }}
              style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
            >
              <RefreshIcon size={15} color={C.text} />
            </Pressable>
          ) : null}
          {!provider && hermesUrl ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('编辑远程桌面地址')}
              onPress={() => setEditingUrl(value => !value)}
              style={({ pressed }) => [styles.pillBtn, pressed && styles.pressed]}
            >
              <Text style={styles.pillBtnText}>{editingUrl ? t('查看画面') : t('设置地址')}</Text>
            </Pressable>
          ) : null}
          {activeExternalUrl ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('在浏览器中打开')}
              onPress={() => void Linking?.openURL?.(activeExternalUrl)?.catch?.(() => undefined)}
              style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
            >
              <ExportIcon size={15} color={C.text} />
            </Pressable>
          ) : null}
        </View>
      </View>
      ) : null}

      {provider === 'cue' ? (
        <View style={styles.subBar}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('后退')}
            onPress={() => setBackSignal(n => n + 1)}
            style={({ pressed }) => [styles.subPill, pressed && styles.pressed]}
          >
            <Text style={styles.subPillText}>‹</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('前进')}
            onPress={() => setForwardSignal(n => n + 1)}
            style={({ pressed }) => [styles.subPill, pressed && styles.pressed]}
          >
            <Text style={styles.subPillText}>›</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={() => setCueViewMode(mode => (mode === 'session' ? 'home' : 'session'))}
            style={({ pressed }) => [styles.subPill, pressed && styles.pressed]}
          >
            <Text style={styles.subPillText}>
              {cueViewMode === 'session' ? t('切到 Cue 主页') : t('切到当前会话')}
            </Text>
          </Pressable>
          <Pressable
            testID="cue-wake-sandbox-pill"
            accessibilityRole="button"
            disabled={cueWaking || !nativeBinding?.accountId}
            onPress={() => {
              if (!nativeBinding?.accountId || cueWaking) return;
              setCueWaking(true);
              setError('');
              void startCueSandbox(nativeBinding.accountId, nativeBinding.sessionId)
                .then(() => {
                  setLoading(true);
                  setReloadSignal(n => n + 1);
                })
                .catch(err => setError(err instanceof Error ? err.message : t('唤醒 Cue 云端沙箱失败。')))
                .finally(() => setCueWaking(false));
            }}
            style={({ pressed }) => [styles.subPill, pressed && styles.pressed]}
          >
            <Text style={styles.subPillText}>{cueWaking ? t('唤醒中…') : t('唤醒沙箱')}</Text>
          </Pressable>
          <Pressable
            testID="cue-restart-sandbox-pill"
            accessibilityRole="button"
            disabled={cueRestarting || !nativeBinding?.accountId}
            onPress={() => {
              if (!nativeBinding?.accountId || cueRestarting) return;
              Alert.alert(
                t('重启云端沙箱'),
                t('将强行重启当前 Cue 云端沙箱环境，正在运行的临时进程会中断。确认继续吗？'),
                [
                  { text: t('取消'), style: 'cancel' },
                  {
                    text: t('重启'),
                    style: 'destructive',
                    onPress: () => {
                      setCueRestarting(true);
                      setError('');
                      void hardRestartCueSandbox(nativeBinding.accountId)
                        .then(() => {
                          setLoading(true);
                          setReloadSignal(n => n + 1);
                        })
                        .catch(err => setError(err instanceof Error ? err.message : t('重启 Cue 云端沙箱失败。')))
                        .finally(() => setCueRestarting(false));
                    },
                  },
                ],
              );
            }}
            style={({ pressed }) => [styles.subPill, pressed && styles.pressed]}
          >
            <Text style={styles.subPillText}>{cueRestarting ? t('重启中…') : t('重启沙箱')}</Text>
          </Pressable>
          <Text numberOfLines={1} style={styles.subBarHint}>
            {t('已复用该账号独立登录态，可在页内展开沙箱电脑画面')}
          </Text>
        </View>
      ) : provider === 'muse' ? null : null}

      {error ? (
        <View style={styles.errorBanner}>
          <Text accessibilityRole="alert" style={styles.errorText}>{error}</Text>
          <View style={styles.errorActionsRow}>
            {provider === 'muse' ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  setError('');
                  void loadNativeMuseConsole(museDirPath);
                  if (museTab === 'browser') setReloadSignal(n => n + 1);
                }}
                style={({ pressed }) => [styles.reauthPill, pressed && styles.pressed]}
              >
                <Text style={styles.reauthPillText}>{t('重试')}</Text>
              </Pressable>
            ) : null}
            {(provider === 'cue' || provider === 'muse') && nativeBinding?.accountId ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  if (provider === 'cue') {
                    navigation.navigate('CueAgents', { accountId: nativeBinding.accountId });
                  } else {
                    navigation.navigate('MuseAgents', { accountId: nativeBinding.accountId });
                  }
                }}
                style={({ pressed }) => [styles.reauthPill, pressed && styles.pressed]}
              >
                <Text style={styles.reauthPillText}>{t('重新验证账号')}</Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      ) : null}

      {provider === 'cue' ? (
        Platform.OS === 'ios' && CueAccountWebView ? (
          nativeReady && storeId ? (
            <View testID="computer-viewer-cue" style={styles.stage}>
              <CueAccountWebView
                key={`${storeId}:${cueUrl}`}
                style={styles.webview}
                storeId={storeId}
                sourceUrl={cueUrl}
                allowedHosts={CUE_VIEWER_HOSTS}
                backSignal={backSignal}
                forwardSignal={forwardSignal}
                reloadSignal={reloadSignal}
                onLoadEnd={() => setLoading(false)}
                onError={event => {
                  setLoading(false);
                  setError(event.nativeEvent?.message || t('Cue 云端画面加载失败，请检查代理或网络。'));
                }}
              />
              {loading ? (
                <View style={styles.loadingPill}>
                  <ActivityIndicator size="small" color={C.blue} />
                  <Text style={styles.loadingText}>{t('正在连接 Cue 云端工作区…')}</Text>
                </View>
              ) : null}
            </View>
          ) : (
            <View style={styles.centerBox}>
              <ActivityIndicator color={C.blue} />
              <Text style={styles.centerText}>{t('正在准备 Cue 账号会话…')}</Text>
            </View>
          )
        ) : (
          <View style={styles.centerBox}>
            <MonitorIcon size={34} color={C.text2} />
            <Text style={styles.centerTitle}>{t('Cue 云端电脑画面')}</Text>
            <Text style={styles.centerText}>
              {t('iPhone 端会直接复用当前 Cue 账号的独立登录态打开沙箱电脑画面。')}
            </Text>
            <PrimaryButton
              label={t('在浏览器中打开')}
              onPress={() => void Linking?.openURL?.(cueUrl)?.catch?.(() => undefined)}
            />
          </View>
        )
      ) : provider === 'muse' ? (
        <View testID="computer-viewer-muse-native" style={styles.museConsoleWrap}>
          {museTab !== 'browser' ? (
            <View style={styles.museHeroCard}>
              <View style={styles.museHeroTop}>
                <BotAvatar
                  shape={bot?.shape || 'cercle'}
                  color={bot?.color || '#2563eb'}
                  provider="muse"
                  accountId={museAccountId}
                  avatarStyle={bot?.avatarStyle || nativeBinding?.avatarStyle || 'muse-live'}
                  size={52}
                  animated
                  ringColor={C.cardRaised}
                />
                <View style={styles.museHeroCopy}>
                  <Text numberOfLines={1} style={styles.museHeroName}>
                    {museOverview?.identity?.emoji ? `${museOverview.identity.emoji} ` : ''}
                    {museOverview?.identity?.name || bot?.name || 'Muse'}
                  </Text>
                  <Text numberOfLines={1} style={styles.museHeroMeta}>
                    {museOverview?.vmType === 'hatch_cvm' || museOverview?.vmType === 'confidential'
                      ? t('机密虚拟机 (CVM)')
                      : t('Muse 云端工作区')}
                    {museOverview?.vmState ? ` · ${museOverview.vmState}` : ''}
                    {museOverview?.endpointHost ? ` · ${museOverview.endpointHost}` : ''}
                  </Text>
                  <Text numberOfLines={1} style={styles.museHeroMeta}>
                    {nativeQuotaLabel((museOverview?.quota || nativeBinding?.quota) as any) || nativeBinding?.accountEmail || t('原生直连已就绪')}
                  </Text>
                </View>
                <Pressable
                  disabled={museWaking || !museAccountId}
                  onPress={() => {
                    if (!museAccountId) return;
                    setMuseWaking(true);
                    void wakeMuseVm(museAccountId)
                      .then(() => loadNativeMuseConsole(museDirPath))
                      .finally(() => setMuseWaking(false));
                  }}
                  style={({ pressed }) => [styles.pillBtn, pressed && styles.pressed]}
                >
                  <Text style={styles.pillBtnText}>{museWaking ? t('唤醒中…') : t('唤醒主机')}</Text>
                </Pressable>
              </View>
              {(() => {
                const pct = nativeQuotaRemainingPercent((museOverview?.quota || nativeBinding?.quota) as any);
                if (pct == null) return null;
                return (
                  <View style={styles.museQuotaTrack}>
                    <View style={[styles.museQuotaFill, { width: `${Math.max(4, pct)}%`, backgroundColor: pct <= 15 ? C.red : '#10b981' }]} />
                  </View>
                );
              })()}
            </View>
          ) : null}

          {!isBrowserImmersive ? (
          <View style={styles.museTabRow}>
            {([
              ['browser', t('浏览器')],
              ['overview', t('概览')],
              ['artifacts', t('产物')],
              ['files', t('文件')],
              ['permissions', t('权限')],
            ] as Array<[MuseConsoleTab, string]>).map(([key, label]) => {
              const active = museTab === key;
              return (
                <Pressable
                  key={key}
                  testID={`muse-console-tab-${key}`}
                  onPress={() => {
                    setMuseReader(null);
                    setMuseTab(key);
                  }}
                  style={[styles.museTabPill, active && styles.museTabPillActive]}
                >
                  <Text numberOfLines={1} style={[styles.museTabText, active && styles.museTabTextActive]}>{label}</Text>
                </Pressable>
              );
            })}
          </View>
          ) : null}

          {museReader ? (
            <View style={styles.museReaderCard} testID="muse-console-reader">
              <View style={styles.museReaderHead}>
                <Pressable onPress={() => setMuseReader(null)} style={({ pressed }) => [styles.subPill, pressed && styles.pressed]}>
                  <Text style={styles.subPillText}>‹ {t('返回列表')}</Text>
                </Pressable>
                <Text numberOfLines={1} style={[styles.headerTitle, { flex: 1 }]}>{museReader.name}</Text>
              </View>
              {museReader.loading ? (
                <View style={styles.centerBox}>
                  <ActivityIndicator size="small" color={C.blue} />
                  <Text style={styles.centerText}>{t('正在读取文件内容…')}</Text>
                </View>
              ) : museReader.error ? (
                <Text style={styles.errorText}>{museReader.error}</Text>
              ) : (
                <ScrollView style={styles.museReaderScroll}>
                  <Text selectable style={styles.museReaderCode}>{museReader.text || ''}</Text>
                </ScrollView>
              )}
              <View style={styles.museReaderActions}>
                {museReader.text ? (
                  <Pressable
                    onPress={() => {
                      void copyMuseText(museReader.text || '').then(ok => {
                        if (ok) {
                          setMuseCopied(true);
                          setTimeout(() => setMuseCopied(false), 1800);
                        }
                      });
                    }}
                    style={({ pressed }) => [styles.pillBtn, pressed && styles.pressed]}
                  >
                    <Text style={styles.pillBtnText}>{museCopied ? t('已复制') : t('复制内容')}</Text>
                  </Pressable>
                ) : null}
                <Pressable
                  onPress={() => void Share?.share?.({ title: museReader.name, message: museReader.text || museReader.path })?.catch?.(() => undefined)}
                  style={({ pressed }) => [styles.pillBtn, pressed && styles.pressed]}
                >
                  <Text style={styles.pillBtnText}>{t('系统分享')}</Text>
                </Pressable>
              </View>
            </View>
          ) : museTab === 'browser' ? (
            <View testID="muse-live-browser-stage" style={styles.museBrowserStage}>
              <View style={styles.museBrowserBar}>
                <View style={styles.museBrowserStatus}>
                  <View
                    style={[
                      styles.museBrowserDot,
                      {
                        backgroundColor: museTakeoverId
                          ? '#f59e0b'
                          : museBrowserState.hasVideo
                            ? '#10b981'
                            : museBrowserState.state === 'error'
                              ? C.red
                              : C.blue,
                      },
                    ]}
                  />
                  <Text numberOfLines={1} style={styles.museBrowserStatusText}>
                    {museTakeoverId
                      ? `${t('已接管操作')}${museTaskDetail?.activeTabUrl || activeBrowserTask?.currentSite ? ` · ${museTaskDetail?.activeTabUrl || activeBrowserTask?.currentSite}` : ''}`
                      : museTaskDetail?.activeTabUrl || activeBrowserTask?.url || activeBrowserTask?.currentSite || activeBrowserTask?.title || t('Muse 云端浏览器')}
                  </Text>
                </View>
                <View style={styles.museBrowserControls}>
                  {isBrowserImmersive ? (
                    <Pressable
                      testID="muse-browser-exit-fullscreen"
                      onPress={() => {
                        setMuseBrowserFullscreen(false);
                        setMuseBrowserLandscape(false);
                      }}
                      style={({ pressed }) => [styles.subPill, pressed && styles.pressed]}
                    >
                      <Text style={styles.subPillText}>{t('退出全屏')}</Text>
                    </Pressable>
                  ) : (
                    <Pressable
                      disabled={museLaunchingBrowser || !museAccountId}
                      onPress={() => void handleLaunchMuseBrowser()}
                      style={({ pressed }) => [styles.subPill, pressed && styles.pressed]}
                    >
                      <Text style={styles.subPillText}>{museLaunchingBrowser ? t('正在启动…') : t('新建')}</Text>
                    </Pressable>
                  )}
                  {activeBrowserTaskId ? (
                    <>
                      <Pressable
                        testID="muse-browser-takeover-btn"
                        disabled={museTakeoverBusy}
                        onPress={() => void toggleMuseBrowserTakeover()}
                        style={({ pressed }) => [
                          styles.subPill,
                          Boolean(museTakeoverId) && { borderColor: '#f59e0b' },
                          pressed && styles.pressed,
                        ]}
                      >
                        <Text style={styles.subPillText}>
                          {museTakeoverBusy ? t('处理中…') : museTakeoverId ? t('交还') : t('接管')}
                        </Text>
                      </Pressable>
                      <Pressable
                        testID="muse-browser-kbd-toggle"
                        onPress={() => void handleOpenBrowserKeyboard()}
                        style={({ pressed }) => [
                          styles.subPill,
                          museBrowserKeyboardOpen && { borderColor: C.blue },
                          pressed && styles.pressed,
                        ]}
                      >
                        <KeyboardIcon size={13} color={museBrowserKeyboardOpen ? C.blue : C.text} />
                      </Pressable>
                      {museTakeoverId ? (
                        <Pressable
                          testID="muse-browser-mode-toggle"
                          onPress={() => setMuseBrowserInteractionMode(m => (m === 'scroll' ? 'drag' : 'scroll'))}
                          style={({ pressed }) => [
                            styles.subPill,
                            museBrowserInteractionMode === 'drag' && { borderColor: C.blue },
                            pressed && styles.pressed,
                          ]}
                        >
                          <Text style={styles.subPillText}>
                            {museBrowserInteractionMode === 'drag' ? t('拖拽') : t('滚动')}
                          </Text>
                        </Pressable>
                      ) : null}
                      {isBrowserImmersive ? (
                        <Pressable
                          testID="muse-browser-landscape-toggle"
                          onPress={() => setMuseBrowserLandscape(v => !v)}
                          style={({ pressed }) => [
                            styles.subPill,
                            museBrowserLandscape && { borderColor: C.blue },
                            pressed && styles.pressed,
                          ]}
                        >
                          <Text style={styles.subPillText}>
                            {museBrowserLandscape ? t('竖屏') : t('横屏')}
                          </Text>
                        </Pressable>
                      ) : (
                        <Pressable
                          testID="muse-browser-fullscreen-btn"
                          onPress={() => setMuseBrowserFullscreen(true)}
                          style={({ pressed }) => [styles.subPill, pressed && styles.pressed]}
                        >
                          <Text style={styles.subPillText}>{t('全屏')}</Text>
                        </Pressable>
                      )}
                      {!isBrowserImmersive ? (
                        <Pressable
                          disabled={museClosingBrowser}
                          accessibilityRole="button"
                          accessibilityLabel={t('关闭浏览器')}
                          onPress={() => void handleCloseActiveBrowser()}
                          style={({ pressed }) => [styles.subPill, pressed && styles.pressed]}
                        >
                          <CloseIcon size={11} color={INK.quiet} />
                        </Pressable>
                      ) : null}
                    </>
                  ) : null}
                </View>
              </View>

              {museBrowserTasks.length > 1 ? (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.museTaskStrip} contentContainerStyle={{ gap: 6 }}>
                  {museBrowserTasks.map(task => {
                    const selected = task.taskId === activeBrowserTaskId;
                    return (
                      <Pressable
                        key={task.taskId}
                        onPress={() => {
                          setMuseTakeoverId('');
                          setActiveBrowserTaskId(task.taskId);
                        }}
                        style={[styles.subPill, selected && { borderColor: C.blue }]}
                      >
                        <Text numberOfLines={1} style={styles.subPillText}>
                          {task.currentSite || task.title}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              ) : null}

              <View style={[styles.museBrowserViewport, isBrowserImmersive && styles.museBrowserViewportImmersive]}>
                {activeBrowserTaskId ? (
                  Platform.OS === 'ios' && MuseCloudBrowserView ? (
                    <>
                      {museBrowserPreviewUri && !museBrowserState.hasVideo ? (
                        <Image
                          source={{ uri: museBrowserPreviewUri }}
                          style={styles.previewOverlay}
                          resizeMode="contain"
                          pointerEvents="none"
                        />
                      ) : null}
                      <View
                        style={
                          isBrowserImmersive && museBrowserLandscape
                            ? {
                                width: rotatedStageW,
                                height: rotatedStageH,
                                transform: [{ rotate: '90deg' }],
                              }
                            : styles.webview
                        }
                      >
                        <MuseCloudBrowserView
                          key={`${museAccountId}:${activeBrowserTaskId}`}
                          style={styles.webview}
                          accountId={museAccountId}
                          taskId={activeBrowserTaskId}
                          viewOnly={!museTakeoverId}
                          interactionMode={museBrowserInteractionMode}
                          reloadSignal={reloadSignal}
                          onBrowserState={event => {
                            const ev = event?.nativeEvent;
                            if (!ev) return;
                            setMuseBrowserState({
                              state: ev.state || 'idle',
                              hasVideo: Boolean(ev.hasVideo),
                              width: ev.width,
                              height: ev.height,
                              message: ev.message,
                            });
                            if (ev.state === 'error' && ev.message && !ev.hasVideo) {
                              setError(ev.message);
                            } else if (ev.state === 'streaming') {
                              setError('');
                            }
                          }}
                        />
                      </View>
                      {museBrowserState.state === 'connecting' && !museBrowserState.hasVideo ? (
                        <View style={styles.loadingPill}>
                          <ActivityIndicator size="small" color={C.blue} />
                          <Text style={styles.loadingText}>{t('正在接入 Muse 云端浏览器…')}</Text>
                        </View>
                      ) : museBrowserState.state === 'connecting' && museBrowserState.hasVideo ? (
                        <View style={styles.loadingPill}>
                          <ActivityIndicator size="small" color={C.blue} />
                          <Text style={styles.loadingText}>{t('网络波动，正在自动重连画面…')}</Text>
                        </View>
                      ) : !museBrowserState.hasVideo && (museBrowserState.state === 'error' || museBrowserState.state === 'ended') ? (
                        <View style={styles.browserOverlayBox}>
                          <Text style={styles.browserOverlayTitle}>{t('云端浏览器连接中断')}</Text>
                          {museBrowserState.message ? (
                            <Text style={styles.browserOverlaySub} numberOfLines={3}>{museBrowserState.message}</Text>
                          ) : null}
                          <Pressable
                            onPress={() => {
                              setError('');
                              setReloadSignal(v => v + 1);
                            }}
                            style={({ pressed }) => [styles.primaryPillBtn, pressed && styles.pressed]}
                          >
                            <Text style={styles.primaryPillText}>{t('重新连接画面')}</Text>
                          </Pressable>
                        </View>
                      ) : null}
                    </>
                  ) : (
                    <View style={styles.centerBox}>
                      {museBrowserPreviewUri ? (
                        <Image source={{ uri: museBrowserPreviewUri }} style={styles.previewThumb} resizeMode="contain" />
                      ) : (
                        <MonitorIcon size={34} color={C.text2} />
                      )}
                      <Text style={styles.centerTitle}>{activeBrowserTask?.currentSite || activeBrowserTask?.title || t('Muse 云端浏览器')}</Text>
                      <Text style={styles.centerText}>
                        {t('iPhone 端会直接复用当前 Muse 账号会话接入实时云端浏览器画面，并支持一键接管操作。')}
                      </Text>
                      <PrimaryButton label={t('刷新浏览器任务')} onPress={() => void loadNativeMuseConsole(museDirPath)} />
                    </View>
                  )
                ) : (
                  <View style={styles.centerBox}>
                    <MonitorIcon size={34} color={C.text2} />
                    <Text style={styles.centerTitle}>{t('Muse 当前没有运行中的云端浏览器')}</Text>
                    <Text style={styles.centerText}>
                      {t('当 Muse 打开网页任务或你手动启动云端浏览器后，这里会直接显示云端 Chrome 实时画面（非 Muse 网页），并支持接管点选与输入。')}
                    </Text>
                    <View style={{ flexDirection: 'row', gap: 10 }}>
                      <Pressable
                        testID="muse-browser-launch-btn"
                        disabled={museLaunchingBrowser || !museAccountId}
                        onPress={() => void handleLaunchMuseBrowser()}
                        style={({ pressed }) => [styles.primaryPillBtn, pressed && styles.pressed]}
                      >
                        <Text style={styles.primaryPillText}>
                          {museLaunchingBrowser ? t('正在启动…') : t('启动云端浏览器')}
                        </Text>
                      </Pressable>
                      <Pressable
                        onPress={() => void loadNativeMuseConsole(museDirPath)}
                        style={({ pressed }) => [styles.pillBtn, pressed && styles.pressed]}
                      >
                        <Text style={styles.pillBtnText}>{t('刷新浏览器任务')}</Text>
                      </Pressable>
                    </View>
                  </View>
                )}
              </View>

              {activeBrowserTaskId && museBrowserKeyboardOpen ? (
                <View style={styles.browserInputBar}>
                  <View style={styles.browserInputRow}>
                    <TextInput
                      testID="muse-browser-keyboard-input"
                      autoFocus
                      value={museBrowserTextDraft}
                      onChangeText={setMuseBrowserTextDraft}
                      placeholder={t('输入文字后点发送即可填入云端页面…')}
                      placeholderTextColor={INK.meta}
                      style={styles.browserTextInput}
                      returnKeyType="send"
                      onSubmitEditing={() => void handleSendCloudBrowserText()}
                    />
                    <Pressable
                      onPress={() => void handleSendCloudBrowserText()}
                      style={({ pressed }) => [styles.primaryPillBtn, { paddingVertical: 6, paddingHorizontal: 12 }, pressed && styles.pressed]}
                    >
                      <Text style={styles.primaryPillText}>{t('输入')}</Text>
                    </Pressable>
                    <Pressable
                      onPress={() => setMuseBrowserKeyboardOpen(false)}
                      style={({ pressed }) => [styles.subPill, pressed && styles.pressed]}
                    >
                      <CloseIcon size={11} color={INK.quiet} />
                    </Pressable>
                  </View>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                    <Pressable
                      testID="muse-browser-paste-btn"
                      onPress={() => void handlePasteClipboardToCloudBrowser()}
                      style={({ pressed }) => [styles.subPill, pressed && styles.pressed]}
                    >
                      <Text style={styles.subPillText}>{t('粘贴剪贴板')}</Text>
                    </Pressable>
                    <Pressable
                      onPress={() => void museNative.sendCloudBrowserKey?.(activeBrowserTaskId, 0xff0d).catch(() => undefined)}
                      style={({ pressed }) => [styles.subPill, pressed && styles.pressed]}
                    >
                      <Text style={styles.subPillText}>{t('回车')}</Text>
                    </Pressable>
                    <Pressable
                      onPress={() => void museNative.sendCloudBrowserKey?.(activeBrowserTaskId, 0xff08).catch(() => undefined)}
                      style={({ pressed }) => [styles.subPill, pressed && styles.pressed]}
                    >
                      <Text style={styles.subPillText}>{t('退格')}</Text>
                    </Pressable>
                    <Pressable
                      onPress={() => void museNative.sendCloudBrowserKey?.(activeBrowserTaskId, 0xff09).catch(() => undefined)}
                      style={({ pressed }) => [styles.subPill, pressed && styles.pressed]}
                    >
                      <Text style={styles.subPillText}>Tab</Text>
                    </Pressable>
                    <Pressable
                      onPress={() => void museNative.sendCloudBrowserKey?.(activeBrowserTaskId, 0xff1b).catch(() => undefined)}
                      style={({ pressed }) => [styles.subPill, pressed && styles.pressed]}
                    >
                      <Text style={styles.subPillText}>Esc</Text>
                    </Pressable>
                  </ScrollView>
                </View>
              ) : activeBrowserTaskId && museBrowserState.hasVideo && !isBrowserImmersive ? (
                <Text style={styles.browserGestureTip}>
                  {t('双指捏合可局部放大与平移 · 双指轻点还原 · 点右上角「全屏 / 横屏」获得大视野')}
                </Text>
              ) : null}
            </View>
          ) : (
            <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.museConsoleBody}>
              {museLoading ? (
                <View style={{ paddingVertical: 14, alignItems: 'center' }}>
                  <ActivityIndicator size="small" color={C.blue} />
                </View>
              ) : null}

              {museTab === 'overview' ? (
                <>
                  <View style={styles.museMetricGrid}>
                    <View style={styles.museMetricCard}>
                      <Text style={styles.museMetricNum}>{museArtifacts.length}</Text>
                      <Text style={styles.museMetricLabel}>{t('产物')}</Text>
                    </View>
                    <View style={styles.museMetricCard}>
                      <Text style={styles.museMetricNum}>{museOverview?.skills.length ?? 0}</Text>
                      <Text style={styles.museMetricLabel}>{t('技能')}</Text>
                    </View>
                    <View style={styles.museMetricCard}>
                      <Text style={styles.museMetricNum}>{museOverview?.spaces.length ?? 0}</Text>
                      <Text style={styles.museMetricLabel}>{t('空间')}</Text>
                    </View>
                    <View style={styles.museMetricCard}>
                      <Text style={styles.museMetricNum}>{museConnectors.length}</Text>
                      <Text style={styles.museMetricLabel}>{t('连接器')}</Text>
                    </View>
                  </View>

                  <Card>
                    <View style={styles.configCardInner}>
                      <Text style={styles.headerTitle}>{t('Muse 技能与能力')}</Text>
                      {museOverview?.skills.length ? (
                        museOverview.skills.slice(0, 10).map(sk => (
                          <View key={sk.id} style={styles.museSubRow}>
                            <Text numberOfLines={1} style={styles.museRowTitle}>{sk.name}</Text>
                            {sk.description ? <Text numberOfLines={2} style={styles.museRowSub}>{sk.description}</Text> : null}
                          </View>
                        ))
                      ) : (
                        <Text style={styles.museRowSub}>{t('当前工作区暂未返回技能清单。')}</Text>
                      )}
                    </View>
                  </Card>

                  {museOverview?.spaces.length ? (
                    <Card>
                      <View style={styles.configCardInner}>
                        <Text style={styles.headerTitle}>{t('Muse 空间')}</Text>
                        {museOverview.spaces.slice(0, 8).map(sp => (
                          <View key={sp.id} style={styles.museSubRow}>
                            <Text numberOfLines={1} style={styles.museRowTitle}>{sp.name}</Text>
                            {sp.slug ? <Text numberOfLines={1} style={styles.museRowSub}>{sp.slug}</Text> : null}
                          </View>
                        ))}
                      </View>
                    </Card>
                  ) : null}

                  {museOverview?.sharedAgents?.length ? (
                    <Card>
                      <View style={styles.configCardInner}>
                        <Text style={styles.headerTitle}>{t('共享智能体')}</Text>
                        {museOverview.sharedAgents.slice(0, 8).map(ag => (
                          <View key={ag.id} style={styles.museSubRow}>
                            <Text numberOfLines={1} style={styles.museRowTitle}>{ag.name}{ag.owner ? ` · ${ag.owner}` : ''}</Text>
                            {ag.description ? <Text numberOfLines={2} style={styles.museRowSub}>{ag.description}</Text> : null}
                          </View>
                        ))}
                      </View>
                    </Card>
                  ) : null}
                </>
              ) : null}

              {museTab === 'artifacts' ? (
                museArtifacts.length === 0 ? (
                  <Text style={styles.museRowSub}>{t('暂无生成的文件或产物，让 Muse 生成网页、报告或图片后会显示在这里。')}</Text>
                ) : (
                  museArtifacts.map(item => (
                    <Pressable key={item.path} onPress={() => void openMuseEntry(item)} style={({ pressed }) => [styles.museListRow, pressed && styles.pressed]}>
                      <View style={styles.museRowIcon}>
                        {item.kind === 'image' ? <PhotoIcon size={16} color={C.blue} /> : <FileIcon size={16} color={C.text} />}
                      </View>
                      <View style={styles.museHeroCopy}>
                        <Text numberOfLines={1} style={styles.museRowTitle}>{item.name}</Text>
                        <Text numberOfLines={1} style={styles.museRowSub}>
                          {item.path}{item.sizeBytes ? ` · ${formatMuseBytes(item.sizeBytes)}` : ''}
                        </Text>
                      </View>
                    </Pressable>
                  ))
                )
              ) : null}

              {museTab === 'files' ? (
                <>
                  <View style={styles.museFilesTop}>
                    {museDirPath !== 'workspace' && museDirPath.includes('/') ? (
                      <Pressable
                        onPress={() => {
                          const idx = museDirPath.lastIndexOf('/');
                          const up = idx > 0 ? museDirPath.slice(0, idx) : 'workspace';
                          void openMuseEntry({ path: up, name: up, isDir: true, kind: 'dir' });
                        }}
                        style={({ pressed }) => [styles.subPill, pressed && styles.pressed]}
                      >
                        <Text style={styles.subPillText}>‹ {t('上级')}</Text>
                      </Pressable>
                    ) : null}
                    <Text numberOfLines={1} style={[styles.museRowSub, { flex: 1 }]}>{museDirPath}</Text>
                    <Pressable
                      disabled={museUploading}
                      onPress={() => void handleMuseUploadFile()}
                      style={({ pressed }) => [styles.pillBtn, pressed && styles.pressed]}
                    >
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                        <PlusIcon size={11} color={C.text} />
                        <Text style={styles.pillBtnText}>{museUploading ? t('上传中…') : t('上传')}</Text>
                      </View>
                    </Pressable>
                  </View>
                  {museFiles.length === 0 ? (
                    <Text style={styles.museRowSub}>{t('该目录下暂无文件。')}</Text>
                  ) : (
                    museFiles.map(entry => (
                      <Pressable key={entry.path} onPress={() => void openMuseEntry(entry)} style={({ pressed }) => [styles.museListRow, pressed && styles.pressed]}>
                        <View style={styles.museRowIcon}>
                          {entry.isDir ? <FolderIcon size={16} color={C.blue} /> : entry.kind === 'image' ? <PhotoIcon size={16} color={C.text} /> : <FileIcon size={16} color={C.text} />}
                        </View>
                        <View style={styles.museHeroCopy}>
                          <Text numberOfLines={1} style={styles.museRowTitle}>{entry.name}</Text>
                          <Text numberOfLines={1} style={styles.museRowSub}>
                            {entry.isDir ? t('文件夹') : (formatMuseBytes(entry.sizeBytes) || entry.path)}
                          </Text>
                        </View>
                      </Pressable>
                    ))
                  )}
                </>
              ) : null}

              {museTab === 'permissions' ? (
                <>
                  <SectionLabel>{t('批准与权限')} ({musePermissions.length})</SectionLabel>
                  {musePermissions.length === 0 ? (
                    <Text style={styles.museRowSub}>{t('暂无待批准或已记录的权限清单。')}</Text>
                  ) : (
                    musePermissions.map(perm => (
                      <View key={perm.id} style={styles.museListRow}>
                        <View style={styles.museHeroCopy}>
                          <Text numberOfLines={1} style={styles.museRowTitle}>{perm.name}</Text>
                          <Text numberOfLines={2} style={styles.museRowSub}>
                            {[perm.scope, perm.description].filter(Boolean).join(' · ') || perm.status}
                          </Text>
                        </View>
                        <View style={styles.subPill}>
                          <Text style={styles.subPillText}>{perm.status}</Text>
                        </View>
                      </View>
                    ))
                  )}
                  <SectionLabel>{t('自定义连接器')} ({museConnectors.length})</SectionLabel>
                  {museConnectors.length === 0 ? (
                    <Text style={styles.museRowSub}>{t('暂未配置自定义连接器。')}</Text>
                  ) : (
                    museConnectors.map(conn => (
                      <View key={conn.id} style={styles.museListRow}>
                        <View style={styles.museHeroCopy}>
                          <Text numberOfLines={1} style={styles.museRowTitle}>{conn.name}</Text>
                          {conn.kind || conn.description ? (
                            <Text numberOfLines={1} style={styles.museRowSub}>
                              {[conn.kind, conn.description].filter(Boolean).join(' · ')}
                            </Text>
                          ) : null}
                        </View>
                        <View style={styles.subPill}>
                          <Text style={[styles.subPillText, conn.connected && { color: '#10b981' }]}>
                            {conn.connected ? t('已连接') : t('未连接')}
                          </Text>
                        </View>
                      </View>
                    ))
                  )}
                </>
              ) : null}
            </ScrollView>
          )}

          {museDocViewer ? (
            <MuseDocumentViewerModal
              visible
              title={museDocViewer.title}
              extBadge={museDocViewer.extBadge}
              localUri={museDocViewer.localUri}
              text={museDocViewer.text}
              onOpenQuickLook={museDocViewer.localUri ? () => {
                void presentMuseNativeFilePreview(museDocViewer.localUri!, museDocViewer.title);
              } : undefined}
              onClose={() => setMuseDocViewer(null)}
            />
          ) : null}

          {musePreviewImage ? (
            <Modal
              visible
              transparent
              animationType="fade"
              onRequestClose={() => setMusePreviewImage(null)}
            >
              <View style={{ flex: 1, backgroundColor: 'rgba(6,8,12,0.95)', paddingTop: insets.top + 10, paddingBottom: insets.bottom + 14, paddingHorizontal: 16 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 12 }}>
                  <Pressable onPress={() => setMusePreviewImage(null)} style={styles.iconBtn}>
                    <CloseIcon size={15} color={C.text} />
                  </Pressable>
                  <Text numberOfLines={1} style={{ flex: 1, color: '#ffffff', fontSize: 14, fontWeight: '600', textAlign: 'center' }}>
                    {musePreviewImage.title || t('图片预览')}
                  </Text>
                </View>
                <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
                  {Image ? (
                    <Image source={{ uri: musePreviewImage.url }} style={{ width: '100%', height: '100%' }} resizeMode="contain" />
                  ) : null}
                </View>
              </View>
            </Modal>
          ) : null}
        </View>
      ) : hermesUrl && !editingUrl && WebView ? (
        <View testID="computer-viewer-hermes" style={styles.stage}>
          <WebView
            key={`${hermesUrl}:${reloadSignal}`}
            source={{ uri: hermesUrl }}
            style={styles.webview}
            onLoadStart={() => setLoading(true)}
            onLoadEnd={() => setLoading(false)}
            onError={() => {
              setLoading(false);
              setError(t('无法加载远程桌面地址，请确认服务器上的 noVNC / computer-viewer 正在运行。'));
            }}
            onContentProcessDidTerminate={() => {
              setLoading(false);
              setError(t('远程桌面网页进程已重启，请点击刷新重试。'));
            }}
          />
          {loading ? (
            <View style={styles.loadingPill}>
              <ActivityIndicator size="small" color={C.blue} />
              <Text style={styles.loadingText}>{t('正在连接远程桌面…')}</Text>
            </View>
          ) : null}
        </View>
      ) : (
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.configBody} keyboardShouldPersistTaps="handled">
          <View style={styles.heroCard}>
            <View style={styles.heroIconWrap}>
              <MonitorIcon size={26} color={C.blue} />
            </View>
            <Text style={styles.heroTitle}>{t('连接 Hermes 远程电脑画面')}</Text>
            <Text style={styles.heroCopy}>
              {t('Hermes 本身是命令行 Agent，默认不自带云端桌面。如果你的主机部署了 noVNC 或 hermes-bot-kit 的 computer-viewer，填好 Tailscale 访问地址即可在手机上实时看屏。')}
            </Text>
          </View>

          <SectionLabel>{t('远程桌面地址')}</SectionLabel>
          <Card>
            <View style={styles.configCardInner}>
              <Field
                label={t('noVNC / Web 桌面 URL')}
                value={urlDraft}
                onChange={setUrlDraft}
                placeholder="https://your-host.ts.net:6080/vnc.html"
                editable={!savingUrl}
              />
              <View style={styles.scopeRow}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ selected: saveScope === 'global' }}
                  onPress={() => setSaveScope('global')}
                  style={[styles.scopePill, saveScope === 'global' && styles.scopePillActive]}
                >
                  <Text style={[styles.scopeText, saveScope === 'global' && styles.scopeTextActive]}>
                    {t('所有 Hermes 智能体共用')}
                  </Text>
                </Pressable>
                {bot?.id ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ selected: saveScope === 'bot' }}
                    onPress={() => setSaveScope('bot')}
                    style={[styles.scopePill, saveScope === 'bot' && styles.scopePillActive]}
                  >
                    <Text style={[styles.scopeText, saveScope === 'bot' && styles.scopeTextActive]}>
                      {t('仅当前智能体')}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
              <PrimaryButton
                label={savingUrl ? t('正在保存…') : t('保存并打开画面')}
                disabled={savingUrl || !urlDraft.trim()}
                onPress={() => void saveHermesViewer()}
              />
              {hermesUrl ? (
                <PrimaryButton
                  tone="quiet"
                  label={t('清除已保存地址')}
                  disabled={savingUrl}
                  onPress={() => void clearHermesViewer()}
                />
              ) : null}
            </View>
          </Card>

          <Hint>
            {t('提示：Cue 与 Muse 智能体直接复用云端沙箱工作区，无需手动填写 noVNC 地址。')}
          </Hint>
        </ScrollView>
        </KeyboardAvoidingView>
      )}
    </View>
    </KeyboardAvoidingView>
  );
}

const useStyles = themedStyles(({ C, INK }) => ({
  root: { flex: 1, backgroundColor: C.bg },
  header: {
    minHeight: 58,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: C.line,
    backgroundColor: C.bg,
  },
  iconBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.line,
  },
  glyphText: { color: C.text, fontSize: 16, fontWeight: '600' },
  pillBtn: {
    height: 34,
    paddingHorizontal: 11,
    borderRadius: 99,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.line,
  },
  pillBtnText: { color: C.text, fontSize: 12, fontWeight: '600' },
  headerCenter: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, minWidth: 0 },
  headerCopy: { flex: 1, minWidth: 0 },
  headerTitle: { color: C.text, fontSize: 14.5, fontWeight: '700' },
  headerSub: { color: INK.quiet, fontSize: 11 },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  subBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 7,
    backgroundColor: C.card,
    borderBottomWidth: 1,
    borderBottomColor: C.line,
  },
  subPill: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 99,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.line,
  },
  subPillText: { color: C.text, fontSize: 11, fontWeight: '600' },
  subBarHint: { flex: 1, color: INK.quiet, fontSize: 11 },
  errorBanner: {
    marginHorizontal: 14,
    marginTop: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 12,
    backgroundColor: `${C.red}14`,
    borderWidth: 1,
    borderColor: `${C.red}44`,
    gap: 8,
  },
  errorText: { color: C.red, fontSize: 12, lineHeight: 17 },
  errorActionsRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  reauthPill: {
    alignSelf: 'flex-start',
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: 99,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.line,
  },
  reauthPillText: { color: C.text, fontSize: 11.5, fontWeight: '600' },
  stage: { flex: 1, minHeight: 0, position: 'relative' },
  webview: { flex: 1, width: '100%', height: '100%' },
  loadingPill: {
    position: 'absolute',
    top: 12,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 99,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.line,
  },
  loadingText: { color: C.text, fontSize: 12, fontWeight: '500' },
  centerBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    gap: 10,
  },
  centerTitle: { color: C.text, fontSize: 16, fontWeight: '700' },
  centerText: { color: INK.quiet, fontSize: 12.5, lineHeight: 18, textAlign: 'center', maxWidth: 300 },
  configBody: { padding: 16, gap: 12, paddingBottom: 32 },
  heroCard: {
    borderRadius: 16,
    padding: 16,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.line,
    alignItems: 'center',
    gap: 8,
  },
  heroIconWrap: {
    width: 52,
    height: 52,
    borderRadius: 16,
    backgroundColor: `${C.blue}16`,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroTitle: { color: C.text, fontSize: 16, fontWeight: '700', textAlign: 'center' },
  heroCopy: { color: INK.quiet, fontSize: 12.5, lineHeight: 18.5, textAlign: 'center' },
  configCardInner: { padding: 12, gap: 10 },
  scopeRow: { flexDirection: 'row', gap: 8 },
  scopePill: {
    flex: 1,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 10,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.line,
    alignItems: 'center',
  },
  scopePillActive: {
    backgroundColor: `${C.blue}18`,
    borderColor: C.blue,
  },
  scopeText: { color: INK.quiet, fontSize: 11.5, fontWeight: '600' },
  scopeTextActive: { color: C.blue },
  museConsoleWrap: { flex: 1, minHeight: 0, paddingHorizontal: 14, paddingTop: 12, gap: 10 },
  museHeroCard: {
    padding: 14,
    borderRadius: 18,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.line,
    shadowColor: '#000',
    shadowOpacity: 0.06,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 4 },
    gap: 8,
  },
  museHeroTop: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  museHeroCopy: { flex: 1, minWidth: 0, gap: 2 },
  museHeroName: { color: C.text, fontSize: 15, fontWeight: '700' },
  museHeroMeta: { color: INK.quiet, fontSize: 11.5 },
  museQuotaTrack: { height: 4, borderRadius: 2, backgroundColor: C.line, overflow: 'hidden' },
  museQuotaFill: { height: 4, borderRadius: 2 },
  museTabRow: { flexDirection: 'row', gap: 6 },
  museTabPill: {
    flex: 1,
    paddingVertical: 7,
    borderRadius: 99,
    alignItems: 'center',
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.line,
  },
  museTabPillActive: { backgroundColor: C.paper, borderColor: C.paper },
  museTabText: { color: INK.quiet, fontSize: 12, fontWeight: '600' },
  museTabTextActive: { color: INK.onPaper },
  museConsoleBody: { gap: 8, paddingBottom: 24 },
  museBrowserStage: { flex: 1, minHeight: 0, gap: 8 },
  museBrowserBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 12,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.line,
  },
  museBrowserStatus: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 7, minWidth: 0 },
  museBrowserDot: { width: 8, height: 8, borderRadius: 4 },
  museBrowserStatusText: { flex: 1, fontSize: 12, fontWeight: '600', color: C.text },
  museBrowserControls: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  museTaskStrip: { maxHeight: 34 },
  museBrowserViewport: {
    flex: 1,
    minHeight: 260,
    borderRadius: 18,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: C.line,
    backgroundColor: '#08080a',
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
  },
  museBrowserViewportImmersive: {
    borderRadius: 10,
    borderWidth: 0,
  },
  previewOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  browserOverlayBox: {
    position: 'absolute',
    left: 16,
    right: 16,
    bottom: 16,
    padding: 14,
    borderRadius: 18,
    backgroundColor: 'rgba(22, 22, 26, 0.88)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    alignItems: 'center',
    gap: 8,
  },
  browserOverlayTitle: { color: '#f4f4f6', fontSize: 13.5, fontWeight: '700' },
  browserOverlaySub: { color: '#a1a1aa', fontSize: 12, lineHeight: 17, textAlign: 'center' },
  previewThumb: { width: '100%', height: 150, borderRadius: 10 },
  primaryPillBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 99,
    backgroundColor: C.paper,
  },
  primaryPillText: { color: INK.onPaper, fontSize: 12.5, fontWeight: '600' },
  browserInputBar: {
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 14,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.line,
  },
  browserInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  browserGestureTip: {
    color: INK.quiet,
    fontSize: 11,
    textAlign: 'center',
    paddingVertical: 2,
  },
  browserTextInput: {
    flex: 1,
    minWidth: 140,
    color: C.text,
    fontSize: 12.5,
    paddingVertical: 4,
    paddingHorizontal: 6,
  },
  museMetricGrid: { flexDirection: 'row', gap: 8 },
  museMetricCard: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.line,
    alignItems: 'center',
    gap: 2,
  },
  museMetricNum: { color: C.text, fontSize: 16, fontWeight: '700' },
  museMetricLabel: { color: INK.quiet, fontSize: 11 },
  museSubRow: { paddingTop: 6, borderTopWidth: 1, borderTopColor: C.hairline, gap: 2 },
  museListRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 11,
    borderRadius: 13,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.line,
  },
  museRowIcon: {
    width: 32,
    height: 32,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.field,
  },
  museRowTitle: { color: C.text, fontSize: 13, fontWeight: '600' },
  museRowSub: { color: INK.quiet, fontSize: 11.5 },
  museFilesTop: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 4 },
  museReaderCard: {
    flex: 1,
    padding: 12,
    borderRadius: 14,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.line,
    gap: 8,
  },
  museReaderHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  museReaderScroll: { flex: 1, borderRadius: 10, backgroundColor: C.field, padding: 10 },
  museReaderCode: { color: C.text, fontSize: 11.5, lineHeight: 17, fontFamily: 'Menlo' },
  museReaderActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8 },
  pressed: { opacity: 0.72 },
}));
