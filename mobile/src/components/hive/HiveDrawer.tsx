import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  Alert,
  Animated,
  Easing,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import { chatProject, groupChatsByProject, runningSessionProject, type CodexChat, type HiveRunningSession, type HiveWorkspace, type HostAgentInfo } from '../../codexSupervisor';
import { resolveHiveSessionTitle } from '../../hiveSessionStore';
import { t } from '../../i18n';
import { themedStyles } from '../../theme';
import {
  BackIcon,
  CloseIcon,
  FolderIcon,
  HiveIcon,
  MonitorIcon,
  PlusIcon,
  SearchIcon,
  TrashIcon,
} from '../Icons';
import { AgentBrandBadge, hiveStatusColors } from './HiveVisuals';

const MARQUEE_GAP = 36;

function RunningTitleMarquee({
  text,
  style,
}: {
  text: string;
  style?: StyleProp<TextStyle>;
}) {
  const [containerW, setContainerW] = useState(0);
  const [textW, setTextW] = useState(0);
  const [reduceMotion, setReduceMotion] = useState(false);
  const translateX = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    let mounted = true;
    AccessibilityInfo?.isReduceMotionEnabled?.()
      .then(enabled => { if (mounted) setReduceMotion(Boolean(enabled)); })
      .catch(() => undefined);
    return () => { mounted = false; };
  }, []);

  const shouldScroll = !reduceMotion && containerW > 0 && textW > containerW + 6;

  useEffect(() => {
    translateX.setValue(0);
    if (!shouldScroll) return;
    const distance = textW + MARQUEE_GAP;
    const duration = Math.max(2600, Math.round(distance * 28));
    const anim = Animated.loop(
      Animated.sequence([
        Animated.delay(1000),
        Animated.timing(translateX, {
          toValue: -distance,
          duration,
          easing: Easing.linear,
          useNativeDriver: true,
        }),
      ]),
    );
    anim.start();
    return () => {
      anim.stop();
      translateX.setValue(0);
    };
  }, [shouldScroll, textW, text, translateX]);

  if (reduceMotion) {
    return (
      <View style={marqueeStyles.viewport}>
        <Text numberOfLines={1} ellipsizeMode="tail" style={[style, marqueeStyles.staticText]}>
          {text}
        </Text>
      </View>
    );
  }

  return (
    <View
      style={marqueeStyles.viewport}
      onLayout={e => {
        const w = Math.ceil(e.nativeEvent.layout.width);
        setContainerW(prev => (prev === w ? prev : w));
      }}
    >
      <ScrollView
        horizontal
        scrollEnabled={false}
        showsHorizontalScrollIndicator={false}
        pointerEvents="none"
        contentContainerStyle={marqueeStyles.trackContent}
      >
        <Animated.View style={[marqueeStyles.row, { transform: [{ translateX }] }]}>
          <Text
            numberOfLines={1}
            style={style}
            onLayout={e => {
              const w = Math.ceil(e.nativeEvent.layout.width);
              setTextW(prev => (prev === w ? prev : w));
            }}
          >
            {text}
          </Text>
          {shouldScroll ? (
            <>
              <View style={{ width: MARQUEE_GAP }} />
              <Text
                numberOfLines={1}
                style={style}
                accessibilityElementsHidden
                importantForAccessibility="no"
              >
                {text}
              </Text>
            </>
          ) : null}
        </Animated.View>
      </ScrollView>
    </View>
  );
}

const marqueeStyles = StyleSheet.create({
  viewport: {
    flex: 1,
    minWidth: 0,
    overflow: 'hidden',
    justifyContent: 'center',
  },
  trackContent: {
    alignItems: 'center',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  staticText: {
    flexShrink: 1,
  },
});

function formatSessionTime(updatedAt?: number): string {
  if (!updatedAt || !Number.isFinite(updatedAt)) return '';
  const d = new Date(updatedAt);
  const now = new Date();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) return `${t('今天')} ${hh}:${mm}`;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const isYesterday =
    d.getFullYear() === yesterday.getFullYear() &&
    d.getMonth() === yesterday.getMonth() &&
    d.getDate() === yesterday.getDate();
  if (isYesterday) return `${t('昨天')} ${hh}:${mm}`;
  return `${d.getMonth() + 1}/${d.getDate()} ${hh}:${mm}`;
}

