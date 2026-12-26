import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  Share,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { SafeSvgXml } from './SafeSvgXml';
import { ImeTextInput } from './ImeTextInput';
import type { Bot, Message, MessageArtifact, Thread } from '../data';
import { t, useTranslation } from '../i18n';
import {
  archiveMuseAccountSession,
  connectMuseConnectorApiKey,
  connectMuseConnectorConsent,
  connectMuseConnectorDirect,
  connectMuseConnectorUsernamePassword,
  consolidateMuseMemory,
  createMuseSchedule,
  createMuseWorkspaceFolder,
  decideMuseApproval,
  decodeBase64ToUtf8,
  deleteMuseCredential,
  deleteMuseCustomConnector,
  deleteMuseSchedule,
  deleteMuseWorkspaceEntry,
  disconnectMuseConnector,
  executeMuseIdeaCard,
  fetchMuseActiveVoice,
  fetchMuseChatDocumentFile,
  fetchMuseFeedMediaUri,
  fetchMuseSpaceHtml,
  fetchMuseUnreadCount,
  fetchMuseVoicePipelineProfiles,
  fetchMuseWorkspaceOverview,
  getMuseConnectorConnectInfo,
  getMuseConnectorDetail,
  getMuseConnectorPermissions,
  linkMuseConnectorAccount,
  listMuseApprovals,
  listMuseArtifacts,
  listMuseAvailableVoices,
  listMuseConnectors,
  listMuseCredentials,
  listMuseFeed,
  reactMuseFeedUnit,
  regenerateMuseFeed,
  listMuseIdeas,
  listMusePairedDevices,
  listMusePermissionsAndConnectors,
  listMuseAccountAvatars,
  listMusePodcasts,
  listMuseSchedules,
  listMuseSharedAgents,
  listMuseTaskRuns,
  listMuseWorkspaceFiles,
  looksTextReadable,
  museNative,
  pauseMuseSchedule,
  pingMuseConnection,
  pinMuseSession,
  presentMuseNativeFilePreview,
  readAttachmentBase64,
  readMuseChatDocumentBase64,
  readMuseWorkspaceFile,
  reconnectMuseConnector,
  registerMuseCustomConnector,
  renameMuseSession,
  renameMuseSpace,
  renameMuseWorkspaceEntry,
  resetMuseConnectorPermissions,
  resetMuseIdeas,
  resumeMuseSchedule,
  revokeMusePermission,
  runMuseSchedule,
  searchMuseWorkspace,
  sendMuseIdeaFeedback,
  setMuseActiveVoice,
  setMuseVoicePipelineProfile,
  submitMuseApiKeyAuth,
  toggleMuseSkill,
  unlinkMuseConnectorAccount,
  unwrapMuseWorkspaceFilePath,
  updateMuseConnectorPermission,
  uploadMuseWorkspaceFile,
  wakeMuseVm,
  writeMuseWorkspaceTextFile,
  type MuseApprovalItem,
  type MuseConnectorAccount,
  type MuseConnectorFormField,
  type MuseConnectorItem,
  type MuseConnectorPermissionMode,
  type MuseConnectorPermissions,
  type MuseCredentialEntry,
  type MuseFeedItem,
  type MuseIdeaCard,
  type MuseOverviewSnapshot,
  type MusePermissionItem,
  type MuseAccountAvatarOption,
  type MusePodcastEpisode,
  type MuseSearchResults,
  type MuseSharedAgentSummary,
  type MuseVoiceOption,
  type MuseVoicePipelineProfile,
  type MuseWorkspaceFile,
} from '../museNative';
import { speakCallReply, stopReplySpeech } from '../speechDevice';
import { nativeQuotaLabel, nativeQuotaRemainingPercent, persistNativeAccountQuota } from '../nativeAgents';
import type { Schedule } from '../schedules';
import type { BridgeSession } from '../api';
import { useStore } from '../store';
import { ACCENTS, themedStyles } from '../theme';
import { Bloub } from './Bloub';
import { BotAvatar } from './BotAvatar';
import {
  BackIcon,
  BotsIcon,
  ChatBubbleIcon,
  CheckIcon,
  ChevronIcon,
  ClockIcon,
  CloseIcon,
  ExportIcon,
  FileIcon,
  FolderIcon,
  GridIcon,
  LightbulbIcon,
  MonitorIcon,
  MoreIcon,
  PhoneIcon,
  PhotoIcon,
  PinIcon,
  PlusIcon,
  RefreshIcon,
  SearchIcon,
  ShieldIcon,
  SparklesIcon,
} from './Icons';
import { refreshMuseLiveAvatarAsset, selectMuseLiveAvatarStem, useMuseLiveAvatarAsset } from './MuseLiveAvatar';
import { buildMuseConnectorDeepLink } from '../museConnectorHelpers';
import { openSmartUrl } from '../smartBrowser';
import { MuseConnectorAuthOverlay } from './MuseConnectorAuthOverlay';
import { MuseConnectionsPanel } from './MuseConnectionsPanel';
import { MuseConnectorIcon } from './MuseConnectorIcon';
import { MuseFeedCard } from './MuseFeedCard';
import { MuseGoalsPanel } from './MuseGoalsPanel';
import { MusePersonaPanel } from './MusePersonaPanel';
import { MuseDocumentViewerModal } from './MuseRichCards';
import { MuseSpaceWebModal, resolveMuseSpaceWebUrl } from './MuseSpaceWebModal';
import {
  getMuseApprovalPolicy,
  hydrateMuseApprovalPolicies,
  setMuseApprovalPolicy,
  subscribeMuseApprovalPolicies,
  type MuseApprovalPolicy,
} from '../museApprovalPolicy';
import { Sheet } from './Sheet';
import {
  WorkspaceErrorBanner,
  WorkspaceNavGrid,
  WorkspaceQuotaBar,
  WorkspaceStatusBadge,
} from './workspace';

export type MuseWorkspaceTab = 'artifacts' | 'files' | 'ideas' | 'goals' | 'feed' | 'tasks' | 'permissions' | 'sessions' | 'connections' | 'more';

export type MusePreviewFileInput = {
  path?: string;
  name: string;
  mimeType?: string;
  url?: string;
  dataBase64?: string;
};

type ReaderState = {
  path: string;
  name: string;
  mimeType: string;
  loading: boolean;
  text?: string;
  localUri?: string;
  error?: string;
  sizeBytes?: number;
  isBinary?: boolean;
};

