import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  FlatList,
  Image,
  Keyboard,
  KeyboardAvoidingView,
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
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollViewInstance,
} from 'react-native';
import { useIsFocused, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import {
  chatProject,
  cleanCodexDisplayText,
  runningSessionProject,
  type CodexChat,
  type CodexChatMessage,
  type CodexFileChange,
  type CodexToolStep,
  type CreateDesktopHiveRoomInput,
  type DesktopHiveRoom,
  type DesktopHiveRoomSummary,
  type HivePermissionMode,
  type HiveReasoningEffort,
  type HiveRoomMember,
  type HiveRunningSession,
  type HiveWorkspace,
  type HostAgentInfo,
  type SecondLookResult,
} from '../codexSupervisor';
import { DiffViewerModal } from '../components/hive/DiffViewerModal';
import { FileChangesCard } from '../components/hive/FileChangesCard';
import { HiveArtifactsModal } from '../components/hive/HiveArtifactsModal';
import { HiveConnectionModal } from '../components/hive/HiveConnectionModal';
import { HiveDrawer } from '../components/hive/HiveDrawer';
import { HiveRoomsModal } from '../components/hive/HiveRoomsModal';
import { ThemeBackdrop } from '../components/ThemeBackdrop';
import {
  AgentBrandBadge,
  agentSubtitle,
  HIVE_PERMISSION_OPTIONS,
  HivePermissionIcon,
  hivePermissionLabel,
  hiveStatusColors,
} from '../components/hive/HiveVisuals';
import { SecondLookModal } from '../components/hive/SecondLookModal';
import { SessionOverviewModal } from '../components/hive/SessionOverviewModal';
import { WorkspaceFilesModal } from '../components/hive/WorkspaceFilesModal';
import { WorkspacePickerModal, type WorkspaceBrowseResult } from '../components/hive/WorkspacePickerModal';
import { triggerHiveJobCallReminder } from '../callReminder';
import {
  ArrowUpIcon,
  AttachIcon,
  BackIcon,
  BugIcon,
  CheckIcon,
  ChecklistIcon,
  ChevronDownIcon,
  ChevronIcon,
  CloseIcon,
  CopyIcon,
  CpuIcon,
  ExportIcon,
  FileIcon,
  FolderIcon,
  GitDiffIcon,
  HiveIcon,
  LightbulbIcon,
  MenuIcon,
  PhotoIcon,
  PlusIcon,
  StopIcon,
} from '../components/Icons';
import { MarkdownMessage } from '../components/MarkdownMessage';
import { t, useTranslation } from '../i18n';
import type { RootStackParamList } from '../nav';
import { useStore } from '../store';
import { themedStyles } from '../theme';
import {
  addDirectHiveWorkspace,
  addTaskDirectDesktopHiveRoom,
  answerAskDirectDesktopHiveRoom,
  browseDirectHiveWorkspaces,
  connectHive,
  createDirectDesktopHiveRoom,
  deleteDirectAgentThread,
  deleteDirectDesktopHiveRoom,
  disconnectHive,
  getDirectDesktopHiveRoom,
  hiveStatus,
  issueDirectHiveArtifactTicket,
  issueDirectWorkspaceFileTicket,
  listDirectAgentThreads,
  listDirectDesktopHiveRooms,
  listDirectHiveAgents,
  listDirectHiveArtifacts,
  listDirectHiveFiles,
  listDirectHiveRunning,
  listDirectHiveWorkspaces,
  listHiveThreads,
  markDirectHiveArtifactUsed,
  pollDirectAgentJob,
  publishDirectHiveArtifact,
  readCustomHiveWorkspaces,
  readDirectAgentMessages,
  readDirectHiveFile,
  readDirectHiveMessages,
  readHiveConfig,
  removeDirectHiveWorkspace,
  revertDirectHiveFile,
  runDirectSecondLook,
  saveCustomHiveWorkspaces,
  sayDirectDesktopHiveRoom,
  sendDirectAgentMessage,
  sendDirectHiveMessage,
  stopDirectAgentJob,
  stopDirectDesktopHiveRoom,
  taskActionDirectDesktopHiveRoom,
  updateDirectDesktopHiveSeat,
  uploadDirectHiveFile,
  type HiveStatus,
} from '../hive';
import {
  MAX_HIVE_ATTACHMENTS,
  pickHiveDocument,
  pickHivePhoto,
  uploadHivePendingAttachments,
  type HivePendingAttachment,
  type HiveUploadedAttachment,
} from '../hiveAttachments';
import {
  downloadHiveArtifactToCache,
  exportCachedHiveArtifact,
  extractHiveMessageFileRefs,
  findCachedHiveArtifact,
  isPreviewableFileName,
  openTrollStoreInstallUrl,
  previewCachedHiveArtifact,
  pruneStaleHiveArtifactCache,
  readHiveArtifactPrefs,
  workspacePreviewCacheId,
} from '../hiveArtifacts';
import {
  buildHiveBranchPrompt,
  deleteHiveOfflineSnapshot,
  getHiveDraft,
  getHiveDraftAttachments,
  getHiveSessionAlias,
  hiveSessionKey,
  hydrateHiveSessionStore,
  listHiveOfflineSnapshots,
  mergeAndDedupeHiveMessages,
  resolveHiveSessionTitle,
  saveHiveOfflineSnapshot,
  setHiveDraft,
  setHiveDraftAttachments,
  setHiveSessionAlias,
  subscribeHiveSessionStore,
  type HiveOfflineSnapshot,
} from '../hiveSessionStore';

const DEFAULT_CODEX_AGENT: HostAgentInfo = {
  agentId: 'codex',
  displayName: 'Codex',
  hostId: 'local',
  online: true,
  readOnly: false,
  models: ['default', 'gpt-5.4', 'gpt-5.3-codex', 'o3'],
  activeModel: 'default',
  capabilities: ['listSessions', 'dispatchTask', 'observeTask', 'approvalState', 'modelInfo'],
};

const QUICK_PROMPTS: Array<{ label: string; prompt: string }> = [
  { label: '汇报进度', prompt: '请简要汇报当前已完成的部分、剩余步骤和阻塞点。' },
  { label: '修复报错', prompt: '请排查最近的报错，完成修复后重新运行测试验证。' },
  { label: '跑测试验证', prompt: '请运行相关测试与检查，确认所有改动无回归。' },
];

const WELCOME_STARTERS: Array<{
  id: 'explain' | 'bug' | 'tests' | 'diff';
  iconBg: string;
  iconColor: string;
  titleKey: string;
  subKey: string;
  prompt: string;
}> = [
  {
    id: 'explain',
    iconBg: '#10b9811a',
    iconColor: '#059669',
    titleKey: '讲讲这个项目',
    subKey: '结构、入口和运行',
    prompt: '请帮我梳理这个项目的整体目录结构、核心入口文件以及本地运行与构建方式。',
  },
  {
    id: 'bug',
    iconBg: '#d977061a',
    iconColor: '#b45309',
    titleKey: '找个 bug 修掉',
    subKey: '复现、修好再验证',
    prompt: '请先检查最近的问题或潜在 Bug，定位根因、完成修复并运行验证确认通过。',
  },
  {
    id: 'tests',
    iconBg: '#8b5cf61a',
    iconColor: '#7c3aed',
    titleKey: '补几个测试',
    subKey: '挑最缺测试的地方',
    prompt: '请找出当前项目中最缺少测试覆盖的关键模块，补充有针对性的单元测试并跑通。',
  },
  {
    id: 'diff',
    iconBg: '#2563eb1a',
    iconColor: '#2563eb',
    titleKey: '看看最近的改动',
    subKey: '提交和本地修改',
    prompt: '请汇总最近的 Git 提交与本地未提交改动，指出潜在风险点。',
  },
];

function renderStarterIcon(id: 'explain' | 'bug' | 'tests' | 'diff', color: string) {
  if (id === 'explain') return <FolderIcon size={17} color={color} />;
  if (id === 'bug') return <BugIcon size={17} color={color} />;
  if (id === 'tests') return <ChecklistIcon size={17} color={color} />;
  return <GitDiffIcon size={17} color={color} />;
}

export function HiveScreen() {
  useTranslation();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const focused = useIsFocused();
  const insets = useSafeAreaInsets();
  const { styles, C, INK, scheme } = useStyles();
  const {
    connection,
    bots,
    loadCodexChats,
    loadCodexMessages,
    loadCodexAgents,
    loadDesktopHiveRunning,
    loadCodexAgentThreads,
    loadCodexAgentMessages,
    sendCodexAgentMessage,
    pollCodexAgentJob,
    stopCodexAgentJob,
    loadDesktopHiveRooms,
    loadDesktopHiveWorkspaces,
    desktopHiveWorkspacesAction,
    createDesktopHiveRoom,
    getDesktopHiveRoom,
    sayDesktopHiveRoom,
    addDesktopHiveRoomTask,
    stopDesktopHiveRoom,
    updateDesktopHiveSeat,
    taskActionDesktopHiveRoom,
    answerAskDesktopHiveRoom,
    runDesktopSecondLook,
    deleteCodexAgentThread,
    deleteDesktopHiveRoom,
    uploadDesktopHiveFile,
    listDesktopHiveFiles,
    readDesktopHiveFile,
    revertDesktopHiveFile,
    sendCodexMessage,
  } = useStore();

  const bridgeConnected = connection.status === 'connected';

  // Connection & host state
  const [endpoint, setEndpoint] = useState('');
  const [token, setToken] = useState('');
  const [directStatus, setDirectStatus] = useState<HiveStatus | null>(null);
  const [hostName, setHostName] = useState('');
  const [agents, setAgents] = useState<HostAgentInfo[]>([DEFAULT_CODEX_AGENT]);
  const [activeAgentId, setActiveAgentId] = useState('codex');
  const [selectedModels, setSelectedModels] = useState<Record<string, string>>({});
  const [permissionMode, setPermissionMode] = useState<HivePermissionMode>('default');
  const [reasoningEffort, setReasoningEffort] = useState<HiveReasoningEffort | ''>('');
  const [effortPickerOpen, setEffortPickerOpen] = useState(false);
  const [filesModalOpen, setFilesModalOpen] = useState(false);
  const [artifactsOpen, setArtifactsOpen] = useState(false);
  const [pendingArtifactCount, setPendingArtifactCount] = useState(0);
  const [artifactTransferStatus, setArtifactTransferStatus] = useState('');
  const [artifactArrivalNotice, setArtifactArrivalNotice] = useState('');
  const prevPendingArtifactCountRef = useRef<number | null>(null);
  const artifactPollTickRef = useRef(0);
  const [queuedBySession, setQueuedBySession] = useState<Record<string, Array<{ id: string; text: string }>>>({});

  // Workspaces (real PC companion workspaces + auto-discovered session cwds + local fallback)
  const [hostWorkspaces, setHostWorkspaces] = useState<HiveWorkspace[]>([]);
  const [customWorkspaces, setCustomWorkspaces] = useState<HiveWorkspace[]>([]);
  const [selectedWorkspacePath, setSelectedWorkspacePath] = useState('');
  const [workspacePickerMode, setWorkspacePickerMode] = useState<'filter' | 'directory'>('directory');
  const [workspacePickerOpen, setWorkspacePickerOpen] = useState(false);

  // Sessions & messages
  const [sessionsByAgent, setSessionsByAgent] = useState<Record<string, CodexChat[]>>({});
  const [codexCursor, setCodexCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [selectedSession, setSelectedSession] = useState<CodexChat | null>(null);
  const [messages, setMessages] = useState<CodexChatMessage[]>([]);
  const [sessionFileChanges, setSessionFileChanges] = useState<CodexFileChange[]>([]);
  const [sessionTools, setSessionTools] = useState<CodexToolStep[]>([]);
  const [turnStatus, setTurnStatus] = useState<string | null>(null);

  // Computer Hive rooms & second-look state
  const [desktopRooms, setDesktopRooms] = useState<DesktopHiveRoomSummary[]>([]);
  const [returnRoom, setReturnRoom] = useState<{ id: string; title: string } | null>(null);
  const [reopenRoomId, setReopenRoomId] = useState('');
  const [secondLookOpen, setSecondLookOpen] = useState(false);
  const [secondLookBusy, setSecondLookBusy] = useState(false);
  const [secondLookResult, setSecondLookResult] = useState<SecondLookResult | null>(null);

  // UI overlays & composer
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [connectionOpen, setConnectionOpen] = useState(false);
  const [roomsOpen, setRoomsOpen] = useState(false);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [modelQuery, setModelQuery] = useState('');
  const [agentPickerOpen, setAgentPickerOpen] = useState(false);
  const [permPickerOpen, setPermPickerOpen] = useState(false);
  const [overviewOpen, setOverviewOpen] = useState(false);
  const [diffModal, setDiffModal] = useState<{ visible: boolean; changes: CodexFileChange[]; index: number }>({
    visible: false,
    changes: [],
    index: 0,
  });
  const [quickOpen, setQuickOpen] = useState(false);
  const [draft, setDraftState] = useState('');
  const [pendingAttachments, setPendingAttachmentsState] = useState<HivePendingAttachment[]>([]);
  const [storeRev, setStoreRev] = useState(0);
  const [offlineSnapshots, setOfflineSnapshots] = useState<HiveOfflineSnapshot[]>(() => listHiveOfflineSnapshots());
  const [expandedLong, setExpandedLong] = useState<Record<string, boolean>>({});
  const [branchContext, setBranchContext] = useState<{
    sourceTitle: string;
    turns: Array<{ role: 'user' | 'assistant'; text: string }>;
  } | null>(null);
  const [sending, setSending] = useState(false);
  const [stoppingJob, setStoppingJob] = useState(false);
  const [liveJobDoing, setLiveJobDoing] = useState('');
  type ActiveHiveJob = {
    jobId: string;
    agentId: string;
    sessionId: string;
    title?: string;
    doing: string;
    liveText?: string;
  };
  const [activeJobs, setActiveJobs] = useState<Record<string, ActiveHiveJob>>({});
  const [hostRunningSessions, setHostRunningSessions] = useState<HiveRunningSession[]>([]);
  const [forkPromptState, setForkPromptState] = useState<{
    prompt: string;
    attachments: HivePendingAttachment[];
    agentId: string;
    sessionId: string;
    reason: string;
    message: string;
  } | null>(null);
  const [copiedIndex, setCopiedIndex] = useState<number | null>(null);
  const [expandedTools, setExpandedTools] = useState<Record<number, boolean>>({});
  const [expandedProcess, setExpandedProcess] = useState<Record<number, boolean>>({});
  const [showScrollBottom, setShowScrollBottom] = useState(false);

  // Loading & feedback
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState('');
  const [failedPrompt, setFailedPrompt] = useState('');
  const [notice, setNotice] = useState('');

  const statusPalette = useMemo(() => hiveStatusColors(scheme), [scheme]);
  const scrollRef = useRef<ScrollViewInstance>(null);
  const pendingInitialScrollRef = useRef(false);
  const userNearBottomRef = useRef(true);
  const initialScrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const loadTokenRef = useRef(0);
  const msgPendingRef = useRef(false);
  const msgSigRef = useRef('');
  const messagesRef = useRef<CodexChatMessage[]>([]);
  messagesRef.current = messages;
  const directFailStreakRef = useRef(0);
  const turnYMapRef = useRef<Record<string, number>>({});
  const bootstrapAtRef = useRef(0);
  const modalActiveRef = useRef(false);
  const sendLockRef = useRef(false);
  const activeAgentIdRef = useRef(activeAgentId);
  activeAgentIdRef.current = activeAgentId;
  const selectedSessionRef = useRef<CodexChat | null>(selectedSession);
  selectedSessionRef.current = selectedSession;
  const activeJobTokensRef = useRef<Record<string, number>>({});
  const prevBusyRef = useRef<{ key: string; busy: boolean }>({ key: '', busy: false });
  const handleSendPromptRef = useRef<((
    rawText: string,
    clearDraft?: boolean,
    opts?: { allowFork?: boolean; bypassBusyPrompt?: boolean; forceNewSession?: boolean; overrideAttachments?: HivePendingAttachment[] },
  ) => Promise<void>) | null>(null);
  useEffect(() => () => {
    for (const k of Object.keys(activeJobTokensRef.current)) {
      activeJobTokensRef.current[k] = (activeJobTokensRef.current[k] || 0) + 1;
    }
  }, []);
  modalActiveRef.current = Boolean(
    drawerOpen || connectionOpen || roomsOpen || secondLookOpen || workspacePickerOpen ||
    overviewOpen || modelPickerOpen || agentPickerOpen || permPickerOpen || effortPickerOpen || filesModalOpen || artifactsOpen || diffModal.visible,
  );

  const scheduleScrollToBottom = useCallback((animated = false) => {
    const run = () => {
      try {
        scrollRef.current?.scrollToEnd({ animated });
      } catch {}
    };
    requestAnimationFrame(run);
    setTimeout(run, 80);
    if (!animated) setTimeout(run, 240);
  }, []);

  const activeSessionKey = hiveSessionKey(activeAgentId, selectedSession?.id);
  const activeSessionKeyRef = useRef(activeSessionKey);
  activeSessionKeyRef.current = activeSessionKey;

  const setDraft = useCallback((next: string | ((prev: string) => string)) => {
    setDraftState(prev => {
      const value = typeof next === 'function' ? next(prev) : next;
      setHiveDraft(activeSessionKeyRef.current, value);
      return value;
    });
  }, []);

  const setPendingAttachments = useCallback((next: HivePendingAttachment[] | ((prev: HivePendingAttachment[]) => HivePendingAttachment[])) => {
    setPendingAttachmentsState(prev => {
      const value = typeof next === 'function' ? next(prev) : next;
      setHiveDraftAttachments(activeSessionKeyRef.current, value);
      return value;
    });
  }, []);

  useEffect(() => {
    setDraftState(getHiveDraft(activeSessionKey));
    setPendingAttachmentsState(getHiveDraftAttachments(activeSessionKey));
  }, [activeSessionKey]);

  useEffect(() => {
    let alive = true;
    const unsub = subscribeHiveSessionStore(() => {
      if (!alive) return;
      setStoreRev(n => n + 1);
      setOfflineSnapshots(listHiveOfflineSnapshots());
    });
    void hydrateHiveSessionStore().then(() => {
      if (!alive) return;
      setDraftState(getHiveDraft(activeSessionKeyRef.current));
      setPendingAttachmentsState(getHiveDraftAttachments(activeSessionKeyRef.current));
      setOfflineSnapshots(listHiveOfflineSnapshots());
      setStoreRev(n => n + 1);
    });
    return () => {
      alive = false;
      unsub();
    };
  }, []);

  const directConnected = directStatus?.connected === true;
  const transport: 'bridge' | 'direct' | 'none' = directConnected
    ? 'direct'
    : bridgeConnected
      ? 'bridge'
      : 'none';
  const transportRef = useRef(transport);
  transportRef.current = transport;
  const connected = transport !== 'none';

  const currentSessions = useMemo(
    () => sessionsByAgent[activeAgentId] || [],
    [sessionsByAgent, activeAgentId],
  );
  const activeAgent = useMemo(
    () => agents.find(a => a.agentId === activeAgentId) || DEFAULT_CODEX_AGENT,
    [agents, activeAgentId],
  );

  const activeJob = useMemo<ActiveHiveJob | null>(() => {
    const jobs = Object.values(activeJobs);
    if (!jobs.length) return null;
    if (selectedSession) {
      const exact = jobs.find(j => j.agentId === activeAgentId && j.sessionId === selectedSession.id);
      if (exact) return exact;
      if (selectedSession.id === '__new__') {
        const fresh = jobs.find(j => j.agentId === activeAgentId && j.sessionId === '__new__');
        if (fresh) return fresh;
      }
    }
    return null;
  }, [activeJobs, activeAgentId, selectedSession]);
  const isActiveJobForCurrentSession = Boolean(activeJob);
  const isWelcomeView = connected && (!selectedSession || (selectedSession.id === '__new__' && messages.length === 0 && !sending && !isActiveJobForCurrentSession));
  const isReadOnly = Boolean(selectedSession?.readOnly ?? activeAgent.readOnly);
  const availableModels = useMemo(() => {
    const base = Array.isArray(activeAgent.models) && activeAgent.models.length ? activeAgent.models : [];
    return base.includes('default') ? base : ['default', ...base];
  }, [activeAgent.models]);
  const filteredModels = useMemo(() => {
    const q = modelQuery.trim().toLowerCase();
    if (!q) return availableModels;
    return availableModels.filter(m =>
      m.toLowerCase().includes(q) || (m === 'default' && t('默认模型').toLowerCase().includes(q)),
    );
  }, [availableModels, modelQuery]);
  const currentModel = selectedModels[activeAgentId] || activeAgent.activeModel || 'default';

  const workspaces = useMemo<HiveWorkspace[]>(() => {
    const map = new Map<string, HiveWorkspace>();
    for (const hw of hostWorkspaces) {
      const key = (hw.path || '').trim().toLowerCase();
      if (!key) continue;
      map.set(key, { ...hw, id: key });
    }
    for (const list of Object.values(sessionsByAgent)) {
      if (!Array.isArray(list)) continue;
      for (const s of list) {
        const raw = (s.cwd || '').trim();
        if (!raw) continue;
        const key = raw.toLowerCase();
        const existing = map.get(key);
        if (existing) {
          existing.count = Math.max(existing.count, 1);
        } else {
          const parts = raw.split(/[\\/]+/).filter(Boolean);
          map.set(key, {
            id: key,
            name: parts[parts.length - 1] || raw,
            path: raw,
            count: 1,
          });
        }
      }
    }
    for (const cw of customWorkspaces) {
      const key = cw.path.trim().toLowerCase();
      if (!key) continue;
      const existing = map.get(key);
      if (existing) {
        existing.custom = true;
        if (cw.name) existing.name = cw.name;
      } else {
        map.set(key, { ...cw, id: key, count: 0, custom: true });
      }
    }
    return [...map.values()].sort((a, b) => Number(Boolean(b.custom)) - Number(Boolean(a.custom)) || b.count - a.count || a.name.localeCompare(b.name));
  }, [hostWorkspaces, sessionsByAgent, customWorkspaces]);

  const totalSessionsCount = useMemo(
    () => currentSessions.length,
    [currentSessions.length],
  );

  const selectedWorkspaceLabel = useMemo(() => {
    if (!selectedWorkspacePath) return t('主机默认目录');
    const found = workspaces.find(w => w.path === selectedWorkspacePath);
    if (found) return found.name;
    const parts = selectedWorkspacePath.split(/[\\/]+/).filter(Boolean);
    return parts[parts.length - 1] || selectedWorkspacePath;
  }, [selectedWorkspacePath, workspaces]);

  const hasInlineFileChanges = useMemo(
    () => messages.some(msg => Array.isArray(msg.fileChanges) && msg.fileChanges.length > 0),
    [messages],
  );

  const combinedTools = useMemo<CodexToolStep[]>(() => {
    if (sessionTools.length) return sessionTools;
    return messages.flatMap(m => (Array.isArray(m.tools) ? m.tools : []));
  }, [sessionTools, messages]);

  type GroupedTurn =
    | { kind: 'user'; key: string; text: string }
    | {
        kind: 'assistant';
        key: string;
        index: number;
        progressItems: string[];
        finalTexts: string[];
        tools: CodexToolStep[];
        fileChanges: CodexFileChange[];
      };

  const groupedTurns = useMemo<GroupedTurn[]>(() => {
    const out: GroupedTurn[] = [];
    let current: Extract<GroupedTurn, { kind: 'assistant' }> | null = null;

    const flush = () => {
      if (!current) return;
      if (
        current.finalTexts.length ||
        current.progressItems.length ||
        current.tools.length ||
        current.fileChanges.length
      ) {
        out.push(current);
      }
      current = null;
    };

    messages.forEach((msg, index) => {
      const cleaned = cleanCodexDisplayText(msg.content);
      if (msg.role === 'user') {
        flush();
        if (cleaned) {
          out.push({ kind: 'user', key: `u-${index}`, text: cleaned });
        }
        return;
      }

      if (!current) {
        current = {
          kind: 'assistant',
          key: `a-${index}`,
          index,
          progressItems: [],
          finalTexts: [],
          tools: [],
          fileChanges: [],
        };
      }
      if (cleaned) {
        if (msg.phase === 'progress') current.progressItems.push(cleaned);
        else current.finalTexts.push(cleaned);
      }
      if (Array.isArray(msg.tools) && msg.tools.length) {
        current.tools.push(...msg.tools);
      }
      if (Array.isArray(msg.fileChanges) && msg.fileChanges.length) {
        for (const fc of msg.fileChanges) {
          if (!current.fileChanges.some(e => e.path === fc.path && e.diff === fc.diff)) {
            current.fileChanges.push(fc);
          }
        }
      }
    });
    flush();
    return out;
  }, [messages]);

  const userTurnAnchors = useMemo(
    () => groupedTurns
      .filter((turn): turn is Extract<GroupedTurn, { kind: 'user' }> => turn.kind === 'user')
      .map((turn, idx) => ({
        key: turn.key,
        index: idx + 1,
        preview: turn.text.replace(/\s+/g, ' ').trim().slice(0, 90),
      })),
    [groupedTurns],
  );

  const lastAssistantTurnKey = useMemo(() => {
    for (let i = groupedTurns.length - 1; i >= 0; i -= 1) {
      if (groupedTurns[i].kind === 'assistant') return groupedTurns[i].key;
    }
    return '';
  }, [groupedTurns]);

  useEffect(() => {
    void readCustomHiveWorkspaces().then(setCustomWorkspaces).catch(() => undefined);
  }, []);

  const refreshHostWorkspaces = useCallback(async (modeOverride?: 'bridge' | 'direct') => {
    const mode = modeOverride || transport;
    if (mode === 'none') return;
    try {
      const res = mode === 'bridge'
        ? await loadDesktopHiveWorkspaces()
        : await listDirectHiveWorkspaces();
      if (res.hostName) setHostName(res.hostName);
      if (Array.isArray(res.workspaces)) setHostWorkspaces(res.workspaces);
    } catch {
      // Older companion versions may not expose /hive/workspaces yet.
    }
  }, [transport, loadDesktopHiveWorkspaces]);

  const handleBrowseWorkspace = useCallback(async (dirPath: string): Promise<WorkspaceBrowseResult> => {
    if (transport === 'bridge') {
      const res = await desktopHiveWorkspacesAction({ action: 'browse', path: dirPath });
      return {
        currentPath: res.currentPath || '',
        parentPath: res.parentPath || '',
        entries: Array.isArray(res.entries) ? res.entries : [],
      };
    }
    if (transport === 'direct') {
      const res = await browseDirectHiveWorkspaces(dirPath);
      return {
        currentPath: res.currentPath || '',
        parentPath: res.parentPath || '',
        entries: Array.isArray(res.entries) ? res.entries : [],
      };
    }
    throw new Error(t('请先连接电脑端服务。'));
  }, [transport, desktopHiveWorkspacesAction]);

  const handleAddWorkspace = useCallback(async (input: { name: string; path: string }) => {
    const cleanPath = input.path.trim();
    if (!cleanPath) return;
    if (transport === 'bridge') {
      const res = await desktopHiveWorkspacesAction({ action: 'add', path: cleanPath, name: input.name.trim() });
      if (Array.isArray(res.workspaces)) setHostWorkspaces(res.workspaces);
    } else if (transport === 'direct') {
      const res = await addDirectHiveWorkspace({ path: cleanPath, name: input.name.trim() });
      if (Array.isArray(res.workspaces)) setHostWorkspaces(res.workspaces);
    }
    setCustomWorkspaces(prev => {
      const next: HiveWorkspace[] = [
        ...prev.filter(w => w.path.trim().toLowerCase() !== cleanPath.toLowerCase()),
        { id: cleanPath.toLowerCase(), name: input.name.trim() || cleanPath, path: cleanPath, count: 0, custom: true },
      ];
      void saveCustomHiveWorkspaces(next);
      return next;
    });
  }, [transport, desktopHiveWorkspacesAction]);

  const handleDeleteWorkspace = useCallback(async (targetPath: string) => {
    if (transport === 'bridge') {
      const res = await desktopHiveWorkspacesAction({ action: 'remove', path: targetPath }).catch(() => null);
      if (res && Array.isArray(res.workspaces)) setHostWorkspaces(res.workspaces);
    } else if (transport === 'direct') {
      const res = await removeDirectHiveWorkspace(targetPath).catch(() => null);
      if (res && Array.isArray(res.workspaces)) setHostWorkspaces(res.workspaces);
    }
    setCustomWorkspaces(prev => {
      const next = prev.filter(w => w.path !== targetPath);
      void saveCustomHiveWorkspaces(next);
      return next;
    });
    if (selectedWorkspacePath === targetPath) setSelectedWorkspacePath('');
  }, [transport, desktopHiveWorkspacesAction, selectedWorkspacePath]);

  const loadAgentSessions = useCallback(
    async (agentId: string, mode: 'bridge' | 'direct', cursor?: string) => {
      if (agentId === 'codex') {
        if (mode === 'bridge') {
          const sidebar = await loadCodexChats(cursor);
          const rows = (sidebar.threads || []).map(item => ({ ...item, agentId: 'codex', readOnly: false }));
          setCodexCursor(sidebar.nextCursor || null);
          setSessionsByAgent(prev => ({
            ...prev,
            codex: cursor
              ? [...(prev.codex || []), ...rows.filter(r => !(prev.codex || []).some(e => e.id === r.id))]
              : rows,
          }));
          return rows;
        }
        const page = await listHiveThreads(cursor);
        const rows: CodexChat[] = page.threads.map(item => ({
          id: item.id,
          title: item.title,
          updatedAt: item.updatedAt,
          cwd: item.cwd,
          projectId: item.projectId || null,
          status: { type: item.status },
          agentId: 'codex',
          readOnly: false,
          ...(item.running ? { running: true } : {}),
          ...(item.doing ? { doing: item.doing } : {}),
        }));
        setCodexCursor(page.nextCursor || null);
        setSessionsByAgent(prev => ({
          ...prev,
          codex: cursor
            ? [...(prev.codex || []), ...rows.filter(r => !(prev.codex || []).some(e => e.id === r.id))]
            : rows,
        }));
        return rows;
      }

      const res = mode === 'bridge'
        ? await loadCodexAgentThreads(agentId)
        : await listDirectAgentThreads(agentId);
      if (res.hostName) setHostName(res.hostName);
      const rows = (res.threads || []).map(item => ({
        ...item,
        agentId,
        readOnly: res.readOnly === true,
      }));
      setSessionsByAgent(prev => ({ ...prev, [agentId]: rows }));
      return rows;
    },
    [loadCodexChats, loadCodexAgentThreads],
  );

  const refreshHostRunning = useCallback(async (modeOverride?: 'bridge' | 'direct') => {
    const mode = modeOverride || transport;
    if (mode === 'none') return;
    try {
      const res = mode === 'bridge'
        ? await loadDesktopHiveRunning()
        : await listDirectHiveRunning();
      if (res.hostName) setHostName(res.hostName);
      if (Array.isArray(res.running)) setHostRunningSessions(res.running);
      if (res.desktop) {
        setAgents(prev => prev.map(ag => {
          if (ag.agentId === 'codex' && typeof res.desktop?.codexPipe === 'boolean') {
            return { ...ag, desktopConnected: res.desktop.codexPipe };
          }
          if (ag.agentId === 'antigravity' && typeof res.desktop?.antigravityService === 'boolean') {
            return { ...ag, desktopConnected: res.desktop.antigravityService };
          }
          return ag;
        }));
      }
    } catch {
      // Older companion versions may not expose /hive/running yet.
    }
  }, [transport, loadDesktopHiveRunning]);

  const refreshDesktopRooms = useCallback(async (modeOverride?: 'bridge' | 'direct') => {
    const mode = modeOverride || transport;
    if (mode === 'none') return;
    try {
      const res = mode === 'bridge'
        ? await loadDesktopHiveRooms()
        : await listDirectDesktopHiveRooms();
      if (res.hostName) setHostName(res.hostName);
      setDesktopRooms(Array.isArray(res.rooms) ? res.rooms : []);
    } catch {
      // Older companion versions may not expose /hive/rooms yet.
    }
  }, [transport, loadDesktopHiveRooms]);

  const refreshArtifactCount = useCallback(async (modeOverride?: 'bridge' | 'direct') => {
    const mode = modeOverride || transport;
    if (mode !== 'direct') {
      setPendingArtifactCount(0);
      return;
    }
    try {
      const res = await listDirectHiveArtifacts();
      const nextCount = Number(res.pendingDeliverCount) || 0;
      if (prevPendingArtifactCountRef.current !== null && nextCount > prevPendingArtifactCountRef.current) {
        setArtifactArrivalNotice(t('收到新产物（待传 {0} 个）', { '0': String(nextCount) }));
      }
      prevPendingArtifactCountRef.current = nextCount;
      setPendingArtifactCount(nextCount);
    } catch {
      // Older companion versions may not expose /hive/artifacts yet.
    }
  }, [transport]);

  const openDeliverableActionSheet = useCallback((target: {
    cwd?: string;
    name: string;
    relPath?: string;
    filePath?: string;
    size?: number;
    mtime?: number;
  }) => {
    if (transport !== 'direct' || artifactTransferStatus) return;
    const lower = target.name.toLowerCase();
    const isIpa = lower.endsWith('.ipa') || lower.endsWith('.tipa');
    const isPreviewable = !isIpa && isPreviewableFileName(target.name);
    const runPublish = async (action: 'troll' | 'preview' | 'export' | 'inbox') => {
      try {
        setArtifactTransferStatus(t('正在准备 {0}…', { '0': target.name }));
        if (action === 'preview' && target.relPath && target.cwd) {
          const cacheId = workspacePreviewCacheId(target.cwd, target.relPath, target.size || 0, target.mtime || 0);
          const cached = await findCachedHiveArtifact(cacheId);
          let localUri = cached?.uri || '';
          if (!localUri) {
            const ticket = await issueDirectWorkspaceFileTicket({ cwd: target.cwd, relPath: target.relPath });
            const dl = await downloadHiveArtifactToCache(ticket.downloadUrl, cacheId, target.name, pct => {
              setArtifactTransferStatus(t('正在下载 {0} ({1})…', { '0': target.name, '1': pct !== null ? `${pct}%` : '…' }));
            });
            localUri = dl.uri;
          }
          setArtifactTransferStatus('');
          const prev = await previewCachedHiveArtifact(localUri, target.name, cacheId, false);
          if (!prev.canPreview) {
            const prefs = await readHiveArtifactPrefs();
            await exportCachedHiveArtifact(localUri, cacheId, prefs.autoDeleteAfterExport);
          }
          return;
        }
        const pub = await publishDirectHiveArtifact(
          target.relPath && target.cwd
            ? {
                source: 'workspace',
                cwd: target.cwd,
                relPath: target.relPath,
                agentId: activeAgentId,
                deliver: action === 'inbox',
                force: true,
              }
            : {
                source: 'local',
                filePath: target.filePath || '',
                cwd: target.cwd || '',
                agentId: activeAgentId,
                deliver: action === 'inbox',
                force: true,
              },
        );
        const item = pub.item;
        if (!item) return;
        void refreshArtifactCount('direct');
        if (action === 'inbox') {
          setFilesModalOpen(false);
          setArtifactsOpen(true);
          return;
        }
        const prefs = await readHiveArtifactPrefs();
        const ticket = await issueDirectHiveArtifactTicket(item.id);
        if (action === 'troll') {
          await openTrollStoreInstallUrl(ticket.downloadUrl);
          await markDirectHiveArtifactUsed(
            item.id,
            prefs.autoCleanHostAfterUse,
            prefs.autoCleanHostAfterUse ? 180_000 : 0,
          ).catch(() => undefined);
        } else if (action === 'preview') {
          const cached = await findCachedHiveArtifact(item.id);
          let localUri = cached?.uri || '';
          if (!localUri) {
            const dl = await downloadHiveArtifactToCache(ticket.downloadUrl, item.id, item.name, pct => {
              setArtifactTransferStatus(t('正在下载 {0} ({1})…', { '0': item.name, '1': pct !== null ? `${pct}%` : '…' }));
            });
            localUri = dl.uri;
          }
          setArtifactTransferStatus('');
          const prev = await previewCachedHiveArtifact(localUri, item.name, item.id, false);
          if (!prev.canPreview) {
            const exp = await exportCachedHiveArtifact(localUri, item.id, prefs.autoDeleteAfterExport);
            if (exp.completed) {
              await markDirectHiveArtifactUsed(item.id, prefs.autoCleanHostAfterUse).catch(() => undefined);
            }
          } else if (prev.ok) {
            await markDirectHiveArtifactUsed(item.id, prefs.autoCleanHostAfterUse).catch(() => undefined);
          }
        } else {
          const dl = await downloadHiveArtifactToCache(ticket.downloadUrl, item.id, item.name, pct => {
            setArtifactTransferStatus(t('正在下载 {0} ({1})…', { '0': item.name, '1': pct !== null ? `${pct}%` : '…' }));
          });
          setArtifactTransferStatus('');
          const exp = await exportCachedHiveArtifact(dl.uri, item.id, prefs.autoDeleteAfterExport);
          if (exp.completed) {
            await markDirectHiveArtifactUsed(item.id, prefs.autoCleanHostAfterUse).catch(() => undefined);
          }
        }
        void refreshArtifactCount('direct');
      } catch (err) {
        Alert.alert(t('操作失败'), err instanceof Error ? err.message : t('处理产物文件失败。'));
      } finally {
        setArtifactTransferStatus('');
      }
    };
    const buttons: Array<{ text: string; style?: 'cancel' | 'default' | 'destructive'; onPress?: () => void }> = [
      { text: t('取消'), style: 'cancel' },
    ];
    if (isIpa) {
      buttons.push({ text: t('巨魔直链安装'), onPress: () => { void runPublish('troll'); } });
      buttons.push({ text: t('下载并导出（用后自动删）'), onPress: () => { void runPublish('export'); } });
    } else if (isPreviewable) {
      buttons.push({ text: t('手机预览（保留缓存）'), onPress: () => { void runPublish('preview'); } });
      buttons.push({ text: t('导出/分享（用后自动删）'), onPress: () => { void runPublish('export'); } });
    } else {
      buttons.push({ text: t('下载并导出（用后自动删）'), onPress: () => { void runPublish('export'); } });
    }
    buttons.push({ text: t('收入产物收件箱'), onPress: () => { void runPublish('inbox'); } });
    Alert.alert(target.name, t('选择处理方式：'), buttons);
  }, [transport, artifactTransferStatus, activeAgentId, refreshArtifactCount]);

  useEffect(() => {
    void pruneStaleHiveArtifactCache().catch(() => undefined);
  }, []);

  const loadMessagesFor = useCallback(
    async (session: CodexChat, mode: 'bridge' | 'direct', silent = false) => {
      if (!session?.id || session.id === '__new__') return;
      if (silent && msgPendingRef.current) return;
      msgPendingRef.current = true;
      if (!silent) setLoadingMessages(true);
      const tokenId = loadTokenRef.current;
      try {
        const agentId = session.agentId || 'codex';
        const res =
          agentId === 'codex'
            ? mode === 'bridge'
              ? await loadCodexMessages(session.id, true)
              : await readDirectHiveMessages(session.id, true)
            : mode === 'bridge'
              ? await loadCodexAgentMessages(agentId, session.id)
              : await readDirectAgentMessages(agentId, session.id);
        if (loadTokenRef.current !== tokenId) return;
        if (mode === 'direct') directFailStreakRef.current = 0;
        const rawNextMessages = Array.isArray(res.messages) ? res.messages : [];
        const nextMessages = mergeAndDedupeHiveMessages(rawNextMessages, messagesRef.current, {
          preserveOptimisticPending: isActiveJobForCurrentSession || sendLockRef.current,
        });
        const nextChanges = Array.isArray(res.fileChanges) ? res.fileChanges : [];
        const nextTools = Array.isArray(res.tools) ? res.tools : [];
        const nextTurn = res.turnStatus ?? null;
        const lastMsg = nextMessages[nextMessages.length - 1];
        const sig = `${session.id}|${nextMessages.length}|${lastMsg?.role || ''}|${lastMsg?.phase || ''}|${lastMsg?.content?.length || 0}|${(lastMsg?.content || '').slice(-48)}|${nextChanges.length}|${nextTools.length}|${nextTurn || ''}`;
        if (!silent || sig !== msgSigRef.current) {
          msgSigRef.current = sig;
          setMessages(nextMessages);
          setSessionFileChanges(nextChanges);
          setSessionTools(nextTools);
          setTurnStatus(nextTurn);
          if (!silent && nextMessages.length > 0) {
            pendingInitialScrollRef.current = true;
            userNearBottomRef.current = true;
            scheduleScrollToBottom(false);
          } else if (silent && userNearBottomRef.current && nextMessages.length > 0) {
            scheduleScrollToBottom(true);
          }
        }
        if (res.hostName) setHostName(res.hostName);
        if (typeof res.cwd === 'string' && res.cwd.trim() && !session.cwd) {
          setSelectedSession(prev => (prev && prev.id === session.id && !prev.cwd ? { ...prev, cwd: res.cwd } : prev));
        }
        setError('');
      } catch (err) {
        if (loadTokenRef.current === tokenId && !silent) {
          setError(err instanceof Error ? err.message : t('无法读取会话内容。'));
        }
        const errStatus = (err as { status?: number })?.status;
        const isTransportDrop = mode === 'direct' && (errStatus === undefined || errStatus >= 500 || errStatus === 401);
        if (isTransportDrop) {
          directFailStreakRef.current += 1;
          if (!silent || directFailStreakRef.current >= 2) {
            setAgents(prev => prev.map(a => ({ ...a, online: false })));
            setDirectStatus(prev => (prev ? { ...prev, connected: false, ok: false, state: 'offline' } : prev));
          }
        }
      } finally {
        msgPendingRef.current = false;
        if (loadTokenRef.current === tokenId && !silent) setLoadingMessages(false);
      }
    },
    [loadCodexMessages, loadCodexAgentMessages, isActiveJobForCurrentSession],
  );

  const bootstrap = useCallback(async (force = false): Promise<'bridge' | 'direct' | 'none'> => {
    const now = Date.now();
    if (!force && now - bootstrapAtRef.current < 2500) return transportRef.current;
    bootstrapAtRef.current = now;
    setLoading(true);
    setError('');
    try {
      const [config, dStatus] = await Promise.all([readHiveConfig(), hiveStatus()]);
      setEndpoint(config.endpoint);
      setDirectStatus(dStatus);
      if (dStatus.connected) directFailStreakRef.current = 0;

      const mode: 'bridge' | 'direct' | 'none' = dStatus.connected
        ? 'direct'
        : bridgeConnected
          ? 'bridge'
          : 'none';
      if (mode === 'none') {
        setAgents([{ ...DEFAULT_CODEX_AGENT, online: false }]);
        return 'none';
      }

      try {
        const agentInfo = mode === 'bridge' ? await loadCodexAgents() : await listDirectHiveAgents(force);
        if (agentInfo?.hostName) setHostName(agentInfo.hostName);
        if (Array.isArray(agentInfo?.agents) && agentInfo.agents.length) {
          setAgents(agentInfo.agents);
        }
      } catch {
        setAgents([{ ...DEFAULT_CODEX_AGENT, online: false }]);
      }

      void refreshDesktopRooms(mode);
      void refreshHostWorkspaces(mode);
      void refreshHostRunning(mode);
      void refreshArtifactCount(mode);
      const currentAgent = activeAgentIdRef.current;
      const rows = await loadAgentSessions(currentAgent, mode);
      setSelectedSession(prev => {
        if (prev?.id === '__new__' && prev.agentId === currentAgent) return prev;
        if (prev && rows.some(item => item.id === prev.id && (item.agentId || 'codex') === (prev.agentId || 'codex'))) {
          return rows.find(item => item.id === prev.id) || prev;
        }
        return prev;
      });
      return mode;
    } catch (err) {
      setError(err instanceof Error ? err.message : t('蜂巢读取失败，请重试。'));
      return 'none';
    } finally {
      setLoading(false);
    }
  }, [bridgeConnected, loadCodexAgents, loadAgentSessions, refreshDesktopRooms, refreshHostWorkspaces, refreshHostRunning, refreshArtifactCount]);

  useEffect(() => {
    if (focused) void bootstrap();
  }, [focused, bootstrap]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', next => {
      if (next === 'active' && focused) {
        void bootstrap(true).then(resolvedMode => {
          const cur = selectedSessionRef.current;
          if (cur?.id && cur.id !== '__new__' && resolvedMode !== 'none') {
            void loadMessagesFor(cur, resolvedMode, true);
          }
        });
      }
    });
    return () => sub.remove();
  }, [focused, bootstrap, loadMessagesFor]);

  // Effect 1: Load session transcript ONLY when switching/opening a session (never on sending/turnStatus toggles!)
  useEffect(() => {
    loadTokenRef.current += 1;
    msgSigRef.current = '';
    setExpandedTools({});
    setExpandedProcess({});
    setExpandedLong({});
    turnYMapRef.current = {};
    setCopiedIndex(null);
    setShowScrollBottom(false);
    setFailedPrompt('');
    if (initialScrollTimerRef.current) {
      clearTimeout(initialScrollTimerRef.current);
      initialScrollTimerRef.current = null;
    }
    if (!focused || transport === 'none' || !selectedSession?.id || selectedSession.id === '__new__') {
      pendingInitialScrollRef.current = false;
      // Never wipe optimistic messages while a brand-new prompt is in flight or just completed!
      if (!selectedSession?.id && !sendLockRef.current) {
        setMessages([]);
        setSessionFileChanges([]);
        setSessionTools([]);
      }
      return;
    }
    pendingInitialScrollRef.current = true;
    userNearBottomRef.current = true;
    void loadMessagesFor(selectedSession, transport, false);
  }, [focused, transport, selectedSession?.id, selectedSession?.agentId, loadMessagesFor]);

  // Effect 2: Quiet background polling cadence without overwriting in-flight optimistic sends
  useEffect(() => {
    if (!focused || transport === 'none' || !selectedSession?.id || selectedSession.id === '__new__') return;
    if (selectedSession.readOnly) return;
    const isActiveRun = turnStatus === 'inProgress' || selectedSession.status?.type === 'active' || sending || isActiveJobForCurrentSession;
    if (selectedSession.agentId && selectedSession.agentId !== 'codex' && !isActiveRun) return;
    const pollMs = isActiveRun ? 3500 : 25000;
    const timer = setInterval(() => {
      if (modalActiveRef.current || sendLockRef.current) return;
      void loadMessagesFor(selectedSession, transport, true);
    }, pollMs);
    return () => clearInterval(timer);
  }, [focused, transport, selectedSession?.id, selectedSession?.agentId, selectedSession?.readOnly, selectedSession?.status?.type, turnStatus, sending, isActiveJobForCurrentSession, loadMessagesFor]);

  // Quietly poll cross-agent running sessions while Hive is focused so concurrent desktop tasks appear immediately.
  useEffect(() => {
    if (!focused || transport === 'none') return;
    const timer = setInterval(() => {
      void refreshHostRunning(transport);
      artifactPollTickRef.current += 1;
      if (transport === 'direct' && artifactPollTickRef.current % 3 === 0) {
        void refreshArtifactCount('direct');
      }
    }, 8000);
    return () => clearInterval(timer);
  }, [focused, transport, refreshHostRunning, refreshArtifactCount]);

  // Live refresh sessions & agent running counts whenever the left drawer is opened
  useEffect(() => {
    if (!drawerOpen || transport === 'none') return;
    let cancelled = false;
    const refreshDrawerLive = async () => {
      try {
        const [agentInfo] = await Promise.allSettled([
          transport === 'bridge' ? loadCodexAgents() : listDirectHiveAgents(),
          loadAgentSessions(activeAgentId, transport),
          refreshHostRunning(transport),
          ...(transport === 'direct' ? [refreshArtifactCount('direct')] : []),
        ]);
        if (!cancelled && agentInfo.status === 'fulfilled' && Array.isArray(agentInfo.value?.agents) && agentInfo.value.agents.length) {
          setAgents(agentInfo.value.agents);
        }
      } catch {
        // Non-fatal drawer live refresh.
      }
    };
    void refreshDrawerLive();
    const timer = setInterval(() => {
      void refreshDrawerLive();
    }, 6000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [drawerOpen, transport, activeAgentId, loadCodexAgents, loadAgentSessions, refreshHostRunning, refreshArtifactCount]);

  async function handleSelectAgent(agentId: string, keepWelcome = false) {
    setActiveAgentId(agentId);
    setReturnRoom(null);
    setError('');
    setNotice('');
    if (keepWelcome) {
      setSelectedSession({ id: '__new__', title: t('新对话'), agentId, readOnly: false });
      setMessages([]);
      setSessionFileChanges([]);
      setSessionTools([]);
    }
    if (transport === 'none') return;
    setLoading(true);
    try {
      const rows = await loadAgentSessions(agentId, transport);
      if (!keepWelcome) {
        setSelectedSession(rows[0] || null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t('无法读取该 Agent 的会话列表。'));
    } finally {
      setLoading(false);
    }
  }

  function handleStartNewChat() {
    setReturnRoom(null);
    setBranchContext(null);
    setSelectedSession({
      id: '__new__',
      title: t('新对话'),
      agentId: activeAgentId,
      cwd: selectedWorkspacePath || undefined,
      readOnly: activeAgent.readOnly,
    });
    setMessages([]);
    setSessionFileChanges([]);
    setSessionTools([]);
    setNotice('');
    setError('');
  }

  const handleSaveSessionAlias = useCallback((agentId: string, sessionId: string, nextAlias: string) => {
    if (!sessionId || sessionId === '__new__') return;
    const cleaned = String(nextAlias || '').trim();
    setHiveSessionAlias(agentId, sessionId, cleaned);
    setNotice(cleaned ? t('已设置会话别名') : t('已恢复默认标题'));
  }, []);

  const handleRenameSession = useCallback((agentId: string, sessionId: string, currentTitle: string) => {
    if (!sessionId || sessionId === '__new__') return;
    const existingAlias = getHiveSessionAlias(agentId, sessionId);
    if (typeof Alert.prompt !== 'function') return;
    Alert.prompt(
      t('设置会话别名'),
      t('输入自定义名称，留空恢复默认标题'),
      [
        { text: t('取消'), style: 'cancel' },
        {
          text: t('确定'),
          onPress: value => {
            handleSaveSessionAlias(agentId, sessionId, String(value || ''));
          },
        },
      ],
      'plain-text',
      existingAlias || currentTitle,
    );
  }, [handleSaveSessionAlias]);

  const jumpToTurn = useCallback((turnKey: string) => {
    const y = turnYMapRef.current[turnKey];
    if (typeof y === 'number' && Number.isFinite(y)) {
      scrollRef.current?.scrollTo({ y: Math.max(0, y - 12), animated: true });
    }
  }, []);

  const handleSaveOfflineSnapshot = useCallback(async () => {
    const exportTurns: Array<{ role: 'user' | 'assistant'; text: string }> = [];
    for (const turn of groupedTurns) {
      if (turn.kind === 'user') {
        if (turn.text.trim()) exportTurns.push({ role: 'user', text: turn.text.trim() });
      } else {
        const body = turn.finalTexts.length > 0
          ? turn.finalTexts.join('\n\n')
          : turn.progressItems[turn.progressItems.length - 1] || '';
        if (body.trim()) exportTurns.push({ role: 'assistant', text: body.trim() });
      }
    }
    if (exportTurns.length === 0) {
      setNotice(t('当前会话暂无可保存的消息。'));
      return;
    }
    const displayTitle = resolveHiveSessionTitle(
      activeAgentId,
      selectedSession?.id,
      selectedSession?.title || t('新对话'),
    );
    const snapshotCwd = selectedSession?.cwd || selectedWorkspacePath || undefined;
    await saveHiveOfflineSnapshot({
      agentId: activeAgentId,
      agentName: activeAgent.displayName,
      sessionId: selectedSession?.id || '__new__',
      title: displayTitle,
      cwd: snapshotCwd,
      messages: exportTurns,
    });
    setNotice(t('已保存本机离线副本'));
  }, [activeAgent.displayName, activeAgentId, groupedTurns, selectedSession?.cwd, selectedSession?.id, selectedSession?.title, selectedWorkspacePath]);

  const handleBranchAtTurn = useCallback((turnKey: string) => {
    const idx = groupedTurns.findIndex(turn => turn.key === turnKey);
    if (idx < 0) return;
    const prefixTurns: Array<{ role: 'user' | 'assistant'; text: string }> = [];
    for (let i = 0; i <= idx; i += 1) {
      const turn = groupedTurns[i];
      if (turn.kind === 'user') {
        if (turn.text.trim()) prefixTurns.push({ role: 'user', text: turn.text.trim() });
      } else {
        const body = turn.finalTexts.length > 0
          ? turn.finalTexts.join('\n\n')
          : turn.progressItems[turn.progressItems.length - 1] || '';
        if (body.trim()) prefixTurns.push({ role: 'assistant', text: body.trim() });
      }
    }
    if (prefixTurns.length === 0) return;
    const sourceTitle = resolveHiveSessionTitle(
      activeAgentId,
      selectedSession?.id,
      selectedSession?.title || t('新对话'),
    );
    setReturnRoom(null);
    setForkPromptState(null);
    setBranchContext({ sourceTitle, turns: prefixTurns });
    setSelectedSession({
      id: '__new__',
      title: `${sourceTitle.slice(0, 18)} · ${t('分叉')}`,
      agentId: activeAgentId,
      cwd: selectedSession?.cwd || selectedWorkspacePath || undefined,
      readOnly: activeAgent.readOnly,
    });
    setMessages([]);
    setSessionFileChanges([]);
    setSessionTools([]);
    setTurnStatus(null);
    setNotice('');
    setError('');
  }, [activeAgent.readOnly, activeAgentId, groupedTurns, selectedSession?.cwd, selectedSession?.id, selectedSession?.title, selectedWorkspacePath]);

  async function handlePullRefresh() {
    if (refreshing || transport === 'none') return;
    setRefreshing(true);
    try {
      if (selectedSession && selectedSession.id !== '__new__') {
        await loadMessagesFor(selectedSession, transport, false);
      } else {
        await bootstrap(true);
      }
    } finally {
      setRefreshing(false);
    }
  }

  async function handleLoadMore() {
    if (!codexCursor || loadingMore || transport === 'none' || activeAgentId !== 'codex') return;
    setLoadingMore(true);
    try {
      await loadAgentSessions('codex', transport, codexCursor);
    } catch {
      // Ignore transient pagination failure.
    } finally {
      setLoadingMore(false);
    }
  }

  const uploadHiveFile = useCallback(
    async (input: { name: string; mimeType: string; base64: string }) => {
      if (transport === 'bridge') {
        return uploadDesktopHiveFile(input);
      }
      return uploadDirectHiveFile(input);
    },
    [transport, uploadDesktopHiveFile],
  );

  const handlePickPhoto = useCallback(async () => {
    if (sending) return;
    if (pendingAttachments.length >= MAX_HIVE_ATTACHMENTS) {
      setError(t('最多可同时附加 {0} 个文件。', { '0': String(MAX_HIVE_ATTACHMENTS) }));
      return;
    }
    try {
      setError('');
      const picked = await pickHivePhoto();
      if (picked) {
        setPendingAttachments(prev => [...prev, picked].slice(0, MAX_HIVE_ATTACHMENTS));
        setQuickOpen(false);
        void Haptics.selectionAsync?.().catch(() => undefined);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t('选择图片失败，请重试。'));
    }
  }, [sending, pendingAttachments.length]);

  const handlePickFile = useCallback(async () => {
    if (sending) return;
    if (pendingAttachments.length >= MAX_HIVE_ATTACHMENTS) {
      setError(t('最多可同时附加 {0} 个文件。', { '0': String(MAX_HIVE_ATTACHMENTS) }));
      return;
    }
    try {
      setError('');
      const picked = await pickHiveDocument();
      if (picked) {
        setPendingAttachments(prev => [...prev, picked].slice(0, MAX_HIVE_ATTACHMENTS));
        setQuickOpen(false);
        void Haptics.selectionAsync?.().catch(() => undefined);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t('选择文件失败，请重试。'));
    }
  }, [sending, pendingAttachments.length]);

  const removePendingAttachment = useCallback((id: string) => {
    setPendingAttachments(prev => prev.filter(item => item.id !== id));
  }, []);

  const sessionQueueKey = `${activeAgentId}:${selectedSession?.id || '__new__'}`;
  const currentQueue = queuedBySession[sessionQueueKey] || [];
  const activeWorkspaceCwd = selectedSession?.cwd || selectedWorkspacePath || '';
  const effortLabelMap: Record<HiveReasoningEffort | '', string> = {
    '': t('默认'),
    low: t('低'),
    medium: t('中'),
    high: t('高'),
    xhigh: t('极深'),
  };
  const slashCommands = useMemo(
    () => [
      { command: '/stop', desc: t('停止当前运行中的任务') },
      { command: '/diff', desc: t('查看本次会话的文件改动') },
      { command: '/files', desc: t('浏览当前工作区目录与源码') },
      { command: '/model', desc: t('切换当前 Agent 模型') },
      { command: '/effort', desc: t('调整思考强度（低/中/高/极深）') },
      { command: '/clear', desc: t('开启新会话并清空上下文') },
      { command: '/call', desc: t('打开 AI 来电提醒设置') },
    ],
    [],
  );
  const showSlashMenu = draft.startsWith('/') && !draft.includes(' ') && !draft.includes('\n');
  const matchingSlashCommands = useMemo(() => {
    if (!showSlashMenu) return [];
    const q = draft.trim().toLowerCase();
    return slashCommands.filter(item => item.command.startsWith(q));
  }, [showSlashMenu, draft, slashCommands]);

  async function handleSendPrompt(
    rawText: string,
    clearDraft = true,
    opts?: {
      allowFork?: boolean;
      bypassBusyPrompt?: boolean;
      forceNewSession?: boolean;
      overrideAttachments?: HivePendingAttachment[];
    },
  ) {
    const prompt = rawText.trim();
    const attachmentsToSend = opts?.overrideAttachments
      ? opts.overrideAttachments.slice()
      : (clearDraft ? pendingAttachments.slice() : []);
    if ((!prompt && attachmentsToSend.length === 0) || isReadOnly || transport === 'none') return;

    if (prompt.startsWith('/') && attachmentsToSend.length === 0) {
      const cmd = prompt.split(/\s+/)[0].toLowerCase();
      if (cmd === '/stop') {
        if (clearDraft) setDraft('');
        void handleStopActiveJob();
        return;
      }
      if (cmd === '/diff') {
        if (clearDraft) setDraft('');
        if (sessionFileChanges.length > 0) openDiffViewer(sessionFileChanges, 0);
        else setNotice(t('当前会话暂无文件改动。'));
        return;
      }
      if (cmd === '/files') {
        if (clearDraft) setDraft('');
        setFilesModalOpen(true);
        return;
      }
      if (cmd === '/model') {
        if (clearDraft) setDraft('');
        setModelPickerOpen(true);
        return;
      }
      if (cmd === '/effort') {
        if (clearDraft) setDraft('');
        setEffortPickerOpen(true);
        return;
      }
      if (cmd === '/clear') {
        if (clearDraft) setDraft('');
        setSelectedSession(null);
        setMessages([]);
        setSessionFileChanges([]);
        setSessionTools([]);
        setTurnStatus(null);
        setNotice(t('已开启新会话。'));
        return;
      }
      if (cmd === '/call') {
        if (clearDraft) setDraft('');
        navigation.navigate('CallReminders');
        return;
      }
    }

    const currentIsBusy = Boolean(
      isActiveJobForCurrentSession ||
      isRunningTurn ||
      selectedSession?.running === true ||
      hostRunningSessions.some(r => r.agentId === activeAgentId && r.id === selectedSession?.id),
    );
    if (currentIsBusy && selectedSession && selectedSession.id !== '__new__' && !opts?.bypassBusyPrompt && !opts?.forceNewSession) {
      const enqueueCurrent = () => {
        const qId = `q-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        setQueuedBySession(prev => {
          const existing = prev[sessionQueueKey] || [];
          return {
            ...prev,
            [sessionQueueKey]: [...existing.slice(-7), { id: qId, text: prompt }],
          };
        });
        if (clearDraft) {
          setDraft('');
          if (attachmentsToSend.length > 0) setPendingAttachments([]);
        }
        setNotice(t('已加入待发队列，当前任务完成后自动发送'));
      };
      Alert.alert(
        t('当前会话正在运行'),
        t('你可以将这条消息加入当前会话排队，或立刻新开一个并行会话执行（不会中断当前会话）。'),
        [
          { text: t('取消'), style: 'cancel' },
          {
            text: t('加入排队'),
            onPress: enqueueCurrent,
          },
          {
            text: t('新开会话'),
            onPress: () => {
              void handleSendPromptRef.current?.(prompt, clearDraft, {
                bypassBusyPrompt: true,
                forceNewSession: true,
                overrideAttachments: attachmentsToSend,
              });
            },
          },
        ],
      );
      return;
    }

    if (sendLockRef.current) return;
    sendLockRef.current = true;
    setSending(true);
    setLiveJobDoing('');
    setError('');
    setFailedPrompt('');
    setForkPromptState(null);
    setNotice('');
    Keyboard.dismiss();
    void Haptics.selectionAsync?.().catch(() => undefined);
    const agentId = opts?.forceNewSession ? activeAgentId : (selectedSession?.agentId || activeAgentId);
    const sentSessionKey = activeSessionKey;
    const allowFork = opts?.allowFork === true;
    const outgoingBranch = branchContext;
    const outgoingPrompt = (!prompt.startsWith('/') && outgoingBranch && outgoingBranch.turns.length > 0)
      ? buildHiveBranchPrompt(outgoingBranch.turns, prompt)
      : prompt;

    const appendOptimisticUser = (text: string) => {
      setMessages(prev => {
        const last = prev[prev.length - 1];
        if (last && last.role === 'user' && last.content.trim() === text) return prev;
        return [...prev, { role: 'user', phase: 'prompt', content: text }];
      });
    };

    const startPendingJobWatcher = ({
      jobId,
      mode,
      targetAgentId,
      targetSession,
      initialDoing,
      initialLiveText,
      initialSessionId,
      titleSeed,
    }: {
      jobId: string;
      mode: 'bridge' | 'direct';
      targetAgentId: string;
      targetSession: CodexChat;
      initialDoing?: string;
      initialLiveText?: string;
      initialSessionId?: string;
      titleSeed: string;
    }) => {
      const watchToken = (activeJobTokensRef.current[jobId] || 0) + 1;
      activeJobTokensRef.current[jobId] = watchToken;
      let trackedSessionId = initialSessionId || targetSession.id;
      const startDoing = initialDoing || t('已送达电脑，正在执行…');
      const cleanInitialLive = initialLiveText && !initialLiveText.trim().startsWith('{') ? initialLiveText : '';
      let prevLiveLen = cleanInitialLive.length;
      setActiveJobs(prev => ({
        ...prev,
        [jobId]: {
          jobId,
          agentId: targetAgentId,
          sessionId: trackedSessionId,
          title: titleSeed.slice(0, 48),
          doing: startDoing,
          liveText: cleanInitialLive,
        },
      }));
      setLiveJobDoing(startDoing);
      void refreshHostRunning(mode);

      const isViewingTracked = () => {
        const cur = selectedSessionRef.current;
        if (!cur || activeAgentIdRef.current !== targetAgentId) return false;
        return cur.id === trackedSessionId || cur.id === targetSession.id;
      };

      const removeActiveJob = () => {
        setActiveJobs(prev => {
          if (!prev[jobId]) return prev;
          const next = { ...prev };
          delete next[jobId];
          return next;
        });
      };

      void (async () => {
        // Allow up to 45 min for long coding/reasoning runs without blocking the composer
        const deadline = Date.now() + 2_700_000;
        let transientErrors = 0;
        try {
          while (Date.now() < deadline) {
            await new Promise(resolve => setTimeout(resolve, 1500));
            if (activeJobTokensRef.current[jobId] !== watchToken) return;
            try {
              const polled = mode === 'bridge'
                ? await pollCodexAgentJob(jobId)
                : await pollDirectAgentJob(jobId);
              transientErrors = 0;
              if (activeJobTokensRef.current[jobId] !== watchToken) return;

              const nextDoing = polled.doing || startDoing;
              const rawPolledLive = typeof polled.liveText === 'string' && !polled.liveText.trim().startsWith('{')
                ? polled.liveText
                : '';
              if (polled.sessionId && polled.sessionId !== trackedSessionId) {
                const prevTracked = trackedSessionId;
                trackedSessionId = polled.sessionId;
                const cur = selectedSessionRef.current;
                if (cur && activeAgentIdRef.current === targetAgentId && (cur.id === prevTracked || cur.id === '__new__')) {
                  setSelectedSession({
                    ...cur,
                    id: polled.sessionId,
                    title: cur.id === '__new__' ? titleSeed.slice(0, 32) : cur.title,
                  });
                }
              }
              setActiveJobs(prev =>
                prev[jobId]
                  ? {
                      ...prev,
                      [jobId]: {
                        ...prev[jobId],
                        sessionId: trackedSessionId,
                        doing: nextDoing,
                        liveText: rawPolledLive || prev[jobId].liveText || '',
                      },
                    }
                  : prev,
              );
              if (isViewingTracked()) {
                setLiveJobDoing(nextDoing);
                if (rawPolledLive && rawPolledLive.length > prevLiveLen) {
                  prevLiveLen = rawPolledLive.length;
                  if (userNearBottomRef.current) scheduleScrollToBottom(true);
                }
              }

              if (polled.status === 'done') {
                removeActiveJob();
                void refreshHostRunning(mode);
                void triggerHiveJobCallReminder({
                  agentName: targetAgentId,
                  status: 'done',
                  summary: (polled.reply || '').slice(0, 120),
                });
                if (isViewingTracked()) {
                  setLiveJobDoing('');
                  if (polled.reply) {
                    setMessages(prev => {
                      const last = prev[prev.length - 1];
                      if (last && last.role === 'assistant' && last.content.trim() === polled.reply!.trim()) return prev;
                      return [...prev, { role: 'assistant', phase: 'final', content: polled.reply! }];
                    });
                  }
                }
                const rows = await loadAgentSessions(targetAgentId, mode).catch(() => [] as CodexChat[]);
                const finalId = polled.sessionId || (trackedSessionId !== '__new__' ? trackedSessionId : '');
                if (isViewingTracked()) {
                  const matched = finalId ? rows.find(item => item.id === finalId) : null;
                  const resolvedSess = matched || (finalId
                    ? { ...targetSession, id: finalId, title: targetSession.id === '__new__' ? titleSeed.slice(0, 32) : targetSession.title }
                    : targetSession);
                  if (finalId && selectedSessionRef.current?.id !== finalId) {
                    setSelectedSession(resolvedSess);
                  }
                  if (resolvedSess.id && resolvedSess.id !== '__new__') {
                    await loadMessagesFor(resolvedSess, mode, true);
                  }
                  scheduleScrollToBottom(true);
                }
                const candidateKeys = [
                  `${targetAgentId}:${finalId || trackedSessionId}`,
                  `${targetAgentId}:${targetSession.id}`,
                ];
                let nextQueued: { id: string; text: string } | null = null;
                setQueuedBySession(prev => {
                  const next = { ...prev };
                  for (const k of candidateKeys) {
                    const list = next[k];
                    if (list && list.length > 0) {
                      nextQueued = list[0];
                      const rest = list.slice(1);
                      if (rest.length > 0) next[k] = rest;
                      else delete next[k];
                      break;
                    }
                  }
                  return next;
                });
                if (nextQueued) {
                  const toSend = (nextQueued as { id: string; text: string }).text;
                  setTimeout(() => {
                    void handleSendPromptRef.current?.(toSend, false, { bypassBusyPrompt: true });
                  }, 350);
                }
                return;
              }
              if (polled.status === 'aborted') {
                removeActiveJob();
                void refreshHostRunning(mode);
                if (isViewingTracked()) {
                  setLiveJobDoing('');
                  setNotice(t('已停止当前任务'));
                  const finalId = polled.sessionId || (trackedSessionId !== '__new__' ? trackedSessionId : '');
                  if (finalId && finalId !== '__new__') {
                    await loadMessagesFor({ ...targetSession, id: finalId }, mode, true).catch(() => undefined);
                  }
                }
                return;
              }
              if (polled.status === 'error') {
                if (polled.code === 'session_fork_required') {
                  removeActiveJob();
                  void refreshHostRunning(mode);
                  if (isViewingTracked()) {
                    setLiveJobDoing('');
                    setForkPromptState({
                      prompt,
                      attachments: attachmentsToSend,
                      agentId: targetAgentId,
                      sessionId: trackedSessionId,
                      reason: polled.reason || 'busy',
                      message: polled.error || t('当前会话无法原位继续，你可以重连桌面管道或手动选择「另开续聊」。'),
                    });
                  }
                  return;
                }
                throw new Error(polled.error || t('消息发送失败，请重试。'));
              }
            } catch (pollErr) {
              const status = (pollErr as { status?: number })?.status;
              if (status === 400 || status === 404 || status === 401 || status === 403 || status === 409) {
                throw pollErr;
              }
              transientErrors += 1;
              if (transientErrors >= 6) throw pollErr;
            }
          }
          throw new Error(t('任务仍在电脑后台运行，请下拉刷新查看最新结果。'));
        } catch (bgErr) {
          if (activeJobTokensRef.current[jobId] !== watchToken) return;
          removeActiveJob();
          void refreshHostRunning(mode);
          const errMsg = bgErr instanceof Error ? bgErr.message : t('任务状态同步中断，请下拉刷新确认。');
          void triggerHiveJobCallReminder({
            agentName: targetAgentId,
            status: 'failed',
            summary: errMsg.slice(0, 120),
          });
          if (isViewingTracked()) {
            setLiveJobDoing('');
            setError(errMsg);
          }
        }
      })();
    };

    try {
      let uploaded: HiveUploadedAttachment[] = [];
      if (attachmentsToSend.length > 0) {
        setLiveJobDoing(t('正在上传附件到电脑…'));
        uploaded = await uploadHivePendingAttachments(attachmentsToSend, uploadHiveFile);
        setLiveJobDoing('');
      }
      const attachmentSummary = uploaded.length
        ? `${prompt ? '\n' : ''}[${t('附件')}: ${uploaded.map(a => a.name).join('、')}]`
        : '';
      const optimisticUserText = `${prompt}${attachmentSummary}`.trim();
      const titleSeed = prompt || uploaded[0]?.name || t('新对话');

      if (!opts?.forceNewSession && agentId === 'codex' && selectedSession && selectedSession.id !== '__new__' && uploaded.length === 0 && !reasoningEffort && permissionMode === 'default') {
        const targetSession = selectedSession;
        const prevCount = messages.length;
        appendOptimisticUser(optimisticUserText);
        if (clearDraft) setDraft('');
        if (outgoingBranch) setBranchContext(null);
        setQuickOpen(false);
        userNearBottomRef.current = true;
        scheduleScrollToBottom(true);

        const res = transport === 'bridge'
          ? await sendCodexMessage(targetSession.id, outgoingPrompt, allowFork)
          : await sendDirectHiveMessage(targetSession.id, outgoingPrompt, allowFork);
        if (res?.status === 'pending' && res.jobId) {
          startPendingJobWatcher({
            jobId: res.jobId,
            mode: transport,
            targetAgentId: 'codex',
            targetSession,
            initialDoing: res.doing,
            initialLiveText: res.liveText,
            initialSessionId: res.sessionId,
            titleSeed,
          });
          setNotice(t('已送达电脑 Codex，后台执行中（可随时下拉刷新查看进度）'));
          return;
        }
        if (res?.status === 'ambiguous') {
          setError(t('消息可能已经送达，请刷新确认，不要重复发送。'));
          return;
        }
        if (res?.reply) {
          setMessages(prev => [...prev, { role: 'assistant', phase: 'final', content: res.reply! }]);
          if (res.sessionId && res.sessionId !== targetSession.id) {
            const nextSession: CodexChat = { ...targetSession, id: res.sessionId };
            setSelectedSession(nextSession);
            setTimeout(() => {
              void loadAgentSessions('codex', transport);
              void loadMessagesFor(nextSession, transport, true);
            }, 800);
          } else {
            setTimeout(() => {
              void loadMessagesFor(targetSession, transport, true);
            }, 800);
          }
        } else {
          setNotice(t('已发送到电脑 Codex，正在等待回复…'));
          setTimeout(() => {
            void loadMessagesFor(targetSession, transport, true);
          }, prevCount >= 0 ? 1800 : 1200);
        }
      } else {
        const activeSess: CodexChat = opts?.forceNewSession
          ? {
              id: '__new__',
              title: titleSeed.slice(0, 26),
              agentId,
              cwd: selectedSession?.cwd || selectedWorkspacePath || undefined,
              readOnly: false,
            }
          : (selectedSession || {
              id: '__new__',
              title: titleSeed.slice(0, 26),
              agentId,
              cwd: selectedWorkspacePath || undefined,
              readOnly: false,
            });
        if (opts?.forceNewSession) {
          setMessages([{ role: 'user', phase: 'prompt', content: optimisticUserText }]);
          setSessionFileChanges([]);
          setSessionTools([]);
          setTurnStatus(null);
          setSelectedSession({ ...activeSess, id: '__new__', title: titleSeed.slice(0, 26) });
        } else {
          if (!selectedSession || selectedSession.id === '__new__') {
            setSelectedSession({ ...activeSess, id: '__new__', title: titleSeed.slice(0, 26) });
          }
          appendOptimisticUser(optimisticUserText);
        }
        if (clearDraft) {
          setDraft('');
          if (attachmentsToSend.length > 0) setPendingAttachments([]);
        }
        if (outgoingBranch) setBranchContext(null);
        setQuickOpen(false);
        userNearBottomRef.current = true;
        scheduleScrollToBottom(true);

        const payload = {
          agent: agentId,
          ...(activeSess.id && activeSess.id !== '__new__' ? { threadId: activeSess.id } : { threadId: '__new__' }),
          prompt: outgoingPrompt,
          ...(currentModel && currentModel !== 'default' ? { model: currentModel } : {}),
          ...(activeSess.cwd || selectedWorkspacePath ? { cwd: activeSess.cwd || selectedWorkspacePath } : {}),
          ...(permissionMode !== 'default' ? { permissionMode } : {}),
          ...(reasoningEffort ? { reasoningEffort } : {}),
          ...(uploaded.length
            ? { attachments: uploaded.map(({ name, mime, path }) => ({ name, mime, path })) }
            : {}),
          ...(allowFork ? { allowFork: true } : {}),
        };
        const res = transport === 'bridge'
          ? await sendCodexAgentMessage(payload)
          : await sendDirectAgentMessage(payload);
        if (res?.status === 'pending' && res.jobId) {
          startPendingJobWatcher({
            jobId: res.jobId,
            mode: transport,
            targetAgentId: agentId,
            targetSession: activeSess,
            initialDoing: res.doing,
            initialLiveText: res.liveText,
            initialSessionId: res.sessionId,
            titleSeed,
          });
          setNotice(t('已送达电脑端，正在后台执行…'));
          return;
        }
        if (res?.status === 'ambiguous') {
          setError(t('指令执行超时，请下拉刷新核对结果，勿重复发送。'));
          return;
        }
        if (res.reply) {
          setMessages(prev => [...prev, { role: 'assistant', phase: 'final', content: res.reply! }]);
        }
        const rows = await loadAgentSessions(agentId, transport);
        if (activeSess.id === '__new__') {
          const matched = res.sessionId ? rows.find(item => item.id === res.sessionId) : null;
          if (matched) {
            setSelectedSession(matched);
          } else if (res.sessionId) {
            setSelectedSession({
              ...activeSess,
              id: res.sessionId,
              title: titleSeed.slice(0, 32),
            });
          } else if (rows[0]) {
            setSelectedSession(rows[0]);
          }
        } else if (res.sessionId && res.sessionId !== activeSess.id) {
          const matched = rows.find(item => item.id === res.sessionId);
          setSelectedSession(
            matched || {
              ...activeSess,
              id: res.sessionId,
              title: `${activeSess.title}（续）`,
            },
          );
          if (agentId === 'antigravity') {
            setNotice(t('Antigravity 官方接口暂不支持直接写入旧对话，已携带上下文创建续聊会话。'));
          }
        } else {
          await loadMessagesFor(activeSess, transport, true);
        }
      }
      scheduleScrollToBottom(true);
    } catch (err) {
      const errAny = err as { code?: string; status?: number; reason?: string; message?: string };
      if (errAny?.code === 'session_fork_required' || errAny?.status === 409) {
        if (errAny?.code === 'session_fork_required') {
          setForkPromptState({
            prompt,
            attachments: attachmentsToSend,
            agentId,
            sessionId: selectedSession?.id || '__new__',
            reason: errAny.reason || 'busy',
            message: errAny.message || t('当前会话无法原位继续，你可以重连桌面管道或手动选择「另开续聊」。'),
          });
          setError('');
          setFailedPrompt('');
          return;
        }
      }
      if (outgoingBranch) setBranchContext(outgoingBranch);
      if (clearDraft) {
        if (prompt) {
          setHiveDraft(sentSessionKey, prompt);
          if (activeSessionKeyRef.current === sentSessionKey) setDraftState(prompt);
        }
        if (attachmentsToSend.length > 0) {
          setHiveDraftAttachments(sentSessionKey, attachmentsToSend);
          if (activeSessionKeyRef.current === sentSessionKey) setPendingAttachmentsState(attachmentsToSend);
        }
      }
      if (prompt) setFailedPrompt(prompt);
      setError(err instanceof Error ? err.message : t('消息发送失败，请重试。'));
    } finally {
      sendLockRef.current = false;
      setSending(false);
    }
  }
  handleSendPromptRef.current = handleSendPrompt;

  const handleStopActiveJob = useCallback(async () => {
    if (!activeJob || stoppingJob || transport === 'none') return;
    setStoppingJob(true);
    void Haptics.impactAsync?.(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    const jobSnapshot = activeJob;
    try {
      if (transport === 'bridge') {
        await stopCodexAgentJob({
          jobId: jobSnapshot.jobId,
          agent: jobSnapshot.agentId,
          threadId: jobSnapshot.sessionId !== '__new__' ? jobSnapshot.sessionId : undefined,
        });
      } else {
        await stopDirectAgentJob({
          jobId: jobSnapshot.jobId,
          agent: jobSnapshot.agentId,
          threadId: jobSnapshot.sessionId !== '__new__' ? jobSnapshot.sessionId : undefined,
        });
      }
      activeJobTokensRef.current[jobSnapshot.jobId] = (activeJobTokensRef.current[jobSnapshot.jobId] || 0) + 1;
      setActiveJobs(prev => {
        if (!prev[jobSnapshot.jobId]) return prev;
        const next = { ...prev };
        delete next[jobSnapshot.jobId];
        return next;
      });
      setLiveJobDoing('');
      setNotice(t('已停止当前任务'));
      if (jobSnapshot.sessionId && jobSnapshot.sessionId !== '__new__') {
        await loadMessagesFor(
          { ...(selectedSessionRef.current || { id: jobSnapshot.sessionId, title: '' }), id: jobSnapshot.sessionId, agentId: jobSnapshot.agentId },
          transport,
          true,
        ).catch(() => undefined);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t('停止任务失败。'));
    } finally {
      setStoppingJob(false);
    }
  }, [activeJob, stoppingJob, transport, stopCodexAgentJob, loadMessagesFor]);

  async function handleConnectDirect() {
    setConnecting(true);
    setError('');
    setNotice('');
    try {
      const next = await connectHive({ endpoint, token });
      setDirectStatus(next);
      if (next.ok) {
        setToken('');
        setNotice(t('电脑 Companion 已连接。'));
        await bootstrap(true);
      } else {
        setError(next.error || t('Companion 暂不可用。'));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t('连接蜂巢失败，请检查地址和 token。'));
    } finally {
      setConnecting(false);
    }
  }

  async function handleDisconnectDirect() {
    await disconnectHive();
    setDirectStatus({ ok: true, connected: false, credentialStored: false, state: 'not_configured', endpoint: '' });
    setEndpoint('');
    setToken('');
    setNotice(t('蜂巢直连已断开。'));
    await bootstrap(true);
  }

  const ensureAgentSessionsForRoom = useCallback(async (agentId: string) => {
    if (transport === 'none') return;
    if ((sessionsByAgent[agentId] || []).length) return;
    try {
      await loadAgentSessions(agentId, transport);
    } catch {
      // Ignore if agent has no sessions.
    }
  }, [transport, sessionsByAgent, loadAgentSessions]);

  const handleCreateDesktopRoom = useCallback(
    async (input: CreateDesktopHiveRoomInput): Promise<DesktopHiveRoom> => {
      const res = transport === 'bridge'
        ? await createDesktopHiveRoom(input)
        : await createDirectDesktopHiveRoom(input);
      return res.room;
    },
    [transport, createDesktopHiveRoom],
  );

  const handleGetDesktopRoom = useCallback(
    async (roomId: string): Promise<DesktopHiveRoom> => {
      const res = transport === 'bridge'
        ? await getDesktopHiveRoom(roomId)
        : await getDirectDesktopHiveRoom(roomId);
      return res.room;
    },
    [transport, getDesktopHiveRoom],
  );

  const handleSayDesktopRoom = useCallback(
    async (
      roomId: string,
      text: string,
      toSeatIds?: string[],
      attachments?: Array<{ name: string; mime?: string; path: string }>,
    ): Promise<DesktopHiveRoom> => {
      const res = transport === 'bridge'
        ? await sayDesktopHiveRoom(roomId, text, toSeatIds, attachments)
        : await sayDirectDesktopHiveRoom(roomId, text, toSeatIds, attachments);
      return res.room;
    },
    [transport, sayDesktopHiveRoom],
  );

  const handleAddDesktopRoomTask = useCallback(
    async (roomId: string, title: string, assigneeSeatId?: string, details?: string): Promise<DesktopHiveRoom> => {
      const res = transport === 'bridge'
        ? await addDesktopHiveRoomTask(roomId, title, assigneeSeatId, details)
        : await addTaskDirectDesktopHiveRoom(roomId, title, assigneeSeatId, details);
      return res.room;
    },
    [transport, addDesktopHiveRoomTask],
  );

  const handleDeleteDesktopRoom = useCallback(
    async (roomId: string): Promise<void> => {
      if (transport === 'bridge') await deleteDesktopHiveRoom(roomId);
      else await deleteDirectDesktopHiveRoom(roomId);
    },
    [transport, deleteDesktopHiveRoom],
  );

  const handleStopDesktopRoom = useCallback(
    async (roomId: string): Promise<DesktopHiveRoom> => {
      const res = transport === 'bridge'
        ? await stopDesktopHiveRoom(roomId)
        : await stopDirectDesktopHiveRoom(roomId);
      return res.room;
    },
    [transport, stopDesktopHiveRoom],
  );

  const handleUpdateDesktopSeat = useCallback(
    async (input: {
      roomId: string;
      seatId: string;
      action: 'mode' | 'model' | 'effort' | 'workspace' | 'add' | 'rebind' | 'swap' | 'remove' | 'rename';
      permissionMode?: HivePermissionMode;
      reasoningEffort?: HiveReasoningEffort | '';
      workspaceCwd?: string;
      useWorktree?: boolean;
      reset?: boolean;
      agentId?: string;
      label?: string;
      model?: string;
    }): Promise<DesktopHiveRoom> => {
      const res = transport === 'bridge'
        ? await updateDesktopHiveSeat(input)
        : await updateDirectDesktopHiveSeat(input);
      return res.room;
    },
    [transport, updateDesktopHiveSeat],
  );

  const handleTaskActionDesktopRoom = useCallback(
    async (input: {
      roomId: string;
      taskId: string;
      action: 'reassign' | 'note';
      assigneeSeatId?: string;
      note?: string;
    }): Promise<DesktopHiveRoom> => {
      const res = transport === 'bridge'
        ? await taskActionDesktopHiveRoom(input)
        : await taskActionDirectDesktopHiveRoom(input);
      return res.room;
    },
    [transport, taskActionDesktopHiveRoom],
  );

  const handleAnswerAskDesktopRoom = useCallback(
    async (input: {
      roomId: string;
      askId?: string;
      decision: 'allow' | 'allow_room' | 'deny' | 'answer' | 'allow_all';
      text?: string;
    }): Promise<DesktopHiveRoom> => {
      const res = transport === 'bridge'
        ? await answerAskDesktopHiveRoom(input)
        : await answerAskDirectDesktopHiveRoom(input);
      return res.room;
    },
    [transport, answerAskDesktopHiveRoom],
  );

  const handleDeleteSession = useCallback(
    async (agentId: string, session: CodexChat) => {
      try {
        setError('');
        if (transport === 'bridge') {
          await deleteCodexAgentThread(agentId, session.id);
        } else {
          await deleteDirectAgentThread(agentId, session.id);
        }
        setSessionsByAgent(prev => ({
          ...prev,
          [agentId]: (prev[agentId] || []).filter(item => item.id !== session.id),
        }));
        if (selectedSession?.id === session.id) {
          setSelectedSession(null);
          setMessages([]);
          setSessionFileChanges([]);
          setSessionTools([]);
          setTurnStatus(null);
        }
        setNotice(t('已同步删除电脑端会话'));
      } catch (err) {
        setError(err instanceof Error ? err.message : t('删除电脑端会话失败'));
      }
    },
    [transport, deleteCodexAgentThread, selectedSession],
  );

  const handleOpenMemberChat = useCallback(
    (member: HiveRoomMember, room: { id: string; title: string }) => {
      setReturnRoom(room);
      setActiveAgentId(member.agentId);
      const list = sessionsByAgent[member.agentId] || [];
      const found = member.sessionId ? list.find(item => item.id === member.sessionId) : null;
      if (found) {
        setSelectedSession(found);
      } else if (member.sessionId) {
        setSelectedSession({
          id: member.sessionId,
          title: member.sessionTitle || member.label,
          agentId: member.agentId,
          readOnly: false,
        });
      } else if (list.length > 0) {
        setSelectedSession(list[0]);
      } else {
        setSelectedSession({
          id: '__new__',
          title: t('新对话'),
          agentId: member.agentId,
          cwd: selectedWorkspacePath || undefined,
          readOnly: false,
        });
      }
      if (transport !== 'none') {
        void loadAgentSessions(member.agentId, transport).catch(() => undefined);
      }
    },
    [sessionsByAgent, selectedWorkspacePath, transport, loadAgentSessions],
  );

  async function handleRunSecondLook(input: { reviewers: string[]; focus: string }) {
    if (secondLookBusy || transport === 'none') return;
    setSecondLookBusy(true);
    setError('');
    try {
      const recentContext = messages
        .slice(-6)
        .map(m => `${m.role === 'user' ? '用户' : activeAgent.displayName}: ${cleanCodexDisplayText(m.content).slice(0, 700)}`)
        .join('\n\n');
      const diffSummary = sessionFileChanges.length
        ? `\n改动文件：${sessionFileChanges.map(f => `${f.path} (+${f.added}/-${f.removed})`).join(', ')}`
        : '';
      const payload = {
        selfAgent: activeAgent.agentId,
        reviewers: input.reviewers,
        contextSummary: `${recentContext}${diffSummary}`.trim() || (selectedSession?.title || ''),
        focus: input.focus,
        cwd: selectedSession?.cwd || selectedWorkspacePath || undefined,
      };
      const res = transport === 'bridge'
        ? await runDesktopSecondLook(payload)
        : await runDirectSecondLook(payload);
      setSecondLookResult(res);
      setSecondLookOpen(false);
      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 80);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('独立复核请求失败，请重试。'));
    } finally {
      setSecondLookBusy(false);
    }
  }

  async function copyMessage(index: number, content: string) {
    await Clipboard.setStringAsync(cleanCodexDisplayText(content));
    void Haptics.notificationAsync?.(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    setCopiedIndex(index);
    setTimeout(() => setCopiedIndex(curr => (curr === index ? null : curr)), 1500);
  }

  function openDiffViewer(changes: CodexFileChange[], index = 0) {
    if (!changes.length) return;
    setDiffModal({ visible: true, changes, index });
  }

  function handleScroll(e: NativeSyntheticEvent<NativeScrollEvent>) {
    const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
    const distanceFromBottom = contentSize.height - (contentOffset.y + layoutMeasurement.height);
    userNearBottomRef.current = distanceFromBottom <= 140;
    setShowScrollBottom(distanceFromBottom > 180);
  }

  function handleChatContentSizeChange() {
    if (!pendingInitialScrollRef.current || loadingMessages || !messages.length) return;
    scrollRef.current?.scrollToEnd({ animated: false });
    if (initialScrollTimerRef.current) clearTimeout(initialScrollTimerRef.current);
    initialScrollTimerRef.current = setTimeout(() => {
      pendingInitialScrollRef.current = false;
      initialScrollTimerRef.current = null;
    }, 420);
  }

  const transportLabel = directConnected
    ? t('已连接 · HTTPS 直连')
    : bridgeConnected
      ? t('已连接 · 经由桥接')
      : t('未连接');

  const activeSessionProject = useMemo(() => {
    if (selectedSession && selectedSession.id !== '__new__') {
      return chatProject(selectedSession);
    }
    if (selectedWorkspacePath) {
      return selectedWorkspaceLabel;
    }
    return '';
  }, [selectedSession, selectedWorkspacePath, selectedWorkspaceLabel]);

  const centerSubtitle = [
    activeAgent.displayName,
    activeSessionProject || hostName || (connected ? t('电脑端') : t('未连接')),
  ]
    .filter(Boolean)
    .join(' · ');

  const isRunningTurn = turnStatus === 'inProgress' || selectedSession?.status?.type === 'active' || selectedSession?.running === true;
  const allRunningSessions = useMemo<HiveRunningSession[]>(() => {
    const map = new Map<string, HiveRunningSession>();
    for (const item of hostRunningSessions) {
      if (!item?.id || !item?.agentId) continue;
      map.set(`${item.agentId}:${item.id}`, item);
    }
    for (const job of Object.values(activeJobs)) {
      const key = `${job.agentId}:${job.sessionId}`;
      const existing = map.get(key);
      map.set(key, {
        id: job.sessionId,
        agentId: job.agentId,
        title: job.title || existing?.title || job.sessionId,
        cwd: existing?.cwd,
        project: existing?.project,
        doing: job.doing || existing?.doing || t('正在执行…'),
        updatedAt: Date.now(),
        jobId: job.jobId,
        source: 'job',
      });
    }
    for (const row of currentSessions) {
      if (row.running !== true && row.status?.type !== 'active') continue;
      const key = `${activeAgentId}:${row.id}`;
      if (!map.has(key)) {
        map.set(key, {
          id: row.id,
          agentId: activeAgentId,
          title: row.title || row.id,
          cwd: row.cwd,
          project: chatProject(row) || undefined,
          doing: row.doing || t('正在运行…'),
          updatedAt: row.updatedAt || Date.now(),
          source: 'disk',
        });
      }
    }
    return [...map.values()].sort((a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0));
  }, [hostRunningSessions, activeJobs, currentSessions, activeAgentId]);

  const totalRunningCount = allRunningSessions.length;

  // Auto-drain queued message when a host-started running session becomes idle.
  useEffect(() => {
    const busyNow = Boolean(
      isActiveJobForCurrentSession ||
      isRunningTurn ||
      hostRunningSessions.some(r => r.agentId === activeAgentId && r.id === selectedSession?.id),
    );
    const prev = prevBusyRef.current;
    prevBusyRef.current = { key: sessionQueueKey, busy: busyNow };
    if (prev.key === sessionQueueKey && prev.busy && !busyNow && !sending) {
      const queueList = queuedBySession[sessionQueueKey];
      if (queueList && queueList.length > 0) {
        const nextItem = queueList[0];
        setQueuedBySession(cur => {
          const rest = (cur[sessionQueueKey] || []).slice(1);
          const next = { ...cur };
          if (rest.length > 0) next[sessionQueueKey] = rest;
          else delete next[sessionQueueKey];
          return next;
        });
        setTimeout(() => {
          void handleSendPromptRef.current?.(nextItem.text, false, { bypassBusyPrompt: true });
        }, 350);
      }
    }
  }, [isActiveJobForCurrentSession, isRunningTurn, hostRunningSessions, activeAgentId, selectedSession?.id, sessionQueueKey, sending, queuedBySession]);

  const handleSelectRunningSession = useCallback(
    (item: HiveRunningSession) => {
      setReturnRoom(null);
      setForkPromptState(null);
      setNotice('');
      setActiveAgentId(item.agentId);
      const cached = (sessionsByAgent[item.agentId] || []).find(s => s.id === item.id);
      setSelectedSession(cached || {
        id: item.id,
        title: item.title || item.id,
        cwd: item.cwd,
        project: runningSessionProject(item) || undefined,
        agentId: item.agentId,
        status: { type: 'active' },
        running: true,
        doing: item.doing,
        updatedAt: item.updatedAt,
        readOnly: false,
      });
      if (transport !== 'none') {
        void loadAgentSessions(item.agentId, transport).catch(() => undefined);
      }
    },
    [sessionsByAgent, transport, loadAgentSessions],
  );

  return (
    <View style={[styles.root, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
      <ThemeBackdrop />
      {/* DSH Go Screenshot 4 Top Bar: ≡ | [Title / Host] | [Model ⌄] | [Hive Graph] */}
      <View style={styles.topBar}>
        <Pressable
          testID="hive-menu-btn"
          accessibilityRole="button"
          accessibilityLabel={t('打开会话列表')}
          onPress={() => setDrawerOpen(true)}
          style={({ pressed }) => [styles.circleBtn, pressed && styles.pressed]}
        >
          <MenuIcon size={18} color={C.text} />
          {totalRunningCount > 0 ? (
            <View testID="hive-menu-running-badge" style={[styles.menuRunningDot, { backgroundColor: statusPalette.online }]}>
              <Text style={styles.roomBadgeText}>{totalRunningCount > 9 ? '9+' : totalRunningCount}</Text>
            </View>
          ) : null}
        </Pressable>

        <Pressable
          testID="hive-title-capsule"
          accessibilityRole="button"
          onPress={() => setOverviewOpen(true)}
          style={({ pressed }) => [styles.titleCapsule, pressed && styles.pressed]}
        >
          <Text style={styles.capsuleTitle} numberOfLines={1}>
            {resolveHiveSessionTitle(activeAgentId, selectedSession?.id, selectedSession?.title || t('新对话'))}
          </Text>
          <View style={styles.capsuleSubRow}>
            <View
              style={[
                styles.liveDot,
                {
                  backgroundColor: connected
                    ? (isRunningTurn || sending || isActiveJobForCurrentSession ? statusPalette.busy : statusPalette.online)
                    : C.text3,
                },
              ]}
            />
            <Text style={styles.capsuleSub} numberOfLines={1}>
              {centerSubtitle}
            </Text>
          </View>
        </Pressable>

        {connected ? (
          <Pressable
            testID="hive-top-model-pill"
            accessibilityRole="button"
            onPress={() => setModelPickerOpen(true)}
            style={({ pressed }) => [styles.topModelPill, pressed && styles.pressed]}
          >
            <Text style={styles.topModelText} numberOfLines={1}>
              {currentModel === 'default' ? t('默认模型') : currentModel.replace(/^auto\//, '')}
            </Text>
            <Text style={styles.topModelChevron}>⌄</Text>
          </Pressable>
        ) : null}

        <Pressable
          testID="hive-rooms-btn"
          accessibilityRole="button"
          accessibilityLabel={t('拉一个群')}
          onPress={() => setRoomsOpen(true)}
          style={({ pressed }) => [styles.circleBtn, pressed && styles.pressed]}
        >
          <HiveIcon size={17} color={C.text} />
          {desktopRooms.length > 0 ? (
            <View style={styles.roomBadgeDot}>
              <Text style={styles.roomBadgeText}>{Math.min(desktopRooms.length, 9)}</Text>
            </View>
          ) : null}
        </Pressable>
      </View>

      {/* Cross-agent running sessions bar so multiple concurrent desktop runs are all 1-tap visible */}
      {connected && allRunningSessions.length > 0 ? (
        <ScrollView
          horizontal
          testID="hive-running-strip"
          showsHorizontalScrollIndicator={false}
          style={styles.runningStripBar}
          contentContainerStyle={styles.runningStripContent}
        >
          {allRunningSessions.map(item => {
            const isCurrent = item.agentId === activeAgentId && item.id === selectedSession?.id;
            const agentLabel = agents.find(a => a.agentId === item.agentId)?.displayName || item.agentId;
            const projLabel = runningSessionProject(item) || t('未指定项目');
            return (
              <Pressable
                key={`${item.agentId}:${item.id}`}
                accessibilityRole="button"
                accessibilityState={{ selected: isCurrent }}
                onPress={() => handleSelectRunningSession(item)}
                style={({ pressed }) => [
                  styles.runningStripPill,
                  isCurrent && styles.runningStripPillActive,
                  pressed && styles.pressed,
                ]}
              >
                <View style={[styles.runningStripDot, { backgroundColor: statusPalette.online }]} />
                <AgentBrandBadge agentId={item.agentId} size={15} />
                <View style={styles.runningStripCopy}>
                  <Text
                    style={[styles.runningStripMeta, isCurrent && styles.runningStripTextActive]}
                    numberOfLines={1}
                  >
                    {`${agentLabel} · ${projLabel}`}
                  </Text>
                  <Text
                    style={[styles.runningStripText, isCurrent && styles.runningStripTextActive]}
                    numberOfLines={1}
                  >
                    {resolveHiveSessionTitle(item.agentId, item.id, item.title || item.id)}
                  </Text>
                </View>
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}

      {/* Return-to-Room floating pill when navigated from a Hive Room member */}
      {returnRoom ? (
        <View style={styles.returnRoomRow}>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              setReopenRoomId(returnRoom.id);
              setRoomsOpen(true);
            }}
            style={({ pressed }) => [styles.returnRoomPill, pressed && styles.pressed]}
          >
            <BackIcon size={12} color={C.blue} />
            <HiveIcon size={13} color={C.blue} />
            <Text style={styles.returnRoomText} numberOfLines={1}>
              {t('回到群「{0}」', { '0': returnRoom.title })}
            </Text>
          </Pressable>
        </View>
      ) : null}

      {/* New artifact arrival banner while inside Hive */}
      {artifactArrivalNotice && transport === 'direct' ? (
        <View style={styles.artifactNoticeBar} testID="hive-artifact-arrival-banner">
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              setArtifactArrivalNotice('');
              setArtifactsOpen(true);
            }}
            style={({ pressed }) => [styles.artifactNoticeMain, pressed && styles.pressed]}
          >
            <Text style={styles.artifactNoticeText} numberOfLines={1}>
              {artifactArrivalNotice}
            </Text>
            <Text style={styles.artifactNoticeAction}>{t('查看')}</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('关闭')}
            onPress={() => setArtifactArrivalNotice('')}
            hitSlop={8}
            style={({ pressed }) => [styles.artifactNoticeClose, pressed && styles.pressed]}
          >
            <CloseIcon size={11} color={C.text2} />
          </Pressable>
        </View>
      ) : null}

      {/* Active download progress banner when WorkspaceFilesModal is closed */}
      {artifactTransferStatus && !filesModalOpen ? (
        <View style={styles.artifactProgressBar} testID="hive-artifact-progress-banner">
          <ActivityIndicator size="small" color={C.blue} />
          <Text style={styles.artifactProgressText} numberOfLines={1}>
            {artifactTransferStatus}
          </Text>
        </View>
      ) : null}

      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={0}
      >
        <View style={styles.flex}>
          {!connected && (!selectedSession || messages.length === 0) ? (
            <View style={styles.emptyStage}>
              <View style={styles.emptyIconWrap}>
                <HiveIcon size={28} color={INK.onPaper} />
              </View>
              <Text style={styles.emptyHeading}>{t('连接电脑端 Agent 蜂巢')}</Text>
              <Text style={styles.emptyDesc}>
                {t('连接电脑 Companion 后，可直接在手机操控 Codex、Claude、DSH 与 Antigravity，浏览文件改动 Diff 并拉起多 Agent 分工蜂巢群。')}
              </Text>
              <View style={styles.emptyActions}>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setConnectionOpen(true)}
                  style={({ pressed }) => [styles.primaryPill, pressed && styles.pressed]}
                >
                  <Text style={styles.primaryPillText}>{t('配置电脑连接')}</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => void bootstrap(true)}
                  style={({ pressed }) => [styles.secondaryPill, pressed && styles.pressed]}
                >
                  <Text style={styles.secondaryPillText}>{t('重试连接')}</Text>
                </Pressable>
                {offlineSnapshots.length > 0 ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => setOverviewOpen(true)}
                    style={({ pressed }) => [styles.secondaryPill, pressed && styles.pressed]}
                  >
                    <Text style={styles.secondaryPillText}>
                      {t('查看离线副本 ({0})', { '0': String(offlineSnapshots.length) })}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            </View>
          ) : isWelcomeView ? (
            /* DSH Go Screenshot 4 Welcome / New Conversation Stage */
            <ScrollView
              style={styles.flex}
              contentContainerStyle={styles.welcomeBody}
              keyboardShouldPersistTaps="handled"
              refreshControl={
                <RefreshControl refreshing={refreshing} onRefresh={() => void handlePullRefresh()} tintColor={C.text2} />
              }
            >
              <View style={styles.welcomeHero}>
                <AgentBrandBadge agentId={activeAgent.agentId} size={52} />
                <Text style={styles.welcomeTitle}>{activeAgent.displayName}</Text>
                <Text style={styles.welcomeSub}>{agentSubtitle(activeAgent.agentId)}</Text>

                {/* Inline 3-pill selector row: Agent | Permission | Folder */}
                <View style={styles.welcomeSelectorRow}>
                  <Pressable
                    testID="hive-welcome-agent-btn"
                    accessibilityRole="button"
                    onPress={() => setAgentPickerOpen(true)}
                    style={({ pressed }) => [styles.inlineSelectorBtn, pressed && styles.pressed]}
                  >
                    <CpuIcon size={14} color={C.text2} />
                    <Text style={styles.inlineSelectorText} numberOfLines={1}>
                      {activeAgent.displayName}
                    </Text>
                    <Text style={styles.inlineSelectorChevron}>⌄</Text>
                  </Pressable>

                  <Pressable
                    testID="hive-welcome-perm-btn"
                    accessibilityRole="button"
                    onPress={() => setPermPickerOpen(true)}
                    style={({ pressed }) => [styles.inlineSelectorBtn, pressed && styles.pressed]}
                  >
                    <HivePermissionIcon mode={permissionMode} size={14} color={C.text2} />
                    <Text style={styles.inlineSelectorText} numberOfLines={1}>
                      {hivePermissionLabel(permissionMode)}
                    </Text>
                    <Text style={styles.inlineSelectorChevron}>⌄</Text>
                  </Pressable>

                  <Pressable
                    testID="hive-welcome-folder-btn"
                    accessibilityRole="button"
                    onPress={() => {
                      setWorkspacePickerMode('directory');
                      setWorkspacePickerOpen(true);
                    }}
                    style={({ pressed }) => [styles.inlineSelectorBtn, pressed && styles.pressed]}
                  >
                    <FolderIcon size={14} color={C.text2} />
                    <Text style={styles.inlineSelectorText} numberOfLines={1}>
                      {selectedWorkspaceLabel}
                    </Text>
                    <Text style={styles.inlineSelectorChevron}>⌄</Text>
                  </Pressable>
                </View>
              </View>

              {/* 2x2 Quick Starter Cards Grid */}
              <View style={styles.starterGrid}>
                {WELCOME_STARTERS.map(item => (
                  <Pressable
                    key={item.id}
                    testID={`hive-starter-${item.id}`}
                    accessibilityRole="button"
                    onPress={() => {
                      if (isReadOnly) {
                        setDrawerOpen(true);
                        return;
                      }
                      void handleSendPrompt(item.prompt, true);
                    }}
                    style={({ pressed }) => [styles.starterCard, pressed && styles.pressed]}
                  >
                    <View style={[styles.starterIconBox, { backgroundColor: item.iconBg }]}>
                      {renderStarterIcon(item.id, item.iconColor)}
                    </View>
                    <View style={styles.starterCopy}>
                      <Text style={styles.starterTitle} numberOfLines={1}>{t(item.titleKey)}</Text>
                      <Text style={styles.starterSub} numberOfLines={1}>{t(item.subKey)}</Text>
                    </View>
                  </Pressable>
                ))}
              </View>

              {/* Interactive Tip Row (DSH Go Screenshot 4) */}
              <Pressable
                testID="hive-overview-tip-btn"
                accessibilityRole="button"
                onPress={() => setOverviewOpen(true)}
                style={({ pressed }) => [styles.tipRow, pressed && styles.pressed]}
              >
                <LightbulbIcon size={15} color={C.text2} />
                <Text style={styles.tipText} numberOfLines={1}>
                  {t('点顶部的标题，看进度、子代理和改动')}
                </Text>
                <ChevronIcon size={12} color={C.text2} />
              </Pressable>
            </ScrollView>
          ) : (
            <ScrollView
              ref={scrollRef}
              style={styles.flex}
              contentContainerStyle={styles.chatContent}
              keyboardShouldPersistTaps="handled"
              onScroll={handleScroll}
              onScrollBeginDrag={() => {
                pendingInitialScrollRef.current = false;
              }}
              onContentSizeChange={handleChatContentSizeChange}
              scrollEventThrottle={16}
              refreshControl={
                <RefreshControl refreshing={refreshing} onRefresh={() => void handlePullRefresh()} tintColor={C.text2} />
              }
            >
              {loadingMessages && !messages.length ? (
                <View style={styles.loadingRow}>
                  <ActivityIndicator color={C.text2} />
                  <Text style={styles.loadingText}>{t('正在同步会话与改动记录…')}</Text>
                </View>
              ) : null}

              {!loadingMessages && !messages.length ? (
                <View style={styles.emptySessionBox}>
                  <Text style={styles.emptyDesc}>{t('该会话暂时没有可显示的消息。')}</Text>
                </View>
              ) : null}

              {groupedTurns.map(turn => {
                if (turn.kind === 'user') {
                  const isLongUser = turn.text.length > 600 || turn.text.split('\n').length > 12;
                  const userExpanded = Boolean(expandedLong[turn.key]);
                  const shownUserText = isLongUser && !userExpanded
                    ? `${turn.text.slice(0, 320).trimEnd()}…`
                    : turn.text;
                  return (
                    <View
                      key={turn.key}
                      onLayout={ev => { turnYMapRef.current[turn.key] = ev.nativeEvent.layout.y; }}
                      style={styles.userRow}
                    >
                      <View style={styles.userBubble}>
                        <Text selectable style={styles.userText}>
                          {shownUserText}
                        </Text>
                        {isLongUser ? (
                          <Pressable
                            testID={`hive-fold-toggle-${turn.key}`}
                            accessibilityRole="button"
                            onPress={() => setExpandedLong(prev => ({ ...prev, [turn.key]: !userExpanded }))}
                            style={({ pressed }) => [styles.userFoldBtn, pressed && styles.pressed]}
                          >
                            <Text style={styles.userFoldText}>
                              {userExpanded ? t('收起') : t('展开全部')}
                            </Text>
                          </Pressable>
                        ) : null}
                      </View>
                    </View>
                  );
                }

                const { index, progressItems, finalTexts, tools: msgTools, fileChanges: msgChanges } = turn;
                const hasFinal = finalTexts.length > 0;
                const displayText = hasFinal
                  ? finalTexts.join('\n\n')
                  : progressItems.length > 0
                    ? progressItems[progressItems.length - 1]
                    : '';
                const isLongAssistant = Boolean(
                  hasFinal && displayText && (displayText.length > 900 || displayText.split('\n').length > 20),
                );
                const assistantExpanded = expandedLong[turn.key] ?? (turn.key === lastAssistantTurnKey);
                const shownAssistantText = isLongAssistant && !assistantExpanded
                  ? `${displayText.slice(0, 420).trimEnd()}…`
                  : displayText;
                const collapsedProgress = hasFinal
                  ? progressItems
                  : progressItems.slice(0, Math.max(0, progressItems.length - 1));
                const processOpen = Boolean(expandedProcess[index]);
                const toolsOpen = Boolean(expandedTools[index]);

                return (
                  <View
                    key={turn.key}
                    onLayout={ev => { turnYMapRef.current[turn.key] = ev.nativeEvent.layout.y; }}
                    style={styles.assistantBlock}
                  >
                    <View style={styles.assistantTurnHead}>
                      <AgentBrandBadge agentId={activeAgent.agentId} size={18} />
                      <Text style={styles.assistantTurnName}>{activeAgent.displayName}</Text>
                      {!hasFinal && progressItems.length > 0 ? (
                        <View style={styles.phasePill}>
                          <Text style={styles.phasePillText}>{t('执行中')}</Text>
                        </View>
                      ) : null}
                    </View>

                    {collapsedProgress.length > 0 ? (
                      <View style={styles.processBox}>
                        <Pressable
                          accessibilityRole="button"
                          onPress={() =>
                            setExpandedProcess(prev => ({ ...prev, [index]: !prev[index] }))
                          }
                          style={({ pressed }) => [styles.processHead, pressed && styles.pressed]}
                        >
                          <View style={styles.processDot} />
                          <Text style={styles.processTitle} numberOfLines={1}>
                            {t('思考与执行过程 · {0} 步', { '0': String(collapsedProgress.length) })}
                          </Text>
                          <Text style={styles.processChevron}>{processOpen ? '⌄' : '›'}</Text>
                        </Pressable>
                        {processOpen ? (
                          <View style={styles.processBody}>
                            {collapsedProgress.map((step, sIdx) => (
                              <View key={sIdx} style={[styles.processStep, sIdx > 0 && styles.processStepLine]}>
                                <Text style={styles.processStepIndex}>{sIdx + 1}.</Text>
                                <Text selectable style={styles.processStepText}>
                                  {step}
                                </Text>
                              </View>
                            ))}
                          </View>
                        ) : null}
                      </View>
                    ) : null}

                    {shownAssistantText ? (
                      <View style={styles.assistantCard}>
                        <MarkdownMessage text={shownAssistantText} users={bots} baseStyle={styles.assistantText} />
                        {isLongAssistant && !assistantExpanded ? (
                          <Pressable
                            testID={`hive-fold-toggle-${turn.key}`}
                            accessibilityRole="button"
                            onPress={() => setExpandedLong(prev => ({ ...prev, [turn.key]: true }))}
                            style={({ pressed }) => [styles.longFoldPill, pressed && styles.pressed]}
                          >
                            <Text style={styles.longFoldPillText}>
                              {t('展开全文 · {0} 字', { '0': String(displayText.length) })}
                            </Text>
                          </Pressable>
                        ) : null}
                      </View>
                    ) : null}

                    {displayText || msgTools.length ? (
                      <View style={styles.actionRow}>
                        <View style={styles.actionIcons}>
                          {displayText ? (
                            <>
                              <Pressable
                                accessibilityRole="button"
                                accessibilityLabel={t('复制')}
                                onPress={() => void copyMessage(index, displayText)}
                                style={({ pressed }) => [styles.actionIconBtn, pressed && styles.pressed]}
                              >
                                {copiedIndex === index ? (
                                  <CheckIcon size={15} color={C.green} />
                                ) : (
                                  <CopyIcon size={15} color={C.text2} />
                                )}
                              </Pressable>
                              <Pressable
                                accessibilityRole="button"
                                accessibilityLabel={t('分享')}
                                onPress={() => void Share.share({ message: displayText }).catch(() => undefined)}
                                style={({ pressed }) => [styles.actionIconBtn, pressed && styles.pressed]}
                              >
                                <ExportIcon size={15} color={C.text2} />
                              </Pressable>
                              {!isReadOnly ? (
                                <Pressable
                                  testID={`hive-branch-btn-${turn.key}`}
                                  accessibilityRole="button"
                                  accessibilityLabel={t('分叉')}
                                  onPress={() => handleBranchAtTurn(turn.key)}
                                  style={({ pressed }) => [styles.toolSummaryBtn, pressed && styles.pressed]}
                                >
                                  <Text style={styles.toolSummaryText}>{t('分叉')}</Text>
                                </Pressable>
                              ) : null}
                              {isLongAssistant && assistantExpanded ? (
                                <Pressable
                                  testID={`hive-fold-toggle-${turn.key}`}
                                  accessibilityRole="button"
                                  onPress={() => setExpandedLong(prev => ({ ...prev, [turn.key]: false }))}
                                  style={({ pressed }) => [styles.toolSummaryBtn, pressed && styles.pressed]}
                                >
                                  <Text style={styles.toolSummaryText}>{t('收起')}</Text>
                                </Pressable>
                              ) : null}
                            </>
                          ) : null}
                        </View>

                        {msgTools.length ? (
                          <Pressable
                            accessibilityRole="button"
                            onPress={() =>
                              setExpandedTools(prev => ({ ...prev, [index]: !prev[index] }))
                            }
                            style={({ pressed }) => [styles.toolSummaryBtn, pressed && styles.pressed]}
                          >
                            <Text style={styles.toolSummaryText}>
                              {t('{0} 项执行步骤', { '0': String(msgTools.length) })} {toolsOpen ? '⌄' : '›'}
                            </Text>
                          </Pressable>
                        ) : null}
                      </View>
                    ) : null}

                    {toolsOpen && msgTools.length ? (
                      <View style={styles.toolsCard}>
                        {msgTools.map((tool, tIdx) => (
                          <View key={tIdx} style={styles.toolItem}>
                            <Text style={styles.toolKind}>
                              {tool.type === 'command' ? '$' : 'MCP'}
                            </Text>
                            <Text style={styles.toolName} numberOfLines={2}>
                              {tool.name}
                            </Text>
                          </View>
                        ))}
                      </View>
                    ) : null}

                    {msgChanges.length ? (
                      <FileChangesCard
                        changes={msgChanges}
                        onOpenDiff={fileIndex => openDiffViewer(msgChanges, fileIndex)}
                      />
                    ) : null}

                    {transport === 'direct' && displayText ? (() => {
                      const inlineFileRefs = extractHiveMessageFileRefs(displayText, activeWorkspaceCwd)
                        .filter(ref => Boolean(ref.filePath || activeWorkspaceCwd));
                      if (!inlineFileRefs.length) return null;
                      return (
                        <View style={styles.inlineFileRefRow}>
                          {inlineFileRefs.map(ref => (
                            <Pressable
                              key={ref.relPath || ref.filePath || ref.name}
                              testID="hive-inline-file-chip"
                              accessibilityRole="button"
                              onPress={() => openDeliverableActionSheet({
                                cwd: activeWorkspaceCwd,
                                name: ref.name,
                                relPath: ref.relPath,
                                filePath: ref.filePath,
                              })}
                              style={({ pressed }) => [styles.inlineFileChip, pressed && styles.pressed]}
                            >
                              <Text style={styles.inlineFileChipIcon}>
                                {ref.kind === 'ipa' || ref.kind === 'export' ? '📦' : '📄'}
                              </Text>
                              <Text style={styles.inlineFileChipText} numberOfLines={1}>
                                {ref.name}
                              </Text>
                            </Pressable>
                          ))}
                        </View>
                      );
                    })() : null}
                  </View>
                );
              })}

              {!hasInlineFileChanges && sessionFileChanges.length ? (
                <FileChangesCard
                  changes={sessionFileChanges}
                  onOpenDiff={fileIndex => openDiffViewer(sessionFileChanges, fileIndex)}
                />
              ) : null}

              {secondLookResult ? (
                <View style={styles.secondLookCard}>
                  <View style={styles.secondLookHead}>
                    <Text style={styles.secondLookTitle}>{t('独立复核意见')}</Text>
                    <Pressable onPress={() => setSecondLookResult(null)}>
                      <Text style={styles.secondLookDismiss}>{t('收起')}</Text>
                    </Pressable>
                  </View>
                  {secondLookResult.reviews.map(rev => (
                    <View key={rev.agentId} style={styles.secondLookItem}>
                      <View style={styles.secondLookAgentRow}>
                        <AgentBrandBadge agentId={rev.agentId} size={18} />
                        <Text style={styles.secondLookAgentName}>
                          {t('{0} 的看法', { '0': rev.displayName })}
                        </Text>
                      </View>
                      <MarkdownMessage text={cleanCodexDisplayText(rev.opinion)} users={bots} baseStyle={styles.assistantText} />
                    </View>
                  ))}
                  {!isReadOnly ? (
                    <Pressable
                      onPress={() => {
                        const summary = secondLookResult.reviews
                          .map(r => `【${r.displayName} 的复核意见】\n${r.opinion.slice(0, 1200)}`)
                          .join('\n\n');
                        setSecondLookResult(null);
                        void handleSendPrompt(
                          t('以下是其他 Agent 的独立复核意见，请逐条评估你同意哪些、需要修改哪些并直接处理：\n\n{0}', { '0': summary }),
                          false,
                        );
                      }}
                      style={({ pressed }) => [styles.secondLookApplyBtn, pressed && styles.pressed]}
                    >
                      <Text style={styles.secondLookApplyText}>
                        {t('发给 {0} 评估并处理', { '0': activeAgent.displayName })}
                      </Text>
                    </Pressable>
                  ) : null}
                </View>
              ) : null}

              {isActiveJobForCurrentSession && activeJob?.liveText?.trim() ? (
                <View style={styles.liveStreamBubble} testID="hive-live-stream-bubble">
                  <View style={styles.liveStreamHeader}>
                    <View style={[styles.liveStreamDot, { backgroundColor: C.blue }]} />
                    <Text style={styles.liveStreamLabel}>{t('实时输出')}</Text>
                  </View>
                  <MarkdownMessage
                    text={cleanCodexDisplayText(activeJob.liveText)}
                    users={bots}
                    baseStyle={styles.assistantText}
                  />
                </View>
              ) : null}

              {(isRunningTurn || sending || isActiveJobForCurrentSession) ? (
                <View style={styles.runningBanner}>
                  <ActivityIndicator size="small" color={C.blue} />
                  <Text style={styles.runningText} numberOfLines={2}>
                    {(isActiveJobForCurrentSession && activeJob?.doing)
                      || liveJobDoing
                      || t('{0} 正在电脑端执行中…', { '0': activeAgent.displayName })}
                  </Text>
                  {isActiveJobForCurrentSession ? (
                    <Pressable
                      testID="hive-stop-job-btn"
                      accessibilityRole="button"
                      accessibilityLabel={t('停止当前任务')}
                      disabled={stoppingJob}
                      onPress={() => void handleStopActiveJob()}
                      style={({ pressed }) => [styles.stopJobPill, stoppingJob && { opacity: 0.5 }, pressed && styles.pressed]}
                    >
                      <StopIcon size={10} color={C.red} />
                      <Text style={styles.stopJobText}>{stoppingJob ? t('停止中…') : t('停止')}</Text>
                    </Pressable>
                  ) : null}
                </View>
              ) : null}
            </ScrollView>
          )}

          {showScrollBottom && !isWelcomeView && selectedSession ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('回到底部')}
              onPress={() => scrollRef.current?.scrollToEnd({ animated: true })}
              style={({ pressed }) => [styles.scrollBottomFab, pressed && styles.pressed]}
            >
              <ChevronDownIcon size={17} color={C.text} />
            </Pressable>
          ) : null}
        </View>

        {error ? (
          <View style={styles.bannerError}>
            <Text accessibilityRole="alert" style={styles.bannerErrorText}>{error}</Text>
            <View style={styles.bannerErrorActions}>
              {failedPrompt && !sending ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => void handleSendPrompt(failedPrompt, true)}
                  style={({ pressed }) => [styles.bannerRetryBtn, pressed && styles.pressed]}
                >
                  <Text style={styles.bannerRetryText}>{t('重试')}</Text>
                </Pressable>
              ) : null}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('关闭')}
                onPress={() => {
                  setError('');
                  setFailedPrompt('');
                }}
                hitSlop={8}
                style={({ pressed }) => [styles.bannerCloseBtn, pressed && styles.pressed]}
              >
                <CloseIcon size={11} color={C.red} />
              </Pressable>
            </View>
          </View>
        ) : null}
        {forkPromptState ? (
          <View testID="hive-fork-prompt-banner" style={styles.forkBanner}>
            <Text style={styles.forkBannerText}>{forkPromptState.message}</Text>
            <View style={styles.forkBannerActions}>
              <Pressable
                testID="hive-manual-fork-btn"
                accessibilityRole="button"
                onPress={() => {
                  const snap = forkPromptState;
                  setForkPromptState(null);
                  void handleSendPromptRef.current?.(snap.prompt, false, {
                    allowFork: true,
                    bypassBusyPrompt: true,
                    overrideAttachments: snap.attachments,
                  });
                }}
                style={({ pressed }) => [styles.forkPrimaryBtn, pressed && styles.pressed]}
              >
                <Text style={styles.forkPrimaryText}>{t('另开续聊')}</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  const snap = forkPromptState;
                  setForkPromptState(null);
                  void handleSendPromptRef.current?.(snap.prompt, false, {
                    allowFork: false,
                    bypassBusyPrompt: true,
                    overrideAttachments: snap.attachments,
                  });
                }}
                style={({ pressed }) => [styles.forkSecondaryBtn, pressed && styles.pressed]}
              >
                <Text style={styles.forkSecondaryText}>{t('重试原位发送')}</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('关闭')}
                onPress={() => setForkPromptState(null)}
                hitSlop={8}
                style={({ pressed }) => [styles.bannerCloseBtn, pressed && styles.pressed]}
              >
                <CloseIcon size={11} color={C.text2} />
              </Pressable>
            </View>
          </View>
        ) : null}
        {notice ? (
          <View style={styles.bannerNotice}>
            <Text accessibilityRole="status" style={styles.bannerNoticeText}>{notice}</Text>
          </View>
        ) : null}

        {/* Bottom Composer with DSH Go Screenshot 4 Floating Permission Pill */}
        {connected ? (
          isReadOnly ? (
            <View style={styles.readOnlyBar}>
              <Text style={styles.readOnlyText}>
                {activeAgent.note || t('{0} 当前为只读浏览模式，可查看历史对话与文件改动。', { '0': activeAgent.displayName })}
              </Text>
              {sessionFileChanges.length ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => openDiffViewer(sessionFileChanges, 0)}
                  style={({ pressed }) => [styles.diffChipBtn, pressed && styles.pressed]}
                >
                  <Text style={styles.diffChipText}>
                    {t('查看 {0} 个改动', { '0': String(sessionFileChanges.length) })}
                  </Text>
                </Pressable>
              ) : null}
            </View>
          ) : (
            <View style={styles.composerWrap}>
              {/* Floating Permission Pill (Screenshot 4: 🛡 默认 >) + Diff / Quick Prompts */}
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.floatingChips}
              >
                <Pressable
                  testID="hive-composer-perm-pill"
                  accessibilityRole="button"
                  onPress={() => setPermPickerOpen(true)}
                  style={({ pressed }) => [styles.permFloatPill, pressed && styles.pressed]}
                >
                  <HivePermissionIcon mode={permissionMode} size={13} color={C.text2} />
                  <Text style={styles.permFloatText}>{hivePermissionLabel(permissionMode)}</Text>
                  <Text style={styles.permFloatChevron}>›</Text>
                </Pressable>

                <Pressable
                  testID="hive-composer-effort-pill"
                  accessibilityRole="button"
                  onPress={() => setEffortPickerOpen(true)}
                  style={({ pressed }) => [styles.permFloatPill, pressed && styles.pressed]}
                >
                  <Text style={styles.permFloatText}>
                    {t('思考：{0}', { '0': effortLabelMap[reasoningEffort] })}
                  </Text>
                  <Text style={styles.permFloatChevron}>›</Text>
                </Pressable>

                {activeWorkspaceCwd ? (
                  <Pressable
                    testID="hive-composer-files-pill"
                    accessibilityRole="button"
                    onPress={() => setFilesModalOpen(true)}
                    style={({ pressed }) => [styles.quickChip, pressed && styles.pressed]}
                  >
                    <Text style={styles.quickChipText}>{t('工作区文件')}</Text>
                  </Pressable>
                ) : null}

                {transport === 'direct' ? (
                  <Pressable
                    testID="hive-composer-artifacts-pill"
                    accessibilityRole="button"
                    onPress={() => {
                      setArtifactArrivalNotice('');
                      setArtifactsOpen(true);
                    }}
                    style={({ pressed }) => [styles.quickChip, pendingArtifactCount > 0 && styles.quickChipAccent, pressed && styles.pressed]}
                  >
                    <Text style={[styles.quickChipText, pendingArtifactCount > 0 && styles.quickChipAccentText]}>
                      {pendingArtifactCount > 0
                        ? t('产物箱 ({0})', { '0': String(pendingArtifactCount) })
                        : t('产物箱')}
                    </Text>
                  </Pressable>
                ) : null}

                {!isWelcomeView && userTurnAnchors.length >= 2 ? (
                  <Pressable
                    testID="hive-composer-jump-pill"
                    accessibilityRole="button"
                    onPress={() => setOverviewOpen(true)}
                    style={({ pressed }) => [styles.quickChip, pressed && styles.pressed]}
                  >
                    <Text style={styles.quickChipText}>
                      {t('历史提问 ({0})', { '0': String(userTurnAnchors.length) })}
                    </Text>
                  </Pressable>
                ) : null}

                {!isWelcomeView && messages.length > 0 ? (
                  <Pressable
                    testID="hive-second-look-pill"
                    accessibilityRole="button"
                    onPress={() => setSecondLookOpen(true)}
                    style={({ pressed }) => [styles.quickChip, pressed && styles.pressed]}
                  >
                    <Text style={styles.quickChipText}>{t('叫别的 Agent 看看')}</Text>
                  </Pressable>
                ) : null}

                {sessionFileChanges.length > 0 ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => openDiffViewer(sessionFileChanges, 0)}
                    style={({ pressed }) => [styles.quickChipAccent, pressed && styles.pressed]}
                  >
                    <Text style={styles.quickChipAccentText}>
                      {t('查看改动 ({0})', { '0': String(sessionFileChanges.length) })}
                    </Text>
                  </Pressable>
                ) : null}
              </ScrollView>

              {branchContext ? (
                <View testID="hive-branch-context-banner" style={styles.branchBanner}>
                  <Text numberOfLines={1} style={styles.branchBannerText}>
                    {t('从历史消息分叉（含 {0} 轮上下文）', { '0': String(branchContext.turns.length) })}
                  </Text>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('取消分叉')}
                    onPress={() => setBranchContext(null)}
                    hitSlop={6}
                    style={({ pressed }) => [styles.pendingAttachRemove, pressed && styles.pressed]}
                  >
                    <CloseIcon size={10} color={C.text2} />
                  </Pressable>
                </View>
              ) : null}

              {pendingAttachments.length > 0 ? (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.pendingAttachRow}
                >
                  {pendingAttachments.map(item => (
                    <View key={item.id} style={styles.pendingAttachChip}>
                      {item.isImage ? (
                        <Image source={{ uri: item.uri }} style={styles.pendingAttachThumb} />
                      ) : (
                        <View style={styles.pendingAttachIconBox}>
                          <AttachIcon size={13} color={C.text2} />
                        </View>
                      )}
                      <Text style={styles.pendingAttachName} numberOfLines={1}>
                        {item.name}
                      </Text>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={t('移除附件')}
                        onPress={() => removePendingAttachment(item.id)}
                        hitSlop={6}
                        style={({ pressed }) => [styles.pendingAttachRemove, pressed && styles.pressed]}
                      >
                        <CloseIcon size={10} color={C.text2} />
                      </Pressable>
                    </View>
                  ))}
                </ScrollView>
              ) : null}

              {quickOpen ? (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  keyboardShouldPersistTaps="handled"
                  contentContainerStyle={styles.pendingAttachRow}
                >
                  <Pressable
                    testID="hive-attach-photo-pill"
                    accessibilityRole="button"
                    disabled={sending}
                    onPress={() => {
                      setQuickOpen(false);
                      void handlePickPhoto();
                    }}
                    style={({ pressed }) => [styles.attachFloatPill, pressed && styles.pressed]}
                  >
                    <PhotoIcon size={14} color={C.blue} />
                    <Text style={styles.quickChipText}>{t('相册图片')}</Text>
                  </Pressable>
                  <Pressable
                    testID="hive-attach-file-pill"
                    accessibilityRole="button"
                    disabled={sending}
                    onPress={() => {
                      setQuickOpen(false);
                      void handlePickFile();
                    }}
                    style={({ pressed }) => [styles.attachFloatPill, pressed && styles.pressed]}
                  >
                    <FileIcon size={14} color={C.blue} />
                    <Text style={styles.quickChipText}>{t('选择文件')}</Text>
                  </Pressable>
                  {QUICK_PROMPTS.map(item => (
                    <Pressable
                      key={item.label}
                      accessibilityRole="button"
                      onPress={() => {
                        setDraft(item.prompt);
                        setQuickOpen(false);
                      }}
                      style={({ pressed }) => [styles.quickChip, pressed && styles.pressed]}
                    >
                      <Text style={styles.quickChipText}>{t(item.label)}</Text>
                    </Pressable>
                  ))}
                </ScrollView>
              ) : null}

              {currentQueue.length > 0 ? (
                <View testID="hive-queue-bar" style={styles.queueBar}>
                  <Text style={styles.queueTitle}>
                    {t('待发队列 ({0})', { '0': String(currentQueue.length) })}
                  </Text>
                  {currentQueue.map(item => (
                    <View key={item.id} style={styles.queueRow}>
                      <Text numberOfLines={1} style={styles.queueItemText}>{item.text}</Text>
                      <Pressable
                        onPress={() => {
                          setDraft(item.text);
                          setQueuedBySession(prev => ({
                            ...prev,
                            [sessionQueueKey]: (prev[sessionQueueKey] || []).filter(q => q.id !== item.id),
                          }));
                        }}
                        style={styles.queueActionBtn}
                      >
                        <Text style={styles.queueActionText}>{t('编辑')}</Text>
                      </Pressable>
                      <Pressable
                        onPress={() => {
                          setQueuedBySession(prev => ({
                            ...prev,
                            [sessionQueueKey]: (prev[sessionQueueKey] || []).filter(q => q.id !== item.id),
                          }));
                          if (!isActiveJobForCurrentSession) {
                            void handleSendPrompt(item.text, false);
                          } else {
                            void handleStopActiveJob().then(() => {
                              setTimeout(() => void handleSendPromptRef.current?.(item.text, false), 350);
                            });
                          }
                        }}
                        style={styles.queueActionBtn}
                      >
                        <Text style={styles.queueActionText}>{t('插队')}</Text>
                      </Pressable>
                      <Pressable
                        accessibilityLabel={t('删除')}
                        onPress={() => {
                          setQueuedBySession(prev => ({
                            ...prev,
                            [sessionQueueKey]: (prev[sessionQueueKey] || []).filter(q => q.id !== item.id),
                          }));
                        }}
                        style={styles.queueActionBtn}
                      >
                        <CloseIcon size={11} color={C.text2} />
                      </Pressable>
                    </View>
                  ))}
                </View>
              ) : null}

              {matchingSlashCommands.length > 0 ? (
                <View testID="hive-slash-menu" style={styles.slashMenu}>
                  {matchingSlashCommands.map(item => (
                    <Pressable
                      key={item.command}
                      accessibilityRole="button"
                      onPress={() => void handleSendPrompt(item.command, true)}
                      style={({ pressed }) => [styles.slashRow, pressed && styles.pressed]}
                    >
                      <Text style={styles.slashCmd}>{item.command}</Text>
                      <Text numberOfLines={1} style={styles.slashDesc}>{item.desc}</Text>
                    </Pressable>
                  ))}
                </View>
              ) : null}

              <View style={styles.composerPill}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('快捷指令')}
                  onPress={() => setQuickOpen(prev => !prev)}
                  style={({ pressed }) => [
                    styles.plusBtn,
                    quickOpen && styles.plusBtnActive,
                    pressed && styles.pressed,
                  ]}
                >
                  <PlusIcon size={17} color={quickOpen ? INK.onPaper : C.text} />
                </Pressable>

                <TextInput
                  value={draft}
                  onChangeText={setDraft}
                  placeholder={t('给 {0} 发消息…', { '0': activeAgent.displayName })}
                  placeholderTextColor={C.text3}
                  keyboardAppearance={scheme}
                  style={styles.composerInput}
                  multiline
                  maxLength={7800}
                  editable={!sending}
                />

                {isActiveJobForCurrentSession && !draft.trim() && pendingAttachments.length === 0 ? (
                  <Pressable
                    testID="hive-composer-stop-btn"
                    accessibilityRole="button"
                    accessibilityLabel={t('停止当前任务')}
                    disabled={stoppingJob}
                    onPress={() => void handleStopActiveJob()}
                    style={({ pressed }) => [
                      styles.sendBtn,
                      styles.stopComposerBtn,
                      stoppingJob && styles.sendBtnDisabled,
                      pressed && styles.pressed,
                    ]}
                  >
                    {stoppingJob ? (
                      <ActivityIndicator size="small" color={C.red} />
                    ) : (
                      <StopIcon size={14} color={C.red} />
                    )}
                  </Pressable>
                ) : (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('发送')}
                    disabled={sending || (!draft.trim() && pendingAttachments.length === 0)}
                    onPress={() => void handleSendPrompt(draft, true)}
                    style={({ pressed }) => [
                      styles.sendBtn,
                      ((!draft.trim() && pendingAttachments.length === 0) || sending) && styles.sendBtnDisabled,
                      pressed && styles.pressed,
                    ]}
                  >
                    {sending ? (
                      <ActivityIndicator size="small" color={INK.onPaper} />
                    ) : (
                      <ArrowUpIcon size={17} color={INK.onPaper} />
                    )}
                  </Pressable>
                )}
              </View>
            </View>
          )
        ) : null}
      </KeyboardAvoidingView>

      {/* Left Session & Agent Drawer with Workspace Filter */}
      {drawerOpen ? (
        <HiveDrawer
          visible={drawerOpen}
          onClose={() => setDrawerOpen(false)}
          onExitHive={() => navigation.goBack()}
          agents={agents}
          activeAgentId={activeAgentId}
          onSelectAgent={id => void handleSelectAgent(id)}
          sessions={currentSessions}
          selectedSessionId={selectedSession?.id || ''}
          activeJob={activeJob}
          allRunningSessions={allRunningSessions}
          onSelectRunningSession={handleSelectRunningSession}
          onSelectSession={session => {
            setReturnRoom(null);
            setForkPromptState(null);
            setSelectedSession(session);
            setNotice('');
          }}
          onDeleteSession={session => handleDeleteSession(activeAgentId, session)}
          onRenameSession={handleRenameSession}
          aliasRev={storeRev}
          onNewChat={handleStartNewChat}
          canNewChat
          workspaces={workspaces}
          selectedWorkspacePath={selectedWorkspacePath}
          onOpenWorkspacePicker={() => {
            setWorkspacePickerMode('filter');
            setWorkspacePickerOpen(true);
          }}
          hasMore={activeAgentId === 'codex' && Boolean(codexCursor)}
          loadingMore={loadingMore}
          onLoadMore={() => void handleLoadMore()}
          loading={loading}
          hostName={hostName}
          transportLabel={transportLabel}
          connected={connected}
          roomCount={desktopRooms.length}
          onOpenHiveRooms={() => setRoomsOpen(true)}
          pendingArtifactCount={pendingArtifactCount}
          onOpenArtifacts={transport === 'direct' ? () => {
            setArtifactArrivalNotice('');
            setArtifactsOpen(true);
          } : undefined}
          onOpenConnection={() => setConnectionOpen(true)}
        />
      ) : null}

      {/* Dedicated Connection Settings Sheet */}
      {connectionOpen ? (
        <HiveConnectionModal
          visible={connectionOpen}
          onClose={() => setConnectionOpen(false)}
          bridgeConnected={bridgeConnected}
          directStatus={directStatus}
          hostName={hostName}
          agents={agents}
          endpoint={endpoint}
          onChangeEndpoint={setEndpoint}
          token={token}
          onChangeToken={setToken}
          connecting={connecting}
          onConnectDirect={handleConnectDirect}
          onDisconnectDirect={handleDisconnectDirect}
          onRefreshAgents={() => bootstrap(true).then(() => undefined)}
          error={error}
          notice={notice}
        />
      ) : null}

      {/* Dedicated Computer-Agent Hive Rooms ("拉一个群") Sheet */}
      {roomsOpen ? (
        <HiveRoomsModal
          visible={roomsOpen}
          onClose={() => setRoomsOpen(false)}
          connected={connected}
          hostName={hostName}
          initialRoomId={reopenRoomId}
          onClearInitialRoom={() => setReopenRoomId('')}
          agents={agents}
          sessionsByAgent={sessionsByAgent}
          onEnsureAgentSessions={ensureAgentSessionsForRoom}
          workspaces={workspaces}
          onAddWorkspace={handleAddWorkspace}
          onDeleteWorkspace={handleDeleteWorkspace}
          onBrowseWorkspace={handleBrowseWorkspace}
          rooms={desktopRooms}
          onRefreshRooms={() => refreshDesktopRooms()}
          onCreateRoom={handleCreateDesktopRoom}
          onGetRoom={handleGetDesktopRoom}
          onSayRoom={handleSayDesktopRoom}
          onUploadAttachment={uploadHiveFile}
          onAddTask={handleAddDesktopRoomTask}
          onStopRoom={handleStopDesktopRoom}
          onUpdateSeat={handleUpdateDesktopSeat}
          onTaskAction={handleTaskActionDesktopRoom}
          onAnswerAsk={handleAnswerAskDesktopRoom}
          onDeleteRoom={handleDeleteDesktopRoom}
          onOpenMemberChat={handleOpenMemberChat}
          onOpenDiff={openDiffViewer}
          bots={bots}
        />
      ) : null}

      {/* Second Look Sheet ("叫别的 Agent 看看") */}
      {secondLookOpen ? (
        <SecondLookModal
          visible={secondLookOpen}
          onClose={() => setSecondLookOpen(false)}
          selfAgentId={activeAgent.agentId}
          agents={agents}
          busy={secondLookBusy}
          onSubmit={input => void handleRunSecondLook(input)}
        />
      ) : null}

      {/* Workspace Picker Bottom Sheet (DSH Go Screenshot 3) */}
      {workspacePickerOpen ? (
        <WorkspacePickerModal
          visible={workspacePickerOpen}
          onClose={() => setWorkspacePickerOpen(false)}
          mode={workspacePickerMode}
          workspaces={workspaces}
          selectedPath={selectedWorkspacePath}
          totalSessions={totalSessionsCount}
          onSelectPath={setSelectedWorkspacePath}
          onAddWorkspace={handleAddWorkspace}
          onDeleteWorkspace={handleDeleteWorkspace}
          onBrowsePath={handleBrowseWorkspace}
        />
      ) : null}

      {/* Session Progress, Subagents & Diffs Overview Sheet */}
      {overviewOpen ? (
        <SessionOverviewModal
          visible={overviewOpen}
          onClose={() => setOverviewOpen(false)}
          agent={activeAgent}
          session={selectedSession}
          displayTitle={resolveHiveSessionTitle(activeAgentId, selectedSession?.id, selectedSession?.title || t('新对话'))}
          hostName={hostName}
          model={currentModel}
          permissionMode={permissionMode}
          workspacePath={selectedWorkspacePath}
          turnStatus={turnStatus}
          messageCount={messages.length}
          tools={combinedTools}
          fileChanges={sessionFileChanges}
          userTurns={userTurnAnchors}
          offlineSnapshots={offlineSnapshots}
          onOpenDiff={openDiffViewer}
          onRefresh={() => void handlePullRefresh()}
          onNewChat={handleStartNewChat}
          onRenameAlias={selectedSession?.id && selectedSession.id !== '__new__'
            ? () => handleRenameSession(activeAgentId, selectedSession.id, selectedSession.title || selectedSession.id)
            : undefined}
          onSaveAlias={selectedSession?.id && selectedSession.id !== '__new__'
            ? alias => handleSaveSessionAlias(activeAgentId, selectedSession.id, alias)
            : undefined}
          onJumpToTurn={jumpToTurn}
          onSaveSnapshot={handleSaveOfflineSnapshot}
          onDeleteSnapshot={id => deleteHiveOfflineSnapshot(id)}
        />
      ) : null}

      {/* Model Picker Bottom Sheet (virtualized FlatList + sibling backdrop to avoid iOS scroll deadlock) */}
      {modelPickerOpen ? (
        <Modal
          visible
          transparent
          animationType="fade"
          onRequestClose={() => {
            setModelPickerOpen(false);
            setModelQuery('');
          }}
        >
          <View style={styles.sheetScrim}>
            <Pressable
              style={StyleSheet.absoluteFill}
              onPress={() => {
                setModelPickerOpen(false);
                setModelQuery('');
              }}
            />
            <View style={styles.modelSheet}>
              <View style={styles.sheetHandle} />
              <Text style={styles.modelSheetTitle}>
                {t('选择 {0} 模型', { '0': activeAgent.displayName })}
              </Text>
              {activeAgent.agentId === 'codex' ? (
                <Text style={styles.modelSheetHint}>
                  {t('Codex 桌面会话沿用桌面端与 Magpie 当前模型配置；切换后仅作参考标记。')}
                </Text>
              ) : (
                <Text style={styles.modelSheetHint}>
                  {t('发送下一条消息时将使用所选模型，不会改动 Magpie 路由设置。')}
                </Text>
              )}
              {availableModels.length > 8 ? (
                <View style={styles.modelSearchWrap}>
                  <TextInput
                    value={modelQuery}
                    onChangeText={setModelQuery}
                    placeholder={t('搜索模型…')}
                    placeholderTextColor={C.text3}
                    style={styles.modelSearchInput}
                    autoCorrect={false}
                    autoCapitalize="none"
                    clearButtonMode="while-editing"
                  />
                </View>
              ) : null}
              <FlatList
                data={filteredModels}
                keyExtractor={item => item}
                style={styles.modelListScroll}
                contentContainerStyle={styles.modelList}
                keyboardShouldPersistTaps="handled"
                initialNumToRender={16}
                maxToRenderPerBatch={16}
                windowSize={5}
                removeClippedSubviews={Platform.OS === 'android'}
                ListEmptyComponent={
                  <Text style={styles.modelEmptyText}>{t('没有匹配的模型')}</Text>
                }
                renderItem={({ item: m }) => {
                  const selected = m === currentModel;
                  return (
                    <Pressable
                      onPress={() => {
                        setSelectedModels(prev => ({ ...prev, [activeAgentId]: m }));
                        setModelPickerOpen(false);
                        setModelQuery('');
                      }}
                      style={({ pressed }) => [
                        styles.modelOption,
                        selected && styles.modelOptionSelected,
                        pressed && styles.pressed,
                      ]}
                    >
                      <Text style={[styles.modelOptionText, selected && { fontWeight: '700' }]} numberOfLines={1}>
                        {m === 'default' ? t('默认模型') : m}
                      </Text>
                      {selected ? <CheckIcon size={16} color={C.green} /> : null}
                    </Pressable>
                  );
                }}
              />
            </View>
          </View>
        </Modal>
      ) : null}

      {/* Quick Agent Picker Sheet (Welcome inline selector) */}
      {agentPickerOpen ? (
        <Modal
          visible
          transparent
          animationType="fade"
          onRequestClose={() => setAgentPickerOpen(false)}
        >
          <View style={styles.sheetScrim}>
            <Pressable style={StyleSheet.absoluteFill} onPress={() => setAgentPickerOpen(false)} />
            <View style={styles.modelSheet}>
              <View style={styles.sheetHandle} />
              <Text style={styles.modelSheetTitle}>{t('切换电脑端 Agent')}</Text>
              <View style={styles.modelList}>
                {agents.map(agent => {
                  const selected = agent.agentId === activeAgentId;
                  return (
                    <Pressable
                      key={agent.agentId}
                      onPress={() => {
                        setAgentPickerOpen(false);
                        void handleSelectAgent(agent.agentId, true);
                      }}
                      style={({ pressed }) => [styles.modelOption, selected && styles.modelOptionSelected, pressed && styles.pressed]}
                    >
                      <View style={styles.pickerRowLeft}>
                        <AgentBrandBadge agentId={agent.agentId} size={26} />
                        <View>
                          <View style={styles.agentPickerNameRow}>
                            <Text style={[styles.modelOptionText, selected && { fontWeight: '700' }]}>
                              {agent.displayName}
                            </Text>
                            <View
                              style={[
                                styles.agentOnlineDot,
                                { backgroundColor: agent.online ? statusPalette.online : C.text3 },
                              ]}
                            />
                          </View>
                          <Text style={styles.modelOptionSub}>{agentSubtitle(agent.agentId)}</Text>
                        </View>
                      </View>
                      {selected ? <CheckIcon size={16} color={statusPalette.online} /> : null}
                    </Pressable>
                  );
                })}
              </View>
            </View>
          </View>
        </Modal>
      ) : null}

      {/* Permission Mode Picker Sheet (DSH Go Screenshot 4) */}
      {permPickerOpen ? (
        <Modal
          visible
          transparent
          animationType="fade"
          onRequestClose={() => setPermPickerOpen(false)}
        >
          <View style={styles.sheetScrim}>
            <Pressable style={StyleSheet.absoluteFill} onPress={() => setPermPickerOpen(false)} />
            <View style={styles.modelSheet}>
              <View style={styles.sheetHandle} />
              <Text style={styles.modelSheetTitle}>{t('执行权限模式')}</Text>
              <View style={styles.modelList}>
                {HIVE_PERMISSION_OPTIONS.map(opt => {
                  const selected = opt.id === permissionMode;
                  return (
                    <Pressable
                      key={opt.id}
                      onPress={() => {
                        setPermissionMode(opt.id);
                        setPermPickerOpen(false);
                      }}
                      style={({ pressed }) => [styles.modelOption, selected && styles.modelOptionSelected, pressed && styles.pressed]}
                    >
                      <View style={styles.pickerRowLeft}>
                        <View style={[styles.permOptionIconBox, selected && styles.permOptionIconBoxOn]}>
                          <HivePermissionIcon
                            mode={opt.id}
                            size={16}
                            color={selected ? statusPalette.onlineText : C.text2}
                          />
                        </View>
                        <View style={styles.permOptionCopy}>
                          <Text style={[styles.modelOptionText, selected && { fontWeight: '700' }]}>
                            {t(opt.labelKey)}
                          </Text>
                          <Text style={styles.modelOptionSub}>{t(opt.descKey)}</Text>
                        </View>
                      </View>
                      {selected ? <CheckIcon size={16} color={statusPalette.online} /> : null}
                    </Pressable>
                  );
                })}
              </View>
            </View>
          </View>
        </Modal>
      ) : null}

      {/* Reasoning Effort Picker Sheet */}
      {effortPickerOpen ? (
        <Modal
          visible
          transparent
          animationType="fade"
          onRequestClose={() => setEffortPickerOpen(false)}
        >
          <View style={styles.sheetScrim}>
            <Pressable style={StyleSheet.absoluteFill} onPress={() => setEffortPickerOpen(false)} />
            <View style={styles.modelSheet}>
              <View style={styles.sheetHandle} />
              <Text style={styles.modelSheetTitle}>{t('思考强度')}</Text>
              <View style={styles.modelList}>
                {([
                  { id: '' as const, label: t('默认'), desc: t('跟随模型默认推理强度') },
                  { id: 'low' as const, label: t('低'), desc: t('响应最快，适合简单问答与微调') },
                  { id: 'medium' as const, label: t('中'), desc: t('平衡速度与推理深度') },
                  { id: 'high' as const, label: t('高'), desc: t('深入分析复杂逻辑与架构改动') },
                  { id: 'xhigh' as const, label: t('极深'), desc: t('最高推理预算（Claude 自动映射为高）') },
                ]).map(opt => {
                  const selected = opt.id === reasoningEffort;
                  return (
                    <Pressable
                      key={opt.id || 'default'}
                      onPress={() => {
                        setReasoningEffort(opt.id);
                        setEffortPickerOpen(false);
                      }}
                      style={({ pressed }) => [styles.modelOption, selected && styles.modelOptionSelected, pressed && styles.pressed]}
                    >
                      <View style={styles.permOptionCopy}>
                        <Text style={[styles.modelOptionText, selected && { fontWeight: '700' }]}>
                          {opt.label}
                        </Text>
                        <Text style={styles.modelOptionSub}>{opt.desc}</Text>
                      </View>
                      {selected ? <CheckIcon size={16} color={statusPalette.online} /> : null}
                    </Pressable>
                  );
                })}
              </View>
            </View>
          </View>
        </Modal>
      ) : null}

      {/* Workspace Files Browser Sheet */}
      {filesModalOpen ? (
        <WorkspaceFilesModal
          visible={filesModalOpen}
          cwd={activeWorkspaceCwd}
          transferStatus={artifactTransferStatus}
          onClose={() => setFilesModalOpen(false)}
          onListDir={(cwd, relPath) =>
            transport === 'bridge'
              ? listDesktopHiveFiles({ cwd, relPath })
              : listDirectHiveFiles({ cwd, relPath })
          }
          onReadFile={(cwd, relPath) =>
            transport === 'bridge'
              ? readDesktopHiveFile({ cwd, relPath })
              : readDirectHiveFile({ cwd, relPath })
          }
          onOpenDeliverableFile={transport === 'direct' ? (cwd, entry) => {
            openDeliverableActionSheet({
              cwd,
              name: entry.name,
              relPath: entry.relPath,
              size: entry.size,
              mtime: entry.mtime,
            });
          } : undefined}
        />
      ) : null}

      {/* Hive Artifacts Inbox Sheet */}
      {artifactsOpen ? (
        <HiveArtifactsModal
          visible={artifactsOpen}
          onClose={() => setArtifactsOpen(false)}
          activeWorkspaceCwd={activeWorkspaceCwd}
          activeProjectName={selectedSession ? chatProject(selectedSession) : (activeWorkspaceCwd.split(/[\\/]+/).filter(Boolean).pop() || '')}
          onPendingCountChange={setPendingArtifactCount}
        />
      ) : null}

      {/* File Diff Viewer Sheet */}
      {diffModal.visible ? (
        <DiffViewerModal
          visible={diffModal.visible}
          changes={diffModal.changes}
          initialIndex={diffModal.index}
          onClose={() => setDiffModal(prev => ({ ...prev, visible: false }))}
          onRevertFile={activeWorkspaceCwd ? async (filePath: string) => {
            const normRoot = activeWorkspaceCwd.replace(/\\/g, '/').replace(/\/+$/, '');
            let rel = filePath.replace(/\\/g, '/');
            if (normRoot && rel.toLowerCase().startsWith(`${normRoot.toLowerCase()}/`)) {
              rel = rel.slice(normRoot.length + 1);
            }
            if (transport === 'bridge') {
              await revertDesktopHiveFile({ cwd: activeWorkspaceCwd, relPath: rel });
            } else {
              await revertDirectHiveFile({ cwd: activeWorkspaceCwd, relPath: rel });
            }
            if (selectedSession && selectedSession.id !== '__new__' && transport !== 'none') {
              await loadMessagesFor(selectedSession, transport, true);
            }
          } : undefined}
        />
      ) : null}
    </View>
  );
}

const useStyles = themedStyles(({ C, INK, T, atmosphere }) => ({
  root: {
    flex: 1,
    backgroundColor: C.bg,
  },
  flex: {
    flex: 1,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 8,
    gap: 8,
    backgroundColor: atmosphere ? 'transparent' : C.bg,
  },
  circleBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.cardRaised,
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.line,
    alignItems: 'center',
    justifyContent: 'center',
    ...T.shadow.card,
  },
  roomBadgeDot: {
    position: 'absolute',
    top: -2,
    right: -2,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: C.blue,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 3,
  },
  menuRunningDot: {
    position: 'absolute',
    top: -2,
    right: -2,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 3,
  },
  roomBadgeText: {
    color: '#ffffff',
    fontSize: 9.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  titleCapsule: {
    flex: 1,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.cardRaised,
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.line,
    justifyContent: 'center',
    ...T.shadow.card,
  },
  capsuleTitle: {
    color: C.text,
    fontSize: 13.5,
    fontWeight: '600',
  },
  capsuleSubRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginTop: 1,
  },
  liveDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  capsuleSub: {
    color: C.text2,
    fontSize: 10.5,
  },
  topModelPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 40,
    paddingHorizontal: 13,
    borderRadius: 999,
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.cardRaised,
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.line,
    maxWidth: 122,
    ...T.shadow.card,
  },
  topModelText: {
    color: C.text,
    fontSize: 13,
    fontWeight: '600',
    flexShrink: 1,
  },
  topModelChevron: {
    color: C.text2,
    fontSize: 13,
    marginTop: -2,
  },
  emptyStage: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 28,
    gap: 12,
  },
  emptyIconWrap: {
    width: 56,
    height: 56,
    borderRadius: 18,
    backgroundColor: C.paper,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  emptyHeading: {
    color: C.text,
    fontSize: 17,
    fontWeight: '700',
    textAlign: 'center',
  },
  emptyDesc: {
    color: C.text2,
    fontSize: 13.5,
    lineHeight: 21,
    textAlign: 'center',
  },
  emptyActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 6,
  },
  primaryPill: {
    paddingHorizontal: 22,
    paddingVertical: 11,
    borderRadius: 999,
    backgroundColor: C.paper,
    shadowColor: '#000',
    shadowOpacity: 0.14,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
  },
  primaryPillText: {
    color: INK.onPaper,
    fontSize: 14,
    fontWeight: '600',
  },
  secondaryPill: {
    paddingHorizontal: 18,
    paddingVertical: 11,
    borderRadius: 22,
    backgroundColor: C.field,
  },
  secondaryPillText: {
    color: C.text,
    fontSize: 14,
    fontWeight: '600',
  },
  welcomeBody: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: 16,
    paddingTop: 28,
    paddingBottom: 24,
    gap: 20,
  },
  welcomeHero: {
    alignItems: 'center',
    gap: 8,
  },
  welcomeTitle: {
    color: C.text,
    fontSize: 28,
    fontWeight: '700',
    letterSpacing: -0.5,
    marginTop: 4,
  },
  welcomeSub: {
    color: C.text2,
    fontSize: 14,
  },
  welcomeSelectorRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    marginTop: 8,
  },
  inlineSelectorBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: 10,
  },
  inlineSelectorGlyph: {
    fontSize: 13,
    color: C.text2,
  },
  inlineSelectorText: {
    color: C.text2,
    fontSize: 13.5,
    fontWeight: '500',
    maxWidth: 120,
  },
  inlineSelectorChevron: {
    color: C.text3,
    fontSize: 13,
    marginTop: -2,
  },
  starterGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginTop: 6,
  },
  starterCard: {
    width: '48.2%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 11,
    paddingVertical: 13,
    borderRadius: 18,
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.cardRaised,
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.hairline,
    ...T.shadow.card,
  },
  starterIconBox: {
    width: 34,
    height: 34,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  starterIconText: {
    fontSize: 16,
    fontWeight: '700',
  },
  starterCopy: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  starterTitle: {
    color: C.text,
    fontSize: 13.5,
    fontWeight: '600',
  },
  starterSub: {
    color: C.text2,
    fontSize: 11.5,
  },
  tipRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginTop: 2,
  },
  tipBulb: {
    fontSize: 14,
  },
  tipText: {
    flex: 1,
    color: C.text2,
    fontSize: 13,
  },
  chatContent: {
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 36,
    gap: 20,
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 20,
  },
  loadingText: {
    color: C.text2,
    fontSize: 13,
  },
  emptySessionBox: {
    paddingVertical: 44,
    alignItems: 'center',
  },
  userRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
  },
  userBubble: {
    maxWidth: '84%',
    paddingHorizontal: 15,
    paddingVertical: 11,
    borderRadius: 20,
    borderBottomRightRadius: 6,
    backgroundColor: C.bubble,
    borderWidth: 1,
    borderColor: C.hairline,
  },
  userText: {
    color: C.text,
    fontSize: 15,
    lineHeight: 22,
  },
  assistantBlock: {
    gap: 8,
  },
  assistantTurnHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 2,
  },
  assistantTurnName: {
    color: C.text,
    fontSize: 12.5,
    fontWeight: '700',
    letterSpacing: -0.1,
  },
  phasePill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 99,
    backgroundColor: '#2563eb18',
  },
  phasePillText: {
    color: C.blue,
    fontSize: 10.5,
    fontWeight: '700',
  },
  processBox: {
    borderRadius: 14,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.hairline,
    overflow: 'hidden',
  },
  processHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  processDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: C.text3,
  },
  processTitle: {
    flex: 1,
    color: C.text2,
    fontSize: 12,
    fontWeight: '600',
  },
  processChevron: {
    color: C.text3,
    fontSize: 14,
  },
  processBody: {
    borderTopWidth: 1,
    borderTopColor: C.hairline,
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 7,
    backgroundColor: C.sheet2,
  },
  processStep: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
  },
  processStepLine: {
    paddingTop: 7,
    borderTopWidth: 1,
    borderTopColor: C.hairline,
  },
  processStepIndex: {
    color: C.text3,
    fontSize: 11.5,
    fontWeight: '600',
    minWidth: 16,
    marginTop: 1,
  },
  processStepText: {
    flex: 1,
    color: C.text2,
    fontSize: 12.5,
    lineHeight: 18.5,
  },
  assistantCard: {
    paddingHorizontal: 2,
  },
  assistantText: {
    color: C.text,
    fontSize: 15,
    lineHeight: 23.5,
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 2,
  },
  actionIcons: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  actionIconBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  toolSummaryBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 99,
    backgroundColor: C.field,
  },
  toolSummaryText: {
    color: C.text2,
    fontSize: 11.5,
    fontWeight: '500',
  },
  toolsCard: {
    backgroundColor: C.field,
    borderRadius: 12,
    padding: 11,
    gap: 6,
  },
  toolItem: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  toolKind: {
    color: C.blue,
    fontSize: 10.5,
    fontWeight: '700',
    width: 28,
  },
  toolName: {
    flex: 1,
    color: C.text2,
    fontSize: 12,
    lineHeight: 17,
  },
  liveStreamBubble: {
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 16,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.line,
    gap: 8,
  },
  liveStreamHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  liveStreamDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  liveStreamLabel: {
    color: C.text2,
    fontSize: 11.5,
    fontWeight: '600',
  },
  runningBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 13,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: C.field,
  },
  runningText: {
    flex: 1,
    minWidth: 0,
    color: C.text2,
    fontSize: 12.5,
  },
  stopJobPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 99,
    backgroundColor: C.recording,
    borderWidth: 1,
    borderColor: C.red,
  },
  stopJobText: {
    color: C.red,
    fontSize: 11.5,
    fontWeight: '700',
  },
  stopComposerBtn: {
    backgroundColor: C.recording,
    borderWidth: 1,
    borderColor: C.red,
  },
  scrollBottomFab: {
    position: 'absolute',
    right: 16,
    bottom: 14,
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.border,
    alignItems: 'center',
    justifyContent: 'center',
    ...T.shadow.card,
  },
  bannerError: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 8,
    backgroundColor: C.recording,
    borderTopWidth: 1,
    borderTopColor: C.hairline,
  },
  bannerErrorText: {
    flex: 1,
    color: C.red,
    fontSize: 12.5,
    lineHeight: 18,
  },
  bannerErrorActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  bannerRetryBtn: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 99,
    backgroundColor: C.red,
  },
  bannerRetryText: {
    color: '#ffffff',
    fontSize: 11.5,
    fontWeight: '700',
  },
  bannerCloseBtn: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bannerNotice: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    backgroundColor: C.selected,
    borderTopWidth: 1,
    borderTopColor: C.hairline,
  },
  bannerNoticeText: {
    color: C.green,
    fontSize: 12.5,
    lineHeight: 18,
  },
  runningStripBar: {
    maxHeight: 50,
    flexGrow: 0,
    borderBottomWidth: 1,
    borderBottomColor: C.hairline,
  },
  runningStripContent: {
    paddingHorizontal: 12,
    paddingVertical: 5,
    gap: 8,
    alignItems: 'center',
  },
  runningStripPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    maxWidth: 250,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 12,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.hairline,
  },
  runningStripPillActive: {
    backgroundColor: C.selected,
    borderColor: C.blue,
  },
  runningStripDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  runningStripCopy: {
    flexShrink: 1,
    minWidth: 0,
    gap: 1,
  },
  runningStripMeta: {
    color: C.text2,
    fontSize: 10,
    fontWeight: '700',
    lineHeight: 13,
  },
  runningStripText: {
    color: C.text,
    fontSize: 11.5,
    fontWeight: '600',
    lineHeight: 15,
    flexShrink: 1,
  },
  runningStripTextActive: {
    color: C.blue,
  },
  artifactNoticeBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 14,
    marginBottom: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.blue,
  },
  artifactNoticeMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  artifactNoticeText: {
    flex: 1,
    color: C.text,
    fontSize: 12,
    fontWeight: '600',
  },
  artifactNoticeAction: {
    color: C.blue,
    fontSize: 12,
    fontWeight: '700',
  },
  artifactNoticeClose: {
    padding: 2,
  },
  artifactProgressBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 14,
    marginBottom: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.hairline,
  },
  artifactProgressText: {
    flex: 1,
    color: C.text,
    fontSize: 12,
    fontWeight: '600',
  },
  inlineFileRefRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 6,
  },
  inlineFileChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    maxWidth: '100%',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.border,
  },
  inlineFileChipIcon: {
    fontSize: 12,
  },
  inlineFileChipText: {
    color: C.text,
    fontSize: 12,
    fontWeight: '600',
    maxWidth: 220,
  },
  userFoldBtn: {
    alignSelf: 'flex-end',
    marginTop: 6,
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 99,
    backgroundColor: C.field,
  },
  userFoldText: {
    color: C.text2,
    fontSize: 11,
    fontWeight: '600',
  },
  longFoldPill: {
    alignSelf: 'flex-start',
    marginTop: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 99,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.border,
  },
  longFoldPillText: {
    color: C.blue,
    fontSize: 12,
    fontWeight: '600',
  },
  branchBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 12,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.blue,
  },
  branchBannerText: {
    flex: 1,
    color: C.blue,
    fontSize: 12,
    fontWeight: '600',
  },
  forkBanner: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: 'rgba(245, 158, 11, 0.12)',
    borderTopWidth: 1,
    borderTopColor: 'rgba(245, 158, 11, 0.35)',
    gap: 8,
  },
  forkBannerText: {
    color: C.text,
    fontSize: 12.5,
    lineHeight: 18,
  },
  forkBannerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  forkPrimaryBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 99,
    backgroundColor: C.paper,
  },
  forkPrimaryText: {
    color: INK.onPaper,
    fontSize: 12,
    fontWeight: '700',
  },
  forkSecondaryBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 99,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.hairline,
  },
  forkSecondaryText: {
    color: C.text,
    fontSize: 12,
    fontWeight: '600',
  },
  readOnlyBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderTopWidth: 1,
    borderTopColor: C.hairline,
    backgroundColor: C.sheet2,
  },
  readOnlyText: {
    flex: 1,
    color: C.text2,
    fontSize: 12,
    lineHeight: 17,
  },
  diffChipBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 99,
    backgroundColor: C.paper,
  },
  diffChipText: {
    color: INK.onPaper,
    fontSize: 12,
    fontWeight: '600',
  },
  composerWrap: {
    paddingHorizontal: 12,
    paddingTop: 6,
    paddingBottom: 10,
    gap: 8,
    backgroundColor: atmosphere ? 'transparent' : C.bg,
  },
  floatingChips: {
    gap: 8,
    paddingHorizontal: 4,
    alignItems: 'center',
  },
  permFloatPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 99,
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.cardRaised,
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.hairline,
    ...T.shadow.card,
  },
  permFloatIcon: {
    fontSize: 12,
    color: C.text2,
  },
  permFloatText: {
    color: C.text,
    fontSize: 12.5,
    fontWeight: '600',
  },
  permFloatChevron: {
    color: C.text2,
    fontSize: 14,
  },
  quickChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 99,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.border,
  },
  attachFloatPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 99,
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.cardRaised,
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.hairline,
    ...T.shadow.card,
  },
  pendingAttachRow: {
    gap: 8,
    paddingHorizontal: 4,
    alignItems: 'center',
  },
  pendingAttachChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingLeft: 5,
    paddingRight: 8,
    paddingVertical: 5,
    borderRadius: 12,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.border,
    maxWidth: 196,
  },
  pendingAttachThumb: {
    width: 28,
    height: 28,
    borderRadius: 7,
    backgroundColor: C.field,
  },
  pendingAttachIconBox: {
    width: 28,
    height: 28,
    borderRadius: 7,
    backgroundColor: C.field,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pendingAttachName: {
    color: C.text,
    fontSize: 12,
    fontWeight: '500',
    flexShrink: 1,
  },
  pendingAttachRemove: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: C.field,
    alignItems: 'center',
    justifyContent: 'center',
  },
  quickChipText: {
    color: C.text,
    fontSize: 12,
    fontWeight: '500',
  },
  quickChipAccent: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 99,
    backgroundColor: C.selected,
    borderWidth: 1,
    borderColor: C.selectedBorder,
  },
  quickChipAccentText: {
    color: C.green,
    fontSize: 12,
    fontWeight: '600',
  },
  composerPill: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: 28,
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.cardRaised,
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.border,
    ...T.shadow.card,
  },
  plusBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: C.field,
    alignItems: 'center',
    justifyContent: 'center',
  },
  plusBtnActive: {
    backgroundColor: C.paper,
  },
  composerInput: {
    flex: 1,
    color: C.text,
    fontSize: 15,
    lineHeight: 21,
    maxHeight: 112,
    paddingVertical: 7,
    paddingHorizontal: 4,
  },
  sendBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: C.paper,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendBtnDisabled: {
    opacity: 0.35,
  },
  sheetScrim: {
    flex: 1,
    backgroundColor: C.scrim,
    justifyContent: 'flex-end',
  },
  sheetHandle: {
    width: 38,
    height: 4,
    borderRadius: 2,
    backgroundColor: C.handle,
    alignSelf: 'center',
    marginBottom: 8,
  },
  modelSheet: {
    backgroundColor: C.sheet,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 18,
    paddingTop: 12,
    paddingBottom: 32,
    gap: 10,
  },
  modelSheetTitle: {
    color: C.text,
    fontSize: 16.5,
    fontWeight: '700',
  },
  modelSheetHint: {
    color: C.text2,
    fontSize: 12,
    lineHeight: 17,
  },
  modelSearchWrap: {
    backgroundColor: C.field,
    borderRadius: 12,
    paddingHorizontal: 12,
    height: 38,
    justifyContent: 'center',
  },
  modelSearchInput: {
    color: C.text,
    fontSize: 13.5,
    paddingVertical: 0,
  },
  modelEmptyText: {
    color: C.text2,
    fontSize: 13,
    textAlign: 'center',
    paddingVertical: 20,
  },
  modelListScroll: {
    maxHeight: 380,
    marginTop: 4,
  },
  modelList: {
    gap: 7,
    paddingBottom: 6,
  },
  modelOption: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 14,
    backgroundColor: C.field,
    gap: 10,
  },
  modelOptionSelected: {
    backgroundColor: C.selected,
    borderWidth: 1,
    borderColor: C.selectedBorder,
  },
  modelOptionText: {
    color: C.text,
    fontSize: 14,
    fontWeight: '500',
  },
  modelOptionSub: {
    color: C.text2,
    fontSize: 11.5,
    marginTop: 1,
  },
  pickerRowLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  agentPickerNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  agentOnlineDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  permOptionIconBox: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: C.cardRaised,
    alignItems: 'center',
    justifyContent: 'center',
  },
  permOptionIconBoxOn: {
    backgroundColor: 'rgba(34,197,94,0.14)',
  },
  permOptionGlyph: {
    fontSize: 15,
    width: 22,
    textAlign: 'center',
    color: C.text,
  },
  permOptionCopy: {
    flex: 1,
  },
  queueBar: {
    marginHorizontal: 12,
    marginBottom: 6,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 12,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.border,
    gap: 5,
  },
  queueTitle: {
    color: C.text2,
    fontSize: 10.5,
    fontWeight: '700',
  },
  queueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  queueItemText: {
    flex: 1,
    color: C.text,
    fontSize: 12,
  },
  queueActionBtn: {
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
    backgroundColor: C.field,
  },
  queueActionText: {
    color: C.text2,
    fontSize: 10.5,
    fontWeight: '600',
  },
  slashMenu: {
    marginHorizontal: 12,
    marginBottom: 6,
    borderRadius: 12,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.border,
    overflow: 'hidden',
  },
  slashRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: C.hairline,
  },
  slashCmd: {
    color: C.blue,
    fontSize: 12.5,
    fontWeight: '700',
    minWidth: 56,
  },
  slashDesc: {
    flex: 1,
    color: C.text2,
    fontSize: 11.5,
  },
  pressed: {
    opacity: 0.68,
  },
  returnRoomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingBottom: 4,
  },
  returnRoomPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    maxWidth: '100%',
    paddingHorizontal: 12,
    paddingVertical: 6.5,
    borderRadius: 999,
    backgroundColor: atmosphere ? atmosphere.glassSurface : '#2563eb14',
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : '#2563eb33',
    ...T.shadow.card,
  },
  returnRoomText: {
    color: C.blue,
    fontSize: 12.5,
    fontWeight: '600',
    flexShrink: 1,
  },
  secondLookCard: {
    borderRadius: 18,
    padding: 14,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.border,
    gap: 10,
    ...T.shadow.card,
  },
  secondLookHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  secondLookTitle: {
    color: C.text,
    fontSize: 14,
    fontWeight: '700',
  },
  secondLookDismiss: {
    color: C.text2,
    fontSize: 12,
    fontWeight: '600',
  },
  secondLookItem: {
    gap: 6,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: C.hairline,
  },
  secondLookAgentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  secondLookAgentName: {
    color: C.text,
    fontSize: 13,
    fontWeight: '700',
  },
  secondLookApplyBtn: {
    height: 38,
    borderRadius: 12,
    backgroundColor: C.paper,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  secondLookApplyText: {
    color: INK.onPaper,
    fontSize: 13,
    fontWeight: '600',
  },
}), false);
