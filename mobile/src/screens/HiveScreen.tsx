import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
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
  type HostAgentInfo,
} from '../codexSupervisor';
import { DiffViewerModal } from '../components/hive/DiffViewerModal';
import { FileChangesCard } from '../components/hive/FileChangesCard';
import { HiveDrawer } from '../components/hive/HiveDrawer';
import { HivePanelModal } from '../components/hive/HivePanelModal';
import {
  ArrowUpIcon,
  BackIcon,
  CheckIcon,
  ChevronDownIcon,
  CopyIcon,
  ExportIcon,
  HiveIcon,
  MenuIcon,
  PlusIcon,
  RefreshIcon,
} from '../components/Icons';
import { MarkdownMessage } from '../components/MarkdownMessage';
import { t, useTranslation } from '../i18n';
import type { RootStackParamList } from '../nav';
import { useStore } from '../store';
import { themedStyles } from '../theme';
import {
  connectHive,
  createHiveTask,
  disconnectHive,
  hiveStatus,
  listDirectAgentThreads,
  listDirectHiveAgents,
  listHiveRooms,
  listHiveThreads,
  readDirectAgentMessages,
  readDirectHiveMessages,
  readHiveConfig,
  refreshHiveRoom,
  sendDirectHiveMessage,
  type HiveRoom,
  type HiveStatus,
} from '../hive';

