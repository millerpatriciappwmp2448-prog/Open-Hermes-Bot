import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Keyboard,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollViewInstance,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import {
  cleanCodexDisplayText,
  type CodexChat,
  type CodexFileChange,
  type CreateDesktopHiveRoomInput,
  type DesktopHiveRoom,
  type DesktopHiveRoomSummary,
  type HivePermissionMode,
  type HiveRoomMember,
  type HiveWorkspace,
  type HostAgentInfo,
} from '../../codexSupervisor';
import type { Bot } from '../../data';
import { t } from '../../i18n';
import { themedStyles } from '../../theme';
import { ThemeBackdrop } from '../ThemeBackdrop';
import {
  ArrowUpIcon,
  AttachIcon,
  BackIcon,
  CheckIcon,
  ChevronDownIcon,
  CloseIcon,
  CopyIcon,
  FileIcon,
  FolderIcon,
  HiveIcon,
  PhotoIcon,
  PlanListIcon,
  PlusIcon,
  StopIcon,
} from '../Icons';
import {
  MAX_HIVE_ATTACHMENTS,
  pickHiveDocument,
  pickHivePhoto,
  uploadHivePendingAttachments,
  type HivePendingAttachment,
} from '../../hiveAttachments';
import { MarkdownMessage } from '../MarkdownMessage';
import { FileChangesCard } from './FileChangesCard';
import {
  AgentBrandBadge,
  agentBrandPalette,
  HiveModeDiagram,
  HivePermissionIcon,
  hivePermissionLabel,
  hiveStatusColors,
  nextHivePermissionMode,
} from './HiveVisuals';
import { HiveMemberWheel } from './HiveMemberWheel';
import { RoomDetailsModal } from './RoomDetailsModal';
import { WorkspacePickerModal, type WorkspaceBrowseResult } from './WorkspacePickerModal';

type DraftAgentSeat = {
  agentId: string;
  displayName: string;
  permissionMode: HivePermissionMode;
  sessionId?: string;
  sessionTitle?: string;
  model?: string;
};

const LONG_MSG_THRESHOLD = 360;

