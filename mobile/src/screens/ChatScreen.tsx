import { localeTag, t, useTranslation } from '../i18n';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  AppState,
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Linking,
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
import * as Haptics from 'expo-haptics';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useIsFocused } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BotAvatar, GroupAvatar } from '../components/BotAvatar';
import { resolveGroupAvatarMembers, resolveLiveNativeMemberBot, resolveNativeBindingAvatar } from '../utils/groupAvatar';
import { PlatformIconTile, PlatformTagPill } from '../components/PlatformIcons';
import { BackIcon, BoltIcon, CheckIcon, ChevronIcon, CloseIcon, ExportIcon, FileIcon, FolderIcon, GridIcon, LightbulbIcon, MicIcon, MonitorIcon, MoreIcon, PhotoIcon, PinIcon, SearchIcon, ShieldIcon, SparklesIcon } from '../components/Icons';
import { Composer, type Outgoing, type ReplyTarget } from '../components/Composer';
import { ChatBubbleFrame } from '../components/ChatBubbleFrame';
import { MarkdownMessage } from '../components/MarkdownMessage';
import { ThemeBackdrop } from '../components/ThemeBackdrop';
import { TaskDock } from '../components/TaskDock';
import { TypingDots } from '../components/TypingDots';
import { SupervisorChatStatus } from '../components/SupervisorChatStatus';
import { CodexDesktopSheet } from '../components/CodexDesktopSheet';
import { VoiceCallModal } from '../components/VoiceCallModal';
import { VoiceCallSummaryCard } from '../components/VoiceCallSummaryCard';
import {
  addVoiceCallSummary,
  hasMatchingVoiceCallSummary,
  interleaveMessagesAndCallSummaries,
  isMessageCoveredByVoiceCallSummary,
  useVoiceCallSummaries,
} from '../voiceCallSummaryStore';
import { MuseActionCard, MuseDocumentPreviewCard, MuseInlineApprovalCard, MuseInlineOptionsCard, MuseYoloAuditCapsule } from '../components/MuseInlineCards';
import { clearMuseYoloAudit, getMuseYoloAuditLog, subscribeMuseYoloAudit, type MuseYoloAuditEntry } from '../museApprovalPolicy';
import { MusePromptModal } from '../components/MusePromptModal';
import { MuseConnectorAuthOverlay } from '../components/MuseConnectorAuthOverlay';
import { isMuseHost } from '../museConnectorHelpers';
import { openSmartUrl } from '../smartBrowser';
import { MuseChatMedia } from '../components/MuseChatMedia';
import { MuseHtmlViewerModal, MuseHtmlWidgetCard, MuseRichCard, MuseDocumentViewerModal } from '../components/MuseRichCards';
import { MuseSpaceWebModal, resolveMuseSpaceWebUrl } from '../components/MuseSpaceWebModal';
import { MuseLiveMapModal, type MuseLiveMapTarget } from '../components/MuseMapModal';
import { CueWorkspaceSheet, type CueWorkspaceTab } from '../components/CueWorkspaceSheet';
import { MuseWorkspaceSheet, type MusePreviewFileInput, type MuseWorkspaceTab } from '../components/MuseWorkspaceSheet';
import { GroupMemorySheet } from '../components/GroupMemorySheet';
import { EMPTY_GROUP_SHARED_MEMORY, hasGroupSharedMemoryContent, readGroupSharedMemory, subscribeGroupSharedMemory, type GroupSharedMemory } from '../groupMemory';
import { deriveGroupMemberReceipts } from '../groupMemberStatus';
import { mentionedNativeGroupRecipients } from '../nativeGroup';
import { connectMuseConnectorConsent, connectMuseConnectorDirect, decodeBase64ToUtf8, fetchMuseChatDocumentFile, fetchMuseSpaceHtml, getMuseConnectorConnectInfo, getMuseConnectorDetail, isMuseDocumentPreviewCandidate, isMuseTextPreviewableFile, matchMusePromptsForThread, museNative, parseMuseApiKeyLinkUrl, parseMuseCredentialLinkUrl, presentMuseNativeFilePreview, readMuseChatDocumentBase64, readMuseWorkspaceFile, selectMuseImageOption, setMuseWidgetState, type MuseApprovalPrompt, type MuseInteractivePrompt } from '../museNative';
import { unwrapMuseOutboundUrl } from '../museEvents';
import { fetchMuseDocWithHints, inferDocumentExtBadge } from '../utils/museDocPreview';
import { nativeQuotaLabel } from '../nativeAgents';
import type { CodexChat } from '../codexSupervisor';
import { BotSheet } from './BotSheet';
import { GroupDetailsSheet } from './GroupDetailsSheet';
import { MessageSheet } from './MessageSheet';
import { CHAT_EVENTS, type Attachment, type Bot, type Message, type MessageArtifact } from '../data';
import { computeChatScrollBottomState } from '../chatScrollState';
import { searchThreadMessages } from '../chatSearch';
import { playReceiveFeedback, playSendFeedback } from '../soundEffects';
import { useStore } from '../store';
import { musePromptDismissAliases } from '../store/useMusePrompts';
import type { RootStackParamList } from '../nav';
import { themedStyles } from '../theme';
import { resolveBubbleTheme, useBubbleStyle } from '../bubbleStyleStore';
import { useChatDisplayPrefs } from '../chatDisplayPrefsStore';

type Props = NativeStackScreenProps<RootStackParamList, 'Chat'>;

const CHAT_HISTORY_PAGE_SIZE = 50;

function isRawMuseCallMarkerText(text?: string): boolean {
  const clean = (text || '').trim();
  if (!clean) return false;
  return /^(?:end_call|call_end|call_ended|voice_call_end|call_in|call\s+in|start_call|\[call\s*in\]|\[end_call\]|语音通话已结束|语音通话已接通|已开启语音通话|voice call ended|voice call connected|voice call started)$/i.test(clean);
}

function isNativeAuthFailure(text?: string): boolean {
  if (!text) return false;
  if (/已保留登录|已保留.*cookie|已保留.*会话|代理节点.*拦截|waf_blocked|proxy.*blocked/i.test(text)) {
    return false;
  }
  return /401|403|sign in|unauthorized|session not found|no cue website session|no active muse|credential|cookie|过期|重新登录|重新授权|未登录|muse vm is unavailable|don't have access yet|access is currently limited|explicit_unavailable|lease_rejected|hatch_vm_auth/i.test(text);
}

function isMuseVmAccessFailure(text?: string): boolean {
  if (!text) return false;
  return /muse vm is unavailable|don't have access yet|access is currently limited|explicit_unavailable|lease_rejected/i.test(text);
}

function isImageAttachment(attachment?: Attachment): boolean {
  if (!attachment) return false;
  if (attachment.mimeType?.toLowerCase().startsWith('image/')) return true;
  return /\.(png|jpe?g|gif|webp|heic|heif|bmp)$/i.test(attachment.name || '');
}

function formatMessageDivider(epochMs: number): string {
  const date = new Date(epochMs);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const time = `${hh}:${mm}`;
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfDate = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const dayDiff = Math.round((startOfToday - startOfDate) / 86_400_000);
  if (dayDiff === 0) return `${t('今天')} ${time}`;
  if (dayDiff === 1) return `${t('昨天')} ${time}`;
  try {
    return `${date.toLocaleDateString(localeTag(), { month: 'short', day: 'numeric' })} ${time}`;
  } catch {
    return `${date.getMonth() + 1}/${date.getDate()} ${time}`;
  }
}

function BubbleEntrance({ animate, children }: { animate: boolean; children: React.ReactNode }) {
  const anim = useRef(new Animated.Value(animate ? 0 : 1)).current;
  useEffect(() => {
    if (!animate) return;
    Animated.parallel([
      Animated.spring(anim, { toValue: 1, useNativeDriver: true, speed: 22, bounciness: 5 }),
    ]).start();
  }, [animate, anim]);
  if (!animate) return <>{children}</>;
  const translateY = anim.interpolate({ inputRange: [0, 1], outputRange: [8, 0] });
  return (
    <Animated.View style={{ opacity: anim, transform: [{ translateY }] }}>
      {children}
    </Animated.View>
  );
}