function formatFileSize(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function fileBadgeFor(item: Pick<MuseWorkspaceFile, 'name' | 'isDir' | 'kind' | 'mimeType' | 'source'> & { path?: string }): {
  label: string;
  bg: string;
  color: string;
} {
  if (item.mimeType === 'application/x-muse-space' || /\/spaces\/[^/]+\/index\.html$/i.test(item.path || '')) {
    return { label: t('空间'), bg: '#7c3aed18', color: '#7c3aed' };
  }
  if (item.isDir) return { label: 'DIR', bg: '#2563eb18', color: '#2563eb' };
  const lower = (item.name || '').toLowerCase();
  if (item.kind === 'image' || item.mimeType?.toLowerCase().startsWith('image/') || /\.(png|jpe?g|webp|gif|heic|heif|bmp)$/i.test(lower)) {
    return { label: 'IMG', bg: '#0891b218', color: '#0891b2' };
  }
  if (/\.(html?|svg)$/i.test(lower)) return { label: 'HTML', bg: '#ea580c18', color: '#ea580c' };
  if (/\.(md|markdown)$/i.test(lower)) return { label: 'MD', bg: '#4f46e518', color: '#4f46e5' };
  if (/\.pdf$/i.test(lower)) return { label: 'PDF', bg: '#dc262618', color: '#dc2626' };
  const extMatch = /\.([a-z0-9]{1,5})$/i.exec(lower);
  if (extMatch) return { label: extMatch[1].toUpperCase().slice(0, 4), bg: '#05966918', color: '#059669' };
  return { label: item.source === 'chat' ? 'CHAT' : 'FILE', bg: '#64748b18', color: '#64748b' };
}

function parentDirOf(dirPath: string): string {
  const clean = dirPath.replace(/\/+$/, '');
  const idx = clean.lastIndexOf('/');
  return idx > 0 ? clean.slice(0, idx) : 'workspace';
}

const TAB_ACCENTS: Record<MuseWorkspaceTab, string> = {
  artifacts: ACCENTS.indigo,
  files: ACCENTS.blue,
  sessions: ACCENTS.emerald,
  ideas: '#d97706',
  goals: '#16a34a',
  feed: ACCENTS.violet,
  tasks: ACCENTS.orange,
  permissions: ACCENTS.teal,
  connections: '#0ea5e9',
  more: '#64748b',
};

function isImageCandidate(name: string, mimeType?: string): boolean {
  if (mimeType?.toLowerCase().startsWith('image/')) return true;
  return /\.(png|jpe?g|webp|gif|heic|heif|bmp)$/i.test(name);
}

async function copyTextSafely(value: string): Promise<boolean> {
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

function decodeIdeaSvgDataUri(uri: string): string | null {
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

function MuseWsIdeaIcon({ accountId, rawUrl, size = 44 }: { accountId: string; rawUrl?: string; size?: number }) {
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
    const svgXml = decodeIdeaSvgDataUri(uri);
    if (svgXml) {
      return (
        <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
          <SafeSvgXml
            xml={svgXml}
            width={size}
            height={size}
            fallback={
              <View style={{ width: size, height: size, borderRadius: Math.round(size * 0.28), backgroundColor: 'rgba(128,128,128,0.12)' }} />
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
      <View style={{ width: size, height: size, borderRadius: Math.round(size * 0.28), backgroundColor: 'rgba(128,128,128,0.12)' }} />
    );
  }
  return (
    <View style={{ width: size, height: size, borderRadius: Math.round(size * 0.28), backgroundColor: `${TAB_ACCENTS.ideas}16`, alignItems: 'center', justifyContent: 'center' }}>
      <LightbulbIcon size={Math.round(size * 0.44)} color={TAB_ACCENTS.ideas} />
    </View>
  );
}

export function MuseWorkspaceSheet({
  visible,
  onClose,
  bot,
  thread,
  messages,
  initialTab = 'artifacts',
  initialFile,
  onSendPrompt,
  onPreviewImage,
  onStartCall,
  onOpenComputer,
  onOpenPhonePilot,
  onOpenAutomations,
}: {
  visible: boolean;
  onClose: () => void;
  bot?: Bot;
  thread?: Thread;
  messages: Message[];
  initialTab?: MuseWorkspaceTab;
  initialFile?: MusePreviewFileInput | null;
  onSendPrompt: (text: string) => void;
  onPreviewImage: (url: string, title: string) => void;
  onStartCall: () => void;
  onOpenComputer?: () => void;
  onOpenPhonePilot?: () => void;
  onOpenAutomations?: () => void;
}) {
  useTranslation();
  const { styles, C, INK } = useStyles();
  const {
    listNativeBotTargets,
    setNativeBotTarget,
    createNativeBotSession,
    deleteNativeBotSession,
    refreshNativeBotTargets,
    reloadNativeBindings,
    updateBot,
  } = useStore();

  const nativeBinding = bot?.nativeBinding;
  const accountId = nativeBinding?.provider === 'muse' ? nativeBinding.accountId : '';
  const botId = bot?.id || '';
  const rawSessionId = thread?.sessionId || nativeBinding?.sessionId || '';
  const sessionId = rawSessionId && rawSessionId !== 'muse:auto' ? rawSessionId : undefined;

  const [tab, setTab] = useState<MuseWorkspaceTab>(initialTab);
  const [hubOpen, setHubOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [overview, setOverview] = useState<MuseOverviewSnapshot | null>(null);
  const [overviewLoading, setOverviewLoading] = useState(false);

  const [artifacts, setArtifacts] = useState<MuseWorkspaceFile[]>([]);
  const [artifactsLoading, setArtifactsLoading] = useState(false);
  const [artifactsError, setArtifactsError] = useState('');

  const [dirPath, setDirPath] = useState('workspace');
  const [files, setFiles] = useState<MuseWorkspaceFile[]>([]);
  const [filesLoading, setFilesLoading] = useState(false);
  const [filesError, setFilesError] = useState('');

  const [targets, setTargets] = useState<Array<{ id: string; name: string; sessionId: string; isPrimary?: boolean; pinned?: boolean; description?: string }>>([]);
  const [targetsBusy, setTargetsBusy] = useState(false);
  const [sessionsError, setSessionsError] = useState('');
  const [goalsRefreshNonce, setGoalsRefreshNonce] = useState(0);

  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [taskRuns, setTaskRuns] = useState<BridgeSession[]>([]);
  const [tasksLoading, setTasksLoading] = useState(false);
  const [tasksBusyId, setTasksBusyId] = useState('');
  const [tasksError, setTasksError] = useState('');
  const [tasksUnsupported, setTasksUnsupported] = useState(false);

  const [ideas, setIdeas] = useState<MuseIdeaCard[]>([]);
  const [ideasLoading, setIdeasLoading] = useState(false);
  const [ideasError, setIdeasError] = useState('');
  const [ideaBusyId, setIdeaBusyId] = useState('');

  const [feedItems, setFeedItems] = useState<MuseFeedItem[]>([]);
  const [feedLoading, setFeedLoading] = useState(false);
  const [feedError, setFeedError] = useState('');

  const [approvals, setApprovals] = useState<MuseApprovalItem[]>([]);
  const [permissions, setPermissions] = useState<MusePermissionItem[]>([]);
  const [connectors, setConnectors] = useState<MuseConnectorItem[]>([]);
  const [credentialsList, setCredentialsList] = useState<MuseCredentialEntry[]>([]);
  const [permissionsLoading, setPermissionsLoading] = useState(false);
  const [permissionsError, setPermissionsError] = useState('');
  const [permBusyId, setPermBusyId] = useState('');
  const [connectorFilter, setConnectorFilter] = useState<'all' | 'connected'>('all');
  const [connectorSearch, setConnectorSearch] = useState('');
  const [connectorSearching, setConnectorSearching] = useState(false);
  const [connectorBusyId, setConnectorBusyId] = useState('');
  const [pendingOAuthConnector, setPendingOAuthConnector] = useState<{ id: string; name: string } | null>(null);
  const [connectorAuthOverlay, setConnectorAuthOverlay] = useState<{
    connector: MuseConnectorItem;
    url: string;
    mode: 'oauth' | 'web_setup';
    hintText?: string;
  } | null>(null);
  const [apiKeyPrompt, setApiKeyPrompt] = useState<{
    id: string;
    provider: string;
    name: string;
    connector?: MuseConnectorItem;
    extraFields?: MuseConnectorFormField[];
    extraValues?: Record<string, string>;
  } | null>(null);
  const [apiKeyDraft, setApiKeyDraft] = useState('');
  const [credentialFormPrompt, setCredentialFormPrompt] = useState<{
    connector: MuseConnectorItem;
    provider: string;
    title?: string;
    description?: string;
    fields: MuseConnectorFormField[];
    values: Record<string, string>;
  } | null>(null);
  const [expandedPermConnectorId, setExpandedPermConnectorId] = useState('');
  const [connectorPermsMap, setConnectorPermsMap] = useState<Record<string, MuseConnectorPermissions>>({});
  const [connectorPermBusyKey, setConnectorPermBusyKey] = useState('');
  const [customConnOpen, setCustomConnOpen] = useState(false);
  const [customConnName, setCustomConnName] = useState('');
  const [customConnUrl, setCustomConnUrl] = useState('');
  const [customConnDesc, setCustomConnDesc] = useState('');
  const [customConnAuthMode, setCustomConnAuthMode] = useState<'none' | 'api_key' | 'oauth'>('none');
  const [customConnApiKey, setCustomConnApiKey] = useState('');
  const [customConnClientId, setCustomConnClientId] = useState('');
  const [customConnClientSecret, setCustomConnClientSecret] = useState('');
  const [customConnBusy, setCustomConnBusy] = useState(false);

  const [sharedAgents, setSharedAgents] = useState<MuseSharedAgentSummary[]>([]);
  const [podcasts, setPodcasts] = useState<MusePodcastEpisode[]>([]);
  const [uploadingFile, setUploadingFile] = useState(false);
  const [filesBusy, setFilesBusy] = useState(false);
  const [mkdirOpen, setMkdirOpen] = useState(false);
  const [mkdirName, setMkdirName] = useState('');
  const [createFileOpen, setCreateFileOpen] = useState(false);
  const [createFileName, setCreateFileName] = useState('');
  const [createFileContent, setCreateFileContent] = useState('');
  const [renameEntryTarget, setRenameEntryTarget] = useState<MuseWorkspaceFile | null>(null);
  const [renameEntryDraft, setRenameEntryDraft] = useState('');

  const [renameSessionId, setRenameSessionId] = useState('');
  const [renameSessionDraft, setRenameSessionDraft] = useState('');
  const [unreadThreadsCount, setUnreadThreadsCount] = useState(0);

  const [createTaskOpen, setCreateTaskOpen] = useState(false);
  const [taskDraftName, setTaskDraftName] = useState('');
  const [taskDraftCron, setTaskDraftCron] = useState('0 9 * * *');
  const [taskDraftPrompt, setTaskDraftPrompt] = useState('');
  const [taskCreating, setTaskCreating] = useState(false);
  const [pingingVm, setPingingVm] = useState(false);
  const [spaceWebViewer, setSpaceWebViewer] = useState<{
    title: string;
    url: string;
    slug?: string;
  } | null>(null);
  const [docViewer, setDocViewer] = useState<{
    title: string;
    extBadge?: string;
    loading?: boolean;
    error?: string;
    localUri?: string;
    text?: string;
    path?: string;
    url?: string;
    spaceTarget?: { slug?: string; hostMuse?: string; spaceId?: string };
  } | null>(null);

  const [activeVoiceId, setActiveVoiceId] = useState('');
  const [voices, setVoices] = useState<MuseVoiceOption[]>([]);
  const [voiceSampleLine, setVoiceSampleLine] = useState('');
  const [voicesLoading, setVoicesLoading] = useState(false);
  const [voiceBusyId, setVoiceBusyId] = useState('');
  const [voicePreviewing, setVoicePreviewing] = useState(false);
  const [voiceError, setVoiceError] = useState('');
  const [voiceProfiles, setVoiceProfiles] = useState<MuseVoicePipelineProfile[]>([]);
  const [activeVoiceProfile, setActiveVoiceProfile] = useState('');
  const [voiceProfileBusy, setVoiceProfileBusy] = useState('');
  const [pairedDevices, setPairedDevices] = useState<Array<{ id: string; name: string; platform?: string }>>([]);
  const [renameSpaceTarget, setRenameSpaceTarget] = useState<{ id: string; name: string } | null>(null);
  const [renameSpaceDraft, setRenameSpaceDraft] = useState('');
  const [vmNotice, setVmNotice] = useState('');
  const [skillBusyName, setSkillBusyName] = useState('');
  const [skillError, setSkillError] = useState('');
  const [showAllVoices, setShowAllVoices] = useState(false);
  const [showAllSkills, setShowAllSkills] = useState(false);
  const [memoryConsolidating, setMemoryConsolidating] = useState(false);
  const [memoryNotice, setMemoryNotice] = useState('');
  const [memoryUnsupported, setMemoryUnsupported] = useState(false);
  const [avatarSyncing, setAvatarSyncing] = useState(false);
  const [avatarSyncNote, setAvatarSyncNote] = useState('');
  const [personaExpanded, setPersonaExpanded] = useState(false);
  const [approvalPolicy, setApprovalPolicyState] = useState<MuseApprovalPolicy>(() => getMuseApprovalPolicy(accountId));

  useEffect(() => {
    void hydrateMuseApprovalPolicies().then(() => {
      setApprovalPolicyState(getMuseApprovalPolicy(accountId));
    });
    setApprovalPolicyState(getMuseApprovalPolicy(accountId));
    return subscribeMuseApprovalPolicies(() => {
      setApprovalPolicyState(getMuseApprovalPolicy(accountId));
    });
  }, [accountId]);
  const [avatarGallery, setAvatarGallery] = useState<MuseAccountAvatarOption[]>([]);
  const [avatarSelectingStem, setAvatarSelectingStem] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<MuseSearchResults | null>(null);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState('');

  const [wakingVm, setWakingVm] = useState(false);
  const [searchFocused, setSearchFocused] = useState(false);

  const [reader, setReader] = useState<ReaderState | null>(null);
  const [editingFile, setEditingFile] = useState(false);
  const [editDraft, setEditDraft] = useState('');
  const [savingFile, setSavingFile] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [copiedNotice, setCopiedNotice] = useState(false);
  const liveAvatarAsset = useMuseLiveAvatarAsset(accountId);

  useEffect(() => {
    setOverview(null);
    setArtifacts([]);
    setArtifactsError('');
    setDirPath('workspace');
    setFiles([]);
    setFilesError('');
    setTargets([]);
    setSessionsError('');
    setSchedules([]);
    setTaskRuns([]);
    setTasksError('');
    setTasksUnsupported(false);
    setMemoryUnsupported(false);
    setIdeas([]);
    setIdeasError('');
    setFeedItems([]);
    setFeedError('');
    setApprovals([]);
    setPermissions([]);
    setConnectors([]);
    setCredentialsList([]);
    setPermissionsError('');
    setPendingOAuthConnector(null);
    setConnectorAuthOverlay(null);
    setApiKeyPrompt(null);
    setApiKeyDraft('');
    setCredentialFormPrompt(null);
    setConnectorPermsMap({});
    setCustomConnOpen(false);
    setCustomConnName('');
    setCustomConnUrl('');
    setCustomConnDesc('');
    setCustomConnAuthMode('none');
    setCustomConnApiKey('');
    setCustomConnClientId('');
    setCustomConnClientSecret('');
    setCreateFileOpen(false);
    setCreateFileName('');
    setCreateFileContent('');
    setCreateTaskOpen(false);
    setTaskDraftName('');
    setTaskDraftCron('0 9 * * *');
    setTaskDraftPrompt('');
    setUnreadThreadsCount(0);
    setDocViewer(null);
    setSharedAgents([]);
    setPodcasts([]);
    setActiveVoiceId('');
    setVoices([]);
    setVoiceSampleLine('');
    setVoiceError('');
    setVoiceProfiles([]);
    setActiveVoiceProfile('');
    setVoiceProfileBusy('');
    setPairedDevices([]);
    setRenameSpaceTarget(null);
    setRenameSpaceDraft('');
    setVmNotice('');
    setSkillError('');
    setShowAllVoices(false);
    setShowAllSkills(false);
    setAvatarGallery([]);
    setAvatarSyncNote('');
    setAvatarSelectingStem(null);
  }, [accountId]);

  useEffect(() => {
    if (!visible) {
      setConnectorAuthOverlay(null);
      setCredentialFormPrompt(null);
      setApiKeyPrompt(null);
      setApiKeyDraft('');
      setVoicePreviewing(false);
      void stopReplySpeech().catch(() => undefined);
    }
    return () => {
      void stopReplySpeech().catch(() => undefined);
    };
  }, [visible]);

  const scopeRef = useRef(0);
  const orderedTargets = useMemo(
    () => [
      ...targets.filter(item => item.isPrimary),
      ...targets.filter(item => !item.isPrimary && item.pinned),
      ...targets.filter(item => !item.isPrimary && !item.pinned),
    ],
    [targets],
  );

  const renderErrorBanner = (message: string, onRetry?: () => void) => (
    <View style={styles.errorCard}>
      <WorkspaceErrorBanner message={message} onRetry={onRetry} />
    </View>
  );

  const chatArtifacts = useMemo<MuseWorkspaceFile[]>(() => {
    const map = new Map<string, MuseWorkspaceFile>();
    const addArtifact = (art: MessageArtifact, createdAt?: number) => {
      // Only include real deliverables (files, images, HTML, media, or built spaces) —
      // never pollute Artifacts with transient chat UI widgets like browser_task / call_status / node_card.
      const isRichCard = art.kind === 'rich_card';
      const isBuiltSpaceCard = isRichCard && (
        art.cardType === 'space_build_completed'
        || art.cardType === 'shared_space'
        || art.cardType === 'shared_game'
      );
      if (isRichCard && !isBuiltSpaceCard && !art.htmlContent) return;
      if (art.cardType === 'browser_task' || art.cardType === 'browser_activity' || art.cardType === 'call_status') return;
      const cd = art.cardData && typeof art.cardData === 'object' ? art.cardData : {};
      const slug = typeof cd.slug === 'string' && cd.slug ? cd.slug : '';
      const rawPath = isBuiltSpaceCard
        ? (slug ? `workspace/spaces/${slug}/index.html` : (art.path || art.url || art.name))
        : (art.path || art.url || art.name);
      if (!rawPath) return;
      // Reject bare external web browsing URLs without file extensions
      if (!isBuiltSpaceCard && !art.htmlContent && /^https?:\/\//i.test(rawPath) && !/\.(html?|pdf|docx?|xlsx?|pptx?|png|jpe?g|webp|gif|mp4|mp3|md|txt|json|csv|zip)(?:[?#]|$)/i.test(rawPath)) {
        return;
      }
      const key = rawPath.toLowerCase();
      if (map.has(key)) return;
      map.set(key, {
        path: rawPath,
        name: art.name,
        isDir: false,
        sizeBytes: art.sizeBytes,
        modifiedAtMs: createdAt,
        mimeType: isBuiltSpaceCard ? 'application/x-muse-space' : art.mimeType,
        kind: art.kind === 'image' ? 'image' : 'artifact',
        source: 'chat',
        url: art.url || (art.dataBase64 ? `data:${art.mimeType || 'image/png'};base64,${art.dataBase64}` : undefined),
      });
    };
    for (const msg of messages) {
      if (Array.isArray(msg.artifacts)) {
        for (const art of msg.artifacts) addArtifact(art, msg.createdAt);
      }
      if (msg.kind === 'attachment' && msg.attachment) {
        addArtifact(
          {
            id: msg.id,
            name: msg.attachment.name,
            path: msg.attachment.uri || msg.attachment.name,
            kind: isImageCandidate(msg.attachment.name, msg.attachment.mimeType) ? 'image' : 'file',
            mimeType: msg.attachment.mimeType,
            sizeBytes: msg.attachment.bytes,
            url: msg.attachment.uri,
          },
          msg.createdAt,
        );
      }
    }
    return Array.from(map.values()).reverse();
  }, [messages]);

  const combinedArtifacts = useMemo(() => {
    const merged = new Map<string, MuseWorkspaceFile>();
    for (const item of artifacts) merged.set(item.path.toLowerCase(), item);
    for (const item of chatArtifacts) {
      const key = item.path.toLowerCase();
      if (!merged.has(key)) merged.set(key, item);
    }
    return Array.from(merged.values());
  }, [artifacts, chatArtifacts]);

  const loadOverview = useCallback(async () => {
    if (!accountId) return;
    const token = scopeRef.current;
    setOverviewLoading(true);
    try {
      const snap = await fetchMuseWorkspaceOverview(accountId);
      if (scopeRef.current === token) {
        setOverview(snap);
        if (snap.sharedAgents) setSharedAgents(snap.sharedAgents);
        if (snap.podcasts) setPodcasts(snap.podcasts);
        if (snap.feed.length > 0) setFeedItems(prev => (prev.length === 0 ? snap.feed : prev));
        if (snap.quota && typeof persistNativeAccountQuota === 'function') {
          void persistNativeAccountQuota('muse', accountId, snap.quota)
            .then(() => typeof reloadNativeBindings === 'function' ? reloadNativeBindings() : undefined)
            .catch(() => undefined);
        }
      }
    } catch { /* non-fatal overview */ }
    finally {
      if (scopeRef.current === token) setOverviewLoading(false);
    }
  }, [accountId, reloadNativeBindings]);

  const loadIdeas = useCallback(async () => {
    if (!accountId) return;
    const token = scopeRef.current;
    setIdeasLoading(true);
    setIdeasError('');
    try {
      const rows = await listMuseIdeas(accountId, undefined, { colorIcons: true });
      if (scopeRef.current === token) setIdeas(rows);
    } catch (err) {
      if (scopeRef.current === token) {
        setIdeasError(err instanceof Error ? err.message : t('无法读取 Muse 点子库。'));
      }
    } finally {
      if (scopeRef.current === token) setIdeasLoading(false);
    }
  }, [accountId]);

  const loadFeed = useCallback(async () => {
    if (!accountId) return;
    const token = scopeRef.current;
    setFeedLoading(true);
    setFeedError('');
    try {
      const rows = await listMuseFeed(accountId);
      if (scopeRef.current === token) setFeedItems(rows);
    } catch (err) {
      if (scopeRef.current === token) {
        setFeedError(err instanceof Error ? err.message : t('无法读取 Muse 动态。'));
      }
    } finally {
      if (scopeRef.current === token) setFeedLoading(false);
    }
  }, [accountId]);

  const loadPermissions = useCallback(async () => {
    if (!accountId) return;
    const token = scopeRef.current;
    setPermissionsLoading(true);
    setPermissionsError('');
    try {
      const [data, pending, creds] = await Promise.all([
        listMusePermissionsAndConnectors(accountId),
        listMuseApprovals(accountId).catch(() => []),
        listMuseCredentials(accountId).catch(() => []),
      ]);
      if (scopeRef.current === token) {
        setPermissions(data.permissions);
        setConnectors(data.connectors);
        setApprovals(pending);
        setCredentialsList(creds);
      }
    } catch (err) {
      if (scopeRef.current === token) {
        setPermissionsError(err instanceof Error ? err.message : t('无法读取权限与连接器状态。'));
      }
    } finally {
      if (scopeRef.current === token) setPermissionsLoading(false);
    }
  }, [accountId]);

  const handleSearchConnectors = useCallback(async (queryText: string) => {
    if (!accountId) return;
    setConnectorSearching(true);
    setPermissionsError('');
    try {
      const rows = await listMuseConnectors(accountId, queryText.trim() ? { q: queryText.trim(), limit: 50 } : { surface: 'settings' });
      setConnectors(rows);
    } catch (err) {
      setPermissionsError(err instanceof Error ? err.message : t('搜索 Muse 连接器失败。'));
    } finally {
      setConnectorSearching(false);
    }
  }, [accountId]);

  const openConnectorWebAuth = useCallback(
    async (
      conn: MuseConnectorItem,
      targetUrl: string,
      mode: 'oauth' | 'web_setup',
      hintText?: string,
    ) => {
      if (Platform.OS === 'ios') {
        setConnectorAuthOverlay({
          connector: conn,
          url: targetUrl,
          mode,
          ...(hintText ? { hintText } : {}),
        });
        return;
      }
      setPendingOAuthConnector({ id: conn.id, name: conn.name });
      await Linking.openURL(targetUrl);
    },
    [],
  );

  const handleConnectConnector = useCallback(async (conn: MuseConnectorItem) => {
    if (!accountId || connectorBusyId) return;
    setConnectorBusyId(conn.id);
    setPermissionsError('');
    setApiKeyPrompt(null);
    setApiKeyDraft('');
    setCredentialFormPrompt(null);
    try {
      const action = await getMuseConnectorConnectInfo(accountId, conn.id, sessionId);
      if (action.type === 'oauth' || action.type === 'foa_auth') {
        if (action.url) {
          await openConnectorWebAuth(conn, action.url, 'oauth');
        } else {
          await openConnectorWebAuth(conn, conn.consentUrl || conn.connectUrl || buildMuseConnectorDeepLink(conn.id, 'connect'), 'web_setup');
        }
        return;
      }
      if (action.type === 'api_key') {
        const extraFields = (action.form?.fields || []).filter(f => !/^(key|api_key|apiKey|token)$/i.test(f.name));
        const extraValues: Record<string, string> = {};
        extraFields.forEach(f => {
          extraValues[f.name] = f.defaultValue || '';
        });
        setApiKeyPrompt({
          id: conn.id,
          provider: action.provider || conn.id,
          name: conn.name,
          connector: conn,
          ...(extraFields.length > 0 ? { extraFields, extraValues } : {}),
        });
        return;
      }
      if (action.type === 'username_password') {
        const fields = action.form?.fields?.length
          ? action.form.fields
          : [
              { name: 'username', label: t('账号 / 邮箱'), type: 'email' as const, placeholder: t('输入登录账号或邮箱'), required: true },
              { name: 'password', label: t('密码'), type: 'password' as const, placeholder: t('输入登录密码'), required: true },
            ];
        const initialValues: Record<string, string> = {};
        fields.forEach(f => {
          initialValues[f.name] = f.defaultValue || '';
        });
        setCredentialFormPrompt({
          connector: conn,
          provider: action.provider || conn.id,
          title: action.form?.title,
          description: action.form?.description,
          fields,
          values: initialValues,
        });
        return;
      }
      if (action.type === 'consent_only' || action.type === 'meta_business') {
        if (action.type === 'meta_business') {
          await connectMuseConnectorDirect(accountId, conn.id, sessionId);
        } else {
          await connectMuseConnectorConsent(accountId, conn.id, sessionId);
        }
        await loadPermissions();
        return;
      }
      if (action.url && !/^https:\/\/muse\.ai\/?$/i.test(action.url)) {
        await openConnectorWebAuth(conn, action.url, 'oauth');
        return;
      }
      if (conn.isCustom || conn.kind === 'custom' || conn.id.startsWith('custom.')) {
        setApiKeyPrompt({
          id: conn.id,
          provider: conn.name || conn.id,
          name: conn.name,
          connector: conn,
        });
        return;
      }
      const fallbackUrl = conn.connectUrl || conn.consentUrl || action.url || buildMuseConnectorDeepLink(conn.id, 'connect');
      const phoneHint = action.phoneNumber ? t('当前绑定手机号：{0}', { '0': action.phoneNumber }) : undefined;
      await openConnectorWebAuth(conn, fallbackUrl, 'web_setup', phoneHint);
    } catch (err) {
      setPermissionsError(err instanceof Error ? err.message : t('发起连接器授权失败。'));
    } finally {
      setConnectorBusyId('');
    }
  }, [accountId, connectorBusyId, loadPermissions, openConnectorWebAuth, sessionId]);

  const handleReconnectConnector = useCallback(async (conn: MuseConnectorItem, connectorAccountId?: string) => {
    if (!accountId || connectorBusyId) return;
    setConnectorBusyId(conn.id);
    setPermissionsError('');
    try {
      const { linkUrl } = await reconnectMuseConnector(accountId, conn.id, sessionId, undefined, connectorAccountId);
      const targetUrl = linkUrl || buildMuseConnectorDeepLink(conn.id, 'reconnect', connectorAccountId);
      await openConnectorWebAuth(conn, targetUrl, 'oauth');
    } catch (err) {
      setPermissionsError(err instanceof Error ? err.message : t('重新授权连接器失败。'));
    } finally {
      setConnectorBusyId('');
    }
  }, [accountId, connectorBusyId, openConnectorWebAuth, sessionId]);

  const handleAddConnectorAccount = useCallback(async (conn: MuseConnectorItem) => {
    if (!accountId || connectorBusyId) return;
    setConnectorBusyId(conn.id);
    setPermissionsError('');
    try {
      const action = await linkMuseConnectorAccount(accountId, conn.id, sessionId).catch(() => null);
      const targetUrl = action?.url || buildMuseConnectorDeepLink(conn.id, 'add_account');
      await openConnectorWebAuth(conn, targetUrl, 'oauth');
    } catch (err) {
      setPermissionsError(err instanceof Error ? err.message : t('添加连接器账号失败。'));
    } finally {
      setConnectorBusyId('');
    }
  }, [accountId, connectorBusyId, openConnectorWebAuth, sessionId]);

  const handleUnlinkConnectorAccount = useCallback((conn: MuseConnectorItem, acc: MuseConnectorAccount) => {
    if (!accountId || connectorBusyId) return;
    Alert.alert(
      t('解绑账号'),
      t('确定要解绑「{0}」中的账号「{1}」吗？', { '0': conn.name, '1': acc.label }),
      [
        { text: t('取消'), style: 'cancel' },
        {
          text: t('解绑'),
          style: 'destructive',
          onPress: () => {
            setConnectorBusyId(conn.id);
            setPermissionsError('');
            void unlinkMuseConnectorAccount(accountId, conn.id, acc.id)
              .then(() => loadPermissions())
              .catch(err => setPermissionsError(err instanceof Error ? err.message : t('解绑账号失败。')))
              .finally(() => setConnectorBusyId(''));
          },
        },
      ],
    );
  }, [accountId, connectorBusyId, loadPermissions]);

  const handleDeleteCustomConnector = useCallback((conn: MuseConnectorItem) => {
    if (!accountId || connectorBusyId) return;
    Alert.alert(
      t('删除自定义连接器'),
      t('确定要删除自定义连接器「{0}」吗？', { '0': conn.name }),
      [
        { text: t('取消'), style: 'cancel' },
        {
          text: t('删除'),
          style: 'destructive',
          onPress: () => {
            setConnectorBusyId(conn.id);
            setPermissionsError('');
            void deleteMuseCustomConnector(accountId, conn.id)
              .then(() => loadPermissions())
              .catch(err => setPermissionsError(err instanceof Error ? err.message : t('删除自定义连接器失败。')))
              .finally(() => setConnectorBusyId(''));
          },
        },
      ],
    );
  }, [accountId, connectorBusyId, loadPermissions]);

  const handleRegisterCustomConnector = useCallback(async () => {
    if (!accountId || customConnBusy) return;
    setCustomConnBusy(true);
    setPermissionsError('');
    try {
      await registerMuseCustomConnector(accountId, {
        name: customConnName,
        endpoint: customConnUrl,
        description: customConnDesc,
        ...(customConnAuthMode === 'api_key' && customConnApiKey.trim() ? { apiKey: customConnApiKey.trim() } : {}),
        ...(customConnAuthMode === 'oauth' && customConnClientId.trim() && customConnClientSecret.trim()
          ? { clientId: customConnClientId.trim(), clientSecret: customConnClientSecret.trim() }
          : {}),
      });
      setCustomConnOpen(false);
      setCustomConnName('');
      setCustomConnUrl('');
      setCustomConnDesc('');
      setCustomConnAuthMode('none');
      setCustomConnApiKey('');
      setCustomConnClientId('');
      setCustomConnClientSecret('');
      await loadPermissions();
    } catch (err) {
      setPermissionsError(err instanceof Error ? err.message : t('添加自定义连接器失败。'));
    } finally {
      setCustomConnBusy(false);
    }
  }, [
    accountId,
    customConnApiKey,
    customConnAuthMode,
    customConnBusy,
    customConnClientId,
    customConnClientSecret,
    customConnDesc,
    customConnName,
    customConnUrl,
    loadPermissions,
  ]);

  const handleDisconnectConnector = useCallback((conn: MuseConnectorItem) => {
    if (!accountId || connectorBusyId) return;
    Alert.alert(
      t('断开连接器'),
      t('确定要断开「{0}」连接器授权吗？', { '0': conn.name }),
      [
        { text: t('取消'), style: 'cancel' },
        {
          text: t('断开'),
          style: 'destructive',
          onPress: () => {
            setConnectorBusyId(conn.id);
            setPermissionsError('');
            void disconnectMuseConnector(accountId, conn.id, sessionId)
              .then(async () => {
                if (expandedPermConnectorId === conn.id) setExpandedPermConnectorId('');
                await loadPermissions();
              })
              .catch(err => setPermissionsError(err instanceof Error ? err.message : t('断开 Muse 连接器失败。')))
              .finally(() => setConnectorBusyId(''));
          },
        },
      ],
    );
  }, [accountId, connectorBusyId, expandedPermConnectorId, loadPermissions, sessionId]);

  const handleToggleConnectorPerms = useCallback(async (conn: MuseConnectorItem) => {
    if (!accountId) return;
    if (expandedPermConnectorId === conn.id) {
      setExpandedPermConnectorId('');
      return;
    }
    setExpandedPermConnectorId(conn.id);
    setConnectorBusyId(conn.id);
    setPermissionsError('');
    try {
      const perms = await getMuseConnectorPermissions(accountId, conn.id);
      setConnectorPermsMap(prev => ({ ...prev, [conn.id]: perms }));
    } catch (err) {
      setPermissionsError(err instanceof Error ? err.message : t('读取连接器权限失败。'));
    } finally {
      setConnectorBusyId('');
    }
  }, [accountId, expandedPermConnectorId]);

  const handleChangeConnectorPermMode = useCallback(async (connectorId: string, methodKey: string, mode: MuseConnectorPermissionMode) => {
    if (!accountId) return;
    const busyKey = `${connectorId}:${methodKey}:${mode}`;
    setConnectorPermBusyKey(busyKey);
    setPermissionsError('');
    try {
      const updated = await updateMuseConnectorPermission(accountId, connectorId, methodKey, mode);
      setConnectorPermsMap(prev => ({ ...prev, [connectorId]: updated.sections.length > 0 ? updated : prev[connectorId] }));
      if (updated.sections.length === 0) {
        const refreshed = await getMuseConnectorPermissions(accountId, connectorId);
        setConnectorPermsMap(prev => ({ ...prev, [connectorId]: refreshed }));
      }
    } catch (err) {
      setPermissionsError(err instanceof Error ? err.message : t('更新连接器权限失败。'));
    } finally {
      setConnectorPermBusyKey('');
    }
  }, [accountId]);

  const handleResetConnectorPerms = useCallback(async (connectorId: string) => {
    if (!accountId) return;
    setConnectorBusyId(connectorId);
    setPermissionsError('');
    try {
      await resetMuseConnectorPermissions(accountId, connectorId);
      const refreshed = await getMuseConnectorPermissions(accountId, connectorId);
      setConnectorPermsMap(prev => ({ ...prev, [connectorId]: refreshed }));
    } catch (err) {
      setPermissionsError(err instanceof Error ? err.message : t('重置连接器权限失败。'));
    } finally {
      setConnectorBusyId('');
    }
  }, [accountId]);

  const filteredConnectors = useMemo(() => {
    const q = connectorSearch.trim().toLowerCase();
    return connectors.filter(conn => {
      if (connectorFilter === 'connected' && !conn.connected && !conn.needsReauth) return false;
      if (!q) return true;
      return `${conn.name} ${conn.category || ''} ${conn.kind || ''} ${conn.description || ''}`.toLowerCase().includes(q);
    });
  }, [connectorFilter, connectorSearch, connectors]);

  const loadMoreDetails = useCallback(async () => {
    if (!accountId) return;
    const token = scopeRef.current;
    setVoicesLoading(true);
    try {
      const [agents, eps, currentVoice, catalog, avatarList, pipelineInfo, devicesList] = await Promise.all([
        listMuseSharedAgents(accountId).catch(() => []),
        listMusePodcasts(accountId).catch(() => []),
        fetchMuseActiveVoice(accountId).catch(() => ''),
        listMuseAvailableVoices(accountId).catch(() => ({ voices: [], sampleLine: undefined })),
        listMuseAccountAvatars(accountId).catch(() => ({ accountId, items: [] })),
        fetchMuseVoicePipelineProfiles(accountId).catch(() => ({ profiles: [], activeProfile: undefined })),
        listMusePairedDevices(accountId).catch(() => []),
      ]);
      if (scopeRef.current === token) {
        if (agents.length > 0) setSharedAgents(agents);
        if (eps.length > 0) setPodcasts(eps);
        if (currentVoice) setActiveVoiceId(currentVoice);
        if (catalog.voices.length > 0) setVoices(catalog.voices);
        if (catalog.sampleLine) setVoiceSampleLine(catalog.sampleLine);
        if (pipelineInfo.profiles.length > 0) setVoiceProfiles(pipelineInfo.profiles);
        if (pipelineInfo.activeProfile) setActiveVoiceProfile(pipelineInfo.activeProfile);
        if (devicesList.length > 0) setPairedDevices(devicesList);
        setAvatarGallery(avatarList.items || []);
      }
    } catch { /* non-fatal */ }
    finally {
      if (scopeRef.current === token) setVoicesLoading(false);
    }
  }, [accountId]);

  const loadArtifacts = useCallback(async () => {
    if (!accountId) return;
    const token = scopeRef.current;
    setArtifactsLoading(true);
    setArtifactsError('');
    try {
      const rows = await listMuseArtifacts(accountId);
      if (scopeRef.current === token) setArtifacts(rows);
    } catch (err) {
      if (scopeRef.current === token) {
        setArtifactsError(err instanceof Error ? err.message : t('无法读取产物列表。'));
      }
    } finally {
      if (scopeRef.current === token) setArtifactsLoading(false);
    }
  }, [accountId]);

  const loadFilesDir = useCallback(async (nextDir: string) => {
    if (!accountId) return;
    const token = scopeRef.current;
    setDirPath(nextDir);
    setFilesLoading(true);
    setFilesError('');
    try {
      const rows = await listMuseWorkspaceFiles(accountId, nextDir);
      if (scopeRef.current === token) setFiles(rows);
    } catch (err) {
      if (scopeRef.current === token) {
        setFiles([]);
        setFilesError(err instanceof Error ? err.message : t('无法读取目录内容。'));
      }
    } finally {
      if (scopeRef.current === token) setFilesLoading(false);
    }
  }, [accountId]);

  const loadSessions = useCallback(async (forceRefresh = false) => {
    if (!botId) return;
    const token = scopeRef.current;
    setTargetsBusy(true);
    setSessionsError('');
    try {
      if (forceRefresh && typeof refreshNativeBotTargets === 'function') {
        await refreshNativeBotTargets(botId);
      }
      if (typeof listNativeBotTargets === 'function') {
        const rows = await listNativeBotTargets(botId);
        if (scopeRef.current === token) setTargets(rows);
      }
      if (accountId) {
        void fetchMuseUnreadCount(accountId)
          .then(stat => {
            if (scopeRef.current === token) setUnreadThreadsCount(stat.unreadCount);
          })
          .catch(() => undefined);
      }
    } catch (err) {
      if (scopeRef.current === token) {
        setSessionsError(err instanceof Error ? err.message : t('无法读取分会话列表。'));
      }
    } finally {
      if (scopeRef.current === token) setTargetsBusy(false);
    }
  }, [botId, listNativeBotTargets, refreshNativeBotTargets]);

  const loadTasks = useCallback(async () => {
    if (!accountId) return;
    const token = scopeRef.current;
    setTasksLoading(true);
    setTasksError('');
    try {
      const [jobs, runs] = await Promise.all([
        listMuseSchedules(accountId),
        listMuseTaskRuns(accountId).catch(() => []),
      ]);
      if (scopeRef.current === token) {
        setTasksUnsupported(false);
        setSchedules(jobs);
        setTaskRuns(runs);
      }
    } catch (err) {
      if (scopeRef.current === token) {
        const msg = err instanceof Error ? err.message : '';
        if (/404|405|501|not found|unsupported/i.test(msg)) {
          setTasksUnsupported(true);
          setSchedules([]);
          setTaskRuns([]);
          setTasksError('');
        } else {
          setTasksError(msg || t('无法读取 Muse 定时任务。'));
        }
      }
    } finally {
      if (scopeRef.current === token) setTasksLoading(false);
    }
  }, [accountId]);

  const openFilePreview = useCallback(async (item: MusePreviewFileInput) => {
    const filePath = item.path || item.name;
    const mime = item.mimeType || '';
    const sourceCandidate = String(item.url || filePath || '').trim();
    const isVideo = /\.(mp4|mov|m4v|webm|avi|mkv)(\?|#|$)/i.test(item.name || sourceCandidate)
      || mime.toLowerCase().startsWith('video/');

    const spaceSlugMatch = /^\/?workspace\/(?:ts-)?spaces\/([^/]+)\/(?:\.space-build\/)?index\.html$/i.exec(filePath);
    if (accountId && (mime === 'application/x-muse-space' || spaceSlugMatch)) {
      const slug = spaceSlugMatch ? spaceSlugMatch[1] : '';
      const liveUrl = resolveMuseSpaceWebUrl({ slug: slug || undefined, url: item.url });
      if (liveUrl) {
        setSpaceWebViewer({ title: item.name, url: liveUrl, slug: slug || undefined });
        return;
      }
      if (slug) {
        const spaceTarget = { slug };
        setDocViewer({ path: filePath, title: item.name, extBadge: 'HTML', loading: true, url: item.url, spaceTarget });
        try {
          const spHtml = await fetchMuseSpaceHtml(accountId, { slug, indexPath: filePath });
          if (spHtml?.html && spHtml.html.trim().length > 0) {
            setDocViewer({ path: filePath, title: item.name, extBadge: 'HTML', loading: false, text: spHtml.html, url: item.url, spaceTarget });
            return;
          }
        } catch {
          // Fall through to URL or explicit error below.
        }
        if (item.url && /^https?:\/\//i.test(item.url)) {
          setDocViewer(null);
          void openSmartUrl(item.url, { preferInAppSafari: true });
          return;
        }
        setDocViewer({
          path: filePath,
          title: item.name,
          extBadge: 'HTML',
          loading: false,
          error: t('未能加载该空间网页内容（内容为空）。'),
          url: item.url,
          spaceTarget,
        });
        return;
      }
    }

    if (isImageCandidate(item.name, mime)) {
      if (item.dataBase64) {
        onClose();
        setTimeout(() => onPreviewImage(`data:${mime || 'image/png'};base64,${item.dataBase64}`, item.name), 120);
        return;
      }
      if (item.url && /^(?:file:|data:)/i.test(item.url)) {
        onClose();
        setTimeout(() => onPreviewImage(item.url!, item.name), 120);
        return;
      }
    }

    if (item.dataBase64 && !isImageCandidate(item.name, mime)) {
      if (looksTextReadable(item.name, mime)) {
        setReader({
          path: filePath,
          name: item.name,
          mimeType: mime || 'text/plain',
          loading: false,
          text: decodeBase64ToUtf8(item.dataBase64),
        });
        return;
      }
      if (accountId && typeof museNative?.cacheChatDocument === 'function') {
        const cached = await museNative.cacheChatDocument(accountId, item.name, item.dataBase64, null).catch(() => null);
        if (cached?.localUri) {
          const extBadge = fileBadgeFor({ name: item.name, isDir: false, kind: 'artifact', mimeType: mime }).label;
          setReader({ path: filePath, name: item.name, mimeType: mime || 'application/octet-stream', loading: false, isBinary: true, localUri: cached.localUri });
          setDocViewer({ title: item.name, extBadge, localUri: cached.localUri, path: filePath });
          return;
        }
      }
    }

    if (!accountId || !sourceCandidate) {
      if (item.url) {
        setReader({
          path: filePath,
          name: item.name,
          mimeType: mime || 'text/plain',
          loading: false,
          text: item.url,
        });
      }
      return;
    }

    const token = scopeRef.current;
    setEditingFile(false);
    setSaveError('');
    setDocViewer(null);
    setReader({ path: filePath, name: item.name, mimeType: mime || 'application/octet-stream', loading: true });
    setCopiedNotice(false);

    if (isImageCandidate(item.name, mime)) {
      try {
        if (typeof museNative?.fetchChatMedia === 'function') {
          const media = await museNative.fetchChatMedia(accountId, sourceCandidate, 'image').catch(() => null);
          if (scopeRef.current !== token) return;
          if (media?.localUri) {
            setReader(null);
            onClose();
            setTimeout(() => onPreviewImage(media.localUri, item.name), 120);
            return;
          }
        }
        const unwrapped = unwrapMuseWorkspaceFilePath(sourceCandidate);
        if (unwrapped && !/^https?:\/\//i.test(unwrapped)) {
          const loaded = await readMuseWorkspaceFile(accountId, unwrapped);
          if (scopeRef.current !== token) return;
          if (loaded.dataBase64) {
            setReader(null);
            onClose();
            setTimeout(() => onPreviewImage(`data:${loaded.mimeType || 'image/png'};base64,${loaded.dataBase64}`, loaded.name || item.name), 120);
            return;
          }
        }
        throw new Error(t('无法下载或预览图片产物，请检查网络或刷新后重试。'));
      } catch (err) {
        if (scopeRef.current === token) {
          setReader({
            path: filePath,
            name: item.name,
            mimeType: mime || 'image/png',
            loading: false,
            error: err instanceof Error ? err.message : t('无法下载或预览图片产物，请检查网络或刷新后重试。'),
          });
        }
        return;
      }
    }

    if (isVideo) {
      try {
        let localUri = /^file:\/\//i.test(sourceCandidate) ? sourceCandidate : '';
        let sizeBytes: number | undefined;
        if (!localUri && typeof museNative?.fetchChatMedia === 'function') {
          const media = await museNative.fetchChatMedia(accountId, sourceCandidate, 'video');
          if (scopeRef.current !== token) return;
          localUri = media?.localUri || '';
          sizeBytes = media?.sizeBytes;
        }
        if (localUri) {
          setReader({ path: filePath, name: item.name, mimeType: mime || 'video/mp4', loading: false, isBinary: true, localUri, sizeBytes });
          if (typeof museNative?.presentVideoPlayer === 'function') {
            void museNative.presentVideoPlayer(localUri);
          }
          return;
        }
        throw new Error(t('无法下载视频产物，请检查网络后重试。'));
      } catch (err) {
        if (scopeRef.current === token) {
          setReader({
            path: filePath,
            name: item.name,
            mimeType: mime || 'video/mp4',
            loading: false,
            error: err instanceof Error ? err.message : t('无法下载视频产物，请检查网络后重试。'),
          });
        }
        return;
      }
    }

    let readErr: unknown = null;
    let loaded: Awaited<ReturnType<typeof readMuseWorkspaceFile>> | null = null;
    const unwrapped = unwrapMuseWorkspaceFilePath(sourceCandidate);
    if (unwrapped && !/^https?:\/\//i.test(unwrapped)) {
      try {
        loaded = await readMuseWorkspaceFile(accountId, unwrapped);
      } catch (err) {
        readErr = err;
      }
    }
    if (scopeRef.current !== token) return;

    if (loaded) {
      if (isImageCandidate(loaded.name, loaded.mimeType) && loaded.dataBase64) {
        setReader(null);
        onClose();
        setTimeout(() => onPreviewImage(`data:${loaded!.mimeType || 'image/png'};base64,${loaded!.dataBase64}`, loaded!.name), 120);
        return;
      }
      if (loaded.text !== undefined) {
        setEditDraft(loaded.text);
        const resolvedName = loaded.name || item.name;
        const extBadge = fileBadgeFor({ name: resolvedName, isDir: false, kind: 'artifact', mimeType: loaded.mimeType }).label;
        setReader({
          path: loaded.path,
          name: resolvedName,
          mimeType: loaded.mimeType,
          loading: false,
          text: loaded.text,
          sizeBytes: loaded.sizeBytes,
        });
        setDocViewer({ title: resolvedName, extBadge, text: loaded.text, path: loaded.path });
        return;
      }
      let resolvedLocalUri: string | undefined;
      if (loaded.dataBase64 && typeof museNative?.cacheChatDocument === 'function') {
        const cachedFromB64 = await museNative.cacheChatDocument(accountId, item.name || loaded.name, loaded.dataBase64, null).catch(() => null);
        resolvedLocalUri = cachedFromB64?.localUri;
      }
      if (!resolvedLocalUri) {
        const cached = await fetchMuseChatDocumentFile(accountId, sourceCandidate, loaded.name || item.name, loaded.mimeType || mime).catch(() => null);
        resolvedLocalUri = cached?.localUri;
      }
      if (scopeRef.current !== token) return;
      if (resolvedLocalUri) {
        const extBadge = fileBadgeFor({ name: loaded.name || item.name, isDir: false, kind: 'artifact', mimeType: loaded.mimeType }).label;
        setEditDraft('');
        setReader({
          path: loaded.path,
          name: loaded.name || item.name,
          mimeType: loaded.mimeType,
          loading: false,
          localUri: resolvedLocalUri,
          sizeBytes: loaded.sizeBytes,
          isBinary: true,
        });
        setDocViewer({ title: loaded.name || item.name, extBadge, localUri: resolvedLocalUri, path: loaded.path });
        return;
      }
      setReader({
        path: loaded.path,
        name: loaded.name,
        mimeType: loaded.mimeType,
        loading: false,
        sizeBytes: loaded.sizeBytes,
        isBinary: true,
        error: t('该文件为二进制格式，暂不支持直接阅读文本，可使用系统分享或让 Muse 解读。'),
      });
      return;
    }

    // Fallback: /fs/read failed (common for binary artifacts, /api/artifacts, /fs/raw paths, or URL-backed files).
    const cached = await fetchMuseChatDocumentFile(accountId, sourceCandidate, item.name, mime).catch(() => null);
    if (scopeRef.current !== token) return;
    if (cached?.localUri) {
      const resolvedMime = cached.mimeType || mime || 'application/octet-stream';
      const resolvedName = item.name || unwrapped.split('/').pop() || filePath;
      if (looksTextReadable(resolvedName, resolvedMime) && typeof readMuseChatDocumentBase64 === 'function') {
        const b64 = await readMuseChatDocumentBase64(cached.localUri).catch(() => null);
        if (scopeRef.current !== token) return;
        if (b64) {
          const decodedText = decodeBase64ToUtf8(b64);
          setEditDraft(decodedText);
          const extBadge = fileBadgeFor({ name: resolvedName, isDir: false, kind: 'artifact', mimeType: resolvedMime }).label;
          setReader({
            path: unwrapped && !/^https?:\/\//i.test(unwrapped) ? unwrapped : filePath,
            name: resolvedName,
            mimeType: resolvedMime,
            loading: false,
            text: decodedText,
            localUri: cached.localUri,
            sizeBytes: cached.sizeBytes,
          });
          setDocViewer({ title: resolvedName, extBadge, text: decodedText, localUri: cached.localUri, path: filePath });
          return;
        }
      }
      const extBadge = fileBadgeFor({ name: resolvedName, isDir: false, kind: 'artifact', mimeType: resolvedMime }).label;
      setEditDraft('');
      setReader({
        path: filePath,
        name: resolvedName,
        mimeType: resolvedMime,
        loading: false,
        localUri: cached.localUri,
        sizeBytes: cached.sizeBytes,
        isBinary: true,
      });
      setDocViewer({ title: resolvedName, extBadge, localUri: cached.localUri, path: filePath });
      return;
    }

    setReader({
      path: filePath,
      name: item.name,
      mimeType: mime || 'application/octet-stream',
      loading: false,
      error: readErr instanceof Error ? readErr.message : t('无法读取文件内容。'),
    });
  }, [accountId, onClose, onPreviewImage]);

  useEffect(() => {
    scopeRef.current += 1;
    if (!visible || !accountId) {
      setHubOpen(false);
      setSearchOpen(false);
      setReader(null);
      setEditingFile(false);
      setSearchResults(null);
      setSearchQuery('');
      setMkdirOpen(false);
      setCreateFileOpen(false);
      setCreateTaskOpen(false);
      setRenameEntryTarget(null);
      setRenameSessionId('');
      setCopiedNotice(false);
      setDocViewer(null);
      setPendingOAuthConnector(null);
      setApiKeyPrompt(null);
      setApiKeyDraft('');
      setExpandedPermConnectorId('');
      return;
    }
    setTab(initialTab);
    setHubOpen(false);
    setSearchOpen(false);
    setReader(null);
    setEditingFile(false);
    setSaveError('');
    setSearchResults(null);
    setSearchQuery('');
    setMkdirOpen(false);
    setCreateFileOpen(false);
    setCreateTaskOpen(false);
    setRenameEntryTarget(null);
    setRenameSessionId('');
    setDocViewer(null);
    setMemoryNotice('');
    setVmNotice('');
    setVoiceError('');
    setSkillError('');
    setShowAllVoices(false);
    setShowAllSkills(false);
    setCopiedNotice(false);
    setPendingOAuthConnector(null);
    setApiKeyPrompt(null);
    setApiKeyDraft('');
    setExpandedPermConnectorId('');
    const openToken = scopeRef.current;
    void loadOverview();
    if (initialTab !== 'permissions') {
      void listMuseApprovals(accountId)
        .then(pending => {
          if (scopeRef.current === openToken) setApprovals(pending);
        })
        .catch(() => undefined);
    }
    if (initialTab === 'artifacts') void loadArtifacts();
    else if (initialTab === 'files') void loadFilesDir(dirPath);
    else if (initialTab === 'ideas') void loadIdeas();
    else if (initialTab === 'feed') void loadFeed();
    else if (initialTab === 'permissions') void loadPermissions();
    else if (initialTab === 'sessions') void loadSessions(false);
    else if (initialTab === 'tasks') void loadTasks();
    else if (initialTab === 'more') void loadMoreDetails();

    if (initialFile) {
      void openFilePreview(initialFile);
    }
  }, [visible, accountId, initialTab, initialFile]);

  const handleSelectTab = (next: MuseWorkspaceTab) => {
    void Haptics.selectionAsync?.().catch(() => undefined);
    setReader(null);
    setEditingFile(false);
    setSearchResults(null);
    setMkdirOpen(false);
    setCreateFileOpen(false);
    setCreateTaskOpen(false);
    setRenameEntryTarget(null);
    setRenameSessionId('');
    setDocViewer(null);
    setTab(next);
    setHubOpen(false);
    if (next === 'artifacts' && artifacts.length === 0 && !artifactsLoading) void loadArtifacts();
    if (next === 'files' && files.length === 0 && !filesLoading) void loadFilesDir(dirPath);
    if (next === 'ideas' && ideas.length === 0 && !ideasLoading) void loadIdeas();
    if (next === 'feed' && feedItems.length === 0 && !feedLoading) void loadFeed();
    if (next === 'permissions' && permissions.length === 0 && connectors.length === 0 && !permissionsLoading) void loadPermissions();
    if (next === 'sessions' && targets.length === 0 && !targetsBusy) void loadSessions(false);
    if (next === 'tasks' && schedules.length === 0 && !tasksLoading) void loadTasks();
    if (next === 'more') {
      if (!overview && !overviewLoading) void loadOverview();
      void loadMoreDetails();
    }
  };

  async function runGlobalSearch() {
    const clean = searchQuery.trim();
    if (!clean) {
      setSearchResults(null);
      setSearchError('');
      return;
    }
    if (!accountId) return;
    const token = scopeRef.current;
    setSearchLoading(true);
    setSearchError('');
    setReader(null);
    try {
      const results = await searchMuseWorkspace(accountId, clean);
      if (scopeRef.current === token) setSearchResults(results);
    } catch (err) {
      if (scopeRef.current === token) {
        setSearchError(err instanceof Error ? err.message : t('搜索 Muse 工作区失败。'));
      }
    } finally {
      if (scopeRef.current === token) setSearchLoading(false);
    }
  }

  async function handleSaveReaderEdit() {
    if (!accountId || !reader || savingFile) return;
    setSavingFile(true);
    setSaveError('');
    try {
      await writeMuseWorkspaceTextFile(accountId, reader.path, editDraft);
      setReader(prev => (prev ? { ...prev, text: editDraft, sizeBytes: editDraft.length, error: undefined } : prev));
      setEditingFile(false);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : t('保存文件内容失败。'));
    } finally {
      setSavingFile(false);
    }
  }

  async function handleMkdirSubmit() {
    const name = mkdirName.trim().replace(/^\/+|\/+$/g, '');
    if (!accountId || !name || filesBusy) return;
    setFilesBusy(true);
    setFilesError('');
    try {
      const targetPath = `${dirPath.replace(/\/+$/, '')}/${name}`;
      await createMuseWorkspaceFolder(accountId, targetPath);
      setMkdirOpen(false);
      setMkdirName('');
      await loadFilesDir(dirPath);
    } catch (err) {
      setFilesError(err instanceof Error ? err.message : t('新建文件夹失败。'));
    } finally {
      setFilesBusy(false);
    }
  }

  async function handleCreateFileSubmit() {
    const cleanName = createFileName.trim().replace(/^\/+|\/+$/g, '');
    if (!accountId || !cleanName || filesBusy) return;
    setFilesBusy(true);
    setFilesError('');
    try {
      const targetPath = `${dirPath.replace(/\/+$/, '')}/${cleanName}`;
      await writeMuseWorkspaceTextFile(accountId, targetPath, createFileContent || '');
      setCreateFileOpen(false);
      setCreateFileName('');
      setCreateFileContent('');
      await loadFilesDir(dirPath);
    } catch (err) {
      setFilesError(err instanceof Error ? err.message : t('创建文件失败。'));
    } finally {
      setFilesBusy(false);
    }
  }

  async function handleCreateTaskSubmit() {
    const cleanName = taskDraftName.trim();
    const cleanPrompt = taskDraftPrompt.trim();
    if (!accountId || !cleanName || !cleanPrompt || taskCreating) return;
    setTaskCreating(true);
    setTasksError('');
    try {
      const result = await createMuseSchedule(accountId, {
        name: cleanName,
        cron: taskDraftCron.trim() || '0 9 * * *',
        prompt: cleanPrompt,
      });
      if (result.ok) {
        setCreateTaskOpen(false);
        setTaskDraftName('');
        setTaskDraftPrompt('');
        await loadTasks();
        return;
      }
      if (result.unsupported) {
        onClose();
        onSendPrompt(
          t('请帮我创建一个定时任务「{0}」（周期：{1}）：{2}', {
            '0': cleanName,
            '1': taskDraftCron.trim() || '0 9 * * *',
            '2': cleanPrompt,
          }),
        );
        return;
      }
      setTasksError(result.error || t('创建定时任务失败。'));
    } catch (err) {
      setTasksError(err instanceof Error ? err.message : t('创建定时任务失败。'));
    } finally {
      setTaskCreating(false);
    }
  }

  async function handleRenameEntrySubmit() {
    const nextName = renameEntryDraft.trim().replace(/^\/+|\/+$/g, '');
    if (!accountId || !renameEntryTarget || !nextName || filesBusy) return;
    setFilesBusy(true);
    setFilesError('');
    try {
      const parent = parentDirOf(renameEntryTarget.path);
      const destination = parent ? `${parent.replace(/\/+$/, '')}/${nextName}` : nextName;
      await renameMuseWorkspaceEntry(accountId, renameEntryTarget.path, destination);
      setRenameEntryTarget(null);
      setRenameEntryDraft('');
      await loadFilesDir(dirPath);
    } catch (err) {
      setFilesError(err instanceof Error ? err.message : t('重命名失败。'));
    } finally {
      setFilesBusy(false);
    }
  }

  function handleConfirmDeleteEntry(entry: MuseWorkspaceFile) {
    if (!accountId || filesBusy) return;
    Alert.alert(
      entry.isDir ? t('删除文件夹') : t('删除文件'),
      t('确定删除「{0}」吗？此操作无法撤销。', { '0': entry.name }),
      [
        { text: t('取消'), style: 'cancel' },
        {
          text: t('删除'),
          style: 'destructive',
          onPress: () => {
            setFilesBusy(true);
            setFilesError('');
            void deleteMuseWorkspaceEntry(accountId, entry.path, entry.isDir)
              .then(() => loadFilesDir(dirPath))
              .catch(err => setFilesError(err instanceof Error ? err.message : t('删除文件失败。')))
              .finally(() => setFilesBusy(false));
          },
        },
      ],
    );
  }

  async function handleUploadWorkspaceFile() {
    if (!accountId || uploadingFile) return;
    setUploadingFile(true);
    setFilesError('');
    try {
      const picker = await import('expo-document-picker');
      const res = await picker.getDocumentAsync({ type: '*/*', copyToCacheDirectory: true });
      if (res.canceled || !res.assets?.[0]) return;
      const asset = res.assets[0];
      const { base64 } = await readAttachmentBase64({ uri: asset.uri, name: asset.name, file: asset.file });
      await uploadMuseWorkspaceFile(accountId, asset.name || 'file', base64, undefined, {
        targetDir: dirPath || 'workspace/user/files',
        uniqueSuffix: false,
      });
      await loadFilesDir(dirPath);
    } catch (err) {
      setFilesError(err instanceof Error ? err.message : t('上传工作区文件失败。'));
    } finally {
      setUploadingFile(false);
    }
  }

  const quota = overview?.quota || nativeBinding?.quota;
  const quotaText = nativeQuotaLabel(quota as any);
  const remainingPct = nativeQuotaRemainingPercent(quota as any);
  const quotaDetail = String((quota as any)?.detail || (quota as any)?.statusSubtitle || '').trim();
  const vmOnline = overview?.status === 'assigned' || Boolean(overview?.vmState);
  const vmTypeLabel = overview?.vmType === 'hatch_cvm' || overview?.vmType === 'confidential'
    ? 'CVM'
    : vmOnline
      ? t('在线')
      : t('云端');
  const quotaFillColor = remainingPct !== null && remainingPct <= 15
    ? C.red
    : remainingPct !== null && remainingPct <= 30
      ? '#d97706'
      : '#2563eb';
  const pathSegments = useMemo(
    () => (dirPath || 'workspace').split('/').filter(Boolean),
    [dirPath],
  );
  const primaryNavTabs: MuseWorkspaceTab[] = ['artifacts', 'files', 'sessions', 'tasks'];
  const secondaryMeta: Record<Exclude<MuseWorkspaceTab, 'artifacts' | 'files' | 'sessions' | 'tasks'>, { label: string; desc: string; icon: any; accent: string; count?: number; alert?: boolean; group: 'collab' | 'host' }> = {
    ideas: { label: t('点子'), desc: t('灵感卡片与待探索方向'), icon: LightbulbIcon, accent: TAB_ACCENTS.ideas, count: ideas.length || undefined, group: 'collab' },
    goals: { label: t('目标'), desc: t('长期追踪目标与定期简报'), icon: PinIcon, accent: TAB_ACCENTS.goals, group: 'collab' },
    feed: { label: t('动态'), desc: t('每日简报、发现与播客动态'), icon: SparklesIcon, accent: TAB_ACCENTS.feed, count: feedItems.length || undefined, group: 'collab' },
    connections: { label: t('互联'), desc: t('与其他 Muse 加密互联与共享空间'), icon: BotsIcon, accent: TAB_ACCENTS.connections, group: 'collab' },
    permissions: { label: t('权限'), desc: t('待处理审批、应用连接器与凭证'), icon: ShieldIcon, accent: TAB_ACCENTS.permissions, count: approvals.length + permissions.length + connectors.length || undefined, alert: approvals.length > 0, group: 'host' },
    more: { label: t('更多'), desc: t('形象与音色、记忆人格与云端主机'), icon: MoreIcon, accent: TAB_ACCENTS.more, group: 'host' },
  };
  const isSecondaryTab = !primaryNavTabs.includes(tab);
  const activeSecondaryMeta = isSecondaryTab ? secondaryMeta[tab as keyof typeof secondaryMeta] : null;
  const useDim = (require('react-native') as { useWindowDimensions?: () => { height: number } }).useWindowDimensions;
  const winHeight = typeof useDim === 'function' ? useDim().height : 844;
  const bodyHeight = Math.min(700, Math.max(380, Math.round(winHeight * 0.70)));

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      height="90%"
      avoidKeyboard
      fullScreenOverlay={
        spaceWebViewer ? (
          <MuseSpaceWebModal
            visible
            inline
            fullScreenSafeArea
            title={spaceWebViewer.title}
            accountId={accountId}
            sourceUrl={spaceWebViewer.url}
            slug={spaceWebViewer.slug}
            onClose={() => setSpaceWebViewer(null)}
          />
        ) : docViewer ? (
          <MuseDocumentViewerModal
            visible
            inline
            fullScreenSafeArea
            title={docViewer.title}
            extBadge={docViewer.extBadge}
            loading={docViewer.loading}
            error={docViewer.error}
            localUri={docViewer.localUri}
            text={docViewer.text}
            accountId={accountId}
            spaceTarget={docViewer.spaceTarget}
            onOpenExternal={docViewer.url && /^https?:\/\//i.test(docViewer.url) ? () => {
              const targetUrl = docViewer.url!;
              setDocViewer(null);
              setReader(null);
              void openSmartUrl(targetUrl, { preferInAppSafari: true });
            } : undefined}
            onOpenQuickLook={docViewer.localUri ? () => {
              void presentMuseNativeFilePreview(docViewer.localUri!, docViewer.title);
            } : undefined}
            onSummarize={() => {
              const targetLabel = docViewer.path || docViewer.title;
              setDocViewer(null);
              setReader(null);
              onClose();
              onSendPrompt(t('请帮我总结工作区文件 {0} 的核心要点：', { '0': targetLabel }));
            }}
            onClose={() => {
              setDocViewer(null);
              setReader(null);
            }}
          />
        ) : null
      }
    >
      <View style={styles.container} testID="muse-workspace-sheet">
        <View style={styles.headerCard}>
          <View style={[styles.avatarHalo, vmOnline && styles.avatarHaloOnline]}>
            <BotAvatar
              shape={bot?.shape}
              color={bot?.color ?? '#2563eb'}
              provider="muse"
              accountId={accountId}
              avatarStyle={(bot?.avatarStyle || nativeBinding?.avatarStyle) === 'bloub' ? 'bloub' : 'muse-live'}
              size={34}
              animated
              ringColor={C.cardRaised}
            />
          </View>
          <View style={styles.headerCopy}>
            <View style={styles.headerTitleRow}>
              <Text style={styles.title} numberOfLines={1}>{thread?.name || t('Muse 空间')}</Text>
              <WorkspaceStatusBadge label={vmTypeLabel} online={vmOnline} dot />
            </View>
            <View style={styles.headerMetaRow}>
              {remainingPct !== null ? (
                <View style={styles.quotaRow}>
                  <WorkspaceQuotaBar percent={remainingPct} showPercent tintColor={quotaFillColor} />
                </View>
              ) : null}
              <Text style={styles.sub} numberOfLines={1}>
                {overviewLoading
                  ? t('正在同步…')
                  : (remainingPct !== null
                    ? (nativeBinding?.accountEmail || nativeBinding?.accountName || 'muse.ai')
                    : ([quotaText, nativeBinding?.accountEmail || nativeBinding?.accountName].filter(Boolean).join(' · ') || 'muse.ai'))}
              </Text>
            </View>
          </View>
          <View style={styles.headerActions}>
            <Pressable
              testID="muse-search-toggle"
              accessibilityRole="button"
              accessibilityLabel={t('搜索')}
              onPress={() => {
                void Haptics.selectionAsync?.().catch(() => undefined);
                setSearchOpen(prev => {
                  if (prev) {
                    setSearchQuery('');
                    setSearchResults(null);
                    setSearchError('');
                  }
                  return !prev;
                });
              }}
              style={({ pressed }) => [styles.iconBtn, searchOpen && { backgroundColor: C.paper, borderColor: C.paper }, pressed && styles.pressed]}
            >
              <SearchIcon size={14} color={searchOpen ? INK.onPaper : C.text} />
            </Pressable>
            <Pressable
              testID="muse-workspace-refresh"
              accessibilityRole="button"
              accessibilityLabel={t('刷新')}
              onPress={() => {
                void Haptics.selectionAsync?.().catch(() => undefined);
                void loadOverview();
                if (tab === 'artifacts') void loadArtifacts();
                if (tab === 'files') void loadFilesDir(dirPath);
                if (tab === 'ideas') void loadIdeas();
                if (tab === 'goals') setGoalsRefreshNonce(n => n + 1);
                if (tab === 'feed') void loadFeed();
                if (tab === 'permissions') void loadPermissions();
                if (tab === 'sessions') void loadSessions(true);
                if (tab === 'tasks') void loadTasks();
                if (tab === 'more') void loadMoreDetails();
              }}
              style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
            >
              {overviewLoading ? (
                <ActivityIndicator size="small" color={C.text} />
              ) : (
                <RefreshIcon size={14} color={C.text} />
              )}
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('关闭')}
              onPress={onClose}
              style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
            >
              <CloseIcon size={12} color={INK.quiet} />
            </Pressable>
          </View>
        </View>

        <View style={[styles.searchBarRow, searchFocused && styles.searchBarFocused, !searchOpen && !searchQuery && styles.searchBarCollapsed]}>
          <SearchIcon size={14} color={searchFocused ? C.text : INK.quiet} />
          <TextInput
            testID="muse-global-search-input"
            value={searchQuery}
            onFocus={() => setSearchFocused(true)}
            onBlur={() => setSearchFocused(false)}
            onChangeText={val => {
              setSearchQuery(val);
              if (!val.trim()) {
                setSearchResults(null);
                setSearchError('');
              }
            }}
            placeholder={t('搜索 Muse 对话、文件与记忆…')}
            placeholderTextColor={INK.meta}
            style={styles.searchInput}
            returnKeyType="search"
            onSubmitEditing={() => void runGlobalSearch()}
          />
          {searchQuery.trim() ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('清空搜索')}
              onPress={() => {
                setSearchQuery('');
                setSearchResults(null);
                setSearchError('');
              }}
              style={({ pressed }) => [styles.searchClearBtn, pressed && styles.pressed]}
            >
              <CloseIcon size={10} color={INK.quiet} />
            </Pressable>
          ) : null}
          <Pressable
            accessibilityRole="button"
            disabled={!searchQuery.trim() || searchLoading}
            onPress={() => void runGlobalSearch()}
            style={({ pressed }) => [
              styles.searchGoBtn,
              (!searchQuery.trim() || searchLoading) && { opacity: 0.4 },
              pressed && styles.pressed,
            ]}
          >
            <Text style={styles.searchGoText}>{searchLoading ? t('搜…') : t('搜索')}</Text>
          </Pressable>
        </View>

        {isSecondaryTab && !hubOpen && activeSecondaryMeta ? (
          <View style={styles.subpageHeaderBar} testID="muse-subpage-bar">
            <Pressable
              testID="muse-subpage-back"
              accessibilityRole="button"
              onPress={() => {
                void Haptics.selectionAsync?.().catch(() => undefined);
                setHubOpen(true);
              }}
              style={({ pressed }) => [styles.subpageBackBtn, pressed && styles.pressed]}
            >
              <BackIcon size={14} color={C.text} />
              <Text style={styles.subpageBackText}>{t('功能')}</Text>
            </Pressable>
            <View style={styles.subpageTitleWrap}>
              <Text style={styles.subpageTitle} numberOfLines={1}>{activeSecondaryMeta.label}</Text>
            </View>
            <Pressable
              accessibilityRole="button"
              onPress={() => handleSelectTab('artifacts')}
              style={({ pressed }) => [styles.subpageHomeBtn, pressed && styles.pressed]}
            >
              <Text style={styles.subpageHomeText}>{t('产物')}</Text>
            </Pressable>
          </View>
        ) : (
          <View style={styles.primaryNavRow} testID="muse-nav-grid">
            {([
              { id: 'artifacts' as const, icon: GridIcon, label: t('产物'), accent: TAB_ACCENTS.artifacts, count: combinedArtifacts.length },
              { id: 'files' as const, icon: FolderIcon, label: t('文件'), accent: TAB_ACCENTS.files },
              { id: 'sessions' as const, icon: ChatBubbleIcon, label: t('分会话'), accent: TAB_ACCENTS.sessions, count: targets.length || undefined },
              { id: 'tasks' as const, icon: ClockIcon, label: t('定时'), accent: TAB_ACCENTS.tasks, count: schedules.length || undefined },
            ]).map(item => {
              const active = !hubOpen && tab === item.id;
              const IconComp = item.icon;
              return (
                <Pressable
                  key={item.id}
                  testID={`muse-tab-${item.id}`}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  onPress={() => handleSelectTab(item.id)}
                  style={({ pressed }) => [
                    styles.primaryNavPill,
                    active && styles.primaryNavPillActive,
                    pressed && styles.pressed,
                  ]}
                >
                  <View style={styles.primaryNavTop}>
                    <IconComp size={14} color={active ? INK.onPaper : item.accent} />
                    {item.count ? (
                      <Text
                        style={[styles.primaryNavCount, active && styles.primaryNavCountActive]}
                        numberOfLines={1}
                      >
                        {item.count > 99 ? '99+' : item.count}
                      </Text>
                    ) : null}
                  </View>
                  <Text
                    style={[styles.primaryNavText, active && styles.primaryNavTextActive]}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.82}
                  >
                    {item.label}
                  </Text>
                </Pressable>
              );
            })}
            <Pressable
              testID="muse-tab-hub"
              accessibilityRole="button"
              accessibilityState={{ selected: hubOpen }}
              onPress={() => {
                void Haptics.selectionAsync?.().catch(() => undefined);
                setHubOpen(prev => !prev);
              }}
              style={({ pressed }) => [
                styles.primaryNavPill,
                hubOpen && styles.primaryNavPillActive,
                approvals.length > 0 && !hubOpen && styles.primaryNavPillAlert,
                pressed && styles.pressed,
              ]}
            >
              <View style={styles.primaryNavTop}>
                <MoreIcon size={14} color={hubOpen ? INK.onPaper : C.text2} />
                {approvals.length > 0 ? <View style={styles.hubAlertDot} /> : null}
              </View>
              <Text
                style={[styles.primaryNavText, hubOpen && styles.primaryNavTextActive]}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.82}
              >
                {t('功能')}
              </Text>
            </Pressable>
          </View>
        )}

        {/* Hidden test-accessibility anchors for direct programmatic tab switches if hub is closed */}
        {hubOpen ? (
          <ScrollView style={[styles.bodyScroll, { height: bodyHeight }]} contentContainerStyle={styles.bodyContent} showsVerticalScrollIndicator={false} testID="muse-hub-drawer">
            <Text style={styles.hubSectionLabel}>{t('协作与探索')}</Text>
            <View style={styles.hubCard}>
              {(['ideas', 'goals', 'feed', 'connections'] as const).map((secId, idx) => {
                const meta = secondaryMeta[secId];
                const IconComp = meta.icon;
                return (
                  <Pressable
                    key={secId}
                    testID={`muse-tab-${secId}`}
                    accessibilityRole="button"
                    onPress={() => handleSelectTab(secId)}
                    style={({ pressed }) => [styles.hubRow, idx > 0 && styles.hubRowLine, pressed && styles.pressed]}
                  >
                    <View style={[styles.hubIconWrap, { backgroundColor: `${meta.accent}18` }]}>
                      <IconComp size={16} color={meta.accent} />
                    </View>
                    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                      <Text style={styles.hubRowTitle}>{meta.label}</Text>
                      <Text style={styles.hubRowDesc} numberOfLines={1}>{meta.desc}</Text>
                    </View>
                    {meta.count ? (
                      <View style={styles.countPill}><Text style={styles.countPillText}>{meta.count}</Text></View>
                    ) : null}
                    <ChevronIcon size={13} color={INK.meta} />
                  </Pressable>
                );
              })}
            </View>

            <Text style={styles.hubSectionLabel}>{t('主机与设定')}</Text>
            <View style={styles.hubCard}>
              {(['permissions', 'more'] as const).map((secId, idx) => {
                const meta = secondaryMeta[secId];
                const IconComp = meta.icon;
                return (
                  <Pressable
                    key={secId}
                    testID={`muse-tab-${secId}`}
                    accessibilityRole="button"
                    onPress={() => handleSelectTab(secId)}
                    style={({ pressed }) => [styles.hubRow, idx > 0 && styles.hubRowLine, pressed && styles.pressed]}
                  >
                    <View style={[styles.hubIconWrap, { backgroundColor: `${meta.accent}18` }]}>
                      <IconComp size={16} color={meta.accent} />
                    </View>
                    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                      <Text style={styles.hubRowTitle}>{meta.label}</Text>
                      <Text style={styles.hubRowDesc} numberOfLines={1}>{meta.desc}</Text>
                    </View>
                    {meta.count ? (
                      <View style={[styles.countPill, meta.alert && { backgroundColor: '#f59e0b24' }]}>
                        <Text style={[styles.countPillText, meta.alert && { color: '#d97706' }]}>{meta.count}</Text>
                      </View>
                    ) : null}
                    <ChevronIcon size={13} color={INK.meta} />
                  </Pressable>
                );
              })}
            </View>
          </ScrollView>
        ) : (
          <View style={styles.hiddenTabRefs}>
            {(['artifacts', 'files', 'sessions', 'tasks', 'ideas', 'goals', 'feed', 'connections', 'permissions', 'more'] as const)
              .filter(secId => (isSecondaryTab ? true : !primaryNavTabs.includes(secId)))
              .map(secId => (
                <Pressable key={secId} testID={`muse-tab-${secId}`} onPress={() => handleSelectTab(secId)} />
              ))}
          </View>
        )}

        {hubOpen ? null : reader ? (
          <View style={[styles.readerBox, { height: bodyHeight }]} testID="muse-file-reader">
            <View style={styles.readerHeaderCard}>
              <View style={styles.readerHead}>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    setEditingFile(false);
                    setReader(null);
                  }}
                  style={({ pressed }) => [styles.readerBackBtn, pressed && styles.pressed]}
                >
                  <BackIcon size={13} color={C.text} />
                  <Text style={styles.readerBackText}>{t('返回列表')}</Text>
                </Pressable>
                <Text numberOfLines={1} style={styles.readerTitle}>{reader.name}</Text>
                {reader.sizeBytes ? (
                  <View style={styles.countPill}>
                    <Text style={styles.countPillText}>{formatFileSize(reader.sizeBytes)}</Text>
                  </View>
                ) : null}
              </View>
              <Text numberOfLines={1} style={styles.readerPath}>{reader.path}</Text>
            </View>
            {saveError ? renderErrorBanner(saveError) : null}
            {reader.loading ? (
              <View style={styles.emptyCard}>
                <ActivityIndicator size="small" color={C.text} />
                <Text style={styles.mutedText}>{t('正在读取文件内容…')}</Text>
              </View>
            ) : reader.error ? (
              <View style={styles.emptyCard}>
                <Text accessibilityRole="alert" style={styles.errorText}>{reader.error}</Text>
                {reader.path && !reader.isBinary ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => void openFilePreview({ path: reader.path, name: reader.name, mimeType: reader.mimeType })}
                    style={({ pressed }) => [styles.smallPillBtn, pressed && styles.pressed]}
                  >
                    <Text style={styles.smallPillText}>{t('重试')}</Text>
                  </Pressable>
                ) : null}
              </View>
            ) : editingFile ? (
              <TextInput
                testID="muse-file-editor-input"
                value={editDraft}
                onChangeText={setEditDraft}
                multiline
                textAlignVertical="top"
                style={styles.editorInput}
              />
            ) : reader.isBinary && reader.localUri ? (
              <View style={styles.emptyCard}>
                <Text style={styles.mutedText}>{t('支持在应用内全屏排版浏览（含 PPTX 幻灯片与大纲），或调用系统预览。')}</Text>
                <View style={styles.taskBtns}>
                  <Pressable
                    testID="muse-doc-inline-preview-btn"
                    accessibilityRole="button"
                    onPress={() => {
                      const extLabel = fileBadgeFor({
                        name: reader.name,
                        isDir: false,
                        kind: 'file',
                        mimeType: reader.mimeType,
                      }).label;
                      setDocViewer({
                        title: reader.name,
                        extBadge: extLabel,
                        localUri: reader.localUri,
                        path: reader.path,
                      });
                    }}
                    style={({ pressed }) => [styles.primaryPillBtn, pressed && styles.pressed]}
                  >
                    <Text style={styles.primaryPillText}>{t('应用内排版预览')}</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => {
                      if (reader.localUri) {
                        void presentMuseNativeFilePreview(reader.localUri, reader.name);
                      }
                    }}
                    style={({ pressed }) => [styles.smallPillBtn, pressed && styles.pressed]}
                  >
                    <Text style={styles.smallPillText}>{t('系统快速预览')}</Text>
                  </Pressable>
                </View>
              </View>
            ) : (
              <ScrollView style={styles.readerScroll} contentContainerStyle={styles.readerScrollBody}>
                <Text selectable style={styles.readerCode}>{reader.text || ''}</Text>
              </ScrollView>
            )}
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={{ flexGrow: 0 }}
              contentContainerStyle={styles.readerActions}
            >
              {!reader.loading && !reader.error && typeof reader.text === 'string' && !editingFile && /\.(html?|svg)$/i.test(reader.name || '') ? (
                <Pressable
                  onPress={() => {
                    const extBadge = fileBadgeFor({ name: reader.name, isDir: false, kind: 'artifact', mimeType: reader.mimeType }).label;
                    setDocViewer({ title: reader.name, extBadge, text: reader.text, localUri: reader.localUri, path: reader.path });
                  }}
                  style={({ pressed }) => [styles.primaryPillBtn, pressed && styles.pressed]}
                >
                  <Text style={styles.primaryPillText}>{t('应用内排版预览')}</Text>
                </Pressable>
              ) : null}
              {!reader.loading && !reader.error && typeof reader.text === 'string' ? (
                editingFile ? (
                  <>
                    <Pressable
                      onPress={() => {
                        setEditingFile(false);
                        setEditDraft(reader.text || '');
                        setSaveError('');
                      }}
                      style={({ pressed }) => [styles.actionBtn, pressed && styles.pressed]}
                    >
                      <Text style={styles.actionBtnText}>{t('取消')}</Text>
                    </Pressable>
                    <Pressable
                      disabled={savingFile}
                      onPress={() => void handleSaveReaderEdit()}
                      style={({ pressed }) => [styles.primaryPillBtn, pressed && styles.pressed]}
                    >
                      <Text style={styles.primaryPillText}>{savingFile ? t('保存中…') : t('保存文件')}</Text>
                    </Pressable>
                  </>
                ) : (
                  <Pressable
                    onPress={() => {
                      setEditDraft(reader.text || '');
                      setSaveError('');
                      setEditingFile(true);
                    }}
                    style={({ pressed }) => [styles.actionBtn, pressed && styles.pressed]}
                  >
                    <Text style={styles.actionBtnText}>{t('编辑')}</Text>
                  </Pressable>
                )
              ) : null}
              {reader.text && !editingFile ? (
                <Pressable
                  onPress={() => {
                    void copyTextSafely(reader.text || '').then(ok => {
                      if (ok) {
                        setCopiedNotice(true);
                        setTimeout(() => setCopiedNotice(false), 1800);
                      }
                    });
                  }}
                  style={({ pressed }) => [styles.actionBtn, pressed && styles.pressed]}
                >
                  <Text style={styles.actionBtnText}>{copiedNotice ? t('已复制') : t('复制内容')}</Text>
                </Pressable>
              ) : null}
              <Pressable
                onPress={() => {
                  if (reader.localUri) {
                    void Share?.share?.({ title: reader.name, url: reader.localUri })?.catch?.(() => undefined);
                    return;
                  }
                  const shareText = reader.text ? `${reader.name}\n\n${reader.text}` : reader.path;
                  void Share?.share?.({ title: reader.name, message: shareText })?.catch?.(() => undefined);
                }}
                style={({ pressed }) => [styles.actionBtn, pressed && styles.pressed]}
              >
                <Text style={styles.actionBtnText}>{t('系统分享')}</Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  onClose();
                  onSendPrompt(t('请帮我总结工作区文件 {0} 的核心要点：', { '0': reader.path || reader.name }));
                }}
                style={({ pressed }) => [styles.actionBtn, pressed && styles.pressed]}
              >
                <Text style={styles.actionBtnText}>{t('总结要点')}</Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  onClose();
                  onSendPrompt(t('请查看并继续完善工作区文件 {0}：', { '0': reader.path || reader.name }));
                }}
                style={({ pressed }) => [styles.primaryPillBtn, pressed && styles.pressed]}
              >
                <Text style={styles.primaryPillText}>{t('让 Muse 修改')}</Text>
              </Pressable>
            </ScrollView>
          </View>
        ) : searchResults !== null || searchLoading || searchError ? (
          <ScrollView style={[styles.bodyScroll, { height: bodyHeight }]} contentContainerStyle={styles.bodyContent}>
            <View style={styles.sectionBar}>
              <Text style={styles.sectionLabel}>{t('全工作区搜索结果')}</Text>
              <Pressable
                onPress={() => {
                  setSearchQuery('');
                  setSearchResults(null);
                  setSearchError('');
                }}
                style={({ pressed }) => [styles.smallPillBtn, pressed && styles.pressed]}
              >
                <Text style={styles.smallPillText}>{t('返回标签页')}</Text>
              </Pressable>
            </View>
            {searchLoading ? (
              <View style={styles.emptyCard}>
                <ActivityIndicator size="small" color={C.text} />
                <Text style={styles.mutedText}>{t('正在检索对话、文件与长期记忆…')}</Text>
              </View>
            ) : searchError ? (
              renderErrorBanner(searchError, () => void runGlobalSearch())
            ) : searchResults && searchResults.files.length === 0 && searchResults.chats.length === 0 && searchResults.memories.length === 0 ? (
              <View style={styles.emptyCard}>
                <View style={[styles.emptyIconRing, { backgroundColor: `${TAB_ACCENTS.files}16` }]}>
                  <SearchIcon size={20} color={TAB_ACCENTS.files} />
                </View>
                <Text style={styles.mutedText}>{t('未找到与「{0}」匹配的结果。', { '0': searchQuery.trim() })}</Text>
              </View>
            ) : searchResults ? (
              <>
                {searchResults.files.length > 0 ? (
                  <>
                    <View style={styles.sectionTitleGroup}>
                      <Text style={styles.sectionLabel}>{t('工作区文件')}</Text>
                      <View style={styles.countPill}><Text style={styles.countPillText}>{searchResults.files.length}</Text></View>
                    </View>
                    {searchResults.files.map(file => {
                      const badge = fileBadgeFor(file);
                      return (
                        <Pressable
                          key={file.path}
                          onPress={() => void openFilePreview(file)}
                          style={({ pressed }) => [styles.itemRow, pressed && styles.pressed]}
                        >
                          <View style={[styles.itemIcon, { backgroundColor: badge.bg }]}>
                            <FileIcon size={16} color={badge.color} />
                          </View>
                          <View style={styles.itemCopy}>
                            <Text numberOfLines={1} style={styles.itemTitle}>{file.name}</Text>
                            <Text numberOfLines={1} style={styles.itemSub}>{file.path}</Text>
                          </View>
                          <ChevronIcon size={13} color={INK.meta} />
                        </Pressable>
                      );
                    })}
                  </>
                ) : null}
                {searchResults.memories.length > 0 ? (
                  <>
                    <View style={[styles.sectionTitleGroup, { marginTop: 4 }]}>
                      <Text style={styles.sectionLabel}>{t('长期记忆')}</Text>
                      <View style={styles.countPill}><Text style={styles.countPillText}>{searchResults.memories.length}</Text></View>
                    </View>
                    {searchResults.memories.map(mem => (
                      <Pressable
                        key={mem.id}
                        onPress={() => {
                          onClose();
                          onSendPrompt(t('结合这条记忆「{0}」继续深入讨论：', { '0': mem.summary.slice(0, 80) }));
                        }}
                        style={({ pressed }) => [styles.taskCard, pressed && styles.pressed]}
                      >
                        <Text numberOfLines={3} style={styles.taskPrompt}>{mem.summary}</Text>
                        {mem.uri ? <Text numberOfLines={1} style={styles.itemSub}>{mem.uri}</Text> : null}
                      </Pressable>
                    ))}
                  </>
                ) : null}
                {searchResults.chats.length > 0 ? (
                  <>
                    <View style={[styles.sectionTitleGroup, { marginTop: 4 }]}>
                      <Text style={styles.sectionLabel}>{t('历史对话')}</Text>
                      <View style={styles.countPill}><Text style={styles.countPillText}>{searchResults.chats.length}</Text></View>
                    </View>
                    {searchResults.chats.map(hit => (
                      <Pressable
                        key={hit.id}
                        onPress={() => {
                          const matchingTarget = hit.sessionId
                            ? targets.find(item => item.sessionId === hit.sessionId || item.id === hit.sessionId)
                            : undefined;
                          if (matchingTarget && botId && typeof setNativeBotTarget === 'function') {
                            void setNativeBotTarget(botId, matchingTarget.id).catch(() => undefined);
                            onClose();
                            return;
                          }
                          onClose();
                          onSendPrompt(t('接续上次关于「{0}」的对话上下文继续：', { '0': hit.text.slice(0, 80) }));
                        }}
                        style={({ pressed }) => [styles.taskCard, pressed && styles.pressed]}
                      >
                        <Text numberOfLines={1} style={styles.itemTitle}>
                          {hit.sessionTitle || (hit.role === 'user' ? t('你') : 'Muse')}
                        </Text>
                        <Text numberOfLines={3} style={styles.taskPrompt}>{hit.text}</Text>
                      </Pressable>
                    ))}
                  </>
                ) : null}
              </>
            ) : null}
          </ScrollView>
        ) : (
          <ScrollView style={[styles.bodyScroll, { height: bodyHeight }]} contentContainerStyle={styles.bodyContent}>
            {tab === 'artifacts' ? (
              <>
                <View style={styles.sectionBar}>
                  <View style={styles.sectionTitleGroup}>
                    <Text style={styles.sectionLabel}>{t('产物')}</Text>
                    {combinedArtifacts.length > 0 ? (
                      <View style={styles.countPill}><Text style={styles.countPillText}>{combinedArtifacts.length}</Text></View>
                    ) : null}
                  </View>
                </View>
                {artifactsLoading ? (
                  <View style={styles.emptyCard}>
                    <ActivityIndicator size="small" color={C.text} />
                    <Text style={styles.mutedText}>{t('正在扫描 Muse 产物…')}</Text>
                  </View>
                ) : null}
                {artifactsError ? renderErrorBanner(artifactsError, () => void loadArtifacts()) : null}
                {!artifactsLoading && combinedArtifacts.length === 0 ? (
                  <View style={styles.emptyCard}>
                    <View style={[styles.emptyIconRing, { backgroundColor: `${TAB_ACCENTS.artifacts}18` }]}>
                      <GridIcon size={20} color={TAB_ACCENTS.artifacts} />
                    </View>
                    <Text style={styles.mutedText}>{t('暂无生成的文件或产物，让 Muse 生成网页、报告或图片后会显示在这里。')}</Text>
                    <Pressable
                      onPress={() => {
                        onClose();
                        onSendPrompt(t('请帮我做一份结构化图文分析报告并保存为产物文件。'));
                      }}
                      style={({ pressed }) => [styles.primaryPillBtn, pressed && styles.pressed]}
                    >
                      <Text style={styles.primaryPillText}>{t('让 Muse 生成一份报告')}</Text>
                    </Pressable>
                  </View>
                ) : (
                  combinedArtifacts.map(item => {
                    const badge = fileBadgeFor(item);
                    const isSpaceRow = item.mimeType === 'application/x-muse-space' || /\/spaces\/[^/]+\/index\.html$/i.test(item.path || '');
                    const showSub = Boolean(
                      (item.path && item.path.trim().toLowerCase() !== item.name.trim().toLowerCase()) || item.sizeBytes,
                    );
                    return (
                      <Pressable
                        key={item.path}
                        onPress={() => void openFilePreview(item)}
                        style={({ pressed }) => [styles.itemRow, pressed && styles.pressed]}
                      >
                        <View style={[styles.itemIcon, { backgroundColor: badge.bg }]}>
                          {isSpaceRow ? (
                            <GridIcon size={16} color={badge.color} />
                          ) : item.kind === 'image' ? (
                            <PhotoIcon size={16} color={badge.color} />
                          ) : (
                            <FileIcon size={16} color={badge.color} />
                          )}
                        </View>
                        <View style={styles.itemCopy}>
                          <Text numberOfLines={1} style={styles.itemTitle}>{item.name}</Text>
                          {showSub ? (
                            <Text numberOfLines={1} style={styles.itemSub}>
                              {item.path.trim().toLowerCase() !== item.name.trim().toLowerCase() ? item.path : ''}
                              {item.sizeBytes ? `${item.path.trim().toLowerCase() !== item.name.trim().toLowerCase() ? ' · ' : ''}${formatFileSize(item.sizeBytes)}` : ''}
                            </Text>
                          ) : null}
                        </View>
                        <View style={[styles.kindBadge, { backgroundColor: badge.bg }]}>
                          <Text style={[styles.kindBadgeText, { color: badge.color }]}>
                            {badge.label}
                          </Text>
                        </View>
                        <ChevronIcon size={13} color={INK.meta} />
                      </Pressable>
                    );
                  })
                )}
              </>
            ) : null}

            {tab === 'files' ? (
              <>
                <Pressable
                  testID="muse-files-open-persona"
                  onPress={() => {
                    setPersonaExpanded(true);
                    handleSelectTab('more');
                  }}
                  style={({ pressed }) => [styles.detailCard, { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 10 }, pressed && styles.pressed]}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1, minWidth: 0 }}>
                    <ShieldIcon size={15} color="#7c3aed" />
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={styles.itemTitle} numberOfLines={1}>{t('灵魂与档案 5 件套')}</Text>
                      <Text style={styles.itemSub} numberOfLines={1}>{t('一键编辑 SOUL / IDENTITY / AGENTS / USER / MEMORY')}</Text>
                    </View>
                  </View>
                  <View style={styles.smallPillBtn}>
                    <Text style={styles.smallPillText}>{t('去编辑')}</Text>
                  </View>
                </Pressable>
                <View style={styles.pathBar}>
                  <FolderIcon size={13} color={TAB_ACCENTS.files} />
                  {pathSegments.length > 1 ? (
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => void loadFilesDir(parentDirOf(dirPath))}
                      style={({ pressed }) => [styles.pathBackBtn, pressed && styles.pressed]}
                    >
                      <BackIcon size={13} color={C.text} />
                    </Pressable>
                  ) : null}
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    style={{ flex: 1 }}
                    contentContainerStyle={styles.breadcrumbRow}
                  >
                    {pathSegments.map((seg, idx) => {
                      const targetPath = pathSegments.slice(0, idx + 1).join('/');
                      const isLeaf = idx === pathSegments.length - 1;
                      return (
                        <View key={targetPath} style={styles.breadcrumbSegWrap}>
                          {idx > 0 ? <Text style={styles.breadcrumbSep}>/</Text> : null}
                          <Pressable
                            disabled={isLeaf}
                            onPress={() => void loadFilesDir(targetPath)}
                            style={({ pressed }) => [
                              styles.breadcrumbChip,
                              isLeaf && styles.breadcrumbChipActive,
                              pressed && !isLeaf && styles.pressed,
                            ]}
                          >
                            <Text style={[styles.breadcrumbText, isLeaf && styles.breadcrumbTextActive]}>
                              {idx === 0 && seg === 'workspace' ? t('根目录') : seg}
                            </Text>
                          </Pressable>
                        </View>
                      );
                    })}
                  </ScrollView>
                </View>
                <View style={styles.filesToolbarRow}>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flex: 1 }} contentContainerStyle={styles.quickDirs}>
                    {['workspace', 'workspace/artifacts', 'workspace/user/files'].map(preset => (
                      <Pressable
                        key={preset}
                        onPress={() => void loadFilesDir(preset)}
                        style={[styles.quickDirChip, dirPath === preset && styles.quickDirChipActive]}
                      >
                        <Text style={[styles.quickDirText, dirPath === preset && styles.quickDirTextActive]}>
                          {preset === 'workspace' ? t('根目录') : preset.replace('workspace/', '')}
                        </Text>
                      </Pressable>
                    ))}
                  </ScrollView>
                  <Pressable
                    testID="muse-mkdir-btn"
                    disabled={filesBusy}
                    onPress={() => {
                      setRenameEntryTarget(null);
                      setCreateFileOpen(false);
                      setMkdirOpen(v => !v);
                    }}
                    style={({ pressed }) => [styles.smallPillBtn, pressed && styles.pressed]}
                  >
                    <Text style={styles.smallPillText}>{t('新建文件夹')}</Text>
                  </Pressable>
                  <Pressable
                    testID="muse-newfile-btn"
                    disabled={filesBusy}
                    onPress={() => {
                      setRenameEntryTarget(null);
                      setMkdirOpen(false);
                      setCreateFileOpen(v => !v);
                    }}
                    style={({ pressed }) => [styles.smallPillBtn, pressed && styles.pressed]}
                  >
                    <Text style={styles.smallPillText}>{t('新建文件')}</Text>
                  </Pressable>
                  <Pressable
                    testID="muse-upload-file"
                    disabled={uploadingFile || filesBusy}
                    onPress={() => void handleUploadWorkspaceFile()}
                    style={({ pressed }) => [styles.smallPillBtn, pressed && styles.pressed]}
                  >
                    <PlusIcon size={11} color={C.text} />
                    <Text style={styles.smallPillText}>{uploadingFile ? t('上传中…') : t('上传')}</Text>
                  </Pressable>
                </View>
                {mkdirOpen ? (
                  <View style={styles.inlineFormRow}>
                    <ImeTextInput
                      value={mkdirName}
                      onChangeText={setMkdirName}
                      placeholder={t('输入新文件夹名称…')}
                      placeholderTextColor={INK.meta}
                      style={styles.inlineInput}
                      returnKeyType="done"
                      onSubmitEditing={() => void handleMkdirSubmit()}
                    />
                    <Pressable
                      disabled={!mkdirName.trim() || filesBusy}
                      onPress={() => void handleMkdirSubmit()}
                      style={({ pressed }) => [styles.primaryPillBtn, (!mkdirName.trim() || filesBusy) && { opacity: 0.45 }, pressed && styles.pressed]}
                    >
                      <Text style={styles.primaryPillText}>{t('创建')}</Text>
                    </Pressable>
                  </View>
                ) : null}
                {createFileOpen ? (
                  <View testID="muse-newfile-form" style={styles.taskCard}>
                    <Text style={styles.itemTitle}>{t('新建文本文件')}</Text>
                    <ImeTextInput
                      testID="muse-newfile-name"
                      value={createFileName}
                      onChangeText={setCreateFileName}
                      placeholder={t('文件名（如 notes.md）')}
                      placeholderTextColor={INK.meta}
                      autoCapitalize="none"
                      autoCorrect={false}
                      style={[styles.inlineInput, { backgroundColor: C.field, borderRadius: 10, borderWidth: 1, borderColor: C.hairline, paddingHorizontal: 10, paddingVertical: 8 }]}
                    />
                    <TextInput
                      value={createFileContent}
                      onChangeText={setCreateFileContent}
                      placeholder={t('可选初始文件内容…')}
                      placeholderTextColor={INK.meta}
                      multiline
                      textAlignVertical="top"
                      style={[styles.inlineInput, { minHeight: 72, backgroundColor: C.field, borderRadius: 10, borderWidth: 1, borderColor: C.hairline, paddingHorizontal: 10, paddingVertical: 8 }]}
                    />
                    <View style={styles.taskBtns}>
                      <Pressable
                        onPress={() => setCreateFileOpen(false)}
                        style={({ pressed }) => [styles.tinyBtn, pressed && styles.pressed]}
                      >
                        <Text style={styles.tinyBtnText}>{t('取消')}</Text>
                      </Pressable>
                      <Pressable
                        testID="muse-newfile-submit"
                        disabled={!createFileName.trim() || filesBusy}
                        onPress={() => void handleCreateFileSubmit()}
                        style={({ pressed }) => [styles.primaryPillBtn, (!createFileName.trim() || filesBusy) && { opacity: 0.45 }, pressed && styles.pressed]}
                      >
                        <Text style={styles.primaryPillText}>{filesBusy ? t('保存中…') : t('保存文件')}</Text>
                      </Pressable>
                    </View>
                  </View>
                ) : null}
                {renameEntryTarget ? (
                  <View style={styles.inlineFormRow}>
                    <ImeTextInput
                      value={renameEntryDraft}
                      onChangeText={setRenameEntryDraft}
                      placeholder={t('输入新名称…')}
                      placeholderTextColor={INK.meta}
                      style={styles.inlineInput}
                      returnKeyType="done"
                      onSubmitEditing={() => void handleRenameEntrySubmit()}
                    />
                    <Pressable
                      onPress={() => setRenameEntryTarget(null)}
                      style={({ pressed }) => [styles.smallPillBtn, pressed && styles.pressed]}
                    >
                      <Text style={styles.smallPillText}>{t('取消')}</Text>
                    </Pressable>
                    <Pressable
                      disabled={!renameEntryDraft.trim() || filesBusy}
                      onPress={() => void handleRenameEntrySubmit()}
                      style={({ pressed }) => [styles.primaryPillBtn, (!renameEntryDraft.trim() || filesBusy) && { opacity: 0.45 }, pressed && styles.pressed]}
                    >
                      <Text style={styles.primaryPillText}>{t('确认')}</Text>
                    </Pressable>
                  </View>
                ) : null}
                {filesLoading ? (
                  <View style={styles.emptyCard}>
                    <ActivityIndicator size="small" color={C.text} />
                    <Text style={styles.mutedText}>{t('正在读取目录…')}</Text>
                  </View>
                ) : filesError ? (
                  renderErrorBanner(filesError, () => void loadFilesDir(dirPath))
                ) : files.length === 0 ? (
                  <View style={styles.emptyCard}>
                    <View style={[styles.emptyIconRing, { backgroundColor: `${TAB_ACCENTS.files}18` }]}>
                      <FolderIcon size={20} color={TAB_ACCENTS.files} />
                    </View>
                    <Text style={styles.mutedText}>{t('该目录下暂无文件。')}</Text>
                  </View>
                ) : (
                  files.map(entry => {
                    const badge = fileBadgeFor(entry);
                    return (
                      <View key={entry.path} style={styles.itemRow}>
                        <Pressable
                          onPress={() => {
                            if (entry.isDir) void loadFilesDir(entry.path);
                            else void openFilePreview(entry);
                          }}
                          style={({ pressed }) => [{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, minWidth: 0 }, pressed && styles.pressed]}
                        >
                          <View style={[styles.itemIcon, { backgroundColor: badge.bg }]}>
                            {entry.isDir
                              ? <FolderIcon size={16} color={badge.color} />
                              : entry.kind === 'image'
                                ? <PhotoIcon size={16} color={badge.color} />
                                : <FileIcon size={16} color={badge.color} />}
                          </View>
                          <View style={styles.itemCopy}>
                            <Text numberOfLines={1} style={styles.itemTitle}>{entry.name}</Text>
                            <Text numberOfLines={1} style={styles.itemSub}>
                              {entry.isDir ? t('文件夹') : formatFileSize(entry.sizeBytes) || entry.path}
                            </Text>
                          </View>
                          <View style={[styles.kindBadge, { backgroundColor: badge.bg }]}>
                            <Text style={[styles.kindBadgeText, { color: badge.color }]}>{badge.label}</Text>
                          </View>
                        </Pressable>
                        <Pressable
                          onPress={() => {
                            setMkdirOpen(false);
                            setRenameEntryTarget(entry);
                            setRenameEntryDraft(entry.name);
                          }}
                          style={({ pressed }) => [styles.tinyBtn, pressed && styles.pressed]}
                        >
                          <Text style={styles.tinyBtnText}>{t('重命名')}</Text>
                        </Pressable>
                        <Pressable
                          onPress={() => handleConfirmDeleteEntry(entry)}
                          style={({ pressed }) => [styles.tinyDeleteBtn, pressed && styles.pressed]}
                        >
                          <Text style={[styles.tinyBtnText, { color: C.red }]}>{t('删除')}</Text>
                        </Pressable>
                      </View>
                    );
                  })
                )}
              </>
            ) : null}

            {tab === 'ideas' ? (
              <View testID="muse-pane-ideas" style={{ gap: 8 }}>
                <View style={styles.sectionBar}>
                  <View style={styles.sectionTitleGroup}>
                    <Text style={styles.sectionLabel}>{t('点子')}</Text>
                    {ideas.length > 0 ? (
                      <View style={styles.countPill}><Text style={styles.countPillText}>{ideas.length}</Text></View>
                    ) : null}
                  </View>
                  <Pressable
                    testID="muse-ws-ideas-reset-btn"
                    accessibilityRole="button"
                    disabled={ideasLoading}
                    onPress={() => {
                      void Haptics.selectionAsync?.().catch(() => undefined);
                      setIdeasLoading(true);
                      void resetMuseIdeas(accountId).catch(() => false).finally(() => { void loadIdeas(); });
                    }}
                    style={({ pressed }) => [styles.smallPillBtn, pressed && styles.pressed]}
                  >
                    <Text style={styles.smallPillText}>{t('换一批')}</Text>
                  </Pressable>
                </View>
                {ideasLoading ? (
                  <View style={styles.emptyCard}>
                    <ActivityIndicator size="small" color={C.text} />
                    <Text style={styles.mutedText}>{t('正在加载 Muse 点子灵感…')}</Text>
                  </View>
                ) : ideasError ? (
                  renderErrorBanner(ideasError, () => void loadIdeas())
                ) : ideas.length === 0 ? (
                  <View style={styles.emptyCard}>
                    <View style={[styles.emptyIconRing, { backgroundColor: `${TAB_ACCENTS.ideas}18` }]}>
                      <LightbulbIcon size={20} color={TAB_ACCENTS.ideas} />
                    </View>
                    <Text style={styles.mutedText}>{t('当前工作区暂未返回点子卡片，可直接发送灵感或让 Muse 推荐探索方向。')}</Text>
                    <Pressable
                      onPress={() => {
                        onClose();
                        onSendPrompt(t('结合我最近的工作与空间，给我推荐 5 个值得做的创意点子。'));
                      }}
                      style={({ pressed }) => [styles.primaryPillBtn, pressed && styles.pressed]}
                    >
                      <Text style={styles.primaryPillText}>{t('让 Muse 生成点子')}</Text>
                    </Pressable>
                  </View>
                ) : (
                  ideas.map(idea => {
                    const isBusy = ideaBusyId === idea.id;
                    return (
                      <View key={idea.id} style={styles.taskCard}>
                        <View style={styles.cardHeaderRow}>
                          <MuseWsIdeaIcon accountId={accountId} rawUrl={idea.iconUrl} />
                          <Text numberOfLines={2} style={[styles.itemTitle, { flex: 1 }]}>{idea.title}</Text>
                          {idea.category ? (
                            <View style={[styles.kindBadge, { backgroundColor: `${TAB_ACCENTS.ideas}16` }]}>
                              <Text style={[styles.kindBadgeText, { color: TAB_ACCENTS.ideas }]}>{idea.category}</Text>
                            </View>
                          ) : null}
                        </View>
                        {idea.summary ? <Text numberOfLines={3} style={styles.taskPrompt}>{idea.summary}</Text> : null}
                        <View style={styles.taskBtns}>
                          <Pressable
                            disabled={isBusy}
                            onPress={() => {
                              void Haptics.selectionAsync?.().catch(() => undefined);
                              setIdeaBusyId(idea.id);
                              void executeMuseIdeaCard(accountId, idea.id, { mode: 'full', sessionId })
                                .then(res => {
                                  if (res.ok) {
                                    onClose();
                                  } else {
                                    onClose();
                                    onSendPrompt(idea.prompt || idea.title);
                                  }
                                })
                                .catch(() => {
                                  onClose();
                                  onSendPrompt(idea.prompt || idea.title);
                                })
                                .finally(() => setIdeaBusyId(''));
                            }}
                            style={({ pressed }) => [styles.primaryPillBtn, pressed && styles.pressed]}
                          >
                            {isBusy ? (
                              <ActivityIndicator size="small" color={INK.onPaper} />
                            ) : (
                              <Text style={styles.primaryPillText}>{t('立即执行')}</Text>
                            )}
                          </Pressable>
                          <Pressable
                            disabled={isBusy}
                            onPress={() => {
                              void Haptics.selectionAsync?.().catch(() => undefined);
                              void sendMuseIdeaFeedback(accountId, idea.id, 'feedback_up').catch(() => false);
                            }}
                            style={({ pressed }) => [styles.tinyBtn, pressed && styles.pressed]}
                          >
                            <Text style={styles.tinyBtnText}>{t('更多类似')}</Text>
                          </Pressable>
                          <Pressable
                            disabled={isBusy}
                            onPress={() => {
                              void Haptics.selectionAsync?.().catch(() => undefined);
                              setIdeas(prev => prev.filter(x => x.id !== idea.id));
                              void sendMuseIdeaFeedback(accountId, idea.id, 'feedback_down').catch(() => false);
                            }}
                            style={({ pressed }) => [styles.tinyBtn, pressed && styles.pressed]}
                          >
                            <Text style={styles.tinyBtnText}>{t('不感兴趣')}</Text>
                          </Pressable>
                        </View>
                      </View>
                    );
                  })
                )}
              </View>
            ) : null}

            {tab === 'feed' ? (
              <View testID="muse-pane-feed" style={{ gap: 8 }}>
                <View style={styles.sectionBar}>
                  <View style={styles.sectionTitleGroup}>
                    <Text style={styles.sectionLabel}>{t('动态')}</Text>
                    {feedItems.length > 0 ? (
                      <View style={styles.countPill}><Text style={styles.countPillText}>{feedItems.length}</Text></View>
                    ) : null}
                  </View>
                  <Pressable
                    testID="muse-feed-regenerate-btn"
                    accessibilityRole="button"
                    disabled={feedLoading}
                    onPress={() => {
                      void Haptics.selectionAsync?.().catch(() => undefined);
                      void regenerateMuseFeed(accountId).catch(() => false).finally(() => { void loadFeed(); });
                    }}
                    style={({ pressed }) => [styles.smallPillBtn, pressed && styles.pressed]}
                  >
                    <Text style={styles.smallPillText}>{t('刷新动态')}</Text>
                  </Pressable>
                </View>
                {feedLoading ? (
                  <View style={styles.emptyCard}>
                    <ActivityIndicator size="small" color={C.text} />
                    <Text style={styles.mutedText}>{t('正在加载 Muse 动态…')}</Text>
                  </View>
                ) : feedError ? (
                  renderErrorBanner(feedError, () => void loadFeed())
                ) : feedItems.length === 0 ? (
                  <View style={styles.emptyCard}>
                    <View style={[styles.emptyIconRing, { backgroundColor: `${TAB_ACCENTS.feed}18` }]}>
                      <SparklesIcon size={20} color={TAB_ACCENTS.feed} />
                    </View>
                    <Text style={styles.mutedText}>{t('暂无动态更新，订阅主题或运行定时研究后会自动汇总到这里。')}</Text>
                    <Pressable
                      onPress={() => {
                        onClose();
                        onSendPrompt(t('请帮我梳理我关注领域的今日重要动态摘要。'));
                      }}
                      style={({ pressed }) => [styles.primaryPillBtn, pressed && styles.pressed]}
                    >
                      <Text style={styles.primaryPillText}>{t('生成今日动态摘要')}</Text>
                    </Pressable>
                  </View>
                ) : (
                  feedItems.map(entry => (
                    <MuseFeedCard
                      key={entry.id}
                      entry={entry}
                      accountId={accountId}
                      accentColor={TAB_ACCENTS.feed}
                      onToggleReaction={next => {
                        setFeedItems(prev => prev.map(x => (x.id === entry.id ? { ...x, reaction: next } : x)));
                        void reactMuseFeedUnit(accountId, entry.id, next).catch(() => undefined);
                      }}
                      onOpenWidget={(html, title) => {
                        setDocViewer({ title, extBadge: 'HTML', text: html });
                      }}
                      onPreviewImage={(uri, title) => {
                        onPreviewImage(uri, title);
                      }}
                      onDiscuss={(item, displayTitle) => {
                        onClose();
                        onSendPrompt(
                          item.isIdea
                            ? t('请立即开始处理这条动态建议：「{0}」', { '0': displayTitle })
                            : t('请帮我展开解读这条 Muse 动态：「{0}」', { '0': displayTitle }),
                        );
                      }}
                    />
                  ))
                )}
              </View>
            ) : null}

            {tab === 'permissions' ? (
              <View testID="muse-pane-permissions" style={{ gap: 8 }}>
                <View style={styles.detailCard} testID="muse-approval-policy-card">
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                      <Text style={styles.itemTitle}>{t('审批放行策略')}</Text>
                      <Text style={styles.itemSub}>
                        {approvalPolicy === 'yolo'
                          ? t('YOLO 自动放行已开启：常规网页与权限确认将自动允许并留存记录。')
                          : t('手动审批：遇到网页分享或敏感操作时弹出确认卡片。')}
                      </Text>
                    </View>
                    <Pressable
                      testID="muse-approval-policy-toggle"
                      accessibilityRole="button"
                      onPress={() => {
                        const next: MuseApprovalPolicy = approvalPolicy === 'yolo' ? 'manual' : 'yolo';
                        void setMuseApprovalPolicy(accountId, next);
                      }}
                      style={({ pressed }) => [
                        styles.smallPillBtn,
                        approvalPolicy === 'yolo' && { backgroundColor: '#f59e0b22', borderColor: '#f59e0b66' },
                        pressed && styles.pressed,
                      ]}
                    >
                      <Text style={[styles.smallPillText, approvalPolicy === 'yolo' && { color: '#d97706' }]}>
                        {approvalPolicy === 'yolo' ? t('YOLO 自动放行') : t('手动审批')}
                      </Text>
                    </Pressable>
                  </View>
                </View>
                {permissionsLoading ? (
                  <View style={styles.emptyCard}>
                    <ActivityIndicator size="small" color={C.text} />
                    <Text style={styles.mutedText}>{t('正在检查权限与连接器…')}</Text>
                  </View>
                ) : permissionsError ? (
                  renderErrorBanner(permissionsError, () => void loadPermissions())
                ) : (
                  <>
                    {approvals.length > 0 ? (
                      <View testID="muse-pending-approvals" style={{ gap: 6, marginBottom: 4 }}>
                        <View style={styles.sectionTitleGroup}>
                          <Text style={[styles.sectionLabel, { color: '#d97706' }]}>{t('待处理审批')}</Text>
                          <View style={[styles.countPill, { backgroundColor: '#f59e0b20' }]}>
                            <Text style={[styles.countPillText, { color: '#d97706' }]}>{approvals.length}</Text>
                          </View>
                        </View>
                        {approvals.map(ap => {
                          const primaryAllow = ap.decisionOptionItems?.find(o => !o.kind.startsWith('deny'))
                            || { kind: ap.decisionOptions?.find(k => !k.startsWith('deny')) || 'allow_once', scope: undefined, labelText: undefined };
                          const allowAlwaysOpt = ap.decisionOptionItems?.find(o => o.kind === 'allow_always')
                            || (ap.decisionOptions?.includes('allow_always') ? { kind: 'allow_always', scope: ap.alwaysScope, labelText: undefined } : undefined);
                          const buildDecisionOpts = (decisionKind: string, explicitScope?: string) => {
                            const isAlways = decisionKind === 'allow_always' || decisionKind === 'deny_always';
                            const rawScope = isAlways ? (explicitScope || ap.alwaysScope || (ap.host ? 'destination_domain' : '')) : '';
                            const resolvedScope = rawScope && rawScope !== 'entity' ? rawScope : undefined;
                            return {
                              ...(resolvedScope ? { alwaysScope: resolvedScope } : {}),
                              ...(typeof ap.messageRevision === 'number' && Number.isInteger(ap.messageRevision) && ap.messageRevision >= 0
                                ? { expectedMessageRevision: ap.messageRevision }
                                : {}),
                            };
                          };
                          return (
                            <View key={ap.id} style={styles.approvalCard}>
                              <View style={styles.cardHeaderRow}>
                                <View style={[styles.cardAccentIcon, { backgroundColor: '#f59e0b22' }]}>
                                  <ShieldIcon size={14} color="#d97706" />
                                </View>
                                <Text numberOfLines={1} style={[styles.itemTitle, { flex: 1 }]}>{ap.title}</Text>
                              </View>
                              {ap.summary ? <Text numberOfLines={2} style={styles.taskPrompt}>{ap.summary}</Text> : null}
                              <View style={styles.taskBtns}>
                                <Pressable
                                  disabled={permBusyId === ap.id}
                                  onPress={() => {
                                    setPermBusyId(ap.id);
                                    void decideMuseApproval(accountId, ap.id, primaryAllow.kind, buildDecisionOpts(primaryAllow.kind, primaryAllow.scope))
                                      .then(() => loadPermissions())
                                      .catch(err => setPermissionsError(err instanceof Error ? err.message : t('处理审批失败。')))
                                      .finally(() => setPermBusyId(''));
                                  }}
                                  style={({ pressed }) => [styles.approvePillBtn, pressed && styles.pressed]}
                                >
                                  <Text style={styles.approvePillText}>{primaryAllow.labelText || t('允许一次')}</Text>
                                </Pressable>
                                {allowAlwaysOpt && primaryAllow.kind !== 'allow_always' ? (
                                  <Pressable
                                    disabled={permBusyId === ap.id}
                                    onPress={() => {
                                      setPermBusyId(ap.id);
                                      void decideMuseApproval(accountId, ap.id, 'allow_always', buildDecisionOpts('allow_always', allowAlwaysOpt.scope))
                                        .then(() => loadPermissions())
                                        .catch(err => setPermissionsError(err instanceof Error ? err.message : t('处理审批失败。')))
                                        .finally(() => setPermBusyId(''));
                                    }}
                                    style={({ pressed }) => [styles.tinyBtn, pressed && styles.pressed]}
                                  >
                                    <Text style={styles.tinyBtnText}>{allowAlwaysOpt.labelText || t('始终允许')}</Text>
                                  </Pressable>
                                ) : null}
                                <Pressable
                                  disabled={permBusyId === ap.id}
                                  onPress={() => {
                                    setPermBusyId(ap.id);
                                    void decideMuseApproval(accountId, ap.id, 'deny', buildDecisionOpts('deny'))
                                      .then(() => loadPermissions())
                                      .catch(err => setPermissionsError(err instanceof Error ? err.message : t('处理审批失败。')))
                                      .finally(() => setPermBusyId(''));
                                  }}
                                  style={({ pressed }) => [styles.denyPillBtn, pressed && styles.pressed]}
                                >
                                  <Text style={styles.deletePillText}>{t('拒绝')}</Text>
                                </Pressable>
                              </View>
                            </View>
                          );
                        })}
                      </View>
                    ) : null}

                    <View style={styles.sectionTitleGroup}>
                      <Text style={styles.sectionLabel}>{t('批准与权限')}</Text>
                      <View style={styles.countPill}><Text style={styles.countPillText}>{permissions.length}</Text></View>
                    </View>
                    {permissions.length === 0 ? (
                      <View style={styles.emptyInlineCard}>
                        <Text style={styles.mutedText}>{t('暂无待批准或已记录的权限清单。')}</Text>
                      </View>
                    ) : (
                      permissions.map(perm => (
                        <View key={perm.id} style={styles.itemRow}>
                          <View style={[styles.itemIcon, { backgroundColor: `${TAB_ACCENTS.permissions}18` }]}>
                            <ShieldIcon size={15} color={TAB_ACCENTS.permissions} />
                          </View>
                          <View style={styles.itemCopy}>
                            <Text numberOfLines={1} style={styles.itemTitle}>{perm.name}</Text>
                            <Text numberOfLines={2} style={styles.itemSub}>
                              {[perm.scope, perm.description].filter(Boolean).join(' · ') || perm.status}
                            </Text>
                          </View>
                          <View style={[styles.kindBadge, { backgroundColor: `${TAB_ACCENTS.permissions}18` }]}>
                            <Text style={[styles.kindBadgeText, { color: TAB_ACCENTS.permissions }]}>{perm.status}</Text>
                          </View>
                          <Pressable
                            disabled={permBusyId === perm.id}
                            onPress={() => {
                              setPermBusyId(perm.id);
                              void revokeMusePermission(accountId, perm.id, perm.scope)
                                .then(() => loadPermissions())
                                .catch(err => setPermissionsError(err instanceof Error ? err.message : t('撤销权限失败。')))
                                .finally(() => setPermBusyId(''));
                            }}
                            style={({ pressed }) => [styles.tinyDeleteBtn, pressed && styles.pressed]}
                          >
                            <Text style={[styles.tinyBtnText, { color: C.red }]}>{t('撤销')}</Text>
                          </Pressable>
                        </View>
                      ))
                    )}

                    <View testID="muse-connectors-panel" style={{ gap: 8, marginTop: 6 }}>
                      <View style={styles.sectionBar}>
                        <View style={styles.sectionTitleGroup}>
                          <Text style={styles.sectionLabel}>{t('连接器')}</Text>
                          <View style={styles.countPill}><Text style={styles.countPillText}>{filteredConnectors.length}</Text></View>
                        </View>
                        <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
                          <Pressable
                            onPress={() => setConnectorFilter('all')}
                            style={({ pressed }) => [styles.tinyBtn, connectorFilter === 'all' && styles.tinyBtnOn, pressed && styles.pressed]}
                          >
                            <Text style={styles.tinyBtnText}>{t('全部连接器')}</Text>
                          </Pressable>
                          <Pressable
                            onPress={() => setConnectorFilter('connected')}
                            style={({ pressed }) => [styles.tinyBtn, connectorFilter === 'connected' && styles.tinyBtnOn, pressed && styles.pressed]}
                          >
                            <Text style={styles.tinyBtnText}>{t('已连接')}</Text>
                          </Pressable>
                          <Pressable
                            testID="muse-custom-connector-toggle"
                            onPress={() => setCustomConnOpen(v => !v)}
                            style={({ pressed }) => [styles.tinyBtn, customConnOpen && styles.tinyBtnOn, pressed && styles.pressed]}
                          >
                            <Text style={styles.tinyBtnText}>+ {t('自定义')}</Text>
                          </Pressable>
                        </View>
                      </View>

                      <View style={styles.searchBarRow}>
                        <SearchIcon size={14} color={INK.quiet} />
                        <TextInput
                          testID="muse-connector-search"
                          value={connectorSearch}
                          onChangeText={setConnectorSearch}
                          placeholder={t('搜索连接器（如 Gmail、GitHub、Notion）')}
                          placeholderTextColor={INK.meta}
                          returnKeyType="search"
                          onSubmitEditing={() => void handleSearchConnectors(connectorSearch)}
                          style={styles.searchInput}
                        />
                        {connectorSearch.trim() ? (
                          <Pressable
                            onPress={() => {
                              setConnectorSearch('');
                              void handleSearchConnectors('');
                            }}
                            style={styles.searchClearBtn}
                          >
                            <CloseIcon size={10} color={INK.quiet} />
                          </Pressable>
                        ) : null}
                        <Pressable
                          disabled={connectorSearching}
                          onPress={() => void handleSearchConnectors(connectorSearch)}
                          style={({ pressed }) => [styles.searchGoBtn, pressed && styles.pressed]}
                        >
                          <Text style={styles.searchGoText}>{connectorSearching ? t('搜索中…') : t('搜索')}</Text>
                        </Pressable>
                      </View>

                      {customConnOpen ? (
                        <View testID="muse-custom-connector-form" style={styles.taskCard}>
                          <Text style={styles.itemTitle}>{t('添加自定义连接器')}</Text>
                          <TextInput
                            testID="muse-custom-connector-name"
                            value={customConnName}
                            onChangeText={setCustomConnName}
                            placeholder={t('连接器名称（如公司内部 MCP / API）')}
                            placeholderTextColor={INK.meta}
                            style={[styles.inlineInput, { backgroundColor: C.field, borderRadius: 10, borderWidth: 1, borderColor: C.hairline, paddingHorizontal: 10, paddingVertical: 8 }]}
                          />
                          <TextInput
                            testID="muse-custom-connector-url"
                            value={customConnUrl}
                            onChangeText={setCustomConnUrl}
                            placeholder={t('端点地址（https://...）')}
                            placeholderTextColor={INK.meta}
                            autoCapitalize="none"
                            autoCorrect={false}
                            keyboardType="url"
                            style={[styles.inlineInput, { backgroundColor: C.field, borderRadius: 10, borderWidth: 1, borderColor: C.hairline, paddingHorizontal: 10, paddingVertical: 8 }]}
                          />
                          <TextInput
                            value={customConnDesc}
                            onChangeText={setCustomConnDesc}
                            placeholder={t('可选用途说明')}
                            placeholderTextColor={INK.meta}
                            style={[styles.inlineInput, { backgroundColor: C.field, borderRadius: 10, borderWidth: 1, borderColor: C.hairline, paddingHorizontal: 10, paddingVertical: 8 }]}
                          />
                          <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
                            {([
                              ['none', t('无需认证')],
                              ['api_key', 'API Key'],
                              ['oauth', 'OAuth'],
                            ] as Array<['none' | 'api_key' | 'oauth', string]>).map(([mode, label]) => (
                              <Pressable
                                key={mode}
                                onPress={() => setCustomConnAuthMode(mode)}
                                style={({ pressed }) => [
                                  styles.tinyBtn,
                                  customConnAuthMode === mode && styles.tinyBtnOn,
                                  pressed && styles.pressed,
                                ]}
                              >
                                <Text style={styles.tinyBtnText}>{label}</Text>
                              </Pressable>
                            ))}
                          </View>
                          {customConnAuthMode === 'api_key' ? (
                            <TextInput
                              testID="muse-custom-connector-apikey"
                              value={customConnApiKey}
                              onChangeText={setCustomConnApiKey}
                              placeholder={t('输入 API Key / Bearer Token')}
                              placeholderTextColor={INK.meta}
                              secureTextEntry
                              autoCapitalize="none"
                              autoCorrect={false}
                              style={[styles.inlineInput, { backgroundColor: C.field, borderRadius: 10, borderWidth: 1, borderColor: C.hairline, paddingHorizontal: 10, paddingVertical: 8 }]}
                            />
                          ) : null}
                          {customConnAuthMode === 'oauth' ? (
                            <>
                              <TextInput
                                testID="muse-custom-connector-client-id"
                                value={customConnClientId}
                                onChangeText={setCustomConnClientId}
                                placeholder="OAuth Client ID"
                                placeholderTextColor={INK.meta}
                                autoCapitalize="none"
                                autoCorrect={false}
                                style={[styles.inlineInput, { backgroundColor: C.field, borderRadius: 10, borderWidth: 1, borderColor: C.hairline, paddingHorizontal: 10, paddingVertical: 8 }]}
                              />
                              <TextInput
                                testID="muse-custom-connector-client-secret"
                                value={customConnClientSecret}
                                onChangeText={setCustomConnClientSecret}
                                placeholder="OAuth Client Secret"
                                placeholderTextColor={INK.meta}
                                secureTextEntry
                                autoCapitalize="none"
                                autoCorrect={false}
                                style={[styles.inlineInput, { backgroundColor: C.field, borderRadius: 10, borderWidth: 1, borderColor: C.hairline, paddingHorizontal: 10, paddingVertical: 8 }]}
                              />
                            </>
                          ) : null}
                          <View style={styles.taskBtns}>
                            <Pressable
                              onPress={() => setCustomConnOpen(false)}
                              style={({ pressed }) => [styles.tinyBtn, pressed && styles.pressed]}
                            >
                              <Text style={styles.tinyBtnText}>{t('取消')}</Text>
                            </Pressable>
                            <Pressable
                              testID="muse-custom-connector-submit"
                              disabled={customConnBusy}
                              onPress={() => void handleRegisterCustomConnector()}
                              style={({ pressed }) => [styles.primaryPillBtn, pressed && styles.pressed]}
                            >
                              <Text style={styles.primaryPillText}>{customConnBusy ? t('保存中…') : t('保存连接')}</Text>
                            </Pressable>
                          </View>
                        </View>
                      ) : null}

                      {pendingOAuthConnector ? (
                        <View testID="muse-connector-oauth-banner" style={styles.approvalCard}>
                          <Text style={styles.itemTitle}>
                            {t('正在网页完成「{0}」授权', { '0': pendingOAuthConnector.name })}
                          </Text>
                          <Text style={styles.itemSub}>
                            {t('请在打开的授权页确认登录并返回 App 后点击下方刷新。')}
                          </Text>
                          <View style={styles.taskBtns}>
                            <Pressable
                              onPress={() => setPendingOAuthConnector(null)}
                              style={({ pressed }) => [styles.tinyBtn, pressed && styles.pressed]}
                            >
                              <Text style={styles.tinyBtnText}>{t('关闭')}</Text>
                            </Pressable>
                            <Pressable
                              onPress={() => {
                                const targetId = pendingOAuthConnector.id;
                                setPendingOAuthConnector(null);
                                void getMuseConnectorDetail(accountId, targetId, sessionId).finally(() => void loadPermissions());
                              }}
                              style={({ pressed }) => [styles.approvePillBtn, pressed && styles.pressed]}
                            >
                              <Text style={styles.approvePillText}>{t('已完成授权，刷新状态')}</Text>
                            </Pressable>
                          </View>
                        </View>
                      ) : null}

                      {apiKeyPrompt ? (
                        <View testID="muse-connector-apikey-box" style={styles.taskCard}>
                          <View style={styles.subItemRow}>
                            {apiKeyPrompt.connector ? (
                              <MuseConnectorIcon connector={apiKeyPrompt.connector} accountId={accountId} size={28} />
                            ) : null}
                            <Text style={[styles.itemTitle, { flex: 1 }]}>
                              {t('配置「{0}」API Key', { '0': apiKeyPrompt.name })}
                            </Text>
                          </View>
                          <TextInput
                            value={apiKeyDraft}
                            onChangeText={setApiKeyDraft}
                            placeholder={t('粘贴该服务的 API Key 或访问令牌')}
                            placeholderTextColor={INK.meta}
                            secureTextEntry
                            autoCapitalize="none"
                            autoCorrect={false}
                            style={[styles.inlineInput, { backgroundColor: C.field, borderRadius: 10, borderWidth: 1, borderColor: C.hairline, paddingHorizontal: 10, paddingVertical: 8 }]}
                          />
                          {(apiKeyPrompt.extraFields || []).map(field => (
                            <View key={field.name} style={{ gap: 4 }}>
                              <Text style={styles.itemSub}>{field.label}</Text>
                              <TextInput
                                value={apiKeyPrompt.extraValues?.[field.name] ?? ''}
                                onChangeText={val =>
                                  setApiKeyPrompt(prev =>
                                    prev
                                      ? {
                                          ...prev,
                                          extraValues: { ...(prev.extraValues || {}), [field.name]: val },
                                        }
                                      : prev,
                                  )
                                }
                                placeholder={field.placeholder || field.label}
                                placeholderTextColor={INK.meta}
                                secureTextEntry={field.type === 'password'}
                                autoCapitalize="none"
                                autoCorrect={false}
                                keyboardType={field.type === 'email' ? 'email-address' : field.type === 'url' ? 'url' : 'default'}
                                style={[styles.inlineInput, { backgroundColor: C.field, borderRadius: 10, borderWidth: 1, borderColor: C.hairline, paddingHorizontal: 10, paddingVertical: 8 }]}
                              />
                            </View>
                          ))}
                          <View style={styles.taskBtns}>
                            <Pressable
                              onPress={() => {
                                setApiKeyPrompt(null);
                                setApiKeyDraft('');
                              }}
                              style={({ pressed }) => [styles.tinyBtn, pressed && styles.pressed]}
                            >
                              <Text style={styles.tinyBtnText}>{t('取消')}</Text>
                            </Pressable>
                            <Pressable
                              disabled={connectorBusyId === apiKeyPrompt.id}
                              onPress={() => {
                                const target = apiKeyPrompt;
                                setConnectorBusyId(target.id);
                                const isCustomTarget = Boolean(target.connector?.isCustom || target.connector?.kind === 'custom' || target.id.startsWith('custom.'));
                                const descHost = String(target.connector?.description || '').trim();
                                const customHosts = descHost && !/\s/.test(descHost) && descHost.includes('.')
                                  ? [descHost.replace(/^https?:\/\//i, '').split('/')[0]]
                                  : [];
                                const op = isCustomTarget
                                  ? submitMuseApiKeyAuth(accountId, {
                                      provider: target.provider,
                                      key: apiKeyDraft,
                                      sessionId,
                                      connectorSpec: {
                                        name: target.connector?.id || target.provider,
                                        mode: 'api_key',
                                        ...(customHosts.length ? { hosts: customHosts } : {}),
                                        token_proxy: [{ field: 'api_key', placement: 'bearer_header' }],
                                      },
                                    })
                                  : connectMuseConnectorApiKey(accountId, target.provider, apiKeyDraft, sessionId, undefined, target.extraValues);
                                void op
                                  .then(async () => {
                                    setApiKeyPrompt(null);
                                    setApiKeyDraft('');
                                    await loadPermissions();
                                  })
                                  .catch(err => setPermissionsError(err instanceof Error ? err.message : t('提交 API Key 失败。')))
                                  .finally(() => setConnectorBusyId(''));
                              }}
                              style={({ pressed }) => [styles.primaryPillBtn, pressed && styles.pressed]}
                            >
                              <Text style={styles.primaryPillText}>{t('保存连接')}</Text>
                            </Pressable>
                          </View>
                        </View>
                      ) : null}

                      {credentialFormPrompt ? (
                        <View testID="muse-connector-credform-box" style={styles.taskCard}>
                          <View style={styles.subItemRow}>
                            <MuseConnectorIcon connector={credentialFormPrompt.connector} accountId={accountId} size={28} />
                            <Text style={[styles.itemTitle, { flex: 1 }]}>
                              {credentialFormPrompt.title || t('连接「{0}」', { '0': credentialFormPrompt.connector.name })}
                            </Text>
                          </View>
                          {credentialFormPrompt.description ? (
                            <Text style={styles.itemSub}>{credentialFormPrompt.description}</Text>
                          ) : null}
                          {credentialFormPrompt.fields.map(field => (
                            <View key={field.name} style={{ gap: 4 }}>
                              <Text style={styles.itemSub}>{field.label}</Text>
                              <TextInput
                                testID={`muse-connector-credform-input-${field.name}`}
                                value={credentialFormPrompt.values[field.name] ?? ''}
                                onChangeText={val =>
                                  setCredentialFormPrompt(prev =>
                                    prev
                                      ? { ...prev, values: { ...prev.values, [field.name]: val } }
                                      : prev,
                                  )
                                }
                                placeholder={field.placeholder || field.label}
                                placeholderTextColor={INK.meta}
                                secureTextEntry={field.type === 'password'}
                                autoCapitalize="none"
                                autoCorrect={false}
                                keyboardType={field.type === 'email' ? 'email-address' : field.type === 'url' ? 'url' : 'default'}
                                style={[styles.inlineInput, { backgroundColor: C.field, borderRadius: 10, borderWidth: 1, borderColor: C.hairline, paddingHorizontal: 10, paddingVertical: 8 }]}
                              />
                            </View>
                          ))}
                          <View style={styles.taskBtns}>
                            <Pressable
                              onPress={() => setCredentialFormPrompt(null)}
                              style={({ pressed }) => [styles.tinyBtn, pressed && styles.pressed]}
                            >
                              <Text style={styles.tinyBtnText}>{t('取消')}</Text>
                            </Pressable>
                            <Pressable
                              testID="muse-connector-credform-submit"
                              disabled={connectorBusyId === credentialFormPrompt.connector.id}
                              onPress={() => {
                                const target = credentialFormPrompt;
                                setConnectorBusyId(target.connector.id);
                                void connectMuseConnectorUsernamePassword(
                                  accountId,
                                  target.provider,
                                  target.values,
                                  sessionId,
                                )
                                  .then(async () => {
                                    setCredentialFormPrompt(null);
                                    await loadPermissions();
                                  })
                                  .catch(err => setPermissionsError(err instanceof Error ? err.message : t('提交登录凭据失败。')))
                                  .finally(() => setConnectorBusyId(''));
                              }}
                              style={({ pressed }) => [styles.primaryPillBtn, pressed && styles.pressed]}
                            >
                              <Text style={styles.primaryPillText}>{t('保存连接')}</Text>
                            </Pressable>
                          </View>
                        </View>
                      ) : null}

                      {filteredConnectors.length === 0 ? (
                        <View style={styles.emptyInlineCard}>
                          <Text style={styles.mutedText}>
                            {connectorFilter === 'connected' ? t('暂无已连接的 Muse 连接器，可切换至「全部连接器」进行授权。') : t('暂无匹配的 Muse 连接器。')}
                          </Text>
                        </View>
                      ) : (
                        filteredConnectors.map(conn => {
                          const isBusy = connectorBusyId === conn.id;
                          const isPermsExpanded = expandedPermConnectorId === conn.id;
                          const permsData = connectorPermsMap[conn.id];
                          const statusBadgeBg = conn.needsReauth ? '#f59e0b18' : conn.connected ? '#10b98118' : C.field;
                          const statusBadgeColor = conn.needsReauth ? '#d97706' : conn.connected ? '#10b981' : INK.quiet;
                          const statusLabel = conn.state === 'coming_soon'
                            ? t('即将推出')
                            : conn.needsReauth
                              ? t('需重新授权')
                              : conn.connected
                                ? t('已连接')
                                : t('未连接');
                          return (
                            <View key={conn.id} style={styles.taskCard}>
                              <View style={styles.subItemRow}>
                                <MuseConnectorIcon connector={conn} accountId={accountId} size={36} />
                                <View style={styles.itemCopy}>
                                  <Text numberOfLines={1} style={styles.itemTitle}>{conn.name}</Text>
                                  {conn.category || conn.kind || conn.description ? (
                                    <Text numberOfLines={2} style={styles.itemSub}>
                                      {[conn.category, conn.kind, conn.description].filter(Boolean).join(' · ')}
                                    </Text>
                                  ) : null}
                                </View>
                                <View style={[styles.kindBadge, { backgroundColor: statusBadgeBg }]}>
                                  <Text style={[styles.kindBadgeText, { color: statusBadgeColor }]}>{statusLabel}</Text>
                                </View>
                              </View>
                              <View style={styles.taskBtns}>
                                {conn.needsReauth ? (
                                  <Pressable
                                    testID={`muse-connector-reconnect-${conn.id}`}
                                    disabled={isBusy}
                                    onPress={() => void handleReconnectConnector(conn)}
                                    style={({ pressed }) => [styles.smallPillBtn, pressed && styles.pressed]}
                                  >
                                    <Text style={styles.smallPillText}>{t('重新授权')}</Text>
                                  </Pressable>
                                ) : !conn.connected && conn.state !== 'coming_soon' ? (
                                  <Pressable
                                    testID={`muse-connector-connect-${conn.id}`}
                                    disabled={isBusy}
                                    onPress={() => void handleConnectConnector(conn)}
                                    style={({ pressed }) => [styles.primaryPillBtn, pressed && styles.pressed]}
                                  >
                                    <Text style={styles.primaryPillText}>{isBusy ? t('连接中…') : t('连接')}</Text>
                                  </Pressable>
                                ) : null}
                                {conn.connected ? (
                                  <>
                                    {conn.supportsMultipleAccounts ? (
                                      <Pressable
                                        testID={`muse-connector-add-account-${conn.id}`}
                                        disabled={isBusy}
                                        onPress={() => void handleAddConnectorAccount(conn)}
                                        style={({ pressed }) => [styles.tinyBtn, pressed && styles.pressed]}
                                      >
                                        <Text style={styles.tinyBtnText}>{t('添加账号')}</Text>
                                      </Pressable>
                                    ) : null}
                                    <Pressable
                                      testID={`muse-connector-perms-${conn.id}`}
                                      disabled={isBusy}
                                      onPress={() => void handleToggleConnectorPerms(conn)}
                                      style={({ pressed }) => [styles.tinyBtn, isPermsExpanded && styles.tinyBtnOn, pressed && styles.pressed]}
                                    >
                                      <Text style={styles.tinyBtnText}>{isPermsExpanded ? t('收起权限') : t('权限')}</Text>
                                    </Pressable>
                                    {conn.managementKind !== 'policy_only' && !conn.isCustom ? (
                                      <Pressable
                                        testID={`muse-connector-disconnect-${conn.id}`}
                                        disabled={isBusy}
                                        onPress={() => handleDisconnectConnector(conn)}
                                        style={({ pressed }) => [styles.tinyDeleteBtn, pressed && styles.pressed]}
                                      >
                                        <Text style={[styles.tinyBtnText, { color: C.red }]}>{t('断开')}</Text>
                                      </Pressable>
                                    ) : null}
                                    {conn.isCustom ? (
                                      <Pressable
                                        testID={`muse-custom-connector-delete-${conn.id}`}
                                        disabled={isBusy}
                                        onPress={() => handleDeleteCustomConnector(conn)}
                                        style={({ pressed }) => [styles.tinyDeleteBtn, pressed && styles.pressed]}
                                      >
                                        <Text style={[styles.tinyBtnText, { color: C.red }]}>{t('删除')}</Text>
                                      </Pressable>
                                    ) : null}
                                  </>
                                ) : conn.isCustom ? (
                                  <Pressable
                                    testID={`muse-custom-connector-delete-${conn.id}`}
                                    disabled={isBusy}
                                    onPress={() => handleDeleteCustomConnector(conn)}
                                    style={({ pressed }) => [styles.tinyDeleteBtn, pressed && styles.pressed]}
                                  >
                                    <Text style={[styles.tinyBtnText, { color: C.red }]}>{t('删除')}</Text>
                                  </Pressable>
                                ) : null}
                              </View>
                              {conn.accounts && conn.accounts.length > 0 ? (
                                <View style={{ gap: 5, marginTop: 4 }}>
                                  {conn.accounts.map(acc => {
                                    const accStatusLabel = acc.needsReauth
                                      ? t('需重新授权')
                                      : acc.connected
                                        ? t('已连接')
                                        : (acc.status || t('未连接'));
                                    return (
                                      <View key={acc.id} testID={`muse-connector-account-${conn.id}-${acc.id}`} style={styles.inlineFormRow}>
                                        <Text numberOfLines={1} style={[styles.itemSub, { flex: 1, color: C.text }]}>
                                          {acc.label} · {accStatusLabel}
                                        </Text>
                                        <Pressable
                                          testID={`muse-connector-account-reconnect-${conn.id}-${acc.id}`}
                                          disabled={isBusy}
                                          onPress={() => void handleReconnectConnector(conn, acc.id)}
                                          style={({ pressed }) => [styles.tinyBtn, pressed && styles.pressed]}
                                        >
                                          <Text style={styles.tinyBtnText}>{t('重连')}</Text>
                                        </Pressable>
                                        <Pressable
                                          testID={`muse-connector-account-unlink-${conn.id}-${acc.id}`}
                                          disabled={isBusy}
                                          onPress={() => handleUnlinkConnectorAccount(conn, acc)}
                                          style={({ pressed }) => [styles.tinyDeleteBtn, pressed && styles.pressed]}
                                        >
                                          <Text style={[styles.tinyBtnText, { color: C.red }]}>{t('解绑')}</Text>
                                        </Pressable>
                                      </View>
                                    );
                                  })}
                                </View>
                              ) : null}
                              {isPermsExpanded ? (
                                <View style={[styles.promptBox, { gap: 8 }]}>
                                  {!permsData ? (
                                    <ActivityIndicator size="small" color={TAB_ACCENTS.permissions} />
                                  ) : permsData.sections.length === 0 ? (
                                    <Text style={styles.mutedText}>{t('该连接器暂无可单独配置的方法级权限。')}</Text>
                                  ) : (
                                    <>
                                      {permsData.sections.map((sec, sIdx) => (
                                        <View key={`${conn.id}:sec:${sIdx}`} style={{ gap: 6 }}>
                                          {sec.label ? <Text style={styles.sectionLabel}>{sec.label}</Text> : null}
                                          {sec.groups.map((grp, gIdx) => (
                                            <View key={`${conn.id}:grp:${gIdx}`} style={{ gap: 4 }}>
                                              {grp.label ? <Text style={styles.itemSub}>{grp.label}</Text> : null}
                                              {grp.methods.map(mtd => (
                                                <View key={mtd.key} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6, paddingVertical: 2 }}>
                                                  <Text numberOfLines={2} style={[styles.itemSub, { flex: 1, color: C.text }]}>{mtd.label}</Text>
                                                  <View style={{ flexDirection: 'row', gap: 4 }}>
                                                    {(['allow', 'ask', 'deny'] as MuseConnectorPermissionMode[]).map(mode => {
                                                      const active = mtd.mode === mode;
                                                      const busy = connectorPermBusyKey === `${conn.id}:${mtd.key}:${mode}`;
                                                      const modeText = mode === 'allow' ? t('允许') : mode === 'ask' ? t('请求') : t('拒绝');
                                                      return (
                                                        <Pressable
                                                          key={mode}
                                                          disabled={busy}
                                                          onPress={() => void handleChangeConnectorPermMode(conn.id, mtd.key, mode)}
                                                          style={({ pressed }) => [styles.tinyBtn, active && styles.tinyBtnOn, pressed && styles.pressed]}
                                                        >
                                                          <Text style={[styles.tinyBtnText, active && { color: '#10b981', fontWeight: '700' }]}>
                                                            {modeText}
                                                          </Text>
                                                        </Pressable>
                                                      );
                                                    })}
                                                  </View>
                                                </View>
                                              ))}
                                            </View>
                                          ))}
                                        </View>
                                      ))}
                                      <View style={styles.taskBtns}>
                                        <Pressable
                                          onPress={() => void handleResetConnectorPerms(conn.id)}
                                          style={({ pressed }) => [styles.tinyBtn, pressed && styles.pressed]}
                                        >
                                          <Text style={styles.tinyBtnText}>{t('重置为默认')}</Text>
                                        </Pressable>
                                      </View>
                                    </>
                                  )}
                                </View>
                              ) : null}
                            </View>
                          );
                        })
                      )}

                      {credentialsList.length > 0 ? (
                        <View style={{ gap: 6, marginTop: 4 }}>
                          <View style={styles.sectionTitleGroup}>
                            <Text style={styles.sectionLabel}>{t('安全存储凭据')}</Text>
                            <View style={styles.countPill}><Text style={styles.countPillText}>{credentialsList.length}</Text></View>
                          </View>
                          {credentialsList.map((cred, idx) => (
                            <View key={`${cred.name}:${idx}`} style={styles.itemRow}>
                              <View style={[styles.itemIcon, { backgroundColor: `${TAB_ACCENTS.permissions}18` }]}>
                                <ShieldIcon size={14} color={TAB_ACCENTS.permissions} />
                              </View>
                              <View style={styles.itemCopy}>
                                <Text numberOfLines={1} style={styles.itemTitle}>{cred.name}</Text>
                                {cred.domains.length > 0 ? (
                                  <Text numberOfLines={1} style={styles.itemSub}>{cred.domains.join(', ')}</Text>
                                ) : null}
                              </View>
                              <Pressable
                                disabled={Boolean(permBusyId)}
                                onPress={() => {
                                  Alert.alert(
                                    t('删除凭据'),
                                    t('确定要移除安全存储凭据「{0}」吗？', { '0': cred.name }),
                                    [
                                      { text: t('取消'), style: 'cancel' },
                                      {
                                        text: t('删除'),
                                        style: 'destructive',
                                        onPress: () => {
                                          setPermBusyId(cred.name);
                                          setPermissionsError('');
                                          void deleteMuseCredential(accountId, cred.name)
                                            .then(() => loadPermissions())
                                            .catch(err => setPermissionsError(err instanceof Error ? err.message : t('删除凭据失败。')))
                                            .finally(() => setPermBusyId(''));
                                        },
                                      },
                                    ],
                                  );
                                }}
                                style={({ pressed }) => [styles.tinyDeleteBtn, pressed && styles.pressed]}
                              >
                                <Text style={[styles.tinyBtnText, { color: C.red }]}>{t('删除')}</Text>
                              </Pressable>
                            </View>
                          ))}
                        </View>
                      ) : null}
                    </View>
                    <View style={[styles.taskBtns, { marginTop: 4 }]}>
                      <Pressable
                        onPress={() => void loadPermissions()}
                        style={({ pressed }) => [styles.actionBtn, pressed && styles.pressed]}
                      >
                        <Text style={styles.actionBtnText}>{t('刷新状态')}</Text>
                      </Pressable>
                      <Pressable
                        onPress={() => {
                          onClose();
                          onSendPrompt(t('请检查当前 Muse 工作区的授权权限与已配置连接器状态，并告诉我有哪些可开启。'));
                        }}
                        style={({ pressed }) => [styles.primaryPillBtn, pressed && styles.pressed]}
                      >
                        <Text style={styles.primaryPillText}>{t('让 Muse 检查权限与连接器')}</Text>
                      </Pressable>
                    </View>
                  </>
                )}
              </View>
            ) : null}

            {tab === 'sessions' ? (
              <>
                <View style={styles.sectionBar}>
                  <View style={styles.sectionTitleGroup}>
                    <Text style={styles.sectionLabel}>{t('Muse 分会话')}</Text>
                    {targets.length > 0 ? (
                      <View style={styles.countPill}><Text style={styles.countPillText}>{targets.length}</Text></View>
                    ) : null}
                    {unreadThreadsCount > 0 ? (
                      <View style={[styles.countPill, { backgroundColor: '#10b98122' }]}>
                        <Text style={[styles.countPillText, { color: '#10b981' }]}>
                          {t('{0} 未读', { '0': String(unreadThreadsCount) })}
                        </Text>
                      </View>
                    ) : null}
                  </View>
                  <Pressable
                    disabled={targetsBusy}
                    onPress={() => {
                      if (!botId || typeof createNativeBotSession !== 'function') return;
                      setTargetsBusy(true);
                      setSessionsError('');
                      void createNativeBotSession(botId)
                        .then(() => loadSessions(false))
                        .catch(err => setSessionsError(err instanceof Error ? err.message : t('无法创建 Muse 分会话。')))
                        .finally(() => setTargetsBusy(false));
                    }}
                    style={({ pressed }) => [styles.smallPillBtn, pressed && styles.pressed]}
                  >
                    <PlusIcon size={12} color={C.text} />
                    <Text style={styles.smallPillText}>{t('新建分会话')}</Text>
                  </Pressable>
                </View>
                {sessionsError ? renderErrorBanner(sessionsError, () => void loadSessions(true)) : null}
                {renameSessionId ? (
                  <View style={styles.inlineFormRow}>
                    <ImeTextInput
                      value={renameSessionDraft}
                      onChangeText={setRenameSessionDraft}
                      placeholder={t('输入新的分会话标题…')}
                      placeholderTextColor={INK.meta}
                      style={styles.inlineInput}
                      returnKeyType="done"
                      onSubmitEditing={() => {
                        if (!renameSessionDraft.trim() || !renameSessionId) return;
                        setTargetsBusy(true);
                        void renameMuseSession(accountId, renameSessionId, renameSessionDraft)
                          .then(() => {
                            setRenameSessionId('');
                            return loadSessions(true);
                          })
                          .catch(err => setSessionsError(err instanceof Error ? err.message : t('重命名分会话失败。')))
                          .finally(() => setTargetsBusy(false));
                      }}
                    />
                    <Pressable onPress={() => setRenameSessionId('')} style={({ pressed }) => [styles.smallPillBtn, pressed && styles.pressed]}>
                      <Text style={styles.smallPillText}>{t('取消')}</Text>
                    </Pressable>
                    <Pressable
                      disabled={!renameSessionDraft.trim() || targetsBusy}
                      onPress={() => {
                        if (!renameSessionDraft.trim() || !renameSessionId) return;
                        setTargetsBusy(true);
                        void renameMuseSession(accountId, renameSessionId, renameSessionDraft)
                          .then(() => {
                            setRenameSessionId('');
                            return loadSessions(true);
                          })
                          .catch(err => setSessionsError(err instanceof Error ? err.message : t('重命名分会话失败。')))
                          .finally(() => setTargetsBusy(false));
                      }}
                      style={({ pressed }) => [styles.primaryPillBtn, (!renameSessionDraft.trim() || targetsBusy) && { opacity: 0.45 }, pressed && styles.pressed]}
                    >
                      <Text style={styles.primaryPillText}>{t('保存')}</Text>
                    </Pressable>
                  </View>
                ) : null}
                {targetsBusy && targets.length === 0 ? (
                  <View style={styles.emptyCard}>
                    <ActivityIndicator size="small" color={C.text} />
                  </View>
                ) : targets.length === 0 ? (
                  <View style={styles.emptyCard}>
                    <View style={[styles.emptyIconRing, { backgroundColor: `${TAB_ACCENTS.sessions}18` }]}>
                      <ChatBubbleIcon size={20} color={TAB_ACCENTS.sessions} />
                    </View>
                    <Text style={styles.mutedText}>{t('暂无分会话记录，可点击右上角新建分会话。')}</Text>
                  </View>
                ) : (
                  orderedTargets.map(target => {
                    const current = target.sessionId === nativeBinding?.sessionId || target.id === nativeBinding?.agentId;
                    const resolvedSid = target.sessionId || target.id;
                    return (
                      <View key={target.id} testID={`muse-session-row-${target.id}`} style={[styles.itemRow, current && styles.itemRowActive]}>
                        <Pressable
                          disabled={targetsBusy || current}
                          onPress={() => {
                            if (!botId || typeof setNativeBotTarget !== 'function') return;
                            setTargetsBusy(true);
                            void setNativeBotTarget(botId, target.id)
                              .catch(err => setSessionsError(err instanceof Error ? err.message : t('无法切换账号会话。')))
                              .finally(() => setTargetsBusy(false));
                          }}
                          style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, minWidth: 0 }}
                        >
                          <View style={[styles.itemIcon, { backgroundColor: current ? '#10b98118' : C.field }]}>
                            <ChatBubbleIcon size={15} color={current ? '#10b981' : INK.quiet} />
                          </View>
                          <View style={styles.itemCopy}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                              <Text numberOfLines={1} style={[styles.itemTitle, { flexShrink: 1 }]}>{target.name}</Text>
                              {target.isPrimary ? (
                                <View testID={`muse-session-primary-${target.id}`} style={styles.primarySessionBadge}>
                                  <Text style={styles.primarySessionBadgeText}>{t('主')}</Text>
                                </View>
                              ) : target.pinned ? (
                                <View testID={`muse-session-pinned-${target.id}`} style={styles.pinnedSessionBadge}>
                                  <Text style={styles.pinnedSessionBadgeText}>{t('已置顶')}</Text>
                                </View>
                              ) : null}
                            </View>
                            {target.description ? (
                              <Text numberOfLines={1} style={styles.itemSub}>{target.description}</Text>
                            ) : null}
                          </View>
                          {current ? (
                            <View style={styles.currentSessionPill}>
                              <CheckIcon size={10} color="#10b981" />
                              <Text style={styles.currentSessionPillText}>{t('当前')}</Text>
                            </View>
                          ) : null}
                        </Pressable>
                        {!target.isPrimary && resolvedSid && resolvedSid !== 'muse:auto' ? (
                          <Pressable
                            testID={`muse-session-pin-${target.id}`}
                            disabled={targetsBusy}
                            onPress={() => {
                              const nextPinned = !target.pinned;
                              setTargetsBusy(true);
                              setSessionsError('');
                              setTargets(curr => curr.map(item => (item.id === target.id ? { ...item, pinned: nextPinned } : item)));
                              void pinMuseSession(accountId, resolvedSid, nextPinned)
                                .then(() => loadSessions(true))
                                .catch(err => {
                                  setTargets(curr => curr.map(item => (item.id === target.id ? { ...item, pinned: !nextPinned } : item)));
                                  setSessionsError(err instanceof Error ? err.message : t('置顶分会话失败。'));
                                })
                                .finally(() => setTargetsBusy(false));
                            }}
                            style={({ pressed }) => [styles.tinyBtn, target.pinned && styles.tinyBtnOn, pressed && styles.pressed]}
                          >
                            <Text style={styles.tinyBtnText}>{target.pinned ? t('取消置顶') : t('置顶')}</Text>
                          </Pressable>
                        ) : null}
                        {resolvedSid && resolvedSid !== 'muse:auto' ? (
                          <Pressable
                            disabled={targetsBusy}
                            onPress={() => {
                              setRenameSessionId(resolvedSid);
                              setRenameSessionDraft(target.name);
                            }}
                            style={({ pressed }) => [styles.tinyBtn, pressed && styles.pressed]}
                          >
                            <Text style={styles.tinyBtnText}>{t('重命名')}</Text>
                          </Pressable>
                        ) : null}
                        {!current && !target.isPrimary && resolvedSid && resolvedSid !== 'muse:auto' ? (
                          <Pressable
                            testID={`muse-session-archive-${target.id}`}
                            disabled={targetsBusy}
                            onPress={() => {
                              Alert.alert(
                                t('归档分会话'),
                                t('确定归档分会话「{0}」吗？归档后仍可在 Muse 网页端找回。', { '0': target.name }),
                                [
                                  { text: t('取消'), style: 'cancel' },
                                  {
                                    text: t('归档'),
                                    onPress: () => {
                                      setTargetsBusy(true);
                                      setSessionsError('');
                                      void archiveMuseAccountSession(accountId, resolvedSid, true)
                                        .then(() => loadSessions(true))
                                        .catch(err => setSessionsError(err instanceof Error ? err.message : t('归档分会话失败。')))
                                        .finally(() => setTargetsBusy(false));
                                    },
                                  },
                                ],
                              );
                            }}
                            style={({ pressed }) => [styles.tinyBtn, pressed && styles.pressed]}
                          >
                            <Text style={styles.tinyBtnText}>{t('归档')}</Text>
                          </Pressable>
                        ) : null}
                        {!current && !target.isPrimary && targets.length > 1 && typeof deleteNativeBotSession === 'function' ? (
                          <Pressable
                            onPress={() => {
                              Alert.alert(
                                t('删除 Muse 分会话'),
                                t('确定删除分会话「{0}」吗？该分会话在 Muse 云端的聊天记录也会被移除。', { '0': target.name }),
                                [
                                  { text: t('取消'), style: 'cancel' },
                                  {
                                    text: t('删除'),
                                    style: 'destructive',
                                    onPress: () => {
                                      setTargetsBusy(true);
                                      void deleteNativeBotSession(botId, target.id)
                                        .then(() => loadSessions(false))
                                        .catch(err => setSessionsError(err instanceof Error ? err.message : t('无法删除 Muse 分会话。')))
                                        .finally(() => setTargetsBusy(false));
                                    },
                                  },
                                ],
                              );
                            }}
                            style={({ pressed }) => [styles.tinyDeleteBtn, pressed && styles.pressed]}
                          >
                            <Text style={styles.deletePillText}>{t('删除')}</Text>
                          </Pressable>
                        ) : null}
                      </View>
                    );
                  })
                )}
              </>
            ) : null}

            {tab === 'goals' ? (
              <MuseGoalsPanel
                accountId={accountId}
                refreshNonce={goalsRefreshNonce}
                onSendPrompt={promptText => {
                  onSendPrompt(promptText);
                  onClose();
                }}
              />
            ) : null}

            {tab === 'tasks' ? (
              <>
                {tasksLoading ? (
                  <View style={styles.emptyCard}>
                    <ActivityIndicator size="small" color={C.text} />
                    <Text style={styles.mutedText}>{t('正在读取 Muse 定时任务…')}</Text>
                  </View>
                ) : tasksError ? (
                  renderErrorBanner(tasksError, () => void loadTasks())
                ) : tasksUnsupported ? (
                  <View style={styles.emptyCard}>
                    <View style={[styles.emptyIconRing, { backgroundColor: `${TAB_ACCENTS.tasks}18` }]}>
                      <ClockIcon size={20} color={TAB_ACCENTS.tasks} />
                    </View>
                    <Text style={styles.mutedText}>{t('当前 Muse 服务端暂未开放定时任务管理接口，可直接在对话中让 Muse 安排周期提醒或任务。')}</Text>
                    <Pressable
                      onPress={() => {
                        onClose();
                        onSendPrompt(t('请帮我设置一个每天上午 9 点的工作提醒任务。'));
                      }}
                      style={({ pressed }) => [styles.primaryPillBtn, pressed && styles.pressed]}
                    >
                      <Text style={styles.primaryPillText}>{t('在对话中安排任务')}</Text>
                    </Pressable>
                  </View>
                ) : (
                  <>
                    <View style={styles.sectionBar}>
                      <View style={styles.sectionTitleGroup}>
                        <Text style={styles.sectionLabel}>{t('定时任务')}</Text>
                        {schedules.length > 0 ? (
                          <View style={styles.countPill}><Text style={styles.countPillText}>{schedules.length}</Text></View>
                        ) : null}
                      </View>
                      <Pressable
                        testID="muse-task-create-toggle"
                        onPress={() => setCreateTaskOpen(v => !v)}
                        style={({ pressed }) => [styles.smallPillBtn, pressed && styles.pressed]}
                      >
                        <PlusIcon size={11} color={C.text} />
                        <Text style={styles.smallPillText}>{createTaskOpen ? t('收起') : t('创建')}</Text>
                      </Pressable>
                    </View>
                    {createTaskOpen ? (
                      <View testID="muse-task-create-form" style={styles.taskCard}>
                        <Text style={styles.itemTitle}>{t('新建 Muse 定时任务')}</Text>
                        <ImeTextInput
                          testID="muse-task-name-input"
                          value={taskDraftName}
                          onChangeText={setTaskDraftName}
                          placeholder={t('任务名称（如每日早报）')}
                          placeholderTextColor={INK.meta}
                          style={[styles.inlineInput, { backgroundColor: C.field, borderRadius: 10, borderWidth: 1, borderColor: C.hairline, paddingHorizontal: 10, paddingVertical: 8 }]}
                        />
                        <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
                          {([
                            ['0 9 * * *', t('每天 09:00')],
                            ['0 * * * *', t('每小时')],
                            ['0 9 * * 1-5', t('工作日 09:00')],
                            ['0 9 * * 1', t('每周一 09:00')],
                          ] as Array<[string, string]>).map(([cronExpr, label]) => (
                            <Pressable
                              key={cronExpr}
                              onPress={() => setTaskDraftCron(cronExpr)}
                              style={({ pressed }) => [
                                styles.tinyBtn,
                                taskDraftCron === cronExpr && styles.tinyBtnOn,
                                pressed && styles.pressed,
                              ]}
                            >
                              <Text style={styles.tinyBtnText}>{label}</Text>
                            </Pressable>
                          ))}
                        </View>
                        <TextInput
                          value={taskDraftCron}
                          onChangeText={setTaskDraftCron}
                          placeholder="Cron (e.g. 0 9 * * *)"
                          placeholderTextColor={INK.meta}
                          autoCapitalize="none"
                          autoCorrect={false}
                          style={[styles.inlineInput, { backgroundColor: C.field, borderRadius: 10, borderWidth: 1, borderColor: C.hairline, paddingHorizontal: 10, paddingVertical: 8 }]}
                        />
                        <TextInput
                          testID="muse-task-prompt-input"
                          value={taskDraftPrompt}
                          onChangeText={setTaskDraftPrompt}
                          placeholder={t('填写任务到期时要让 Muse 自动执行的内容…')}
                          placeholderTextColor={INK.meta}
                          multiline
                          textAlignVertical="top"
                          style={[styles.inlineInput, { minHeight: 68, backgroundColor: C.field, borderRadius: 10, borderWidth: 1, borderColor: C.hairline, paddingHorizontal: 10, paddingVertical: 8 }]}
                        />
                        <View style={styles.taskBtns}>
                          <Pressable
                            onPress={() => setCreateTaskOpen(false)}
                            style={({ pressed }) => [styles.tinyBtn, pressed && styles.pressed]}
                          >
                            <Text style={styles.tinyBtnText}>{t('取消')}</Text>
                          </Pressable>
                          <Pressable
                            testID="muse-task-create-submit"
                            disabled={!taskDraftName.trim() || !taskDraftPrompt.trim() || taskCreating}
                            onPress={() => void handleCreateTaskSubmit()}
                            style={({ pressed }) => [styles.primaryPillBtn, (!taskDraftName.trim() || !taskDraftPrompt.trim() || taskCreating) && { opacity: 0.45 }, pressed && styles.pressed]}
                          >
                            <Text style={styles.primaryPillText}>{taskCreating ? t('创建中…') : t('保存任务')}</Text>
                          </Pressable>
                        </View>
                      </View>
                    ) : null}
                    {schedules.length === 0 ? (
                      <View style={styles.emptyCard}>
                        <View style={[styles.emptyIconRing, { backgroundColor: `${TAB_ACCENTS.tasks}18` }]}>
                          <ClockIcon size={20} color={TAB_ACCENTS.tasks} />
                        </View>
                        <Text style={styles.mutedText}>{t('暂无 Muse 定时任务。')}</Text>
                        <Pressable
                          onPress={() => setCreateTaskOpen(true)}
                          style={({ pressed }) => [styles.primaryPillBtn, pressed && styles.pressed]}
                        >
                          <Text style={styles.primaryPillText}>{t('新建定时任务')}</Text>
                        </Pressable>
                      </View>
                    ) : (
                      schedules.map(job => {
                        const isPaused = job.state === 'paused';
                        return (
                          <View key={job.id} style={styles.taskCard}>
                            <View style={styles.cardHeaderRow}>
                              <View style={[styles.cardAccentIcon, { backgroundColor: isPaused ? '#f59e0b18' : '#10b98118' }]}>
                                <ClockIcon size={14} color={isPaused ? '#d97706' : '#10b981'} />
                              </View>
                              <View style={styles.itemCopy}>
                                <Text numberOfLines={1} style={styles.itemTitle}>{job.name}</Text>
                                <Text numberOfLines={1} style={styles.itemSub}>{job.when}</Text>
                              </View>
                              <View style={[styles.kindBadge, { backgroundColor: isPaused ? '#f59e0b18' : '#10b98118' }]}>
                                <Text style={[styles.kindBadgeText, { color: isPaused ? '#d97706' : '#10b981' }]}>
                                  {isPaused ? t('暂停') : t('运行中')}
                                </Text>
                              </View>
                            </View>
                            {job.prompt ? (
                              <View style={styles.promptBox}>
                                <Text numberOfLines={2} style={styles.taskPrompt}>{job.prompt}</Text>
                              </View>
                            ) : null}
                            <View style={styles.taskBtns}>
                              <Pressable
                                disabled={tasksBusyId === job.id}
                                onPress={() => {
                                  setTasksBusyId(job.id);
                                  const action = isPaused
                                    ? resumeMuseSchedule(accountId, job.id)
                                    : pauseMuseSchedule(accountId, job.id);
                                  void action
                                    .then(() => loadTasks())
                                    .catch(err => setTasksError(err instanceof Error ? err.message : t('更新任务状态失败。')))
                                    .finally(() => setTasksBusyId(''));
                                }}
                                style={({ pressed }) => [styles.smallPillBtn, pressed && styles.pressed]}
                              >
                                <Text style={styles.smallPillText}>
                                  {isPaused ? t('恢复') : t('暂停')}
                                </Text>
                              </Pressable>
                              <Pressable
                                disabled={tasksBusyId === job.id}
                                onPress={() => {
                                  setTasksBusyId(job.id);
                                  void runMuseSchedule(accountId, job.id)
                                    .then(() => loadTasks())
                                    .catch(err => setTasksError(err instanceof Error ? err.message : t('运行失败。')))
                                    .finally(() => setTasksBusyId(''));
                                }}
                                style={({ pressed }) => [styles.smallPillBtn, pressed && styles.pressed]}
                              >
                                <Text style={styles.smallPillText}>{t('立即运行')}</Text>
                              </Pressable>
                              <Pressable
                                disabled={tasksBusyId === job.id}
                                onPress={() => {
                                  Alert.alert(t('删除定时任务'), job.name, [
                                    { text: t('取消'), style: 'cancel' },
                                    {
                                      text: t('删除'),
                                      style: 'destructive',
                                      onPress: () => {
                                        setTasksBusyId(job.id);
                                        void deleteMuseSchedule(accountId, job.id)
                                          .then(() => loadTasks())
                                          .catch(err => setTasksError(err instanceof Error ? err.message : t('删除失败。')))
                                          .finally(() => setTasksBusyId(''));
                                      },
                                    },
                                  ]);
                                }}
                                style={({ pressed }) => [styles.denyPillBtn, pressed && styles.pressed]}
                              >
                                <Text style={styles.deletePillText}>{t('删除')}</Text>
                              </Pressable>
                            </View>
                          </View>
                        );
                      })
                    )}
                    {taskRuns.length > 0 ? (
                      <View style={[styles.detailCard, { marginTop: 4 }]}>
                        <View style={styles.sectionTitleGroup}>
                          <Text style={styles.sectionLabel}>{t('最近执行记录')}</Text>
                          <View style={styles.countPill}><Text style={styles.countPillText}>{taskRuns.length}</Text></View>
                        </View>
                        {taskRuns.slice(0, 10).map((run, idx) => (
                          <View key={run.id} style={[styles.subItem, idx === 0 && styles.subItemFirst, { flexDirection: 'row', alignItems: 'center', gap: 8 }]}>
                            <View style={[styles.vmDot, { backgroundColor: '#10b981' }]} />
                            <Text numberOfLines={1} style={[styles.itemTitle, { flex: 1 }]}>{run.title}</Text>
                          </View>
                        ))}
                      </View>
                    ) : null}
                  </>
                )}
              </>
            ) : null}

            {tab === 'connections' ? (
              <MuseConnectionsPanel
                accountId={accountId}
                accountName={nativeBinding?.accountName || bot?.name}
                onOpenSpace={(spaceName, slug) => {
                  onClose();
                  onSendPrompt(t('请打开与我共享的 Muse 空间「{0}」（{1}），汇总里面的最新内容、进展与待办。', { 0: spaceName, 1: slug }));
                }}
              />
            ) : null}

            {tab === 'more' ? (
              <>
                {bot && nativeBinding ? (() => {
                  const rawAvatarStyle = bot.avatarStyle || nativeBinding.avatarStyle;
                  const currentAvatarStyle: 'muse-live' | 'bloub' = rawAvatarStyle === 'bloub' ? 'bloub' : 'muse-live';
                  return (
                  <View style={styles.detailCard} testID="muse-avatar-style-card">
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                      <BotAvatar
                        shape={bot.shape}
                        color={bot.color}
                        provider="muse"
                        accountId={accountId}
                        avatarStyle={currentAvatarStyle}
                        size={46}
                        animated
                        ringColor={C.cardRaised}
                      />
                      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                        <Text style={styles.itemTitle}>{t('Muse 形象显示')}</Text>
                        <Text style={styles.itemSub}>
                          {liveAvatarAsset.hasCustomAvatar
                            ? t('已同步网页自定义 Muse 形象，可随时切换为 Bloub。')
                            : t('使用官方原版 Muse 形象，可随时切换为 Bloub。')}
                        </Text>
                      </View>
                    </View>
                    <View style={styles.avatarSegmentedTrack}>
                      <Pressable
                        testID="muse-sheet-avatar-live"
                        onPress={() => {
                          void Haptics.selectionAsync?.().catch(() => undefined);
                          if (typeof updateBot === 'function') void updateBot(bot.id, { avatarStyle: 'muse-live' });
                        }}
                        style={[
                          styles.avatarToggleBtn,
                          currentAvatarStyle === 'muse-live' && styles.avatarToggleBtnOn,
                        ]}
                      >
                        <Text style={[styles.avatarToggleText, currentAvatarStyle === 'muse-live' && styles.avatarToggleTextOn]}>
                          {t('Muse 形象')}
                        </Text>
                      </Pressable>
                      <Pressable
                        testID="muse-sheet-avatar-bloub"
                        onPress={() => {
                          void Haptics.selectionAsync?.().catch(() => undefined);
                          if (typeof updateBot === 'function') void updateBot(bot.id, { avatarStyle: 'bloub' });
                        }}
                        style={[
                          styles.avatarToggleBtn,
                          currentAvatarStyle === 'bloub' && styles.avatarToggleBtnOn,
                        ]}
                      >
                        <Bloub shape={bot.shape} color={bot.color} size={14} animated={false} />
                        <Text style={[styles.avatarToggleText, currentAvatarStyle === 'bloub' && styles.avatarToggleTextOn]}>
                          {t('Bloub')}
                        </Text>
                      </Pressable>
                    </View>
                    {(liveAvatarAsset.switchingTo || (liveAvatarAsset.waitingFor && liveAvatarAsset.waitingFor.length > 0)) ? (
                      <View testID="muse-avatar-generating-banner" style={styles.avatarGeneratingRow}>
                        <ActivityIndicator size="small" color="#2563eb" />
                        <Text style={styles.avatarGeneratingText}>
                          {t('动态形象生成中，完成后将自动同步…')}
                        </Text>
                      </View>
                    ) : null}
                    {(avatarGallery.length > 0 || Boolean(liveAvatarAsset.selectedAvatarStem)) ? (
                      <View testID="muse-avatar-gallery">
                        <Text style={styles.avatarGalleryHeader}>{t('账号头像库')}</Text>
                        <ScrollView
                          horizontal
                          showsHorizontalScrollIndicator={false}
                          contentContainerStyle={styles.avatarGalleryRow}
                        >
                          <Pressable
                            testID="muse-avatar-option-default"
                            disabled={avatarSelectingStem !== null}
                            onPress={() => {
                              if (!accountId || avatarSelectingStem !== null) return;
                              void Haptics.selectionAsync?.().catch(() => undefined);
                              setAvatarSelectingStem('');
                              setAvatarSyncNote('');
                              void selectMuseLiveAvatarStem(accountId, '')
                                .then(() => {
                                  if (typeof updateBot === 'function' && currentAvatarStyle !== 'muse-live') {
                                    void updateBot(bot.id, { avatarStyle: 'muse-live' });
                                  }
                                  return listMuseAccountAvatars(accountId).catch(() => null);
                                })
                                .then((gallery) => {
                                  if (gallery) setAvatarGallery(gallery.items || []);
                                  setAvatarSyncNote(t('已恢复默认 Muse 形象'));
                                })
                                .catch(() => setAvatarSyncNote(t('切换失败，请稍后重试')))
                                .finally(() => setAvatarSelectingStem(null));
                            }}
                            style={({ pressed }) => [
                              styles.avatarGalleryChip,
                              !liveAvatarAsset.selectedAvatarStem && styles.avatarGalleryChipOn,
                              pressed && styles.pressed,
                            ]}
                          >
                            <Text
                              style={[
                                styles.avatarGalleryLabel,
                                !liveAvatarAsset.selectedAvatarStem && styles.avatarGalleryLabelOn,
                              ]}
                              numberOfLines={1}
                            >
                              {t('Muse 形象')}
                            </Text>
                          </Pressable>
                          {avatarGallery.map((item) => {
                            const selected = liveAvatarAsset.selectedAvatarStem
                              ? liveAvatarAsset.selectedAvatarStem === item.stem
                              : Boolean(item.isSelected || item.isActive);
                            return (
                              <Pressable
                                key={item.stem}
                                testID={`muse-avatar-option-${item.stem}`}
                                disabled={avatarSelectingStem !== null}
                                onPress={() => {
                                  if (!accountId || avatarSelectingStem !== null) return;
                                  void Haptics.selectionAsync?.().catch(() => undefined);
                                  setAvatarSelectingStem(item.stem);
                                  setAvatarSyncNote('');
                                  void selectMuseLiveAvatarStem(accountId, item.stem)
                                    .then(() => {
                                      if (typeof updateBot === 'function' && currentAvatarStyle !== 'muse-live') {
                                        void updateBot(bot.id, { avatarStyle: 'muse-live' });
                                      }
                                      return listMuseAccountAvatars(accountId).catch(() => null);
                                    })
                                    .then((gallery) => {
                                      if (gallery) setAvatarGallery(gallery.items || []);
                                      setAvatarSyncNote(t('已切换为所选 Muse 形象'));
                                    })
                                    .catch(() => setAvatarSyncNote(t('切换失败，请稍后重试')))
                                    .finally(() => setAvatarSelectingStem(null));
                                }}
                                style={({ pressed }) => [
                                  styles.avatarGalleryChip,
                                  selected && styles.avatarGalleryChipOn,
                                  pressed && styles.pressed,
                                ]}
                              >
                                {item.imageUri ? (
                                  <Image source={{ uri: item.imageUri }} style={styles.avatarGalleryThumb} />
                                ) : (
                                  <View style={styles.avatarGalleryFallback}>
                                    <SparklesIcon size={11} color="#2563eb" />
                                  </View>
                                )}
                                <Text
                                  style={[styles.avatarGalleryLabel, selected && styles.avatarGalleryLabelOn]}
                                  numberOfLines={1}
                                >
                                  {item.label}
                                </Text>
                                {item.hasVideo ? (
                                  <View style={styles.avatarVideoTag}>
                                    <Text style={styles.avatarVideoTagText}>{t('动态视频')}</Text>
                                  </View>
                                ) : null}
                              </Pressable>
                            );
                          })}
                        </ScrollView>
                      </View>
                    ) : null}
                    <View style={styles.avatarActionRow}>
                      <Pressable
                        testID="muse-sync-avatar-btn"
                        disabled={avatarSyncing || !accountId}
                        onPress={() => {
                          if (!accountId || avatarSyncing) return;
                          void Haptics.selectionAsync?.().catch(() => undefined);
                          setAvatarSyncing(true);
                          setAvatarSyncNote('');
                          void Promise.all([
                            refreshMuseLiveAvatarAsset(accountId),
                            listMuseAccountAvatars(accountId).catch(() => null),
                          ])
                            .then(([res, gallery]) => {
                              if (gallery) setAvatarGallery(gallery.items || []);
                              if (typeof updateBot === 'function' && currentAvatarStyle !== 'muse-live') {
                                void updateBot(bot.id, { avatarStyle: 'muse-live' });
                              }
                              const generating = Boolean(res.switchingTo || (res.waitingFor && res.waitingFor.length > 0));
                              setAvatarSyncNote(
                                generating
                                  ? t('动态形象生成中，完成后将自动同步…')
                                  : (res.hasCustomAvatar ? t('已同步最新 Muse 形象') : t('已刷新官方 Muse 形象')),
                              );
                            })
                            .catch(() => {
                              setAvatarSyncNote(t('同步失败，请稍后重试'));
                            })
                            .finally(() => {
                              setAvatarSyncing(false);
                            });
                        }}
                        style={({ pressed }) => [styles.avatarActionBtn, pressed && styles.pressed, avatarSyncing && { opacity: 0.6 }]}
                      >
                        {avatarSyncing ? (
                          <ActivityIndicator size="small" color="#2563eb" />
                        ) : (
                          <RefreshIcon size={13} color="#2563eb" />
                        )}
                        <Text style={styles.avatarActionPrimaryText}>
                          {t('同步最新形象')}
                        </Text>
                      </Pressable>
                      <Pressable
                        testID="muse-redesign-avatar-btn"
                        onPress={() => {
                          void Haptics.selectionAsync?.().catch(() => undefined);
                          onClose();
                          onSendPrompt(t('请帮我重新设计一个新的 Muse 卡通形象，并更新为你的默认头像形象（包含动态形象）；设计完成后告诉我。'));
                        }}
                        style={({ pressed }) => [styles.avatarActionBtn, styles.avatarActionSecondaryBtn, pressed && styles.pressed]}
                      >
                        <SparklesIcon size={13} color={C.text} />
                        <Text style={styles.avatarActionSecondaryText}>
                          {t('对话重新设计')}
                        </Text>
                      </Pressable>
                    </View>
                    {avatarSyncNote ? (
                      <Text testID="muse-sync-avatar-note" style={[styles.itemSub, { marginTop: 2 }]}>
                        {avatarSyncNote}
                      </Text>
                    ) : null}
                  </View>
                  );
                })() : null}

                <View style={styles.quickGrid}>
                  <Pressable
                    onPress={() => {
                      onClose();
                      onStartCall();
                    }}
                    style={({ pressed }) => [styles.quickActionCard, { borderColor: '#10b98130' }, pressed && styles.pressed]}
                  >
                    <View style={[styles.quickActionIconBox, { backgroundColor: '#10b98118' }]}>
                      <PhoneIcon size={17} color="#10b981" />
                    </View>
                    <Text style={styles.quickActionTitle}>{t('实时语音通话')}</Text>
                    <Text style={styles.quickActionSub}>{t('官方原声')}</Text>
                  </Pressable>
                  {onOpenComputer ? (
                    <Pressable
                      onPress={() => {
                        onClose();
                        onOpenComputer();
                      }}
                      style={({ pressed }) => [styles.quickActionCard, { borderColor: '#2563eb30' }, pressed && styles.pressed]}
                    >
                      <View style={[styles.quickActionIconBox, { backgroundColor: '#2563eb18' }]}>
                        <MonitorIcon size={17} color="#2563eb" />
                      </View>
                      <Text style={styles.quickActionTitle}>{t('云端浏览器')}</Text>
                      <Text style={styles.quickActionSub}>{t('实时画面')}</Text>
                    </Pressable>
                  ) : null}
                  {onOpenPhonePilot ? (
                    <Pressable
                      testID="muse-workspace-phone-pilot"
                      onPress={() => {
                        onClose();
                        onOpenPhonePilot();
                      }}
                      style={({ pressed }) => [styles.quickActionCard, { borderColor: '#f59e0b35' }, pressed && styles.pressed]}
                    >
                      <View style={[styles.quickActionIconBox, { backgroundColor: '#f59e0b18' }]}>
                        <ShieldIcon size={17} color="#d97706" />
                      </View>
                      <Text style={styles.quickActionTitle}>{t('手机操控')}</Text>
                      <Text style={styles.quickActionSub}>{t('跨 App 接管')}</Text>
                    </Pressable>
                  ) : null}
                  {onOpenAutomations ? (
                    <Pressable
                      onPress={() => {
                        onClose();
                        onOpenAutomations();
                      }}
                      style={({ pressed }) => [styles.quickActionCard, { borderColor: '#8b5cf630' }, pressed && styles.pressed]}
                    >
                      <View style={[styles.quickActionIconBox, { backgroundColor: '#8b5cf618' }]}>
                        <ExportIcon size={17} color="#8b5cf6" />
                      </View>
                      <Text style={styles.quickActionTitle}>{t('自动化')}</Text>
                      <Text style={styles.quickActionSub}>{t('定时执行')}</Text>
                    </Pressable>
                  ) : null}
                </View>

                <MusePersonaPanel accountId={accountId} initialExpanded={personaExpanded} />

                <View style={styles.detailCard}>
                  <View style={styles.summaryTop}>
                    <Text style={styles.sectionLabel}>{t('云端主机与额度详情')}</Text>
                    <View style={{ flexDirection: 'row', gap: 6 }}>
                      <Pressable
                        disabled={pingingVm}
                        onPress={() => {
                          setPingingVm(true);
                          setVmNotice('');
                          void pingMuseConnection(accountId, 'visible')
                            .then(ok => {
                              setVmNotice(ok ? t('网关连通正常。') : t('网关探测未通，请检查代理或唤醒主机。'));
                            })
                            .catch(() => setVmNotice(t('网关探测异常。')))
                            .finally(() => setPingingVm(false));
                        }}
                        style={({ pressed }) => [styles.smallPillBtn, pressed && styles.pressed]}
                      >
                        <Text style={styles.smallPillText}>{pingingVm ? t('检测中…') : t('测连通性')}</Text>
                      </Pressable>
                      <Pressable
                        disabled={wakingVm}
                        onPress={() => {
                          setWakingVm(true);
                          setVmNotice('');
                          void wakeMuseVm(accountId)
                            .then(ok => {
                              setVmNotice(ok ? t('已发送主机唤醒请求。') : t('唤醒请求未成功，请检查网络或代理。'));
                              return loadOverview();
                            })
                            .catch(err => setVmNotice(err instanceof Error ? err.message : t('唤醒主机失败，请检查网络或代理。')))
                            .finally(() => setWakingVm(false));
                        }}
                        style={({ pressed }) => [styles.smallPillBtn, pressed && styles.pressed]}
                      >
                        <Text style={styles.smallPillText}>{wakingVm ? t('唤醒中…') : t('唤醒主机')}</Text>
                      </Pressable>
                    </View>
                  </View>
                  <View style={styles.kvList}>
                    {overview?.identity?.name ? (
                      <View style={styles.kvRow}>
                        <Text style={styles.kvKey}>{t('身份名称')}</Text>
                        <Text numberOfLines={1} style={styles.kvVal}>
                          {overview.identity.emoji ? `${overview.identity.emoji} ` : ''}{overview.identity.name}
                        </Text>
                      </View>
                    ) : null}
                    <View style={styles.kvRow}>
                      <Text style={styles.kvKey}>{t('主机类型')}</Text>
                      <Text numberOfLines={1} style={styles.kvVal}>{vmTypeLabel}</Text>
                    </View>
                    {overview?.vmState ? (
                      <View style={styles.kvRow}>
                        <Text style={styles.kvKey}>{t('状态')}</Text>
                        <View style={styles.kvStatusWrap}>
                          <View style={[styles.vmDot, { backgroundColor: '#10b981' }]} />
                          <Text numberOfLines={1} style={styles.kvVal}>{overview.vmState}</Text>
                        </View>
                      </View>
                    ) : null}
                    {overview?.vmId ? (
                      <View style={styles.kvRow}>
                        <Text style={styles.kvKey}>VM ID</Text>
                        <Text numberOfLines={1} style={styles.kvMono}>{overview.vmId}</Text>
                      </View>
                    ) : null}
                    {overview?.endpointHost ? (
                      <View style={styles.kvRow}>
                        <Text style={styles.kvKey}>{t('节点')}</Text>
                        <Text numberOfLines={1} style={styles.kvMono}>{overview.endpointHost}</Text>
                      </View>
                    ) : null}
                    {quotaText ? (
                      <View style={styles.kvRow}>
                        <Text style={styles.kvKey}>{t('当前额度')}</Text>
                        <Text numberOfLines={1} style={styles.kvVal}>{quotaText}</Text>
                      </View>
                    ) : null}
                    {pairedDevices.length > 0 ? (
                      <View style={styles.kvRow}>
                        <Text style={styles.kvKey}>{t('已配对设备')}</Text>
                        <Text numberOfLines={1} style={styles.kvVal}>
                          {t('{0} 台设备', { '0': String(pairedDevices.length) })}
                        </Text>
                      </View>
                    ) : null}
                    {overview?.emailMailbox?.address ? (
                      <View style={styles.kvRow}>
                        <Text style={styles.kvKey}>{t('Muse 邮箱')}</Text>
                        <Text numberOfLines={1} style={styles.kvMono}>
                          {overview.emailMailbox.address}
                          {typeof overview.emailMailbox.unreadCount === 'number' && overview.emailMailbox.unreadCount > 0
                            ? ` (${overview.emailMailbox.unreadCount})`
                            : ''}
                        </Text>
                      </View>
                    ) : null}
                    {overview?.recoveryStorage?.status ? (
                      <View style={styles.kvRow}>
                        <Text style={styles.kvKey}>{t('恢复存储')}</Text>
                        <Text numberOfLines={1} style={styles.kvVal}>
                          {[overview.recoveryStorage.status, overview.recoveryStorage.detail].filter(Boolean).join(' · ')}
                        </Text>
                      </View>
                    ) : null}
                  </View>
                  {(quota as Record<string, any> | undefined)?.statusSubtitle ? (
                    <Text style={styles.itemSub}>{String((quota as Record<string, any>).statusSubtitle)}</Text>
                  ) : null}
                  {vmNotice ? <Text style={styles.detailLine}>{vmNotice}</Text> : null}
                </View>

                <View style={styles.detailCard} testID="muse-voice-picker-card">
                  <View style={styles.summaryTop}>
                    <Text style={styles.sectionLabel}>{t('Muse 官方通话音色')}</Text>
                    <Pressable
                      testID="muse-voice-preview-btn"
                      onPress={() => {
                        if (voicePreviewing) {
                          setVoicePreviewing(false);
                          void stopReplySpeech().catch(() => undefined);
                          return;
                        }
                        setVoiceError('');
                        setVoicePreviewing(true);
                        speakCallReply(
                          voiceSampleLine || t('你好，我是 Muse，很高兴用这个声音陪你交流。'),
                          {
                            onDone: () => setVoicePreviewing(false),
                            onStopped: () => setVoicePreviewing(false),
                            onError: () => {
                              setVoicePreviewing(false);
                              setVoiceError(t('云端音色试听暂不可用，请稍后重试。'));
                            },
                          },
                          { loudspeaker: true, accountId, voiceId: activeVoiceId || undefined, allowLocalFallback: false },
                        );
                      }}
                      style={({ pressed }) => [styles.smallPillBtn, pressed && styles.pressed]}
                    >
                      <Text style={styles.smallPillText}>{voicePreviewing ? t('停止试听') : t('试听音色')}</Text>
                    </Pressable>
                  </View>
                  {voicesLoading && voices.length === 0 ? (
                    <Text style={styles.itemSub}>{t('正在加载可用音色…')}</Text>
                  ) : voices.length === 0 ? (
                    <Text style={styles.itemSub}>
                      {activeVoiceId ? `${t('当前音色 ID')}：${activeVoiceId}` : t('打开官方音色目录中，稍后可刷新重试。')}
                    </Text>
                  ) : (
                    <>
                      <View style={styles.chipWrap}>
                        {(showAllVoices ? voices : voices.slice(0, 12)).map(v => {
                          const selected = v.id === activeVoiceId;
                          const isBusy = voiceBusyId === v.id;
                          return (
                            <Pressable
                              key={v.id}
                              disabled={Boolean(voiceBusyId)}
                              onPress={() => {
                                setVoiceBusyId(v.id);
                                setVoiceError('');
                                void setMuseActiveVoice(accountId, v.id)
                                  .then(() => setActiveVoiceId(v.id))
                                  .catch(err => setVoiceError(err instanceof Error ? err.message : t('切换音色失败，请稍后重试。')))
                                  .finally(() => setVoiceBusyId(''));
                              }}
                              style={({ pressed }) => [
                                styles.voiceChip,
                                selected && styles.voiceChipOn,
                                isBusy && { opacity: 0.6 },
                                pressed && styles.pressed,
                              ]}
                            >
                              {selected ? <CheckIcon size={11} color="#2563eb" /> : null}
                              <Text numberOfLines={1} style={[styles.voiceChipText, selected && styles.voiceChipTextOn]}>
                                {v.name}{v.accent ? ` · ${v.accent}` : ''}
                              </Text>
                            </Pressable>
                          );
                        })}
                      </View>
                      {voices.length > 12 ? (
                        <Pressable
                          onPress={() => setShowAllVoices(v => !v)}
                          style={({ pressed }) => [styles.showMoreToggleBtn, pressed && styles.pressed]}
                        >
                          <Text style={styles.showMoreToggleText}>
                            {showAllVoices ? t('收起') : t('展开全部 ({0})', { '0': String(voices.length) })}
                          </Text>
                        </Pressable>
                      ) : null}
                    </>
                  )}
                  {voiceProfiles.length > 0 ? (
                    <View style={{ gap: 6, marginTop: 6 }}>
                      <Text style={styles.itemSub}>{t('通话管线模式')}</Text>
                      <View style={styles.chipWrap}>
                        {voiceProfiles.map(prof => {
                          const selected = prof.id === activeVoiceProfile || prof.active;
                          return (
                            <Pressable
                              key={prof.id}
                              disabled={Boolean(voiceProfileBusy)}
                              onPress={() => {
                                setVoiceProfileBusy(prof.id);
                                setVoiceError('');
                                void setMuseVoicePipelineProfile(accountId, prof.id)
                                  .then(() => setActiveVoiceProfile(prof.id))
                                  .catch(err => setVoiceError(err instanceof Error ? err.message : t('切换通话模式失败。')))
                                  .finally(() => setVoiceProfileBusy(''));
                              }}
                              style={({ pressed }) => [
                                styles.tinyBtn,
                                selected && styles.tinyBtnOn,
                                voiceProfileBusy === prof.id && { opacity: 0.55 },
                                pressed && styles.pressed,
                              ]}
                            >
                              <Text style={styles.tinyBtnText}>{prof.label}</Text>
                            </Pressable>
                          );
                        })}
                      </View>
                    </View>
                  ) : null}
                  {voiceError ? <Text style={styles.errorText}>{voiceError}</Text> : null}
                </View>

                <View style={styles.detailCard} testID="muse-brain-files-card">
                  <View style={styles.summaryTop}>
                    <Text style={styles.sectionLabel}>{t('记忆与人格设定')}</Text>
                    {!memoryUnsupported ? (
                      <Pressable
                        disabled={memoryConsolidating}
                        onPress={() => {
                          setMemoryConsolidating(true);
                          setMemoryNotice('');
                          void consolidateMuseMemory(accountId)
                            .then(() => setMemoryNotice(t('已触发记忆整理。')))
                            .catch(err => {
                              const msg = err instanceof Error ? err.message : '';
                              if (/404|405|501|not found|unsupported/i.test(msg)) {
                                setMemoryUnsupported(true);
                                setMemoryNotice('');
                              } else {
                                setMemoryNotice(msg || t('整理失败。'));
                              }
                            })
                            .finally(() => setMemoryConsolidating(false));
                        }}
                        style={({ pressed }) => [styles.smallPillBtn, pressed && styles.pressed]}
                      >
                        <Text style={styles.smallPillText}>{memoryConsolidating ? t('整理中…') : t('整理记忆')}</Text>
                      </Pressable>
                    ) : null}
                  </View>
                  <View style={{ gap: 2 }}>
                    {([
                      ['/MEMORY.md', 'MEMORY.md', t('长期记忆 MEMORY.md'), '#4f46e5'],
                      ['/IDENTITY.md', 'IDENTITY.md', t('身份配置 IDENTITY.md'), '#0891b2'],
                      ['/SOUL.md', 'SOUL.md', t('人格灵魂 SOUL.md'), '#8b5cf6'],
                      ['/AGENTS.md', 'AGENTS.md', t('行为准则 AGENTS.md'), '#10b981'],
                      ['/USER.md', 'USER.md', t('用户档案 USER.md'), '#f59e0b'],
                    ] as Array<[string, string, string, string]>).map(([pathKey, fileName, labelText, tint], idx) => (
                      <Pressable
                        key={pathKey}
                        onPress={() => void openFilePreview({ path: pathKey, name: fileName, mimeType: 'text/markdown' })}
                        style={({ pressed }) => [
                          styles.brainRow,
                          idx === 0 && styles.subItemFirst,
                          pressed && styles.pressed,
                        ]}
                      >
                        <View style={[styles.cardAccentIcon, { backgroundColor: `${tint}18` }]}>
                          <FileIcon size={14} color={tint} />
                        </View>
                        <View style={styles.itemCopy}>
                          <Text numberOfLines={1} style={styles.itemTitle}>{labelText}</Text>
                          <Text numberOfLines={1} style={styles.itemSub}>{pathKey}</Text>
                        </View>
                        <ChevronIcon size={13} color={INK.meta} />
                      </Pressable>
                    ))}
                  </View>
                  {memoryNotice ? <Text style={styles.detailLine}>{memoryNotice}</Text> : null}
                </View>

                <View style={styles.detailCard}>
                  <View style={styles.sectionTitleGroup}>
                    <Text style={styles.sectionLabel}>{t('Muse 技能与能力')}</Text>
                    <View style={styles.countPill}><Text style={styles.countPillText}>{overview?.skills.length ?? 0}</Text></View>
                  </View>
                  {overview?.skills.length ? (
                    <>
                      {(showAllSkills ? overview.skills : overview.skills.slice(0, 12)).map((sk, idx) => {
                        const isEnabled = sk.enabled !== false;
                        return (
                          <View key={sk.id} style={[styles.subItem, idx === 0 && styles.subItemFirst, { flexDirection: 'row', alignItems: 'center', gap: 8 }]}>
                            <Pressable
                              onPress={() => {
                                onClose();
                                onSendPrompt(t('请使用「{0}」技能帮我完成一项任务：', { '0': sk.name }));
                              }}
                              style={({ pressed }) => [{ flex: 1, minWidth: 0, gap: 2 }, pressed && styles.pressed]}
                            >
                              <Text numberOfLines={1} style={styles.itemTitle}>{sk.name}</Text>
                              {sk.description ? <Text numberOfLines={2} style={styles.itemSub}>{sk.description}</Text> : null}
                            </Pressable>
                            <Pressable
                              disabled={skillBusyName === sk.name}
                              onPress={() => {
                                setSkillBusyName(sk.name);
                                setSkillError('');
                                void toggleMuseSkill(accountId, sk.name, isEnabled)
                                  .then(() => loadOverview())
                                  .catch(err => setSkillError(err instanceof Error ? err.message : t('更新技能状态失败，请稍后重试。')))
                                  .finally(() => setSkillBusyName(''));
                              }}
                              style={({ pressed }) => [
                                styles.tinyBtn,
                                isEnabled && styles.tinyBtnOn,
                                skillBusyName === sk.name && { opacity: 0.55 },
                                pressed && styles.pressed,
                              ]}
                            >
                              <Text style={[styles.tinyBtnText, isEnabled && { color: '#10b981' }]}>
                                {isEnabled ? t('已启用') : t('已停用')}
                              </Text>
                            </Pressable>
                          </View>
                        );
                      })}
                      {overview.skills.length > 12 ? (
                        <Pressable
                          onPress={() => setShowAllSkills(v => !v)}
                          style={({ pressed }) => [styles.showMoreToggleBtn, pressed && styles.pressed]}
                        >
                          <Text style={styles.showMoreToggleText}>
                            {showAllSkills ? t('收起') : t('展开全部 ({0})', { '0': String(overview.skills.length) })}
                          </Text>
                        </Pressable>
                      ) : null}
                    </>
                  ) : (
                    <Text style={styles.mutedText}>{t('当前工作区暂未返回技能清单。')}</Text>
                  )}
                  {skillError ? <Text style={styles.errorText}>{skillError}</Text> : null}
                </View>

                {overview?.spaces.length ? (
                  <View style={styles.detailCard}>
                    <View style={styles.sectionTitleGroup}>
                      <Text style={styles.sectionLabel}>{t('Muse 空间')}</Text>
                      <View style={styles.countPill}><Text style={styles.countPillText}>{overview.spaces.length}</Text></View>
                    </View>
                    {renameSpaceTarget ? (
                      <View style={styles.inlineFormRow}>
                        <ImeTextInput
                          value={renameSpaceDraft}
                          onChangeText={setRenameSpaceDraft}
                          placeholder={t('输入新的空间名称…')}
                          placeholderTextColor={INK.meta}
                          style={styles.inlineInput}
                          returnKeyType="done"
                        />
                        <Pressable onPress={() => setRenameSpaceTarget(null)} style={({ pressed }) => [styles.smallPillBtn, pressed && styles.pressed]}>
                          <Text style={styles.smallPillText}>{t('取消')}</Text>
                        </Pressable>
                        <Pressable
                          disabled={!renameSpaceDraft.trim()}
                          onPress={() => {
                            if (!renameSpaceTarget || !renameSpaceDraft.trim()) return;
                            const targetId = renameSpaceTarget.id;
                            const nextName = renameSpaceDraft.trim();
                            void renameMuseSpace(accountId, targetId, nextName)
                              .then(() => {
                                setRenameSpaceTarget(null);
                                return loadOverview();
                              })
                              .catch(err => setVmNotice(err instanceof Error ? err.message : t('重命名空间失败。')));
                          }}
                          style={({ pressed }) => [styles.primaryPillBtn, !renameSpaceDraft.trim() && { opacity: 0.45 }, pressed && styles.pressed]}
                        >
                          <Text style={styles.primaryPillText}>{t('保存')}</Text>
                        </Pressable>
                      </View>
                    ) : null}
                    {overview.spaces.slice(0, 8).map((sp, idx) => {
                      const matchedSession = targets.find(trg =>
                        (sp.sessionId && trg.sessionId === sp.sessionId)
                        || trg.id === sp.id
                        || trg.name === sp.name,
                      );
                      return (
                        <View key={sp.id} style={[styles.subItem, idx === 0 && styles.subItemFirst, styles.subItemRow]}>
                          <Pressable
                            onPress={() => {
                              if (matchedSession && botId && typeof setNativeBotTarget === 'function') {
                                setTargetsBusy(true);
                                void setNativeBotTarget(botId, matchedSession.id)
                                  .then(() => onClose())
                                  .catch(err => setVmNotice(err instanceof Error ? err.message : t('无法切换账号会话。')))
                                  .finally(() => setTargetsBusy(false));
                                return;
                              }
                              onClose();
                              onSendPrompt(t('请查看 Muse 空间「{0}」里的最新内容与上下文。', { '0': sp.name }));
                            }}
                            style={({ pressed }) => [{ flex: 1, flexDirection: 'row', alignItems: 'center', minWidth: 0 }, pressed && styles.pressed]}
                          >
                            <View style={styles.itemCopy}>
                              <Text numberOfLines={1} style={styles.itemTitle}>{sp.name}</Text>
                              {(sp.description || sp.slug) ? (
                                <Text numberOfLines={1} style={styles.itemSub}>{sp.description || sp.slug}</Text>
                              ) : null}
                            </View>
                          </Pressable>
                          {matchedSession && botId && typeof setNativeBotTarget === 'function' ? (
                            <Pressable
                              onPress={() => {
                                setTargetsBusy(true);
                                void setNativeBotTarget(botId, matchedSession.id)
                                  .then(() => onClose())
                                  .catch(err => setVmNotice(err instanceof Error ? err.message : t('无法切换账号会话。')))
                                  .finally(() => setTargetsBusy(false));
                              }}
                              style={({ pressed }) => [styles.tinyBtn, pressed && styles.pressed]}
                            >
                              <Text style={styles.tinyBtnText}>{t('切换')}</Text>
                            </Pressable>
                          ) : null}
                          <Pressable
                            onPress={() => {
                              setRenameSpaceTarget({ id: sp.id, name: sp.name });
                              setRenameSpaceDraft(sp.name);
                            }}
                            style={({ pressed }) => [styles.tinyBtn, pressed && styles.pressed]}
                          >
                            <Text style={styles.tinyBtnText}>{t('重命名')}</Text>
                          </Pressable>
                        </View>
                      );
                    })}
                  </View>
                ) : null}

                {sharedAgents.length > 0 ? (
                  <View style={styles.detailCard}>
                    <View style={styles.sectionTitleGroup}>
                      <Text style={styles.sectionLabel}>{t('共享智能体')}</Text>
                      <View style={styles.countPill}><Text style={styles.countPillText}>{sharedAgents.length}</Text></View>
                    </View>
                    {sharedAgents.slice(0, 8).map((ag, idx) => (
                      <Pressable
                        key={ag.id}
                        onPress={() => {
                          onClose();
                          onSendPrompt(t('请协作调用共享智能体「{0}」来协助当前任务。', { '0': ag.name }));
                        }}
                        style={({ pressed }) => [styles.subItem, idx === 0 && styles.subItemFirst, styles.subItemRow, pressed && styles.pressed]}
                      >
                        <View style={styles.itemCopy}>
                          <Text numberOfLines={1} style={styles.itemTitle}>{ag.name}{ag.owner ? ` · ${ag.owner}` : ''}</Text>
                          {ag.description ? <Text numberOfLines={2} style={styles.itemSub}>{ag.description}</Text> : null}
                        </View>
                        <ChevronIcon size={13} color={INK.meta} />
                      </Pressable>
                    ))}
                  </View>
                ) : null}

                {podcasts.length > 0 ? (
                  <View style={styles.detailCard}>
                    <View style={styles.sectionTitleGroup}>
                      <Text style={styles.sectionLabel}>{t('Muse 播客')}</Text>
                      <View style={styles.countPill}><Text style={styles.countPillText}>{podcasts.length}</Text></View>
                    </View>
                    {podcasts.slice(0, 8).map((ep, idx) => (
                      <Pressable
                        key={ep.id}
                        onPress={() => {
                          onClose();
                          onSendPrompt(t('请总结这一期 Muse 播客的核心要点：「{0}」', { '0': ep.title }));
                        }}
                        style={({ pressed }) => [styles.subItem, idx === 0 && styles.subItemFirst, styles.subItemRow, pressed && styles.pressed]}
                      >
                        <View style={styles.itemCopy}>
                          <Text numberOfLines={1} style={styles.itemTitle}>{ep.title}</Text>
                          {ep.summary || ep.feedName ? (
                            <Text numberOfLines={2} style={styles.itemSub}>
                              {[ep.feedName, ep.summary].filter(Boolean).join(' · ')}
                            </Text>
                          ) : null}
                        </View>
                        <ChevronIcon size={13} color={INK.meta} />
                      </Pressable>
                    ))}
                  </View>
                ) : null}
              </>
            ) : null}
          </ScrollView>
        )}
        {connectorAuthOverlay ? (
          <MuseConnectorAuthOverlay
            accountId={accountId}
            connector={connectorAuthOverlay.connector}
            url={connectorAuthOverlay.url}
            mode={connectorAuthOverlay.mode}
            sessionId={sessionId}
            hintText={connectorAuthOverlay.hintText}
            onClose={() => {
              const targetId = connectorAuthOverlay.connector.id;
              setConnectorAuthOverlay(null);
              void getMuseConnectorDetail(accountId, targetId, sessionId).catch(() => null).finally(() => void loadPermissions());
            }}
            onConnected={() => {
              const targetId = connectorAuthOverlay.connector.id;
              setConnectorAuthOverlay(null);
              void getMuseConnectorDetail(accountId, targetId, sessionId).catch(() => null).finally(() => void loadPermissions());
            }}
          />
        ) : null}
      </View>
    </Sheet>
  );
}