function formatRoomTime(ts?: number): string {
  if (!ts || !Number.isFinite(ts)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return t('刚刚');
  if (diffSec < 3600) return t('{0} 分钟前', { '0': String(Math.floor(diffSec / 60)) });
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return `${hh}:${mm}`;
  return `${d.getMonth() + 1}/${d.getDate()} ${hh}:${mm}`;
}

export function HiveRoomsModal({
  visible,
  onClose,
  connected,
  hostName,
  initialRoomId,
  onClearInitialRoom,
  agents,
  sessionsByAgent,
  onEnsureAgentSessions,
  workspaces,
  onAddWorkspace,
  onDeleteWorkspace,
  onBrowseWorkspace,
  rooms,
  onRefreshRooms,
  onCreateRoom,
  onGetRoom,
  onSayRoom,
  onUploadAttachment,
  onAddTask,
  onStopRoom,
  onUpdateSeat,
  onTaskAction,
  onAnswerAsk,
  onDeleteRoom,
  onOpenMemberChat,
  onOpenDiff,
  bots,
}: {
  visible: boolean;
  onClose: () => void;
  connected: boolean;
  hostName?: string;
  initialRoomId?: string;
  onClearInitialRoom?: () => void;
  agents: HostAgentInfo[];
  sessionsByAgent: Record<string, CodexChat[]>;
  onEnsureAgentSessions: (agentId: string) => Promise<void>;
  workspaces: HiveWorkspace[];
  onAddWorkspace: (input: { name: string; path: string }) => Promise<void> | void;
  onDeleteWorkspace: (path: string) => Promise<void> | void;
  onBrowseWorkspace?: (dirPath: string) => Promise<WorkspaceBrowseResult>;
  rooms: DesktopHiveRoomSummary[];
  onRefreshRooms: () => Promise<void>;
  onCreateRoom: (input: CreateDesktopHiveRoomInput) => Promise<DesktopHiveRoom>;
  onGetRoom: (roomId: string) => Promise<DesktopHiveRoom>;
  onSayRoom: (
    roomId: string,
    text: string,
    toSeatIds?: string[],
    attachments?: Array<{ name: string; mime?: string; path: string }>,
  ) => Promise<DesktopHiveRoom>;
  onUploadAttachment?: (input: { name: string; mimeType: string; base64: string }) => Promise<{
    ok?: boolean;
    name: string;
    mime?: string;
    path: string;
    size?: number;
  }>;
  onAddTask: (roomId: string, title: string, assigneeSeatId?: string, details?: string) => Promise<DesktopHiveRoom>;
  onStopRoom: (roomId: string) => Promise<DesktopHiveRoom>;
  onUpdateSeat: (input: {
    roomId: string;
    seatId: string;
    action: 'mode' | 'model' | 'effort' | 'workspace' | 'add' | 'rebind' | 'swap' | 'remove' | 'rename';
    permissionMode?: HivePermissionMode;
    reasoningEffort?: import('../../codexSupervisor').HiveReasoningEffort | '';
    workspaceCwd?: string;
    useWorktree?: boolean;
    reset?: boolean;
    agentId?: string;
    label?: string;
    model?: string;
  }) => Promise<DesktopHiveRoom>;
  onTaskAction: (input: {
    roomId: string;
    taskId: string;
    action: 'reassign' | 'note';
    assigneeSeatId?: string;
    note?: string;
  }) => Promise<DesktopHiveRoom>;
  onAnswerAsk: (input: {
    roomId: string;
    askId?: string;
    decision: 'allow' | 'allow_room' | 'deny' | 'answer' | 'allow_all';
    text?: string;
  }) => Promise<DesktopHiveRoom>;
  onDeleteRoom: (roomId: string) => Promise<void>;
  onOpenMemberChat: (member: HiveRoomMember, room: { id: string; title: string }) => void;
  onOpenDiff: (changes: CodexFileChange[], index?: number) => void;
  bots: Bot[];
}) {
  const { styles, C, INK, scheme } = useStyles();
  const insets = useSafeAreaInsets();
  const statusPalette = useMemo(() => hiveStatusColors(scheme), [scheme]);
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const [composerFocused, setComposerFocused] = useState(false);
  const [view, setView] = useState<'list' | 'create' | 'room'>('list');
  const [activeRoom, setActiveRoom] = useState<DesktopHiveRoom | null>(null);
  const [boardExpanded, setBoardExpanded] = useState(false);
  const [expandedTaskId, setExpandedTaskId] = useState('');
  const [taskNoteDraft, setTaskNoteDraft] = useState('');
  const [addingTask, setAddingTask] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [wheelOpen, setWheelOpen] = useState(false);
  const [liveExpanded, setLiveExpanded] = useState(false);
  const [roomLayoutMode, setRoomLayoutMode] = useState<'bubble' | 'plain'>('bubble');
  const [expandedMsgIds, setExpandedMsgIds] = useState<Record<string, boolean>>({});
  const [copiedMsgId, setCopiedMsgId] = useState('');
  const [showRoomScrollBottom, setShowRoomScrollBottom] = useState(false);
  const [askReplyDrafts, setAskReplyDrafts] = useState<Record<string, string>>({});

  // DSH Go "拉一个群" create form state
  const [goalText, setGoalText] = useState('');
  const [mode, setMode] = useState<'collaborate' | 'each'>('collaborate');
  const [selectedSeats, setSelectedSeats] = useState<DraftAgentSeat[]>([]);
  const [leaderAgentId, setLeaderAgentId] = useState<string>('');
  const [folderPath, setFolderPath] = useState<string>('');
  const [workspacePickerOpen, setWorkspacePickerOpen] = useState(false);
  const [showCodexPicker, setShowCodexPicker] = useState(false);

  // Active room composer & task state
  const [targetSeatIds, setTargetSeatIds] = useState<string[]>([]);
  const [draftMsg, setDraftMsg] = useState('');
  const [pendingAttachments, setPendingAttachments] = useState<HivePendingAttachment[]>([]);
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const [taskTitle, setTaskTitle] = useState('');
  const [taskAssignee, setTaskAssignee] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const scrollRef = useRef<ScrollViewInstance>(null);
  const pendingRoomScrollRef = useRef(false);
  const roomNearBottomRef = useRef(true);
  const roomScrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevRoomMsgCountRef = useRef(0);

  useEffect(() => {
    if (!visible || !Keyboard?.addListener) {
      setKeyboardHeight(0);
      setComposerFocused(false);
      return;
    }
    const onShow = (e: { endCoordinates?: { height?: number } }) => {
      const h = Number(e?.endCoordinates?.height || 0);
      if (Number.isFinite(h) && h > 0) {
        setKeyboardHeight(h);
        if (roomNearBottomRef.current) {
          setTimeout(() => {
            scrollRef.current?.scrollToEnd?.({ animated: true });
          }, 80);
        }
      }
    };
    const onHide = () => setKeyboardHeight(0);
    const subWillShow = Platform.OS === 'ios' ? Keyboard.addListener('keyboardWillShow', onShow) : null;
    const subDidShow = Keyboard.addListener('keyboardDidShow', onShow);
    const subWillHide = Platform.OS === 'ios' ? Keyboard.addListener('keyboardWillHide', onHide) : null;
    const subDidHide = Keyboard.addListener('keyboardDidHide', onHide);
    return () => {
      subWillShow?.remove?.();
      subDidShow?.remove?.();
      subWillHide?.remove?.();
      subDidHide?.remove?.();
    };
  }, [visible]);
  const interactiveAgents = useMemo(
    () => agents.filter(a => a.online && !a.readOnly),
    [agents],
  );
  const codexSessions = sessionsByAgent.codex || [];

  const totalSessions = useMemo(
    () => Object.values(sessionsByAgent).reduce((sum, list) => sum + (Array.isArray(list) ? list.length : 0), 0),
    [sessionsByAgent],
  );

  const busyAgentsCount = useMemo(() => {
    let count = 0;
    for (const r of rooms) {
      for (const m of r.members || []) {
        if (m.status === 'working') count += 1;
      }
    }
    return count;
  }, [rooms]);

  const selectedFolderName = useMemo(() => {
    if (!folderPath) return t('主目录');
    const match = workspaces.find(w => w.path === folderPath);
    if (match) return match.name;
    const parts = folderPath.split(/[\\/]+/).filter(Boolean);
    return parts[parts.length - 1] || folderPath;
  }, [folderPath, workspaces]);

  const initCreateDefaults = useCallback(() => {
    setGoalText('');
    setMode('collaborate');
    setFolderPath('');
    setShowCodexPicker(false);
    setError('');
    const defaults: DraftAgentSeat[] = interactiveAgents.slice(0, 2).map((a, i) => ({
      agentId: a.agentId,
      displayName: a.displayName,
      permissionMode: i === 0 ? 'autoEdit' : 'ask',
      ...(a.activeModel && a.activeModel !== 'default' ? { model: a.activeModel } : {}),
    }));
    setSelectedSeats(defaults);
    setLeaderAgentId(defaults[0]?.agentId || '');
    void onEnsureAgentSessions('codex');
  }, [interactiveAgents, onEnsureAgentSessions]);

  const openRoom = useCallback(async (roomId: string) => {
    setBusy(true);
    setError('');
    try {
      const full = await onGetRoom(roomId);
      setActiveRoom(full);
      setTargetSeatIds([]);
      setPendingAttachments([]);
      setAttachMenuOpen(false);
      setTaskAssignee(full.members[0]?.seatId || '');
      setBoardExpanded(false);
      setExpandedTaskId('');
      setAddingTask(false);
      setLiveExpanded(false);
      setAskReplyDrafts({});
      setExpandedMsgIds({});
      setShowRoomScrollBottom(false);
      pendingRoomScrollRef.current = true;
      roomNearBottomRef.current = true;
      prevRoomMsgCountRef.current = full.messages?.length || 0;
      setView('room');
      requestAnimationFrame(() => scrollRef.current?.scrollToEnd({ animated: false }));
      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: false }), 120);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('无法读取蜂巢群详情。'));
    } finally {
      setBusy(false);
    }
  }, [onGetRoom]);

  useEffect(() => {
    if (!visible) return;
    setError('');
    if (connected) {
      void onRefreshRooms();
      if (initialRoomId) {
        void openRoom(initialRoomId);
        onClearInitialRoom?.();
      }
    }
  }, [visible, connected, initialRoomId, onRefreshRooms, openRoom, onClearInitialRoom]);

  // Fast live polling (1.8s) while any agent is working so live streaming progress updates smoothly
  const anyWorking = Boolean(activeRoom?.members.some(m => m.status === 'working'));
  useEffect(() => {
    if (!visible || view !== 'room' || !activeRoom?.id || !anyWorking) return;
    const id = activeRoom.id;
    const timer = setInterval(() => {
      void onGetRoom(id)
        .then(next => {
          const nextCount = next.messages?.length || 0;
          const grew = nextCount > prevRoomMsgCountRef.current;
          prevRoomMsgCountRef.current = nextCount;
          setActiveRoom(next);
          if (grew && roomNearBottomRef.current) {
            setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 80);
          }
        })
        .catch(() => undefined);
    }, 1800);
    return () => clearInterval(timer);
  }, [visible, view, activeRoom?.id, anyWorking, onGetRoom]);

  function startCreate() {
    initCreateDefaults();
    setView('create');
  }

  function toggleAgentSeat(agent: HostAgentInfo) {
    setSelectedSeats(prev => {
      const exists = prev.some(s => s.agentId === agent.agentId);
      const next = exists
        ? prev.filter(s => s.agentId !== agent.agentId)
        : [
            ...prev,
            {
              agentId: agent.agentId,
              displayName: agent.displayName,
              permissionMode: prev.length === 0 ? 'autoEdit' : 'ask',
              ...(agent.activeModel && agent.activeModel !== 'default' ? { model: agent.activeModel } : {}),
            } as DraftAgentSeat,
          ];
      if (!next.some(s => s.agentId === leaderAgentId)) {
        setLeaderAgentId(next[0]?.agentId || '');
      }
      return next;
    });
    if (agent.agentId === 'codex') {
      void onEnsureAgentSessions('codex');
    }
  }

  function cycleSeatPermission(agentId: string) {
    setSelectedSeats(prev =>
      prev.map(s =>
        s.agentId === agentId
          ? { ...s, permissionMode: nextHivePermissionMode(s.permissionMode) }
          : s,
      ),
    );
  }

  function pickCodexSession(session: CodexChat) {
    setSelectedSeats(prev =>
      prev.map(s =>
        s.agentId === 'codex'
          ? { ...s, sessionId: session.id, sessionTitle: session.title }
          : s,
      ),
    );
    setShowCodexPicker(false);
  }

  const codexSelectedSeat = selectedSeats.find(s => s.agentId === 'codex');
  const canSubmitCreate =
    !busy &&
    goalText.trim().length > 0 &&
    selectedSeats.length >= 2;

  async function submitCreate() {
    if (!canSubmitCreate) return;
    setBusy(true);
    setError('');
    try {
      const cleanGoal = goalText.trim();
      const leaderIndex = Math.max(0, selectedSeats.findIndex(s => s.agentId === leaderAgentId));
      const created = await onCreateRoom({
        title: cleanGoal.replace(/\s+/g, ' ').slice(0, 28),
        mode,
        cwd: folderPath || undefined,
        leaderIndex,
        members: selectedSeats.map(seat => ({
          agentId: seat.agentId,
          ...(seat.sessionId ? { sessionId: seat.sessionId } : {}),
          ...(seat.sessionTitle ? { sessionTitle: seat.sessionTitle } : {}),
          label: seat.displayName,
          permissionMode: seat.permissionMode,
          ...(seat.model ? { model: seat.model } : {}),
        })),
        goal: cleanGoal,
      });
      setActiveRoom(created);
      setTargetSeatIds([]);
      setTaskAssignee(created.members[0]?.seatId || '');
      setView('room');
      void onRefreshRooms();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('创建蜂巢群失败。'));
    } finally {
      setBusy(false);
    }
  }

  async function handlePickRoomPhoto() {
    if (busy) return;
    if (pendingAttachments.length >= MAX_HIVE_ATTACHMENTS) {
      setError(t('最多可同时附加 {0} 个文件。', { '0': String(MAX_HIVE_ATTACHMENTS) }));
      return;
    }
    try {
      setError('');
      const picked = await pickHivePhoto();
      if (picked) {
        setPendingAttachments(prev => [...prev, picked].slice(0, MAX_HIVE_ATTACHMENTS));
        setAttachMenuOpen(false);
        void Haptics.selectionAsync?.().catch(() => undefined);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t('选择图片失败，请重试。'));
    }
  }

  async function handlePickRoomFile() {
    if (busy) return;
    if (pendingAttachments.length >= MAX_HIVE_ATTACHMENTS) {
      setError(t('最多可同时附加 {0} 个文件。', { '0': String(MAX_HIVE_ATTACHMENTS) }));
      return;
    }
    try {
      setError('');
      const picked = await pickHiveDocument();
      if (picked) {
        setPendingAttachments(prev => [...prev, picked].slice(0, MAX_HIVE_ATTACHMENTS));
        setAttachMenuOpen(false);
        void Haptics.selectionAsync?.().catch(() => undefined);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t('选择文件失败，请重试。'));
    }
  }

  function removeRoomAttachment(id: string) {
    setPendingAttachments(prev => prev.filter(item => item.id !== id));
  }

  async function sendRoomMessage() {
    if (!activeRoom || (!draftMsg.trim() && pendingAttachments.length === 0) || busy) return;
    setBusy(true);
    setError('');
    try {
      let uploaded: Array<{ name: string; mime?: string; path: string }> | undefined;
      if (pendingAttachments.length > 0) {
        if (!onUploadAttachment) {
          throw new Error(t('当前连接暂不支持上传附件。'));
        }
        const items = await uploadHivePendingAttachments(pendingAttachments, onUploadAttachment);
        uploaded = items.map(({ name, mime, path }) => ({ name, mime, path }));
      }
      const updated = await onSayRoom(
        activeRoom.id,
        draftMsg.trim(),
        targetSeatIds.length ? targetSeatIds : undefined,
        uploaded,
      );
      setActiveRoom(updated);
      setDraftMsg('');
      setPendingAttachments([]);
      setAttachMenuOpen(false);
      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 80);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('发送群消息失败。'));
    } finally {
      setBusy(false);
    }
  }

  async function triggerSynthesis() {
    if (!activeRoom || busy) return;
    const leader = activeRoom.members.find(m => m.seatId === activeRoom.leaderSeatId) || activeRoom.members[0];
    if (!leader) return;
    setBusy(true);
    setError('');
    try {
      const updated = await onSayRoom(
        activeRoom.id,
        t('请综合上面所有成员的独立回答，对比异同并合成一份最终可执行结论。'),
        [leader.seatId],
      );
      setActiveRoom(updated);
      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 80);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('合成结论请求失败。'));
    } finally {
      setBusy(false);
    }
  }

  async function handleRetryMember(member: HiveRoomMember) {
    if (!activeRoom || busy) return;
    const targetMsg = [...activeRoom.messages]
      .reverse()
      .find(m =>
        m.senderType === 'user' &&
        Boolean(String(m.text || '').trim()) &&
        (!Array.isArray(m.toSeatIds) || m.toSeatIds.length === 0 || m.toSeatIds.includes(member.seatId)),
      );
    const retryText = String(targetMsg?.text || '').trim();
    if (!retryText) return;
    setBusy(true);
    setError('');
    void Haptics.selectionAsync?.().catch(() => undefined);
    try {
      const updated = await onSayRoom(activeRoom.id, retryText, [member.seatId]);
      setActiveRoom(updated);
      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 80);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('发送群消息失败。'));
    } finally {
      setBusy(false);
    }
  }

  async function handleStopAll() {
    if (!activeRoom || busy) return;
    setBusy(true);
    setError('');
    try {
      const updated = await onStopRoom(activeRoom.id);
      setActiveRoom(updated);
      void onRefreshRooms();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('停止任务失败。'));
    } finally {
      setBusy(false);
    }
  }

  async function submitRoomTask() {
    if (!activeRoom || !taskTitle.trim() || busy) return;
    setBusy(true);
    setError('');
    try {
      const updated = await onAddTask(
        activeRoom.id,
        taskTitle.trim(),
        taskAssignee || activeRoom.members[0]?.seatId,
      );
      setActiveRoom(updated);
      setTaskTitle('');
      setAddingTask(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('指派任务失败。'));
    } finally {
      setBusy(false);
    }
  }

  async function handleTaskAction(input: { taskId: string; action: 'reassign' | 'note'; assigneeSeatId?: string; note?: string }) {
    if (!activeRoom || busy) return;
    setBusy(true);
    setError('');
    try {
      const updated = await onTaskAction({ roomId: activeRoom.id, ...input });
      setActiveRoom(updated);
      if (input.action === 'note') setTaskNoteDraft('');
    } catch (err) {
      setError(err instanceof Error ? err.message : t('更新任务失败。'));
    } finally {
      setBusy(false);
    }
  }

  async function handleUpdateSeat(input: {
    seatId: string;
    action: 'mode' | 'model' | 'effort' | 'workspace' | 'add' | 'rebind' | 'swap' | 'remove' | 'rename';
    permissionMode?: HivePermissionMode;
    reasoningEffort?: import('../../codexSupervisor').HiveReasoningEffort | '';
    workspaceCwd?: string;
    useWorktree?: boolean;
    reset?: boolean;
    agentId?: string;
    label?: string;
    model?: string;
  }) {
    if (!activeRoom || busy) return;
    setBusy(true);
    setError('');
    try {
      const updated = await onUpdateSeat({ roomId: activeRoom.id, ...input });
      setActiveRoom(updated);
      void onRefreshRooms();
    } catch (err) {
      const msg = err instanceof Error ? err.message : t('成员管理操作失败。');
      setError(msg);
      if (input.action === 'rename') throw new Error(msg);
    } finally {
      setBusy(false);
    }
  }

  // Zero-latency bottom-left drag-out gesture on top-right crystal wheel trigger
  const wheelDragPan = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_evt, g) => g.dx < -10 || g.dy > 10,
      onPanResponderGrant: () => {
        setWheelOpen(true);
        void Haptics.impactAsync?.(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
      },
      onPanResponderMove: (_evt, g) => {
        if (g.dx < -12 || g.dy > 12) {
          setWheelOpen(true);
        }
      },
    }),
  ).current;

  async function handleAnswerAsk(input: {
    askId?: string;
    decision: 'allow' | 'allow_room' | 'deny' | 'answer' | 'allow_all';
    text?: string;
  }) {
    if (!activeRoom || busy) return;
    setBusy(true);
    setError('');
    try {
      const updated = await onAnswerAsk({ roomId: activeRoom.id, ...input });
      setActiveRoom(updated);
      if (input.askId) {
        setAskReplyDrafts(prev => {
          const next = { ...prev };
          delete next[input.askId!];
          return next;
        });
      }
      void onRefreshRooms();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('审批回传失败，请重试。'));
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteActiveRoom() {
    if (!activeRoom || busy) return;
    setBusy(true);
    try {
      await onDeleteRoom(activeRoom.id);
      setActiveRoom(null);
      setDetailsOpen(false);
      setView('list');
      await onRefreshRooms();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('删除蜂巢群失败。'));
    } finally {
      setBusy(false);
    }
  }

  function confirmDeleteFromHeader() {
    if (!activeRoom) return;
    Alert.alert(
      t('删除群「{0}」？', { '0': activeRoom.title }),
      t('会停止群内正在进行的工作，并删除这个群的讨论记录与任务看板；各 Agent 各自的独立对话与工作区文件都会保留。删除后无法恢复。'),
      [
        { text: t('取消'), style: 'cancel' },
        { text: t('删除群'), style: 'destructive', onPress: () => void handleDeleteActiveRoom() },
      ],
    );
  }

  const toggleTargetSeat = (seatId: string) => {
    setTargetSeatIds(prev =>
      prev.includes(seatId) ? prev.filter(id => id !== seatId) : [...prev, seatId],
    );
  };

  function handleRoomScroll(e: NativeSyntheticEvent<NativeScrollEvent>) {
    const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
    const distanceFromBottom = contentSize.height - (contentOffset.y + layoutMeasurement.height);
    roomNearBottomRef.current = distanceFromBottom <= 140;
    setShowRoomScrollBottom(distanceFromBottom > 180);
  }

  function handleRoomContentSizeChange() {
    if (!pendingRoomScrollRef.current || !activeRoom?.messages.length) return;
    scrollRef.current?.scrollToEnd({ animated: false });
    if (roomScrollTimerRef.current) clearTimeout(roomScrollTimerRef.current);
    roomScrollTimerRef.current = setTimeout(() => {
      pendingRoomScrollRef.current = false;
      roomScrollTimerRef.current = null;
    }, 380);
  }

  async function copyRoomMessage(id: string, text: string) {
    await Clipboard.setStringAsync(text);
    void Haptics.notificationAsync?.(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    setCopiedMsgId(id);
    setTimeout(() => setCopiedMsgId(curr => (curr === id ? '' : curr)), 1500);
  }

  const pendingAsks = activeRoom?.pendingAsks || [];
  const pendingPermAsks = pendingAsks.filter(a => a.kind === 'permission');
  const workingMembers = (activeRoom?.members || []).filter(m => m.status === 'working');
  const doneTasksCount = (activeRoom?.tasks || []).filter(tk => tk.status === 'done').length;
  const totalTasksCount = (activeRoom?.tasks || []).length;

  const modalBottomPadding = keyboardHeight > 0 ? keyboardHeight : Math.max(insets.bottom, 6);

  if (!visible) return null;

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="fullScreen"
      onRequestClose={onClose}
    >
      <View style={[styles.root, { paddingTop: insets.top, paddingBottom: modalBottomPadding }]}>
        <ThemeBackdrop />

        {/* Header */}
        <View style={styles.header}>
          <View style={styles.headerLeft}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('返回')}
              onPress={() => {
                if (view !== 'list') {
                  setView('list');
                  setError('');
                  void onRefreshRooms();
                } else {
                  onClose();
                }
              }}
              style={({ pressed }) => [styles.circleBtn, pressed && styles.pressed]}
            >
              <BackIcon size={16} color={C.text} />
            </Pressable>
            <View style={styles.headerCopy}>
              <Text style={styles.headerTitle} numberOfLines={1}>
                {view === 'list'
                  ? t('蜂巢协作群')
                  : view === 'create'
                    ? t('拉一个群')
                    : activeRoom?.title || t('蜂巢群')}
              </Text>
              {view === 'list' && connected ? (
                <View style={styles.headerSubRow}>
                  <View style={[styles.headerOnlineDot, { backgroundColor: statusPalette.online }]} />
                  <Text style={styles.headerSub} numberOfLines={1}>
                    {hostName || t('电脑端')} · {busyAgentsCount > 0
                      ? t('{0} 个 Agent · {1} 个在忙', { '0': String(interactiveAgents.length), '1': String(busyAgentsCount) })
                      : t('{0} 个 Agent 在线', { '0': String(interactiveAgents.length) })}
                  </Text>
                </View>
              ) : null}
              {view === 'room' && activeRoom ? (
                <Text style={styles.headerSub} numberOfLines={1}>
                  {activeRoom.mode === 'each' ? t('各想各的') : t('分工做')} · {t('{0} 个 Agent 和你', { '0': String(activeRoom.members.length) })}
                </Text>
              ) : null}
            </View>
          </View>

          <View style={styles.headerRight}>
            {view === 'list' && connected ? (
              <Pressable
                accessibilityRole="button"
                onPress={startCreate}
                style={({ pressed }) => [styles.newRoomPill, pressed && styles.pressed]}
              >
                <PlusIcon size={13} color={INK.onPaper} />
                <Text style={styles.newRoomPillText}>{t('拉一个群')}</Text>
              </Pressable>
            ) : null}

            {view === 'room' && activeRoom ? (
              <>
                <View {...wheelDragPan.panHandlers}>
                  <Pressable
                    testID="hive-room-wheel-btn"
                    accessibilityRole="button"
                    accessibilityLabel={t('成员轮盘')}
                    onPress={() => {
                      setWheelOpen(true);
                      void Haptics.selectionAsync?.().catch(() => undefined);
                    }}
                    style={({ pressed }) => [styles.wheelTriggerPill, pressed && styles.pressed]}
                  >
                    <View style={styles.wheelStack}>
                      {activeRoom.members.slice(0, 3).map((m, i) => (
                        <View key={m.seatId} style={[styles.wheelStackItem, i > 0 && { marginLeft: -6 }]}>
                          <AgentBrandBadge agentId={m.agentId} size={16} />
                        </View>
                      ))}
                    </View>
                    <Text style={styles.wheelTriggerText}>{t('轮盘')}</Text>
                  </Pressable>
                </View>
                <Pressable
                  testID="hive-room-layout-toggle"
                  accessibilityRole="button"
                  onPress={() => {
                    void Haptics.selectionAsync?.().catch(() => undefined);
                    setRoomLayoutMode(prev => (prev === 'bubble' ? 'plain' : 'bubble'));
                  }}
                  style={({ pressed }) => [styles.taskToggleBtn, pressed && styles.pressed]}
                >
                  <Text style={styles.taskToggleText}>
                    {roomLayoutMode === 'bubble' ? t('气泡') : t('纯文字')}
                  </Text>
                </Pressable>
                <Pressable
                  testID="hive-room-details-btn"
                  accessibilityRole="button"
                  onPress={() => setDetailsOpen(true)}
                  style={({ pressed }) => [styles.taskToggleBtn, pressed && styles.pressed]}
                >
                  <Text style={styles.taskToggleText}>{t('详情')}</Text>
                </Pressable>
              </>
            ) : null}
          </View>
        </View>

        <View style={styles.flex}>
          {/* VIEW 1: ROOMS LIST */}
          {view === 'list' ? (
            <ScrollView contentContainerStyle={styles.body}>
              {!connected ? (
                <View style={styles.emptyBox}>
                  <Text style={styles.emptyTitle}>{t('尚未连接电脑')}</Text>
                  <Text style={styles.emptyDesc}>{t('连接电脑 Companion 后，即可把本机的 Codex、Claude、DSH 拉进同一个蜂巢群协作分工。')}</Text>
                </View>
              ) : rooms.length ? (
                rooms.map(room => (
                  <Pressable
                    key={room.id}
                    accessibilityRole="button"
                    onPress={() => void openRoom(room.id)}
                    style={({ pressed }) => [styles.roomCard, pressed && styles.pressed]}
                  >
                    <View style={styles.roomCardHead}>
                      <Text style={styles.roomCardTitle} numberOfLines={1}>{room.title}</Text>
                      <View style={styles.modeChipRow}>
                        {(room.pendingAskCount || 0) > 0 ? (
                          <View style={styles.askBadgePill}>
                            <Text style={styles.askBadgeText}>
                              {t('等你决定')} {room.pendingAskCount}
                            </Text>
                          </View>
                        ) : null}
                        <View style={styles.modeChip}>
                          <Text style={styles.modeChipText}>
                            {room.mode === 'each' ? t('各想各的') : t('分工做')}
                          </Text>
                        </View>
                      </View>
                    </View>

                    <View style={styles.memberRowWrap}>
                      {room.members.map(m => (
                        <View key={m.seatId} style={styles.memberMiniPill}>
                          <AgentBrandBadge agentId={m.agentId} size={16} />
                          <Text style={styles.memberMiniText} numberOfLines={1}>{m.label}</Text>
                          <View
                            style={[
                              styles.dot,
                              {
                                backgroundColor:
                                  m.status === 'working'
                                    ? statusPalette.busy
                                    : m.status === 'waiting'
                                      ? statusPalette.waiting
                                      : m.status === 'error'
                                        ? statusPalette.danger
                                        : m.status === 'done'
                                          ? statusPalette.online
                                          : statusPalette.online,
                              },
                            ]}
                          />
                        </View>
                      ))}
                    </View>

                    {room.lastMessage ? (
                      <Text style={styles.roomCardSnippet} numberOfLines={2}>
                        {cleanCodexDisplayText(room.lastMessage)}
                      </Text>
                    ) : null}

                    <View style={styles.roomCardFoot}>
                      {room.taskCount > 0 ? (
                        <View style={styles.roomCardProgressWrap}>
                          <View style={styles.roomCardMiniTrack}>
                            <View
                              style={[
                                styles.roomCardMiniFill,
                                {
                                  width: `${Math.round((room.doneTaskCount / Math.max(1, room.taskCount)) * 100)}%`,
                                  backgroundColor:
                                    room.doneTaskCount >= room.taskCount ? statusPalette.online : statusPalette.busy,
                                },
                              ]}
                            />
                          </View>
                          <Text style={[styles.roomCardMeta, { color: statusPalette.busy }]}>
                            {t('{0} 件做完 {1} 件', { '0': String(room.taskCount), '1': String(room.doneTaskCount) })}
                          </Text>
                        </View>
                      ) : (
                        <View />
                      )}
                      {room.updatedAt ? (
                        <Text style={styles.roomCardTime}>{formatRoomTime(room.updatedAt)}</Text>
                      ) : null}
                    </View>
                  </Pressable>
                ))
              ) : (
                <View style={styles.emptyBox}>
                  <View style={styles.emptyGlyph}>
                    <HiveIcon size={24} color={INK.onPaper} />
                  </View>
                  <Text style={styles.emptyTitle}>{t('拉起你的第一个蜂巢协作群')}</Text>
                  <Text style={styles.emptyDesc}>
                    {t('直接选择电脑上的 Codex、Claude、DSH 组成小队，支持「分工做（拆成几件各做一份）」或「各想各的（都答一遍再合成结论）」。')}
                  </Text>
                  <Pressable
                    accessibilityRole="button"
                    onPress={startCreate}
                    style={({ pressed }) => [styles.ctaBtn, pressed && styles.pressed]}
                  >
                    <Text style={styles.ctaBtnText}>{t('拉一个群')}</Text>
                  </Pressable>
                </View>
              )}
              {error ? <Text style={styles.errorText}>{error}</Text> : null}
            </ScrollView>
          ) : null}

          {/* VIEW 2: DSH GO STYLE "拉一个群" CREATE FORM */}
          {view === 'create' ? (
            <ScrollView contentContainerStyle={styles.createBody} keyboardShouldPersistTaps="handled">
              <View style={styles.goalCard}>
                <TextInput
                  testID="hive-room-goal-input"
                  value={goalText}
                  onChangeText={setGoalText}
                  placeholder={t('想做成什么？')}
                  placeholderTextColor={C.text3}
                  multiline
                  keyboardAppearance={scheme}
                  style={styles.goalInput}
                />
              </View>

              <Text style={styles.createLabel}>{t('怎么做')}</Text>
              <View style={styles.modeGrid}>
                <Pressable
                  testID="hive-mode-collaborate"
                  accessibilityRole="radio"
                  accessibilityState={{ selected: mode === 'collaborate' }}
                  onPress={() => setMode('collaborate')}
                  style={[styles.modeCard, mode === 'collaborate' && styles.modeCardOn]}
                >
                  <HiveModeDiagram mode="collaborate" active={mode === 'collaborate'} strokeColor={C.text2} />
                  <Text style={[styles.modeCardTitle, mode === 'collaborate' && styles.modeCardTitleOn]}>
                    {t('分工做')}
                  </Text>
                  <Text style={styles.modeCardDesc}>{t('拆成几件，各做一份')}</Text>
                </Pressable>

                <Pressable
                  testID="hive-mode-each"
                  accessibilityRole="radio"
                  accessibilityState={{ selected: mode === 'each' }}
                  onPress={() => setMode('each')}
                  style={[styles.modeCard, mode === 'each' && styles.modeCardOn]}
                >
                  <HiveModeDiagram mode="each" active={mode === 'each'} strokeColor={C.text2} />
                  <Text style={[styles.modeCardTitle, mode === 'each' && styles.modeCardTitleOn]}>
                    {t('各想各的')}
                  </Text>
                  <Text style={styles.modeCardDesc}>{t('都答一遍，再合成结论')}</Text>
                </Pressable>
              </View>

              <Text style={styles.createLabel}>{t('叫上谁')}</Text>
              <View style={styles.pillRow}>
                {interactiveAgents.map(agent => {
                  const chosen = selectedSeats.some(s => s.agentId === agent.agentId);
                  return (
                    <Pressable
                      key={agent.agentId}
                      testID={`hive-invite-${agent.agentId}`}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: chosen }}
                      onPress={() => toggleAgentSeat(agent)}
                      style={({ pressed }) => [
                        styles.agentChip,
                        chosen && styles.agentChipOn,
                        pressed && styles.pressed,
                      ]}
                    >
                      <AgentBrandBadge agentId={agent.agentId} size={20} />
                      <Text style={[styles.agentChipText, chosen && styles.agentChipTextOn]}>
                        {agent.displayName}
                      </Text>
                      <View style={[styles.chipOnlineDot, { backgroundColor: statusPalette.online }]} />
                    </Pressable>
                  );
                })}
              </View>

              {selectedSeats.length > 0 ? (
                <>
                  <Text style={styles.createLabel}>{t('各成员权限')}</Text>
                  <View style={styles.permCard}>
                    {selectedSeats.map((seat, idx) => (
                      <View key={seat.agentId} style={[styles.permRow, idx > 0 && styles.permRowLine]}>
                        <View style={styles.permLeft}>
                          <AgentBrandBadge agentId={seat.agentId} size={24} />
                          <View style={styles.permCopy}>
                            <Text style={styles.permName}>{seat.displayName}</Text>
                            {seat.agentId === 'codex' ? (
                              <Pressable onPress={() => setShowCodexPicker(prev => !prev)}>
                                <Text style={styles.codexBindSub} numberOfLines={1}>
                                  {seat.sessionTitle
                                    ? `${t('绑定会话')}：${seat.sessionTitle}`
                                    : t('默认在所选文件夹新建独立任务 · 点此可改绑已有会话')}
                                </Text>
                              </Pressable>
                            ) : null}
                          </View>
                        </View>
                        <Pressable
                          testID={`hive-perm-${seat.agentId}`}
                          accessibilityRole="button"
                          onPress={() => cycleSeatPermission(seat.agentId)}
                          style={({ pressed }) => [
                            styles.permPill,
                            seat.permissionMode === 'autoEdit' || seat.permissionMode === 'fullAuto'
                              ? styles.permPillBlue
                              : null,
                            pressed && styles.pressed,
                          ]}
                        >
                          <HivePermissionIcon
                            mode={seat.permissionMode}
                            size={13}
                            color={
                              seat.permissionMode === 'autoEdit' || seat.permissionMode === 'fullAuto'
                                ? '#3b4fc4'
                                : C.text2
                            }
                          />
                          <Text
                            style={[
                              styles.permPillText,
                              (seat.permissionMode === 'autoEdit' || seat.permissionMode === 'fullAuto') && styles.permPillTextBlue,
                            ]}
                          >
                            {hivePermissionLabel(seat.permissionMode)} ⇅
                          </Text>
                        </Pressable>
                      </View>
                    ))}
                  </View>

                  {showCodexPicker && codexSelectedSeat ? (
                    <View style={styles.codexListCard}>
                      <Text style={styles.codexListTitle}>{t('选择 Codex 绑定的会话')}</Text>
                      <Pressable
                        onPress={() => {
                          setSelectedSeats(prev =>
                            prev.map(s => (s.agentId === 'codex' ? { ...s, sessionId: undefined, sessionTitle: undefined } : s)),
                          );
                          setShowCodexPicker(false);
                        }}
                        style={styles.codexListRow}
                      >
                        <Text style={styles.codexListRowText}>{t('独立运行（按所选目录与权限执行）')}</Text>
                        {!codexSelectedSeat.sessionId ? <CheckIcon size={15} color={C.blue} /> : null}
                      </Pressable>
                      {codexSessions.slice(0, 8).map(sess => (
                        <Pressable
                          key={sess.id}
                          onPress={() => pickCodexSession(sess)}
                          style={[styles.codexListRow, styles.permRowLine]}
                        >
                          <Text style={styles.codexListRowText} numberOfLines={1}>
                            {sess.title || sess.id}
                          </Text>
                          {codexSelectedSeat.sessionId === sess.id ? (
                            <CheckIcon size={15} color={C.blue} />
                          ) : null}
                        </Pressable>
                      ))}
                    </View>
                  ) : null}

                  <Text style={styles.createLabel}>{t('由谁开头')}</Text>
                  <View style={styles.pillRow}>
                    {selectedSeats.map(seat => {
                      const isLeader = seat.agentId === leaderAgentId;
                      return (
                        <Pressable
                          key={`lead-${seat.agentId}`}
                          testID={`hive-leader-${seat.agentId}`}
                          accessibilityRole="radio"
                          accessibilityState={{ selected: isLeader }}
                          onPress={() => setLeaderAgentId(seat.agentId)}
                          style={({ pressed }) => [
                            styles.agentChip,
                            isLeader && styles.agentChipOn,
                            pressed && styles.pressed,
                          ]}
                        >
                          <AgentBrandBadge agentId={seat.agentId} size={20} />
                          <Text style={[styles.agentChipText, isLeader && styles.agentChipTextOn]}>
                            {seat.displayName}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </>
              ) : null}

              <Text style={styles.createLabel}>{t('在哪个文件夹')}</Text>
              <View style={styles.pillRow}>
                <Pressable
                  testID="hive-room-folder-btn"
                  accessibilityRole="button"
                  onPress={() => setWorkspacePickerOpen(true)}
                  style={({ pressed }) => [styles.folderPill, pressed && styles.pressed]}
                >
                  <FolderIcon size={15} color={C.text2} />
                  <Text style={styles.folderPillText} numberOfLines={1}>
                    {selectedFolderName}
                  </Text>
                </Pressable>
              </View>

              {error ? <Text style={styles.errorText}>{error}</Text> : null}

              <Pressable
                testID="hive-room-start-btn"
                accessibilityRole="button"
                disabled={!canSubmitCreate}
                onPress={() => void submitCreate()}
                style={({ pressed }) => [
                  styles.startBtn,
                  !canSubmitCreate && styles.startBtnDisabled,
                  pressed && styles.pressed,
                ]}
              >
                {busy ? (
                  <ActivityIndicator size="small" color={INK.onPaper} />
                ) : (
                  <Text style={styles.startBtnText}>{t('开始')}</Text>
                )}
              </Pressable>
            </ScrollView>
          ) : null}

          {/* VIEW 3: ACTIVE ROOM — PINNED BOARD + LIVE PROGRESS + ASKS + MESSAGES */}
          {view === 'room' && activeRoom ? (
            <View style={styles.flex}>
              {/* Pinned Collapsible RoomBoard (matching dsh-Go room_board.dart) */}
              <View style={styles.boardOuter}>
                <View style={styles.boardCard}>
                  <Pressable
                    onPress={() => setBoardExpanded(prev => !prev)}
                    style={styles.boardHead}
                  >
                    <View style={styles.boardHeadTop}>
                      <Text style={styles.boardTitle}>{t('看板')}</Text>
                      <Text style={styles.boardProgress}>
                        {totalTasksCount > 0
                          ? t('{0} 件做完 {1} 件', { '0': String(totalTasksCount), '1': String(doneTasksCount) })
                          : t('点击添加或查看分工')}
                      </Text>
                      <Text style={styles.boardChevron}>{boardExpanded ? '⌄' : '›'}</Text>
                    </View>
                    {totalTasksCount > 0 ? (
                      <View style={styles.segmentBar}>
                        {activeRoom.tasks.map(tk => (
                          <View
                            key={tk.id}
                            style={[
                              styles.segmentCell,
                              {
                                backgroundColor:
                                  tk.status === 'done'
                                    ? statusPalette.online
                                    : tk.status === 'doing'
                                      ? statusPalette.busy
                                      : tk.status === 'failed'
                                        ? statusPalette.danger
                                        : C.field2,
                              },
                            ]}
                          />
                        ))}
                      </View>
                    ) : null}
                  </Pressable>

                  {boardExpanded ? (
                    <ScrollView style={styles.boardList} contentContainerStyle={styles.boardListContent}>
                      {activeRoom.tasks.map(tk => {
                        const open = expandedTaskId === tk.id;
                        const mins = tk.startedAt
                          ? Math.max(1, Math.round(((tk.finishedAt || Date.now()) - tk.startedAt) / 60000))
                          : 0;
                        return (
                          <View key={tk.id} style={styles.taskRowBox}>
                            <Pressable
                              onPress={() => {
                                setExpandedTaskId(open ? '' : tk.id);
                                setTaskNoteDraft('');
                              }}
                              style={styles.taskRowHead}
                            >
                              <View
                                style={[
                                  styles.taskStatusBadge,
                                  {
                                    backgroundColor:
                                      tk.status === 'done'
                                        ? statusPalette.onlineSoft
                                        : tk.status === 'doing'
                                          ? statusPalette.busySoft
                                          : tk.status === 'failed'
                                            ? C.recording
                                            : C.field,
                                  },
                                ]}
                              >
                                {tk.status === 'done' ? (
                                  <CheckIcon size={11} color={statusPalette.online} />
                                ) : (
                                  <View
                                    style={[
                                      styles.taskStatusDot,
                                      {
                                        backgroundColor:
                                          tk.status === 'doing'
                                            ? statusPalette.busy
                                            : tk.status === 'failed'
                                              ? statusPalette.danger
                                              : C.text3,
                                      },
                                    ]}
                                  />
                                )}
                              </View>
                              <Text style={styles.taskRowTitle} numberOfLines={2}>{tk.title}</Text>
                              <Text style={styles.taskRowMeta}>
                                {tk.assigneeLabel}{mins > 0 ? ` · ${mins}m` : ''}
                              </Text>
                            </Pressable>

                            {open ? (
                              <View style={styles.taskExpanded}>
                                {tk.result ? (
                                  <Text selectable style={styles.taskResultText}>{cleanCodexDisplayText(tk.result)}</Text>
                                ) : null}
                                {tk.madeFiles && tk.madeFiles.length > 0 ? (
                                  <Text style={styles.taskFilesText}>
                                    {t('产出')}：{tk.madeFiles.join(', ')}
                                  </Text>
                                ) : null}

                                {/* Reassign ("叫谁来做") */}
                                <View style={styles.reassignRow}>
                                  <Text style={styles.reassignLabel}>{t('叫谁来做')}</Text>
                                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                                    {activeRoom.members.map(m => (
                                      <Pressable
                                        key={m.seatId}
                                        disabled={busy}
                                        onPress={() => void handleTaskAction({ taskId: tk.id, action: 'reassign', assigneeSeatId: m.seatId })}
                                        style={[styles.miniChip, tk.assigneeSeatId === m.seatId && styles.miniChipOn]}
                                      >
                                        <Text style={[styles.miniChipText, tk.assigneeSeatId === m.seatId && { color: INK.onPaper }]}>
                                          {m.label}
                                        </Text>
                                      </Pressable>
                                    ))}
                                  </ScrollView>
                                </View>

                                {/* Follow-up note ("补一句给…") */}
                                <View style={styles.taskInputRow}>
                                  <TextInput
                                    value={taskNoteDraft}
                                    onChangeText={setTaskNoteDraft}
                                    placeholder={t('补一句给 {0}…', { '0': tk.assigneeLabel || t('成员') })}
                                    placeholderTextColor={C.text3}
                                    style={styles.taskInput}
                                  />
                                  <Pressable
                                    disabled={busy || !taskNoteDraft.trim()}
                                    onPress={() => void handleTaskAction({ taskId: tk.id, action: 'note', note: taskNoteDraft })}
                                    style={[styles.assignBtn, (!taskNoteDraft.trim() || busy) && styles.btnDisabled]}
                                  >
                                    <Text style={styles.assignBtnText}>{t('发送')}</Text>
                                  </Pressable>
                                </View>
                              </View>
                            ) : null}
                          </View>
                        );
                      })}

                      {addingTask ? (
                        <View style={styles.addTaskBox}>
                          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                            {activeRoom.members.map(m => (
                              <Pressable
                                key={m.seatId}
                                onPress={() => setTaskAssignee(m.seatId)}
                                style={[styles.miniChip, taskAssignee === m.seatId && styles.miniChipOn]}
                              >
                                <Text style={[styles.miniChipText, taskAssignee === m.seatId && { color: INK.onPaper }]}>
                                  {m.label}
                                </Text>
                              </Pressable>
                            ))}
                          </ScrollView>
                          <View style={styles.taskInputRow}>
                            <TextInput
                              value={taskTitle}
                              onChangeText={setTaskTitle}
                              placeholder={t('要做什么？')}
                              placeholderTextColor={C.text3}
                              style={styles.taskInput}
                            />
                            <Pressable
                              disabled={busy || !taskTitle.trim()}
                              onPress={() => void submitRoomTask()}
                              style={[styles.assignBtn, (!taskTitle.trim() || busy) && styles.btnDisabled]}
                            >
                              <Text style={styles.assignBtnText}>{t('指派')}</Text>
                            </Pressable>
                          </View>
                        </View>
                      ) : (
                        <Pressable
                          onPress={() => setAddingTask(true)}
                          style={({ pressed }) => [styles.addTaskTrigger, pressed && styles.pressed]}
                        >
                          <PlusIcon size={13} color={C.text2} />
                          <Text style={styles.addTaskTriggerText}>{t('加一件事')}</Text>
                        </Pressable>
                      )}
                    </ScrollView>
                  ) : null}
                </View>
              </View>

              {/* Live Working Strip + Expandable Output + Stop All ("全部停下") OR Paused Banner */}
              {workingMembers.length > 0 ? (
                <View style={styles.liveStripOuter}>
                  <View style={styles.liveStrip}>
                    <ActivityIndicator size="small" color={C.blue} />
                    <Pressable
                      testID="hive-room-live-toggle"
                      accessibilityRole="button"
                      onPress={() => setLiveExpanded(prev => !prev)}
                      style={styles.liveCopy}
                    >
                      <Text style={styles.liveTitle} numberOfLines={1}>
                        {workingMembers
                          .map(m => `${m.label} ${m.doing || t('在想…')}${(m.queuedCount || 0) > 0 ? ` (+${m.queuedCount} ${t('排队')})` : ''}`)
                          .join(' · ')}
                      </Text>
                      {!liveExpanded && workingMembers.some(m => m.liveText) ? (
                        <Text style={styles.livePreview} numberOfLines={3}>
                          {cleanCodexDisplayText(workingMembers.find(m => m.liveText)?.liveText || '')}
                        </Text>
                      ) : null}
                    </Pressable>
                    <Pressable
                      testID="hive-room-stop-all"
                      disabled={busy}
                      onPress={() => void handleStopAll()}
                      style={({ pressed }) => [styles.stopAllPill, pressed && styles.pressed]}
                    >
                      <StopIcon size={10} color={statusPalette.danger} />
                      <Text style={styles.stopAllText}>{t('全部停下')}</Text>
                    </Pressable>
                  </View>
                  {liveExpanded ? (
                    <ScrollView style={styles.liveExpandedScroll} contentContainerStyle={styles.liveExpandedContent} nestedScrollEnabled>
                      {workingMembers.map(m => (
                        <View key={`live-${m.seatId}`} style={styles.liveMemberBox}>
                          <View style={styles.liveMemberHead}>
                            <AgentBrandBadge agentId={m.agentId} size={16} />
                            <Text style={styles.liveMemberName} numberOfLines={1}>{m.label}</Text>
                            <Pressable
                              accessibilityRole="button"
                              onPress={() => {
                                onOpenMemberChat(m, { id: activeRoom.id, title: activeRoom.title });
                                onClose();
                              }}
                              style={({ pressed }) => [styles.cardJumpBtn, pressed && styles.pressed]}
                            >
                              <Text style={styles.cardJumpBtnText}>{t('查看会话')} ›</Text>
                            </Pressable>
                          </View>
                          <Text selectable style={styles.liveExpandedText}>
                            {cleanCodexDisplayText(m.liveText || m.doing || t('正在思考…'))}
                          </Text>
                        </View>
                      ))}
                    </ScrollView>
                  ) : null}
                </View>
              ) : activeRoom.paused ? (
                <View style={styles.pausedStrip}>
                  <Text style={styles.pausedText}>{t('都停下了，说句话就接着做')}</Text>
                </View>
              ) : null}

              {/* Compact Live Member Status Strip (hidden while keyboard is open so messages & composer stay clear) */}
              {keyboardHeight === 0 ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={styles.memberBarScroll}
                contentContainerStyle={styles.memberBarContent}
              >
                {activeRoom.members.map(member => {
                  const targeted = targetSeatIds.includes(member.seatId);
                  const dotColor =
                    member.status === 'working'
                      ? statusPalette.busy
                      : member.status === 'waiting'
                        ? statusPalette.waiting
                        : member.status === 'error'
                          ? statusPalette.danger
                          : statusPalette.online;
                  const stateLabel =
                    member.status === 'working'
                      ? t('在忙')
                      : member.status === 'waiting'
                        ? t('待审批')
                        : member.status === 'done'
                          ? t('已完成')
                          : t('在线');
                  return (
                    <Pressable
                      key={`bar-${member.seatId}`}
                      onPress={() => toggleTargetSeat(member.seatId)}
                      onLongPress={() => setDetailsOpen(true)}
                      style={({ pressed }) => [
                        styles.memberStatusChip,
                        targeted && styles.memberStatusChipActive,
                        pressed && styles.pressed,
                      ]}
                    >
                      <AgentBrandBadge agentId={member.agentId} size={16} />
                      <Text style={styles.memberStatusName} numberOfLines={1}>
                        {member.label}
                      </Text>
                      <View style={[styles.memberBarDot, { backgroundColor: dotColor }]} />
                      <Text style={styles.memberStatusState}>{stateLabel}</Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
              ) : null}

              {/* Shared Room Messages (with Agent Brand Accent Cards + Peer Badges + Auto-Scroll) */}
              <View style={styles.flex}>
                <ScrollView
                  ref={scrollRef}
                  style={styles.flex}
                  contentContainerStyle={styles.roomMessages}
                  keyboardShouldPersistTaps="handled"
                  onScroll={handleRoomScroll}
                  onScrollBeginDrag={() => {
                    pendingRoomScrollRef.current = false;
                  }}
                  onContentSizeChange={handleRoomContentSizeChange}
                  scrollEventThrottle={16}
                >
                {activeRoom.messages.map(msg => {
                  if (msg.senderType === 'system') {
                    const isTimeoutNotice =
                      msg.id.startsWith('timeout-') ||
                      /timed out|超时|响应较慢/i.test(msg.text || '');
                    const isErrNotice =
                      isTimeoutNotice ||
                      msg.id.startsWith('err-') ||
                      /执行遇到问题|只读浏览模式/i.test(msg.text || '');
                    if (isErrNotice) {
                      const errDetail = String(msg.text || '')
                        .replace(/^.+?\s*(?:执行遇到问题|响应较慢已超时)[:：]\s*/, '')
                        .trim();
                      const matchedMember =
                        (msg.senderSeatId ? activeRoom.members.find(m => m.seatId === msg.senderSeatId) : undefined) ||
                        activeRoom.members.find(m => m.label === msg.senderName) ||
                        (msg.agentId ? activeRoom.members.find(m => m.agentId === msg.agentId) : undefined);
                      return (
                        <View key={msg.id} style={[styles.sysErrCard, isTimeoutNotice && styles.sysWarnCard]}>
                          <View style={styles.sysErrHead}>
                            <Pressable
                              disabled={!matchedMember}
                              onPress={() => {
                                if (!matchedMember) return;
                                onOpenMemberChat(matchedMember, { id: activeRoom.id, title: activeRoom.title });
                                onClose();
                              }}
                              style={({ pressed }) => [styles.sysErrIdentity, pressed && styles.pressed]}
                            >
                              {msg.agentId ? <AgentBrandBadge agentId={msg.agentId} size={18} /> : null}
                              <Text style={styles.sysErrTitle} numberOfLines={1}>
                                {msg.senderName || t('蜂巢')}
                              </Text>
                            </Pressable>
                            <View style={[styles.sysErrBadge, isTimeoutNotice && styles.sysWarnBadge]}>
                              <Text style={[styles.sysErrBadgeText, isTimeoutNotice && styles.sysWarnBadgeText]}>
                                {isTimeoutNotice ? t('响应较慢') : t('执行异常')}
                              </Text>
                            </View>
                            {msg.createdAt ? (
                              <Text style={styles.agentMsgTime}>{formatRoomTime(msg.createdAt)}</Text>
                            ) : null}
                          </View>
                          <Text selectable style={styles.sysErrBody}>{errDetail || msg.text}</Text>
                          {matchedMember ? (
                            <View style={styles.cardJumpRow}>
                              <Pressable
                                testID={`hive-card-retry-${msg.id}`}
                                accessibilityRole="button"
                                disabled={busy}
                                onPress={() => void handleRetryMember(matchedMember)}
                                style={({ pressed }) => [styles.cardRetryBtn, busy && { opacity: 0.45 }, pressed && styles.pressed]}
                              >
                                <Text style={styles.cardRetryBtnText}>{t('重试')}</Text>
                              </Pressable>
                              <Pressable
                                testID={`hive-card-open-session-${msg.id}`}
                                accessibilityRole="button"
                                onPress={() => {
                                  onOpenMemberChat(matchedMember, { id: activeRoom.id, title: activeRoom.title });
                                  onClose();
                                }}
                                style={({ pressed }) => [styles.cardJumpBtn, pressed && styles.pressed]}
                              >
                                <Text style={styles.cardJumpBtnText}>{t('查看会话')} ›</Text>
                              </Pressable>
                            </View>
                          ) : null}
                        </View>
                      );
                    }
                    return (
                      <View key={msg.id} style={styles.sysRow}>
                        <View style={styles.sysDivider} />
                        <Text style={styles.sysText}>{msg.text}</Text>
                        <View style={styles.sysDivider} />
                      </View>
                    );
                  }
                  if (msg.senderType === 'user') {
                    const targetNames = (msg.toSeatIds || [])
                      .map(id => activeRoom.members.find(m => m.seatId === id)?.label)
                      .filter(Boolean);
                    const rawUserText = String(msg.text || '');
                    const isTaskNotice = /^(?:📋|💬)\s*/u.test(rawUserText) || /^(?:[\uD800-\uDFFF]+\s*)?(?:将任务「|分配任务给 @|关于「.+」补一句给)/.test(rawUserText);
                    const cleanUserText = rawUserText.replace(/^(?:📋|💬)\s*/u, '').replace(/^[\uD800-\uDFFF]+\s*/, '');
                    return (
                      <View
                        key={msg.id}
                        style={roomLayoutMode === 'plain' ? styles.plainUserRow : styles.userMsgRow}
                      >
                        <View style={roomLayoutMode === 'plain' ? styles.plainUserBlock : styles.userMsgBubble}>
                          {roomLayoutMode === 'plain' ? (
                            <View style={styles.plainMetaRow}>
                              <Text style={styles.plainSenderMe}>
                                {targetNames.length ? t('你问 {0}', { '0': targetNames.join('、') }) : t('你对大家说')}
                              </Text>
                              {msg.createdAt ? <Text style={styles.agentMsgTime}>{formatRoomTime(msg.createdAt)}</Text> : null}
                            </View>
                          ) : targetNames.length ? (
                            <View style={styles.mentionChipRow}>
                              {targetNames.map((name, mIdx) => (
                                <View key={`${name}-${mIdx}`} style={styles.mentionChip}>
                                  <Text style={styles.mentionChipText} numberOfLines={1}>@{name}</Text>
                                </View>
                              ))}
                            </View>
                          ) : null}
                          <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 6 }}>
                            {isTaskNotice ? (
                              <View style={{ marginTop: 3 }}>
                                <PlanListIcon size={13} color={roomLayoutMode === 'plain' ? C.text2 : INK.onPaper} />
                              </View>
                            ) : null}
                            <Text selectable style={[roomLayoutMode === 'plain' ? styles.plainUserText : styles.userMsgText, { flexShrink: 1 }]}>
                              {cleanUserText}
                            </Text>
                          </View>
                          {Array.isArray(msg.attachments) && msg.attachments.length ? (
                            <View style={styles.attachRow}>
                              {msg.attachments.map((att, aIdx) => (
                                <View key={`${att.name}-${aIdx}`} style={styles.attachPill}>
                                  <AttachIcon size={11} color={INK.onPaper} />
                                  <Text style={styles.attachPillText} numberOfLines={1}>{att.name}</Text>
                                </View>
                              ))}
                            </View>
                          ) : null}
                        </View>
                      </View>
                    );
                  }
                  const cleanText = cleanCodexDisplayText(msg.text);
                  const isLong = cleanText.length > LONG_MSG_THRESHOLD;
                  const isExpanded = Boolean(expandedMsgIds[msg.id]);
                  const shownText = isLong && !isExpanded
                    ? `${cleanText.slice(0, LONG_MSG_THRESHOLD).trim()}…`
                    : cleanText;
                  const palette = agentBrandPalette(msg.agentId || 'codex');
                  const isSynthesisCard = /合成结论|复核总结|独立结论/.test(msg.senderName || '');
                  const rawTitleParts = String(msg.senderName || '').split(' · ');
                  const displaySender = rawTitleParts[0] || msg.senderName;
                  const senderTag = rawTitleParts.length > 1 ? rawTitleParts.slice(1).join(' · ') : '';
                  const matchedAgentMember =
                    (msg.senderSeatId ? activeRoom.members.find(m => m.seatId === msg.senderSeatId) : undefined) ||
                    activeRoom.members.find(m => m.label === displaySender) ||
                    (msg.agentId ? activeRoom.members.find(m => m.agentId === msg.agentId) : undefined);
                  const replyRelationLabel = msg.replyToName
                    ? t('回复 {0}', { '0': msg.replyToName })
                    : t('对你说');
                  return (
                    <View
                      key={msg.id}
                      style={[
                        roomLayoutMode === 'plain' ? styles.plainAgentBlock : styles.agentMsgCard,
                        isSynthesisCard && roomLayoutMode === 'bubble' && styles.agentMsgCardSynthesis,
                      ]}
                    >
                      <View style={styles.agentMsgHeader}>
                        <Pressable
                          disabled={!matchedAgentMember}
                          onPress={() => {
                            if (!matchedAgentMember) return;
                            onOpenMemberChat(matchedAgentMember, { id: activeRoom.id, title: activeRoom.title });
                            onClose();
                          }}
                          style={({ pressed }) => [styles.agentHeaderIdentity, pressed && styles.pressed]}
                        >
                          {msg.agentId ? <AgentBrandBadge agentId={msg.agentId} size={22} /> : null}
                          <Text style={styles.agentSenderName} numberOfLines={1}>
                            {displaySender}
                          </Text>
                          <Text style={styles.replyWhoText} numberOfLines={1}>{replyRelationLabel}</Text>
                          {senderTag ? (
                            <View
                              style={[
                                styles.agentRoleTag,
                                isSynthesisCard
                                  ? styles.agentRoleTagSynth
                                  : { backgroundColor: `${palette.bg}14` },
                              ]}
                            >
                              <Text
                                style={[
                                  styles.agentRoleTagText,
                                  { color: isSynthesisCard ? C.green : palette.bg },
                                ]}
                                numberOfLines={1}
                              >
                                {senderTag}
                              </Text>
                            </View>
                          ) : null}
                        </Pressable>
                        <View style={styles.agentHeaderRight}>
                          {matchedAgentMember ? (
                            <Pressable
                              accessibilityRole="button"
                              onPress={() => {
                                onOpenMemberChat(matchedAgentMember, { id: activeRoom.id, title: activeRoom.title });
                                onClose();
                              }}
                              hitSlop={6}
                              style={({ pressed }) => [styles.cardJumpBtn, pressed && styles.pressed]}
                            >
                              <Text style={styles.cardJumpBtnText}>{t('查看会话')} ›</Text>
                            </Pressable>
                          ) : null}
                          {msg.createdAt ? (
                            <Text style={styles.agentMsgTime}>{formatRoomTime(msg.createdAt)}</Text>
                          ) : null}
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={t('复制')}
                            onPress={() => void copyRoomMessage(msg.id, cleanText)}
                            hitSlop={6}
                            style={({ pressed }) => [styles.roomCopyBtn, pressed && styles.pressed]}
                          >
                            {copiedMsgId === msg.id ? (
                              <CheckIcon size={13} color={statusPalette.online} />
                            ) : (
                              <CopyIcon size={13} color={C.text2} />
                            )}
                          </Pressable>
                        </View>
                      </View>
                      <View style={styles.agentCardDivider} />
                      <MarkdownMessage text={shownText} users={bots} baseStyle={styles.agentMdText} />
                      {isLong ? (
                        <Pressable
                          onPress={() => setExpandedMsgIds(prev => ({ ...prev, [msg.id]: !prev[msg.id] }))}
                          style={({ pressed }) => [styles.wholeToggle, pressed && styles.pressed]}
                        >
                          <Text style={styles.wholeToggleText}>
                            {isExpanded
                              ? t('收起')
                              : t('展开全文 · {0} 字', { '0': String(cleanText.length) })}
                          </Text>
                        </Pressable>
                      ) : null}
                      {Array.isArray(msg.fileChanges) && msg.fileChanges.length ? (
                        <FileChangesCard
                          changes={msg.fileChanges}
                          onOpenDiff={idx => onOpenDiff(msg.fileChanges!, idx)}
                        />
                      ) : null}
                    </View>
                  );
                })}
                </ScrollView>
                {showRoomScrollBottom ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('回到底部')}
                    onPress={() => {
                      roomNearBottomRef.current = true;
                      scrollRef.current?.scrollToEnd({ animated: true });
                    }}
                    style={({ pressed }) => [styles.roomScrollFab, pressed && styles.pressed]}
                  >
                    <ChevronDownIcon size={16} color={C.text} />
                  </Pressable>
                ) : null}
              </View>

              {/* "等你决定" Pending Asks Card (matching dsh-Go hive_ask.dart) */}
              {pendingAsks.length > 0 ? (
                <View style={styles.asksWrap}>
                  <View style={styles.asksHeader}>
                    <Text style={styles.asksTitle}>
                      {t('等你决定')} ({pendingAsks.length})
                    </Text>
                    {pendingPermAsks.length >= 2 ? (
                      <Pressable
                        disabled={busy}
                        onPress={() => void handleAnswerAsk({ decision: 'allow_all' })}
                        style={({ pressed }) => [styles.approveAllBtn, pressed && styles.pressed]}
                      >
                        <Text style={styles.approveAllText}>
                          {t('全部允许本次 ({0})', { '0': String(pendingPermAsks.length) })}
                        </Text>
                      </Pressable>
                    ) : null}
                  </View>

                  <ScrollView style={styles.asksScroll} contentContainerStyle={styles.asksList} nestedScrollEnabled>
                  {pendingAsks.map(ask => (
                    <View key={ask.id} style={styles.askCard}>
                      <View style={styles.askHead}>
                        <AgentBrandBadge agentId={ask.agentId} size={18} />
                        <Text style={styles.askAgentName}>{ask.agentLabel}</Text>
                        <Text style={styles.askKindText}>{ask.title}</Text>
                      </View>
                      <Text style={styles.askDetail} numberOfLines={3}>{ask.detail}</Text>

                      {ask.kind === 'permission' ? (
                        <View style={styles.askBtnRow}>
                          <Pressable
                            disabled={busy}
                            onPress={() => void handleAnswerAsk({ askId: ask.id, decision: 'deny' })}
                            style={({ pressed }) => [styles.askDenyBtn, pressed && styles.pressed]}
                          >
                            <Text style={styles.askDenyText}>{t('拒绝')}</Text>
                          </Pressable>
                          <Pressable
                            disabled={busy}
                            onPress={() => void handleAnswerAsk({ askId: ask.id, decision: 'allow_room' })}
                            style={({ pressed }) => [styles.askRoomBtn, pressed && styles.pressed]}
                          >
                            <Text style={styles.askRoomText}>{t('本房间放行')}</Text>
                          </Pressable>
                          <Pressable
                            disabled={busy}
                            onPress={() => void handleAnswerAsk({ askId: ask.id, decision: 'allow' })}
                            style={({ pressed }) => [styles.askAllowBtn, pressed && styles.pressed]}
                          >
                            <Text style={styles.askAllowText}>{t('允许')}</Text>
                          </Pressable>
                        </View>
                      ) : (
                        <View style={styles.taskInputRow}>
                          <TextInput
                            value={askReplyDrafts[ask.id] || ''}
                            onChangeText={val => setAskReplyDrafts(prev => ({ ...prev, [ask.id]: val }))}
                            placeholder={t('用你的话回答…')}
                            placeholderTextColor={C.text3}
                            style={styles.taskInput}
                          />
                          <Pressable
                            disabled={busy || !(askReplyDrafts[ask.id] || '').trim()}
                            onPress={() => void handleAnswerAsk({ askId: ask.id, decision: 'answer', text: askReplyDrafts[ask.id] })}
                            style={[styles.assignBtn, (!(askReplyDrafts[ask.id] || '').trim() || busy) && styles.btnDisabled]}
                          >
                            <Text style={styles.assignBtnText}>{t('回复')}</Text>
                          </Pressable>
                        </View>
                      )}
                    </View>
                  ))}
                  </ScrollView>
                </View>
              ) : null}

              {error ? <Text style={[styles.errorText, { paddingHorizontal: 14, paddingBottom: 6 }]}>{error}</Text> : null}

              {/* Recipient Chips + Room Composer (matching dsh-Go [大家] [Codex] [DSH]) */}
              <View style={styles.composerWrap}>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  keyboardShouldPersistTaps="handled"
                  contentContainerStyle={styles.recipientRow}
                >
                  <Pressable
                    onPress={() => setTargetSeatIds([])}
                    style={[styles.seatPill, targetSeatIds.length === 0 && styles.seatPillTarget]}
                  >
                    <Text style={[styles.seatPillName, targetSeatIds.length === 0 && { color: INK.onPaper }]}>
                      {t('大家')}
                    </Text>
                  </Pressable>
                  {activeRoom.members.map(member => {
                    const targeted = targetSeatIds.includes(member.seatId);
                    return (
                      <Pressable
                        key={member.seatId}
                        onPress={() => toggleTargetSeat(member.seatId)}
                        onLongPress={() => setDetailsOpen(true)}
                        style={[styles.seatPill, targeted && styles.seatPillTarget]}
                      >
                        <AgentBrandBadge agentId={member.agentId} size={15} />
                        <Text style={[styles.seatPillName, targeted && { color: INK.onPaper }]} numberOfLines={1}>
                          {member.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                  {activeRoom.mode === 'collaborate' ? (
                    <Pressable
                      disabled={busy}
                      onPress={() =>
                        setDraftMsg(
                          t('请先分析当前项目的架构与核心问题，拆解出具体分工并用 @队友名: 任务 派发给大家并行执行。'),
                        )
                      }
                      style={({ pressed }) => [styles.synthPill, pressed && styles.pressed]}
                    >
                      <Text style={styles.synthPillText}>{t('自动分工')}</Text>
                    </Pressable>
                  ) : null}
                  {activeRoom.mode === 'each' ? (
                    <Pressable
                      disabled={busy}
                      onPress={() => void triggerSynthesis()}
                      style={({ pressed }) => [styles.synthPill, pressed && styles.pressed]}
                    >
                      <Text style={styles.synthPillText}>{t('合成结论')}</Text>
                    </Pressable>
                  ) : null}
                </ScrollView>

                {attachMenuOpen ? (
                  <View style={styles.attachMenuRow}>
                    <Pressable
                      testID="hive-room-attach-photo"
                      disabled={busy}
                      onPress={() => void handlePickRoomPhoto()}
                      style={({ pressed }) => [styles.attachMenuPill, pressed && styles.pressed]}
                    >
                      <PhotoIcon size={14} color={C.text} />
                      <Text style={styles.attachMenuText}>{t('相册图片')}</Text>
                    </Pressable>
                    <Pressable
                      testID="hive-room-attach-file"
                      disabled={busy}
                      onPress={() => void handlePickRoomFile()}
                      style={({ pressed }) => [styles.attachMenuPill, pressed && styles.pressed]}
                    >
                      <FileIcon size={14} color={C.text} />
                      <Text style={styles.attachMenuText}>{t('选择文件')}</Text>
                    </Pressable>
                  </View>
                ) : null}

                {pendingAttachments.length > 0 ? (
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    keyboardShouldPersistTaps="handled"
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
                          onPress={() => removeRoomAttachment(item.id)}
                          hitSlop={6}
                          style={({ pressed }) => [styles.pendingAttachRemove, pressed && styles.pressed]}
                        >
                          <CloseIcon size={10} color={C.text2} />
                        </Pressable>
                      </View>
                    ))}
                  </ScrollView>
                ) : null}

                <View style={[styles.composerPill, composerFocused && styles.composerPillFocused]}>
                  <Pressable
                    testID="hive-room-attach-btn"
                    accessibilityRole="button"
                    accessibilityLabel={t('添加图片或文件')}
                    disabled={busy}
                    onPress={() => setAttachMenuOpen(prev => !prev)}
                    style={({ pressed }) => [
                      styles.roomAttachBtn,
                      (attachMenuOpen || pendingAttachments.length > 0) && styles.roomAttachBtnActive,
                      pressed && styles.pressed,
                    ]}
                  >
                    <AttachIcon
                      size={16}
                      color={attachMenuOpen || pendingAttachments.length > 0 ? INK.onPaper : C.text}
                    />
                  </Pressable>
                  <TextInput
                    testID="hive-room-composer-input"
                    value={draftMsg}
                    onChangeText={setDraftMsg}
                    onFocus={() => {
                      setComposerFocused(true);
                      setBoardExpanded(false);
                    }}
                    onBlur={() => setComposerFocused(false)}
                    placeholder={
                      targetSeatIds.length
                        ? t('对{0}说…', { '0': targetSeatIds.map(id => activeRoom.members.find(m => m.seatId === id)?.label || '').join('、') })
                        : t('对大家说…')
                    }
                    placeholderTextColor={C.text3}
                    multiline
                    keyboardAppearance={scheme}
                    style={styles.composerInput}
                  />
                  <Pressable
                    disabled={busy || (!draftMsg.trim() && pendingAttachments.length === 0)}
                    onPress={() => void sendRoomMessage()}
                    style={[styles.sendBtn, ((!draftMsg.trim() && pendingAttachments.length === 0) || busy) && styles.btnDisabled]}
                  >
                    {busy ? (
                      <ActivityIndicator size="small" color={INK.onPaper} />
                    ) : (
                      <ArrowUpIcon size={16} color={INK.onPaper} />
                    )}
                  </Pressable>
                </View>
              </View>
            </View>
          ) : null}
        </View>

        {/* Nested Workspace Picker for "在哪个文件夹" */}
        <WorkspacePickerModal
          visible={workspacePickerOpen}
          onClose={() => setWorkspacePickerOpen(false)}
          mode="directory"
          workspaces={workspaces}
          selectedPath={folderPath}
          totalSessions={totalSessions}
          onSelectPath={setFolderPath}
          onAddWorkspace={onAddWorkspace}
          onDeleteWorkspace={onDeleteWorkspace}
          onBrowsePath={onBrowseWorkspace}
        />

        {/* v2 Single-Ring Crystal Crescent Member Wheel + Integrated Focus Card */}
        {wheelOpen && activeRoom ? (
          <HiveMemberWheel
            visible={wheelOpen}
            room={activeRoom}
            targetSeatIds={targetSeatIds}
            busy={busy}
            onClose={() => setWheelOpen(false)}
            onSelectTarget={seatKey => {
              if (seatKey === '__all__') {
                setTargetSeatIds([]);
              } else {
                setTargetSeatIds([seatKey]);
              }
            }}
            onOpenMemberChat={member => {
              if (!activeRoom) return;
              onClose();
              onOpenMemberChat(member, { id: activeRoom.id, title: activeRoom.title });
            }}
            onRenameSeat={(seatId, label) => handleUpdateSeat({ seatId, action: 'rename', label })}
            onOpenDetails={() => setDetailsOpen(true)}
          />
        ) : null}

        {/* Room Details & Seat Management Sheet (matching dsh-Go room_side.dart + room_actions.dart) */}
        <RoomDetailsModal
          visible={detailsOpen}
          onClose={() => setDetailsOpen(false)}
          room={activeRoom}
          agents={agents}
          busy={busy}
          onUpdateSeat={handleUpdateSeat}
          onOpenMemberChat={(member, roomTitle) => {
            if (!activeRoom) return;
            onClose();
            onOpenMemberChat(member, { id: activeRoom.id, title: roomTitle });
          }}
          onStopAll={handleStopAll}
          onDeleteRoom={handleDeleteActiveRoom}
          onOpenDiff={onOpenDiff}
        />
      </View>
    </Modal>
  );
}

const useStyles = themedStyles(({ C, INK, T, atmosphere }) => ({
  root: { flex: 1, backgroundColor: C.bg },
  flex: { flex: 1 },
  sheetHandle: {
    width: 38,
    height: 4,
    borderRadius: 2,
    backgroundColor: C.handle,
    alignSelf: 'center',
    marginTop: 8,
    marginBottom: 4,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: atmosphere ? StyleSheet.hairlineWidth : 1,
    borderBottomColor: C.hairline,
    backgroundColor: atmosphere ? 'transparent' : C.bg,
    gap: 8,
  },
  headerLeft: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 },
  headerCopy: { flex: 1, gap: 1 },
  headerTitle: { color: C.text, fontSize: 17.5, fontWeight: '700' },
  headerSubRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  headerOnlineDot: { width: 6.5, height: 6.5, borderRadius: 3.5 },
  headerSub: { color: C.text2, fontSize: 12 },
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  brandIcon: {
    width: 32, height: 32, borderRadius: 10, backgroundColor: C.paper,
    alignItems: 'center', justifyContent: 'center',
  },
  circleBtn: {
    width: 36, height: 36, borderRadius: 18,
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.cardRaised,
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.line,
    alignItems: 'center', justifyContent: 'center',
    ...T.shadow.card,
  },
  wheelTriggerPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 32,
    paddingHorizontal: 9,
    borderRadius: 16,
    backgroundColor: '#2563eb16',
    borderWidth: 1,
    borderColor: '#2563eb33',
  },
  wheelStack: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  wheelStackItem: {
    borderRadius: 9,
    borderWidth: 1,
    borderColor: C.bg,
  },
  wheelTriggerText: {
    color: C.blue,
    fontSize: 12,
    fontWeight: '700',
  },
  newRoomPill: {
    flexDirection: 'row', alignItems: 'center', gap: 4, height: 34,
    paddingHorizontal: 13, borderRadius: 17, backgroundColor: C.paper,
  },
  newRoomPillText: { color: INK.onPaper, fontSize: 12.5, fontWeight: '600' },
  taskToggleBtn: {
    height: 32, paddingHorizontal: 12, borderRadius: 16, backgroundColor: C.field,
    alignItems: 'center', justifyContent: 'center',
  },
  taskToggleText: { color: C.text, fontSize: 12, fontWeight: '600' },
  body: { padding: 16, paddingBottom: 36, gap: 12 },
  overviewCard: {
    borderRadius: 18,
    padding: 14,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.border,
    gap: 10,
    ...T.shadow.card,
  },
  overviewTop: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  overviewTitle: { flex: 1, color: C.text, fontSize: 14.5, fontWeight: '700' },
  overviewCounts: { color: C.text2, fontSize: 12, fontWeight: '600' },
  createBody: { paddingHorizontal: 18, paddingTop: 14, paddingBottom: 36, gap: 12 },
  goalCard: {
    backgroundColor: C.cardRaised,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: C.hairline,
    paddingHorizontal: 16,
    paddingVertical: 14,
    minHeight: 96,
    ...T.shadow.card,
  },
  goalInput: {
    color: C.text,
    fontSize: 15.5,
    lineHeight: 22,
    minHeight: 68,
    textAlignVertical: 'top',
  },
  createLabel: {
    color: C.text2,
    fontSize: 13.5,
    fontWeight: '600',
    marginTop: 4,
  },
  modeGrid: { flexDirection: 'row', gap: 11 },
  modeCard: {
    flex: 1,
    backgroundColor: C.cardRaised,
    borderRadius: 18,
    padding: 14,
    borderWidth: 1.5,
    borderColor: C.hairline,
    gap: 6,
    ...T.shadow.card,
  },
  modeCardOn: {
    borderColor: '#4f62c8',
    backgroundColor: '#4f62c812',
  },
  modeCardTitle: { color: C.text, fontSize: 15, fontWeight: '700', marginTop: 4 },
  modeCardTitleOn: { color: '#3b4fc4' },
  modeCardDesc: { color: C.text2, fontSize: 12, lineHeight: 17 },
  pillRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 9 },
  agentChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 99,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.hairline,
  },
  agentChipOn: {
    backgroundColor: '#4f62c81c',
    borderColor: '#4f62c866',
  },
  agentChipText: { color: C.text, fontSize: 14, fontWeight: '600' },
  agentChipTextOn: { color: '#3b4fc4' },
  chipOnlineDot: { width: 6, height: 6, borderRadius: 3 },
  permCard: {
    backgroundColor: C.cardRaised,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: C.hairline,
    overflow: 'hidden',
    ...T.shadow.card,
  },
  permRow: {
    minHeight: 54,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 10,
  },
  permRowLine: { borderTopWidth: 1, borderTopColor: C.hairline },
  permLeft: { flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1, minWidth: 0 },
  permCopy: { flex: 1, minWidth: 0, gap: 1 },
  permName: { color: C.text, fontSize: 15, fontWeight: '600' },
  codexBindSub: { color: C.text2, fontSize: 11.5 },
  permPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 99,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.hairline,
  },
  permPillBlue: { backgroundColor: '#4f62c818', borderColor: '#4f62c844' },
  permPillText: { color: C.text2, fontSize: 12.5, fontWeight: '600' },
  permPillTextBlue: { color: '#3b4fc4' },
  codexListCard: {
    backgroundColor: C.cardRaised,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: C.border,
    overflow: 'hidden',
  },
  codexListTitle: {
    color: C.text2,
    fontSize: 12,
    fontWeight: '600',
    paddingHorizontal: 14,
    paddingVertical: 9,
    backgroundColor: C.field,
  },
  codexListRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 11,
    gap: 10,
  },
  codexListRowText: { flex: 1, color: C.text, fontSize: 13.5 },
  folderPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 99,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.hairline,
    ...T.shadow.card,
  },
  folderPillText: { color: C.text, fontSize: 14, fontWeight: '500', maxWidth: 240 },
  startBtn: {
    marginTop: 8,
    height: 48,
    borderRadius: 16,
    backgroundColor: C.paper,
    alignItems: 'center',
    justifyContent: 'center',
  },
  startBtnDisabled: { backgroundColor: C.field2, opacity: 0.65 },
  startBtnText: { color: INK.onPaper, fontSize: 15.5, fontWeight: '700' },
  emptyBox: { alignItems: 'center', paddingVertical: 40, paddingHorizontal: 20, gap: 12 },
  emptyGlyph: {
    width: 52, height: 52, borderRadius: 16, backgroundColor: C.paper,
    alignItems: 'center', justifyContent: 'center',
  },
  emptyTitle: { color: C.text, fontSize: 16, fontWeight: '700', textAlign: 'center' },
  emptyDesc: { color: C.text2, fontSize: 13, lineHeight: 20, textAlign: 'center' },
  ctaBtn: {
    marginTop: 6, paddingHorizontal: 22, paddingVertical: 12, borderRadius: 22, backgroundColor: C.paper,
  },
  ctaBtnText: { color: INK.onPaper, fontSize: 14, fontWeight: '600' },
  roomCard: {
    backgroundColor: C.cardRaised, borderRadius: 18, padding: 14,
    borderWidth: 1, borderColor: C.border, gap: 8, ...T.shadow.card,
  },
  roomCardHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  roomCardTitle: { flex: 1, color: C.text, fontSize: 15, fontWeight: '700' },
  modeChipRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  askBadgePill: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 99, backgroundColor: C.recording },
  askBadgeText: { color: C.warning, fontSize: 11, fontWeight: '700' },
  modeChip: { paddingHorizontal: 9, paddingVertical: 3, borderRadius: 99, backgroundColor: C.field },
  modeChipText: { color: C.text2, fontSize: 11, fontWeight: '600' },
  memberRowWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  memberMiniPill: {
    flexDirection: 'row', alignItems: 'center', gap: 5,
    paddingHorizontal: 8, paddingVertical: 4, borderRadius: 99, backgroundColor: C.field,
  },
  memberMiniText: { color: C.text, fontSize: 11.5, fontWeight: '500', maxWidth: 130 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  roomCardSnippet: { color: C.text2, fontSize: 12.5, lineHeight: 18 },
  roomCardFoot: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    marginTop: 2,
  },
  roomCardProgressWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
  },
  roomCardMiniTrack: {
    width: 54,
    height: 5,
    borderRadius: 3,
    backgroundColor: C.field2,
    overflow: 'hidden',
  },
  roomCardMiniFill: {
    height: '100%',
    borderRadius: 3,
  },
  roomCardMeta: { color: C.blue, fontSize: 11.5, fontWeight: '600' },
  roomCardTime: { color: C.text3, fontSize: 11 },
  boardOuter: { paddingHorizontal: 12, paddingTop: 8, paddingBottom: 4 },
  boardCard: {
    borderRadius: 16,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.border,
    overflow: 'hidden',
    ...T.shadow.card,
  },
  boardHead: { paddingHorizontal: 14, paddingVertical: 10, gap: 7 },
  boardHeadTop: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  boardTitle: { color: C.text, fontSize: 13.5, fontWeight: '700' },
  boardProgress: { flex: 1, color: C.text2, fontSize: 12, textAlign: 'right' },
  boardChevron: { color: C.text2, fontSize: 15 },
  segmentBar: { flexDirection: 'row', gap: 4, height: 5 },
  segmentCell: { flex: 1, borderRadius: 3 },
  boardList: { maxHeight: 240, borderTopWidth: 1, borderTopColor: C.hairline },
  boardListContent: { padding: 10, gap: 6 },
  taskRowBox: {
    borderRadius: 12,
    backgroundColor: C.sheet2,
    borderWidth: 1,
    borderColor: C.hairline,
    overflow: 'hidden',
  },
  taskRowHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 11,
    paddingVertical: 9,
  },
  taskStatusIcon: { color: C.blue, fontSize: 13, fontWeight: '700', width: 16, textAlign: 'center' },
  taskStatusBadge: {
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  taskStatusDot: { width: 7, height: 7, borderRadius: 3.5 },
  taskRowTitle: { flex: 1, color: C.text, fontSize: 13, fontWeight: '600' },
  taskRowMeta: { color: C.text2, fontSize: 11.5 },
  taskExpanded: {
    paddingHorizontal: 11,
    paddingBottom: 10,
    paddingTop: 4,
    borderTopWidth: 1,
    borderTopColor: C.hairline,
    gap: 8,
  },
  taskResultText: { color: C.text2, fontSize: 12, lineHeight: 17 },
  taskFilesText: { color: C.blue, fontSize: 11.5 },
  reassignRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  reassignLabel: { color: C.text2, fontSize: 11.5, fontWeight: '600' },
  addTaskBox: { gap: 8, paddingTop: 4 },
  addTaskTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 8,
    paddingVertical: 7,
  },
  addTaskTriggerText: { color: C.text2, fontSize: 12.5, fontWeight: '600' },
  liveStripOuter: {
    marginHorizontal: 12,
    marginTop: 4,
    borderRadius: 14,
    backgroundColor: '#2563eb12',
    borderWidth: 1,
    borderColor: '#2563eb30',
    overflow: 'hidden',
  },
  liveStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  liveCopy: { flex: 1, minWidth: 0, gap: 2 },
  liveTitle: { color: C.text, fontSize: 12, fontWeight: '600' },
  livePreview: { color: C.text2, fontSize: 11, lineHeight: 15 },
  liveExpandedScroll: { maxHeight: 180, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: '#2563eb26' },
  liveExpandedContent: { padding: 10, gap: 8 },
  liveMemberBox: { gap: 4 },
  liveMemberHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  liveMemberName: { flex: 1, color: C.text, fontSize: 11.5, fontWeight: '700' },
  liveExpandedText: { color: C.text2, fontSize: 11.5, lineHeight: 16.5 },
  stopAllPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 99,
    backgroundColor: C.recording,
    borderWidth: 1,
    borderColor: C.red,
  },
  stopAllText: { color: C.red, fontSize: 11.5, fontWeight: '700' },
  memberBarScroll: { flexGrow: 0 },
  memberBarContent: {
    paddingHorizontal: 12,
    paddingTop: 6,
    paddingBottom: 2,
    gap: 7,
    alignItems: 'center',
  },
  memberStatusChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 99,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.hairline,
  },
  memberStatusChipActive: {
    borderColor: '#2563eb66',
    backgroundColor: '#2563eb14',
  },
  memberStatusName: { color: C.text, fontSize: 12, fontWeight: '600', maxWidth: 92 },
  memberBarDot: { width: 6, height: 6, borderRadius: 3 },
  memberStatusState: { color: C.text2, fontSize: 10.5, fontWeight: '500' },
  pausedStrip: {
    marginHorizontal: 12,
    marginTop: 4,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 12,
    backgroundColor: C.field,
    alignItems: 'center',
  },
  pausedText: { color: C.text2, fontSize: 12 },
  asksWrap: {
    paddingHorizontal: 12,
    paddingTop: 8,
    paddingBottom: 6,
    gap: 8,
    borderTopWidth: 1,
    borderTopColor: C.hairline,
    backgroundColor: C.sheet2,
  },
  asksHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  asksScroll: { maxHeight: 230 },
  asksList: { gap: 8 },
  asksTitle: { color: C.warning, fontSize: 12.5, fontWeight: '700' },
  approveAllBtn: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 99,
    backgroundColor: C.selected,
    borderWidth: 1,
    borderColor: C.selectedBorder,
  },
  approveAllText: { color: C.green, fontSize: 11.5, fontWeight: '700' },
  askCard: {
    borderRadius: 14,
    padding: 11,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.warning,
    gap: 7,
  },
  askHead: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  askAgentName: { color: C.text, fontSize: 13, fontWeight: '700' },
  askKindText: { color: C.warning, fontSize: 12, fontWeight: '600', flex: 1 },
  askDetail: { color: C.text2, fontSize: 12, lineHeight: 17 },
  askBtnRow: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 2 },
  askDenyBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 99,
    backgroundColor: C.recording,
  },
  askDenyText: { color: C.red, fontSize: 12, fontWeight: '600' },
  askRoomBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 99,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.border,
  },
  askRoomText: { color: C.text, fontSize: 12, fontWeight: '600' },
  askAllowBtn: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 99,
    backgroundColor: C.paper,
  },
  askAllowText: { color: INK.onPaper, fontSize: 12, fontWeight: '700' },
  btnDisabled: { opacity: 0.4 },
  errorText: { color: C.red, fontSize: 12.5, lineHeight: 18 },
  miniChip: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 99, backgroundColor: C.field },
  miniChipOn: { backgroundColor: C.paper },
  miniChipText: { color: C.text, fontSize: 11.5, fontWeight: '600' },
  taskInputRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  taskInput: {
    flex: 1, height: 36, paddingHorizontal: 12, borderRadius: 18,
    backgroundColor: C.cardRaised, borderWidth: 1, borderColor: C.border, color: C.text, fontSize: 12.5,
  },
  assignBtn: {
    height: 36, paddingHorizontal: 13, borderRadius: 18, backgroundColor: C.paper,
    alignItems: 'center', justifyContent: 'center',
  },
  assignBtnText: { color: INK.onPaper, fontSize: 12, fontWeight: '600' },
  roomMessages: { paddingHorizontal: 14, paddingTop: 12, gap: 12, paddingBottom: 24 },
  sysRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 4,
    paddingHorizontal: 6,
  },
  sysDivider: {
    flex: 1,
    height: 1,
    backgroundColor: C.hairline,
  },
  sysText: {
    color: C.text3,
    fontSize: 11.5,
    lineHeight: 16,
    textAlign: 'center',
    maxWidth: '78%',
  },
  sysErrCard: {
    borderRadius: 15,
    backgroundColor: '#ef44440d',
    borderWidth: 1,
    borderColor: '#ef44442b',
    paddingHorizontal: 13,
    paddingVertical: 10,
    gap: 6,
  },
  sysWarnCard: {
    backgroundColor: '#f59e0b12',
    borderColor: '#f59e0b36',
  },
  sysErrHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  sysErrIdentity: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    minWidth: 0,
  },
  sysErrTitle: {
    flex: 1,
    color: C.text,
    fontSize: 12.5,
    fontWeight: '700',
  },
  sysErrBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 99,
    backgroundColor: '#ef44441a',
  },
  sysWarnBadge: {
    backgroundColor: '#f59e0b22',
  },
  sysErrBadgeText: {
    color: C.red,
    fontSize: 10.5,
    fontWeight: '700',
  },
  sysWarnBadgeText: {
    color: '#d97706',
  },
  sysErrBody: {
    color: C.text2,
    fontSize: 12.5,
    lineHeight: 18,
  },
  cardJumpRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: 7,
    marginTop: 2,
  },
  cardRetryBtn: {
    paddingHorizontal: 9,
    paddingVertical: 3.5,
    borderRadius: 99,
    backgroundColor: '#2563eb16',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#2563eb44',
  },
  cardRetryBtnText: {
    color: C.blue,
    fontSize: 11,
    fontWeight: '700',
  },
  cardJumpBtn: {
    paddingHorizontal: 9,
    paddingVertical: 3.5,
    borderRadius: 99,
    backgroundColor: C.field,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: C.border,
  },
  cardJumpBtnText: {
    color: C.text,
    fontSize: 11,
    fontWeight: '600',
  },
  userMsgRow: { flexDirection: 'row', justifyContent: 'flex-end' },
  userMsgBubble: {
    maxWidth: '84%',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 20,
    borderBottomRightRadius: 6,
    backgroundColor: C.paper,
    gap: 6,
  },
  mentionChipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 5,
  },
  mentionChip: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 99,
    backgroundColor: 'rgba(128,128,128,0.20)',
    maxWidth: 180,
  },
  mentionChipText: {
    color: INK.onPaper,
    fontSize: 11,
    fontWeight: '600',
    opacity: 0.9,
  },
  mentionTag: { color: C.blue, fontSize: 11.5, fontWeight: '600' },
  userMsgText: { color: INK.onPaper, fontSize: 14.5, lineHeight: 21 },
  attachRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 5, marginTop: 4 },
  attachPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    backgroundColor: 'rgba(128,128,128,0.18)',
  },
  attachPillText: { color: INK.onPaper, fontSize: 11.5, maxWidth: 180 },
  agentMsgBlock: { gap: 6 },
  agentMsgCard: {
    borderRadius: 18,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.hairline,
    paddingHorizontal: 15,
    paddingVertical: 13,
    gap: 10,
    ...T.shadow.card,
  },
  agentMsgCardSynthesis: {
    borderColor: C.selectedBorder,
  },
  agentMsgHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  agentHeaderIdentity: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    minWidth: 0,
  },
  agentHeaderRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  agentSenderName: {
    color: C.text,
    fontSize: 13.5,
    fontWeight: '700',
    flexShrink: 1,
  },
  agentRoleTag: {
    paddingHorizontal: 7,
    paddingVertical: 2.5,
    borderRadius: 99,
    maxWidth: 110,
  },
  agentRoleTagSynth: {
    backgroundColor: C.selected,
  },
  agentRoleTagText: {
    fontSize: 10.5,
    fontWeight: '700',
  },
  agentCardDivider: {
    height: 1,
    backgroundColor: C.hairline,
    marginVertical: -2,
  },
  plainUserRow: { width: '100%' },
  plainUserBlock: {
    borderLeftWidth: 2.5,
    borderLeftColor: C.paper,
    paddingLeft: 10,
    paddingVertical: 4,
    gap: 3,
  },
  plainMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  plainSenderMe: { color: C.text2, fontSize: 12, fontWeight: '700' },
  plainUserText: { color: C.text, fontSize: 14.5, lineHeight: 21 },
  plainAgentBlock: {
    borderLeftWidth: 2,
    borderLeftColor: C.line,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: C.hairline,
    paddingLeft: 10,
    paddingVertical: 8,
    gap: 6,
  },
  replyWhoText: { color: C.text3, fontSize: 11.5, fontWeight: '500', flexShrink: 1 },
  agentMsgSpacer: { flex: 1 },
  agentMsgTime: {
    color: C.text3,
    fontSize: 10.5,
    fontVariant: ['tabular-nums'],
  },
  roomCopyBtn: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: C.field,
    alignItems: 'center',
    justifyContent: 'center',
  },
  roomScrollFab: {
    position: 'absolute',
    right: 14,
    bottom: 12,
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.border,
    alignItems: 'center',
    justifyContent: 'center',
    ...T.shadow.card,
  },
  agentBadge: {
    paddingHorizontal: 9, paddingVertical: 3, borderRadius: 8, backgroundColor: C.field,
  },
  agentBadgeText: { color: C.text, fontSize: 11.5, fontWeight: '700' },
  peerArrowChip: {
    paddingHorizontal: 7,
    paddingVertical: 2.5,
    borderRadius: 99,
    backgroundColor: '#2563eb16',
    maxWidth: 110,
  },
  peerArrowText: {
    color: C.blue,
    fontSize: 10.5,
    fontWeight: '600',
  },
  agentMdText: { color: C.text, fontSize: 14.5, lineHeight: 22.5 },
  wholeToggle: {
    alignSelf: 'stretch',
    alignItems: 'center',
    paddingVertical: 7,
    paddingHorizontal: 12,
    borderRadius: 12,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.hairline,
  },
  wholeToggleText: { color: C.blue, fontSize: 12, fontWeight: '600' },
  composerWrap: {
    paddingHorizontal: 12,
    paddingTop: 8,
    paddingBottom: 10,
    gap: 8,
    borderTopWidth: atmosphere ? 0 : 1,
    borderTopColor: C.hairline,
    backgroundColor: atmosphere ? 'transparent' : C.bg,
  },
  recipientRow: { gap: 6, paddingHorizontal: 2, alignItems: 'center' },
  seatPill: {
    flexDirection: 'row', alignItems: 'center', gap: 5,
    paddingHorizontal: 10, paddingVertical: 5, borderRadius: 99,
    backgroundColor: C.field, borderWidth: 1, borderColor: C.hairline,
  },
  seatPillTarget: { backgroundColor: C.paper, borderColor: C.paper },
  seatPillName: { color: C.text, fontSize: 12, fontWeight: '600', maxWidth: 120 },
  synthPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 99,
    backgroundColor: C.selected,
    borderWidth: 1,
    borderColor: C.selectedBorder,
  },
  synthPillText: { color: C.green, fontSize: 12, fontWeight: '600' },
  composerPill: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
    minHeight: 48,
    paddingLeft: 8,
    paddingRight: 7,
    paddingVertical: 6,
    borderRadius: 24,
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.cardRaised,
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.line,
    shadowColor: '#000',
    shadowOpacity: 0.06,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
  },
  roomAttachBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: C.field,
    alignItems: 'center',
    justifyContent: 'center',
  },
  roomAttachBtnActive: {
    backgroundColor: C.paper,
  },
  attachMenuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 2,
  },
  attachMenuPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 99,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.border,
  },
  attachMenuText: {
    color: C.text,
    fontSize: 12.5,
    fontWeight: '600',
  },
  pendingAttachRow: {
    gap: 8,
    paddingHorizontal: 2,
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
  composerPillFocused: {
    borderColor: C.paper,
  },
  composerInput: {
    flex: 1,
    color: C.text,
    fontSize: 15,
    lineHeight: 20,
    minHeight: 34,
    maxHeight: 112,
    paddingTop: 7,
    paddingBottom: 7,
    textAlignVertical: 'center',
  },
  sendBtn: {
    width: 34, height: 34, borderRadius: 17, backgroundColor: C.paper,
    alignItems: 'center', justifyContent: 'center',
  },
  pressed: { opacity: 0.7 },
}), false);