export function HiveDrawer({
  visible,
  onClose,
  onExitHive,
  agents,
  activeAgentId,
  onSelectAgent,
  sessions,
  selectedSessionId,
  activeJob,
  allRunningSessions,
  onSelectRunningSession,
  onSelectSession,
  onDeleteSession,
  onRenameSession,
  aliasRev = 0,
  onNewChat,
  canNewChat,
  workspaces,
  selectedWorkspacePath,
  onOpenWorkspacePicker,
  hasMore,
  loadingMore,
  onLoadMore,
  loading,
  hostName,
  transportLabel,
  connected,
  roomCount,
  onOpenHiveRooms,
  pendingArtifactCount = 0,
  onOpenArtifacts,
  onOpenConnection,
}: {
  visible: boolean;
  onClose: () => void;
  onExitHive: () => void;
  agents: HostAgentInfo[];
  activeAgentId: string;
  onSelectAgent: (agentId: string) => void;
  sessions: CodexChat[];
  selectedSessionId: string;
  activeJob?: { jobId: string; agentId: string; sessionId: string; doing: string } | null;
  allRunningSessions?: HiveRunningSession[];
  onSelectRunningSession?: (item: HiveRunningSession) => void;
  onSelectSession: (session: CodexChat) => void;
  onDeleteSession?: (session: CodexChat) => Promise<void> | void;
  onRenameSession?: (agentId: string, sessionId: string, currentTitle: string) => void;
  aliasRev?: number;
  onNewChat: () => void;
  canNewChat: boolean;
  workspaces: HiveWorkspace[];
  selectedWorkspacePath: string;
  onOpenWorkspacePicker: () => void;
  hasMore: boolean;
  loadingMore: boolean;
  onLoadMore: () => void;
  loading: boolean;
  hostName: string;
  transportLabel: string;
  connected: boolean;
  roomCount: number;
  onOpenHiveRooms: () => void;
  pendingArtifactCount?: number;
  onOpenArtifacts?: () => void;
  onOpenConnection: () => void;
}) {
  const { styles, C, INK, scheme } = useStyles();
  const statusPalette = useMemo(() => hiveStatusColors(scheme), [scheme]);
  const [query, setQuery] = useState('');
  const [groupByProject, setGroupByProject] = useState(true);
  const [runningCollapsed, setRunningCollapsed] = useState(false);
  const [collapsedProjects, setCollapsedProjects] = useState<Record<string, boolean>>({});
  const [deletingId, setDeletingId] = useState('');

  function confirmDeleteSession(item: CodexChat) {
    if (!onDeleteSession || deletingId) return;
    void Haptics.impactAsync?.(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    Alert.alert(
      t('删除电脑端会话？'),
      t('将同步删除电脑上的本地会话「{0}」，删除后无法恢复。', {
        '0': (item.title || item.id).slice(0, 48),
      }),
      [
        { text: t('取消'), style: 'cancel' },
        {
          text: t('删除'),
          style: 'destructive',
          onPress: () => {
            setDeletingId(item.id);
            void Promise.resolve(onDeleteSession(item)).finally(() => {
              setDeletingId(prev => (prev === item.id ? '' : prev));
            });
          },
        },
      ],
    );
  }

  const activeAgent = agents.find(item => item.agentId === activeAgentId) || agents[0];

  const activeWorkspaceName = useMemo(() => {
    if (!selectedWorkspacePath) return t('全部对话');
    const found = workspaces.find(w => w.path === selectedWorkspacePath);
    if (found) return found.name;
    const parts = selectedWorkspacePath.split(/[\\/]+/).filter(Boolean);
    return parts[parts.length - 1] || selectedWorkspacePath;
  }, [selectedWorkspacePath, workspaces]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const ws = selectedWorkspacePath.trim().toLowerCase();
    return sessions.filter(item => {
      if (ws) {
        const cwd = (item.cwd || '').trim().toLowerCase();
        if (!cwd || (cwd !== ws && !cwd.startsWith(`${ws}\\`) && !cwd.startsWith(`${ws}/`))) {
          return false;
        }
      }
      if (!q) return true;
      const proj = chatProject(item).toLowerCase();
      return (
        (item.title || '').toLowerCase().includes(q) ||
        proj.includes(q) ||
        (item.cwd || '').toLowerCase().includes(q)
      );
    });
  }, [sessions, query, selectedWorkspacePath]);

  const isSessionRunning = (item: CodexChat) =>
    item.running === true
    || item.status?.type === 'active'
    || Boolean(activeJob && activeJob.agentId === activeAgentId && activeJob.sessionId === item.id)
    || Boolean(allRunningSessions?.some(r => r.agentId === activeAgentId && r.id === item.id));

  const runningSessions = useMemo(
    () => filtered.filter(item => isSessionRunning(item)),
    [filtered, activeJob, activeAgentId, allRunningSessions],
  );
  const crossAgentRunning = useMemo<HiveRunningSession[]>(() => {
    const map = new Map<string, HiveRunningSession>();
    for (const r of (allRunningSessions || [])) {
      if (!r?.id || !r?.agentId) continue;
      map.set(`${r.agentId}:${r.id}`, r);
    }
    for (const item of runningSessions) {
      const key = `${activeAgentId}:${item.id}`;
      if (!map.has(key)) {
        map.set(key, {
          id: item.id,
          agentId: activeAgentId,
          title: item.title || item.id,
          cwd: item.cwd,
          project: chatProject(item) || undefined,
          doing: (activeJob && activeJob.agentId === activeAgentId && activeJob.sessionId === item.id && activeJob.doing) || item.doing,
          updatedAt: item.updatedAt,
        });
      }
    }
    return [...map.values()].sort((a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0));
  }, [allRunningSessions, runningSessions, activeAgentId, activeJob]);
  const runningIdSet = useMemo(() => new Set(runningSessions.map(s => s.id)), [runningSessions]);
  const nonRunningFiltered = useMemo(
    () => (runningSessions.length > 0 ? filtered.filter(item => !runningIdSet.has(item.id)) : filtered),
    [filtered, runningSessions.length, runningIdSet],
  );

  const projectGroups = useMemo(() => {
    const groups = groupChatsByProject(nonRunningFiltered);
    return groups.map(group => ({
      ...group,
      key: group.id || '__unassigned__',
      label: group.name || t('未指定项目'),
    }));
  }, [nonRunningFiltered]);

  const showGrouped = groupByProject && !query.trim() && !selectedWorkspacePath && projectGroups.length > 0;

  function handleLongPressSession(item: CodexChat) {
    const itemAgent = item.agentId || activeAgentId;
    const displayTitle = resolveHiveSessionTitle(itemAgent, item.id, item.title || item.id);
    if (onRenameSession && onDeleteSession && !isSessionRunning(item)) {
      Alert.alert(displayTitle, t('选择会话操作'), [
        { text: t('取消'), style: 'cancel' },
        {
          text: t('设置别名'),
          onPress: () => setTimeout(() => onRenameSession(itemAgent, item.id, item.title || item.id), 140),
        },
        {
          text: t('删除会话'),
          style: 'destructive',
          onPress: () => confirmDeleteSession(item),
        },
      ]);
      return;
    }
    if (onRenameSession) {
      onRenameSession(itemAgent, item.id, item.title || item.id);
      return;
    }
    confirmDeleteSession(item);
  }

  function renderSessionRow(item: CodexChat, showProjectBadge: boolean) {
    void aliasRev;
    const active = item.id === selectedSessionId;
    const itemAgent = item.agentId || activeAgentId;
    const displayTitle = resolveHiveSessionTitle(itemAgent, item.id, item.title || item.id);
    const proj = chatProject(item);
    const when = formatSessionTime(item.updatedAt);
    const isRunning = isSessionRunning(item);
    const needsAttention = !isRunning && item.status?.type === 'needsAttention';
    const doingText = isRunning
      ? ((activeJob && activeJob.agentId === activeAgentId && activeJob.sessionId === item.id && activeJob.doing)
        || item.doing
        || t('正在执行…'))
      : '';
    const isDeleting = deletingId === item.id;
    return (
      <Pressable
        key={item.id}
        testID={isRunning ? `hive-session-running-${item.id}` : `hive-session-${item.id}`}
        accessibilityRole="button"
        accessibilityState={{ selected: active }}
        disabled={isDeleting}
        onPress={() => {
          onSelectSession(item);
          onClose();
        }}
        onLongPress={() => handleLongPressSession(item)}
        style={({ pressed }) => [
          styles.sessionRow,
          isRunning && styles.sessionRowRunning,
          active && styles.sessionRowActive,
          isDeleting && { opacity: 0.45 },
          pressed && styles.pressed,
        ]}
      >
        <View style={styles.sessionCopy}>
          <View style={styles.sessionTitleRow}>
            <Text
              style={[styles.sessionTitle, active && styles.sessionTitleActive]}
              numberOfLines={2}
            >
              {displayTitle}
            </Text>
            {isRunning ? (
              <View style={styles.runningBadge}>
                <ActivityIndicator size="small" color={statusPalette.online} style={styles.runningSpinner} />
                <Text style={[styles.runningBadgeText, { color: statusPalette.online }]}>{t('运行中')}</Text>
              </View>
            ) : needsAttention ? (
              <View style={styles.attentionBadge}>
                <View style={[styles.statusDot, { backgroundColor: statusPalette.waiting }]} />
                <Text style={[styles.runningBadgeText, { color: statusPalette.waiting }]}>{t('待处理')}</Text>
              </View>
            ) : null}
          </View>
          {doingText ? (
            <Text style={[styles.sessionDoingText, { color: statusPalette.online }]} numberOfLines={1}>
              {doingText}
            </Text>
          ) : null}
          <View style={styles.sessionMetaRow}>
            {showProjectBadge && proj ? (
              <View style={[styles.projectBadge, active && styles.projectBadgeActive]}>
                <FolderIcon size={10} color={active ? C.blue : C.text2} />
                <Text
                  style={[styles.projectBadgeText, active && styles.projectBadgeTextActive]}
                  numberOfLines={1}
                >
                  {proj}
                </Text>
              </View>
            ) : null}
            {when ? (
              <Text style={styles.sessionMeta} numberOfLines={1}>
                {when}
              </Text>
            ) : null}
          </View>
        </View>
        {onDeleteSession && !isRunning ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('删除会话')}
            hitSlop={8}
            disabled={isDeleting}
            onPress={() => confirmDeleteSession(item)}
            style={({ pressed }) => [styles.sessionDeleteBtn, pressed && styles.pressed]}
          >
            <TrashIcon size={13} color={C.text3} />
          </Pressable>
        ) : null}
      </Pressable>
    );
  }

  if (!visible) return null;

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <SafeAreaView style={styles.drawer} edges={['top', 'bottom']}>
          {/* Top header bar: Exit Hive on left, New Chat on right (matching DSH Go) */}
          <View style={styles.topRow}>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                onClose();
                onExitHive();
              }}
              style={({ pressed }) => [styles.exitBtn, pressed && styles.pressed]}
            >
              <BackIcon size={15} color={C.text} />
              <Text style={styles.exitBtnText}>{t('返回')}</Text>
            </Pressable>

            {canNewChat ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  onNewChat();
                  onClose();
                }}
                style={({ pressed }) => [styles.newChatBtn, pressed && styles.pressed]}
              >
                <PlusIcon size={14} color={INK.onPaper} />
                <Text style={styles.newChatBtnText}>{t('新对话')}</Text>
              </Pressable>
            ) : (
              <View style={styles.countPill}>
                <Text style={styles.countPillText}>
                  {t('{0} 个会话', { '0': String(sessions.length) })}
                </Text>
              </View>
            )}
          </View>

          {/* Search pill */}
          <View style={styles.searchWrap}>
            <SearchIcon size={14} color={C.text2} />
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder={t('搜索对话')}
              placeholderTextColor={C.text3}
              style={styles.searchInput}
              returnKeyType="search"
            />
            {query ? (
              <Pressable onPress={() => setQuery('')} hitSlop={8}>
                <CloseIcon size={11} color={C.text2} />
              </Pressable>
            ) : null}
          </View>

          {/* Agent switcher pills (DSH / Codex / Claude / 反重力) */}
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={styles.agentPillsBar}
            contentContainerStyle={styles.agentPills}
          >
            {agents.map(agent => {
              const selected = agent.agentId === activeAgentId;
              const crossCount = crossAgentRunning.filter(r => r.agentId === agent.agentId).length;
              const agentRunningCount = Math.max(
                Number(agent.runningCount) || 0,
                crossCount,
                selected ? runningSessions.length : (activeJob?.agentId === agent.agentId ? 1 : 0),
              );
              return (
                <Pressable
                  key={agent.agentId}
                  accessibilityRole="tab"
                  accessibilityState={{ selected }}
                  onPress={() => onSelectAgent(agent.agentId)}
                  style={({ pressed }) => [
                    styles.agentPill,
                    selected && styles.agentPillActive,
                    pressed && styles.pressed,
                  ]}
                >
                  <AgentBrandBadge agentId={agent.agentId} size={18} />
                  <Text style={[styles.agentPillText, selected && styles.agentPillTextActive]}>
                    {agent.displayName}
                  </Text>
                  {agentRunningCount > 0 ? (
                    <View style={[styles.agentRunPill, { backgroundColor: `${statusPalette.online}24` }]}>
                      <View style={[styles.agentOnlineDot, { backgroundColor: statusPalette.online }]} />
                      <Text style={[styles.agentRunPillText, { color: statusPalette.online }]}>
                        {agentRunningCount}
                      </Text>
                    </View>
                  ) : (
                    <View
                      style={[
                        styles.agentOnlineDot,
                        {
                          backgroundColor: agent.online
                            ? statusPalette.online
                            : C.text3,
                        },
                      ]}
                    />
                  )}
                  {agent.readOnly ? (
                    <Text style={[styles.roTag, selected && styles.roTagActive]}>{t('只读')}</Text>
                  ) : null}
                </Pressable>
              );
            })}
          </ScrollView>

          {/* Unified scrollable body: maximizes history space & keeps 全部对话 paired with 历史会话 */}
          <ScrollView
            style={styles.listScroll}
            contentContainerStyle={styles.listContent}
            keyboardShouldPersistTaps="handled"
          >
            {/* Compact 2-column quick-action row (replaces two tall stacked banners) */}
            <View style={styles.quickShortcutRow}>
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  onClose();
                  onOpenHiveRooms();
                }}
                style={({ pressed }) => [styles.quickShortcutTile, pressed && styles.pressed]}
              >
                <HiveIcon size={14} color={C.blue} />
                <Text style={styles.quickShortcutText} numberOfLines={1}>
                  {t('蜂巢协作群')}
                </Text>
                {roomCount > 0 ? (
                  <View style={styles.quickShortcutCount}>
                    <Text style={styles.quickShortcutCountText}>
                      {roomCount > 9 ? '9+' : roomCount}
                    </Text>
                  </View>
                ) : null}
              </Pressable>

              {onOpenArtifacts ? (
                <Pressable
                  testID="hive-drawer-artifacts-btn"
                  accessibilityRole="button"
                  onPress={() => {
                    onClose();
                    onOpenArtifacts();
                  }}
                  style={({ pressed }) => [styles.quickShortcutTile, pressed && styles.pressed]}
                >
                  <FolderIcon size={14} color={C.green} />
                  <Text style={styles.quickShortcutText} numberOfLines={1}>
                    {t('产物收件箱')}
                  </Text>
                  {pendingArtifactCount > 0 ? (
                    <View style={styles.artifactCountBadge}>
                      <Text style={styles.artifactCountBadgeText}>
                        {pendingArtifactCount > 9 ? '9+' : pendingArtifactCount}
                      </Text>
                    </View>
                  ) : null}
                </Pressable>
              ) : null}
            </View>

            {/* Cross-agent running monitor panel: collapsible & strictly ABOVE history section */}
            {connected && crossAgentRunning.length > 0 ? (
              <View style={styles.runningSection} testID="hive-drawer-running-section">
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setRunningCollapsed(prev => !prev)}
                  style={({ pressed }) => [styles.runningSectionHead, pressed && styles.pressed]}
                >
                  <View style={[styles.runningLiveDot, { backgroundColor: statusPalette.online }]} />
                  <Text style={[styles.runningSectionTitle, { color: statusPalette.online }]} numberOfLines={1}>
                    {t('全部 Agent 正在运行')} · {crossAgentRunning.length}
                  </Text>
                  <View style={styles.workspaceSpacer} />
                  <Text style={styles.projectGroupChevron}>{runningCollapsed ? '›' : '⌄'}</Text>
                </Pressable>
                {!runningCollapsed ? (
                  <View style={styles.runningSectionList}>
                    {crossAgentRunning.map(item => {
                      const isCurrentAgent = item.agentId === activeAgentId;
                      const active = isCurrentAgent && item.id === selectedSessionId;
                      const agentLabel = agents.find(a => a.agentId === item.agentId)?.displayName || item.agentId;
                      const projName = runningSessionProject(item);
                      return (
                        <Pressable
                          key={`running:${item.agentId}:${item.id}`}
                          testID={`hive-session-running-${item.id}`}
                          accessibilityRole="button"
                          accessibilityState={{ selected: active }}
                          onPress={() => {
                            if (onSelectRunningSession) {
                              onSelectRunningSession(item);
                            } else {
                              if (!isCurrentAgent) onSelectAgent(item.agentId);
                              onSelectSession({
                                id: item.id,
                                title: item.title || item.id,
                                cwd: item.cwd,
                                project: projName || undefined,
                                agentId: item.agentId,
                                status: { type: 'active' },
                                running: true,
                                doing: item.doing,
                                updatedAt: item.updatedAt,
                              });
                            }
                            onClose();
                          }}
                          style={({ pressed }) => [
                            styles.sessionRow,
                            styles.sessionRowRunning,
                            styles.sessionRowRunningCompact,
                            active && styles.sessionRowActive,
                            pressed && styles.pressed,
                          ]}
                        >
                          <View style={styles.sessionCopy}>
                            <View style={styles.sessionTitleRow}>
                              <View style={styles.runningTitleLeft}>
                                <AgentBrandBadge agentId={item.agentId} size={15} />
                                <View style={styles.runningAgentChip}>
                                  <Text style={styles.runningAgentChipText} numberOfLines={1}>
                                    {agentLabel}
                                  </Text>
                                </View>
                                <RunningTitleMarquee
                                  text={resolveHiveSessionTitle(item.agentId, item.id, item.title || item.id)}
                                  style={[styles.sessionTitle, styles.runningTitleCompact, active && styles.sessionTitleActive]}
                                />
                              </View>
                              <View style={styles.runningBadge}>
                                <ActivityIndicator size="small" color={statusPalette.online} style={styles.runningSpinner} />
                                <Text style={[styles.runningBadgeText, { color: statusPalette.online }]}>{t('运行中')}</Text>
                              </View>
                            </View>
                            <View style={styles.sessionMetaRow}>
                              <View style={[styles.projectBadge, active && styles.projectBadgeActive]}>
                                <FolderIcon size={10} color={active ? C.blue : C.text2} />
                                <Text
                                  style={[styles.projectBadgeText, active && styles.projectBadgeTextActive]}
                                  numberOfLines={1}
                                >
                                  {projName || t('未指定项目')}
                                </Text>
                              </View>
                              <Text style={[styles.sessionDoingText, styles.runningDoingInline, { color: statusPalette.online }]} numberOfLines={1}>
                                {item.doing || t('正在执行…')}
                              </Text>
                            </View>
                          </View>
                        </Pressable>
                      );
                    })}
                  </View>
                ) : null}
              </View>
            ) : null}

            {/* Unified History header + workspace filter ("全部对话 ⌄") kept directly together */}
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle} numberOfLines={1}>
                {activeAgent?.readOnly
                  ? t('{0} 的历史会话（只读）', { '0': activeAgent.displayName })
                  : t('{0} 的历史会话', { '0': activeAgent?.displayName || 'Codex' })}
              </Text>
              <View style={styles.groupToggle}>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setGroupByProject(true)}
                  style={[styles.groupToggleBtn, groupByProject && styles.groupToggleBtnActive]}
                >
                  <Text style={[styles.groupToggleText, groupByProject && styles.groupToggleTextActive]}>
                    {t('按项目')}
                  </Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setGroupByProject(false)}
                  style={[styles.groupToggleBtn, !groupByProject && styles.groupToggleBtnActive]}
                >
                  <Text style={[styles.groupToggleText, !groupByProject && styles.groupToggleTextActive]}>
                    {t('按时间')}
                  </Text>
                </Pressable>
              </View>
            </View>

            <Pressable
              testID="hive-drawer-workspace-filter"
              accessibilityRole="button"
              onPress={() => {
                onClose();
                onOpenWorkspacePicker();
              }}
              style={({ pressed }) => [styles.workspaceRow, pressed && styles.pressed]}
            >
              <FolderIcon size={14} color={C.text2} />
              <Text style={styles.workspaceRowText} numberOfLines={1}>
                {activeWorkspaceName}
              </Text>
              <Text style={styles.workspaceChevron}>⌄</Text>
              <View style={styles.workspaceSpacer} />
              <Text style={styles.workspaceCount}>{nonRunningFiltered.length}</Text>
            </Pressable>

            {!connected ? (
              <View style={styles.emptyBox}>
                <Text style={styles.emptyText}>{t('请先连接电脑端服务以浏览 Agent 会话。')}</Text>
              </View>
            ) : nonRunningFiltered.length ? (
              <>
                {showGrouped
                  ? projectGroups.map(group => {
                      const collapsed = Boolean(collapsedProjects[group.key]);
                      return (
                        <View key={group.key} style={styles.projectGroup}>
                          <Pressable
                            accessibilityRole="button"
                            onPress={() =>
                              setCollapsedProjects(prev => ({
                                ...prev,
                                [group.key]: !prev[group.key],
                              }))
                            }
                            style={({ pressed }) => [styles.projectGroupHeader, pressed && styles.pressed]}
                          >
                            <FolderIcon size={13} color={C.blue} />
                            <Text style={styles.projectGroupName} numberOfLines={1}>
                              {group.label}
                            </Text>
                            <Text style={styles.projectGroupCount}>{group.chats.length}</Text>
                            <Text style={styles.projectGroupChevron}>{collapsed ? '›' : '⌄'}</Text>
                          </Pressable>
                          {!collapsed ? group.chats.map(item => renderSessionRow(item, false)) : null}
                        </View>
                      );
                    })
                  : nonRunningFiltered.map(item => renderSessionRow(item, true))}
                {hasMore ? (
                  <Pressable
                    accessibilityRole="button"
                    disabled={loadingMore}
                    onPress={onLoadMore}
                    style={({ pressed }) => [styles.moreBtn, pressed && styles.pressed]}
                  >
                    <Text style={styles.moreBtnText}>
                      {loadingMore ? t('读取中…') : t('加载更多会话')}
                    </Text>
                  </Pressable>
                ) : null}
              </>
            ) : (
              <View style={styles.emptyBox}>
                <Text style={styles.emptyText}>
                  {loading
                    ? t('正在读取电脑会话…')
                    : query
                      ? t('没有匹配的会话')
                      : filtered.length > 0
                        ? t('全部会话均在上方运行中')
                        : t('暂无历史会话')}
                </Text>
              </View>
            )}
          </ScrollView>

          {/* Clean bottom footer: ONLY Host Connection Card (ZERO duplicate buttons!) */}
          <View style={styles.footer}>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                onClose();
                onOpenConnection();
              }}
              style={({ pressed }) => [styles.hostCard, pressed && styles.pressed]}
            >
              <View style={styles.hostIcon}>
                <MonitorIcon size={16} color={C.text} />
              </View>
              <View style={styles.hostCopy}>
                <Text style={styles.hostName} numberOfLines={1}>
                  {hostName || t('电脑端')}
                </Text>
                <View style={styles.hostStateRow}>
                  <View
                    style={[
                      styles.hostDot,
                      { backgroundColor: connected ? statusPalette.online : C.text3 },
                    ]}
                  />
                  <Text style={styles.hostStateText} numberOfLines={1}>
                    {connected ? transportLabel : t('点击配置连接')}
                  </Text>
                </View>
              </View>
              <Text style={styles.hostChevron}>›</Text>
            </Pressable>
          </View>
        </SafeAreaView>

        <Pressable style={styles.scrimTap} onPress={onClose} accessibilityLabel={t('关闭侧边栏')} />
      </View>
    </Modal>
  );
}

