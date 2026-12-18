import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  Share,
  Text,
  TextInput,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollViewInstance,
} from 'react-native';
import { useIsFocused, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import {
  cleanCodexDisplayText,
  type CodexChat,
  type CodexChatMessage,
  type CodexFileChange,
  type DesktopHiveRoom,
  type DesktopHiveRoomSummary,
  type HostAgentInfo,
} from '../codexSupervisor';
import { DiffViewerModal } from '../components/hive/DiffViewerModal';
import { FileChangesCard } from '../components/hive/FileChangesCard';
import { HiveConnectionModal } from '../components/hive/HiveConnectionModal';
import { HiveDrawer } from '../components/hive/HiveDrawer';
import { HiveRoomsModal } from '../components/hive/HiveRoomsModal';
import {
  ArrowUpIcon,
  CheckIcon,
  ChevronDownIcon,
  CopyIcon,
  ExportIcon,
  HiveIcon,
  MenuIcon,
  PlusIcon,
  SparklesIcon,
} from '../components/Icons';
import { MarkdownMessage } from '../components/MarkdownMessage';
import { t, useTranslation } from '../i18n';
import type { RootStackParamList } from '../nav';
import { useStore } from '../store';
import { themedStyles } from '../theme';
import {
  addTaskDirectDesktopHiveRoom,
  connectHive,
  createDirectDesktopHiveRoom,
  deleteDirectDesktopHiveRoom,
  disconnectHive,
  getDirectDesktopHiveRoom,
  hiveStatus,
  listDirectAgentThreads,
  listDirectDesktopHiveRooms,
  listDirectHiveAgents,
  listHiveThreads,
  readDirectAgentMessages,
  readDirectHiveMessages,
  readHiveConfig,
  sayDirectDesktopHiveRoom,
  sendDirectAgentMessage,
  sendDirectHiveMessage,
  type HiveStatus,
} from '../hive';

const DEFAULT_CODEX_AGENT: HostAgentInfo = {
  agentId: 'codex',
  displayName: 'Codex',
  hostId: 'local',
  online: true,
  readOnly: false,
  models: ['gpt-5.4', 'gpt-5.3-codex', 'o3'],
  activeModel: 'default',
  capabilities: ['listSessions', 'dispatchTask', 'observeTask', 'approvalState', 'modelInfo'],
};

const QUICK_PROMPTS: Array<{ label: string; prompt: string }> = [
  { label: '汇报进度', prompt: '请简要汇报当前已完成的部分、剩余步骤和阻塞点。' },
  { label: '修复报错', prompt: '请排查最近的报错，完成修复后重新运行测试验证。' },
  { label: '跑测试验证', prompt: '请运行相关测试与检查，确认所有改动无回归。' },
];

export function HiveScreen() {
  useTranslation();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const focused = useIsFocused();
  const { styles, C, INK, scheme } = useStyles();
  const {
    connection,
    bots,
    loadCodexChats,
    loadCodexMessages,
    loadCodexAgents,
    loadCodexAgentThreads,
    loadCodexAgentMessages,
    sendCodexAgentMessage,
    loadDesktopHiveRooms,
    createDesktopHiveRoom,
    getDesktopHiveRoom,
    sayDesktopHiveRoom,
    addDesktopHiveRoomTask,
    deleteDesktopHiveRoom,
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

  // Sessions & messages
  const [sessionsByAgent, setSessionsByAgent] = useState<Record<string, CodexChat[]>>({});
  const [codexCursor, setCodexCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [selectedSession, setSelectedSession] = useState<CodexChat | null>(null);
  const [messages, setMessages] = useState<CodexChatMessage[]>([]);
  const [sessionFileChanges, setSessionFileChanges] = useState<CodexFileChange[]>([]);
  const [turnStatus, setTurnStatus] = useState<string | null>(null);

  // Computer Hive rooms
  const [desktopRooms, setDesktopRooms] = useState<DesktopHiveRoomSummary[]>([]);

  // UI overlays & composer
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [connectionOpen, setConnectionOpen] = useState(false);
  const [roomsOpen, setRoomsOpen] = useState(false);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [diffModal, setDiffModal] = useState<{ visible: boolean; changes: CodexFileChange[]; index: number }>({
    visible: false,
    changes: [],
    index: 0,
  });
  const [quickOpen, setQuickOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [copiedIndex, setCopiedIndex] = useState<number | null>(null);
  const [expandedTools, setExpandedTools] = useState<Record<number, boolean>>({});
  const [showScrollBottom, setShowScrollBottom] = useState(false);

  // Loading & feedback
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const scrollRef = useRef<ScrollViewInstance>(null);
  const loadTokenRef = useRef(0);
  const msgPendingRef = useRef(false);
  const sendLockRef = useRef(false);

  const directConnected = directStatus?.connected === true;
  const transport: 'bridge' | 'direct' | 'none' = directConnected
    ? 'direct'
    : bridgeConnected
      ? 'bridge'
      : 'none';
  const connected = transport !== 'none';

  const currentSessions = useMemo(
    () => sessionsByAgent[activeAgentId] || [],
    [sessionsByAgent, activeAgentId],
  );
  const activeAgent = useMemo(
    () => agents.find(a => a.agentId === activeAgentId) || DEFAULT_CODEX_AGENT,
    [agents, activeAgentId],
  );
  const isReadOnly = Boolean(selectedSession?.readOnly ?? activeAgent.readOnly);
  const canStartNewChat = !activeAgent.readOnly && activeAgent.agentId !== 'codex';
  const availableModels = useMemo(
    () => (Array.isArray(activeAgent.models) && activeAgent.models.length ? activeAgent.models : []),
    [activeAgent.models],
  );
  const currentModel = selectedModels[activeAgentId] || activeAgent.activeModel || availableModels[0] || 'default';

  const hasInlineFileChanges = useMemo(
    () => messages.some(msg => Array.isArray(msg.fileChanges) && msg.fileChanges.length > 0),
    [messages],
  );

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
        setMessages(Array.isArray(res.messages) ? res.messages : []);
        setSessionFileChanges(Array.isArray(res.fileChanges) ? res.fileChanges : []);
        setTurnStatus(res.turnStatus ?? null);
        if (res.hostName) setHostName(res.hostName);
        setError('');
      } catch (err) {
        if (loadTokenRef.current === tokenId && !silent) {
          setError(err instanceof Error ? err.message : t('无法读取会话内容。'));
        }
      } finally {
        msgPendingRef.current = false;
        if (loadTokenRef.current === tokenId && !silent) setLoadingMessages(false);
      }
    },
    [loadCodexMessages, loadCodexAgentMessages],
  );

  const bootstrap = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [config, dStatus] = await Promise.all([readHiveConfig(), hiveStatus()]);
      setEndpoint(config.endpoint);
      setDirectStatus(dStatus);

      const mode: 'bridge' | 'direct' | 'none' = dStatus.connected
        ? 'direct'
        : bridgeConnected
          ? 'bridge'
          : 'none';
      if (mode === 'none') {
        setAgents([{ ...DEFAULT_CODEX_AGENT, online: false }]);
        return;
      }

      try {
        const agentInfo = mode === 'bridge' ? await loadCodexAgents() : await listDirectHiveAgents();
        if (agentInfo?.hostName) setHostName(agentInfo.hostName);
        if (Array.isArray(agentInfo?.agents) && agentInfo.agents.length) {
          setAgents(agentInfo.agents);
        }
      } catch {
        setAgents([DEFAULT_CODEX_AGENT]);
      }

      void refreshDesktopRooms(mode);
      const rows = await loadAgentSessions(activeAgentId, mode);
      setSelectedSession(prev => {
        if (prev?.id === '__new__' && prev.agentId === activeAgentId) return prev;
        if (prev && rows.some(item => item.id === prev.id && (item.agentId || 'codex') === (prev.agentId || 'codex'))) {
          return rows.find(item => item.id === prev.id) || prev;
        }
        return rows[0] || null;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : t('蜂巢读取失败，请重试。'));
    } finally {
      setLoading(false);
    }
  }, [bridgeConnected, activeAgentId, loadCodexAgents, loadAgentSessions, refreshDesktopRooms]);

  useEffect(() => {
    if (focused) void bootstrap();
  }, [focused, bootstrap]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', next => {
      if (next === 'active' && focused) void bootstrap();
    });
    return () => sub.remove();
  }, [focused, bootstrap]);

  useEffect(() => {
    loadTokenRef.current += 1;
    setExpandedTools({});
    setCopiedIndex(null);
    if (!focused || transport === 'none' || !selectedSession?.id || selectedSession.id === '__new__') {
      if (!selectedSession?.id || selectedSession.id === '__new__') {
        setMessages([]);
        setSessionFileChanges([]);
      }
      return;
    }
    void loadMessagesFor(selectedSession, transport, false);
    if (selectedSession.readOnly || (selectedSession.agentId && selectedSession.agentId !== 'codex')) return;
    const timer = setInterval(() => {
      void loadMessagesFor(selectedSession, transport, true);
    }, 8000);
    return () => clearInterval(timer);
  }, [focused, transport, selectedSession?.id, selectedSession?.agentId, loadMessagesFor]);

  async function handleSelectAgent(agentId: string) {
    setActiveAgentId(agentId);
    setError('');
    setNotice('');
    if (transport === 'none') return;
    setLoading(true);
    try {
      const rows = await loadAgentSessions(agentId, transport);
      setSelectedSession(rows[0] || null);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('无法读取该 Agent 的会话列表。'));
    } finally {
      setLoading(false);
    }
  }

  function handleStartNewChat() {
    if (!canStartNewChat) {
      setQuickOpen(prev => !prev);
      return;
    }
    setSelectedSession({
      id: '__new__',
      title: t('新对话'),
      agentId: activeAgentId,
      readOnly: false,
    });
    setMessages([]);
    setSessionFileChanges([]);
    setNotice('');
    setError('');
  }

  async function handlePullRefresh() {
    if (refreshing || transport === 'none') return;
    setRefreshing(true);
    try {
      if (selectedSession && selectedSession.id !== '__new__') {
        await loadMessagesFor(selectedSession, transport, false);
      } else {
        await bootstrap();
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

  async function handleSendPrompt(rawText: string, clearDraft = true) {
    const prompt = rawText.trim();
    if (!prompt || !selectedSession || isReadOnly || transport === 'none' || sendLockRef.current) return;
    sendLockRef.current = true;
    setSending(true);
    setError('');
    setNotice('');
    Keyboard.dismiss();
    void Haptics.selectionAsync?.().catch(() => undefined);
    const agentId = selectedSession.agentId || 'codex';
    try {
      if (agentId === 'codex') {
        const res = transport === 'bridge'
          ? await sendCodexMessage(selectedSession.id, prompt)
          : await sendDirectHiveMessage(selectedSession.id, prompt);
        if (res?.status === 'ambiguous') {
          setError(t('消息可能已经送达，请刷新确认，不要重复发送。'));
          await loadMessagesFor(selectedSession, transport, false);
          return;
        }
        if (clearDraft) setDraft('');
        setQuickOpen(false);
        setNotice(t('已发送到电脑 Codex，正在等待回复…'));
        await loadMessagesFor(selectedSession, transport, false);
      } else {
        // Optimistic user bubble while Claude / DSH / Antigravity executes
        setMessages(prev => [...prev, { role: 'user', phase: 'prompt', content: prompt }]);
        if (clearDraft) setDraft('');
        setQuickOpen(false);
        setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 60);

        const payload = {
          agent: agentId,
          ...(selectedSession.id && selectedSession.id !== '__new__' ? { threadId: selectedSession.id } : {}),
          prompt,
          ...(currentModel && currentModel !== 'default' ? { model: currentModel } : {}),
          ...(selectedSession.cwd ? { cwd: selectedSession.cwd } : {}),
        };
        const res = transport === 'bridge'
          ? await sendCodexAgentMessage(payload)
          : await sendDirectAgentMessage(payload);
        if (res?.status === 'ambiguous') {
          setError(t('指令执行超时，请下拉刷新核对结果，勿重复发送。'));
          return;
        }
        if (res.reply) {
          setMessages(prev => [...prev, { role: 'assistant', phase: 'final', content: res.reply! }]);
        }
        const rows = await loadAgentSessions(agentId, transport);
        if (selectedSession.id === '__new__' && rows[0]) {
          setSelectedSession(rows[0]);
        } else if (selectedSession.id !== '__new__') {
          await loadMessagesFor(selectedSession, transport, true);
        }
      }
      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 80);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('消息发送失败，请重试。'));
    } finally {
      sendLockRef.current = false;
      setSending(false);
    }
  }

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
        await bootstrap();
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
    await bootstrap();
  }

  // Room action delegates (works over both Direct HTTPS and Bridge!)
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
    async (input: { title: string; mode: 'collaborate' | 'each'; members: Array<{ agentId: string; sessionId?: string; sessionTitle?: string; label?: string; model?: string }>; goal?: string }): Promise<DesktopHiveRoom> => {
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
    async (roomId: string, text: string, toSeatIds?: string[]): Promise<DesktopHiveRoom> => {
      const res = transport === 'bridge'
        ? await sayDesktopHiveRoom(roomId, text, toSeatIds)
        : await sayDirectDesktopHiveRoom(roomId, text, toSeatIds);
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
    setShowScrollBottom(distanceFromBottom > 180);
  }

  const transportLabel = directConnected
    ? t('已连接 · HTTPS 直连')
    : bridgeConnected
      ? t('已连接 · 经由桥接')
      : t('未连接');

  const centerSubtitle = [
    activeAgent.displayName,
    currentModel && currentModel !== 'default' ? currentModel : null,
    isReadOnly ? t('只读') : (hostName || (connected ? t('电脑端') : t('未连接'))),
  ]
    .filter(Boolean)
    .join(' · ');

  const isRunningTurn = turnStatus === 'inProgress' || selectedSession?.status?.type === 'active';

  return (
    <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
      {/* Spacious DSH-style Top Header Bar (1 button left, wide capsule center, 2 distinct buttons right) */}
      <View style={styles.topBar}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('打开会话列表')}
          onPress={() => setDrawerOpen(true)}
          style={({ pressed }) => [styles.circleBtn, pressed && styles.pressed]}
        >
          <MenuIcon size={18} color={C.text} />
        </Pressable>

        <Pressable
          accessibilityRole="button"
          onPress={() => setDrawerOpen(true)}
          style={({ pressed }) => [styles.titleCapsule, pressed && styles.pressed]}
        >
          <Text style={styles.capsuleTitle} numberOfLines={1}>
            {selectedSession?.title || t('蜂巢')}
          </Text>
          <View style={styles.capsuleSubRow}>
            <View
              style={[
                styles.liveDot,
                { backgroundColor: connected ? (isRunningTurn || sending ? C.blue : C.green) : C.text3 },
              ]}
            />
            <Text style={styles.capsuleSub} numberOfLines={1}>
              {centerSubtitle}
            </Text>
          </View>
        </Pressable>

        <View style={styles.topRight}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('蜂巢协作群')}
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

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={canStartNewChat ? t('新对话') : t('快捷指令')}
            onPress={handleStartNewChat}
            style={({ pressed }) => [styles.circleBtn, pressed && styles.pressed]}
          >
            <PlusIcon size={17} color={C.text} />
          </Pressable>
        </View>
      </View>

      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={0}
      >
        <View style={styles.flex}>
          {!connected ? (
            <View style={styles.emptyStage}>
              <View style={styles.emptyIconWrap}>
                <HiveIcon size={28} color={INK.onPaper} />
              </View>
              <Text style={styles.emptyHeading}>{t('连接电脑端 Agent 蜂巢')}</Text>
              <Text style={styles.emptyDesc}>
                {t('连接电脑 Companion 后，可直接在手机操控 Codex、Claude、DSH 与反重力，浏览文件改动 Diff 并拉起多 Agent 分工蜂巢群。')}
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
                  onPress={() => void bootstrap()}
                  style={({ pressed }) => [styles.secondaryPill, pressed && styles.pressed]}
                >
                  <Text style={styles.secondaryPillText}>{t('重试连接')}</Text>
                </Pressable>
              </View>
            </View>
          ) : !selectedSession ? (
            <View style={styles.emptyStage}>
              {loading ? (
                <>
                  <ActivityIndicator color={C.text2} />
                  <Text style={styles.emptyDesc}>{t('正在读取电脑 Agent 会话…')}</Text>
                </>
              ) : (
                <>
                  <Text style={styles.emptyHeading}>{t('选择一个电脑端会话')}</Text>
                  <Text style={styles.emptyDesc}>
                    {t('打开左侧抽屉可切换电脑上的 Codex、Claude、DSH 或反重力会话，也可以右上角直接拉起多 Agent 蜂巢群。')}
                  </Text>
                  <View style={styles.emptyActions}>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => setDrawerOpen(true)}
                      style={({ pressed }) => [styles.primaryPill, pressed && styles.pressed]}
                    >
                      <Text style={styles.primaryPillText}>{t('选择会话')}</Text>
                    </Pressable>
                    {canStartNewChat ? (
                      <Pressable
                        accessibilityRole="button"
                        onPress={handleStartNewChat}
                        style={({ pressed }) => [styles.secondaryPill, pressed && styles.pressed]}
                      >
                        <Text style={styles.secondaryPillText}>{t('新建对话')}</Text>
                      </Pressable>
                    ) : null}
                  </View>
                </>
              )}
            </View>
          ) : (
            <ScrollView
              ref={scrollRef}
              style={styles.flex}
              contentContainerStyle={styles.chatContent}
              keyboardShouldPersistTaps="handled"
              onScroll={handleScroll}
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
                  <Text style={styles.emptyDesc}>
                    {selectedSession.id === '__new__'
                      ? t('在下方输入消息，即可在电脑上开启一段新的 {0} 对话。', { '0': activeAgent.displayName })
                      : t('该会话暂时没有可显示的消息。')}
                  </Text>
                </View>
              ) : null}

              {messages.map((msg, index) => {
                const isUser = msg.role === 'user';
                const displayText = cleanCodexDisplayText(msg.content);
                const msgChanges = Array.isArray(msg.fileChanges) ? msg.fileChanges : [];
                const msgTools = Array.isArray(msg.tools) ? msg.tools : [];
                const toolsOpen = Boolean(expandedTools[index]);

                if (isUser) {
                  return (
                    <View key={`u-${index}`} style={styles.userRow}>
                      <View style={styles.userBubble}>
                        <Text selectable style={styles.userText}>
                          {displayText}
                        </Text>
                      </View>
                    </View>
                  );
                }

                return (
                  <View key={`a-${index}`} style={styles.assistantBlock}>
                    {displayText ? (
                      <MarkdownMessage text={displayText} users={bots} baseStyle={styles.assistantText} />
                    ) : null}

                    {/* DSH-style subtle action bar under assistant output */}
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

                    {/* Inline File Changes Card (DSH Go Screenshot 2 style) */}
                    {msgChanges.length ? (
                      <FileChangesCard
                        changes={msgChanges}
                        onOpenDiff={fileIndex => openDiffViewer(msgChanges, fileIndex)}
                      />
                    ) : null}
                  </View>
                );
              })}

              {!hasInlineFileChanges && sessionFileChanges.length ? (
                <FileChangesCard
                  changes={sessionFileChanges}
                  onOpenDiff={fileIndex => openDiffViewer(sessionFileChanges, fileIndex)}
                />
              ) : null}

              {(isRunningTurn || sending) ? (
                <View style={styles.runningBanner}>
                  <ActivityIndicator size="small" color={C.blue} />
                  <Text style={styles.runningText}>
                    {t('{0} 正在电脑端执行中…', { '0': activeAgent.displayName })}
                  </Text>
                </View>
              ) : null}
            </ScrollView>
          )}

          {showScrollBottom && selectedSession ? (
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
          </View>
        ) : null}
        {notice ? (
          <View style={styles.bannerNotice}>
            <Text accessibilityRole="status" style={styles.bannerNoticeText}>{notice}</Text>
          </View>
        ) : null}

        {/* Bottom Composer with DSH-style floating Model Picker pill */}
        {connected && selectedSession ? (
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
              {/* Floating Model Picker + Diff / Quick Prompt pills (like DSH Go Screenshot 2) */}
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.floatingChips}
              >
                {availableModels.length > 0 ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => setModelPickerOpen(true)}
                    style={({ pressed }) => [styles.modelPill, pressed && styles.pressed]}
                  >
                    <SparklesIcon size={13} color={C.text2} />
                    <Text style={styles.modelPillText} numberOfLines={1}>
                      {currentModel === 'default' ? t('默认模型') : currentModel}
                    </Text>
                    <Text style={styles.modelPillChevron}>›</Text>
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

                {quickOpen
                  ? QUICK_PROMPTS.map(item => (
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
                    ))
                  : null}
              </ScrollView>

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

                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('发送')}
                  disabled={sending || !draft.trim()}
                  onPress={() => void handleSendPrompt(draft, true)}
                  style={({ pressed }) => [
                    styles.sendBtn,
                    (!draft.trim() || sending) && styles.sendBtnDisabled,
                    pressed && styles.pressed,
                  ]}
                >
                  {sending ? (
                    <ActivityIndicator size="small" color={INK.onPaper} />
                  ) : (
                    <ArrowUpIcon size={17} color={INK.onPaper} />
                  )}
                </Pressable>
              </View>
            </View>
          )
        ) : null}
      </KeyboardAvoidingView>

      {/* Left Session & Agent Drawer */}
      <HiveDrawer
        visible={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        onExitHive={() => navigation.goBack()}
        agents={agents}
        activeAgentId={activeAgentId}
        onSelectAgent={id => void handleSelectAgent(id)}
        sessions={currentSessions}
        selectedSessionId={selectedSession?.id || ''}
        onSelectSession={session => {
          setSelectedSession(session);
          setNotice('');
        }}
        onNewChat={handleStartNewChat}
        canNewChat={canStartNewChat}
        hasMore={activeAgentId === 'codex' && Boolean(codexCursor)}
        loadingMore={loadingMore}
        onLoadMore={() => void handleLoadMore()}
        loading={loading}
        hostName={hostName}
        transportLabel={transportLabel}
        connected={connected}
        roomCount={desktopRooms.length}
        onOpenHiveRooms={() => setRoomsOpen(true)}
        onOpenConnection={() => setConnectionOpen(true)}
      />

      {/* Dedicated Connection Settings Sheet */}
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
        error={error}
        notice={notice}
      />

      {/* Dedicated Computer-Agent Hive Rooms Sheet */}
      <HiveRoomsModal
        visible={roomsOpen}
        onClose={() => setRoomsOpen(false)}
        connected={connected}
        agents={agents}
        sessionsByAgent={sessionsByAgent}
        onEnsureAgentSessions={ensureAgentSessionsForRoom}
        rooms={desktopRooms}
        onRefreshRooms={() => refreshDesktopRooms()}
        onCreateRoom={handleCreateDesktopRoom}
        onGetRoom={handleGetDesktopRoom}
        onSayRoom={handleSayDesktopRoom}
        onAddTask={handleAddDesktopRoomTask}
        onDeleteRoom={handleDeleteDesktopRoom}
        onOpenDiff={openDiffViewer}
        bots={bots}
      />

      {/* Model Picker Bottom Sheet */}
      <Modal
        visible={modelPickerOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setModelPickerOpen(false)}
      >
        <Pressable style={styles.sheetScrim} onPress={() => setModelPickerOpen(false)}>
          <Pressable style={styles.modelSheet} onPress={() => {}}>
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
            <View style={styles.modelList}>
              {availableModels.map(m => {
                const selected = m === currentModel;
                return (
                  <Pressable
                    key={m}
                    onPress={() => {
                      setSelectedModels(prev => ({ ...prev, [activeAgentId]: m }));
                      setModelPickerOpen(false);
                    }}
                    style={[styles.modelOption, selected && styles.modelOptionSelected]}
                  >
                    <Text style={[styles.modelOptionText, selected && { fontWeight: '700' }]}>
                      {m === 'default' ? t('默认模型') : m}
                    </Text>
                    {selected ? <CheckIcon size={16} color={C.green} /> : null}
                  </Pressable>
                );
              })}
            </View>
          </Pressable>
        </Pressable>
      </Modal>

      {/* File Diff Viewer Sheet */}
      <DiffViewerModal
        visible={diffModal.visible}
        changes={diffModal.changes}
        initialIndex={diffModal.index}
        onClose={() => setDiffModal(prev => ({ ...prev, visible: false }))}
      />
    </SafeAreaView>
  );
}