export function ChatScreen({ route, navigation }: Props) {
  const { styles, C, INK, T, atmosphere, scheme } = useStyles();
  const { bubbleStyle } = useBubbleStyle();
  const chatDisplayPrefs = useChatDisplayPrefs();
  useTranslation();
  const insets = useSafeAreaInsets();
  const {
    messages,
    bots,
    threads,
    botById,
    chatPreferences,
    send,
    stop,
    markRead,
    updateBot,
    threadById,
    loadTodos,
    loadNativeHistory,
    refreshThreadMessages,
    refresh,
    clearGroupGoalPreview,
    connection,
    setViewingThread,
    musePromptsForAccount,
    dismissMusePrompt,
    refreshMusePrompts,
    activeCall,
    startVoiceCall,
  } = useStore();

  const [detailsOpen, setDetailsOpen] = useState(false);
  const [botOpen, setBotOpen] = useState(false);
  const [codexSheetOpen, setCodexSheetOpen] = useState(false);
  const [codexSheetInitial, setCodexSheetInitial] = useState<CodexChat | null>(null);
  const [voiceCallOpen, setVoiceCallOpen] = useState(false);
  const callSummaries = useVoiceCallSummaries(route.params.threadId);
  const prevCallSummaryStateRef = useRef<{ threadId: string; count: number }>({
    threadId: route.params.threadId,
    count: callSummaries.length,
  });
  const [voiceExpandNonce, setVoiceExpandNonce] = useState(0);
  const [museSheetOpen, setMuseSheetOpen] = useState(false);
  const openOrExpandVoiceCall = () => {
    if (startVoiceCall) {
      startVoiceCall(threadId);
      return;
    }
    if (voiceCallOpen) {
      setVoiceExpandNonce(n => n + 1);
    } else {
      setVoiceCallOpen(true);
    }
  };
  const [museSheetTab, setMuseSheetTab] = useState<MuseWorkspaceTab>('artifacts');
  const [cueSheetOpen, setCueSheetOpen] = useState(false);
  const [cueSheetTab, setCueSheetTab] = useState<CueWorkspaceTab>('files');
  const [memorySheetOpen, setMemorySheetOpen] = useState(false);
  const [groupMemory, setGroupMemory] = useState<GroupSharedMemory>(EMPTY_GROUP_SHARED_MEMORY);
  const [museInitialFile, setMuseInitialFile] = useState<MusePreviewFileInput | null>(null);
  const [musePromptModalId, setMusePromptModalId] = useState<string | null>(null);
  const [adHocMusePrompt, setAdHocMusePrompt] = useState<MuseInteractivePrompt | null>(null);
  const [connectorAuthModal, setConnectorAuthModal] = useState<{
    accountId: string;
    connectorId: string;
    name: string;
    url: string;
    mode: 'oauth' | 'web_setup';
    sessionId?: string;
    hintText?: string;
  } | null>(null);
  const [selectedOptionByWidgetId, setSelectedOptionByWidgetId] = useState<Record<string, string>>({});
  const seenMusePromptIdsRef = useRef<Set<string>>(new Set());
  const lastGroupApprovalRefreshAtRef = useRef(0);
  const lastApprovalRefreshAtRef = useRef<number>(0);
  const prevTurnCountForApprovalsRef = useRef<number>(0);
  const [refreshing, setRefreshing] = useState(false);
  const [active, setActive] = useState<Message | null>(null);
  const [replyTarget, setReplyTarget] = useState<ReplyTarget | null>(null);
  const [pendingMention, setPendingMention] = useState<{ id: number; name: string } | null>(null);
  const [previewImage, setPreviewImage] = useState<{ url: string; title: string } | null>(null);
  const [htmlPreview, setHtmlPreview] = useState<{ title: string; html: string } | null>(null);
  const [liveMapTarget, setLiveMapTarget] = useState<MuseLiveMapTarget | null>(null);
  const [docLoadingTitle, setDocLoadingTitle] = useState<string | null>(null);
  const [spaceWebPreview, setSpaceWebPreview] = useState<{
    title: string;
    accountId: string;
    url: string;
    slug?: string;
    hostMuse?: string;
    spaceId?: string;
    isShared?: boolean;
  } | null>(null);
  const [docPreview, setDocPreview] = useState<{
    title: string;
    path?: string;
    url?: string;
    extBadge?: string;
    loading: boolean;
    text?: string;
    localUri?: string;
    error?: string;
    accountId?: string;
    spaceTarget?: { slug?: string; hostMuse?: string; spaceId?: string };
  } | null>(null);
  const knownMessageIdsRef = useRef<Set<string> | null>(null);
  const prevTypingRef = useRef(false);
  const [toolSteps, setToolSteps] = useState<{ name: string; status: 'running' | 'done' }[]>([]);
  const [toolsExpanded, setToolsExpanded] = useState(false);
  const userToggledToolsRef = useRef(false);
  const [showScrollDown, setShowScrollDown] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchCursor, setSearchCursor] = useState(0);
  const [highlightedMessageId, setHighlightedMessageId] = useState<string | null>(null);
  const [visibleTurnLimit, setVisibleTurnLimit] = useState(CHAT_HISTORY_PAGE_SIZE);
  const visibleTurnLimitRef = useRef(CHAT_HISTORY_PAGE_SIZE);
  visibleTurnLimitRef.current = visibleTurnLimit;
  const turnsRef = useRef<Message[]>([]);
  const messageOffsetsRef = useRef<Record<string, number>>({});
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const jumpScrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [avatarReaction, setAvatarReaction] = useState(0);
  const [reauthorizingNative, setReauthorizingNative] = useState(false);
  const [reauthFeedback, setReauthFeedback] = useState('');
  const mountedRef = useRef(true);
  const [keyboardVisible, setKeyboardVisible] = useState(() => Keyboard.isVisible());
  const scroll = useRef<ScrollViewInstance>(null);
  const nearBottomRef = useRef(true);
  const scrollRafRef = useRef<number | null>(null);
  const scrollMetricsRef = useRef({ offsetY: 0, contentHeight: 0, layoutHeight: 0 });
  const userDraggingRef = useRef(false);
  const programmaticScrollUntilRef = useRef(0);
  const showScrollDownRef = useRef(false);
  const handlePreviewImage = useCallback((url: string, alt?: string) => {
    setPreviewImage({ url, title: alt || t('图片预览') });
  }, []);
  const threadByBotIdMap = useMemo(
    () => new Map((threads || []).filter(entry => entry.kind === 'bot' && entry.botId).map(entry => [entry.botId!, entry])),
    [threads],
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (scrollRafRef.current !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(scrollRafRef.current);
      scrollRafRef.current = null;
    }
    if (highlightTimerRef.current) {
      clearTimeout(highlightTimerRef.current);
      highlightTimerRef.current = null;
    }
    if (jumpScrollTimerRef.current) {
      clearTimeout(jumpScrollTimerRef.current);
      jumpScrollTimerRef.current = null;
    }
    };
  }, []);

  useEffect(() => {
    const show = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', () => setKeyboardVisible(true));
    const hide = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () => setKeyboardVisible(false));
    return () => { show.remove(); hide.remove(); };
  }, []);

  const thread = threadById(route.params.threadId);
  const threadId = route.params.threadId;
  const focused = useIsFocused();
  const otherUnreadCount = useMemo(
    () => (threads || []).reduce((sum, entry) => (entry.id !== threadId && entry.unread ? sum + Math.max(1, entry.unreadCount || 1) : sum), 0),
    [threadId, threads],
  );
  useEffect(() => {
    if (!focused) return;
    setViewingThread(threadId);
    return () => setViewingThread(null);
  }, [focused, setViewingThread, threadId]);

  // Opening a conversation reads it: the dot is the app's, not the bot's.
  useEffect(() => {
    markRead(threadId);
    nearBottomRef.current = true;
    userDraggingRef.current = false;
    programmaticScrollUntilRef.current = 0;
    scrollMetricsRef.current = { offsetY: 0, contentHeight: 0, layoutHeight: 0 };
    showScrollDownRef.current = false;
    setShowScrollDown(false);
    setSearchOpen(false);
    setSearchQuery('');
    setSearchCursor(0);
    setHighlightedMessageId(null);
    setVisibleTurnLimit(CHAT_HISTORY_PAGE_SIZE);
    messageOffsetsRef.current = {};
    setReplyTarget(null);
    setReauthorizingNative(false);
    setReauthFeedback('');
    knownMessageIdsRef.current = null;
  }, [markRead, threadId]);

  const searchHits = useMemo(
    () => (searchOpen ? searchThreadMessages(messages[threadId] ?? [], searchQuery) : []),
    [messages, searchOpen, searchQuery, threadId],
  );
  const searchHitIdSet = useMemo(() => new Set(searchHits.map(hit => hit.messageId)), [searchHits]);

  const jumpToMessage = useCallback((messageId: string) => {
    nearBottomRef.current = false;
    programmaticScrollUntilRef.current = 0;
    const scrollToOffset = () => {
      const y = messageOffsetsRef.current[messageId];
      if (typeof y === 'number' && Number.isFinite(y)) {
        const targetScrollY = Math.max(0, y - 56);
        (scroll.current as { scrollTo?: (opts: { y: number; animated?: boolean }) => void } | null)?.scrollTo?.({
          y: targetScrollY,
          animated: true,
        });
      }
    };
    const allTurns = turnsRef.current;
    const idx = allTurns.findIndex(item => item.id === messageId);
    if (idx >= 0 && allTurns.length - idx > visibleTurnLimitRef.current) {
      setVisibleTurnLimit(curr => Math.max(curr, allTurns.length - idx + 10));
      if (jumpScrollTimerRef.current) clearTimeout(jumpScrollTimerRef.current);
      jumpScrollTimerRef.current = setTimeout(() => {
        jumpScrollTimerRef.current = null;
        scrollToOffset();
      }, 120);
    } else {
      scrollToOffset();
    }
    setHighlightedMessageId(messageId);
    if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    highlightTimerRef.current = setTimeout(() => {
      highlightTimerRef.current = null;
      setHighlightedMessageId(curr => (curr === messageId ? null : curr));
    }, 2400);
  }, []);

  useEffect(() => {
    if (!searchOpen || !searchQuery.trim() || searchHits.length === 0) {
      setSearchCursor(0);
      return;
    }
    const latestIdx = searchHits.length - 1;
    setSearchCursor(latestIdx);
    jumpToMessage(searchHits[latestIdx].messageId);
  }, [jumpToMessage, searchHits, searchOpen, searchQuery]);
  useEffect(() => {
    if (focused && thread?.unread) markRead(threadId);
  }, [focused, markRead, thread?.unread, threadId]);

  // The agent's own task list for this session, read from Hermes.
  const sessionId = thread?.sessionId;
  useEffect(() => {
    void loadTodos(threadId);
  }, [loadTodos, threadId, sessionId, connection.status]);

  const nativeBotBinding = thread?.kind === 'bot' && thread.botId ? botById(thread.botId)?.nativeBinding : undefined;
  const nativeHistoryProvider = nativeBotBinding?.provider;
  const nativeHistoryAccountId = nativeBotBinding?.accountId;
  const nativeHistorySessionId = nativeBotBinding?.sessionId;
  const [yoloAuditEntries, setYoloAuditEntries] = useState<MuseYoloAuditEntry[]>(() =>
    nativeHistoryAccountId ? getMuseYoloAuditLog(nativeHistoryAccountId) : [],
  );
  useEffect(() => {
    setYoloAuditEntries(nativeHistoryAccountId ? getMuseYoloAuditLog(nativeHistoryAccountId) : []);
    if (!nativeHistoryAccountId) return;
    return subscribeMuseYoloAudit(() => {
      setYoloAuditEntries(getMuseYoloAuditLog(nativeHistoryAccountId));
    });
  }, [nativeHistoryAccountId]);
  useEffect(() => {
    if (focused && thread?.kind === 'bot' && (nativeHistoryProvider === 'muse' || nativeHistoryProvider === 'cue') && nativeHistoryAccountId && nativeHistorySessionId) {
      void loadNativeHistory(threadId).catch(() => undefined);
    }
  }, [focused, loadNativeHistory, nativeHistoryAccountId, nativeHistoryProvider, nativeHistorySessionId, thread?.kind, threadId]);

  const groupId = thread?.groupId;
  const groupMemoryKey = thread?.kind === 'group' ? (groupId || thread.id) : '';
  useEffect(() => {
    if (!groupMemoryKey) {
      setGroupMemory(EMPTY_GROUP_SHARED_MEMORY);
      return;
    }
    let active = true;
    void readGroupSharedMemory(groupMemoryKey).then(mem => {
      if (active) setGroupMemory(mem);
    });
    const unsub = subscribeGroupSharedMemory(groupMemoryKey, next => {
      if (active) setGroupMemory(next);
    });
    return () => {
      active = false;
      unsub();
    };
  }, [groupMemoryKey]);
  useEffect(() => {
    if (nativeBotBinding || connection.status !== 'connected') return;
    if ((thread?.kind === 'bot' && sessionId) || (thread?.kind === 'group' && groupId)) {
      if (typeof refreshThreadMessages === 'function') {
        void refreshThreadMessages(threadId).catch(() => undefined);
      }
    }
  }, [connection.status, groupId, nativeBotBinding, refreshThreadMessages, sessionId, thread?.kind, threadId]);

  useEffect(() => {
    if (!thread?.typing) {
      setToolSteps([]);
      setToolsExpanded(false);
      userToggledToolsRef.current = false;
      return;
    }
    if (!userToggledToolsRef.current) {
      setToolsExpanded(!chatDisplayPrefs.collapseThinkingByDefault && Boolean(thread.toolHistory?.length || thread.tool?.trim()));
    }
    if (thread.toolHistory && thread.toolHistory.length > 0) {
      setToolSteps(thread.toolHistory);
      return;
    }
    const activeTool = (thread.tool || '').trim();
    if (!activeTool) {
      setToolSteps(prev => prev.map(step => (step.status === 'running' ? { ...step, status: 'done' } : step)));
      return;
    }
    setToolSteps(prev => {
      const last = prev[prev.length - 1];
      if (last && last.name === activeTool && last.status === 'running') return prev;
      const marked = prev.map(step => (step.status === 'running' ? { ...step, status: 'done' as const } : step));
      return [...marked, { name: activeTool, status: 'running' as const }];
    });
  }, [thread?.typing, thread?.tool, thread?.toolHistory, chatDisplayPrefs.collapseThinkingByDefault]);

  const activeTurns = thread ? (messages[thread.id] ?? []) : [];
  turnsRef.current = activeTurns;
  const rawThread = thread;
  const rawThreadMembers = rawThread?.members;
  const rawThreadNativeMembers = rawThread?.nativeMembers;
  const members = useMemo(
    () => (rawThreadMembers ?? []).map((id) => botById(id)).filter(Boolean) as Bot[],
    [botById, rawThreadMembers],
  );
  const groupMembers = useMemo<Bot[]>(() => [
    ...members,
    ...(rawThreadNativeMembers || []).map(member => {
      const liveBot = resolveLiveNativeMemberBot(member, bots, botById);
      const avatar = resolveNativeBindingAvatar(member, bots, botById);
      return {
        id: member.id,
        name: liveBot?.name || member.name,
        shape: avatar.shape || 'cercle',
        color: avatar.color || '#8b5cf6',
        avatarStyle: avatar.avatarStyle,
        role: (avatar.provider || member.provider) === 'cue' ? 'Cue' : 'Muse',
        nativeBinding: liveBot?.nativeBinding || member,
      } as Bot;
    }),
  ], [botById, bots, members, rawThreadNativeMembers]);
  const groupMemberMap = useMemo(
    () => new Map(groupMembers.map(member => [member.id, member])),
    [groupMembers],
  );
  const isGroupThread = rawThread?.kind === 'group';
  const mentionUsers = useMemo(
    () => (isGroupThread ? groupMembers : bots),
    [bots, groupMembers, isGroupThread],
  );
  const groupMemberReceipts = useMemo(
    () => (isGroupThread && rawThread
      ? deriveGroupMemberReceipts({
          statuses: rawThread.memberStatuses,
          members: groupMembers,
          musePromptsByAccount: musePromptsForAccount,
          groupMuseSessions: rawThread.nativeGroupMuseSessions,
        })
      : []),
    [groupMembers, isGroupThread, musePromptsForAccount, rawThread],
  );
  const { activeMusePrompts, otherSessionApprovals } = useMemo(() => {
    if (
      rawThread?.kind === 'bot' &&
      nativeHistoryProvider === 'muse' &&
      nativeHistoryAccountId &&
      typeof musePromptsForAccount === 'function'
    ) {
      const currentBot = rawThread.botId ? botById(rawThread.botId) : undefined;
      const otherSessionIds = bots
        .filter(b => b.nativeBinding?.provider === 'muse' && b.nativeBinding.accountId === nativeHistoryAccountId)
        .map(b => b.nativeBinding?.sessionId || '')
        .filter(sid => sid && sid !== 'muse:auto' && sid !== nativeHistorySessionId);
      const isPrimaryMuseThread =
        Boolean(currentBot?.primary) || !nativeHistorySessionId || nativeHistorySessionId === 'muse:auto';
      const { matched, otherSessionApprovals: unmatched } = matchMusePromptsForThread(
        musePromptsForAccount(nativeHistoryAccountId),
        {
          sessionId: nativeHistorySessionId,
          isPrimaryThread: isPrimaryMuseThread,
          otherSessionIds,
        },
      );
      return { activeMusePrompts: matched, otherSessionApprovals: unmatched };
    }
    if (isGroupThread && groupMemberReceipts.length > 0) {
      const seen = new Set<string>();
      const groupPrompts = groupMemberReceipts
        .flatMap(item => (item.prompts?.length ? item.prompts : (item.prompt ? [item.prompt] : [])))
        .filter((item): item is NonNullable<typeof item> => {
          if (!item || seen.has(item.id)) return false;
          seen.add(item.id);
          return true;
        });
      return { activeMusePrompts: groupPrompts, otherSessionApprovals: [] as MuseApprovalPrompt[] };
    }
    return { activeMusePrompts: [] as MuseInteractivePrompt[], otherSessionApprovals: [] as MuseApprovalPrompt[] };
  }, [botById, bots, groupMemberReceipts, isGroupThread, musePromptsForAccount, nativeHistoryAccountId, nativeHistoryProvider, nativeHistorySessionId, rawThread?.botId, rawThread?.kind]);
  const inlineWidgetIds = useMemo(() => {
    const ids = new Set<string>();
    for (const msg of activeTurns) {
      for (const art of msg.artifacts || []) {
        if (art.kind === 'option_group' && art.widgetId) ids.add(art.widgetId);
      }
    }
    return ids;
  }, [activeTurns]);
  const inlineApprovalPrompts = useMemo(
    () => activeMusePrompts.filter((item): item is MuseApprovalPrompt => item.kind === 'approval'),
    [activeMusePrompts],
  );
  const bannerMusePrompt = useMemo(
    () => {
      let latestUserIdx = -1;
      for (let i = activeTurns.length - 1; i >= 0; i -= 1) {
        if (activeTurns[i]?.from === 'user') {
          latestUserIdx = i;
          break;
        }
      }
      return activeMusePrompts.find(item => {
        if (item.kind === 'approval') return false;
        if (item.kind === 'options' && item.widgetId && inlineWidgetIds.has(item.widgetId)) return false;
        if (item.kind === 'api_key' || item.kind === 'credentials') {
          // Historical password / API key cards already render inline in their original message bubble;
          // never resurface them as a floating bottom banner on chat entry or history refresh.
          if (item.fromHistory) return false;
          if (latestUserIdx >= 0) {
            let lastMatchIdx = -1;
            const targetUrl = item.kind === 'api_key' ? item.url : item.pageUrl;
            const histHostId = item.hostMessageId ? `muse-history:${item.hostMessageId}` : '';
            for (let i = activeTurns.length - 1; i >= 0; i -= 1) {
              const msg = activeTurns[i];
              if (!msg) continue;
              const hostMatch = Boolean(
                item.hostMessageId && (msg.id === item.hostMessageId || msg.id === histHostId),
              );
              const artMatch = (msg.artifacts || []).some(art =>
                (Boolean(item.widgetId) && art.widgetId === item.widgetId)
                || art.promptId === item.id
                || (Boolean(item.hostMessageId) && art.hostMessageId === item.hostMessageId)
                || (Boolean(targetUrl) && art.url === targetUrl),
              );
              const urlInText = Boolean(targetUrl && typeof msg.text === 'string' && msg.text.includes(targetUrl));
              if (hostMatch || artMatch || urlInText) {
                lastMatchIdx = i;
                break;
              }
            }
            if (lastMatchIdx >= 0 && lastMatchIdx < latestUserIdx) {
              return false;
            }
            if (lastMatchIdx < 0) {
              return false;
            }
          }
        }
        return true;
      }) || null;
    },
    [activeMusePrompts, activeTurns, inlineWidgetIds],
  );
  const activeMusePrompt = bannerMusePrompt;
  const openMusePrompt = adHocMusePrompt && (!musePromptModalId || adHocMusePrompt.id === musePromptModalId)
    ? adHocMusePrompt
    : musePromptModalId
      ? activeMusePrompts.find(item => item.id === musePromptModalId) || null
      : null;

  const resolveMusePromptContext = useCallback((prompt: MuseInteractivePrompt | null) => {
    if (!prompt) return { botId: undefined as string | undefined, botName: undefined as string | undefined, contextText: '', ownerThreadId: undefined as string | undefined };
    const ownerBot = isGroupThread
      ? groupMembers.find(m => m.nativeBinding?.provider === 'muse' && m.nativeBinding.accountId === prompt.accountId)
      : (rawThread?.botId ? botById(rawThread.botId) : undefined);
    const ownerThreadId = isGroupThread && ownerBot ? threadByBotIdMap.get(ownerBot.id)?.id : undefined;
    let ctx = (prompt.contextText || '').trim();
    if (!ctx) {
      const hostId = 'hostMessageId' in prompt ? String(prompt.hostMessageId || '').trim() : '';
      const widgetId = 'widgetId' in prompt ? String(prompt.widgetId || '').trim() : '';
      const histHostId = hostId ? `muse-history:${hostId}` : '';
      if (hostId || widgetId) {
        for (let i = activeTurns.length - 1; i >= 0; i -= 1) {
          const msg = activeTurns[i];
          if (!msg || !msg.text?.trim()) continue;
          const hostHit = Boolean(hostId && (msg.id === hostId || msg.id === histHostId));
          const artHit = (msg.artifacts || []).some(a =>
            (Boolean(widgetId) && a.widgetId === widgetId)
            || a.promptId === prompt.id
            || (Boolean(hostId) && a.hostMessageId === hostId),
          );
          if (hostHit || artHit) {
            ctx = msg.text.trim();
            break;
          }
        }
      }
    }
    if (!ctx && isGroupThread && ownerBot) {
      for (let i = activeTurns.length - 1; i >= 0; i -= 1) {
        const msg = activeTurns[i];
        if (msg && msg.from === ownerBot.id && msg.text?.trim()) {
          ctx = msg.text.trim();
          break;
        }
      }
    }
    const cleanCtx = ctx ? ctx.replace(/\s+/g, ' ').trim().slice(0, 280) : '';
    return {
      botId: ownerBot?.id,
      botName: ownerBot?.name,
      contextText: cleanCtx,
      ownerThreadId,
    };
  }, [activeTurns, botById, groupMembers, isGroupThread, rawThread?.botId, threadByBotIdMap]);
  const bannerPromptCtx = useMemo(() => resolveMusePromptContext(activeMusePrompt), [activeMusePrompt, resolveMusePromptContext]);
  const openPromptCtx = useMemo(() => resolveMusePromptContext(openMusePrompt), [openMusePrompt, resolveMusePromptContext]);

  const handleOpenMarkdownLink = useCallback((rawUrl: string, label?: string) => {
    const cleanUrl = unwrapMuseOutboundUrl(String(rawUrl || '').trim());
    if (!cleanUrl) return;
    const apiKeySpec = parseMuseApiKeyLinkUrl(cleanUrl);
    if (apiKeySpec && nativeHistoryAccountId) {
      const prompt: MuseInteractivePrompt = {
        kind: 'api_key',
        id: `link:${cleanUrl}`,
        accountId: nativeHistoryAccountId,
        ...(nativeHistorySessionId ? { sessionId: nativeHistorySessionId } : {}),
        title: apiKeySpec.serviceName || label || t('填写 API Key'),
        subtitle: label && label !== apiKeySpec.serviceName ? label : t('连接器'),
        provider: apiKeySpec.serviceName,
        url: apiKeySpec.url,
        ...(apiKeySpec.connectorSpec ? { connectorSpec: apiKeySpec.connectorSpec } : {}),
        ...(apiKeySpec.dynamicCredentialSpec ? { dynamicCredentialSpec: apiKeySpec.dynamicCredentialSpec } : {}),
      };
      setAdHocMusePrompt(prompt);
      setMusePromptModalId(prompt.id);
      return;
    }
    const credSpec = parseMuseCredentialLinkUrl(cleanUrl);
    if ((credSpec || cleanUrl.startsWith('password:') || cleanUrl.includes('/connect/password')) && nativeHistoryAccountId) {
      const prompt: MuseInteractivePrompt = {
        kind: 'credentials',
        id: `link:${cleanUrl}`,
        accountId: nativeHistoryAccountId,
        ...(nativeHistorySessionId ? { sessionId: nativeHistorySessionId } : {}),
        title: label || t('输入账号或密码'),
        pageUrl: credSpec?.pageUrl || cleanUrl,
        capture: credSpec?.capture || 'sign_in',
        authMethod: credSpec?.authMethod || 'login',
        ...(credSpec?.credentialId ? { credentialId: credSpec.credentialId } : {}),
        ...(credSpec?.usernameLabel ? { usernameLabel: credSpec.usernameLabel } : {}),
        ...(credSpec?.passwordLabel ? { passwordLabel: credSpec.passwordLabel } : {}),
        ...(credSpec?.verificationCodeLabel ? { verificationCodeLabel: credSpec.verificationCodeLabel } : {}),
        ...(credSpec?.captureAuthorization ? { captureAuthorization: credSpec.captureAuthorization } : {}),
      };
      setAdHocMusePrompt(prompt);
      setMusePromptModalId(prompt.id);
      return;
    }
    if (isMuseDocumentPreviewCandidate(cleanUrl)) {
      const fsMatch = /^(?:https?:\/\/[^/]+)?\/api\/session\/fileserver-read\?[^#]*\bpath=([^&#]+)/i.exec(cleanUrl);
      const unwrappedPath = fsMatch?.[1]
        ? (() => { try { return decodeURIComponent(fsMatch[1]); } catch { return fsMatch[1]; } })().replace(/^sandbox:\/\//i, '').replace(/^\/+/, '')
        : cleanUrl.replace(/^sandbox:\/\//i, '').replace(/^\/+/, '');
      const cleanBare = unwrappedPath.split(/[?#]/)[0];
      const fallbackName = cleanBare.split('/').pop() || 'document';
      const resolvedName = label && /\.[A-Za-z0-9]{1,8}$/.test(label.trim()) ? label.trim() : fallbackName;
      const isHttp = /^https?:\/\//i.test(cleanUrl);
      const isMuseGatewayPath = Boolean(fsMatch) || /^(?:sandbox:\/\/|\/?(?:workspace|home|tmp|Users)\/|\/(?:fs|media)\/raw\/)/i.test(cleanUrl);
      openArtifactItem({
        id: `link-doc:${cleanUrl}`,
        name: resolvedName,
        ...(isMuseGatewayPath || !isHttp ? { path: unwrappedPath } : { url: cleanUrl }),
        kind: /\.html?$/i.test(cleanBare) ? 'artifact' : 'file',
      });
      return;
    }
    if (nativeHistoryProvider === 'muse' && /^(?:connector|connector_scope|oauth):/i.test(cleanUrl)) {
      setMuseInitialFile(null);
      setMuseSheetTab('permissions');
      setMuseSheetOpen(true);
      return;
    }
    const hasMuseAccount = Boolean(nativeHistoryProvider === 'muse' && nativeHistoryAccountId);
    void openSmartUrl(cleanUrl, {
      hasMuseAccount,
      onOpenMuseWebView: resolvedMuseUrl => {
        if (!nativeHistoryAccountId) return;
        setConnectorAuthModal({
          accountId: nativeHistoryAccountId,
          connectorId: 'muse_link',
          name: label || 'Muse',
          url: resolvedMuseUrl,
          mode: 'web_setup',
          ...(nativeHistorySessionId ? { sessionId: nativeHistorySessionId } : {}),
        });
      },
    });
  }, [nativeHistoryAccountId, nativeHistoryProvider, nativeHistorySessionId]);

  useEffect(() => {
    if (!focused || !activeMusePrompts.length) return;
    const autoCandidate = activeMusePrompts.find(item => {
      if (seenMusePromptIdsRef.current.has(item.id)) return false;
      // Never auto-popup credentials / API key modals unexpectedly while browsing chats;
      // users can tap the inline card or banner when they actually want to enter credentials.
      if (item.kind === 'approval') return Boolean(item.credentialSelectionRequired);
      return false;
    });
    if (autoCandidate) {
      seenMusePromptIdsRef.current.add(autoCandidate.id);
      setMusePromptModalId(autoCandidate.id);
    }
  }, [activeMusePrompts, focused]);

  useEffect(() => {
    if (!focused || nativeHistoryProvider !== 'muse' || !nativeHistoryAccountId || typeof refreshMusePrompts !== 'function') return;
    const triggerRefresh = (minGapMs: number) => {
      const now = Date.now();
      if (now - lastApprovalRefreshAtRef.current < minGapMs) return;
      lastApprovalRefreshAtRef.current = now;
      void refreshMusePrompts(nativeHistoryAccountId).catch(() => undefined);
    };
    triggerRefresh(0);
    const sub = AppState.addEventListener?.('change', state => {
      if (state === 'active') triggerRefresh(1000);
    });
    return () => sub?.remove?.();
  }, [focused, nativeHistoryAccountId, nativeHistoryProvider, refreshMusePrompts, threadId]);

  const hasPendingMuseApprovals = inlineApprovalPrompts.length > 0 || otherSessionApprovals.length > 0;
  useEffect(() => {
    if (!focused || nativeHistoryProvider !== 'muse' || !nativeHistoryAccountId || typeof refreshMusePrompts !== 'function') return;
    const statusHint = String(thread?.tool || '');
    const activeWork = Boolean(thread?.typing) || hasPendingMuseApprovals || /审核|审批|approval|needs_approval/i.test(statusHint);
    if (!activeWork) return;
    const triggerRefresh = () => {
      const now = Date.now();
      if (now - lastApprovalRefreshAtRef.current < 2500) return;
      lastApprovalRefreshAtRef.current = now;
      void refreshMusePrompts(nativeHistoryAccountId).catch(() => undefined);
    };
    triggerRefresh();
    const timer = setInterval(triggerRefresh, 3500);
    return () => clearInterval(timer);
  }, [focused, hasPendingMuseApprovals, nativeHistoryAccountId, nativeHistoryProvider, refreshMusePrompts, thread?.tool, thread?.typing]);

  useEffect(() => {
    if (!focused || !isGroupThread || typeof refreshMusePrompts !== 'function') return;
    const activeGroupMuseAccounts = Array.from(new Set(
      groupMembers
        .filter(m => {
          const acc = m.nativeBinding?.provider === 'muse' ? m.nativeBinding.accountId : '';
          if (!acc) return false;
          const hasGroupSession = Boolean(rawThread?.nativeGroupMuseSessions?.[m.id]);
          const isWorking = groupMemberReceipts.some(r => r.memberId === m.id && (r.state === 'working' || r.state === 'received'));
          return hasGroupSession || isWorking;
        })
        .map(m => m.nativeBinding!.accountId),
    ));
    if (!activeGroupMuseAccounts.length) return;
    const shouldPoll = inlineApprovalPrompts.length > 0 || groupMemberReceipts.some(r => r.state === 'working' || r.state === 'received');
    if (!shouldPoll) return;
    const triggerRefresh = () => {
      const now = Date.now();
      if (now - lastGroupApprovalRefreshAtRef.current < 4000) return;
      lastGroupApprovalRefreshAtRef.current = now;
      for (const acc of activeGroupMuseAccounts) {
        void refreshMusePrompts(acc).catch(() => undefined);
      }
    };
    triggerRefresh();
    const timer = setInterval(triggerRefresh, 4500);
    return () => clearInterval(timer);
  }, [focused, groupMemberReceipts, groupMembers, inlineApprovalPrompts.length, isGroupThread, rawThread?.nativeGroupMuseSessions, refreshMusePrompts]);

  useEffect(() => {
    const count = activeTurns.length;
    const prev = prevTurnCountForApprovalsRef.current;
    prevTurnCountForApprovalsRef.current = count;
    if (!focused || nativeHistoryProvider !== 'muse' || !nativeHistoryAccountId || typeof refreshMusePrompts !== 'function') return;
    if (count > prev && count > 0) {
      const now = Date.now();
      if (now - lastApprovalRefreshAtRef.current < 1500) return;
      lastApprovalRefreshAtRef.current = now;
      void refreshMusePrompts(nativeHistoryAccountId).catch(() => undefined);
    }
  }, [activeTurns.length, focused, nativeHistoryAccountId, nativeHistoryProvider, refreshMusePrompts]);

  useEffect(() => {
    const typingNow = Boolean(thread?.typing);
    if (prevTypingRef.current && !typingNow && focused && !activeCall) {
      playReceiveFeedback();
    }
    prevTypingRef.current = typingNow;
  }, [thread?.typing, focused, activeCall]);

  useEffect(() => {
    const known = knownMessageIdsRef.current;
    if (!known) return;
    for (const item of activeTurns) known.add(item.id);
  }, [activeTurns]);

  useEffect(() => {
    const prev = prevCallSummaryStateRef.current;
    if (prev.threadId !== threadId) {
      prevCallSummaryStateRef.current = { threadId, count: callSummaries.length };
      return;
    }
    if (callSummaries.length > prev.count) {
      prevCallSummaryStateRef.current = { threadId, count: callSummaries.length };
      nearBottomRef.current = true;
      setTimeout(() => {
        scroll.current?.scrollToEnd({ animated: true });
      }, 60);
      return;
    }
    prevCallSummaryStateRef.current = { threadId, count: callSummaries.length };
  }, [threadId, callSummaries.length]);

  if (!thread) {
    return (
      <View style={[styles.root, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
        <ThemeBackdrop />
        <View style={styles.nav} testID="chat-header">
          <Pressable style={styles.navIcon} onPress={() => navigation.goBack()} accessibilityLabel={t("返回")}>
            <BackIcon size={17} color={C.text} />
          </Pressable>
          <View style={styles.navCenter}>
            <View style={styles.chatId}>
              <Text style={styles.chatName} numberOfLines={1}>{t("此会话已不存在")}</Text>
            </View>
          </View>
          <View style={styles.navPlaceholder} />
        </View>
        <Text style={styles.missing}>{t("此会话已删除，可返回会话列表查看其他会话。")}</Text>
      </View>
    );
  }

  const bot = botById(thread.botId);
  const tapbacks = chatPreferences[thread.botId]?.tapbacks !== false;
  const faces = thread.kind === 'group' ? resolveGroupAvatarMembers(thread, bots, botById) : [];
  const turns = messages[thread.id] ?? [];
  const meta = CHAT_EVENTS[thread.id];
  const isGroup = thread.kind === 'group';
  const isCodexBot = Boolean(!isGroup && bot?.capabilities?.includes('codex-supervisor'));
  const nativeBinding = !isGroup ? bot?.nativeBinding : undefined;
  const lastTurn = turns.length > 0 ? turns[turns.length - 1] : undefined;
  const showAuthCheckpoint = Boolean(
    nativeBinding &&
    lastTurn &&
    lastTurn.from !== 'user' &&
    !lastTurn.notice &&
    lastTurn.failed &&
    isNativeAuthFailure(lastTurn.text),
  );
  const isMuseVmAccessIssue = Boolean(
    nativeBinding?.provider === 'muse' &&
    lastTurn &&
    isMuseVmAccessFailure(lastTurn.text),
  );
  const lastUserMessage = (() => {
    for (let i = turns.length - 1; i >= 0; i--) {
      if (turns[i].from === 'user' && turns[i].text.trim()) return turns[i];
    }
    return undefined;
  })();
  const lastUserPrompt = lastUserMessage?.text.trim() || '';
  const retryPayloadFor = (userMsg: Message | undefined, failedMsg?: Message): Outgoing | null => {
    const text = userMsg?.text.trim() || '';
    if (!text) return null;
    return {
      text,
      ...(userMsg?.kind && userMsg.kind !== 'text' ? { kind: userMsg.kind } : {}),
      ...(userMsg?.attachment ? { attachment: userMsg.attachment } : {}),
      ...(userMsg?.duration ? { duration: userMsg.duration } : {}),
      retryMessageId: userMsg?.id,
      ...(failedMsg?.failed ? { retryFailedMessageId: failedMsg.id } : {}),
    };
  };
  const sameAccountCueCount = nativeBinding?.provider === 'cue'
    ? bots.filter(item => item.nativeBinding?.provider === 'cue' && item.nativeBinding.accountId === nativeBinding.accountId).length
    : 0;
  const isMuseBot = !isGroup && nativeBinding?.provider === 'muse' && Boolean(nativeBinding.accountId);
  const isCueBot = !isGroup && nativeBinding?.provider === 'cue' && Boolean(nativeBinding.accountId);
  const headerBadge = nativeBinding?.provider === 'cue'
    ? { kind: 'cue' as const, label: nativeBinding.isPrimary && sameAccountCueCount > 1 ? t('Cue · 主') : 'Cue' }
    : nativeBinding?.provider === 'muse'
      ? { kind: 'muse' as const, label: 'Muse' }
      : bot?.capabilities?.includes('codex-supervisor')
        ? { kind: 'codex' as const, label: 'Codex' }
        : bot?.permissions?.coordinator
          ? { kind: 'hermes' as const, label: t('总协调') }
          : null;
  const starterPrompts = bot?.capabilities?.includes('codex-supervisor')
    ? [t('查看当前监督进度'), t('总结最近一次改动')]
    : nativeBinding
      ? [t('帮我整理今天的工作重点'), t('调研一个主题并输出结构化结论'), t('帮我审阅一段文案或代码')]
      : [t('帮我拆解今天最重要的 3 件事'), t('针对一个想法做利弊分析'), t('总结最近的工作进展')];
  // In a group, each agent's newest message keeps a live face; older ones stay
  // still so a long history does not redraw dozens of faces every frame.
  const liveFaces = new Set<string>();
  if (isGroup) {
    const seen = new Set<string>();
    for (let index = turns.length - 1; index >= 0; index--) {
      const turn = turns[index];
      if (turn.from === 'user' || turn.notice || seen.has(turn.from)) continue;
      seen.add(turn.from);
      liveFaces.add(turn.id);
    }
  }

  if (knownMessageIdsRef.current === null) {
    knownMessageIdsRef.current = new Set(turns.map(item => item.id));
  }

  function pinToBottom(animated: boolean) {
    nearBottomRef.current = true;
    if (showScrollDownRef.current) {
      showScrollDownRef.current = false;
      setShowScrollDown(false);
    }
    programmaticScrollUntilRef.current = Date.now() + (animated ? 480 : 180);
    scroll.current?.scrollToEnd({ animated });
  }

  function schedulePinToBottom() {
    if (!nearBottomRef.current || userDraggingRef.current) return;
    if (typeof requestAnimationFrame === 'function') {
      if (scrollRafRef.current !== null) return;
      scrollRafRef.current = requestAnimationFrame(() => {
        scrollRafRef.current = null;
        if (nearBottomRef.current && !userDraggingRef.current) {
          pinToBottom(false);
        }
      });
    } else {
      pinToBottom(false);
    }
  }

  function delivery(payload: Outgoing) {
    pinToBottom(false);
    if (!activeCall) playSendFeedback();
    if (isMuseBot && nativeBinding?.accountId) {
      const optionIds = activeMusePrompts.filter(item => item.kind === 'options').map(item => item.id);
      if (optionIds.length) {
        for (const id of optionIds) {
          dismissMusePrompt?.(nativeBinding.accountId, id);
        }
        if (musePromptModalId && optionIds.includes(musePromptModalId)) {
          setMusePromptModalId(null);
        }
      }
    }
    send(threadId, payload);
    setTimeout(() => pinToBottom(true), 40);
  }

  function handleScroll(event: NativeSyntheticEvent<NativeScrollEvent>) {
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    scrollMetricsRef.current = {
      offsetY: contentOffset.y,
      contentHeight: contentSize.height,
      layoutHeight: layoutMeasurement.height,
    };
    const isProgrammatic = Date.now() < programmaticScrollUntilRef.current;
    const decision = computeChatScrollBottomState(scrollMetricsRef.current, {
      prevShowScrollDown: showScrollDownRef.current,
      isProgrammaticScroll: isProgrammatic,
      isUserDragging: userDraggingRef.current,
    });
    nearBottomRef.current = decision.nearBottom;
    if (decision.showScrollDown !== showScrollDownRef.current) {
      showScrollDownRef.current = decision.showScrollDown;
      setShowScrollDown(decision.showScrollDown);
    }
  }

  function jumpToBottom() {
    void Haptics.selectionAsync().catch(() => undefined);
    pinToBottom(true);
  }

  async function onPullRefresh() {
    if (refreshing || !thread) return;
    setRefreshing(true);
    void Haptics.selectionAsync?.().catch(() => undefined);
    try {
      if (nativeBinding && (nativeBinding.provider === 'muse' || nativeBinding.provider === 'cue')) {
        await loadNativeHistory(threadId).catch(() => undefined);
      } else {
        await Promise.all([
          typeof refreshThreadMessages === 'function' ? refreshThreadMessages(threadId).catch(() => undefined) : Promise.resolve(),
          typeof refresh === 'function' ? refresh().catch(() => undefined) : Promise.resolve(),
          typeof loadTodos === 'function' ? loadTodos(threadId).catch(() => undefined) : Promise.resolve(),
        ]);
      }
    } finally {
      setRefreshing(false);
    }
  }

  function openArtifactItem(art: MessageArtifact) {
    void Haptics.selectionAsync?.().catch(() => undefined);
    const docAccountId = nativeBinding?.accountId || nativeHistoryAccountId || '';
    if (art.kind === 'html' && art.htmlContent) {
      setHtmlPreview({ title: art.name || t('交互页面'), html: art.htmlContent });
      return;
    }
    if (isMuseBot && docAccountId && art.path && /\.html?$/i.test(art.path)) {
      void readMuseWorkspaceFile(docAccountId, art.path)
        .then(res => {
          if (res.text && res.text.trim()) {
            setHtmlPreview({ title: art.name || res.name || t('交互页面'), html: res.text });
          } else {
            setMuseInitialFile(art);
            setMuseSheetTab('artifacts');
            setMuseSheetOpen(true);
          }
        })
        .catch(() => {
          setMuseInitialFile(art);
          setMuseSheetTab('artifacts');
          setMuseSheetOpen(true);
        });
      return;
    }
    if (art.kind === 'image') {
      if (art.url && !art.url.startsWith('workspace')) {
        setPreviewImage({ url: art.url, title: art.name });
        return;
      }
      if (art.dataBase64) {
        setPreviewImage({ url: `data:${art.mimeType || 'image/png'};base64,${art.dataBase64}`, title: art.name });
        return;
      }
      if (isMuseBot && docAccountId && art.path) {
        void readMuseWorkspaceFile(docAccountId, art.path)
          .then(res => {
            if (res.dataBase64) {
              setPreviewImage({ url: `data:${res.mimeType || 'image/png'};base64,${res.dataBase64}`, title: res.name });
            } else {
              setMuseInitialFile(art);
              setMuseSheetTab('artifacts');
              setMuseSheetOpen(true);
            }
          })
          .catch(() => {
            setMuseInitialFile(art);
            setMuseSheetTab('artifacts');
            setMuseSheetOpen(true);
          });
        return;
      }
    }

    const sourceTarget = art.path || art.url || '';
    const extTarget = (art.path || art.name || art.url || '').split(/[?#]/)[0];
    const dotPos = extTarget.lastIndexOf('.');
    const extBadge = dotPos > 0 ? extTarget.slice(dotPos + 1).toUpperCase().slice(0, 5) : undefined;
    const isTextDoc = isMuseTextPreviewableFile(art.path || art.name, art.mimeType);

    if (isTextDoc && sourceTarget) {
      const inlineText = typeof art.subtitle === 'string' && art.subtitle.trim() ? art.subtitle : undefined;
      setDocPreview({
        title: art.name || t('文档预览'),
        path: art.path,
        url: art.url,
        extBadge,
        loading: true,
        text: inlineText,
      });
      if (docAccountId && art.path) {
        void readMuseWorkspaceFile(docAccountId, art.path)
          .then(async res => {
            if (res.text !== undefined) {
              setDocPreview(curr => curr ? { ...curr, loading: false, text: res.text } : curr);
              return;
            }
            const cached = await fetchMuseChatDocumentFile(docAccountId, art.url || art.path!, art.name, art.mimeType).catch(() => null);
            const b64 = cached?.localUri ? await readMuseChatDocumentBase64(cached.localUri).catch(() => null) : null;
            const fallbackText = b64 !== null ? decodeBase64ToUtf8(b64) : undefined;
            setDocPreview(curr => curr ? {
              ...curr,
              loading: false,
              text: fallbackText !== undefined ? fallbackText : curr.text,
              ...(cached?.localUri ? { localUri: cached.localUri } : {}),
              ...(fallbackText === undefined && !curr.text && !cached?.localUri ? { error: t('无法读取文件内容。') } : {}),
            } : curr);
          })
          .catch(async err => {
            const cached = await fetchMuseChatDocumentFile(docAccountId, art.url || art.path!, art.name, art.mimeType).catch(() => null);
            const b64 = cached?.localUri ? await readMuseChatDocumentBase64(cached.localUri).catch(() => null) : null;
            const fallbackText = b64 !== null ? decodeBase64ToUtf8(b64) : undefined;
            setDocPreview(curr => curr ? {
              ...curr,
              loading: false,
              ...(fallbackText !== undefined ? { text: fallbackText } : {}),
              ...(cached?.localUri ? { localUri: cached.localUri } : {}),
              ...(fallbackText !== undefined || curr.text || cached?.localUri ? {} : { error: err instanceof Error ? err.message : t('无法读取文件内容。') }),
            } : curr);
          });
      } else if (art.url && /^https?:\/\//i.test(art.url)) {
        void fetch(art.url)
          .then(r => r.text())
          .then(txt => {
            setDocPreview(curr => curr ? { ...curr, loading: false, text: txt } : curr);
          })
          .catch(err => {
            setDocPreview(curr => curr ? {
              ...curr,
              loading: false,
              ...(curr.text ? {} : { error: err instanceof Error ? err.message : t('无法读取文件内容。') }),
            } : curr);
          });
      } else {
        setDocPreview(curr => curr ? { ...curr, loading: false } : curr);
      }
      return;
    }

    if (sourceTarget && (docAccountId || /^https?:\/\//i.test(sourceTarget))) {
      const docTitle = art.name || t('文档预览');
      const resolvedBadge = (!extBadge || extBadge === 'FILE' || extBadge === 'DOC')
        ? inferDocumentExtBadge(art)
        : extBadge;
      setDocLoadingTitle(null);
      setDocPreview({
        title: docTitle,
        path: art.path,
        url: art.url,
        extBadge: resolvedBadge,
        loading: true,
      });
      void fetchMuseDocWithHints(docAccountId, sourceTarget, art.name, art.mimeType)
        .then(cached => {
          if (cached?.localUri) {
            setDocPreview(curr => curr ? {
              ...curr,
              loading: false,
              localUri: cached.localUri,
              extBadge: curr.extBadge === 'FILE' ? inferDocumentExtBadge({ ...art, mimeType: cached.mimeType || art.mimeType }) : curr.extBadge,
            } : {
              title: docTitle,
              path: art.path,
              url: art.url,
              extBadge: resolvedBadge,
              loading: false,
              localUri: cached.localUri,
            });
            return;
          }
          setDocPreview({
            title: docTitle,
            path: art.path,
            url: art.url,
            extBadge: resolvedBadge,
            loading: false,
            error: t('无法下载或打开该文件，请检查网络或代理后重试。'),
          });
        })
        .catch(err => {
          setDocPreview({
            title: docTitle,
            path: art.path,
            url: art.url,
            extBadge: resolvedBadge,
            loading: false,
            error: err instanceof Error ? err.message : t('无法读取文件内容。'),
          });
        });
      return;
    }

    if (isMuseBot) {
      setMuseInitialFile(art);
      setMuseSheetTab('artifacts');
      setMuseSheetOpen(true);
    }
  }

  function renderMessage(message: Message, index: number) {
    const prevMessage = index > 0 ? turns[index - 1] : undefined;
    const nextMessage = index < turns.length - 1 ? turns[index + 1] : undefined;
    const showDivider = Boolean(
      message.createdAt &&
      (!prevMessage?.createdAt || message.createdAt - prevMessage.createdAt >= 15 * 60_000),
    );
    const nextShowsDivider = Boolean(
      nextMessage?.createdAt &&
      (!message.createdAt || nextMessage.createdAt - message.createdAt >= 15 * 60_000),
    );
    const dividerEl = showDivider && message.createdAt ? (
      <Text style={styles.timeDivider}>{formatMessageDivider(message.createdAt)}</Text>
    ) : null;

    if (message.notice) return <View key={message.id}>
      {dividerEl}
      <View testID="group-notice" style={styles.notice}>
        <Text style={[styles.noticeText, message.failed && { color: C.red }]}>
          {message.noticeKind === 'silent' ? t('{0} 未发言', { 0: botById(message.from)?.name || t('智能体') }) : message.text}
        </Text>
      </View>
    </View>;
    const mine = message.from === 'user';
    const rawCallMarker = isRawMuseCallMarkerText(message.text);
    const matchedLocalCallSummary = hasMatchingVoiceCallSummary(
      callSummaries,
      message.createdAt,
      index >= turns.length - 3,
    );
    const isSuppressedCallStatusArtifact = (art: MessageArtifact): boolean => {
      if (art.kind !== 'rich_card') return false;
      const data = art.cardData || {};
      const originKind = String(data.originWidgetKind || '').trim();
      const isCallStatus = art.cardType === 'call_status'
        || /^(?:end_call|call_end|call_ended|voice_call_end|call_in|start_call)$/i.test(originKind)
        || /^(?:end_call|call_end|call_ended|voice_call_end|call_in|call\s+in|start_call)$/i.test(String(art.name || '').trim());
      if (!isCallStatus) return false;
      const isStarted = data.status === 'started'
        || /^(?:call_in|call\s+in|start_call)$/i.test(originKind)
        || /^(?:call_in|call\s+in|start_call|语音通话已接通|已开启语音通话)$/i.test(String(art.name || '').trim());
      const rawExtra = String(data.summary || data.duration || '').trim();
      const meaningfulExtra = rawExtra
        && !/^(?:end_call|call_end|call_ended|call_in|call\s+in|start_call|语音通话已结束|语音通话已接通|已开启语音通话)$/i.test(rawExtra);
      if (isStarted && !meaningfulExtra) return true;
      return matchedLocalCallSummary;
    };
    const visibleArtifacts = (message.artifacts || []).filter(art => !isSuppressedCallStatusArtifact(art));
    const hasAnyArtifacts = visibleArtifacts.length > 0;
    const hadSuppressedCallArtifacts = (message.artifacts?.length ?? 0) > visibleArtifacts.length;
    const coveredByCallSummary = !hasAnyArtifacts
      && message.kind !== 'attachment'
      && message.kind !== 'voice'
      && !(!mine && message.failed)
      && isMessageCoveredByVoiceCallSummary(callSummaries, message);
    if (
      (rawCallMarker || coveredByCallSummary || (hadSuppressedCallArtifacts && !message.text.trim()))
      && !hasAnyArtifacts
      && message.kind !== 'attachment'
      && message.kind !== 'voice'
      && !(!mine && message.failed)
    ) {
      return null;
    }
    const author = mine ? null : groupMemberMap.get(message.from) || botById(message.from);
    const failed = !mine && message.failed;
    const bubbleTheme = resolveBubbleTheme(
      bubbleStyle,
      { C, INK, T, atmosphere },
      scheme,
    );
    const activeSurface = mine ? bubbleTheme.user : bubbleTheme.bot;
    const usePlainBotTextColor = !mine && !failed && chatDisplayPrefs.chatLayoutMode === 'plain' && message.kind !== 'voice';
    const ink = mine
      ? [styles.bubbleUserText, { color: bubbleTheme.user.textColor }]
      : failed
        ? styles.bubbleFailedText
        : usePlainBotTextColor
          ? [styles.bubbleBotText, { color: C.text }]
          : [styles.bubbleBotText, { color: bubbleTheme.bot.textColor }];
    const userIconColor = bubbleTheme.user.textColor;
    const userSubStyle = [styles.onPaperQuiet, { color: bubbleTheme.user.mutedTextColor }];
    const NativeImage = Image;
    const attachmentIsImage = Boolean(
      message.kind === 'attachment' &&
      message.attachment?.uri &&
      isImageAttachment(message.attachment) &&
      NativeImage,
    );
    const handoffTargets = !mine && !failed && !isGroup && message.text.includes('@')
      ? bots.filter(candidate =>
          candidate.id !== thread?.botId &&
          candidate.name &&
          message.text.includes(`@${candidate.name}`),
        ).slice(0, 3)
      : [];
    const CLUSTER_GAP_MS = 5 * 60_000;
    const withinCluster = (earlier?: Message, later?: Message) => {
      if (!earlier || !later || earlier.notice || later.notice) return false;
      if (earlier.from !== later.from) return false;
      if (earlier.createdAt && later.createdAt && later.createdAt - earlier.createdAt >= CLUSTER_GAP_MS) {
        return false;
      }
      return true;
    };
    const samePrev = !showDivider && withinCluster(prevMessage, message);
    const sameNext =
      !nextShowsDivider &&
      withinCluster(message, nextMessage) &&
      !(message.reaction && tapbacks) &&
      !(message.artifacts && message.artifacts.length > 0) &&
      handoffTargets.length === 0;

    const isFreshBubble = Boolean(knownMessageIdsRef.current && !knownMessageIdsRef.current.has(message.id));
    const mediaArtifacts = visibleArtifacts.filter(art => art.kind === 'image' || art.kind === 'audio' || art.kind === 'video');
    const imageOptionArtifacts = mediaArtifacts.filter(
      art => art.kind === 'image' && Boolean(art.widgetId) && art.optionIndex !== undefined,
    );
    const regularMediaArtifacts = mediaArtifacts.filter(
      art => !(art.kind === 'image' && Boolean(art.widgetId) && art.optionIndex !== undefined),
    );
    const htmlArtifacts = visibleArtifacts.filter(art => art.kind === 'html');
    const richCardArtifacts = visibleArtifacts.filter(art => art.kind === 'rich_card');
    const actionCardArtifacts = visibleArtifacts.filter(art => art.kind === 'action_card');
    const optionGroupArtifacts = visibleArtifacts.filter(art => art.kind === 'option_group' && art.options && art.options.length > 0);
    const inlineBubbleOptions = optionGroupArtifacts.filter(art => art.buttonStyle !== 'voice_circles');
    const standaloneOptionCards = optionGroupArtifacts.filter(art => art.buttonStyle === 'voice_circles');
    const chipArtifacts = visibleArtifacts.filter(art => (
      art.kind !== 'image' &&
      art.kind !== 'audio' &&
      art.kind !== 'video' &&
      art.kind !== 'html' &&
      art.kind !== 'rich_card' &&
      art.kind !== 'action_card' &&
      art.kind !== 'option_group' &&
      art.kind !== 'widget'
    ));
    const docCardArtifacts = chipArtifacts.filter(art => art.kind === 'artifact' || art.kind === 'file');
    const otherChipArtifacts = chipArtifacts.filter(art => art.kind !== 'artifact' && art.kind !== 'file');
    const hasWideCards = !mine && (
      regularMediaArtifacts.length > 0
      || imageOptionArtifacts.length > 0
      || htmlArtifacts.length > 0
      || richCardArtifacts.length > 0
      || actionCardArtifacts.length > 0
      || optionGroupArtifacts.length > 0
      || docCardArtifacts.length > 0
    );
    const showBubbleFrame = Boolean(
      failed
      || message.kind === 'attachment'
      || message.kind === 'voice'
      || (!rawCallMarker && (
        (regularMediaArtifacts.length === 0 && imageOptionArtifacts.length === 0 && htmlArtifacts.length === 0 && richCardArtifacts.length === 0 && actionCardArtifacts.length === 0 && optionGroupArtifacts.length === 0 && docCardArtifacts.length === 0)
        || message.text.trim().length > 0
      )),
    );

    const openActionCard = (art: MessageArtifact) => {
      void Haptics.selectionAsync?.().catch(() => undefined);
      if (art.promptId) {
        const matched = activeMusePrompts.find(item => item.id === art.promptId);
        if (matched) {
          setAdHocMusePrompt(null);
          setMusePromptModalId(matched.id);
          return;
        }
      }
      const cardAccountId = nativeBinding?.accountId || nativeHistoryAccountId || '';
      const cardSessionId = nativeBinding?.sessionId || nativeHistorySessionId;
      const openInAppMuseAuth = (targetUrl: string, connectorIdHint?: string, mode: 'oauth' | 'web_setup' = 'oauth') => {
        const resolvedUrl = targetUrl.startsWith('/') ? `https://muse.ai${targetUrl}` : targetUrl;
        setConnectorAuthModal({
          accountId: cardAccountId,
          connectorId: connectorIdHint || art.connectorId || art.provider || art.id,
          name: art.name || art.provider || 'Muse',
          url: resolvedUrl,
          mode,
          ...(cardSessionId ? { sessionId: cardSessionId } : {}),
        });
      };
      const spec = art.url ? parseMuseApiKeyLinkUrl(art.url) : null;
      if (cardAccountId && (spec || art.actionType === 'api_key' || art.actionType === 'api_key_auth')) {
        const prompt: MuseInteractivePrompt = {
          kind: 'api_key',
          id: art.promptId || art.id,
          accountId: cardAccountId,
          ...(cardSessionId ? { sessionId: cardSessionId } : {}),
          ...(art.widgetId ? { widgetId: art.widgetId } : {}),
          ...(art.hostMessageId ? { hostMessageId: art.hostMessageId } : {}),
          ...(art.connectorId ? { connectorId: art.connectorId } : {}),
          ...(art.actionLabel ? { actionLabel: art.actionLabel } : {}),
          title: art.name || spec?.serviceName || art.provider || t('填写 API Key'),
          ...(art.subtitle ? { subtitle: art.subtitle } : {}),
          provider: spec?.serviceName || art.provider || art.connectorId || art.name || 'api_key',
          ...(art.url ? { url: art.url } : {}),
          ...(spec?.connectorSpec ? { connectorSpec: spec.connectorSpec } : {}),
          ...(spec?.dynamicCredentialSpec ? { dynamicCredentialSpec: spec.dynamicCredentialSpec } : {}),
        };
        setAdHocMusePrompt(prompt);
        setMusePromptModalId(prompt.id);
        return;
      }
      const credSpec = art.url ? parseMuseCredentialLinkUrl(art.url) : null;
      const isSecureStoreCard = art.actionType === 'credentials_vault'
        || Boolean(credSpec)
        || /^secure store$/i.test(String(art.name || '').trim());
      if (cardAccountId && isSecureStoreCard) {
        const subHostMatch = /^sign in to\s+([^\s]+)$/i.exec(String(art.subtitle || '').trim());
        const fallbackPageUrl = subHostMatch?.[1]
          ? (/^https?:\/\//i.test(subHostMatch[1]) ? subHostMatch[1] : `https://${subHostMatch[1]}`)
          : (art.url || '');
        const prompt: MuseInteractivePrompt = {
          kind: 'credentials',
          id: art.promptId || art.id,
          accountId: cardAccountId,
          ...(cardSessionId ? { sessionId: cardSessionId } : {}),
          ...(art.widgetId ? { widgetId: art.widgetId } : {}),
          ...(art.hostMessageId ? { hostMessageId: art.hostMessageId } : {}),
          title: art.name || t('输入账号或密码'),
          ...(art.subtitle ? { subtitle: art.subtitle } : {}),
          pageUrl: credSpec?.pageUrl || fallbackPageUrl,
          capture: credSpec?.capture || 'sign_in',
          authMethod: credSpec?.authMethod || 'login',
          ...(credSpec?.credentialId ? { credentialId: credSpec.credentialId } : {}),
          ...(credSpec?.usernameLabel ? { usernameLabel: credSpec.usernameLabel } : {}),
          ...(credSpec?.passwordLabel ? { passwordLabel: credSpec.passwordLabel } : {}),
          ...(credSpec?.verificationCodeLabel ? { verificationCodeLabel: credSpec.verificationCodeLabel } : {}),
          ...(credSpec?.captureAuthorization ? { captureAuthorization: credSpec.captureAuthorization } : {}),
        };
        setAdHocMusePrompt(prompt);
        setMusePromptModalId(prompt.id);
        return;
      }
      if (cardAccountId && art.connectorId) {
        void getMuseConnectorConnectInfo(cardAccountId, art.connectorId, cardSessionId)
          .then(info => {
            const infoApiSpec = info.url ? parseMuseApiKeyLinkUrl(info.url) : null;
            const infoCredSpec = info.url ? parseMuseCredentialLinkUrl(info.url) : null;
            if (info.type === 'api_key' || infoApiSpec) {
              const prompt: MuseInteractivePrompt = {
                kind: 'api_key',
                id: art.promptId || art.id,
                accountId: cardAccountId,
                ...(cardSessionId ? { sessionId: cardSessionId } : {}),
                ...(art.widgetId ? { widgetId: art.widgetId } : {}),
                ...(art.hostMessageId ? { hostMessageId: art.hostMessageId } : {}),
                connectorId: art.connectorId,
                title: art.name || infoApiSpec?.serviceName || info.provider || t('填写 API Key'),
                ...(art.subtitle ? { subtitle: art.subtitle } : {}),
                provider: infoApiSpec?.serviceName || info.provider || art.connectorId || 'api_key',
                ...(info.url || art.url ? { url: info.url || art.url } : {}),
                ...(infoApiSpec?.connectorSpec ? { connectorSpec: infoApiSpec.connectorSpec } : {}),
                ...(infoApiSpec?.dynamicCredentialSpec ? { dynamicCredentialSpec: infoApiSpec.dynamicCredentialSpec } : {}),
              };
              setAdHocMusePrompt(prompt);
              setMusePromptModalId(prompt.id);
            } else if (info.type === 'username_password' || infoCredSpec) {
              const prompt: MuseInteractivePrompt = {
                kind: 'credentials',
                id: art.promptId || art.id,
                accountId: cardAccountId,
                ...(cardSessionId ? { sessionId: cardSessionId } : {}),
                ...(art.widgetId ? { widgetId: art.widgetId } : {}),
                ...(art.hostMessageId ? { hostMessageId: art.hostMessageId } : {}),
                title: art.name || t('输入账号或密码'),
                ...(art.subtitle ? { subtitle: art.subtitle } : {}),
                pageUrl: infoCredSpec?.pageUrl || info.url || art.url || '',
                capture: infoCredSpec?.capture || 'sign_in',
                authMethod: infoCredSpec?.authMethod || 'login',
              };
              setAdHocMusePrompt(prompt);
              setMusePromptModalId(prompt.id);
            } else if (info.type === 'consent_only' && art.connectorId) {
              void connectMuseConnectorConsent(cardAccountId, art.connectorId, cardSessionId)
                .then(() => { if (isMuseBot) void loadNativeHistory(threadId).catch(() => undefined); })
                .catch(() => {
                  const targetUrl = String(info.url || art.url || '').trim();
                  if (targetUrl) openInAppMuseAuth(targetUrl, art.connectorId, 'web_setup');
                });
            } else if (info.type === 'meta_business' && art.connectorId) {
              void connectMuseConnectorDirect(cardAccountId, art.connectorId, cardSessionId)
                .then(() => { if (isMuseBot) void loadNativeHistory(threadId).catch(() => undefined); })
                .catch(() => {
                  const targetUrl = String(info.url || art.url || '').trim();
                  if (targetUrl) openInAppMuseAuth(targetUrl, art.connectorId, 'web_setup');
                });
            } else if (
              (info.type === 'none' || info.type === 'web_setup')
              && (/^(?:custom\.|axonhub\b)/i.test(art.connectorId || '') || /axonhub|api.?key/i.test(`${art.name} ${art.subtitle || ''}`))
            ) {
              const prompt: MuseInteractivePrompt = {
                kind: 'api_key',
                id: art.promptId || art.id,
                accountId: cardAccountId,
                ...(cardSessionId ? { sessionId: cardSessionId } : {}),
                ...(art.widgetId ? { widgetId: art.widgetId } : {}),
                ...(art.hostMessageId ? { hostMessageId: art.hostMessageId } : {}),
                connectorId: art.connectorId,
                title: art.name || info.provider || t('填写 API Key'),
                ...(art.subtitle ? { subtitle: art.subtitle } : {}),
                provider: info.provider || art.connectorId || art.name || 'api_key',
                ...(art.url ? { url: art.url } : {}),
              };
              setAdHocMusePrompt(prompt);
              setMusePromptModalId(prompt.id);
            } else if (info.url || art.url) {
              const targetUrl = String(info.url || art.url || '').trim();
              openInAppMuseAuth(targetUrl, art.connectorId, info.type === 'web_setup' ? 'web_setup' : 'oauth');
            } else if (isMuseBot) {
              setMuseInitialFile(null);
              setMuseSheetTab('permissions');
              setMuseSheetOpen(true);
            }
          })
          .catch(() => {
            if (cardAccountId && art.actionType === 'traveler_profile' && art.url) {
        openInAppMuseAuth(art.url, art.connectorId || 'traveler_profile', 'web_setup');
        return;
      }
      if (art.url) {
              openInAppMuseAuth(art.url, art.connectorId, 'web_setup');
              return;
            }
            if (isMuseBot) {
              setMuseInitialFile(null);
              setMuseSheetTab('permissions');
              setMuseSheetOpen(true);
            }
          });
        return;
      }
      if (cardAccountId && art.actionType === 'traveler_profile' && art.url) {
        openInAppMuseAuth(art.url, art.connectorId || 'traveler_profile', 'web_setup');
        return;
      }
      if (art.url) {
        void openSmartUrl(art.url, {
          hasMuseAccount: Boolean(cardAccountId),
          isOAuthFlow: Boolean(art.connectorId),
          onOpenMuseWebView: resolvedUrl => {
            openInAppMuseAuth(resolvedUrl, art.connectorId, 'web_setup');
          },
        });
        return;
      }
      if (isMuseBot) {
        setMuseInitialFile(null);
        setMuseSheetTab('permissions');
        setMuseSheetOpen(true);
      }
    };

    const handleBubbleLongPress = () => {
      if (Haptics.impactAsync && Haptics.ImpactFeedbackStyle?.Light) {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
      } else {
        void Haptics.selectionAsync?.().catch(() => undefined);
      }
      setActive(message);
    };

    const usePlainBotLayout = !mine && chatDisplayPrefs.chatLayoutMode === 'plain' && !failed && !attachmentIsImage && message.kind !== 'voice';
    const useDecoratedBubble = !failed && !attachmentIsImage && !usePlainBotLayout;
    const embedOptionsInBubble = Boolean(
      showBubbleFrame
      && message.text.trim()
      && inlineBubbleOptions.length > 0
      && !failed
      && !attachmentIsImage
      && message.kind !== 'voice',
    );
    const renderOptionGroupCard = (art: MessageArtifact, contained: boolean) => {
      const widgetKey = art.widgetId || art.id;
      const senderBot = isGroup ? botById(message.from) : bot;
      const cardAccId = senderBot?.nativeBinding?.accountId || nativeBinding?.accountId || nativeHistoryAccountId || '';
      return (
        <MuseInlineOptionsCard
          key={art.id}
          artifact={art}
          accountId={cardAccId}
          containedInBubble={contained}
          disabled={Boolean(thread?.typing)}
          locallySelectedText={selectedOptionByWidgetId[widgetKey]}
          onOpenVoiceLibrary={art.url ? () => {
            const url = art.url!;
            void openSmartUrl(url, {
              hasMuseAccount: Boolean(cardAccId),
              onOpenMuseWebView: resolved => {
                setConnectorAuthModal({
                  accountId: cardAccId,
                  connectorId: 'voices',
                  name: t('语音音色库'),
                  url: resolved.startsWith('/') ? `https://muse.ai${resolved}` : resolved,
                  mode: 'web_setup',
                });
              },
            });
          } : undefined}
          onSelectOption={(choice, pickedArt) => {
            const key = pickedArt.widgetId || pickedArt.id;
            setSelectedOptionByWidgetId(curr => ({ ...curr, [key]: choice }));
            if (cardAccId && pickedArt.widgetId) {
              dismissMusePrompt?.(cardAccId, `widget:${pickedArt.widgetId}`);
              void setMuseWidgetState(cardAccId, pickedArt.widgetId, { selectedText: choice }, pickedArt.stateVersion || 0).catch(() => undefined);
            }
            const outgoing = isGroup && senderBot?.name && !choice.trim().startsWith('@')
              ? `@${senderBot.name} ${choice}`
              : choice;
            delivery({ text: outgoing });
          }}
        />
      );
    };

    const bubbleBodyContent = (
      <>
        {failed ? (
          <View style={styles.failedHeader}>
            <Text style={styles.failedLabel}>{t("回复失败")}</Text>
            {!thread?.typing && index < turns.length - 1 && (() => {
              const retryUserMsg = [...turns.slice(0, index)]
                .reverse()
                .find(item => item.from === 'user' && item.text.trim()) || lastUserMessage;
              const retryPayload = retryPayloadFor(retryUserMsg, message);
              if (!retryPayload) return null;
              return (
                <Pressable
                  testID="chat-failed-retry-btn"
                  accessibilityRole="button"
                  accessibilityLabel={t('重试')}
                  onPress={() => {
                    void Haptics.selectionAsync?.().catch(() => undefined);
                    delivery(retryPayload);
                  }}
                  style={({ pressed }) => [styles.failedRetryChip, pressed && styles.navPressed]}
                >
                  <Text style={styles.failedRetryText}>{t('重试')}</Text>
                </Pressable>
              );
            })()}
          </View>
        ) : null}
        {message.kind === 'attachment' && message.attachment ? (
          attachmentIsImage && NativeImage ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('预览图片')}
              onPress={() => setPreviewImage({ url: message.attachment!.uri!, title: message.attachment!.name })}
              style={styles.attachImageWrap}
            >
              <NativeImage
                source={{ uri: message.attachment.uri }}
                style={styles.attachImage}
                resizeMode="cover"
              />
              <View style={styles.attachImageFoot}>
                <Text style={[styles.attachImageName, mine && { color: userIconColor }]} numberOfLines={1}>
                  {message.attachment.name}
                </Text>
                <Text style={[styles.attachmentSize, mine ? userSubStyle : null]}>
                  {message.attachment.size}
                </Text>
              </View>
            </Pressable>
          ) : (
            <View style={styles.attachment}>
              {isImageAttachment(message.attachment) ? (
                <PhotoIcon color={mine ? userIconColor : bubbleTheme.bot.textColor} />
              ) : (
                <FileIcon color={mine ? userIconColor : bubbleTheme.bot.textColor} />
              )}
              <View style={styles.attachmentCopy}>
                <Text style={ink} numberOfLines={1}>
                  {message.attachment.name}
                </Text>
                <Text style={[styles.attachmentSize, mine ? userSubStyle : null]}>
                  {message.attachment.size}
                </Text>
              </View>
            </View>
          )
        ) : message.kind === 'voice' ? (
          <View style={styles.voice}>
            <MicIcon size={14} color={mine ? userIconColor : bubbleTheme.bot.textColor} />
            <Text style={ink}>{t("语音消息")}</Text>
            <Text style={[styles.voiceTime, mine ? userSubStyle : null]}>
              {message.duration ?? '0:07'}
            </Text>
          </View>
        ) : (
          <MarkdownMessage
            text={message.text}
            users={mentionUsers}
            mine={mine}
            mineTextColor={mine ? bubbleTheme.user.textColor : undefined}
            surfaceTextColor={mine ? undefined : activeSurface.textColor}
            failed={Boolean(failed)}
            baseStyle={ink}
            onPreviewImage={handlePreviewImage}
            onOpenLink={handleOpenMarkdownLink}
            hideLocalMediaMarkdown={mediaArtifacts.length > 0}
          />
        )}
        {embedOptionsInBubble ? inlineBubbleOptions.map(art => renderOptionGroupCard(art, true)) : null}
      </>
    );

    const bubblePressHandler =
      message.kind === 'voice' && message.attachment?.uri && typeof museNative.togglePlayAudioFile === 'function'
        ? () => {
            void Haptics.selectionAsync?.().catch(() => undefined);
            void museNative.togglePlayAudioFile?.(`msg-voice:${message.id}`, message.attachment!.uri!, true).catch(() => undefined);
          }
        : undefined;

    const bubble = showBubbleFrame ? (
      useDecoratedBubble ? (
        <Pressable
          onLongPress={handleBubbleLongPress}
          delayLongPress={260}
          onPress={bubblePressHandler}
          style={({ pressed }) => [
            styles.bubbleHit,
            isGroup && styles.bubbleGroup,
            pressed && styles.bubblePressed,
          ]}
          accessibilityHint={tapbacks ? t("长按可添加表情回应、复制或删除") : t('长按可复制或删除')}
        >
          <ChatBubbleFrame
            styleId={bubbleStyle}
            surface={activeSurface}
            mine={mine}
            samePrev={samePrev}
            sameNext={sameNext}
            isGroupBot={isGroup && !mine}
          >
            {bubbleBodyContent}
          </ChatBubbleFrame>
        </Pressable>
      ) : (
        <Pressable
          onLongPress={handleBubbleLongPress}
          delayLongPress={260}
          onPress={bubblePressHandler}
          style={({ pressed }) => [
            styles.bubble,
            mine
              ? styles.bubbleUser
              : usePlainBotLayout
                ? styles.bubblePlainBot
                : styles.bubbleBot,
            mine
              ? [samePrev && styles.bubbleUserContTop, sameNext && styles.bubbleUserContBottom]
              : usePlainBotLayout
                ? null
                : [samePrev && styles.bubbleBotContTop, sameNext && styles.bubbleBotContBottom],
            isGroup && styles.bubbleGroup,
            isGroup && !mine && !usePlainBotLayout && styles.bubbleGroupBot,
            failed && styles.bubbleFailed,
            attachmentIsImage && styles.bubbleImage,
            pressed && styles.bubblePressed,
          ]}
          accessibilityHint={tapbacks ? t("长按可添加表情回应、复制或删除") : t('长按可复制或删除')}
        >
          {bubbleBodyContent}
        </Pressable>
      )
    ) : null;

    const isSearchHit = searchOpen && searchQuery.trim().length > 0 && searchHitIdSet.has(message.id);
    const isSearchActive = highlightedMessageId === message.id;

    return (
      <BubbleEntrance key={message.id} animate={isFreshBubble}>
        {dividerEl}
        <View
          onLayout={e => {
            messageOffsetsRef.current[message.id] = e.nativeEvent.layout.y;
          }}
          style={[
            styles.msg,
            sameNext && styles.msgCompact,
            mine ? styles.msgUser : (isGroup || isMuseBot) ? styles.msgGroup : styles.msgBot,
            isSearchHit && styles.msgSearchMatch,
            isSearchActive && styles.msgSearchActive,
          ]}
        >
          {isGroup && !mine && author ? (
            samePrev ? (
              <View style={styles.msgAvatarSpacer} />
            ) : (
              <Pressable
                testID={`group-avatar-${author.id}`}
                accessibilityRole="button"
                accessibilityLabel={`@${author.name}`}
                delayLongPress={320}
                onLongPress={() => {
                  if (!author.name) return;
                  void Haptics.impactAsync?.(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
                  setPendingMention({ id: Date.now(), name: author.name });
                }}
                style={({ pressed }) => [styles.msgAvatar, pressed && { opacity: 0.78 }]}
              >
                <BotAvatar
                  shape={author.shape}
                  color={author.color}
                  provider={author.nativeBinding?.provider}
                  accountId={author.nativeBinding?.accountId}
                  avatarStyle={author.avatarStyle || author.nativeBinding?.avatarStyle || (author.nativeBinding?.provider === 'muse' ? 'muse-live' : undefined)}
                  size={30}
                  animated={liveFaces.has(message.id) || (author.nativeBinding?.provider === 'muse' && index >= turns.length - 4)}
                  ringColor={C.bg}
                />
              </Pressable>
            )
          ) : isMuseBot && !mine && bot && nativeBinding ? (
            samePrev ? (
              <View style={styles.msgMuseAvatarSpacer} />
            ) : (
              <View style={styles.msgMuseAvatar}>
                <BotAvatar
                  shape={bot.shape}
                  color={bot.color}
                  provider="muse"
                  accountId={nativeBinding.accountId}
                  avatarStyle={bot.avatarStyle || nativeBinding.avatarStyle || 'muse-live'}
                  size={28}
                  animated={index >= turns.length - 4}
                  ringColor={C.bg}
                />
              </View>
            )
          ) : null}

          <View
            style={[
              styles.bubbleWrap,
              mine && styles.bubbleWrapUser,
              hasWideCards && ((isGroup || isMuseBot) ? styles.bubbleWrapGroupStretch : styles.bubbleWrapColStretch),
            ]}
          >
            {isGroup && !mine && author && !samePrev ? <Text style={styles.author}>{author.name}</Text> : null}

            {regularMediaArtifacts.length > 0 ? (
              <MuseChatMedia
                accountId={nativeBinding?.accountId || ''}
                messageId={message.id}
                artifacts={regularMediaArtifacts}
                mine={mine}
                onPreviewImage={handlePreviewImage}
              />
            ) : null}

            {bubble}

            {imageOptionArtifacts.length > 0 ? (
              <MuseChatMedia
                accountId={nativeBinding?.accountId || ''}
                messageId={`${message.id}:imgopts`}
                artifacts={imageOptionArtifacts}
                mine={mine}
                onPreviewImage={handlePreviewImage}
                onSelectImageOption={
                  isMuseBot && nativeBinding?.accountId
                    ? (art) => {
                        if (art.widgetId) {
                          void selectMuseImageOption?.(
                            nativeBinding.accountId,
                            art.widgetId,
                            art.hostMessageId,
                            art.path || art.url,
                            art.imageId,
                            art.optionIndex,
                          );
                        }
                        const numLabel = String((art.optionIndex ?? 0) + 1);
                        delivery({ text: t('我选第 {0} 个', { '0': numLabel }) });
                      }
                    : undefined
                }
              />
            ) : null}

            {htmlArtifacts.length > 0 ? htmlArtifacts.map(art => (
              <MuseHtmlWidgetCard
                key={art.id}
                artifact={art}
                allowInlineWebView={index >= turns.length - 4}
                onOpenHtml={(title, html) => setHtmlPreview({ title, html })}
                onOpenUrl={url => handleOpenMarkdownLink(url)}
                onSendMessage={text => delivery({ text })}
              />
            )) : null}

            {richCardArtifacts.length > 0 ? richCardArtifacts.map(art => (
              <MuseRichCard
                key={art.id}
                artifact={art}
                accountId={nativeBinding?.accountId || nativeHistoryAccountId || ''}
                onOpenUrl={url => handleOpenMarkdownLink(url)}
                onSendMessage={text => delivery({ text })}
                onOpenHtml={(title, html) => setHtmlPreview({ title, html })}
                onOpenLiveMap={target => setLiveMapTarget(target)}
                onOpenWorkspaceTab={tab => {
                  if (!isMuseBot) return;
                  setMuseInitialFile(null);
                  setMuseSheetTab(tab);
                  setMuseSheetOpen(true);
                }}
                onOpenSpace={space => {
                  const spAccountId = nativeBinding?.accountId || nativeHistoryAccountId || '';
                  const liveUrl = resolveMuseSpaceWebUrl({
                    slug: space.slug,
                    hostMuse: space.hostMuse,
                    spaceId: space.spaceId,
                    url: space.url,
                  });
                  if (spAccountId && liveUrl) {
                    setSpaceWebPreview({
                      title: space.title || t('Muse 空间'),
                      accountId: spAccountId,
                      url: liveUrl,
                      slug: space.slug,
                      hostMuse: space.hostMuse,
                      spaceId: space.spaceId,
                      isShared: Boolean(space.hostMuse || /\/connection-space\//i.test(liveUrl)),
                    });
                    return;
                  }
                  if (!spAccountId) {
                    if (space.url) handleOpenMarkdownLink(space.url);
                    return;
                  }
                  if (!space.slug && !space.hostMuse && !space.path && space.url) {
                    handleOpenMarkdownLink(space.url);
                    return;
                  }
                  const spaceTarget = (space.slug || space.hostMuse || space.spaceId)
                    ? { slug: space.slug, hostMuse: space.hostMuse, spaceId: space.spaceId }
                    : undefined;
                  setDocPreview({
                    title: space.title || t('Muse 空间'),
                    extBadge: 'HTML',
                    loading: true,
                    url: space.url,
                    path: space.path,
                    accountId: spAccountId,
                    spaceTarget,
                  });
                  void fetchMuseSpaceHtml(spAccountId, {
                    slug: space.slug,
                    hostMuse: space.hostMuse,
                    spaceId: space.spaceId,
                    indexPath: space.path,
                    url: space.url,
                  })
                    .then(res => {
                      if (res?.html && res.html.trim().length > 0) {
                        setDocPreview({
                          title: space.title || t('Muse 空间'),
                          extBadge: 'HTML',
                          loading: false,
                          text: res.html,
                          url: space.url,
                          path: space.path,
                          accountId: spAccountId,
                          spaceTarget,
                        });
                      } else if (space.url && /^https?:\/\//i.test(space.url)) {
                        setDocPreview(null);
                        handleOpenMarkdownLink(space.url);
                      } else {
                        setDocPreview({
                          title: space.title || t('Muse 空间'),
                          extBadge: 'HTML',
                          loading: false,
                          error: t('暂未能直接加载该空间页面，请在空间中心或浏览器中打开。'),
                          accountId: spAccountId,
                          spaceTarget,
                        });
                      }
                    })
                    .catch(err => {
                      if (space.url && /^https?:\/\//i.test(space.url)) {
                        setDocPreview(null);
                        handleOpenMarkdownLink(space.url);
                      } else {
                        setDocPreview({
                          title: space.title || t('Muse 空间'),
                          extBadge: 'HTML',
                          loading: false,
                          error: err instanceof Error ? err.message : t('暂未能直接加载该空间页面，请在空间中心或浏览器中打开。'),
                          accountId: spAccountId,
                          spaceTarget,
                        });
                      }
                    });
                }}
                onOpenFile={(filePath, fileName) => openArtifactItem({
                  id: `file:${filePath}`,
                  name: fileName,
                  path: filePath,
                  kind: 'artifact',
                })}
                onOpenBrowser={() => {
                  if (!thread) return;
                  navigation.navigate('ComputerViewer', { threadId: thread.id });
                }}
              />
            )) : null}

            {actionCardArtifacts.length > 0 ? (
              <View style={styles.actionCardList}>
                {actionCardArtifacts.map(art => (
                  <MuseActionCard
                    key={art.id}
                    testID={`muse-action-card-${art.widgetId || art.id}`}
                    artifact={art}
                    accountId={nativeBinding?.accountId || nativeHistoryAccountId || ''}
                    onPress={() => openActionCard(art)}
                  />
                ))}
              </View>
            ) : null}

            {(docCardArtifacts.length > 0 || otherChipArtifacts.length > 0) ? (
              <View testID="message-artifact-row" style={styles.artifactStack}>
                {docCardArtifacts.map(art => (
                  <MuseDocumentPreviewCard
                    key={art.id}
                    accountId={nativeBinding?.accountId || nativeHistoryAccountId || ''}
                    artifact={art}
                    onOpen={openArtifactItem}
                  />
                ))}
                {otherChipArtifacts.length > 0 ? (
                  <View style={styles.artifactRow}>
                    {otherChipArtifacts.map(art => (
                      <Pressable
                        key={art.id}
                        accessibilityRole="button"
                        accessibilityLabel={art.name}
                        onPress={() => openArtifactItem(art)}
                        style={({ pressed }) => [styles.artifactChip, pressed && styles.navPressed]}
                      >
                        {art.kind === 'image' ? <PhotoIcon size={13} color={C.blue} /> : <FileIcon size={13} color={C.text} />}
                        <Text numberOfLines={1} style={styles.artifactChipText}>{art.name}</Text>
                        <ChevronIcon size={10} color={C.text2} />
                      </Pressable>
                    ))}
                  </View>
                ) : null}
              </View>
            ) : null}

            {(embedOptionsInBubble ? standaloneOptionCards : optionGroupArtifacts).map(art => renderOptionGroupCard(art, false))}

            {failed && index === turns.length - 1 && !showAuthCheckpoint && !thread?.typing && lastUserPrompt ? (
              <Pressable
                testID="chat-inline-retry"
                accessibilityRole="button"
                accessibilityLabel={t('重试发送')}
                onPress={() => {
                  const retryPayload = retryPayloadFor(lastUserMessage, message);
                  if (!retryPayload) return;
                  void Haptics.selectionAsync?.().catch(() => undefined);
                  delivery(retryPayload);
                }}
                style={({ pressed }) => [styles.inlineRetryPill, pressed && styles.navPressed]}
              >
                <Text style={styles.inlineRetryText}>↻ {t('重试发送')}</Text>
              </Pressable>
            ) : null}

            {handoffTargets.length > 0 ? (
              <View style={styles.handoffRow}>
                {handoffTargets.map(target => {
                  const targetThread = threadByBotIdMap.get(target.id);
                  if (!targetThread) return null;
                  return (
                    <Pressable
                      key={target.id}
                      accessibilityRole="button"
                      accessibilityLabel={t('打开 {0}', { '0': target.name })}
                      onPress={() => navigation.navigate('Chat', { threadId: targetThread.id })}
                      style={({ pressed }) => [styles.handoffPill, pressed && styles.navPressed]}
                    >
                      <BotAvatar
                        shape={target.shape}
                        color={target.color}
                        provider={target.nativeBinding?.provider}
                        accountId={target.nativeBinding?.accountId}
                        avatarStyle={target.avatarStyle || target.nativeBinding?.avatarStyle}
                        size={16}
                        animated={false}
                        ringColor={C.cardRaised}
                      />
                      <Text style={styles.handoffText}>{t('查看 {0}', { '0': target.name })}</Text>
                      <ChevronIcon size={10} color={C.text2} />
                    </Pressable>
                  );
                })}
              </View>
            ) : null}

            {message.reaction && tapbacks ? (
              <Pressable
                style={({ pressed }) => [styles.tapback, pressed && styles.navPressed]}
                onPress={() => {
                  void Haptics.selectionAsync?.().catch(() => undefined);
                  setActive(message);
                }}
                accessibilityLabel={t("更改表情回应")}
              >
                <Text style={styles.tapbackEmoji}>{message.reaction.emoji}</Text>
                <Text style={styles.tapbackCount}>{message.reaction.count}</Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      </BubbleEntrance>
    );
  }

  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <View style={[styles.root, { paddingTop: insets.top }]}>
        <ThemeBackdrop />
        <View style={styles.nav} testID="chat-header">
          <View style={styles.navLeftGroup}>
            <Pressable style={({ pressed }) => [styles.navIcon, pressed && styles.navPressed]} onPress={() => navigation.goBack()} accessibilityLabel={t("返回")}>
              <BackIcon size={17} color={C.text} />
              {otherUnreadCount > 0 ? (
                <View
                  testID="chat-back-unread-dot"
                  style={otherUnreadCount > 1 ? styles.navBackUnreadPill : styles.navBackUnreadDot}
                >
                  {otherUnreadCount > 1 ? (
                    <Text style={styles.navBackUnreadText}>{otherUnreadCount > 99 ? '99+' : String(otherUnreadCount)}</Text>
                  ) : null}
                </View>
              ) : null}
            </Pressable>
          </View>

          <View style={styles.navCenter}>
            <Pressable
              style={({ pressed }) => [styles.chatId, pressed && styles.navPressed]}
              onPress={() => (isGroup ? setDetailsOpen(true) : setBotOpen(true))}
              accessibilityRole="button"
              accessibilityLabel={t("打开 {0}", {"0": thread.name})}
              testID="chat-identity"
            >
              {isGroup ? (
                <GroupAvatar members={faces} size={23} active={thread.typing} ringColor={C.bg} />
              ) : (
                <BotAvatar
                  shape={bot?.shape}
                  color={bot?.color ?? '#8b5cf6'}
                  provider={nativeBinding?.provider}
                  accountId={nativeBinding?.accountId}
                  avatarStyle={bot?.avatarStyle || nativeBinding?.avatarStyle || (isMuseBot ? 'muse-live' : undefined)}
                  size={23}
                  animated
                  active={thread.typing}
                  ringColor={C.bg}
                />
              )}
              <View style={styles.chatTitles}>
                <Text style={styles.chatName} numberOfLines={1}>
                  {thread.name}
                </Text>
                {headerBadge && !thread.name.toLowerCase().includes(headerBadge.label.toLowerCase()) ? (
                  <PlatformTagPill kind={headerBadge.kind} label={headerBadge.label} />
                ) : null}
              </View>
            </Pressable>
          </View>

          <View style={styles.navRight}>
            {!isGroup ? (
              <View style={styles.navRightCapsule}>
                {isMuseBot && nativeBinding ? (
                  <>
                    <Pressable
                      testID="muse-drawer-btn"
                      style={({ pressed }) => [styles.navCapsuleBtn, pressed && styles.navPressed]}
                      onPress={() => {
                        void Haptics.selectionAsync?.().catch(() => undefined);
                        setMuseInitialFile(null);
                        setMuseSheetTab('artifacts');
                        setMuseSheetOpen(true);
                      }}
                      accessibilityRole="button"
                      accessibilityLabel={t('Muse 工作台')}
                    >
                      <GridIcon size={16} color={C.text} />
                    </Pressable>
                    <View style={styles.navCapsuleSep} />
                  </>
                ) : isCueBot && nativeBinding ? (
                  <>
                    <Pressable
                      testID="cue-drawer-btn"
                      style={({ pressed }) => [styles.navCapsuleBtn, pressed && styles.navPressed]}
                      onPress={() => {
                        void Haptics.selectionAsync?.().catch(() => undefined);
                        setCueSheetTab('files');
                        setCueSheetOpen(true);
                      }}
                      accessibilityRole="button"
                      accessibilityLabel={t('Cue 工作台')}
                    >
                      <GridIcon size={16} color={C.text} />
                    </Pressable>
                    <View style={styles.navCapsuleSep} />
                  </>
                ) : null}
                <Pressable
                  testID="chat-search-toggle"
                  style={({ pressed }) => [styles.navCapsuleBtn, searchOpen && styles.navCapsuleBtnActive, pressed && styles.navPressed]}
                  onPress={() => {
                    void Haptics.selectionAsync?.().catch(() => undefined);
                    setSearchOpen(prev => {
                      const next = !prev;
                      if (!next) {
                        setSearchQuery('');
                        setHighlightedMessageId(null);
                      }
                      return next;
                    });
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={t('搜索消息')}
                >
                  <SearchIcon size={15} color={searchOpen ? C.blue : C.text} />
                </Pressable>
                <View style={styles.navCapsuleSep} />
                <Pressable
                  testID="chat-computer-viewer"
                  style={({ pressed }) => [styles.navCapsuleBtn, pressed && styles.navPressed]}
                  onPress={() => navigation.navigate('ComputerViewer', { threadId: thread.id })}
                  accessibilityRole="button"
                  accessibilityLabel={isMuseBot ? t('Muse 云端浏览器') : t('远程电脑画面')}
                >
                  <MonitorIcon size={16} color={C.text} />
                </Pressable>
                <View style={styles.navCapsuleSep} />
                <Pressable
                  style={({ pressed }) => [styles.navCapsuleBtn, pressed && styles.navPressed]}
                  onPress={() => navigation.navigate('ChatSettings', { threadId: thread.id })}
                  accessibilityRole="button"
                  accessibilityLabel={t("会话详情")}
                >
                  <MoreIcon size={17} color={C.text} />
                </Pressable>
              </View>
            ) : (
              <View style={styles.navRightCapsule}>
                <Pressable
                  testID="chat-search-toggle"
                  style={({ pressed }) => [styles.navCapsuleBtn, searchOpen && styles.navCapsuleBtnActive, pressed && styles.navPressed]}
                  onPress={() => {
                    void Haptics.selectionAsync?.().catch(() => undefined);
                    setSearchOpen(prev => {
                      const next = !prev;
                      if (!next) {
                        setSearchQuery('');
                        setHighlightedMessageId(null);
                      }
                      return next;
                    });
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={t('搜索消息')}
                >
                  <SearchIcon size={15} color={searchOpen ? C.blue : C.text} />
                </Pressable>
                <View style={styles.navCapsuleSep} />
                <Pressable
                  testID="group-memory-btn"
                  style={({ pressed }) => [styles.navCapsuleBtn, pressed && styles.navPressed]}
                  onPress={() => {
                    void Haptics.selectionAsync?.().catch(() => undefined);
                    setMemorySheetOpen(true);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={t('群共享记忆')}
                >
                  <SparklesIcon size={16} color={C.text} />
                  {hasGroupSharedMemoryContent(groupMemory) && groupMemory.enabled ? (
                    <View style={styles.groupMemoryDot} />
                  ) : null}
                </Pressable>
                <View style={styles.navCapsuleSep} />
                <Pressable
                  style={({ pressed }) => [styles.navCapsuleBtn, pressed && styles.navPressed]}
                  onPress={() => setDetailsOpen(true)}
                  accessibilityRole="button"
                  accessibilityLabel={t("群组详情")}
                >
                  <MoreIcon size={17} color={C.text} />
                </Pressable>
              </View>
            )}
          </View>
        </View>

        {searchOpen ? (
          <View testID="chat-inline-search-bar" style={styles.inlineSearchBar}>
            <SearchIcon size={14} color={C.text2} />
            <TextInput
              testID="chat-inline-search-input"
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder={t('搜索本会话消息、文件或卡片…')}
              placeholderTextColor={C.text2}
              style={styles.inlineSearchInput}
              returnKeyType="search"
              autoCapitalize="none"
              autoCorrect={false}
              autoFocus
            />
            {searchQuery.trim() ? (
              <Text testID="chat-search-counter" style={styles.inlineSearchCount}>
                {searchHits.length > 0 ? `${Math.min(searchCursor + 1, searchHits.length)} / ${searchHits.length}` : t('无匹配')}
              </Text>
            ) : null}
            <Pressable
              testID="chat-search-prev"
              disabled={searchHits.length === 0}
              onPress={() => {
                if (!searchHits.length) return;
                const nextIdx = (searchCursor - 1 + searchHits.length) % searchHits.length;
                setSearchCursor(nextIdx);
                jumpToMessage(searchHits[nextIdx].messageId);
              }}
              accessibilityRole="button"
              accessibilityLabel={t('上一条匹配')}
              style={({ pressed }) => [styles.inlineSearchNavBtn, searchHits.length === 0 && { opacity: 0.35 }, pressed && styles.navPressed]}
            >
              <Text style={styles.inlineSearchNavText}>▲</Text>
            </Pressable>
            <Pressable
              testID="chat-search-next"
              disabled={searchHits.length === 0}
              onPress={() => {
                if (!searchHits.length) return;
                const nextIdx = (searchCursor + 1) % searchHits.length;
                setSearchCursor(nextIdx);
                jumpToMessage(searchHits[nextIdx].messageId);
              }}
              accessibilityRole="button"
              accessibilityLabel={t('下一条匹配')}
              style={({ pressed }) => [styles.inlineSearchNavBtn, searchHits.length === 0 && { opacity: 0.35 }, pressed && styles.navPressed]}
            >
              <Text style={styles.inlineSearchNavText}>▼</Text>
            </Pressable>
            <Pressable
              testID="chat-search-close"
              onPress={() => {
                setSearchOpen(false);
                setSearchQuery('');
                setHighlightedMessageId(null);
              }}
              accessibilityRole="button"
              accessibilityLabel={t('关闭搜索')}
              style={({ pressed }) => [styles.inlineSearchCloseBtn, pressed && styles.navPressed]}
            >
              <CloseIcon size={11} color={C.text2} />
            </Pressable>
          </View>
        ) : null}

        {isCodexBot ? (
          <View style={styles.codexBarWrap}>
            <Pressable
              testID="codex-desktop-bar"
              accessibilityRole="button"
              accessibilityLabel={t('查看电脑 Codex 项目与会话')}
              onPress={() => {
                void Haptics.selectionAsync?.().catch(() => undefined);
                setCodexSheetInitial(null);
                setCodexSheetOpen(true);
              }}
              style={({ pressed }) => [styles.codexBar, pressed && styles.navPressed]}
            >
              <View style={styles.codexBarIcon}>
                <MonitorIcon size={14} color={C.green} />
              </View>
              <View style={styles.codexBarCopy}>
                <Text style={styles.codexBarTitle} numberOfLines={1}>
                  {t('电脑 Codex 项目与会话')}
                </Text>
                <Text style={styles.codexBarSub} numberOfLines={1}>
                  {t('查看进度、发消息或一键继续任务')}
                </Text>
              </View>
              <View style={styles.codexBarPill}>
                <Text style={styles.codexBarPillText}>{t('查看')} ▾</Text>
              </View>
            </Pressable>
          </View>
        ) : null}

        {isGroup && groupMemberReceipts.length > 0 ? (
          <ScrollView
            testID="group-member-status-strip"
            horizontal
            showsHorizontalScrollIndicator={false}
            style={styles.groupStatusStripScroll}
            contentContainerStyle={styles.groupStatusStrip}
          >
            {groupMemberReceipts.map(receipt => {
              const stateColor = receipt.state === 'needs_action'
                ? '#d97706'
                : receipt.state === 'working'
                  ? C.blue
                  : receipt.state === 'received'
                    ? '#0891b2'
                    : receipt.state === 'replied'
                      ? '#10b981'
                      : receipt.state === 'failed'
                        ? C.red
                        : C.text2;
              const stateLabel = receipt.state === 'needs_action'
                ? (receipt.detail || t('待处理'))
                : receipt.state === 'working'
                  ? t('处理中')
                  : receipt.state === 'received'
                    ? t('已收到')
                    : receipt.state === 'replied'
                      ? t('已回复')
                      : receipt.state === 'failed'
                        ? t('失败')
                        : t('待回复');
              return (
                <Pressable
                  key={receipt.memberId}
                  testID={`group-status-chip-${receipt.memberId}`}
                  disabled={!receipt.prompt}
                  onPress={() => {
                    if (receipt.prompt) setMusePromptModalId(receipt.prompt.id);
                  }}
                  style={({ pressed }) => [
                    styles.groupStatusChip,
                    receipt.state === 'needs_action' && styles.groupStatusChipAlert,
                    receipt.state === 'failed' && styles.groupStatusChipFailed,
                    receipt.prompt && pressed && styles.navPressed,
                  ]}
                >
                  {receipt.state === 'needs_action' ? (
                    <ShieldIcon size={11} color="#d97706" />
                  ) : receipt.state === 'replied' ? (
                    <CheckIcon size={11} color="#10b981" />
                  ) : (
                    <View style={[styles.groupStatusDot, { backgroundColor: stateColor }]} />
                  )}
                  <Text numberOfLines={1} style={styles.groupStatusName}>{receipt.name}</Text>
                  <Text numberOfLines={1} style={[styles.groupStatusLabel, { color: stateColor }]}>{stateLabel}</Text>
                </Pressable>
              );
            })}
          </ScrollView>
        ) : null}

        <View style={styles.bodyStage}>
        <ScrollView
          ref={scroll}
          style={styles.body}
          contentContainerStyle={styles.bodyContent}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          scrollEventThrottle={16}
          refreshControl={
            RefreshControl ? (
              <RefreshControl
                refreshing={refreshing}
                onRefresh={() => void onPullRefresh()}
                tintColor={C.text2}
              />
            ) : undefined
          }
          onScrollBeginDrag={() => {
            userDraggingRef.current = true;
            programmaticScrollUntilRef.current = 0;
          }}
          onScrollEndDrag={e => {
            userDraggingRef.current = false;
            handleScroll(e);
          }}
          onMomentumScrollEnd={e => {
            userDraggingRef.current = false;
            handleScroll(e);
          }}
          onScroll={handleScroll}
          onLayout={e => {
            const h = e.nativeEvent.layout.height;
            scrollMetricsRef.current.layoutHeight = h;
            const contentH = scrollMetricsRef.current.contentHeight;
            if (contentH > 0 && contentH <= h + 40 && showScrollDownRef.current) {
              nearBottomRef.current = true;
              showScrollDownRef.current = false;
              setShowScrollDown(false);
            } else if (nearBottomRef.current && !userDraggingRef.current && contentH > h) {
              schedulePinToBottom();
            }
          }}
          onContentSizeChange={(_w, h) => {
            scrollMetricsRef.current.contentHeight = h;
            const layoutH = scrollMetricsRef.current.layoutHeight;
            if (layoutH > 0 && h <= layoutH + 40 && showScrollDownRef.current) {
              nearBottomRef.current = true;
              showScrollDownRef.current = false;
              setShowScrollDown(false);
            }
            schedulePinToBottom();
          }}
        >
          {meta ? (
            <>
              <Text style={styles.event}>{t(meta.event)}</Text>
              <Text style={styles.time}>{t(meta.time)}</Text>
            </>
          ) : null}

      {isCodexBot && bot ? (
            <SupervisorChatStatus
              botId={bot.id}
              onDetails={() => navigation.navigate('CodexSupervisor')}
              onInspectChat={chat => {
                setCodexSheetInitial(chat);
                setCodexSheetOpen(true);
              }}
              revision={`${thread.sessionId || ''}:${turns.length}:${!!thread.typing}`}
            />
          ) : null}

          {turns.length === 0 && callSummaries.length === 0 ? (
            <View testID="chat-starter-prompts" style={styles.emptyHero}>
              {isGroup ? (
                <GroupAvatar members={faces} size={64} active={false} ringColor={C.bg} />
              ) : (
                <Pressable
                  onPress={() => setAvatarReaction((n) => n + 1)}
                  accessibilityRole="button"
                  accessibilityLabel={thread.name}
                  hitSlop={8}
                  style={({ pressed }) => [
                    isMuseBot ? styles.museHeroOrb : styles.emptyHeroStage,
                    pressed && styles.emptyHeroStagePressed,
                  ]}
                >
                  <BotAvatar
                    shape={bot?.shape}
                    color={bot?.color ?? '#8b5cf6'}
                    provider={nativeBinding?.provider}
                    accountId={nativeBinding?.accountId}
                    avatarStyle={bot?.avatarStyle || nativeBinding?.avatarStyle || (isMuseBot ? 'muse-live' : undefined)}
                    size={isMuseBot ? 86 : 66}
                    animated
                    active={thread.typing}
                    reactionKey={avatarReaction}
                    ringColor={C.cardRaised}
                  />
                </Pressable>
              )}
              <Text style={styles.emptyTitle}>{thread.name}</Text>
              {nativeBinding ? (
                <Text style={styles.emptySub}>
                  {isMuseBot
                    ? (nativeQuotaLabel(nativeBinding.quota) || nativeBinding.accountEmail || 'muse.ai')
                    : `${t('手机独立直连')} · ${nativeBinding.accountEmail || 'cue.im'}`}
                </Text>
              ) : null}
              {isMuseBot ? (
                <View style={styles.museHeroActions}>
                  {bot && (bot.avatarStyle || nativeBinding?.avatarStyle) !== 'muse-live' ? (
                    <Pressable
                      testID="muse-enable-live-avatar"
                      accessibilityRole="button"
                      onPress={() => {
                        void Haptics.selectionAsync?.().catch(() => undefined);
                        if (typeof updateBot === 'function') {
                          void updateBot(bot.id, { avatarStyle: 'muse-live' });
                        }
                      }}
                      style={({ pressed }) => [styles.museEnableLivePill, pressed && styles.navPressed]}
                    >
                      <Text style={styles.museEnableLiveText}>{t('切换为 Muse 形象')}</Text>
                    </Pressable>
                  ) : null}
                  <Pressable
                    testID="muse-open-hub-pill"
                    accessibilityRole="button"
                    onPress={() => {
                      void Haptics.selectionAsync?.().catch(() => undefined);
                      setMuseInitialFile(null);
                      setMuseSheetTab('artifacts');
                      setMuseSheetOpen(true);
                    }}
                    style={({ pressed }) => [styles.museHeroHubPill, pressed && styles.navPressed]}
                  >
                    <Text style={styles.museHeroHubPillText}>{t('点子 · 产物 · 定时')}</Text>
                  </Pressable>
                </View>
              ) : null}
              <Text style={styles.empty}>
                {bot?.capabilities?.includes('codex-supervisor')
                  ? t('告诉我需要监督的 Codex 会话和目标，我会持续跟进、自动续做并检查工作。')
                  : isMuseBot
                    ? t('直接开始对话，或通过右上角工作台打开 Muse 产物、文件、点子与定时任务。')
                    : isCueBot
                      ? t('直接开始对话，或通过右上角工作台查看 Cue 文件、定时任务、技能与语音音色。')
                      : nativeBinding
                        ? t('已绑定手机独立原生会话，直接发送任务即可开始协作。')
                      : t("还没有消息，发送第一条消息开始聊天。智能体的记忆保存在服务器上。")}
              </Text>
              <View style={styles.starterList}>
                {starterPrompts.map((promptText) => (
                  <Pressable
                    key={promptText}
                    accessibilityRole="button"
                    onPress={() => delivery({ text: promptText })}
                    style={({ pressed }) => [styles.starterChip, pressed && { opacity: 0.68, transform: [{ scale: 0.99 }] }]}
                  >
                    <Text style={styles.starterChipText}>{promptText}</Text>
                    <Text style={styles.starterChipArrow}>›</Text>
                  </Pressable>
                ))}
              </View>
            </View>
          ) : null}

          {(() => {
            const hiddenTurnCount = Math.max(0, turns.length - visibleTurnLimit);
            const fullTimeline = interleaveMessagesAndCallSummaries(turns, callSummaries);
            const firstVisibleIdx = hiddenTurnCount > 0
              ? fullTimeline.findIndex(entry => entry.kind === 'message' && entry.messageIndex >= hiddenTurnCount)
              : 0;
            const timeline = hiddenTurnCount > 0 && firstVisibleIdx > 0
              ? fullTimeline.slice(firstVisibleIdx)
              : fullTimeline;
            let prevRenderedTs: number | undefined;
            return (
              <>
                {hiddenTurnCount > 0 ? (
                  <Pressable
                    testID="chat-load-earlier-turns"
                    accessibilityRole="button"
                    onPress={() => {
                      void Haptics.selectionAsync?.().catch(() => undefined);
                      setVisibleTurnLimit(n => n + CHAT_HISTORY_PAGE_SIZE);
                    }}
                    style={({ pressed }) => [styles.loadEarlierBtn, pressed && styles.navPressed]}
                  >
                    <Text style={styles.loadEarlierText}>
                      {t('加载更早消息（还有 {0} 条）', { '0': String(hiddenTurnCount) })}
                    </Text>
                  </Pressable>
                ) : null}
                {timeline.map(entry => {
                  if (entry.kind === 'message') {
                    if (typeof entry.message.createdAt === 'number' && Number.isFinite(entry.message.createdAt)) {
                      prevRenderedTs = entry.message.createdAt < 1_000_000_000_000
                        ? entry.message.createdAt * 1000
                        : entry.message.createdAt;
                    }
                    return renderMessage(entry.message, entry.messageIndex);
                  }
                  const { summary } = entry;
                  const showCallDivider = Boolean(
                    summary.endedAt && (!prevRenderedTs || summary.endedAt - prevRenderedTs >= 15 * 60_000),
                  );
                  if (summary.endedAt) prevRenderedTs = summary.endedAt;
                  return (
                    <View key={summary.id}>
                      {showCallDivider && summary.endedAt ? (
                        <Text style={styles.timeDivider}>{formatMessageDivider(summary.endedAt)}</Text>
                      ) : null}
                      <View style={[styles.msg, styles.msgUser]}>
                        <VoiceCallSummaryCard
                          durationSec={summary.durationSec}
                          turns={summary.turns}
                          endedAt={summary.endedAt}
                          mine
                        />
                      </View>
                    </View>
                  );
                })}
              </>
            );
          })()}

          {showAuthCheckpoint && nativeBinding ? (
            <View testID="native-auth-checkpoint" style={styles.checkpointCard}>
              <View style={styles.checkpointHeader}>
                <PlatformIconTile kind={nativeBinding.provider} size={38} status="warning" ringColor={C.cardRaised} />
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={styles.checkpointTitle}>
                    {isMuseVmAccessIssue
                      ? t('Muse 云端工作区受限或会话需要重新授权')
                      : t('{0} 会话需要重新验证', { '0': nativeBinding.provider === 'cue' ? 'Cue' : 'Muse' })}
                  </Text>
                  <Text style={styles.checkpointCopy}>
                    {nativeBinding.provider === 'muse'
                      ? t('点击下方按钮会先在后台清理凭证并自动重连恢复；若仍受限，再自动打开重新授权页。')
                      : t('完成验证后返回此页，点「重试发送」即可续发上一条消息。')}
                  </Text>
                </View>
              </View>
              {reauthFeedback ? (
                <Text testID="native-reauth-feedback" style={styles.checkpointCopy}>
                  {reauthFeedback}
                </Text>
              ) : null}
              <View style={styles.checkpointActions}>
                <Pressable
                  testID="native-reauth-btn"
                  accessibilityRole="button"
                  disabled={reauthorizingNative}
                  onPress={() => {
                    if (nativeBinding.provider === 'cue') {
                      navigation.navigate('CueAgents', { accountId: nativeBinding.accountId });
                      return;
                    }
                    if (reauthorizingNative) return;
                    setReauthorizingNative(true);
                    setReauthFeedback(t('正在后台刷新登录凭证并重连 Muse…'));
                    void Promise.resolve(museNative.recoverAccountSession?.(nativeBinding.accountId))
                      .then(rec => {
                        if (!mountedRef.current) return;
                        if (rec?.ok) {
                          void refreshThreadMessages?.(thread.id).catch(() => undefined);
                          const retryPayload = retryPayloadFor(lastUserMessage, lastTurn);
                          if (retryPayload) {
                            setReauthFeedback('');
                            delivery(retryPayload);
                          } else {
                            setReauthFeedback(rec.message || t('已自动恢复 Muse 连接，可继续发送。'));
                          }
                          return;
                        }
                        if (rec?.requiresReauth === false) {
                          setReauthFeedback(
                            rec.message || t('当前代理节点或网络暂时受限，已保留现有会话，请切换节点后重试。'),
                          );
                          return;
                        }
                        const isAccessDenied = Boolean(
                          rec?.reason === 'vm_unavailable' ||
                          (rec?.message && /don't have access|access is currently limited/i.test(rec.message)),
                        );
                        setReauthFeedback(
                          isAccessDenied
                            ? t('官网仍返回访问受限，正在打开账号页供核对账号或切换节点…')
                            : (rec?.message || t('后台恢复未通过，正在打开重新授权页面…')),
                        );
                        navigation.navigate('MuseAgents', {
                          accountId: nativeBinding.accountId,
                          reauthorize: true,
                          ...(rec?.reason === 'auth_expired' ? { loginMethod: 'web' } : {}),
                        });
                      })
                      .catch(err => {
                        if (!mountedRef.current) return;
                        setReauthFeedback(err instanceof Error ? err.message : t('后台恢复失败，请检查账号或网络。'));
                        navigation.navigate('MuseAgents', {
                          accountId: nativeBinding.accountId,
                          reauthorize: true,
                        });
                      })
                      .finally(() => {
                        if (mountedRef.current) setReauthorizingNative(false);
                      });
                  }}
                  style={[styles.checkpointPrimary, reauthorizingNative && { opacity: 0.55 }]}
                >
                  <Text style={styles.checkpointPrimaryText}>
                    {nativeBinding.provider === 'muse'
                      ? (reauthorizingNative ? t('正在后台重连…') : t('重新授权登录'))
                      : t('重新验证账号')}
                  </Text>
                </Pressable>
                {nativeBinding.provider === 'cue' ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => navigation.navigate('CueAgents', { accountId: nativeBinding.accountId, loginMethod: 'safari' })}
                    style={styles.checkpointSecondary}
                  >
                    <Text style={styles.checkpointSecondaryText}>{t('Safari 登录')}</Text>
                  </Pressable>
                ) : null}
                {lastUserPrompt ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => {
                      const retryPayload = retryPayloadFor(lastUserMessage, lastTurn);
                      if (retryPayload) delivery(retryPayload);
                    }}
                    style={styles.checkpointSecondary}
                  >
                    <Text style={styles.checkpointSecondaryText}>{t('重试发送')}</Text>
                  </Pressable>
                ) : null}
              </View>
            </View>
          ) : null}

          {meta?.typing || thread.typing ? (() => {
            const workingReceipts = isGroup ? groupMemberReceipts.filter(r => r.state === 'working') : [];
            const activeReceipts = workingReceipts.length > 0
              ? workingReceipts
              : (isGroup ? groupMemberReceipts.filter(r => r.state === 'received' || r.state === 'queued') : []);
            const mentionedTargets = isGroup && activeReceipts.length === 0 && lastUserMessage?.text
              ? mentionedNativeGroupRecipients(lastUserMessage.text, groupMembers)
              : [];
            const activeNames = activeReceipts.length > 0
              ? activeReceipts.map(r => r.name).filter(Boolean)
              : mentionedTargets.map(m => m.name).filter(Boolean);
            const typingBot = isGroup
              ? (activeReceipts[0]
                  ? (groupMemberMap.get(activeReceipts[0].memberId) || botById(activeReceipts[0].memberId))
                  : mentionedTargets[0])
              : bot;
            const typingProvider = typingBot?.nativeBinding?.provider ?? (!isGroup ? nativeBinding?.provider : undefined);
            const typingAccountId = typingBot?.nativeBinding?.accountId ?? (!isGroup ? nativeBinding?.accountId : undefined);
            const typingAvatarStyle = typingBot?.avatarStyle
              || typingBot?.nativeBinding?.avatarStyle
              || (typingProvider === 'muse' ? 'muse-live' : undefined);
            const typingSubject = isGroup && activeNames.length > 0
              ? (activeNames.length === 1
                  ? activeNames[0]
                  : activeNames.length === 2
                    ? `${activeNames[0]}、${activeNames[1]}`
                    : t('{0} 等 {1} 位成员', { 0: activeNames[0], 1: String(activeNames.length) }))
              : thread.name;
            const resolvedToolText = thread.tool ? toolLabel(thread.tool) : '';
            const typingText = resolvedToolText
              ? (isGroup && activeNames.length > 0 && !resolvedToolText.includes(activeNames[0])
                  ? `${activeNames[0]} · ${resolvedToolText}`
                  : resolvedToolText)
              : `${typingSubject} ${t("正在思考")}`;

            return (
            <View style={styles.typingWrap}>
              <Pressable
                disabled={toolSteps.length === 0}
                onPress={() => {
                  userToggledToolsRef.current = true;
                  setToolsExpanded(value => !value);
                }}
                accessibilityRole="button"
                accessibilityState={{ expanded: toolsExpanded }}
                style={({ pressed }) => [styles.typing, pressed && toolSteps.length > 0 && styles.navPressed]}
              >
                <BotAvatar
                  shape={typingBot?.shape ?? 'capsule'}
                  color={typingBot?.color ?? '#4f9d8f'}
                  provider={typingProvider}
                  accountId={typingAccountId}
                  avatarStyle={typingAvatarStyle}
                  size={18}
                  animated
                  active
                  ringColor={C.bg}
                />
                <Text style={styles.typingLabel} numberOfLines={1}>
                  {typingText}
                </Text>
                {toolSteps.length > 0 ? (
                  <View style={styles.toolStepBadge}>
                    <Text style={styles.toolStepBadgeText}>{toolSteps.length}</Text>
                  </View>
                ) : null}
                <TypingDots />
              </Pressable>
              {toolsExpanded && toolSteps.length > 0 ? (
                <View style={styles.toolTimeline}>
                  {toolSteps.map((step, idx) => (
                    <View key={`${step.name}-${idx}`} style={styles.toolTimelineRow}>
                      {step.status === 'done' ? (
                        <CheckIcon size={11} color={C.green} />
                      ) : (
                        <View style={styles.toolTimelineActiveDot} />
                      )}
                      <Text numberOfLines={1} style={styles.toolTimelineText}>
                        {toolLabel(step.name)}
                      </Text>
                    </View>
                  ))}
                </View>
              ) : null}
            </View>
            );
          })() : null}
        </ScrollView>
        {showScrollDown ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('回到底部')}
            onPress={jumpToBottom}
            style={({ pressed }) => [styles.scrollDownBtn, pressed && styles.navPressed]}
          >
            <View style={styles.scrollDownArrow}>
              <ChevronIcon size={13} color={C.text} />
            </View>
            {thread.typing ? <View style={styles.scrollDownDot} /> : null}
          </Pressable>
        ) : null}
        </View>

        {!isGroup ? <TaskDock todos={thread.todos} running={!!thread.typing} /> : null}
        {isMuseBot && yoloAuditEntries.length > 0 && nativeHistoryAccountId ? (
          <MuseYoloAuditCapsule
            entries={yoloAuditEntries}
            onClear={() => clearMuseYoloAudit(nativeHistoryAccountId)}
          />
        ) : null}
        {(isMuseBot || isGroup) && inlineApprovalPrompts.length > 0 ? (
          inlineApprovalPrompts.length > 1 ? (
            <ScrollView
              testID="muse-inline-approvals-list"
              style={styles.museApprovalsScroll}
              nestedScrollEnabled
              showsVerticalScrollIndicator={false}
            >
              {inlineApprovalPrompts.map(ap => {
                const apCtx = resolveMusePromptContext(ap);
                return (
                  <MuseInlineApprovalCard
                    key={ap.id}
                    prompt={ap}
                    senderName={isGroup ? apCtx.botName : undefined}
                    contextText={apCtx.contextText}
                    onResolved={(promptId) => {
                      const acc = ap.accountId || nativeBinding?.accountId;
                      if (acc) dismissMusePrompt?.(acc, promptId);
                      if (musePromptModalId === promptId) setMusePromptModalId(null);
                      if (acc) void refreshMusePrompts?.(acc).catch(() => undefined);
                    }}
                    onOpenModal={(p) => {
                      setAdHocMusePrompt(p);
                      setMusePromptModalId(p.id);
                    }}
                  />
                );
              })}
            </ScrollView>
          ) : (
            <View testID="muse-inline-approvals-list">
              {inlineApprovalPrompts.map(ap => {
                const apCtx = resolveMusePromptContext(ap);
                return (
                  <MuseInlineApprovalCard
                    key={ap.id}
                    prompt={ap}
                    senderName={isGroup ? apCtx.botName : undefined}
                    contextText={apCtx.contextText}
                    onResolved={(promptId) => {
                      const acc = ap.accountId || nativeBinding?.accountId;
                      if (acc) dismissMusePrompt?.(acc, promptId);
                      if (musePromptModalId === promptId) setMusePromptModalId(null);
                      if (acc) void refreshMusePrompts?.(acc).catch(() => undefined);
                    }}
                    onOpenModal={(p) => {
                      setAdHocMusePrompt(p);
                      setMusePromptModalId(p.id);
                    }}
                  />
                );
              })}
            </View>
          )
        ) : (isMuseBot || isGroup) && otherSessionApprovals.length > 0 ? (
          <Pressable
            testID="muse-other-session-approvals-banner"
            accessibilityRole="button"
            onPress={() => {
              const target = otherSessionApprovals[0];
              if (!target) return;
              setAdHocMusePrompt(target);
              setMusePromptModalId(target.id);
            }}
            style={({ pressed }) => [styles.musePromptBanner, pressed && styles.navPressed]}
          >
            <View style={styles.musePromptBannerMain}>
              <ShieldIcon size={16} color={C.blue} />
              <View style={styles.musePromptBannerTextWrap}>
                <Text style={styles.musePromptBannerTitle} numberOfLines={1}>
                  {t('其他会话有 {0} 项待审核', { '0': otherSessionApprovals.length })}
                </Text>
                <Text style={styles.musePromptBannerSub} numberOfLines={1}>
                  {t('点击立即查看并处理，避免任务超时')}
                </Text>
              </View>
            </View>
            <View style={styles.musePromptActionBtn}>
              <Text style={styles.musePromptActionText}>{t('处理')}</Text>
            </View>
          </Pressable>
        ) : null}
        {(isMuseBot || isGroup) && activeMusePrompt ? (
          <View testID="muse-prompt-banner" style={styles.musePromptBanner}>
            <Pressable
              style={styles.musePromptBannerMain}
              onPress={() => setMusePromptModalId(activeMusePrompt.id)}
            >
              <ShieldIcon size={16} color={C.blue} />
              <View style={styles.musePromptBannerTextWrap}>
                <Text style={styles.musePromptBannerTitle} numberOfLines={1}>
                  {`${isGroup && bannerPromptCtx.botName ? `${bannerPromptCtx.botName} · ` : ''}${activeMusePrompt.kind === 'options' ? (activeMusePrompt.title || t('Muse 需要你的选择')) : activeMusePrompt.title}`}
                </Text>
                <Text style={styles.musePromptBannerSub} numberOfLines={2}>
                  {bannerPromptCtx.contextText
                    || (activeMusePrompt.kind === 'approval'
                      ? (activeMusePrompt.summary || activeMusePrompt.reason)
                      : activeMusePrompt.subtitle)
                    || (activeMusePrompt.kind === 'credentials'
                      ? t('Muse 请求安全输入密码或验证码 · 点击填写')
                      : activeMusePrompt.kind === 'api_key'
                        ? t('Muse 请求安全填写 API Key · 点击配置')
                        : activeMusePrompt.kind === 'approval'
                          ? t('Muse 请求确认操作或关联凭证 · 点击处理')
                          : t('Muse 等待你的操作确认 · 点击打开'))}
                </Text>
              </View>
            </Pressable>
            <Pressable
              onPress={() => setMusePromptModalId(activeMusePrompt.id)}
              style={styles.musePromptActionBtn}
            >
              <Text style={styles.musePromptActionText}>{t('处理')}</Text>
            </Pressable>
            <Pressable
              onPress={() => {
                const promptAccountId = activeMusePrompt.accountId || nativeBinding?.accountId;
                if (promptAccountId) {
                  dismissMusePrompt?.(promptAccountId, activeMusePrompt.id, musePromptDismissAliases(activeMusePrompt));
                }
                if (musePromptModalId === activeMusePrompt.id) setMusePromptModalId(null);
              }}
              accessibilityLabel={t('关闭')}
              style={styles.musePromptCloseBtn}
            >
              <CloseIcon size={12} />
            </Pressable>
          </View>
        ) : null}
        {isMuseBot && !keyboardVisible && !activeMusePrompt ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.museQuickBarRow}
            style={styles.museQuickBarWrap}
            testID="muse-composer-quick-bar"
          >
            {([
              { id: 'library', label: t('资源库'), Icon: GridIcon, accent: '#0ea5e9', section: 'spaces' as const },
              { id: 'feed', label: t('动态'), Icon: SparklesIcon, accent: '#7c3aed', section: 'feed' as const },
              { id: 'ideas', label: t('点子'), Icon: LightbulbIcon, accent: '#d97706', section: 'ideas' as const },
              { id: 'goals', label: t('目标'), Icon: PinIcon, accent: '#16a34a', section: 'goals' as const },
            ] as const).map(item => {
              const IconComp = item.Icon;
              return (
                <Pressable
                  key={item.id}
                  testID={`muse-quick-pill-${item.id}`}
                  accessibilityRole="button"
                  onPress={() => {
                    void Haptics.selectionAsync?.().catch(() => undefined);
                    const accId = nativeBinding?.accountId || nativeHistoryAccountId || '';
                    if (accId) {
                      navigation.navigate('MuseLibrary', {
                        accountId: accId,
                        botId: bot?.id,
                        threadId,
                        botName: bot?.name || thread.name,
                        initialSection: item.section,
                      });
                    } else {
                      setMuseInitialFile(null);
                      setMuseSheetTab(item.id === 'library' ? 'artifacts' : item.id);
                      setMuseSheetOpen(true);
                    }
                  }}
                  style={({ pressed }) => [styles.museQuickPill, pressed && { opacity: 0.72 }]}
                >
                  <IconComp size={13} color={item.accent} />
                  <Text style={styles.museQuickPillText}>{item.label}</Text>
                </Pressable>
              );
            })}
          </ScrollView>
        ) : null}
        <Composer
          thread={thread}
          bots={bots}
          onSend={delivery}
          bottomInset={keyboardVisible ? 0 : insets.bottom}
          replyTarget={replyTarget}
          onClearReply={() => setReplyTarget(null)}
          onStartVoiceCall={openOrExpandVoiceCall}
          isMuse={isMuseBot}
          isCue={isCueBot}
          pendingMention={pendingMention}
          onConsumePendingMention={() => setPendingMention(null)}
        />
      </View>

      {!startVoiceCall ? (
        <VoiceCallModal
          visible={voiceCallOpen}
          expandNonce={voiceExpandNonce}
          onClose={() => setVoiceCallOpen(false)}
          onCallEnded={summary => {
            if (summary && (summary.durationSec > 0 || summary.turns.length > 0)) {
              const lastMsg = turns[turns.length - 1];
              addVoiceCallSummary(threadId, {
                durationSec: summary.durationSec,
                turns: summary.turns,
                startedAt: summary.startedAt,
                endedAt: summary.endedAt ?? Date.now(),
                afterMessageId: lastMsg?.id,
              });
            }
            if ((isMuseBot || isCueBot) && nativeBinding?.accountId) {
              void loadNativeHistory(threadId).catch(() => undefined);
            }
          }}
          thread={thread}
          bot={bot}
          messages={turns}
          onSend={text => delivery({ text })}
          onStop={() => stop(thread.id)}
        />
      ) : null}

      {connectorAuthModal ? (
        <Modal
          visible
          animationType="slide"
          presentationStyle="fullScreen"
          onRequestClose={() => setConnectorAuthModal(null)}
        >
          <View style={{ flex: 1, backgroundColor: C.bg, paddingTop: Math.max(8, insets.top), paddingBottom: Math.max(8, insets.bottom) }}>
            <MuseConnectorAuthOverlay
              accountId={connectorAuthModal.accountId}
              connector={{
                id: connectorAuthModal.connectorId,
                name: connectorAuthModal.name,
                connected: false,
              }}
              url={connectorAuthModal.url}
              mode={connectorAuthModal.mode}
              sessionId={connectorAuthModal.sessionId}
              hintText={connectorAuthModal.hintText}
              onClose={() => {
                const { accountId: accId, connectorId: connId, sessionId: sessId } = connectorAuthModal;
                setConnectorAuthModal(null);
                if (accId && connId !== 'muse_link') {
                  void getMuseConnectorDetail(accId, connId, sessId).catch(() => null);
                }
                if (isMuseBot) void loadNativeHistory(threadId).catch(() => undefined);
              }}
              onConnected={() => {
                setConnectorAuthModal(null);
                if (isMuseBot) void loadNativeHistory(threadId).catch(() => undefined);
              }}
            />
          </View>
        </Modal>
      ) : null}

      {(isMuseBot && nativeBinding) || (isGroup && Boolean(openMusePrompt)) ? (
        <MusePromptModal
          visible={Boolean(openMusePrompt)}
          prompt={openMusePrompt}
          senderName={isGroup ? openPromptCtx.botName : undefined}
          contextText={openPromptCtx.contextText}
          onOpenBotChat={isGroup && openPromptCtx.ownerThreadId ? () => navigation.navigate('Chat', { threadId: openPromptCtx.ownerThreadId! }) : undefined}
          onClose={() => {
            const closingPrompt = openMusePrompt;
            const wasAdHoc = Boolean(adHocMusePrompt && closingPrompt && adHocMusePrompt.id === closingPrompt.id);
            setMusePromptModalId(null);
            setAdHocMusePrompt(null);
            if (!wasAdHoc && closingPrompt && (closingPrompt.kind === 'credentials' || closingPrompt.kind === 'api_key')) {
              const modalAccountId = closingPrompt.accountId || nativeBinding?.accountId || '';
              if (modalAccountId) {
                dismissMusePrompt?.(
                  modalAccountId,
                  closingPrompt.id,
                  musePromptDismissAliases(closingPrompt),
                );
              }
            }
          }}
          onCompleted={promptId => {
            const isOptionsPrompt = openMusePrompt?.id === promptId && openMusePrompt.kind === 'options';
            const completedPrompt = openMusePrompt?.id === promptId ? openMusePrompt : null;
            const modalAccountId = completedPrompt?.accountId || nativeBinding?.accountId || '';
            setMusePromptModalId(null);
            setAdHocMusePrompt(null);
            if (modalAccountId) {
              dismissMusePrompt?.(
                modalAccountId,
                promptId,
                completedPrompt ? musePromptDismissAliases(completedPrompt) : undefined,
              );
            }
            if (!isOptionsPrompt) {
              if (isMuseBot && modalAccountId) {
                void loadNativeHistory(threadId).catch(() => undefined);
              }
              if (modalAccountId) {
                void refreshMusePrompts?.(modalAccountId).catch(() => undefined);
              }
            }
          }}
          onSendPrompt={promptText => {
            if (openMusePrompt?.kind === 'options' && openMusePrompt.widgetId && openMusePrompt.accountId) {
              void setMuseWidgetState(openMusePrompt.accountId, openMusePrompt.widgetId, { selectedText: promptText }, 0).catch(() => undefined);
            }
            const outgoing = isGroup && openPromptCtx.botName && !promptText.trim().startsWith('@')
              ? `@${openPromptCtx.botName} ${promptText}`
              : promptText;
            delivery({ text: outgoing });
          }}
        />
      ) : null}

      {isMuseBot && nativeBinding ? (
        <MuseWorkspaceSheet
          visible={museSheetOpen}
          onClose={() => {
            setMuseSheetOpen(false);
            setMuseInitialFile(null);
          }}
          bot={bot}
          thread={thread}
          messages={turns}
          initialTab={museSheetTab}
          initialFile={museInitialFile}
          onSendPrompt={prompt => delivery({ text: prompt })}
          onPreviewImage={(url, title) => setPreviewImage({ url, title })}
          onStartCall={() => {
            setMuseSheetOpen(false);
            setTimeout(() => openOrExpandVoiceCall(), 120);
          }}
          onOpenComputer={() => navigation.navigate('ComputerViewer', { threadId: thread.id })}
          onOpenPhonePilot={() => navigation.navigate('PhonePilot', { accountId: nativeBinding.accountId, botName: bot?.name })}
          onOpenAutomations={() => navigation.navigate('Automations')}
        />
      ) : null}

      {isCueBot && nativeBinding ? (
        <CueWorkspaceSheet
          visible={cueSheetOpen}
          onClose={() => setCueSheetOpen(false)}
          bot={bot}
          thread={thread}
          initialTab={cueSheetTab}
          onPreviewImage={(url, title) => setPreviewImage({ url, title })}
          onStartCall={() => {
            setCueSheetOpen(false);
            setTimeout(() => openOrExpandVoiceCall(), 120);
          }}
          onOpenComputer={() => navigation.navigate('ComputerViewer', { threadId: thread.id })}
          onOpenAutomations={() => navigation.navigate('Automations')}
        />
      ) : null}

      {isCodexBot && bot ? (
        <CodexDesktopSheet
          visible={codexSheetOpen}
          botId={bot.id}
          initialChat={codexSheetInitial}
          onClose={() => {
            setCodexSheetOpen(false);
            setCodexSheetInitial(null);
          }}
          onOpenSupervisor={targetId => {
            navigation.navigate(
              'CodexSupervisor',
              targetId ? { threadId: targetId, connectionUrl: connection.url } : undefined,
            );
          }}
          onAskSupervisor={prompt => delivery({ text: prompt })}
        />
      ) : null}

      {/* The bot itself, from its face at the top of the conversation. */}
      <BotSheet
        visible={botOpen}
        botId={isGroup ? null : (bot?.id ?? null)}
        onClose={() => setBotOpen(false)}
        onOpen={() => setBotOpen(false)}
        onDeleted={() => {
          setBotOpen(false);
          navigation.goBack();
        }}
      />

      <GroupDetailsSheet
        visible={detailsOpen}
        onClose={() => setDetailsOpen(false)}
        threadId={thread.id}
        onLeave={() => navigation.goBack()}
        onModel={() => navigation.navigate('ChatModel', { threadId: thread.id })}
        onUpdated={id => navigation.setParams({ threadId: id })}
      />
      {isGroup ? (
        <GroupMemorySheet
          visible={memorySheetOpen}
          onClose={() => setMemorySheetOpen(false)}
          groupKey={groupMemoryKey || thread.id}
          groupName={thread.name}
          onGoalCleared={clearedGoal => clearGroupGoalPreview?.(thread.id, clearedGoal)}
        />
      ) : null}
      <MessageSheet
        visible={active !== null}
        onClose={() => setActive(null)}
        threadId={thread.id}
        message={active}
        authorName={
          active
            ? active.from === 'user'
              ? t('你')
              : groupMembers.find(member => member.id === active.from)?.name || botById(active.from)?.name || thread.name
            : undefined
        }
        accentColor={
          active && active.from !== 'user'
            ? groupMembers.find(member => member.id === active.from)?.color || botById(active.from)?.color || bot?.color
            : undefined
        }
        canResend={!thread.typing}
        onReply={msg => {
          const sender = msg.from === 'user'
            ? t('你')
            : groupMembers.find(member => member.id === msg.from)?.name || botById(msg.from)?.name || thread.name;
          const accent = msg.from === 'user'
            ? undefined
            : groupMembers.find(member => member.id === msg.from)?.color || botById(msg.from)?.color || bot?.color;
          const bodyText = msg.kind === 'attachment' && msg.attachment ? msg.attachment.name : msg.text;
          setReplyTarget({ author: sender, text: bodyText, accent });
        }}
        onResend={msg => {
          if (thread.typing) return;
          if (msg.from === 'user' && msg.text.trim()) {
            const retryPayload = retryPayloadFor(msg);
            if (retryPayload) delivery(retryPayload);
            return;
          }
          const idx = turns.findIndex(item => item.id === msg.id);
          const precedingUser = idx > 0
            ? [...turns.slice(0, idx)].reverse().find(item => item.from === 'user' && item.text.trim())
            : undefined;
          const retryPayload = retryPayloadFor(precedingUser || lastUserMessage, msg);
          if (retryPayload) delivery(retryPayload);
        }}
      />

      {previewImage ? (
        <Modal
          visible
          transparent
          animationType="fade"
          onRequestClose={() => setPreviewImage(null)}
        >
          <View style={[styles.lightboxRoot, { paddingTop: insets.top + 10, paddingBottom: insets.bottom + 14 }]}>
            <View style={styles.lightboxBar}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('关闭')}
                onPress={() => setPreviewImage(null)}
                style={styles.lightboxBtn}
              >
                <CloseIcon size={15} color="#ffffff" />
              </Pressable>
              <Text numberOfLines={1} style={styles.lightboxTitle}>
                {previewImage.title || t('图片预览')}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('分享')}
                onPress={() => {
                  if (!previewImage.url) return;
                  void Share.share({ url: previewImage.url, message: previewImage.url }).catch(() => undefined);
                }}
                style={styles.lightboxBtn}
              >
                <ExportIcon size={15} color="#ffffff" />
              </Pressable>
            </View>
            <View style={styles.lightboxStage}>
              {Image ? (
                <Image
                  source={{ uri: previewImage.url }}
                  style={styles.lightboxImage}
                  resizeMode="contain"
                />
              ) : null}
            </View>
          </View>
        </Modal>
      ) : null}

      {htmlPreview ? (
        <MuseHtmlViewerModal
          visible
          title={htmlPreview.title || t('交互页面')}
          html={htmlPreview.html || ''}
          onOpenUrl={url => {
            setHtmlPreview(null);
            handleOpenMarkdownLink(url);
          }}
          onSendMessage={text => delivery({ text })}
          onClose={() => setHtmlPreview(null)}
        />
      ) : null}

      {liveMapTarget ? (
        <MuseLiveMapModal
          visible
          target={liveMapTarget}
          onAskMuseRoute={prompt => delivery({ text: prompt })}
          onClose={() => setLiveMapTarget(null)}
        />
      ) : null}

      {spaceWebPreview ? (
        <MuseSpaceWebModal
          visible
          title={spaceWebPreview.title || t('Muse 空间')}
          accountId={spaceWebPreview.accountId || ''}
          sourceUrl={spaceWebPreview.url || ''}
          slug={spaceWebPreview.slug}
          hostMuse={spaceWebPreview.hostMuse}
          spaceId={spaceWebPreview.spaceId}
          isShared={spaceWebPreview.isShared}
          onClose={() => setSpaceWebPreview(null)}
        />
      ) : null}

      {docPreview ? (
        <MuseDocumentViewerModal
          visible
          title={docPreview.title || t('文档预览')}
          extBadge={docPreview.extBadge}
          loading={docPreview.loading}
          text={docPreview.text}
          localUri={docPreview.localUri}
          error={docPreview.error}
          accountId={docPreview.accountId}
          spaceTarget={docPreview.spaceTarget}
          onOpenExternal={docPreview.url && /^https?:\/\//i.test(docPreview.url) ? () => {
            const targetUrl = docPreview.url!;
            setDocPreview(null);
            handleOpenMarkdownLink(targetUrl);
          } : undefined}
          onOpenQuickLook={() => {
            const target = docPreview.localUri || docPreview.path || docPreview.url || '';
            const docAccountId = nativeBinding?.accountId || nativeHistoryAccountId || '';
            if (!target) return;
            if (docPreview.localUri) {
              void presentMuseNativeFilePreview(docPreview.localUri, docPreview.title);
              return;
            }
            void fetchMuseDocWithHints(docAccountId, target, docPreview.title).then(cached => {
              if (cached?.localUri) {
                setDocPreview(curr => curr ? { ...curr, localUri: cached.localUri } : curr);
                void presentMuseNativeFilePreview(cached.localUri, docPreview.title);
              }
            });
          }}
          onSummarize={() => {
            const targetName = docPreview.path || docPreview.title;
            setDocPreview(null);
            delivery({ text: t('请帮我总结工作区文件 {0} 的核心要点：', { '0': targetName }) });
          }}
          onClose={() => setDocPreview(null)}
        />
      ) : null}

      {docLoadingTitle ? (
        <View pointerEvents="none" style={styles.docLoadingToast}>
          <ActivityIndicator size="small" color={C.blue} />
          <Text numberOfLines={1} style={styles.docLoadingToastText}>
            {t('正在打开 {0}…', { '0': docLoadingTitle })}
          </Text>
        </View>
      ) : null}
    </KeyboardAvoidingView>
  );
}

const useStyles = themedStyles(({ C, INK, atmosphere }) => ({
  root: { flex: 1, backgroundColor: C.bg },
  missing: { color: INK.quiet, padding: 20, fontSize: 12 },

  nav: {
    minHeight: 64,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: atmosphere ? 'transparent' : C.bg,
  },
  navLeftGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  navIcon: {
    width: 40, height: 40, flexShrink: 0, alignItems: 'center', justifyContent: 'center', borderRadius: 20,
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.cardRaised,
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.line,
    shadowColor: '#000', shadowOpacity: 0.06, shadowRadius: 12, shadowOffset: { width: 0, height: 3 },
  },
  navBackUnreadDot: {
    position: 'absolute',
    top: -1,
    right: -1,
    width: 10,
    height: 10,
    borderRadius: 5,
    borderWidth: 2,
    borderColor: C.bg,
    backgroundColor: '#22c55e',
  },
  navBackUnreadPill: {
    position: 'absolute',
    top: -3,
    right: -4,
    minWidth: 17,
    height: 17,
    paddingHorizontal: 4,
    borderRadius: 8.5,
    borderWidth: 1.5,
    borderColor: C.bg,
    backgroundColor: '#22c55e',
    alignItems: 'center',
    justifyContent: 'center',
  },
  navBackUnreadText: {
    color: '#ffffff',
    fontSize: 9.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    lineHeight: 11,
  },
  navPressed: { opacity: 0.72, transform: [{ scale: 0.96 }] },
  chatId: {
    flexShrink: 1, minWidth: 0, maxWidth: '100%', minHeight: 40, flexDirection: 'row', alignItems: 'center', gap: 7,
    paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999,
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.cardRaised,
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.line,
    shadowColor: '#000', shadowOpacity: 0.06, shadowRadius: 12, shadowOffset: { width: 0, height: 3 },
  },
  chatTitles: { flexShrink: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 5 },
  chatName: { color: C.text, fontSize: 15, fontWeight: '600', letterSpacing: -0.2, flexShrink: 1 },
  headerBadge: { paddingHorizontal: 6, paddingVertical: 1.5, borderRadius: 99, flexShrink: 0 },
  headerBadgeText: { fontSize: 9.5, fontWeight: '700' },
  navCenter: { flex: 1, minWidth: 0, alignItems: 'center', justifyContent: 'center' },
  navRight: { flexDirection: 'row', alignItems: 'center', flexShrink: 0 },
  navRightCapsule: {
    height: 40,
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 999,
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.cardRaised,
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.line,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOpacity: 0.06,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 3 },
  },
  navCapsuleBtn: {
    width: 33,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
  },
  navCapsuleBtnActive: {
    backgroundColor: '#2563eb16',
  },
  inlineSearchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginHorizontal: 14,
    marginBottom: 8,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 14,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.line,
  },
  inlineSearchInput: {
    flex: 1,
    color: C.text,
    fontSize: 13,
    paddingVertical: 3,
  },
  inlineSearchCount: {
    color: INK.quiet,
    fontSize: 11,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  inlineSearchNavBtn: {
    width: 26,
    height: 26,
    borderRadius: 8,
    backgroundColor: C.field,
    alignItems: 'center',
    justifyContent: 'center',
  },
  inlineSearchNavText: {
    color: C.text,
    fontSize: 10,
    fontWeight: '700',
  },
  inlineSearchCloseBtn: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: C.field,
    alignItems: 'center',
    justifyContent: 'center',
  },
  navCapsuleSep: {
    width: StyleSheet.hairlineWidth,
    height: 18,
    backgroundColor: C.line,
  },
  navPlaceholder: { width: 40, flexShrink: 0 },

  bodyStage: { flex: 1, position: 'relative' },
  body: { flex: 1 },
  scrollDownBtn: {
    position: 'absolute',
    right: 16,
    bottom: 12,
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.border,
    shadowColor: '#0f172a',
    shadowOpacity: 0.12,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
  },
  scrollDownArrow: { transform: [{ rotate: '90deg' }] },
  scrollDownDot: {
    position: 'absolute',
    top: 4,
    right: 4,
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: C.blue,
  },
  bodyContent: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 12 },
  event: { marginBottom: 6, color: INK.faint, fontSize: 12, textAlign: 'center' },
  time: { marginBottom: 20, color: INK.meta, fontSize: 12, textAlign: 'center' },
  timeDivider: {
    marginTop: 6,
    marginBottom: 14,
    color: INK.meta,
    fontSize: 11.5,
    fontWeight: '500',
    textAlign: 'center',
  },
  emptyHero: { alignItems: 'center', paddingTop: 28, paddingBottom: 12, paddingHorizontal: 14, gap: 8 },
  emptyHeroStage: {
    width: 90,
    height: 90,
    borderRadius: 45,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.line,
    shadowColor: '#0f172a',
    shadowOpacity: 0.06,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 },
  },
  emptyHeroStagePressed: { transform: [{ scale: 0.94 }], opacity: 0.88 },
  emptyTitle: { color: C.text, fontSize: 18, fontWeight: '700', letterSpacing: -0.3, marginTop: 4 },
  emptySub: { color: INK.quiet, fontSize: 12.5, fontWeight: '500', marginTop: -2 },
  empty: { color: INK.quiet, fontSize: 12.5, lineHeight: 18.5, textAlign: 'center', maxWidth: 270 },
  starterList: { width: '100%', gap: 8, marginTop: 12 },
  starterChip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: 14,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.line,
    shadowColor: '#0f172a',
    shadowOpacity: 0.04,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
  },
  starterChipText: { flex: 1, color: C.text, fontSize: 13, fontWeight: '500' },
  starterChipArrow: { color: INK.quiet, fontSize: 16, fontWeight: '500' },
  checkpointCard: {
    marginTop: 4,
    marginBottom: 12,
    padding: 13,
    borderRadius: 16,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: '#f59e0b55',
    gap: 10,
  },
  checkpointHeader: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  checkpointEmblem: { width: 34, height: 34, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  checkpointLetter: { fontSize: 15, fontWeight: '800' },
  checkpointTitle: { color: C.text, fontSize: 13.5, fontWeight: '700' },
  checkpointCopy: { color: INK.quiet, fontSize: 11.5, lineHeight: 16 },
  checkpointActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  checkpointPrimary: { paddingHorizontal: 13, paddingVertical: 8, borderRadius: 99, backgroundColor: C.text },
  checkpointPrimaryText: { color: C.bg, fontSize: 12, fontWeight: '600' },
  checkpointSecondary: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 99, backgroundColor: C.field, borderWidth: 1, borderColor: C.line },
  checkpointSecondaryText: { color: C.text, fontSize: 12, fontWeight: '600' },

  msg: { width: '100%', marginBottom: 12 },
  msgSearchMatch: {
    borderRadius: 14,
    backgroundColor: '#2563eb0c',
  },
  msgSearchActive: {
    borderRadius: 14,
    backgroundColor: '#2563eb1e',
    borderWidth: 1,
    borderColor: '#2563eb55',
    padding: 4,
  },
  msgCompact: { marginBottom: 4 },
  msgUser: { alignItems: 'flex-end' },
  msgBot: { alignItems: 'flex-start' },
  msgGroup: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  msgAvatar: {
    width: 30,
    height: 30,
    marginTop: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  msgMuseAvatar: {
    width: 28,
    height: 28,
    marginTop: 3,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  msgAvatarSpacer: { width: 30, flexShrink: 0 },
  msgMuseAvatarSpacer: { width: 28, flexShrink: 0 },
  notice: { alignItems: 'center', paddingHorizontal: 18, paddingVertical: 5 },
  noticeText: { color: C.text2, fontSize: 12, lineHeight: 18, textAlign: 'center' },
  bubbleWrap: { flexShrink: 1, minWidth: 0, maxWidth: '92%', alignItems: 'flex-start' },
  bubbleWrapGroupStretch: { flex: 1 },
  bubbleWrapColStretch: { width: '100%' },
  bubbleWrapUser: { alignItems: 'flex-end', maxWidth: '82%' },

  bubbleHit: { maxWidth: '100%' },
  bubble: { maxWidth: '100%', paddingVertical: 11.5, paddingHorizontal: 14, borderRadius: 20 },
  bubblePressed: { opacity: 0.84 },
  bubbleImage: { paddingVertical: 6, paddingHorizontal: 6 },
  attachImageWrap: { gap: 5 },
  attachImage: { width: 210, height: 150, borderRadius: 15, backgroundColor: C.field },
  attachImageFoot: { paddingHorizontal: 6, paddingBottom: 3, gap: 1 },
  attachImageName: { color: C.text, fontSize: 12, fontWeight: '500' },
  handoffRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 6 },
  handoffPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 99,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.line,
  },
  handoffText: { color: C.text, fontSize: 11.5, fontWeight: '600' },
  bubbleBot: {
    borderBottomLeftRadius: 6,
    backgroundColor: C.bubble,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: C.hairline,
  },
  bubblePlainBot: {
    backgroundColor: 'transparent',
    borderWidth: 0,
    paddingHorizontal: 2,
    paddingVertical: 4,
    maxWidth: '100%',
  },
  bubbleBotContTop: { borderTopLeftRadius: 8 },
  bubbleBotContBottom: { borderBottomLeftRadius: 8 },
  bubbleUser: {
    borderBottomRightRadius: 6,
    backgroundColor: C.text,
    shadowColor: '#000',
    shadowOpacity: 0.08,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
  },
  bubbleUserContTop: { borderTopRightRadius: 8 },
  bubbleUserContBottom: { borderBottomRightRadius: 8 },
  bubbleGroup: { maxWidth: '100%' },
  bubbleGroupBot: { borderTopLeftRadius: 8 },
  bubbleBotText: { color: C.text, fontSize: 16, lineHeight: 23 },
  bubbleUserText: { color: C.bg, fontSize: 16, lineHeight: 23 },
  bubbleFailed: { borderWidth: 1, borderColor: C.border, backgroundColor: C.recording },
  bubbleFailedText: { color: C.recordingInk, fontSize: 16, lineHeight: 23 },
  failedHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 4,
  },
  failedLabel: { color: C.recordingInk, fontSize: 12, fontWeight: '600' },
  failedRetryChip: {
    paddingHorizontal: 8,
    paddingVertical: 2.5,
    borderRadius: 99,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.line,
  },
  failedRetryText: { color: C.text, fontSize: 11, fontWeight: '600' },
  inlineRetryPill: {
    marginTop: 6,
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: 99,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.line,
  },
  inlineRetryText: { color: C.text, fontSize: 12, fontWeight: '600' },
  mention: { backgroundColor: C.mention, borderRadius: 4, fontWeight: '500' },

  attachment: { flexDirection: 'row', alignItems: 'center', gap: 8, minWidth: 150 },
  attachmentCopy: { flexShrink: 1 },
  attachmentSize: { color: INK.quiet, fontSize: 11, marginTop: 1 },
  onPaperQuiet: { color: C.bg, opacity: 0.8 },
  voice: { flexDirection: 'row', alignItems: 'center', gap: 7, minWidth: 130 },
  voiceTime: { color: INK.quiet, fontSize: 11, fontVariant: ['tabular-nums'] },

  author: { marginLeft: 2, marginBottom: 4, color: INK.quiet, fontSize: 11.5, lineHeight: 15, fontWeight: '600' },
  tapback: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    height: 21,
    marginTop: 4,
    paddingHorizontal: 7,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 11,
    backgroundColor: C.bean,
  },
  tapbackEmoji: { fontSize: 11 },
  tapbackCount: { color: INK.quiet, fontSize: 10 },

  typingWrap: { alignSelf: 'flex-start', maxWidth: '88%', marginBottom: 8, gap: 6 },
  typing: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 11,
    paddingVertical: 6.5,
    borderRadius: 16,
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.bubble,
    borderWidth: atmosphere ? 1 : StyleSheet.hairlineWidth,
    borderColor: atmosphere ? atmosphere.glassBorder : C.hairline,
    shadowColor: '#0f172a',
    shadowOpacity: atmosphere ? 0.06 : 0.04,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
  },
  typingLabel: { flexShrink: 1, color: INK.quiet, fontSize: 12, fontWeight: '500' },
  toolStepBadge: {
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 5,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.field,
  },
  toolStepBadgeText: { color: INK.quiet, fontSize: 10, fontWeight: '700' },
  toolTimeline: {
    borderRadius: 12,
    paddingHorizontal: 11,
    paddingVertical: 8,
    backgroundColor: C.cardRaised,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: C.line,
    gap: 5,
  },
  toolTimelineRow: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  toolTimelineActiveDot: { width: 7, height: 7, borderRadius: 3.5, backgroundColor: C.blue, marginHorizontal: 2 },
  toolTimelineText: { flex: 1, color: C.text2, fontSize: 11.5 },
  lightboxRoot: { flex: 1, backgroundColor: 'rgba(6,8,12,0.95)', paddingHorizontal: 16 },
  lightboxBar: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 12 },
  lightboxBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.14)',
  },
  lightboxTitle: { flex: 1, color: '#ffffff', fontSize: 14, fontWeight: '600', textAlign: 'center' },
  lightboxStage: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  lightboxImage: { width: '100%', height: '100%' },
  codexBarWrap: {
    paddingHorizontal: 14,
    paddingBottom: 8,
    backgroundColor: atmosphere ? 'transparent' : C.bg,
  },
  codexBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 15,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.hairline,
    shadowColor: '#0f172a',
    shadowOpacity: 0.04,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
  },
  codexBarIcon: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.selected,
  },
  codexBarCopy: { flex: 1, minWidth: 0, gap: 1 },
  codexBarTitle: { color: C.text, fontSize: 13, lineHeight: 17, fontWeight: '600' },
  codexBarSub: { color: INK.quiet, fontSize: 11, lineHeight: 15 },
  codexBarPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 99,
    backgroundColor: C.selected,
  },
  codexBarPillText: { color: C.green, fontSize: 11.5, fontWeight: '700' },
  museBarIcon: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.field,
  },
  museHeroOrb: {
    width: 96,
    height: 96,
    borderRadius: 48,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.hairline,
    boxShadow: '0px 8px 24px rgba(15,23,42,0.06)',
  },
  museHeroActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 8,
  },
  museHeroHubPill: {
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderRadius: 99,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.line,
  },
  museHeroHubPillText: {
    color: C.text,
    fontSize: 12,
    fontWeight: '600',
  },
  museEnableLivePill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 99,
    backgroundColor: '#2563eb16',
    borderWidth: 1,
    borderColor: '#2563eb44',
  },
  museEnableLiveText: {
    color: '#2563eb',
    fontSize: 12,
    fontWeight: '700',
  },
  artifactStack: {
    gap: 7,
    marginTop: 6,
    alignSelf: 'stretch',
  },
  artifactRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 6,
  },
  artifactChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    maxWidth: '92%',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 12,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.line,
  },
  artifactChipText: { color: C.text, fontSize: 11.5, fontWeight: '600', maxWidth: 190 },
  actionCardList: {
    gap: 8,
    marginTop: 6,
    width: '100%',
    maxWidth: 276,
  },
  actionCard: {
    gap: 10,
    paddingHorizontal: 13,
    paddingVertical: 12,
    borderRadius: 20,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.line,
  },
  actionCardHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  actionCardIcon: {
    width: 36,
    height: 36,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.field,
  },
  actionCardMeta: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
  actionCardTitle: {
    color: C.text,
    fontSize: 14,
    fontWeight: '700',
  },
  actionCardSub: {
    color: C.text2,
    fontSize: 12,
  },
  actionCardBtn: {
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.field,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: C.line,
  },
  actionCardBtnDone: {
    backgroundColor: '#10b98118',
    borderColor: '#10b98144',
  },
  actionCardBtnText: {
    color: C.text,
    fontSize: 13,
    fontWeight: '600',
  },
  actionCardBtnTextDone: {
    color: '#10b981',
  },
  museApprovalsScroll: {
    maxHeight: 280,
  },
  musePromptBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 12,
    marginBottom: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 14,
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.blue,
  },
  musePromptBannerMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
  },
  musePromptBannerTextWrap: {
    flex: 1,
  },
  musePromptBannerTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: C.text,
  },
  musePromptBannerSub: {
    fontSize: 11.5,
    color: C.text2,
    marginTop: 1,
  },
  musePromptActionBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 9,
    backgroundColor: C.blue,
  },
  musePromptActionText: {
    color: '#ffffff',
    fontSize: 12,
    fontWeight: '700',
  },
  museQuickBarWrap: {
    flexGrow: 0,
    marginBottom: 6,
  },
  museQuickBarRow: {
    paddingHorizontal: 14,
    gap: 8,
    alignItems: 'center',
  },
  museQuickPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.cardRaised,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: atmosphere ? atmosphere.glassBorder : C.line,
  },
  museQuickPillText: {
    color: C.text2,
    fontSize: 12.5,
    fontWeight: '600',
  },
  musePromptCloseBtn: {
    padding: 4,
  },
  groupMemoryDot: {
    position: 'absolute',
    top: 7,
    right: 6,
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: C.blue,
  },
  groupStatusStripScroll: {
    flexGrow: 0,
    borderBottomWidth: atmosphere ? 0 : StyleSheet.hairlineWidth,
    borderBottomColor: C.hairline,
    backgroundColor: atmosphere ? 'transparent' : C.bg,
  },
  groupStatusStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 7,
  },
  groupStatusChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 4.5,
    borderRadius: 99,
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.cardRaised,
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.hairline,
    maxWidth: 185,
  },
  groupStatusChipAlert: {
    backgroundColor: '#f59e0b14',
    borderColor: '#f59e0b66',
  },
  groupStatusChipFailed: {
    backgroundColor: '#dc262610',
    borderColor: '#dc262640',
  },
  groupStatusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  groupStatusName: {
    color: C.text,
    fontSize: 11.5,
    fontWeight: '600',
    flexShrink: 1,
  },
  groupStatusLabel: {
    fontSize: 11,
    fontWeight: '700',
  },
  loadEarlierBtn: {
    alignSelf: 'center',
    marginTop: 6,
    marginBottom: 10,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.cardRaised,
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.line,
  },
  loadEarlierText: {
    color: C.text2,
    fontSize: 12,
    fontWeight: '600',
  },
  docLoadingToast: {
    position: 'absolute',
    alignSelf: 'center',
    bottom: 96,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 999,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.line,
    shadowColor: '#000000',
    shadowOpacity: 0.16,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
  },
  docLoadingToastText: {
    color: C.text,
    fontSize: 12.5,
    fontWeight: '600',
    maxWidth: 240,
  },
}), false);
/** Friendly label for the tool or live status a bot is running, without raw MCP names. */
function toolLabel(tool: string): string {
  const trimmed = tool.trim();
  if (/^(正在|Connecting|Searching|Browsing|Running|Calling|Waiting|Thinking|Reading|Working|Contacting|Managing|Viewing)/i.test(trimmed)) {
    return trimmed;
  }
  const name = trimmed.startsWith('mcp__') ? trimmed.split('__').slice(2).join('__') || trimmed : trimmed;
  if (trimmed.startsWith('mcp__hermes_agents__')) {
    if (name === 'message_agent') return t('正在联系其他智能体');
    if (name === 'list_agents' || name === 'list_created') return t('正在查看其他智能体');
    return t('正在管理智能体');
  }
  return t("正在使用工具：{0}", {"0": name});
}