const useStyles = themedStyles(({ C, INK, T }) => ({
  container: { paddingHorizontal: 16, paddingTop: T.space.xs, paddingBottom: T.space.md, gap: 10 },
  headerCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 16,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.line,
    shadowColor: '#000',
    shadowOpacity: 0.05,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
  },
  avatarHalo: {
    padding: 2,
    borderRadius: 99,
    borderWidth: 1.5,
    borderColor: 'transparent',
  },
  avatarHaloOnline: {
    borderColor: '#10b98140',
  },
  headerCopy: { flex: 1, minWidth: 0, gap: 2 },
  headerTitleRow: { flexDirection: 'row', alignItems: 'center', gap: T.space.sm, minWidth: 0 },
  headerMetaRow: { flexDirection: 'row', alignItems: 'center', gap: 6, minWidth: 0 },
  quotaCompactText: { fontSize: 11, fontWeight: '700', fontVariant: ['tabular-nums'] },
  title: { color: C.text, fontSize: T.type.title, fontWeight: '700', flex: 1, minWidth: 0 },
  sub: { color: INK.quiet, fontSize: T.type.caption, flex: 1, minWidth: 0 },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 0 },
  iconBtn: {
    width: 31,
    height: 31,
    borderRadius: 15.5,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.line,
  },
  vmDot: { width: 6, height: 6, borderRadius: 3 },
  quotaRow: { flexDirection: 'row', alignItems: 'center', gap: 5, width: 78, flexShrink: 0 },
  searchBarCollapsed: { display: 'none' },
  primaryNavRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: 4,
    padding: 4,
    borderRadius: 15,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.hairline,
  },
  primaryNavPill: {
    flex: 1,
    minWidth: 0,
    overflow: 'hidden',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    paddingHorizontal: 3,
    paddingVertical: 7,
    borderRadius: 11,
    backgroundColor: 'transparent',
    borderWidth: 1,
    borderColor: 'transparent',
  },
  primaryNavTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    maxWidth: '100%',
  },
  primaryNavPillActive: {
    backgroundColor: C.paper,
    borderColor: C.paper,
    shadowColor: '#000',
    shadowOpacity: 0.12,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
  },
  primaryNavPillAlert: {
    borderColor: '#f59e0b55',
    backgroundColor: '#f59e0b12',
  },
  primaryNavText: { color: C.text, fontSize: 11, fontWeight: '600', textAlign: 'center' },
  primaryNavTextActive: { color: INK.onPaper, fontWeight: '700' },
  primaryNavCount: { color: INK.quiet, fontSize: 10, fontWeight: '700', fontVariant: ['tabular-nums'] },
  primaryNavCountActive: { color: INK.onPaper, opacity: 0.9 },
  hubAlertDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: '#f59e0b' },
  subpageHeaderBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingVertical: 2,
  },
  subpageBackBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: C.field,
  },
  subpageBackText: { color: C.text, fontSize: 12.5, fontWeight: '600' },
  subpageTitleWrap: { flex: 1, alignItems: 'center' },
  subpageTitle: { color: C.text, fontSize: 14, fontWeight: '700' },
  subpageHomeBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: C.field,
  },
  subpageHomeText: { color: C.text2, fontSize: 12, fontWeight: '600' },
  hubSectionLabel: {
    color: INK.label,
    fontSize: 11.5,
    fontWeight: '700',
    paddingHorizontal: 4,
    paddingTop: 4,
  },
  hubCard: {
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.hairline,
  },
  hubRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    paddingHorizontal: 13,
    paddingVertical: 11,
  },
  hubRowLine: { borderTopWidth: 1, borderTopColor: C.hairline },
  hubIconWrap: {
    width: 34,
    height: 34,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hubRowTitle: { color: C.text, fontSize: 14, fontWeight: '700' },
  hubRowDesc: { color: INK.quiet, fontSize: 12 },
  hiddenTabRefs: { display: 'none' },
  summaryTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: T.space.md },
  bodyScroll: { flexGrow: 0 },
  bodyContent: { gap: T.space.md, paddingBottom: T.space.xxl },
  emptyCard: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 26,
    paddingHorizontal: 18,
    borderRadius: T.radius.sheetCard,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.hairline,
    gap: T.space.lg,
  },
  emptyIconRing: {
    width: 46,
    height: 46,
    borderRadius: 23,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyInlineCard: {
    paddingVertical: 14,
    paddingHorizontal: 14,
    borderRadius: 13,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.hairline,
    alignItems: 'center',
  },
  mutedText: { color: INK.quiet, fontSize: 12.5, textAlign: 'center', lineHeight: 18 },
  errorText: { color: C.red, fontSize: T.type.bodySm, lineHeight: 17 },
  errorCard: {},
  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: T.space.lg,
    paddingHorizontal: 13,
    paddingVertical: 12,
    borderRadius: 16,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.line,
    shadowColor: '#000',
    shadowOpacity: 0.04,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 2 },
  },
  itemRowActive: { borderColor: '#10b98166', backgroundColor: '#10b9810c' },
  itemIcon: {
    width: 36,
    height: 36,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.field,
  },
  itemCopy: { flex: 1, minWidth: 0, gap: 2 },
  itemTitle: { color: C.text, fontSize: 13.5, fontWeight: '600' },
  itemSub: { color: INK.quiet, fontSize: 11 },
  kindBadge: { paddingHorizontal: 7, paddingVertical: 3, borderRadius: 99, backgroundColor: C.field },
  kindBadgeText: { color: INK.quiet, fontSize: 10.5, fontWeight: '600' },
  currentSessionPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 7,
    paddingVertical: 2.5,
    borderRadius: 99,
    backgroundColor: '#10b98118',
  },
  currentSessionPillText: { color: '#10b981', fontSize: 10, fontWeight: '700' },
  currentSessionBadge: {
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#10b98118',
  },
  pathBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: 12,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.hairline,
  },
  pathBackBtn: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.field,
  },
  breadcrumbRow: { flexDirection: 'row', alignItems: 'center', gap: 2, paddingRight: 4 },
  breadcrumbSegWrap: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  breadcrumbSep: { color: INK.meta, fontSize: 11, paddingHorizontal: 1 },
  breadcrumbChip: {
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 8,
  },
  breadcrumbChipActive: { backgroundColor: C.field },
  breadcrumbText: { color: INK.quiet, fontSize: 11.5, fontWeight: '500' },
  breadcrumbTextActive: { color: C.text, fontWeight: '700' },
  filesToolbarRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  quickDirs: { flexDirection: 'row', gap: 6, paddingRight: 4 },
  quickDirChip: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 99,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.hairline,
  },
  quickDirChipActive: { borderColor: C.blue, backgroundColor: C.selected },
  quickDirText: { color: INK.quiet, fontSize: 11, fontWeight: '500' },
  quickDirTextActive: { color: C.blue, fontWeight: '700' },
  sectionBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 2 },
  sectionTitleGroup: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  sectionLabel: { color: INK.quiet, fontSize: 12, fontWeight: '700' },
  countPill: {
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 99,
    backgroundColor: C.field,
  },
  countPillText: { color: INK.quiet, fontSize: 10, fontWeight: '700', fontVariant: ['tabular-nums'] },
  smallPillBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 99,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.line,
  },
  smallPillText: { color: C.text, fontSize: 11.5, fontWeight: '600' },
  approvePillBtn: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 99,
    backgroundColor: '#10b981',
  },
  approvePillText: { color: '#ffffff', fontSize: 12, fontWeight: '700' },
  denyPillBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 99,
    backgroundColor: '#dc262612',
    borderWidth: 1,
    borderColor: '#dc262630',
  },
  deletePillText: { color: C.red, fontSize: 10.5, fontWeight: '600' },
  taskCard: {
    padding: 13,
    borderRadius: 15,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.hairline,
    gap: 8,
    shadowColor: '#0f172a',
    shadowOpacity: 0.03,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
  },
  approvalCard: {
    padding: 12,
    borderRadius: 14,
    backgroundColor: '#f59e0b0c',
    borderWidth: 1,
    borderColor: '#f59e0b44',
    gap: 8,
  },
  cardHeaderRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  cardAccentIcon: {
    width: 28,
    height: 28,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  promptBox: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: C.field,
  },
  taskPrompt: { color: C.text2, fontSize: 11.5, lineHeight: 16 },
  taskBtns: { flexDirection: 'row', alignItems: 'center', gap: 8, justifyContent: 'flex-end' },
  quickGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  quickActionCard: {
    flex: 1,
    minWidth: '30%',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingVertical: 12,
    paddingHorizontal: 8,
    borderRadius: 15,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.hairline,
    shadowColor: '#0f172a',
    shadowOpacity: 0.03,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
  },
  quickActionIconBox: {
    width: 36,
    height: 36,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 2,
  },
  quickActionTitle: { color: C.text, fontSize: 12, fontWeight: '700', textAlign: 'center' },
  quickActionSub: { color: INK.quiet, fontSize: 10.5, textAlign: 'center' },
  detailCard: {
    padding: 13,
    borderRadius: 15,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.hairline,
    gap: 8,
    shadowColor: '#0f172a',
    shadowOpacity: 0.03,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
  },
  kvList: { marginTop: 2 },
  kvRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingVertical: 6,
    borderTopWidth: 1,
    borderTopColor: C.hairline,
  },
  kvKey: { color: INK.quiet, fontSize: 11.5 },
  kvVal: { color: C.text, fontSize: 12, fontWeight: '600', flexShrink: 1, textAlign: 'right' },
  kvMono: { color: C.text2, fontSize: 11, fontFamily: 'Menlo', flexShrink: 1, textAlign: 'right' },
  kvStatusWrap: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  detailLine: { color: C.text2, fontSize: 12, lineHeight: 17 },
  subItem: { paddingTop: 7, borderTopWidth: 1, borderTopColor: C.hairline, gap: 2 },
  subItemFirst: { paddingTop: 0, borderTopWidth: 0 },
  subItemRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  brainRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 7,
    borderTopWidth: 1,
    borderTopColor: C.hairline,
  },
  readerBox: { gap: 8 },
  readerHeaderCard: {
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 12,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.hairline,
    gap: 4,
  },
  readerHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  readerBackBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 99,
    backgroundColor: C.field,
  },
  readerBackText: { color: C.text, fontSize: 12, fontWeight: '600' },
  readerTitle: { flex: 1, color: C.text, fontSize: 13, fontWeight: '700' },
  readerPath: { color: INK.meta, fontSize: 11, fontFamily: 'Menlo', paddingLeft: 2 },
  readerScroll: {
    flex: 1,
    borderRadius: 13,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.hairline,
  },
  readerScrollBody: { padding: 12 },
  readerCode: { color: C.text, fontSize: 11.5, lineHeight: 17, fontFamily: 'Menlo' },
  readerActions: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 2 },
  actionBtn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 99,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.line,
  },
  actionBtnText: { color: C.text, fontSize: 12, fontWeight: '600' },
  primaryPillBtn: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 99,
    backgroundColor: C.paper,
  },
  primaryPillText: { color: INK.onPaper, fontSize: 12, fontWeight: '600' },
  avatarSegmentedTrack: {
    flexDirection: 'row',
    gap: 3,
    padding: 3,
    borderRadius: 12,
    backgroundColor: C.field,
  },
  avatarToggleBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingVertical: 7,
    paddingHorizontal: 6,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  avatarToggleBtnOn: { backgroundColor: C.cardRaised, borderColor: '#2563eb55' },
  avatarToggleText: { color: INK.quiet, fontSize: 11, fontWeight: '500' },
  avatarToggleTextOn: { color: '#2563eb', fontWeight: '700' },
  avatarActionRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 },
  avatarActionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 7.5,
    paddingHorizontal: 10,
    borderRadius: 10,
    backgroundColor: '#2563eb14',
    borderWidth: 1,
    borderColor: '#2563eb33',
  },
  avatarActionSecondaryBtn: {
    backgroundColor: C.field,
    borderColor: C.hairline,
  },
  avatarActionPrimaryText: { color: '#2563eb', fontSize: 11.5, fontWeight: '600' },
  avatarActionSecondaryText: { color: C.text, fontSize: 11.5, fontWeight: '600' },
  avatarGeneratingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: '#2563eb12',
  },
  avatarGeneratingText: { color: '#2563eb', fontSize: 11.5, fontWeight: '600', flex: 1 },
  avatarGalleryHeader: { color: INK.quiet, fontSize: 11, fontWeight: '600', marginTop: 8, marginBottom: 4 },
  avatarGalleryRow: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingBottom: 2 },
  avatarGalleryChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 5,
    paddingHorizontal: 9,
    borderRadius: 999,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.hairline,
    maxWidth: 170,
  },
  avatarGalleryChipOn: {
    backgroundColor: '#2563eb16',
    borderColor: '#2563eb',
  },
  avatarGalleryThumb: { width: 20, height: 20, borderRadius: 10, backgroundColor: C.card },
  avatarGalleryFallback: {
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#2563eb18',
  },
  avatarGalleryLabel: { color: C.text, fontSize: 11.5, fontWeight: '500', flexShrink: 1 },
  avatarGalleryLabelOn: { color: '#2563eb', fontWeight: '700' },
  avatarVideoTag: {
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 999,
    backgroundColor: '#2563eb20',
  },
  avatarVideoTagText: { color: '#2563eb', fontSize: 9.5, fontWeight: '700' },
  primarySessionBadge: {
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 999,
    backgroundColor: '#2563eb1e',
  },
  primarySessionBadgeText: { color: '#2563eb', fontSize: 10, fontWeight: '700' },
  pinnedSessionBadge: {
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 99,
    backgroundColor: '#16a34a1a',
  },
  pinnedSessionBadgeText: { color: '#16a34a', fontSize: 10, fontWeight: '700' },
  searchBarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 13,
    paddingVertical: 7.5,
    borderRadius: 16,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.hairline,
  },
  searchBarFocused: { borderColor: C.blue },
  searchInput: {
    flex: 1,
    color: C.text,
    fontSize: 12.5,
    paddingVertical: 2,
  },
  searchClearBtn: {
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.cardRaised,
  },
  searchGoBtn: {
    paddingHorizontal: 10,
    paddingVertical: 4.5,
    borderRadius: 99,
    backgroundColor: C.paper,
  },
  searchGoText: { color: INK.onPaper, fontSize: 11, fontWeight: '700' },
  inlineFormRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    padding: 8,
    borderRadius: 12,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.hairline,
  },
  inlineInput: {
    flex: 1,
    color: C.text,
    fontSize: 12.5,
    paddingVertical: 4,
    paddingHorizontal: 6,
  },
  tinyBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 99,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.hairline,
  },
  tinyDeleteBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 99,
    backgroundColor: '#dc262612',
    borderWidth: 1,
    borderColor: '#dc262630',
  },
  tinyBtnOn: { borderColor: '#10b98166', backgroundColor: '#10b98114' },
  tinyBtnText: { color: INK.quiet, fontSize: 10.5, fontWeight: '600' },
  editorInput: {
    flex: 1,
    padding: 12,
    borderRadius: 12,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.line,
    color: C.text,
    fontSize: 12,
    lineHeight: 18,
    fontFamily: 'Menlo',
  },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  voiceChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 99,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.hairline,
    maxWidth: '48%',
  },
  voiceChipOn: { backgroundColor: '#2563eb16', borderColor: '#2563eb' },
  voiceChipText: { color: C.text, fontSize: 11.5, fontWeight: '500', flexShrink: 1 },
  voiceChipTextOn: { color: '#2563eb', fontWeight: '700' },
  showMoreToggleBtn: {
    alignSelf: 'flex-start',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 99,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.hairline,
    marginTop: 2,
  },
  showMoreToggleText: { color: C.blue, fontSize: 11, fontWeight: '600' },
  pressed: { opacity: 0.72 },
}));