const DEFAULT_CODEX_AGENT: HostAgentInfo = {
  agentId: 'codex',
  displayName: 'Codex',
  hostId: 'local',
  online: true,
  readOnly: false,
  capabilities: ['listSessions', 'dispatchTask', 'observeTask', 'approvalState'],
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
  const { styles, C, INK } = useStyles();
  const {
    connection,
    bots,
    loadCodexChats,
    loadCodexMessages,
    loadCodexAgents,
    loadCodexAgentThreads,
    loadCodexAgentMessages,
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

  // Sessions & messages
  const [sessionsByAgent, setSessionsByAgent] = useState<Record<string, CodexChat[]>>({});
  const [codexCursor, setCodexCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [selectedSession, setSelectedSession] = useState<CodexChat | null>(null);
  const [messages, setMessages] = useState<CodexChatMessage[]>([]);
  const [sessionFileChanges, setSessionFileChanges] = useState<CodexFileChange[]>([]);
  const [turnStatus, setTurnStatus] = useState<string | null>(null);

  // UI overlays & composer
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);
  const [panelTab, setPanelTab] = useState<'hive' | 'settings'>('hive');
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

  // Hive tracked rooms & feedback
  const [rooms, setRooms] = useState<HiveRoom[]>([]);
  const [busyRoomId, setBusyRoomId] = useState('');
  const [loading, setLoading] = useState(false);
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
  const isReadOnly = Boolean(selectedSession?.readOnly || activeAgent.readOnly);

  const hasInlineFileChanges = useMemo(
    () => messages.some(msg => Array.isArray(msg.fileChanges) && msg.fileChanges.length > 0),
    [messages],
  );

  const loadAgentSessions = useCallback(
    async (agentId: string, mode: 'bridge' | 'direct', cursor?: string) => {
      if (agentId === 'codex') {
        if (mode === 'bridge') {
          const sidebar = await loadCodexChats(cursor);
          const rows = (sidebar.threads || []).map(item => ({
            ...item,
            agentId: 'codex',
            readOnly: false,
          }));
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
        readOnly: res.readOnly !== false,
      }));
      setSessionsByAgent(prev => ({ ...prev, [agentId]: rows }));
      return rows;
    },
    [loadCodexChats, loadCodexAgentThreads],
  );

  const loadMessagesFor = useCallback(
    async (session: CodexChat, mode: 'bridge' | 'direct', silent = false) => {
      if (!session?.id) return;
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
      const [config, dStatus, nextRooms] = await Promise.all([
        readHiveConfig(),
        hiveStatus(),
        listHiveRooms(),
      ]);
      setEndpoint(config.endpoint);
      setDirectStatus(dStatus);
      setRooms(nextRooms);

      const mode: 'bridge' | 'direct' | 'none' = dStatus.connected
        ? 'direct'
        : bridgeConnected
          ? 'bridge'
          : 'none';
      if (mode === 'none') {
        setAgents([{ ...DEFAULT_CODEX_AGENT, online: false }]);
        return;
      }

      // Discover agents (gracefully fall back to Codex-only on older companions)
      try {
        const agentInfo = mode === 'bridge' ? await loadCodexAgents() : await listDirectHiveAgents();
        if (agentInfo?.hostName) setHostName(agentInfo.hostName);
        if (Array.isArray(agentInfo?.agents) && agentInfo.agents.length) {
          setAgents(agentInfo.agents);
        }
      } catch {
        setAgents([DEFAULT_CODEX_AGENT]);
      }

      const rows = await loadAgentSessions(activeAgentId, mode);
      setSelectedSession(prev => {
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
  }, [bridgeConnected, activeAgentId, loadCodexAgents, loadAgentSessions]);

  useEffect(() => {
    if (focused) void bootstrap();
  }, [focused, bootstrap]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', next => {
      if (next === 'active' && focused) void bootstrap();
    });
    return () => sub.remove();
  }, [focused, bootstrap]);

  // Load messages + gentle polling for active Codex session
  useEffect(() => {
    loadTokenRef.current += 1;
    setExpandedTools({});
    setCopiedIndex(null);
    if (!focused || transport === 'none' || !selectedSession?.id) {
      if (!selectedSession?.id) {
        setMessages([]);
        setSessionFileChanges([]);
      }
      return;
    }
    void loadMessagesFor(selectedSession, transport, false);
    if (selectedSession.readOnly) return;
    const timer = setInterval(() => {
      void loadMessagesFor(selectedSession, transport, true);
    }, 8000);
    return () => clearInterval(timer);
  }, [focused, transport, selectedSession?.id, selectedSession?.agentId, loadMessagesFor]);

  async function handleSelectAgent(agentId: string) {
    setActiveAgentId(agentId);
    if (transport === 'none') return;
    setLoading(true);
    try {
      const rows = await loadAgentSessions(agentId, transport);
      if (rows.length) setSelectedSession(rows[0]);
      else setSelectedSession(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('无法读取该 Agent 的会话列表。'));
    } finally {
      setLoading(false);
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
    if (!prompt || !selectedSession?.id || isReadOnly || transport === 'none' || sendLockRef.current) return;
    sendLockRef.current = true;
    setSending(true);
    setError('');
    setNotice('');
    Keyboard.dismiss();
    void Haptics.selectionAsync?.().catch(() => undefined);
    try {
      const res =
        transport === 'bridge'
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
      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 80);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('无法发送到 Codex。'));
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
        setNotice(t('Codex Companion 已连接。'));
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

  async function handleDispatchTrackedTask(goalText: string): Promise<boolean> {
    if (!selectedSession?.id || selectedSession.readOnly) return false;
    setError('');
    setNotice('');
    try {
      const res = await createHiveTask({
        threadId: selectedSession.id,
        threadTitle: selectedSession.title,
        goal: goalText,
      });
      setRooms(prev => [res.room, ...prev.filter(item => item.id !== res.room.id)]);
      setNotice(
        res.deliveryUnknown
          ? t('派单状态不确定，请刷新任务确认 Codex 是否收到，暂勿重复发送。')
          : res.room.delivery === 'rejected'
            ? (res.room.error || t('任务被 Companion 拒绝，请修改后重试。'))
            : t('任务已发送给 Codex。'),
      );
      return res.room.delivery === 'sent';
    } catch (err) {
      setError(err instanceof Error ? err.message : t('任务发送失败，请重试。'));
      return false;
    }
  }

  async function handleRefreshRoom(room: HiveRoom) {
    if (busyRoomId) return;
    setBusyRoomId(room.id);
    setError('');
    try {
      const res = await refreshHiveRoom(room.id);
      setRooms(prev => prev.map(item => item.id === room.id ? res.room : item));
    } catch (err) {
      setError(err instanceof Error ? err.message : t('任务状态读取失败，请重试。'));
    } finally {
      setBusyRoomId('');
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
    setShowScrollBottom(distanceFromBottom > 180);
  }

  const transportLabel = directConnected
    ? t('已连接 · HTTPS 直连')
    : bridgeConnected
      ? t('已连接 · 经由桥接')
      : t('未连接');

  const headerSubtitle = [
    activeAgent.displayName,
    isReadOnly ? t('只读') : null,
    hostName || (connected ? t('电脑端') : t('未连接')),
  ]
    .filter(Boolean)
    .join(' · ');

  const isRunningTurn = turnStatus === 'inProgress' || selectedSession?.status?.type === 'active';

  return (
    <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
      {/* Floating DSH-style top bar */}
      <View style={styles.topBar}>
        <View style={styles.topLeft}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('返回')}
            onPress={() => navigation.goBack()}
            style={({ pressed }) => [styles.circleBtn, pressed && styles.pressed]}
          >
            <BackIcon size={17} color={C.text} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('打开会话列表')}
            onPress={() => setDrawerOpen(true)}
            style={({ pressed }) => [styles.circleBtn, pressed && styles.pressed]}
          >
            <MenuIcon size={17} color={C.text} />
          </Pressable>
        </View>

        <Pressable
          accessibilityRole="button"
          onPress={() => setDrawerOpen(true)}
          style={({ pressed }) => [styles.titleCapsule, pressed && styles.pressed]}
        >
          <Text style={styles.capsuleTitle} numberOfLines={1}>
            {selectedSession?.title || t('蜂巢 · 电脑 Agent')}
          </Text>
          <View style={styles.capsuleSubRow}>
            <View
              style={[
                styles.liveDot,
                { backgroundColor: connected ? (isRunningTurn ? C.blue : C.green) : C.text3 },
              ]}
            />
            <Text style={styles.capsuleSub} numberOfLines={1}>
              {headerSubtitle}
            </Text>
          </View>
        </Pressable>

        <View style={styles.topRight}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('蜂巢控制台')}
            onPress={() => {
              setPanelTab('hive');
              setPanelOpen(true);
            }}
            style={({ pressed }) => [styles.circleBtn, pressed && styles.pressed]}
          >
            <HiveIcon size={17} color={C.text} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('刷新')}
            disabled={loading || loadingMessages}
            onPress={() => {
              if (selectedSession && transport !== 'none') {
                void loadMessagesFor(selectedSession, transport, false);
              } else {
                void bootstrap();
              }
            }}
            style={({ pressed }) => [styles.circleBtn, pressed && styles.pressed]}
          >
            <RefreshIcon size={16} color={C.text} />
          </Pressable>
        </View>
      </View>

      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={0}
      >
        {/* Main session body */}
        <View style={styles.flex}>
          {!connected ? (
            <View style={styles.emptyStage}>
              <View style={styles.emptyIconWrap}>
                <HiveIcon size={28} color={INK.onPaper} />
              </View>
              <Text style={styles.emptyHeading}>{t('连接电脑端 Agent 蜂巢')}</Text>
              <Text style={styles.emptyDesc}>
                {t('连接 Hermes Bridge 或 Tailscale Companion 后，可直接在手机查看电脑上的 Codex 与本地会话、浏览改动文件的 Diff 并实时发送指令。')}
              </Text>
              <View style={styles.emptyActions}>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    setPanelTab('settings');
                    setPanelOpen(true);
                  }}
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
                    {t('打开左侧抽屉可切换电脑上的 Codex 或 Claude 会话，查看完整回答与代码改动。')}
                  </Text>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => setDrawerOpen(true)}
                    style={({ pressed }) => [styles.primaryPill, pressed && styles.pressed]}
                  >
                    <Text style={styles.primaryPillText}>{t('选择会话')}</Text>
                  </Pressable>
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

                    {/* Action toolbar (Copy / Share / Tool steps) */}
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
                                  <CheckIcon size={14} color={C.green} />
                                ) : (
                                  <CopyIcon size={14} color={C.text2} />
                                )}
                              </Pressable>
                              <Pressable
                                accessibilityRole="button"
                                accessibilityLabel={t('分享')}
                                onPress={() => void Share.share({ message: displayText }).catch(() => undefined)}
                                style={({ pressed }) => [styles.actionIconBtn, pressed && styles.pressed]}
                              >
                                <ExportIcon size={14} color={C.text2} />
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

                    {/* Inline File Changes Card (DSH Go style) */}
                    {msgChanges.length ? (
                      <FileChangesCard
                        changes={msgChanges}
                        onOpenDiff={fileIndex => openDiffViewer(msgChanges, fileIndex)}
                      />
                    ) : null}
                  </View>
                );
              })}

              {/* Aggregate session-level FileChangesCard when not already shown inline */}
              {!hasInlineFileChanges && sessionFileChanges.length ? (
                <FileChangesCard
                  changes={sessionFileChanges}
                  onOpenDiff={fileIndex => openDiffViewer(sessionFileChanges, fileIndex)}
                />
              ) : null}

              {isRunningTurn ? (
                <View style={styles.runningBanner}>
                  <ActivityIndicator size="small" color={C.blue} />
                  <Text style={styles.runningText}>{t('电脑端 Agent 正在处理中…')}</Text>
                </View>
              ) : null}
            </ScrollView>
          )}

          {/* Floating scroll-to-bottom button */}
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

        {/* Feedback banners */}
        {error ? (
          <View style={styles.bannerError}>
            <Text accessibilityRole="alert" style={styles.bannerErrorText}>
              {error}
            </Text>
          </View>
        ) : null}
        {notice ? (
          <View style={styles.bannerNotice}>
            <Text accessibilityRole="status" style={styles.bannerNoticeText}>
              {notice}
            </Text>
          </View>
        ) : null}

        {/* Bottom composer or honest read-only bar */}
        {connected && selectedSession ? (
          isReadOnly ? (
            <View style={styles.readOnlyBar}>
              <Text style={styles.readOnlyText}>
                {t('{0} 本地会话为只读浏览模式，可查看历史对话与文件改动。', {
                  '0': activeAgent.displayName,
                })}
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
              {(quickOpen || sessionFileChanges.length > 0) ? (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.quickChips}
                >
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

      {/* Slide-over Agent & Session Drawer */}
      <HiveDrawer
        visible={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        agents={agents}
        activeAgentId={activeAgentId}
        onSelectAgent={id => void handleSelectAgent(id)}
        sessions={currentSessions}
        selectedSessionId={selectedSession?.id || ''}
        onSelectSession={session => {
          setSelectedSession(session);
          setNotice('');
        }}
        hasMore={activeAgentId === 'codex' && Boolean(codexCursor)}
        loadingMore={loadingMore}
        onLoadMore={() => void handleLoadMore()}
        onRefresh={() => void bootstrap()}
        loading={loading}
        hostName={hostName}
        transportLabel={transportLabel}
        connected={connected}
        onOpenHivePanel={() => {
          setPanelTab('hive');
          setPanelOpen(true);
        }}
        onOpenWorkgroups={() => navigation.navigate('Workgroups')}
        onOpenSettings={() => {
          setPanelTab('settings');
          setPanelOpen(true);
        }}
      />

      {/* Hive Mode / Workgroups / Connection Settings Modal */}
      <HivePanelModal
        visible={panelOpen}
        initialTab={panelTab}
        onClose={() => setPanelOpen(false)}
        bridgeConnected={bridgeConnected}
        directStatus={directStatus}
        hostName={hostName}
        agents={agents}
        selectedSession={selectedSession}
        rooms={rooms}
        busyRoomId={busyRoomId}
        onDispatchTask={handleDispatchTrackedTask}
        onRefreshRoom={handleRefreshRoom}
        onOpenWorkgroups={() => navigation.navigate('Workgroups')}
        endpoint={endpoint}
        onChangeEndpoint={setEndpoint}
        token={token}
        onChangeToken={setToken}
        connecting={connecting}
        onConnectDirect={handleConnectDirect}
        onDisconnectDirect={handleDisconnectDirect}
        panelError={error}
        panelNotice={notice}
      />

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
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 8,
    borderBottomWidth: 1,
    borderBottomColor: C.hairline,
    backgroundColor: C.bg,
  },
  topLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  topRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  circleBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleCapsule: {
    flex: 1,
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 20,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.border,
    alignItems: 'center',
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
    fontSize: 13,
    lineHeight: 20,
    textAlign: 'center',
  },
  emptyActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 6,
  },
  primaryPill: {
    paddingHorizontal: 18,
    paddingVertical: 11,
    borderRadius: 22,
    backgroundColor: C.paper,
  },
  primaryPillText: {
    color: INK.onPaper,
    fontSize: 13.5,
    fontWeight: '600',
  },
  secondaryPill: {
    paddingHorizontal: 16,
    paddingVertical: 11,
    borderRadius: 22,
    backgroundColor: C.field,
  },
  secondaryPillText: {
    color: C.text,
    fontSize: 13.5,
    fontWeight: '600',
  },
  chatContent: {
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 28,
    gap: 14,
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
    fontSize: 12.5,
  },
  emptySessionBox: {
    paddingVertical: 36,
    alignItems: 'center',
  },
  userRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
  },
  userBubble: {
    maxWidth: '84%',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 18,
    borderBottomRightRadius: 6,
    backgroundColor: C.bubble,
    borderWidth: 1,
    borderColor: C.hairline,
  },
  userText: {
    color: C.text,
    fontSize: 14,
    lineHeight: 20,
  },
  assistantBlock: {
    gap: 6,
  },
  assistantText: {
    color: C.text,
    fontSize: 14,
    lineHeight: 21,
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
    gap: 6,
  },
  actionIconBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  toolSummaryBtn: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 99,
    backgroundColor: C.field,
  },
  toolSummaryText: {
    color: C.text2,
    fontSize: 11,
    fontWeight: '500',
  },
  toolsCard: {
    backgroundColor: C.field,
    borderRadius: 12,
    padding: 10,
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
    fontSize: 11.5,
    lineHeight: 16,
  },
  runningBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 12,
    backgroundColor: C.field,
  },
  runningText: {
    color: C.text2,
    fontSize: 12,
  },
  scrollBottomFab: {
    position: 'absolute',
    right: 14,
    bottom: 14,
    width: 38,
    height: 38,
    borderRadius: 19,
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
    fontSize: 12,
    lineHeight: 17,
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
    fontSize: 12,
    lineHeight: 17,
  },
  readOnlyBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 11,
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
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 99,
    backgroundColor: C.paper,
  },
  diffChipText: {
    color: INK.onPaper,
    fontSize: 11.5,
    fontWeight: '600',
  },
  composerWrap: {
    paddingHorizontal: 12,
    paddingTop: 8,
    paddingBottom: 10,
    gap: 8,
    borderTopWidth: 1,
    borderTopColor: C.hairline,
    backgroundColor: C.bg,
  },
  quickChips: {
    gap: 7,
    paddingHorizontal: 2,
  },
  quickChip: {
    paddingHorizontal: 11,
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
    paddingHorizontal: 11,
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
    borderRadius: 26,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.border,
    ...T.shadow.card,
  },
  plusBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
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
    fontSize: 14,
    lineHeight: 20,
    maxHeight: 110,
    paddingVertical: 6,
    paddingHorizontal: 4,
  },
  sendBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: C.paper,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendBtnDisabled: {
    opacity: 0.35,
  },
  pressed: {
    opacity: 0.68,
  },
}));