const useStyles = themedStyles(({ C, INK, T }) => ({
  backdrop: {
    flex: 1,
    flexDirection: 'row',
    backgroundColor: C.scrim,
  },
  drawer: {
    width: '84%',
    maxWidth: 350,
    backgroundColor: C.sidebar,
    borderRightWidth: 1,
    borderRightColor: C.divider,
    ...T.shadow.sheet,
  },
  scrimTap: {
    flex: 1,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 10,
    gap: 8,
  },
  exitBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 34,
    paddingHorizontal: 11,
    borderRadius: 17,
    backgroundColor: C.field,
  },
  exitBtnText: {
    color: C.text,
    fontSize: 12.5,
    fontWeight: '600',
  },
  newChatBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 34,
    paddingHorizontal: 14,
    borderRadius: 17,
    backgroundColor: C.paper,
  },
  newChatBtnText: {
    color: INK.onPaper,
    fontSize: 12.5,
    fontWeight: '600',
  },
  countPill: {
    height: 30,
    paddingHorizontal: 11,
    borderRadius: 15,
    backgroundColor: C.field,
    alignItems: 'center',
    justifyContent: 'center',
  },
  countPillText: {
    color: C.text2,
    fontSize: 11.5,
    fontWeight: '600',
  },
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 14,
    marginBottom: 10,
    paddingHorizontal: 13,
    height: 38,
    borderRadius: 19,
    backgroundColor: C.field,
  },
  searchInput: {
    flex: 1,
    color: C.text,
    fontSize: 13.5,
    paddingVertical: 0,
  },
  agentPillsBar: {
    maxHeight: 42,
    marginBottom: 8,
  },
  agentPills: {
    paddingHorizontal: 14,
    gap: 7,
    alignItems: 'center',
  },
  agentPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 34,
    paddingHorizontal: 13,
    borderRadius: 17,
    backgroundColor: C.field,
  },
  agentPillActive: {
    backgroundColor: C.paper,
  },
  agentDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  agentPillText: {
    color: C.text,
    fontSize: 12.5,
    fontWeight: '600',
  },
  agentPillTextActive: {
    color: INK.onPaper,
  },
  roTag: {
    color: C.text2,
    fontSize: 10,
    fontWeight: '600',
  },
  roTagActive: {
    color: INK.onPaperQuiet,
  },
  agentOnlineDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  quickShortcutRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 8,
  },
  quickShortcutTile: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 40,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 12,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.hairline,
  },
  quickShortcutText: {
    flex: 1,
    color: C.text,
    fontSize: 12.5,
    fontWeight: '600',
  },
  quickShortcutCount: {
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: C.field,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  quickShortcutCountText: {
    color: C.text2,
    fontSize: 10.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  artifactCountBadge: {
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: C.blue,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  artifactCountBadgeText: {
    color: '#ffffff',
    fontSize: 10.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  workspaceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 10,
    paddingVertical: 7,
    marginBottom: 6,
    borderRadius: 10,
    backgroundColor: C.field,
  },
  workspaceRowText: {
    color: C.text,
    fontSize: 13,
    fontWeight: '600',
    maxWidth: 185,
  },
  workspaceChevron: {
    color: C.text2,
    fontSize: 13,
    marginTop: -2,
  },
  workspaceSpacer: {
    flex: 1,
  },
  workspaceCount: {
    color: C.text2,
    fontSize: 11.5,
    fontVariant: ['tabular-nums'],
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 2,
    paddingTop: 4,
    paddingBottom: 6,
  },
  sectionTitle: {
    flex: 1,
    color: C.text2,
    fontSize: 11.5,
    fontWeight: '600',
  },
  groupToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: C.field,
    borderRadius: 10,
    padding: 2,
  },
  groupToggleBtn: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
  },
  groupToggleBtnActive: {
    backgroundColor: C.cardRaised,
  },
  groupToggleText: {
    color: C.text2,
    fontSize: 10.5,
    fontWeight: '600',
  },
  groupToggleTextActive: {
    color: C.text,
  },
  projectGroup: {
    marginBottom: 6,
    gap: 2,
  },
  projectGroupHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: C.field,
  },
  projectGroupName: {
    flex: 1,
    color: C.text,
    fontSize: 12,
    fontWeight: '700',
  },
  projectGroupCount: {
    color: C.text2,
    fontSize: 11,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  projectGroupChevron: {
    color: C.text2,
    fontSize: 13,
    marginLeft: 2,
  },
  sessionMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 1,
  },
  projectBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    maxWidth: 160,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: C.field,
  },
  projectBadgeActive: {
    backgroundColor: C.cardRaised,
  },
  projectBadgeText: {
    color: C.text2,
    fontSize: 10.5,
    fontWeight: '600',
  },
  projectBadgeTextActive: {
    color: C.blue,
  },
  listScroll: {
    flex: 1,
  },
  listContent: {
    paddingHorizontal: 10,
    paddingBottom: 16,
    gap: 3,
  },
  sessionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
  },
  sessionRowRunning: {
    backgroundColor: 'rgba(16, 185, 129, 0.10)',
    borderWidth: 1,
    borderColor: 'rgba(16, 185, 129, 0.34)',
  },
  sessionRowActive: {
    backgroundColor: C.active,
  },
  sessionCopy: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  sessionTitleRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 6,
  },
  runningTitleLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minWidth: 0,
  },
  sessionTitle: {
    flex: 1,
    color: C.text,
    fontSize: 13.5,
    fontWeight: '500',
    lineHeight: 19,
  },
  sessionTitleActive: {
    fontWeight: '700',
  },
  sessionDoingText: {
    fontSize: 11.5,
    fontWeight: '600',
    lineHeight: 16,
  },
  runningBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 999,
    backgroundColor: 'rgba(16, 185, 129, 0.16)',
    flexShrink: 0,
  },
  attentionBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 999,
    backgroundColor: 'rgba(245, 158, 11, 0.16)',
    flexShrink: 0,
  },
  runningSpinner: {
    transform: [{ scale: 0.65 }],
    width: 12,
    height: 12,
  },
  runningBadgeText: {
    fontSize: 10,
    fontWeight: '700',
  },
  runningSection: {
    marginBottom: 8,
    padding: 6,
    borderRadius: 14,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.hairline,
    gap: 4,
  },
  sessionRowRunningCompact: {
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  runningTitleCompact: {
    flex: 0,
    flexShrink: 0,
    fontSize: 13,
    lineHeight: 17,
  },
  runningSectionList: {
    gap: 4,
  },
  runningSectionHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  runningLiveDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  runningSectionTitle: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  runningAgentChip: {
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 6,
    backgroundColor: C.cardRaised,
    flexShrink: 0,
  },
  runningAgentChipText: {
    color: C.text,
    fontSize: 10.5,
    fontWeight: '700',
  },
  runningDoingInline: {
    flex: 1,
    minWidth: 0,
  },
  agentRunPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 5,
    paddingVertical: 1.5,
    borderRadius: 999,
  },
  agentRunPillText: {
    fontSize: 10,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  sessionMeta: {
    color: C.text2,
    fontSize: 11.5,
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  sessionDeleteBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  moreBtn: {
    marginTop: 8,
    paddingVertical: 10,
    alignItems: 'center',
    borderRadius: 10,
    backgroundColor: C.field,
  },
  moreBtnText: {
    color: C.text2,
    fontSize: 12,
    fontWeight: '600',
  },
  emptyBox: {
    paddingHorizontal: 16,
    paddingVertical: 28,
    alignItems: 'center',
  },
  emptyText: {
    color: C.text2,
    fontSize: 12.5,
    textAlign: 'center',
    lineHeight: 18,
  },
  footer: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: C.hairline,
    backgroundColor: C.sidebar,
  },
  hostCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 11,
    paddingVertical: 9,
    borderRadius: 14,
    backgroundColor: C.field,
  },
  hostIcon: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: C.cardRaised,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hostCopy: {
    flex: 1,
    gap: 1,
  },
  hostName: {
    color: C.text,
    fontSize: 13,
    fontWeight: '600',
  },
  hostStateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  hostDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  hostStateText: {
    color: C.text2,
    fontSize: 11,
  },
  hostChevron: {
    color: C.text2,
    fontSize: 18,
    paddingHorizontal: 4,
  },
  pressed: {
    opacity: 0.7,
  },
}));