const useStyles = themedStyles(({ C, INK, T }) => ({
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
    gap: 10,
    backgroundColor: C.bg,
  },
  topRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  circleBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.hairline,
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
  roomBadgeText: {
    color: '#ffffff',
    fontSize: 9.5,
    fontWeight: '700',
  },
  titleCapsule: {
    flex: 1,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 22,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.hairline,
    alignItems: 'center',
    justifyContent: 'center',
    ...T.shadow.card,
  },
  capsuleTitle: {
    color: C.text,
    fontSize: 14,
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
    fontSize: 11,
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
    paddingHorizontal: 20,
    paddingVertical: 11,
    borderRadius: 22,
    backgroundColor: C.paper,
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
  chatContent: {
    paddingHorizontal: 18,
    paddingTop: 14,
    paddingBottom: 32,
    gap: 18,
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
    borderRadius: 19,
    borderBottomRightRadius: 6,
    backgroundColor: C.bubble,
  },
  userText: {
    color: C.text,
    fontSize: 15,
    lineHeight: 22,
  },
  assistantBlock: {
    gap: 8,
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
    color: C.text2,
    fontSize: 12.5,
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
    paddingHorizontal: 14,
    paddingVertical: 8,
    backgroundColor: C.recording,
    borderTopWidth: 1,
    borderTopColor: C.hairline,
  },
  bannerErrorText: {
    color: C.red,
    fontSize: 12.5,
    lineHeight: 18,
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
    backgroundColor: C.bg,
  },
  floatingChips: {
    gap: 8,
    paddingHorizontal: 4,
    alignItems: 'center',
  },
  modelPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 99,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.border,
    ...T.shadow.card,
  },
  modelPillText: {
    color: C.text,
    fontSize: 12,
    fontWeight: '600',
    maxWidth: 140,
  },
  modelPillChevron: {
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
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.border,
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
  modelSheet: {
    backgroundColor: C.sheet,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 18,
    paddingTop: 18,
    paddingBottom: 32,
    gap: 10,
  },
  modelSheetTitle: {
    color: C.text,
    fontSize: 16,
    fontWeight: '700',
  },
  modelSheetHint: {
    color: C.text2,
    fontSize: 12,
    lineHeight: 17,
  },
  modelList: {
    gap: 6,
    marginTop: 4,
  },
  modelOption: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 13,
    borderRadius: 13,
    backgroundColor: C.field,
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
  pressed: {
    opacity: 0.68,
  },
}));
