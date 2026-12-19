import { t, useTranslation, localeTag } from './i18n';
import { localizeDemo } from './i18n/demo';
import { modelForTurn, readModelPick, withModelPick, type ModelRef } from './modelSelection';
import { profileNameFor } from './botNames';
import type { CodexChat, CodexChatMessage, CodexSidebar, CodexSupervisorStatus, CodexWatchSpec } from './codexSupervisor';
import { readChatPreferences, withChatPreferences, type ChatPreferences } from './chatPreferences';
import { type Schedule } from './schedules';
import { watchTurn, type TurnWatch, type RunSnapshot } from './turnRecovery';
import {
  attachReplyNotificationAvatar,
  createReplyNotifier,
  detectNewNativeAssistantReply,
  emitForegroundReplyBanner,
  shouldNotifyFreshIdleReply,
  type ReplyNotice,
} from './replyNotifications';
import { createReplySpeaker } from './replySpeech';
import { maxSpeechLength, speakReply, stopReplySpeech } from './speechDevice';
import { installReplyNotificationHandler, notificationAccess, presentReplyNotification } from './notificationDevice';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { AppState, Platform } from 'react-native';
import {
  BOTS,
  MESSAGES,
  PREFS,
  THREADS,
  DEFAULT_MODEL,
  type Bot,
  type Message,
  type MessageArtifact,
  type Prefs,
  type Thread,
} from './data';
import type { BloubShape } from './bloubFrames';
import { attachMuseBindingSession, autoEnsureBindingsForConnectedAccounts, nativeQuotaLabel, persistNativeBinding, readCrossSpaceMuseSessionId, readNativeBindings, refreshNativeAccountQuota, removeNativeBinding, saveCrossSpaceMuseSessionId, updateNativeBindingCrossSpace, updateNativeBotPresentation, updateNativeBindingsForAccount, type NativeBinding } from './nativeAgents';
import { applyNativeProxyConfig, readNativeProxyConfig } from './nativeProxy';
import { getCachedMuseLiveAvatarAsset, looksLikeMuseAvatarRedesign, refreshMuseLiveAvatarAsset, resolveMuseLiveAvatarAsset } from './components/MuseLiveAvatar';
import {
  cueNative,
  deleteCueSchedule,
  listCueSchedules,
  prepareCueAttachment,
  toggleCueSchedule,
  type CueUploadedAttachment,
} from './cueNative';
import { parseCueSocketEvent } from './cueAdapter';
import { addMuseGatewayListener, cancelMuseChat, createMuseAccountSession, isMuseCommentaryEvent, isMuseLazySessionId, listMuseAccountSessions, listMuseApprovals, mergeMessageArtifacts, mergeNativeHistoryMessages, museNative, museNodeId, museJson, prepareMuseAttachmentItem, museEventName, museEventText, museEventArtifacts, museEventPayload, museEventSessionId, museEventUserMessageId, museEventMessageId, museEventTimestampMs, museEventSequence, museEventActivityCode, museActivityBusy, museTurnCanSettle, museEventToolInfo, museActivityLabelKey, museStreamAck, museStreamAckError, museAssistantReplyAfterAck, museHistoryTurnStatus, museEventInteractivePrompts, museWidgetCompletedId, type MuseChatItem } from './museNative';
import { readNativeGroupSnapshot, removeNativeGroupSnapshot, writeNativeGroupSnapshot } from './nativeGroupStorage';
import { autoUpdateGroupMemoryFromReply, formatGroupSharedMemoryForPrompt, getCachedGroupSharedMemory, readGroupSharedMemory } from './groupMemory';
import { patchMemberReceipt } from './groupMemberStatus';
import { canonicalizeNativeGroupBindings, clearInterruptedGroupTurns, groupHasEnoughMembers, nativeGroupHostSessionKey, nativeGroupMuseSessionId, NATIVE_GROUP_TURN_LIMIT, runNativeGroupRound, withUpdatedGroupMemberBinding, withoutGroupMember } from './nativeGroup';
import { createNativeQueueAbortSignal, withNativeSessionQueue } from './nativeSessionQueue';
import { buildNativeRelayAgents, createNativeRelayLoop, extractCrossSpaceHermesTarget, formatCrossSpacePromptForNative } from './nativeRelay';
import { normalizeDepartmentName, readLocalBotSections, registerDepartment, writeLocalBotSection } from './departments';
import { normalizeEpochSec, relativeTime } from './time';
export { relativeTime };
import { clearHermesHostSnapshot, KEEP_RECENT_MESSAGES_ON_CLEAN, pruneLocalCacheKeepingRecent, readHermesSnapshot, writeHermesSnapshot } from './hermesCache';
import { loadCueThreadHistory, loadMuseThreadHistory } from './providers';
import { isPhonePilotInternalReplyText, isPhonePilotSessionId } from './phonePilot';
import { clearDraft } from './drafts';
import {
  appendOutgoingMessage,
  buildNativeGroupSnapshotPayload,
  canonicalNativeBindings,
  createLivenessWatchdog,
  cuePendingKey,
  groupThread,
  hostOf,
  isPersistableNativeGroup,
  isTransientMuseGatewayError,
  mergeRefreshedBotMessages,
  MUSE_CHAT_CAPABILITIES,
  museReplyText,
  nativeBindingToBot,
  previewOf,
  pruneCachedMessagesByThread,
  readSaved,
  reconcileGroupGoalCleared,
  reconcileGroupThreadPreview,
  reconcileThreadAfterMessageRemoval,
  relayDeviceIdFor,
  resetClearedBotThread,
  resumeNativePendingOnForeground,
  setWatchdogForegroundState,
  slug,
  toBot,
  toMessages,
  uniqueId,
  withGroupMemberTimeout,
  writeSaved,
} from './store/helpers';
import type {
  Connection,
  ConnectionStatus,
  MusePendingEntry,
  NativePendingEntry,
  NewBot,
  NewGroup,
  Outgoing,
  Saved,
  Store,
  Toggles,
} from './store/types';
import { useBotAdmin } from './store/useBotAdmin';
import { useCodexBridge } from './store/useCodexBridge';
import { useMusePrompts } from './store/useMusePrompts';
import { useNativeTargets } from './store/useNativeTargets';
import { useVoiceCallStore } from './store/useVoiceCallStore';

export type { Toggles, ConnectionStatus, Connection, Store };

import {
  BridgeError,
  bridgeHealth,
  bridgePair,
  createBridgeClient,
  normalizeUrl,
  type BridgeBot,
  type BridgeClient,
  type BridgeDevice,
  type BridgeModels,
  type BridgeRun,
  type BridgeSession,
  type BridgeGroup,
  type BridgeGroupRun,
  type GroupRunRef,
  type NativeRelayRequest,
} from './api';

const StoreContext = createContext<Store | null>(null);

export function StoreProvider({ children }: { children: ReactNode }) {
  const { language } = useTranslation();
  const demo = useRef({
    bots: Object.values(BOTS),
    threads: THREADS,
    messages: MESSAGES,
  });

  const [bots, setBots] = useState<Bot[]>(demo.current.bots);
  const [threads, setThreads] = useState<Thread[]>(demo.current.threads);
  const [messages, setMessages] = useState<Record<string, Message[]>>(demo.current.messages);
  const [prefs, setPrefs] = useState<Prefs>(PREFS);
  const [toggles, setToggles] = useState<Toggles>({
    haptics: true,
  });
  const [connection, setConnection] = useState<Connection>({
    status: 'offline',
    url: '',
    device: '',
    model: '',
    provider: '',
  });
  const [devices, setDevices] = useState<BridgeDevice[]>([]);
  const [modelOptions, setModelOptions] = useState<Record<string, BridgeModels>>({});
  const [modelPicks, setModelPicks] = useState<Record<string, ModelRef>>({});
  const [pinnedOrder, setPinnedOrder] = useState<string[]>([]);
  const pinnedOrderRef = useRef<string[]>([]);
  const localPinnedRef = useRef<Record<string, boolean>>({});
  const snapshotCacheTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const nativeBotsLoaded = useRef(false);
  const nativeGroupsRestored = useRef(false);
  const [nativeGroupsHydrated, setNativeGroupsHydrated] = useState(false);
  const [appActive, setAppActive] = useState(() => !AppState.currentState || AppState.currentState === 'active');
  const { activeCall, startVoiceCall, endVoiceCall } = useVoiceCallStore();
  const relayWasActiveRef = useRef(false);
  const [chatPreferences, setChatPreferences] = useState<Record<string, ChatPreferences>>({});
  const chatPreferencesRef = useRef(chatPreferences);
  const viewingThreadRef = useRef<string | null>(null);
  const optionsRef = useRef(modelOptions);
  const picksRef = useRef(modelPicks);
  const profilesRef = useRef<Record<string, string>>({});
  const modelWrites = useRef<Promise<unknown>>(Promise.resolve());

  const client = useRef<BridgeClient | null>(null);
  const savedRef = useRef<Saved | null>(null);
  const turnsRef = useRef<Record<string, () => void>>({});
  const watchesRef = useRef<Record<string, TurnWatch>>({});
  const revisionsRef = useRef<Record<string, number>>({});
  const syncRef = useRef<{ key: string; work: Promise<void> } | null>(null);
  const syncGeneration = useRef(0);
  const nativeHistoryGeneration = useRef<Record<string, number>>({});
  const nativeHistoryLoader = useRef<(threadId: string) => Promise<void>>(async () => undefined);
  const threadsRef = useRef<Thread[]>(threads);
  const messagesRef = useRef<Record<string, Message[]>>(messages);
  const botsRef = useRef<Bot[]>(bots);
  const modelRefreshedAtRef = useRef<Record<string, number>>({});
  const pendingBotCreatesRef = useRef<Record<string, Promise<{ botId: string; sessionId?: string } | undefined>>>({});
  const nativePendingRef = useRef<Record<string, NativePendingEntry>>({});
  const musePendingRef = useRef<Record<string, MusePendingEntry>>({});
  const museAvatarRefreshAtRef = useRef<Record<string, number>>({});
  const museAvatarFollowUpRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const scheduleMuseAvatarRefresh = useCallback((accountId?: string, followUpMs?: number) => {
    const cleanId = (accountId || '').trim();
    if (!cleanId) return;
    const isGenerating = (asset?: { switchingTo?: string; waitingFor?: string[] } | null) =>
      Boolean(asset?.switchingTo || (asset?.waitingFor && asset.waitingFor.length > 0));
    const scheduleStage = (delays: number[], index: number) => {
      if (index >= delays.length) return;
      if (museAvatarFollowUpRef.current[cleanId]) {
        clearTimeout(museAvatarFollowUpRef.current[cleanId]);
      }
      museAvatarFollowUpRef.current[cleanId] = setTimeout(() => {
        delete museAvatarFollowUpRef.current[cleanId];
        museAvatarRefreshAtRef.current[cleanId] = Date.now();
        void refreshMuseLiveAvatarAsset(cleanId)
          .then((asset) => {
            if (isGenerating(asset)) {
              scheduleStage(delays, index + 1);
            }
          })
          .catch(() => undefined);
      }, delays[index]);
    };
    const now = Date.now();
    const last = museAvatarRefreshAtRef.current[cleanId] || 0;
    const extraDelays = followUpMs && followUpMs > 0 ? [followUpMs, 15000, 40000] : [6000, 20000, 50000];
    if (now - last >= 2000) {
      museAvatarRefreshAtRef.current[cleanId] = now;
      void refreshMuseLiveAvatarAsset(cleanId)
        .then((asset) => {
          if (isGenerating(asset) && !(followUpMs && followUpMs > 0)) {
            scheduleStage([6000, 20000, 50000], 0);
          }
        })
        .catch(() => undefined);
    }
    if (followUpMs && followUpMs > 0) {
      scheduleStage(extraDelays, 0);
    }
  }, []);
  const museEventHandlerRef = useRef<(event: { accountId?: string; requestId: string; line: string }) => void>(() => {});
  const museSubscriptionsRef = useRef<Set<string>>(new Set());
  const museSubscriptionInFlightRef = useRef<Record<string, Promise<string>>>({});
  const {
    upsertMusePrompts,
    musePromptsForAccount,
    dismissMusePrompt,
    dismissMuseOptionsForSession,
    refreshMusePrompts,
    scheduleRefreshMusePrompts,
  } = useMusePrompts(listMuseApprovals);
  const museIdleSyncTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  botsRef.current = bots;

  const nativeBindingPreview = (binding: NativeBinding) => {
    const host = binding.accountEmail || (binding.provider === 'cue' ? 'cue.im' : 'muse.ai');
    const quota = nativeQuotaLabel(binding.quota);
    return `${t('手机独立直连')} · ${host}${quota ? ` · ${quota}` : ''}`;
  };

  const reloadNativeBindings = useCallback(async () => {
    const rows = await readNativeBindings();
    const canonicalRows = canonicalNativeBindings(rows);
    const byId = new Map(rows.map(binding => [binding.id, binding]));
    setBots(current => {
      const updated = current.map(bot => {
        const binding = bot.nativeBinding ? byId.get(bot.nativeBinding.id) : undefined;
        if (!binding) return bot;
        return {
          ...bot,
          name: binding.name,
          section: binding.section,
          shape: binding.avatarShape || bot.shape,
          color: binding.avatarColor || bot.color,
          avatarStyle: binding.avatarStyle ?? bot.avatarStyle,
          permissions: {
            crossSpace: binding.crossSpace !== false,
            manageCreated: false,
          },
          nativeBinding: binding,
        };
      });
      const existing = new Set(updated.map(bot => bot.id));
      const additions = canonicalRows.filter(binding => !existing.has(binding.id)).map(nativeBindingToBot);
      const next = additions.length ? [...updated, ...additions] : updated;
      botsRef.current = next;
      return next;
    });
    setThreads(current => {
      const updated = current.map(thread => {
        if (thread.kind === 'bot') {
          const bot = botsRef.current.find(item => item.id === thread.botId);
          const binding = (bot?.nativeBinding ? byId.get(bot.nativeBinding.id) : undefined) || byId.get(thread.botId);
          return binding ? {
            ...thread,
            name: binding.name,
            section: binding.section,
            sessionId: binding.sessionId || thread.sessionId,
            preview: (thread.lastActivityAt || (messagesRef.current[thread.id]?.length ?? 0) > 0)
              ? thread.preview
              : nativeBindingPreview(binding),
          } : thread;
        }
        const nativeMembers = (thread.nativeMembers || []).map(member => byId.get(member.id) || member);
        return nativeMembers.length ? { ...thread, nativeMembers } : thread;
      });
      const existingIds = new Set(updated.map(thread => thread.id));
      const additions = canonicalRows.filter(binding => !existingIds.has(`bot:${binding.id}`)).map(binding => ({
        id: `bot:${binding.id}`,
        kind: 'bot' as const,
        botId: binding.id,
        name: binding.name,
        section: binding.section,
        preview: nativeBindingPreview(binding),
        time: '',
        threadModel: '',
        sessionId: binding.sessionId,
      }));
      const next = additions.length ? [...additions, ...updated] : updated;
      threadsRef.current = next;
      return next;
    });
  }, []);

  const {
    refreshNativeQuotaInBackground,
    setNativeBotTarget,
    createNativeBotSession,
    deleteNativeBotSession,
    refreshNativeBotTargets,
    listNativeBotTargets,
  } = useNativeTargets({
    botsRef,
    nativeHistoryGeneration,
    nativeHistoryLoader,
    setMessages,
    setBots,
    setThreads,
    reloadNativeBindings,
    cueNative,
  });

  useEffect(() => {
    if (nativeBotsLoaded.current) return;
    nativeBotsLoaded.current = true;
    void readNativeProxyConfig().then(applyNativeProxyConfig).catch(() => undefined);
    void autoEnsureBindingsForConnectedAccounts()
      .catch(() => undefined)
      .then(() => Promise.all([readNativeBindings(), readNativeGroupSnapshot(), readLocalBotSections(), readHermesSnapshot()]))
      .then(([rows, snapshot, localSections, hermesSnap]) => {
      const canonicalRows = canonicalNativeBindings(rows);
      const groups = canonicalizeNativeGroupBindings(snapshot.threads.map(clearInterruptedGroupTurns), rows);
      localPinnedRef.current = { ...hermesSnap.localPinned, ...localPinnedRef.current };
      if (!pinnedOrderRef.current.length && hermesSnap.pinnedOrder.length) {
        pinnedOrderRef.current = hermesSnap.pinnedOrder;
        setPinnedOrder(hermesSnap.pinnedOrder);
      }
      const applyLocalSections = syncedRef.current === null && Object.keys(localSections).length > 0;
      setBots(current => {
        const hydrated = applyLocalSections
          ? current.map(bot => (!bot.nativeBinding && localSections[bot.id] && !bot.section ? { ...bot, section: localSections[bot.id] } : bot))
          : current;
        const existing = new Set(hydrated.map(bot => bot.id));
        const additions = canonicalRows.filter(binding => !existing.has(binding.id)).map(nativeBindingToBot);
        return additions.length ? [...hydrated, ...additions] : hydrated;
      });
      setThreads(current => {
        const hydrated = applyLocalSections
          ? current.map(thread => (thread.kind === 'bot' && localSections[thread.botId] && !thread.section ? { ...thread, section: localSections[thread.botId] } : thread))
          : current;
        const existing = new Set([...hydrated, ...groups].map(thread => thread.id));
        const additions = canonicalRows.filter(binding => !existing.has(`bot:${binding.id}`)).map(binding => {
          const cachedMsgs = hermesSnap.messages[`bot:${binding.id}`];
          const lastCached = cachedMsgs?.length ? cachedMsgs[cachedMsgs.length - 1] : undefined;
          const cachedEpoch = normalizeEpochSec(lastCached?.createdAt);
          return {
            id: `bot:${binding.id}`,
            kind: 'bot' as const,
            botId: binding.id,
            name: binding.name,
            section: binding.section,
            pinned: localPinnedRef.current[`bot:${binding.id}`] === true,
            preview: lastCached?.text ? lastCached.text.replace(/\s+/g, ' ').trim().slice(0, 90) : nativeBindingPreview(binding),
            lastActivityAt: cachedEpoch || undefined,
            time: cachedEpoch ? relativeTime(cachedEpoch) : '',
            threadModel: '',
            sessionId: binding.sessionId,
          };
        });
        const currentIds = new Set(hydrated.map(thread => thread.id));
        const restoredGroups = groups
          .filter(group => !currentIds.has(group.id))
          .map(group => ({ ...reconcileGroupThreadPreview(group, snapshot.messages[group.id] || []), pinned: localPinnedRef.current[group.id] ?? group.pinned }));
        const next = [...additions, ...restoredGroups, ...hydrated];
        threadsRef.current = next;
        return next;
      });
      setMessages(current => {
        const next = { ...current };
        groups.forEach(group => { next[group.id] = snapshot.messages[group.id] || next[group.id] || []; });
        for (const binding of canonicalRows) {
          const tid = `bot:${binding.id}`;
          if ((!next[tid] || !next[tid].length) && hermesSnap.messages[tid]?.length) {
            next[tid] = hermesSnap.messages[tid];
          }
        }
        return next;
      });
      setNativeGroupsHydrated(true);
      nativeGroupsRestored.current = true;
    }).catch(() => undefined);
  }, []);
  const connectionRef = useRef(connection);
  /** The pairing this phone last synced with; a later failed refresh keeps it usable. */
  const syncedRef = useRef<string | null>(null);
  const currentReply = useCallback((reply: Pick<ReplyNotice, 'host' | 'threadId' | 'botId' | 'sessionId'>) => {
    const isNativeHost = reply.host === 'native:muse' || reply.host === 'native:cue' || reply.host === 'native:group';
    if (!isNativeHost && client.current?.baseUrl !== reply.host) return false;
    const thread = threadsRef.current.find(row => row.id === reply.threadId);
    if (!thread) return false;
    if (reply.host === 'native:group') return thread.kind === 'group';
    if (isNativeHost) return thread.kind !== 'group' && thread.botId === reply.botId;
    return thread.kind === 'group'
      ? thread.members?.includes(reply.botId) === true && thread.memberSessions?.[reply.botId] === reply.sessionId
      : thread.botId === reply.botId && thread.sessionId === reply.sessionId;
  }, []);
  const [replySpeaker] = useState(() => createReplySpeaker({
    state: reply => ({ host: client.current?.baseUrl,
      enabled: currentReply(reply) && chatPreferencesRef.current[reply.botId]?.readAloud === true,
      foreground: AppState.currentState === 'active', viewingThread: viewingThreadRef.current }),
    maxLength: maxSpeechLength, speak: speakReply, stop: stopReplySpeech,
  }));
  const setViewingThread = useCallback((id: string | null) => {
    viewingThreadRef.current = id;
    replySpeaker.reconcile();
  }, [replySpeaker]);
  useEffect(() => { replySpeaker.reconcile(); }, [chatPreferences, connection, replySpeaker]);
  const [replyNotifier] = useState(() => createReplyNotifier({
    state: notice => ({
      eligible: currentReply(notice),
      enabled: currentReply(notice) && chatPreferencesRef.current[notice.botId]?.notifications !== false,
      foreground: !AppState.currentState || AppState.currentState === 'active',
      viewingThread: viewingThreadRef.current,
    }),
    allowed: async () => await notificationAccess() === 'allowed',
    present: notice => presentReplyNotification(attachReplyNotificationAvatar(notice, botsRef.current, getCachedMuseLiveAvatarAsset)),
    onUnread: notice => {
      setThreads(current => current.map(row => row.id === notice.threadId ? { ...row, unread: true, unreadCount: (row.unreadCount || 0) + 1 } : row));
      if (
        (!AppState.currentState || AppState.currentState === 'active') &&
        viewingThreadRef.current !== notice.threadId &&
        chatPreferencesRef.current[notice.botId]?.notifications !== false
      ) {
        emitForegroundReplyBanner(attachReplyNotificationAvatar(notice, botsRef.current, getCachedMuseLiveAvatarAsset));
      }
    },
  }));
  useEffect(() => installReplyNotificationHandler(notice =>
    currentReply(notice) && chatPreferencesRef.current[notice.botId]?.notifications !== false &&
    AppState.currentState !== 'active'), []);
  useEffect(() => {
    threadsRef.current = threads;
  }, [threads]);
  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);
  useEffect(() => {
    if (!nativeGroupsRestored.current || !nativeGroupsHydrated) return;
    void writeNativeGroupSnapshot(buildNativeGroupSnapshotPayload(threads, messages, botsRef.current)).catch(() => undefined);
  }, [threads, messages, nativeGroupsHydrated]);
  useEffect(() => {
    connectionRef.current = connection;
  }, [connection]);

  useEffect(() => {
    pinnedOrderRef.current = pinnedOrder;
  }, [pinnedOrder]);

  useEffect(() => {
    const active = client.current;
    const hostUrl = active?.baseUrl || savedRef.current?.url || '';
    if (!hostUrl && !bots.some(bot => bot.nativeBinding)) return;
    if (snapshotCacheTimerRef.current) clearTimeout(snapshotCacheTimerRef.current);
    const streamingNow = threads.some(thread => thread.typing);
    snapshotCacheTimerRef.current = setTimeout(() => {
      const serverBots = active ? botsRef.current.filter(bot => !bot.nativeBinding) : undefined;
      const serverThreads = active
        ? threadsRef.current.filter(thread => !thread.localGroup && !botsRef.current.find(bot => bot.id === thread.botId)?.nativeBinding)
        : undefined;
      void writeHermesSnapshot({
        ...(active ? { hostUrl, bots: serverBots, threads: serverThreads, modelPicks: picksRef.current, chatPreferences: chatPreferencesRef.current } : {}),
        messages: messagesRef.current,
        pinnedOrder: pinnedOrderRef.current,
        localPinned: localPinnedRef.current,
      }).catch(() => undefined);
    }, streamingNow ? 1800 : 450);
    return () => {
      if (snapshotCacheTimerRef.current) clearTimeout(snapshotCacheTimerRef.current);
    };
  }, [bots, threads, messages, pinnedOrder, modelPicks, chatPreferences]);

  const patchNativeThread = useCallback((threadId: string, text: string, finish = true, activitySec?: number) => {
    const preview = text.replace(/\s+/g, ' ').trim().slice(0, 90);
    const cleanEpoch = activitySec ? normalizeEpochSec(activitySec) : (finish ? Math.floor(Date.now() / 1000) : 0);
    setThreads(current => current.map(thread => {
      if (thread.id !== threadId) return thread;
      const nextEpoch = cleanEpoch ? Math.max(thread.lastActivityAt || 0, cleanEpoch) : (thread.lastActivityAt || 0);
      return {
        ...thread,
        preview,
        ...(nextEpoch ? { lastActivityAt: nextEpoch, time: relativeTime(nextEpoch) } : {}),
        ...(finish ? { typing: false, tool: undefined, toolHistory: undefined } : {}),
      };
    }));
  }, []);

  useEffect(() => {
    const subscription = cueNative.addSocketListener(event => {
      if (event.sessionId && (event.type === 'error' || event.type === 'close')) {
        const key = cuePendingKey(event.accountId || '', event.sessionId);
        const pending = nativePendingRef.current[key];
        if (pending) {
          delete nativePendingRef.current[key];
          pending.reject?.(new Error(event.error || t('Cue 实时连接已关闭，请重试。')));
        }
        return;
      }
      if (event.sessionId && event.type === 'sent') {
        const key = cuePendingKey(event.accountId || '', event.sessionId);
        const pending = nativePendingRef.current[key];
        if (pending) {
          pending.sent = true;
          pending.lastDeltaAt = Date.now();
        }
        return;
      }
      if (event.type !== 'packet' || !event.data || !event.sessionId) return;
      const pendingKey = cuePendingKey(event.accountId || '', event.sessionId);
      const pending = nativePendingRef.current[pendingKey];
      if (!pending) return;
      const parsed = parseCueSocketEvent(event.data, event.sessionId);
      if (!parsed) return;
      if (parsed.kind === 'user-message') {
        if (parsed.text.trim() === pending.prompt.trim()) {
          pending.echoed = true;
          pending.lastDeltaAt = Date.now();
        }
        return;
      }
      if (parsed.kind === 'delta') {
        if (!pending.echoed && !pending.sent) return;
        pending.echoed = true;
        pending.lastDeltaAt = Date.now();
        pending.text += parsed.text;
        if (pending.threadId) {
          setMessages(current => {
            const rows = current[pending.threadId] || [];
            const previous = rows.find(row => row.id === pending.assistantId);
            const next = { id: pending.assistantId, from: pending.botId, text: `${previous?.text || ''}${parsed.text}`, createdAt: previous?.createdAt || Date.now() };
            return { ...current, [pending.threadId]: rows.some(row => row.id === next.id) ? rows.map(row => row.id === next.id ? next : row) : [...rows, next] };
          });
        }
        return;
      }
      if (!pending.echoed && !pending.sent) return;
      if (parsed.kind === 'message') {
        pending.lastDeltaAt = Date.now();
        pending.text = parsed.text;
        if (pending.threadId) {
          setMessages(current => {
            const rows = current[pending.threadId] || [];
            const previous = rows.find(row => row.id === pending.assistantId);
            const next = { id: pending.assistantId, from: pending.botId, text: parsed.text, createdAt: previous?.createdAt || Date.now() };
            return { ...current, [pending.threadId]: rows.some(row => row.id === next.id) ? rows.map(row => row.id === next.id ? next : row) : [...rows, next] };
          });
          patchNativeThread(pending.threadId, parsed.text, false, Math.floor(Date.now() / 1000));
        }
        pending.resolve?.(parsed.text);
        delete nativePendingRef.current[pendingKey];
        return;
      }
      if (parsed.kind === 'status') {
        const status = parsed.status.toLowerCase();
        if (status === 'error' || status === 'failed') {
          delete nativePendingRef.current[pendingKey];
          pending.reject?.(new Error(t('Cue Agent 执行失败。')));
        } else if (['stopped', 'waiting', 'idle', 'completed'].includes(status)) {
          delete nativePendingRef.current[pendingKey];
          if (pending.text.trim()) pending.resolve?.(pending.text);
          else pending.reject?.(new Error(t('Cue 已结束本轮，但没有返回回复文本。')));
        }
      }
    });
    return () => subscription.remove();
  }, [patchNativeThread]);

  useEffect(() => () => {
    for (const subscriptionId of museSubscriptionsRef.current) void museNative.stopChatSubscription(subscriptionId).catch(() => undefined);
    museSubscriptionsRef.current.clear();
    for (const key of Object.keys(nativePendingRef.current)) {
      const pending = nativePendingRef.current[key];
      delete nativePendingRef.current[key];
      pending?.resolve?.(pending.text || '');
    }
    for (const key of Object.keys(musePendingRef.current)) {
      const pending = musePendingRef.current[key];
      if (pending?.doneTimer) clearTimeout(pending.doneTimer);
      if (pending?.fallbackTimer) clearTimeout(pending.fallbackTimer);
      if (pending?.flushTimer) clearTimeout(pending.flushTimer);
      delete musePendingRef.current[key];
      pending?.resolve?.(pending.text || '');
    }
    for (const key of Object.keys(museIdleSyncTimersRef.current)) {
      clearTimeout(museIdleSyncTimersRef.current[key]);
      delete museIdleSyncTimersRef.current[key];
    }
  }, []);

  const ensureMuseSubscription = useCallback(async (accountId: string): Promise<string> => {
    const subscriptionId = `muse-sub:${accountId}`;
    const existing = museSubscriptionInFlightRef.current[subscriptionId];
    if (existing) return existing;
    const work = (async () => {
      await museNative.startChatSubscription(accountId, subscriptionId);
      museSubscriptionsRef.current.add(subscriptionId);
      void resolveMuseLiveAvatarAsset(accountId).catch(() => undefined);
      return subscriptionId;
    })().finally(() => {
      if (museSubscriptionInFlightRef.current[subscriptionId] === work) {
        delete museSubscriptionInFlightRef.current[subscriptionId];
      }
    });
    museSubscriptionInFlightRef.current[subscriptionId] = work;
    return work;
  }, []);

  const sendMuseStreamWithRetry = useCallback(async (opts: {
    requestId: string;
    accountId: string;
    payload: Record<string, unknown>;
    isCancelled?: () => boolean;
  }) => {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await ensureMuseSubscription(opts.accountId);
      if (opts.isCancelled?.()) throw new Error(t('已停止'));
      try {
        const result = await museNative.gatewayStream(
          opts.accountId,
          '/chat/stream',
          'POST',
          JSON.stringify(opts.payload),
          opts.requestId,
        );
        if (attempt === 0 && (result.status === 502 || result.status === 503 || result.status === 504) && !opts.isCancelled?.()) {
          const pending = musePendingRef.current[opts.requestId];
          if (pending && !pending.acknowledged) pending.earlyEvents = [];
          continue;
        }
        return result;
      } catch (error) {
        const pending = musePendingRef.current[opts.requestId];
        if (attempt === 0 && !opts.isCancelled?.() && !pending?.acknowledged && isTransientMuseGatewayError(error)) {
          if (pending) pending.earlyEvents = [];
          continue;
        }
        throw error;
      }
    }
    throw new Error(t('Muse 请求失败'));
  }, [ensureMuseSubscription]);

  const sendCueMessageWithWatchdog = useCallback(async (opts: {
    accountId: string;
    sessionId: string;
    threadId: string;
    botId: string;
    prompt: string;
    assistantId: string;
    label: string;
    idleMs: number;
    attachments?: CueUploadedAttachment[];
    isCancelled?: () => boolean;
  }): Promise<string> => {
    const key = cuePendingKey(opts.accountId, opts.sessionId);
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (opts.isCancelled?.()) throw new Error(t('已停止'));
      await cueNative.startSocket(opts.accountId, opts.sessionId);
      if (opts.isCancelled?.()) return '';
      let stopWatchdog: () => void = () => undefined;
      const reply = new Promise<string>((resolve, reject) => {
        stopWatchdog = createLivenessWatchdog(
          () => nativePendingRef.current[key]?.lastDeltaAt || 0,
          () => {
            if (nativePendingRef.current[key]?.assistantId === opts.assistantId) {
              delete nativePendingRef.current[key];
            }
            reject(new Error(`${opts.label} 回复超时。`));
          },
          opts.idleMs,
          300_000,
        );
        nativePendingRef.current[key] = {
          threadId: opts.threadId,
          botId: opts.botId,
          prompt: opts.prompt,
          echoed: false,
          assistantId: opts.assistantId,
          text: '',
          lastDeltaAt: Date.now(),
          resolve: value => { stopWatchdog(); resolve(value); },
          reject: error => { stopWatchdog(); reject(error); },
        };
      });
      void reply.catch(() => undefined);
      try {
        if (opts.attachments && opts.attachments.length > 0 && typeof cueNative.sendMessageWithAttachments === 'function') {
          await cueNative.sendMessageWithAttachments(opts.accountId, opts.sessionId, opts.prompt, opts.attachments);
        } else {
          await cueNative.sendMessage(opts.accountId, opts.sessionId, opts.prompt);
        }
        const sentPending = nativePendingRef.current[key];
        if (sentPending?.assistantId === opts.assistantId) {
          sentPending.sent = true;
          sentPending.lastDeltaAt = Date.now();
        }
        return await reply;
      } catch (error) {
        stopWatchdog();
        const currentPending = nativePendingRef.current[key];
        const wasSent = currentPending?.assistantId === opts.assistantId && Boolean(currentPending.sent);
        if (currentPending?.assistantId === opts.assistantId) delete nativePendingRef.current[key];
        if (attempt === 0 && !wasSent && !opts.isCancelled?.()) {
          continue;
        }
        throw error;
      }
    }
    throw new Error(`${opts.label} 回复超时。`);
  }, []);

  const scheduleMuseHistoryBackfill = useCallback((
    requestId: string,
    accountId: string,
    sessionId: string,
    targetUserMessageId: string,
    delayMs = 2500,
  ) => {
    const current = musePendingRef.current[requestId];
    if (!current || !targetUserMessageId || isMuseLazySessionId(sessionId)) return;
    if (current.fallbackTimer) clearTimeout(current.fallbackTimer);
    current.fallbackTimer = setTimeout(() => {
      const activePending = musePendingRef.current[requestId];
      if (!activePending) return;
      const now = Date.now();
      const silentFor = activePending.lastDeltaAt ? now - activePending.lastDeltaAt : Number.POSITIVE_INFINITY;
      // While live deltas are actively streaming, defer history polling.
      if (silentFor < 3500) {
        scheduleMuseHistoryBackfill(requestId, accountId, sessionId, targetUserMessageId, 2500);
        return;
      }
      // If partial live text already arrived, wait briefly before polling history to verify completeness.
      if (activePending.text.trim() && silentFor < 5000) {
        scheduleMuseHistoryBackfill(requestId, accountId, sessionId, targetUserMessageId, 2200);
        return;
      }
      void museNative.gatewayRequest(
        accountId,
        '/chat/history?session_id=' + encodeURIComponent(sessionId) + '&limit=50',
        'GET',
        null,
      )
        .then(history => {
          const pendingAfter = musePendingRef.current[requestId];
          if (!pendingAfter) return;
          const turnStatus = history && history.status >= 200 && history.status < 300
            ? museHistoryTurnStatus(history.body, targetUserMessageId)
            : { reply: '', hasFinal: false, busy: false };
          const recovered = turnStatus.reply;
          if (turnStatus.busy) {
            pendingAfter.lastDeltaAt = Date.now();
          }
          if (recovered) {
            if (!pendingAfter.text.trim() || recovered.length > pendingAfter.text.length) {
              pendingAfter.lastDeltaAt = Date.now();
              pendingAfter.text = recovered;
              pendingAfter.lastBackfillReply = recovered;
              pendingAfter.backfillStableCount = 0;
              if (pendingAfter.threadId) {
                setMessages(curr => {
                  const rows = curr[pendingAfter.threadId] || [];
                  const targetRow = rows.find(r => r.id === pendingAfter.assistantId) || { id: pendingAfter.assistantId, from: pendingAfter.botId, text: recovered };
                  const cleanRows = rows.filter(r => r.id !== pendingAfter.assistantId && !r.id.startsWith(`${pendingAfter.assistantId}:`));
                  return { ...curr, [pendingAfter.threadId]: [...cleanRows, { ...targetRow, text: recovered }] };
                });
              }
            } else if (recovered === pendingAfter.lastBackfillReply) {
              pendingAfter.backfillStableCount = (pendingAfter.backfillStableCount || 0) + 1;
            } else {
              pendingAfter.lastBackfillReply = recovered;
              pendingAfter.backfillStableCount = 1;
            }
            const hasRunningToolNow = Boolean(pendingAfter.toolHistory?.some(step => step.status === 'running'));
            const stillBusy = turnStatus.busy || museActivityBusy(pendingAfter.lastActivity || '') || hasRunningToolNow;
            if ((!stillBusy && turnStatus.hasFinal && (pendingAfter.backfillStableCount || 0) >= 1) || (pendingAfter.backfillStableCount || 0) >= 2) {
              pendingAfter.resolve?.(pendingAfter.text || recovered);
              return;
            }
          }
          scheduleMuseHistoryBackfill(requestId, accountId, sessionId, targetUserMessageId, 2500);
        })
        .catch(() => {
          if (musePendingRef.current[requestId]) {
            scheduleMuseHistoryBackfill(requestId, accountId, sessionId, targetUserMessageId, 4500);
          }
        });
    }, delayMs);
  }, []);

  useEffect(() => {
    const handleEvent = (event: { accountId?: string; requestId: string; line: string }) => {
      const row = museJson(event.line);
      if (String(row.type || '') !== 'event') return;
      const name = museEventName(row);
      const payload = museEventPayload(row);
      const sessionId = museEventSessionId(row);
      const eventAcc = String(event.accountId || '').trim();
      if (String(event.requestId || '').startsWith('pilot-') || (eventAcc && sessionId && isPhonePilotSessionId(eventAcc, sessionId))) return;
      if (eventAcc) {
        if (name === 'subscription.reconnected') {
          scheduleRefreshMusePrompts(eventAcc, 250);
          for (const [reqKey, p] of Object.entries(musePendingRef.current)) {
            if (p.accountId === eventAcc && p.acknowledged && !isMuseLazySessionId(p.sessionId)) {
              scheduleMuseHistoryBackfill(reqKey, p.accountId, p.sessionId, p.userMessageId || '', 500);
            }
          }
          return;
        }
        if (/identity|avatar/i.test(name)) {
          scheduleMuseAvatarRefresh(eventAcc, 3000);
        }
        if (name === 'activity.updated' || name === 'agent.status' || name === 'task.status') {
          scheduleRefreshMusePrompts(eventAcc, 200);
        }
        if (name === 'message.user') {
          dismissMuseOptionsForSession(eventAcc, sessionId);
        } else if (name === 'widget.state_updated') {
          const completedWidgetId = museWidgetCompletedId(row);
          if (completedWidgetId) dismissMusePrompt(eventAcc, `widget:${completedWidgetId}`);
        } else {
          const extractedPrompts = museEventInteractivePrompts({ ...row, ...payload }, eventAcc, sessionId);
          if (name === 'approvals.snapshot' || extractedPrompts.length) {
            upsertMusePrompts(eventAcc, extractedPrompts, { replaceApprovals: name === 'approvals.snapshot' });
          }
        }
      }
      const directCandidate = musePendingRef.current[event.requestId];
      const direct = directCandidate && (!event.accountId || directCandidate.accountId === event.accountId) ? directCandidate : undefined;
      const candidates = direct ? [[event.requestId, direct] as const] : Object.entries(musePendingRef.current).filter(([, pending]) => {
        if (event.accountId && pending.accountId !== event.accountId) return false;
        return !sessionId || isMuseLazySessionId(pending.sessionId) || pending.sessionId === sessionId;
      });
      if (candidates.length === 1 && !candidates[0][1].acknowledged) {
        const pending = candidates[0][1];
        pending.earlyEvents ||= [];
        if (pending.earlyEvents.length < 256) pending.earlyEvents.push(event);
        return;
      }
      // A subscription event normally has no requestId. If it also omits the
      // parent user-message id, route it only when exactly one acknowledged
      // turn owns that session. Broadcasting an ambiguous event to every
      // pending turn can append one agent's reply to another bot's thread.
      const acknowledgedCandidates = candidates.filter(([, pending]) => pending.acknowledged);
      const eventUserId = museEventUserMessageId(row);
      const pendingRows = eventUserId
        ? (() => {
            const exact = acknowledgedCandidates.filter(([, pending]) => pending.userMessageId === eventUserId);
            return exact.length ? exact : acknowledgedCandidates.length === 1 ? acknowledgedCandidates : [];
          })()
        : acknowledgedCandidates.length === 1 ? acknowledgedCandidates : [];
      if (!pendingRows.length && eventAcc && !acknowledgedCandidates.length) {
        const idleStatus = museEventActivityCode({ ...row, ...payload } as Record<string, any>);
        const isIdleReplyEvent = name === 'delta.message_done' || name === 'message.assistant' || name === 'delta.presentation';
        const idleText = (name === 'delta.message_done' || name === 'message.assistant')
          ? museEventText(name, { ...row, ...payload } as Record<string, any>)
          : '';
        const idleArtifacts = isIdleReplyEvent ? museEventArtifacts({ ...row, ...payload } as Record<string, any>) : [];
        const idleMsgId = isIdleReplyEvent ? museEventMessageId(row) : '';
        const eventTsMs = museEventTimestampMs(row);
        const idleTsMs = eventTsMs || Date.now();
        const shouldSyncIdle =
          ['delta.message_done', 'message.assistant', 'delta.presentation'].includes(name) ||
          (name === 'agent.status' && !museActivityBusy(idleStatus, payload.busy));
        if (shouldSyncIdle) {
          const matchingThreads = threadsRef.current.filter(th => {
            if (th.kind !== 'bot') return false;
            const b = botsRef.current.find(bot => bot.id === th.botId)?.nativeBinding;
            return b?.provider === 'muse' && b.accountId === eventAcc && (!sessionId || isMuseLazySessionId(b.sessionId) || b.sessionId === sessionId);
          });
          for (const th of matchingThreads) {
            if (isIdleReplyEvent && (idleText || idleArtifacts.length) && !(idleText && isPhonePilotInternalReplyText(idleText))) {
              const allMediaOnly = !idleText && idleArtifacts.every(a => a.kind === 'image' || a.kind === 'audio' || a.kind === 'action_card');
              const displayIdleText = idleText || (allMediaOnly ? '' : idleArtifacts.map(a => a.name).join(', '));
              const previewText = displayIdleText || (idleArtifacts.some(a => a.kind === 'image') ? t('[图片]') : t('[语音]'));
              const msgId = `muse-history:${idleMsgId || idleTsMs}`;
              const shouldNotifyIdle = shouldNotifyFreshIdleReply({
                eventName: name, previewText, msgId, botId: th.botId, displayText: displayIdleText,
                hasArtifacts: Boolean(idleArtifacts.length), eventTsMs, existingRows: messagesRef.current[th.id] || [],
              });
              setMessages(current => {
                const rows = current[th.id] || [];
                const normIdle = displayIdleText.replace(/\s+/g, ' ').trim();
                const last = rows[rows.length - 1];
                if (last && last.from === th.botId && normIdle && last.text.replace(/\s+/g, ' ').trim() === normIdle && !idleArtifacts.length) {
                  return current;
                }
                const existingIdx = idleMsgId
                  ? rows.findIndex(r => r.id === msgId)
                  : (name === 'delta.presentation' && last && last.from === th.botId ? rows.length - 1 : -1);
                if (existingIdx >= 0) {
                  const prev = rows[existingIdx];
                  const mergedArtifacts = mergeMessageArtifacts(prev.artifacts, idleArtifacts);
                  if (prev.text.length >= displayIdleText.length && !idleArtifacts.length) return current;
                  const copy = [...rows];
                  copy[existingIdx] = {
                    ...prev,
                    text: displayIdleText.length >= prev.text.length ? displayIdleText : prev.text,
                    ...(mergedArtifacts?.length ? { artifacts: mergedArtifacts } : {}),
                  };
                  return { ...current, [th.id]: copy };
                }
                const latestRowTs = rows.reduce(
                  (max, r) => (typeof r.createdAt === 'number' && Number.isFinite(r.createdAt) && r.createdAt > max ? r.createdAt : max),
                  0,
                );
                if (eventTsMs && latestRowTs > 0 && eventTsMs < latestRowTs - 5000) {
                  return current;
                }
                const nextMsg: Message = {
                  id: msgId,
                  from: th.botId,
                  text: displayIdleText,
                  createdAt: idleTsMs,
                  ...(idleArtifacts.length ? { artifacts: idleArtifacts } : {}),
                };
                return { ...current, [th.id]: [...rows.filter(r => !r.failed), nextMsg] };
              });
              patchNativeThread(th.id, previewText, true, Math.floor(idleTsMs / 1000));
              if (shouldNotifyIdle) {
                void replyNotifier.complete({
                  host: 'native:muse', botId: th.botId, threadId: th.id,
                  sessionId: sessionId || th.sessionId || 'muse:auto',
                  requestId: idleMsgId || `idle:${idleTsMs}`, name: th.name, preview: previewText,
                });
              }
            }
            if (museIdleSyncTimersRef.current[th.id]) clearTimeout(museIdleSyncTimersRef.current[th.id]);
            museIdleSyncTimersRef.current[th.id] = setTimeout(() => {
              delete museIdleSyncTimersRef.current[th.id];
              void nativeHistoryLoader.current(th.id).catch(() => undefined);
            }, 600);
          }
        }
      }
      for (const [reqKey, pending] of pendingRows) {
        if (!sessionId && !eventUserId && pendingRows.length !== 1) continue;
        if (eventUserId && pending.userMessageId && eventUserId !== pending.userMessageId) continue;
        const eventMessageId = museEventMessageId(row);
        const eventSequence = museEventSequence(row);
        if (eventSequence > 0) {
          pending.seenEventKeys ||= new Set<string>();
          const eventKey = `${eventSequence}:${name}:${eventMessageId}`;
          if (pending.seenEventKeys.has(eventKey)) continue;
          pending.seenEventKeys.add(eventKey);
          pending.lastEventSequence = Math.max(pending.lastEventSequence || 0, eventSequence);
        }
        const status = museEventActivityCode({ ...row, ...payload } as Record<string, any>);
        if (name === 'subscription.error') {
          const subErrText = String(payload.error || payload.message || row.error || '');
          const hasIncomplete = Object.keys(pending.assistantTexts || {}).some(id => !pending.doneIds?.has(id));
          const isStillBusy = museActivityBusy(pending.lastActivity || '') || Boolean(pending.toolHistory?.some(step => step.status === 'running'));
          // Only settle on subscription.error when the full reply already completed cleanly.
          if (pending.text.trim() && (pending.doneIds?.size || 0) > 0 && !hasIncomplete && !isStillBusy) {
            pending.resolve?.(pending.text);
            continue;
          }
          // Only abort an acknowledged turn immediately on explicit auth/CVM failures;
          // transient socket reconnects are handled by Swift auto-retry + periodic history backfill.
          if (!pending.acknowledged || /401|403|412|owner_rv|expired|过期|重新登录|验证/i.test(subErrText)) {
            pending.reject?.(new Error(subErrText || t('Muse 实时通道异常。')));
          } else if (pending.userMessageId && !pending.fallbackTimer && !isMuseLazySessionId(pending.sessionId)) {
            scheduleMuseHistoryBackfill(reqKey, pending.accountId, pending.sessionId, pending.userMessageId, 1500);
          }
          continue;
        }
        if (name === 'error' || status === 'error' || status === 'failed' || status === 'cancelled') {
          pending.reject?.(new Error(String(payload.error || payload.message || row.error || 'Muse 执行失败。')));
          continue;
        }
        const assistantKey = (name === 'delta.presentation' ? String(payload.host_message_id || payload.hostMessageId || payload.reply_to_message_id || payload.replyToMessageId || eventMessageId || '') : eventMessageId) || '__default__';
        pending.messageIds ||= {};
        pending.assistantTexts ||= {};
        pending.assistantArtifacts ||= {};
        pending.doneIds ||= new Set<string>();
        if (eventMessageId && !pending.messageIds[eventMessageId] && pending.messageIds['__default__'] && !pending.doneIds.has(pending.messageIds['__default__'])) {
          pending.messageIds[eventMessageId] = pending.messageIds['__default__'];
        }
        const targetId = pending.messageIds[assistantKey] ||= eventMessageId && Object.keys(pending.messageIds).length > 0
          ? `${pending.assistantId}:${eventMessageId}`
          : pending.assistantId;
        const eventText = museEventText(name, { ...row, ...payload } as Record<string, any>);
        const eventArtifacts = museEventArtifacts({ ...row, ...payload } as Record<string, any>);
        if (eventArtifacts.length) {
          const merged = mergeMessageArtifacts(pending.assistantArtifacts[targetId], eventArtifacts);
          if (merged) pending.assistantArtifacts[targetId] = merged;
          if (eventArtifacts.some((item) => /workspace\/avatars|\/avatars?\b|\bavatar\b/i.test(`${item.path || ''} ${item.url || ''} ${item.name || ''}`))) {
            scheduleMuseAvatarRefresh(pending.accountId, 2500);
          }
        }
        const flushMusePendingText = (immediate: boolean) => {
          if (!pending.threadId) return;
          const commit = () => {
            if (pending.flushTimer) {
              clearTimeout(pending.flushTimer);
              pending.flushTimer = undefined;
            }
            pending.lastRenderAt = Date.now();
            setMessages(current => {
              const rows = current[pending.threadId] || [];
              const existingById = new Map(rows.map(item => [item.id, item]));
              const nextIds = new Set<string>([
                ...Object.keys(pending.assistantTexts || {}),
                ...Object.keys(pending.assistantArtifacts || {}),
              ]);
              const nextRows = Array.from(nextIds).map(id => {
                const text = pending.assistantTexts?.[id] || '';
                const artifacts = pending.assistantArtifacts?.[id];
                if (!text && (!artifacts || !artifacts.length)) return null;
                const mediaOnly = !text && Boolean(artifacts?.length) && artifacts!.every(a => (
                  a.kind === 'image' ||
                  a.kind === 'video' ||
                  a.kind === 'audio' ||
                  a.kind === 'html' ||
                  a.kind === 'rich_card' ||
                  a.kind === 'action_card' ||
                  a.kind === 'option_group' ||
                  a.kind === 'artifact' ||
                  a.kind === 'file'
                ));
                return {
                  id,
                  from: pending.botId,
                  text: text || (mediaOnly ? '' : artifacts!.map(a => a.name).join(', ')),
                  createdAt: existingById.get(id)?.createdAt || Date.now(),
                  ...(artifacts && artifacts.length ? { artifacts } : {}),
                };
              }).filter(Boolean) as Message[];
              if (!nextRows.length) return current;
              const ids = new Set(nextRows.map(item => item.id));
              return { ...current, [pending.threadId]: [...rows.filter(item => !ids.has(item.id)), ...nextRows] };
            });
          };
          const now = Date.now();
          if (immediate || !pending.lastRenderAt || now - pending.lastRenderAt >= 50) {
            commit();
            return;
          }
          if (!pending.flushTimer) {
            pending.flushTimer = setTimeout(commit, Math.max(16, 50 - (now - pending.lastRenderAt)));
          }
        };
        const toolInfo = museEventToolInfo(name, { ...row, ...payload } as Record<string, any>);
        if (toolInfo) {
          if (/avatar|identity|workspace\/avatars/i.test(toolInfo.name || '')) {
            scheduleMuseAvatarRefresh(pending.accountId, 3000);
          }
          pending.lastDeltaAt = Date.now();
          if (pending.doneTimer) { clearTimeout(pending.doneTimer); pending.doneTimer = undefined; }
          const prevSteps = pending.toolHistory || [];
          let nextSteps: { name: string; status: 'running' | 'done' }[];
          if (toolInfo.status === 'running') {
            const marked = prevSteps.map(step => (step.status === 'running' && step.name !== toolInfo.name ? { ...step, status: 'done' as const } : step));
            const last = marked[marked.length - 1];
            nextSteps = last && last.name === toolInfo.name && last.status === 'running'
              ? marked
              : [...marked, { name: toolInfo.name, status: 'running' as const }].slice(-20);
          } else {
            const idx = [...prevSteps].reverse().findIndex(step => step.name === toolInfo.name);
            if (idx >= 0) {
              const targetIdx = prevSteps.length - 1 - idx;
              nextSteps = prevSteps.map((step, i) => (i === targetIdx ? { ...step, status: 'done' as const } : step));
            } else {
              nextSteps = [...prevSteps.map(step => (step.status === 'running' ? { ...step, status: 'done' as const } : step)), { name: toolInfo.name, status: 'done' as const }].slice(-20);
            }
          }
          pending.toolHistory = nextSteps;
          const activeRunning = [...nextSteps].reverse().find(step => step.status === 'running')?.name;
          if (pending.threadId) {
            setThreads(current => current.map(thread => thread.id === pending.threadId
              ? { ...thread, tool: activeRunning || undefined, toolHistory: [...nextSteps] }
              : thread));
          }
          continue;
        }
        if (name === 'delta.message_start') {
          pending.lastDeltaAt = Date.now();
          if (pending.doneTimer) { clearTimeout(pending.doneTimer); pending.doneTimer = undefined; }
          pending.assistantTexts[targetId] ||= '';
          pending.doneIds.delete(targetId);
          continue;
        }
        if (name === 'delta.text_append' && eventText) {
          pending.lastDeltaAt = Date.now();
          if (pending.doneTimer) { clearTimeout(pending.doneTimer); pending.doneTimer = undefined; }
          pending.assistantTexts[targetId] = `${pending.assistantTexts[targetId] || ''}${eventText}`;
          const hasRunningTool = Boolean(pending.toolHistory?.some(step => step.status === 'running'));
          if (pending.threadId && !hasRunningTool) {
            setThreads(current => current.map(thread => thread.id === pending.threadId && thread.tool ? { ...thread, tool: undefined } : thread));
          }
        }
        else if ((name === 'delta.message_done' || name === 'message.assistant') && (eventText || eventArtifacts.length)) {
          const commentary = isMuseCommentaryEvent(event);
          pending.lastDeltaAt = Date.now();
          if (eventText) {
            const prevText = pending.assistantTexts[targetId] || '';
            if (!prevText || eventText.length >= prevText.length || !prevText.startsWith(eventText)) {
              pending.assistantTexts[targetId] = eventText;
            }
          } else if (!pending.assistantTexts[targetId] && eventArtifacts.length) {
            const mediaOnly = eventArtifacts.every(a => a.kind === 'image' || a.kind === 'audio' || a.kind === 'action_card' || a.kind === 'artifact' || a.kind === 'file');
            pending.assistantTexts[targetId] = mediaOnly ? '' : eventArtifacts.map(a => a.name).join(', ');
          }
          if (commentary) {
            if (pending.doneTimer) { clearTimeout(pending.doneTimer); pending.doneTimer = undefined; }
            pending.text = Object.values(pending.assistantTexts).filter(Boolean).join('\n\n');
            flushMusePendingText(true);
            continue;
          }
          pending.doneIds.add(targetId);
          if (pending.toolHistory?.some(step => step.status === 'running')) {
            pending.toolHistory = pending.toolHistory.map(step => ({ ...step, status: 'done' as const }));
            if (pending.threadId) {
              setThreads(current => current.map(thread => thread.id === pending.threadId
                ? { ...thread, tool: undefined, toolHistory: [...(pending.toolHistory || [])] }
                : thread));
            }
          }
        }
        else if (eventArtifacts.length) {
          pending.lastDeltaAt = Date.now();
          flushMusePendingText(true);
        }
        else if (name === 'agent.status') {
          const busy = museActivityBusy(status, payload.busy);
          pending.lastActivity = busy ? status || 'working' : status;
          if (busy) {
            pending.lastDeltaAt = Date.now();
            if (pending.doneTimer) { clearTimeout(pending.doneTimer); pending.doneTimer = undefined; }
            const hasRunningTool = Boolean(pending.toolHistory?.some(step => step.status === 'running'));
            const activityKey = museActivityLabelKey(status);
            if (pending.threadId && !hasRunningTool && activityKey) {
              setThreads(current => current.map(thread => thread.id === pending.threadId ? { ...thread, tool: t(activityKey) } : thread));
            }
            continue;
          }
          if (!pending.text.trim()) continue;
        }
        else continue;
        pending.text = Object.values(pending.assistantTexts).filter(Boolean).join('\n\n');
        flushMusePendingText(name !== 'delta.text_append');
        if (['delta.message_done', 'message.assistant', 'agent.status'].includes(name) && pending.text.trim()) {
          if (pending.threadId) patchNativeThread(pending.threadId, pending.text, false, Math.floor(Date.now() / 1000));
          if (pending.doneTimer) clearTimeout(pending.doneTimer);
          const stillBusyNow = museActivityBusy(pending.lastActivity || '');
          const hasRunningToolNow = Boolean(pending.toolHistory?.some(step => step.status === 'running'));
          if (stillBusyNow || hasRunningToolNow) {
            if (pending.userMessageId && !isMuseLazySessionId(pending.sessionId)) {
              scheduleMuseHistoryBackfill(reqKey, pending.accountId, pending.sessionId, pending.userMessageId, 4500);
            }
          } else {
            const settleDelay = name === 'agent.status' ? 180 : 650;
            pending.doneTimer = setTimeout(() => {
              pending.doneTimer = undefined;
              const stillBusy = museActivityBusy(pending.lastActivity || '');
              const hasRunningTool = Boolean(pending.toolHistory?.some(step => step.status === 'running'));
              const completedMessages = pending.doneIds || new Set<string>();
              const hasIncompleteMessage = Object.keys(pending.assistantTexts || {}).some(id => !completedMessages.has(id));
              if (pending.text.trim() && museTurnCanSettle(pending.lastActivity || 'online', completedMessages.size, hasIncompleteMessage) && !stillBusy && !hasRunningTool) {
                if (looksLikeMuseAvatarRedesign(pending.text)) {
                  scheduleMuseAvatarRefresh(pending.accountId, 3500);
                }
                pending.resolve?.(pending.text);
              }
            }, settleDelay);
          }
        }
      }
    };
    museEventHandlerRef.current = handleEvent;
    const subscription = addMuseGatewayListener(handleEvent);
    return () => {
      subscription.remove();
      if (museEventHandlerRef.current === handleEvent) museEventHandlerRef.current = () => {};
    };
  }, [dismissMuseOptionsForSession, dismissMusePrompt, patchNativeThread, scheduleMuseAvatarRefresh, scheduleMuseHistoryBackfill, scheduleRefreshMusePrompts, upsertMusePrompts]);

  const toggle = useCallback((key: keyof Toggles) => {
    setToggles((current) => ({ ...current, [key]: !current[key] }));
  }, []);

  const setPref = useCallback(<K extends keyof Prefs>(key: K, value: Prefs[K]) => {
    setPrefs((current) => ({ ...current, [key]: value }));
  }, []);

  const display = useMemo(() => {
    const view = { bots, threads, messages };
    return client.current ? view : localizeDemo(view, demo.current, t);
  }, [bots, threads, messages, language, connection.status]);

  const botsByIdMap = useMemo(() => new Map(display.bots.map(bot => [bot.id, bot])), [display.bots]);
  const threadsByIdMap = useMemo(() => new Map(display.threads.map(thread => [thread.id, thread])), [display.threads]);
  const botById = useCallback((id: string) => botsByIdMap.get(id), [botsByIdMap]);
  const threadById = useCallback((id: string) => threadsByIdMap.get(id), [threadsByIdMap]);

  /* --------------------------------------------------------- the bridge */

  // Called only after the host accepts a destructive change. A pending sync
  // still describes the old host state and must neither restore it nor resume
  // its runs. Release its lock so the next refresh can read the new state.
  const invalidateSync = useCallback(() => {
    syncGeneration.current++;
    syncRef.current = null;
  }, []);
  const retireThread = useCallback((id: string) => {
    const watch = watchesRef.current[id];
    if (watch) watch.detach();
    else turnsRef.current[id]?.(); // Cancel attachment/session preparation.
    delete watchesRef.current[id];
    delete turnsRef.current[id];
    revisionsRef.current[id] = (revisionsRef.current[id] || 0) + 1;
    if (viewingThreadRef.current === id) replySpeaker.cancel();
  }, [replySpeaker]);

  const observeRun = useCallback((bridge: BridgeClient, threadId: string, botId: string,
    sessionId: string, requestId: string, start?: () => Promise<RunSnapshot>) => {
    if (watchesRef.current[threadId]) return;
    const assistantId = `run:${requestId}`;
    let answer = '';
    let lastTool = '';
    let lastStatus = '';
    let lastSessionId = sessionId;
    const patch = (value: Partial<Thread>) => {
      revisionsRef.current[threadId] = (revisionsRef.current[threadId] || 0) + 1;
      setThreads(current => current.map(thread => thread.id === threadId ? { ...thread, ...value } : thread));
    };
    const upsert = (text: string, failed = false) => {
      if (!text) return;
      setMessages(current => {
        const rows = current[threadId] || [];
        const messageId = failed ? `${assistantId}:error` : assistantId;
        const existing = rows.find(row => row.id === messageId);
        const message: Message = {
          id: messageId,
          from: botId,
          text,
          createdAt: existing?.createdAt ?? Date.now(),
          failed: failed || undefined,
        };
        return { ...current, [threadId]: existing
          ? rows.map(row => row.id === message.id ? message : row) : [...rows, message] };
      });
    };
    let completed = false;
    let streamFlushTimer: ReturnType<typeof setTimeout> | undefined;
    let lastStreamRenderAt = 0;
    const clearStreamFlush = () => {
      if (streamFlushTimer !== undefined) {
        clearTimeout(streamFlushTimer);
        streamFlushTimer = undefined;
      }
    };
    const scheduleStreamUpsert = () => {
      const now = Date.now();
      if (!lastStreamRenderAt || now - lastStreamRenderAt >= 50) {
        clearStreamFlush();
        lastStreamRenderAt = now;
        upsert(answer);
        return;
      }
      if (streamFlushTimer === undefined) {
        streamFlushTimer = setTimeout(() => {
          streamFlushTimer = undefined;
          if (completed) return;
          lastStreamRenderAt = Date.now();
          upsert(answer);
        }, Math.max(16, 50 - (now - lastStreamRenderAt)));
      }
    };
    const finish = (text: string, failed = false, notify = false) => {
      if (completed) return;
      completed = true;
      clearStreamFlush();
      delete watchesRef.current[threadId];
      delete turnsRef.current[threadId];
      upsert(text, failed);
      const nowSec = Math.floor(Date.now() / 1000);
      patch({ typing: false, tool: undefined, toolHistory: undefined, preview: (text || answer).replace(/\s+/g, ' ').slice(0, 90), lastActivityAt: nowSec, time: t('刚刚') });
      if (notify) {
        void replyNotifier.complete({ host: bridge.baseUrl, botId, threadId, sessionId: lastSessionId, requestId,
          name: threadsRef.current.find(row => row.id === threadId)?.name || 'Hermes Bot',
          preview: text || answer });
        // Only turns sent during this store's lifetime are eligible for automatic
        // reading. Restoring old runs/history must never unexpectedly start audio.
        if (start) void replySpeaker.complete({ host: bridge.baseUrl, botId, threadId, sessionId: lastSessionId, requestId, text: text || answer });
      }
    };
    patch({ typing: true, toolHistory: undefined, sessionId });
    const watch = watchTurn({
      start: start || (() => bridge.readTurn(botId, sessionId, requestId)),
      read: () => bridge.readTurn(botId, sessionId, requestId, { wait: 8, len: answer.length, tool: lastTool, status: lastStatus }),
      stream: typeof bridge.streamTurn === 'function'
        ? handlers => bridge.streamTurn(botId, sessionId, requestId, handlers)
        : undefined,
      stop: () => bridge.stopTurn(botId, sessionId, requestId),
    }, {
      snapshot: run => {
        const nextText = run.text || '';
        const nextTool = run.tool || '';
        const nextSessionId = run.sessionId || lastSessionId;
        const nextHistory = Array.isArray(run.toolHistory) ? run.toolHistory : undefined;
        lastStatus = run.status || lastStatus;
        if (nextText !== answer) {
          answer = nextText;
          scheduleStreamUpsert();
        }
        if (nextTool !== lastTool || nextSessionId !== lastSessionId || nextHistory) {
          lastTool = nextTool;
          lastSessionId = nextSessionId;
          patch({ tool: nextTool || undefined, ...(nextHistory ? { toolHistory: nextHistory } : {}), sessionId: nextSessionId });
        }
      },
      done: (text, status) => finish(text || answer, false, status === 'completed'),
      error: error => finish(error instanceof Error ? error.message
        : (error as { message?: string })?.message || t('无法连接智能体。'), true),
    });
    watchesRef.current[threadId] = watch;
    turnsRef.current[threadId] = () => watch.stop();
    if (AppState.currentState && AppState.currentState !== 'active') watch.pause();
  }, [replyNotifier, replySpeaker]);

  const observeGroup = useCallback((bridge: BridgeClient, thread: Thread, requestId: string,
    start?: () => Promise<BridgeGroupRun>) => {
    const threadId = thread.id, groupId = thread.groupId!;
    if (watchesRef.current[threadId]) return;
    let completed = false;
    let responded: string[] = [];
    let latestGroupMessages: Message[] = [];
    const patch = (value: Partial<Thread>) => {
      revisionsRef.current[threadId] = (revisionsRef.current[threadId] || 0) + 1;
      setThreads(current => current.map(row => row.id === threadId ? { ...row, ...value } : row));
    };
    const finish = (error?: unknown, notify = false) => {
      if (completed) return;
      completed = true;
      delete watchesRef.current[threadId]; delete turnsRef.current[threadId];
      patch({ typing: false, tool: undefined });
      if (error) {
        const text = error instanceof Error ? error.message : (error as { message?: string })?.message || t('无法连接智能体。');
        setMessages(current => ({ ...current, [threadId]: [...(current[threadId] || []),
          { id: `group-error:${requestId}`, from: '', text, failed: true, notice: true }] }));
        patch({ preview: text });
      }
      if (notify) for (const botId of new Set(responded)) {
        const sessionId = thread.memberSessions?.[botId] || '';
        if (!sessionId || !thread.members?.includes(botId)) continue;
        const botMsg = [...latestGroupMessages].reverse().find(m => m.from === botId && !m.notice && m.text.trim());
        void replyNotifier.complete({
          host: bridge.baseUrl, botId, threadId, groupId, groupName: thread.name, sessionId, requestId,
          name: botsRef.current.find(bot => bot.id === botId)?.name || thread.name,
          ...(botMsg?.text ? { preview: botMsg.text } : {}),
        });
      }
    };
    patch({ typing: true });
    const watch = watchTurn({
      start: start || (() => bridge.readGroupRound(groupId, requestId)),
      read: () => bridge.readGroupRound(groupId, requestId),
      stop: () => bridge.stopGroupRound(groupId, requestId),
    }, {
      snapshot: run => {
        responded = run.responded || [];
        // stop deliberately omits history when Hermes is unavailable.
        if (run.messages.length || !['cancelled', 'interrupted'].includes(run.status)) {
          latestGroupMessages = run.messages;
          setMessages(current => ({ ...current, [threadId]: run.messages }));
          patch({ preview: previewOf(run.messages, t('暂无会话')), lastActivityAt: Math.floor(Date.now() / 1000), time: t('刚刚') });
        }
      },
      done: (_, status) => finish(undefined, status === 'completed'),
      error: error => finish(error),
    });
    watchesRef.current[threadId] = watch;
    turnsRef.current[threadId] = () => watch.stop();
    if (AppState.currentState && AppState.currentState !== 'active') watch.pause();
  }, [replyNotifier]);

  const adopt = useCallback((url: string, token: string, device: string, options?: { fullGroups?: boolean }): Promise<void> => {
    const key = `${url}\n${token}`;
    if (syncRef.current?.key === key) return syncRef.current.work;
    const generation = ++syncGeneration.current;
    const revisions = { ...revisionsRef.current };
    const work = (async () => {
    const bridge = client.current?.baseUrl === normalizeUrl(url) && client.current.token === token
      ? client.current : createBridgeClient(url, token);
    // Publish the host-owned agent, but do not put this optional write ahead of
    // the reads needed to render the connected app.
    void bridge.ensureCodexAgent().catch(() => {});
    const [rawBots, sessions, savedPrefs, nativeSnapshot, nativeBindings, activeTurns, cachedSnapshot] = await Promise.all([
      bridge.bots(),
      bridge.sessions(),
      bridge.prefs(),
      readNativeGroupSnapshot(),
      readNativeBindings().catch(() => [] as NativeBinding[]),
      bridge.activeTurns().catch(error => {
        if (error instanceof BridgeError && error.code === 'unauthorized') throw error;
        return [] as BridgeRun[];
      }),
      readHermesSnapshot(),
    ]);
    const sameCacheHost = cachedSnapshot.hostUrl && normalizeUrl(cachedSnapshot.hostUrl) === bridge.baseUrl;
    const cachedGroups = sameCacheHost
      ? cachedSnapshot.threads.filter(row => row.kind === 'group' && row.groupId && !row.localGroup)
      : [];
    const pending = activeTurns.filter(run => !run.requestId.startsWith('group-'));

    // A conversation another agent opened is listed in history, never used as the main chat.
    const newest = (botId: string): BridgeSession | undefined =>
      sessions
        .filter((row) => row.bot === botId && !row.archived && !row.fromAgent && !row.title?.startsWith('Group · ') && !row.title?.startsWith('Mobile room · '))
        .sort((left, right) => right.lastActive - left.lastActive)[0];

    const loaded = await Promise.all(
      rawBots.map(async (raw) => {
        const running = pending.find(run => run.bot === raw.id);
        const latest = running ? sessions.find(row => row.id === running.sessionId && row.bot === raw.id)
          || { id: running.sessionId, bot: raw.id, lastActive: Date.now() / 1000, messageCount: 0 } as BridgeSession : newest(raw.id);
        const threadId = `bot:${raw.id}`;
        const memRows = messagesRef.current[threadId];
        const rows = (memRows && memRows.length) ? memRows : (sameCacheHost ? (cachedSnapshot.messages[threadId] || []) : []);
        const options = optionsRef.current[raw.id];
        const pick = readModelPick(savedPrefs, raw.profile || 'default');
        return { raw, latest, rows, options, pick };
      }),
    );

    const departmentAssignments = savedPrefs.mobileBotSections as Record<string, string> | undefined;
    const sectionForServerBot = (botId: string): string | undefined => {
      const clean = normalizeDepartmentName(departmentAssignments?.[botId]);
      return clean || undefined;
    };
    const prefCoordinatorId = typeof savedPrefs.mobileCoordinatorBotId === 'string' ? savedPrefs.mobileCoordinatorBotId : '';
    const serverHasCoordinator = loaded.some(entry => entry.raw.permissions?.coordinator === true);
    const nextBots = loaded.map((entry) => {
      const baseBot = toBot(entry.raw);
      const permissions = !serverHasCoordinator && prefCoordinatorId && entry.raw.id === prefCoordinatorId
        ? {
            crossSpace: baseBot.permissions?.crossSpace === true,
            manageCreated: baseBot.permissions?.manageCreated === true,
            coordinator: true,
          }
        : baseBot.permissions;
      return { ...baseBot, permissions, section: sectionForServerBot(entry.raw.id) };
    });
    const nextThreads: Thread[] = loaded.map((entry) => {
      const threadId = `bot:${entry.raw.id}`;
      const rows = entry.rows;
      // A refresh keeps the task list it already read for the same session.
      const previous = threadsRef.current.find((thread) => thread.id === threadId);
      const todos = previous && previous.sessionId === entry.latest?.id ? previous.todos : undefined;
      const lastActivityAt = normalizeEpochSec(entry.latest?.lastActive) || undefined;
      return {
        id: threadId,
        kind: 'bot',
        botId: entry.raw.id,
        name: entry.raw.name,
        description: entry.raw.description || '',
        tag: entry.raw.tag || '',
        preview: previewOf(
          rows,
          entry.latest ? t("{0} 条消息", {"0": entry.latest.messageCount}) : t("暂无会话"),
        ),
        lastActivityAt,
        time: lastActivityAt ? relativeTime(lastActivityAt) : '',
        threadModel: entry.pick?.model || entry.options?.current || '',
        sessionId: entry.latest?.id,
        pinned: (savedPrefs.mobilePinnedBots as Record<string, boolean> | undefined)?.[entry.raw.id] === true,
        section: sectionForServerBot(entry.raw.id),
        todos,
        unread: false,
      };
    });
    const nextMessages: Record<string, Message[]> = {};
    loaded.forEach((entry) => {
      nextMessages[`bot:${entry.raw.id}`] = entry.rows;
    });
    const savedLocalPins = { ...cachedSnapshot.localPinned, ...localPinnedRef.current };
    localPinnedRef.current = savedLocalPins;
    const savedPrefOrder = Array.isArray(savedPrefs.mobilePinnedOrder)
      ? (savedPrefs.mobilePinnedOrder as unknown[]).filter((id): id is string => typeof id === 'string')
      : [];
    const mergedOrder = savedPrefOrder.length
      ? [...savedPrefOrder, ...pinnedOrderRef.current.filter(id => !savedPrefOrder.includes(id))]
      : (pinnedOrderRef.current.length ? pinnedOrderRef.current : cachedSnapshot.pinnedOrder);
    if (mergedOrder.length) {
      pinnedOrderRef.current = mergedOrder;
      setPinnedOrder(mergedOrder);
    }

    const nextOptions: Record<string, BridgeModels> = {};
    const nextPicks: Record<string, ModelRef> = {};
    const profiles: Record<string, string> = {};
    loaded.forEach(({ raw, options, pick }) => {
      profiles[raw.id] = raw.profile || 'default';
      if (options) nextOptions[raw.id] = options;
      if (pick) nextPicks[raw.id] = pick;
    });
    const primary = loaded.find(entry => entry.raw.primary);
    const model = primary?.options?.current || '';
    const provider = primary?.options?.currentProvider || '';

    if (generation !== syncGeneration.current) return;
    const sameHost = client.current?.baseUrl === bridge.baseUrl && client.current.token === bridge.token;
    if (!sameHost) {
      Object.values(watchesRef.current).forEach(watch => watch.detach());
      watchesRef.current = {}; turnsRef.current = {};
      modelRefreshedAtRef.current = {};
    }
    client.current = bridge;
    profilesRef.current = profiles;
    optionsRef.current = nextOptions;
    picksRef.current = nextPicks;
    setModelOptions(nextOptions);
    setModelPicks(nextPicks);
    chatPreferencesRef.current = Object.fromEntries(rawBots.map(raw => [raw.id, readChatPreferences(savedPrefs, raw.profile || 'default')]));
    setChatPreferences(chatPreferencesRef.current);
    const canonicalBindings = canonicalNativeBindings(nativeBindings);
    const nativeBotsFromDisk = canonicalBindings
      .filter(binding => !nextBots.some(bot => bot.id === binding.id))
      .map(nativeBindingToBot);
    setBots(current => {
      const merged = [...nextBots, ...nativeBotsFromDisk];
      const seen = new Set(merged.map(bot => bot.id));
      const extraNative = current.filter(bot => bot.nativeBinding && !seen.has(bot.id));
      return [...merged, ...extraNative];
    });
    const preserve = (id: string) => sameHost && (Boolean(turnsRef.current[id]) || revisionsRef.current[id] !== revisions[id]);
    const savedLocalGroups = nativeSnapshot.threads.filter(thread => thread.localGroup);
    const nativeBotIds = new Set(canonicalBindings.map(binding => binding.id));
    setThreads(current => {
      const priorNativeThreads = new Map(
        current
          .filter(thread => thread.kind === 'bot' && (nativeBotIds.has(thread.botId) || botsRef.current.some(bot => bot.id === thread.botId && bot.nativeBinding)))
          .map(thread => [thread.id, thread]),
      );
      const nativeBotThreads: Thread[] = canonicalBindings
        .filter(binding => !nextThreads.some(row => row.id === `bot:${binding.id}`))
        .map(binding => {
          const prior = priorNativeThreads.get(`bot:${binding.id}`);
          const cachedMsgs = sameCacheHost ? cachedSnapshot.messages[`bot:${binding.id}`] : cachedSnapshot.messages[`bot:${binding.id}`];
          const lastCached = cachedMsgs?.length ? cachedMsgs[cachedMsgs.length - 1] : undefined;
          const cachedEpoch = normalizeEpochSec(lastCached?.createdAt);
          const isPinned = savedLocalPins[`bot:${binding.id}`] ?? prior?.pinned ?? false;
          return prior ? {
            ...prior,
            name: binding.name,
            section: binding.section,
            pinned: isPinned,
            sessionId: binding.sessionId || prior.sessionId,
          } : {
            id: `bot:${binding.id}`,
            kind: 'bot' as const,
            botId: binding.id,
            name: binding.name,
            section: binding.section,
            pinned: isPinned,
            preview: lastCached?.text ? lastCached.text.replace(/\s+/g, ' ').trim().slice(0, 90) : `${t('已绑定 {0} 原生账号', { '0': binding.provider === 'cue' ? 'Cue' : 'Muse' })}${nativeQuotaLabel(binding.quota) ? ` · ${nativeQuotaLabel(binding.quota)}` : ''}`,
            lastActivityAt: cachedEpoch || undefined,
            time: cachedEpoch ? relativeTime(cachedEpoch) : '',
            threadModel: '',
            sessionId: binding.sessionId,
          };
        });
      const extraNativeThreads = [...priorNativeThreads.values()].filter(
        thread => !nextThreads.some(row => row.id === thread.id) && !nativeBotThreads.some(row => row.id === thread.id),
      );
      const retainedHostGroups = current.filter(thread => sameHost && thread.groupId && !thread.localGroup && !nextThreads.some(row => row.id === thread.id));
      const hydratedCachedGroups = !sameHost
        ? cachedGroups
            .filter(group => !current.some(row => row.id === group.id))
            .map(group => reconcileGroupThreadPreview(group, cachedSnapshot.messages[group.id] || []))
        : [];
      return [
        ...nextThreads.map(thread => {
          const prior = current.find(row => row.id === thread.id);
          const keptUnread = sameHost && prior?.unread ? { unread: true, ...(prior.unreadCount ? { unreadCount: prior.unreadCount } : {}) } : {};
          return prior && preserve(thread.id) ? { ...thread, ...keptUnread, sessionId: prior.sessionId,
            typing: prior.typing, tool: prior.tool, todos: prior.todos, preview: prior.preview, lastActivityAt: prior.lastActivityAt, time: prior.time } : { ...thread, ...keptUnread };
        }),
        ...retainedHostGroups,
        ...hydratedCachedGroups,
        ...nativeBotThreads,
        ...extraNativeThreads,
        ...savedLocalGroups
          .filter(thread => !nextThreads.some(row => row.id === thread.id))
          .map(thread => ({ ...reconcileGroupThreadPreview(thread, nativeSnapshot.messages[thread.id] || []), pinned: savedLocalPins[thread.id] ?? thread.pinned })),
        ...current.filter(thread => sameHost && thread.localGroup && !nextThreads.some(row => row.id === thread.id) && !savedLocalGroups.some(saved => saved.id === thread.id)),
      ];
    });
    setMessages(current => {
      const merged: Record<string, Message[]> = {
        ...Object.fromEntries(Object.entries(current).filter(([id]) => id.startsWith('bot:native:'))),
        ...Object.fromEntries(savedLocalGroups.map(thread => [thread.id, nativeSnapshot.messages[thread.id] || current[thread.id] || []])),
        ...Object.fromEntries(Object.entries(current).filter(([id]) =>
          sameHost && threadsRef.current.some(thread => thread.id === id && (thread.groupId || thread.localGroup)))),
        ...Object.fromEntries(cachedGroups.map(group => [group.id, current[group.id] || cachedSnapshot.messages[group.id] || []])),
        ...Object.fromEntries(Object.entries(nextMessages).map(([id, rows]) => [id, preserve(id) ? current[id] || rows : rows])),
      };
      for (const binding of canonicalBindings) {
        const tid = `bot:${binding.id}`;
        if ((!merged[tid] || !merged[tid].length) && cachedSnapshot.messages[tid]?.length) {
          merged[tid] = cachedSnapshot.messages[tid];
        }
      }
      return merged;
    });
    setConnection({ status: 'connected', url, device, model, provider });
    syncedRef.current = key;
    setPrefs((current) => ({
      ...current,
      host: hostOf(url),
      connected: true,
    }));
    // Async step 2: load groups (without blocking initial render), active group rounds, devices, health, and models.
    void Promise.all([
      bridge.groups(options?.fullGroups ? undefined : 2).then(groups => groups.map(group => ({ group }))).catch(error => {
        if (error instanceof BridgeError && error.code === 'unauthorized') throw error;
        return undefined;
      }),
      bridge.activeGroupRounds().catch(() => [] as GroupRunRef[]),
    ]).then(([groupsResult, groupRunsResult]) => {
      if (generation !== syncGeneration.current || client.current !== bridge) return;
      if (groupsResult !== undefined) {
        const groupThreads = groupsResult.map(({ group }) => {
          const prev = threadsRef.current.find(row => row.id === group.id);
          const prevMsgs = messagesRef.current[group.id] || cachedSnapshot.messages[group.id] || [];
          const pinned = savedLocalPins[group.id] ?? prev?.pinned ?? false;
          return groupThread(group, prevMsgs, pinned);
        });
        const activeIds = new Set(groupThreads.map(row => row.id));
        setThreads(current => {
          const withoutStaleGroups = current.filter(row => !row.groupId || row.localGroup || preserve(row.id) || activeIds.has(row.id));
          const existingIds = new Set(withoutStaleGroups.map(row => row.id));
          const updated = withoutStaleGroups.map(row => {
            if (!row.groupId || preserve(row.id)) return row;
            const fresh = groupThreads.find(item => item.id === row.id);
            return fresh || row;
          });
          const added = groupThreads.filter(row => !existingIds.has(row.id));
          return added.length ? [...updated, ...added] : updated;
        });
        void Promise.all(groupsResult.map(async ({ group }) => ({ group, rows: await bridge.groupMessages(group.id).catch(() => undefined) })))
          .then(results => {
            if (generation !== syncGeneration.current || client.current !== bridge) return;
            for (const result of results) {
              if (!result.rows) continue;
              setMessages(current => ({ ...current, [result.group.id]: result.rows! }));
              setThreads(current => current.map(thread => thread.id === result.group.id
                ? { ...thread, preview: previewOf(result.rows!, t('暂无会话')) } : thread));
            }
          }).catch(() => {});
        groupRunsResult.forEach(run => {
          const thread = groupThreads.find(row => row.groupId === run.groupId);
          if (thread && !turnsRef.current[thread.id]) observeGroup(bridge, thread, run.requestId);
        });
      }
    }).catch(() => {});
    void bridge.devices().then(devices => {
      if (generation === syncGeneration.current && client.current === bridge) setDevices(devices);
    }).catch(() => {
      if (generation === syncGeneration.current && client.current === bridge) setDevices([]);
    });
    void bridge.health().then(health => {
      if (generation === syncGeneration.current && client.current === bridge) {
        setConnection(state => ({ ...state, health }));
      }
    }).catch(() => {});
    const nowMs = Date.now();
    const botsNeedingModels = rawBots.filter(raw => !sameHost || !optionsRef.current[raw.id] || nowMs - (modelRefreshedAtRef.current[raw.id] || 0) > 5 * 60 * 1000);
    if (botsNeedingModels.length > 0) void Promise.all(botsNeedingModels.map(async raw => ({ botId: raw.id, options: await bridge.models(raw.id).catch(() => undefined) })))
      .then(results => {
        if (generation !== syncGeneration.current || client.current !== bridge) return;
        const refreshed = { ...optionsRef.current };
        const fetchedAt = Date.now();
        for (const result of results) {
          if (result.options) {
            refreshed[result.botId] = result.options;
            modelRefreshedAtRef.current[result.botId] = fetchedAt;
          }
        }
        optionsRef.current = refreshed;
        setModelOptions(refreshed);
        const primaryOptions = results.find(result => rawBots.find(bot => bot.id === result.botId)?.primary)?.options;
        if (primaryOptions) {
          setConnection(state => ({ ...state, model: primaryOptions.current, provider: primaryOptions.currentProvider }));
          setThreads(current => current.map(thread => thread.botId && !thread.threadModel
            ? { ...thread, threadModel: refreshed[thread.botId]?.current || '' } : thread));
        }
      }).catch(() => {});
    // Prioritize active/viewing & pinned bots before backgrounding the rest in small batches.
    const messageEntries = loaded.filter(entry => entry.latest).sort((left, right) => {
      const leftId = `bot:${left.raw.id}`, rightId = `bot:${right.raw.id}`;
      const leftView = viewingThreadRef.current === leftId ? 0 : 1;
      const rightView = viewingThreadRef.current === rightId ? 0 : 1;
      if (leftView !== rightView) return leftView - rightView;
      const leftPin = (savedPrefs.mobilePinnedBots as Record<string, boolean> | undefined)?.[left.raw.id] ? 0 : 1;
      const rightPin = (savedPrefs.mobilePinnedBots as Record<string, boolean> | undefined)?.[right.raw.id] ? 0 : 1;
      if (leftPin !== rightPin) return leftPin - rightPin;
      return (right.latest?.lastActive || 0) - (left.latest?.lastActive || 0);
    });
    void (async () => {
      for (let i = 0; i < messageEntries.length; i += 3) {
        if (generation !== syncGeneration.current || client.current !== bridge) return;
        const batch = messageEntries.slice(i, i + 3);
        const results = await Promise.all(batch.map(async entry => ({
          threadId: `bot:${entry.raw.id}`,
          sessionId: entry.latest!.id,
          botId: entry.raw.id,
          lastActive: entry.latest!.lastActive,
          rows: await bridge.messages(entry.raw.id, entry.latest!.id, 60).catch(() => undefined),
        })));
        if (generation !== syncGeneration.current || client.current !== bridge) return;
        for (const result of results) {
          if (!result.rows || threadsRef.current.find(thread => thread.id === result.threadId)?.sessionId !== result.sessionId) continue;
          const rows = toMessages(result.threadId, result.botId, result.rows);
          setMessages(current => {
            const serverIds = new Set(rows.map(message => message.id));
            const localTurnMessages = (current[result.threadId] || []).filter(message =>
              (message.from === 'user' && message.id.startsWith('m-') || message.id.startsWith('run:')) &&
              !serverIds.has(message.id) && !rows.some(serverMessage =>
                serverMessage.from === message.from && serverMessage.text === message.text));
            return { ...current, [result.threadId]: [...rows, ...localTurnMessages] };
          });
          const activitySec = normalizeEpochSec(result.lastActive) || undefined;
          setThreads(current => current.map(thread => thread.id === result.threadId
            ? {
                ...thread,
                preview: previewOf(rows, t('暂无会话')),
                ...(activitySec ? { lastActivityAt: activitySec, time: relativeTime(activitySec) } : {}),
              }
            : thread));
        }
      }
    })().catch(() => {});
    if (generation !== syncGeneration.current) return;
    pending.forEach(run => {
      const id = `bot:${run.bot}`;
      if (!turnsRef.current[id] && nextThreads.some(thread => thread.id === id)) {
        observeRun(bridge, id, run.bot, run.sessionId, run.requestId);
      }
    });
    })().catch(error => {
      // Success and failure belong to the same snapshot. An invalidated read
      // must not make refresh/retry/startup discard a newer valid pairing.
      if (generation === syncGeneration.current) throw error;
    });
    syncRef.current = { key, work };
    void work.finally(() => { if (syncRef.current?.work === work) syncRef.current = null; }).catch(() => {});
    return work;
  }, [observeRun, observeGroup]);

  const refreshModels = useCallback(async (botId: string) => {
    const active = client.current;
    if (!active) throw new BridgeError(t('请先连接服务器。'));
    const options = await active.models(botId);
    if (client.current !== active) return;
    optionsRef.current = { ...optionsRef.current, [botId]: options };
    setModelOptions(optionsRef.current);
    setThreads(current => current.map(thread => thread.botId === botId
      ? { ...thread, threadModel: picksRef.current[botId]?.model || options.current } : thread));
  }, []);

  const selectModel = useCallback(async (botId: string, pick: ModelRef | null) => {
    const active = client.current;
    const profile = profilesRef.current[botId];
    if (!active || profile === undefined) throw new BridgeError(t('请先连接服务器。'));
    // Serialize edits, read a fresh snapshot and preserve every unrelated desktop preference.
    const write = modelWrites.current.catch(() => undefined).then(async () => {
      if (client.current !== active) throw new BridgeError(t('连接已改变，请重新选择模型。'));
      const saved = await active.prefs();
      if (client.current !== active) throw new BridgeError(t('连接已改变，请重新选择模型。'));
      await active.savePrefs(withModelPick(saved, profile, pick));
      if (client.current !== active) throw new BridgeError(t('连接已改变，请重新选择模型。'));
      const next = { ...picksRef.current };
      if (pick) next[botId] = pick;
      else delete next[botId];
      picksRef.current = next;
      setModelPicks(next);
      setThreads(current => current.map(thread => thread.botId === botId
        ? { ...thread, threadModel: pick?.model || optionsRef.current[botId]?.current || '' } : thread));
    });
    modelWrites.current = write;
    await write;
  }, []);

  const museBgSyncAtRef = useRef<Record<string, number>>({});
  const syncAllNativeBotsInBackground = useCallback((force = false) => {
    const now = Date.now();
    const museBots = botsRef.current.filter(
      bot => bot.nativeBinding?.provider === 'muse' && bot.nativeBinding.accountId,
    );
    if (!museBots.length) return;
    const uniqueAccounts = Array.from(new Set(museBots.map(bot => bot.nativeBinding!.accountId)));
    const activeThread = viewingThreadRef.current
      ? threadsRef.current.find(row => row.id === viewingThreadRef.current)
      : undefined;
    const activeBinding = activeThread?.kind === 'bot'
      ? botsRef.current.find(bot => bot.id === activeThread.botId)?.nativeBinding
      : undefined;
    const priorityAcc = activeBinding?.provider === 'muse' ? activeBinding.accountId : '';
    const orderedAccounts = priorityAcc && uniqueAccounts.includes(priorityAcc)
      ? [priorityAcc, ...uniqueAccounts.filter(id => id !== priorityAcc)]
      : uniqueAccounts;
    orderedAccounts.forEach((accId, index) => {
      const delayMs = index === 0 ? 150 : 150 + index * 500;
      setTimeout(() => {
        if (AppState.currentState && AppState.currentState !== 'active') return;
        void ensureMuseSubscription(accId).catch(() => undefined);
      }, delayMs);
    });
    const candidateThreads = threadsRef.current.filter(row => {
      if (row.kind !== 'bot' || row.typing) return false;
      const binding = botsRef.current.find(bot => bot.id === row.botId)?.nativeBinding;
      if (binding?.provider !== 'muse' || !binding.accountId || !binding.sessionId) return false;
      const lastAt = museBgSyncAtRef.current[row.id] || 0;
      return force || now - lastAt >= 15_000;
    });
    candidateThreads.forEach((th, index) => {
      museBgSyncAtRef.current[th.id] = now;
      const delayMs = 350 + index * 450;
      setTimeout(() => {
        if (AppState.currentState && AppState.currentState !== 'active') return;
        const latest = threadsRef.current.find(row => row.id === th.id);
        if (!latest || latest.typing) return;
        void nativeHistoryLoader.current(th.id).catch(() => undefined);
      }, delayMs);
    });
  }, [ensureMuseSubscription]);

  const museAccountSignature = useMemo(
    () =>
      Array.from(
        new Set(
          bots
            .filter(bot => bot.nativeBinding?.provider === 'muse' && bot.nativeBinding.accountId)
            .map(bot => `${bot.id}:${bot.nativeBinding!.accountId}:${bot.nativeBinding!.sessionId || ''}`),
        ),
      ).sort().join('|'),
    [bots],
  );

  useEffect(() => {
    if (!museAccountSignature) return;
    const initTimer = setTimeout(() => {
      if (AppState.currentState && AppState.currentState !== 'active') return;
      syncAllNativeBotsInBackground(false);
    }, 900);
    const pollInterval = setInterval(() => {
      if (AppState.currentState && AppState.currentState !== 'active') return;
      syncAllNativeBotsInBackground(false);
    }, 60_000);
    if (typeof pollInterval === 'object' && pollInterval && typeof (pollInterval as { unref?: () => void }).unref === 'function') {
      (pollInterval as { unref: () => void }).unref();
    }
    return () => {
      clearTimeout(initTimer);
      clearInterval(pollInterval);
    };
  }, [museAccountSignature, syncAllNativeBotsInBackground]);

  const refresh = useCallback(async () => {
    syncAllNativeBotsInBackground(true);
    const active = client.current;
    const current = connectionRef.current;
    if (!active) return;
    try {
      await adopt(current.url, active.token, current.device, { fullGroups: true });
    } catch (error) {
      const message =
        error instanceof BridgeError ? error.message : t("无法从桥接服务读取数据。");
      const unauthorized = error instanceof BridgeError && error.code === 'unauthorized';
      // One failed refresh of a paired, synced phone is a hiccup, not "offline":
      // keep the controls usable and let each action report its own error.
      const keep = !unauthorized && syncedRef.current !== null && client.current === active;
      setConnection((state) => ({ ...state, status: keep ? state.status : 'error', error: message }));
      if (unauthorized) {
        syncedRef.current = null;
        savedRef.current = null;
        await writeSaved(null);
      }
      throw error;
    }
  }, [adopt, syncAllNativeBotsInBackground]);

  const saveChatPreferences = useCallback<Store['saveChatPreferences']>(async (botId, value) => {
    const active = client.current;
    const profile = profilesRef.current[botId];
    const isNativeBot = Boolean(botsRef.current.find(bot => bot.id === botId)?.nativeBinding);
    if (!active || profile === undefined || isNativeBot) {
      if (!isNativeBot && threadsRef.current.some(thread => thread.botId === botId && thread.id.startsWith('bot:'))) {
        throw new BridgeError(t('请先连接服务器。'));
      }
      const previous = chatPreferencesRef.current[botId] || readChatPreferences({}, '');
      chatPreferencesRef.current = { ...chatPreferencesRef.current, [botId]: { ...previous, ...value } };
      setChatPreferences(chatPreferencesRef.current);
      return;
    }
    // All whole-document preference writes share the model queue.
    // The switch moves at once; a failed write puts it back and reports why.
    const before = chatPreferencesRef.current[botId] || readChatPreferences({}, profile);
    chatPreferencesRef.current = { ...chatPreferencesRef.current, [botId]: { ...before, ...value } };
    setChatPreferences(chatPreferencesRef.current);
    const write = modelWrites.current.catch(() => undefined).then(async () => {
      if (client.current !== active) throw new BridgeError(t('连接已改变，请重试。'));
      const saved = await active.prefs();
      if (client.current !== active) throw new BridgeError(t('连接已改变，请重试。'));
      const updated = withChatPreferences(saved, profile, value);
      await active.savePrefs(updated);
      if (client.current !== active) throw new BridgeError(t('连接已改变，请重试。'));
      chatPreferencesRef.current = { ...chatPreferencesRef.current, [botId]: readChatPreferences(updated, profile) };
      setChatPreferences(chatPreferencesRef.current);
    });
    modelWrites.current = write;
    try {
      await write;
    } catch (error) {
      if (client.current === active) {
        const restored = { ...(chatPreferencesRef.current[botId] || before) };
        (Object.keys(value) as (keyof ChatPreferences)[]).forEach(key => { (restored as Record<string, unknown>)[key] = before[key]; });
        chatPreferencesRef.current = { ...chatPreferencesRef.current, [botId]: restored };
        setChatPreferences(chatPreferencesRef.current);
      }
      throw error;
    }
  }, []);

  const bridgeCall = useCallback(async <T,>(run: (active: BridgeClient) => Promise<T>) => {
    const active = client.current;
    if (!active || syncedRef.current === null) throw new BridgeError(t('请先连接服务器。'));
    const result = await run(active);
    if (client.current !== active) throw new BridgeError(t('连接已改变，请重试。'));
    return result;
  }, []);

  const codexBridge = useCodexBridge(bridgeCall);

  const {
    loadSessions,
    loadHistory,
    loadMonitor,
    loadTranscript,
    loadTodos,
    saveDescription,
    autoTagBot,
    loadJobs,
    createJob,
    jobAction,
    loadBotTools,
    saveBotMcpServer,
    deleteBotMcpServer,
    loadPushRelay,
    savePushRelay,
    testPushRelay,
    loadRuns,
    loadRunMessages,
  } = useBotAdmin({
    clientRef: client,
    syncedRef,
    savedRef,
    modelWritesRef: modelWrites,
    botsRef,
    threadsRef,
    setBots,
    setThreads,
    listCueSchedules,
    toggleCueSchedule,
    deleteCueSchedule,
  });

  const retry = useCallback(async () => {
    const saved = savedRef.current;
    if (!saved) return;
    const synced = syncedRef.current === `${saved.url}\n${saved.token}` && client.current !== null;
    // Returning to the app re-syncs quietly; only a phone that never synced shows "connecting".
    if (!synced) setConnection((state) => ({ ...state, status: 'connecting', error: undefined }));
    try {
      await adopt(saved.url, saved.token, saved.device);
    } catch (error) {
      const unauthorized = error instanceof BridgeError && error.code === 'unauthorized';
      if (unauthorized) {
        syncedRef.current = null;
        savedRef.current = null;
        await writeSaved(null);
      }
      const message = error instanceof BridgeError
        ? error.message
        : t("桥接服务未响应，请检查 Tailscale 是否已连接。");
      if (synced && !unauthorized && savedRef.current === saved) {
        setConnection((state) => ({ ...state, error: message }));
        return;
      }
      setConnection((state) => ({
        ...state,
        status: 'error',
        // A rejected token was deleted above, so this phone is no longer paired.
        device: unauthorized ? '' : state.device,
        error: message,
      }));
    }
  }, [adopt]);

  const connect = useCallback(
    async (rawUrl: string, code: string) => {
      const url = normalizeUrl(rawUrl);
      if (!url) throw new BridgeError(t("请先填写桥接服务的 HTTPS 地址。"), 'no_url');
      if (!code.trim()) throw new BridgeError(t("请填写在服务器上生成的配对码。"), 'no_code');
      setConnection((state) => ({ ...state, status: 'connecting', url, error: undefined }));

      try {
        const health = await bridgeHealth(url);
        if (!health.ok) {
          throw new BridgeError(t("桥接服务已运行，但 Hermes 未响应。"), 'no_hermes');
        }

        const deviceName =
          Platform.OS === 'ios' ? 'iPhone' : Platform.OS === 'android' ? 'Android' : t("当前浏览器");
        const paired = await bridgePair(url, code, deviceName);

        await adopt(url, paired.token, paired.device.name);
        const saved = { url, token: paired.token, device: paired.device.name };
        savedRef.current = saved;
        await writeSaved(saved);
      } catch (error) {
        const message =
          error instanceof BridgeError
            ? error.message
            : t("无法连接桥接服务，请检查地址、Tailscale 和服务器状态。");
        setConnection((state) => ({ ...state, status: 'error', error: message, url }));
        throw error;
      }
    },
    [adopt],
  );

  const disconnect = useCallback(async () => {
    const active = client.current;
    if (active?.nativeRelay && typeof active.nativeRelay.register === 'function' && relayWasActiveRef.current) {
      relayWasActiveRef.current = false;
      const deviceId = relayDeviceIdFor(connectionRef.current.device, active.token);
      void active.nativeRelay.register(deviceId, []).catch(() => undefined);
    }
    replySpeaker.cancel();
    syncGeneration.current++;
    syncRef.current = null;
    Object.values(watchesRef.current).forEach(watch => watch.detach());
    watchesRef.current = {};
    turnsRef.current = {};
    client.current = null;
    syncedRef.current = null;
    savedRef.current = null;
    await writeSaved(null);
    void clearHermesHostSnapshot().catch(() => undefined);
    setConnection({ status: 'offline', url: '', device: '', model: '', provider: '' });
    setDevices([]);
    profilesRef.current = {};
    optionsRef.current = {};
    picksRef.current = {};
    setModelOptions({});
    setModelPicks({});
    chatPreferencesRef.current = {};
    setChatPreferences({});
    const remainingNativeBots = botsRef.current.filter(bot => bot.nativeBinding);
    const remainingLocalThreads = threadsRef.current.filter(
      thread => thread.localGroup || remainingNativeBots.some(bot => bot.id === thread.botId),
    );
    if (remainingNativeBots.length || remainingLocalThreads.length) {
      botsRef.current = remainingNativeBots;
      threadsRef.current = remainingLocalThreads;
      setBots(remainingNativeBots);
      setThreads(remainingLocalThreads);
      setMessages(current => {
        const next: Record<string, Message[]> = {};
        remainingLocalThreads.forEach(thread => {
          if (current[thread.id]) next[thread.id] = current[thread.id];
        });
        return next;
      });
    } else {
      setBots(demo.current.bots);
      setThreads(demo.current.threads);
      setMessages(demo.current.messages);
    }
    pinnedOrderRef.current = remainingLocalThreads.filter(row => row.pinned).map(row => row.id);
    setPinnedOrder(pinnedOrderRef.current);
    setPrefs((current) => ({ ...current, connected: false, host: PREFS.host }));
  }, [replySpeaker]);

  const revokeDevice = useCallback(async (id: string) => {
    const active = client.current;
    if (!active) return;
    await active.revokeDevice(id);
    setDevices((current) => current.filter((device) => device.id !== id));
  }, []);

  // A phone that was paired once should not ask again at every launch.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [saved, hermesSnap] = await Promise.all([readSaved(), readHermesSnapshot()]);
      if (!saved || cancelled) return;
      savedRef.current = saved;
      const sameCacheHost = Boolean(hermesSnap.hostUrl && normalizeUrl(hermesSnap.hostUrl) === normalizeUrl(saved.url));
      const cachedServerBots = sameCacheHost ? hermesSnap.bots.filter(bot => !bot.nativeBinding) : [];
      const cachedServerThreads = sameCacheHost
        ? hermesSnap.threads.filter(thread => !thread.localGroup && !cachedServerBots.some(bot => bot.id === thread.botId && bot.nativeBinding))
        : [];
      if (Object.keys(hermesSnap.localPinned).length) {
        localPinnedRef.current = { ...hermesSnap.localPinned, ...localPinnedRef.current };
      }
      if (hermesSnap.pinnedOrder.length) {
        pinnedOrderRef.current = hermesSnap.pinnedOrder;
        setPinnedOrder(hermesSnap.pinnedOrder);
      }
      if (sameCacheHost) {
        picksRef.current = hermesSnap.modelPicks;
        setModelPicks(hermesSnap.modelPicks);
        chatPreferencesRef.current = hermesSnap.chatPreferences;
        setChatPreferences(hermesSnap.chatPreferences);
      }
      // Replace bundled demo bots immediately once a saved pairing exists,
      // showing cached real bots/groups/history while the bridge connects.
      const nativeBots = botsRef.current.filter(bot => bot.nativeBinding);
      const localThreads = threadsRef.current.filter(
        thread => thread.localGroup || nativeBots.some(bot => bot.id === thread.botId),
      );
      const mergedBots = [...cachedServerBots, ...nativeBots];
      const serverIds = new Set(cachedServerThreads.map(row => row.id));
      const mergedThreads = [
        ...cachedServerThreads.map(row => {
          const reconciled = row.kind === 'group'
            ? reconcileGroupThreadPreview(row, hermesSnap.messages[row.id] || [])
            : row;
          const epoch = normalizeEpochSec(reconciled.lastActivityAt);
          return {
            ...reconciled,
            pinned: reconciled.id.startsWith('bot:') && cachedServerBots.some(b => b.id === reconciled.botId)
              ? reconciled.pinned
              : (localPinnedRef.current[reconciled.id] ?? reconciled.pinned),
            ...(epoch ? { lastActivityAt: epoch, time: relativeTime(epoch) } : {}),
          };
        }),
        ...localThreads.filter(row => !serverIds.has(row.id)),
      ];
      botsRef.current = mergedBots;
      threadsRef.current = mergedThreads;
      setBots(mergedBots);
      setThreads(mergedThreads);
      if (sameCacheHost && Object.keys(hermesSnap.messages).length) {
        setMessages(current => {
          const next: Record<string, Message[]> = {};
          for (const row of localThreads) {
            if (current[row.id]) next[row.id] = current[row.id];
          }
          for (const [tid, msgs] of Object.entries(hermesSnap.messages)) {
            if (!next[tid]?.length && msgs.length) next[tid] = msgs;
          }
          return next;
        });
      }
      setConnection((state) => ({ ...state, status: 'connecting', url: saved.url, device: saved.device }));
      try {
        await adopt(saved.url, saved.token, saved.device);
      } catch (error) {
        if (cancelled) return;
        const unauthorized = error instanceof BridgeError && error.code === 'unauthorized';
        if (unauthorized) {
          savedRef.current = null;
          await writeSaved(null);
        }
        setConnection({
          status: 'error',
          url: saved.url,
          device: unauthorized ? '' : saved.device,
          model: '',
          provider: '',
          error:
            error instanceof BridgeError
              ? error.message
              : t("桥接服务未响应，请检查 Tailscale 是否已连接。"),
        });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [adopt]);

  // Coming back from Tailscale or another app is the usual moment the bridge is
  // reachable again.
  useEffect(() => {
    let foregroundTimers: ReturnType<typeof setTimeout>[] = [];
    const clearForegroundTimers = () => {
      for (const timer of foregroundTimers) clearTimeout(timer);
      foregroundTimers = [];
    };
    const subscription = AppState.addEventListener('change', (state) => {
      const activeNow = state === 'active';
      setAppActive(activeNow);
      setWatchdogForegroundState(activeNow);
      if (!activeNow) { clearForegroundTimers(); replySpeaker.cancel(); }
      Object.values(watchesRef.current).forEach(watch => activeNow ? watch.resume() : watch.pause());
      if (activeNow) {
        clearForegroundTimers();
        if (savedRef.current) void retry();
        resumeNativePendingOnForeground({ musePending: musePendingRef.current, cuePending: nativePendingRef.current, ensureMuseSubscription, scheduleMuseHistoryBackfill, startCueSocket: cueNative.startSocket, cueRequest: cueNative.request, isLazySessionId: isMuseLazySessionId });
        const boundMuseAccounts = botsRef.current
          .filter(bot => bot.nativeBinding?.provider === 'muse' && bot.nativeBinding.accountId)
          .map(bot => bot.nativeBinding!.accountId);
        const subscribedAccounts = Array.from(museSubscriptionsRef.current).map(s => s.startsWith('muse-sub:') ? s.slice(9) : '').filter(Boolean);
        const uniqueAccounts = Array.from(new Set([...boundMuseAccounts, ...subscribedAccounts]));
        if (uniqueAccounts.length) {
          const activeThread = viewingThreadRef.current ? threadsRef.current.find(row => row.id === viewingThreadRef.current) : undefined;
          const activeBinding = activeThread?.kind === 'bot' ? botsRef.current.find(bot => bot.id === activeThread.botId)?.nativeBinding : undefined;
          const priorityAccountId = activeBinding?.provider === 'muse' ? activeBinding.accountId : '';
          const orderedAccounts = priorityAccountId && uniqueAccounts.includes(priorityAccountId) ? [priorityAccountId, ...uniqueAccounts.filter(id => id !== priorityAccountId)] : uniqueAccounts;
          orderedAccounts.forEach((accId, index) => {
            const delayMs = index === 0 ? 250 : 250 + index * 650 + Math.floor(Math.random() * 500);
            const timer = setTimeout(() => {
              if (AppState.currentState && AppState.currentState !== 'active') return;
              void ensureMuseSubscription(accId).catch(() => undefined);
            }, delayMs);
            foregroundTimers.push(timer);
          });
        }
        const syncTimer = setTimeout(() => {
          if (AppState.currentState && AppState.currentState !== 'active') return;
          syncAllNativeBotsInBackground(true);
        }, 650);
        foregroundTimers.push(syncTimer);
      }
    });
    return () => {
      clearForegroundTimers();
      subscription.remove();
    };
  }, [retry, replySpeaker, ensureMuseSubscription, scheduleMuseHistoryBackfill, syncAllNativeBotsInBackground]);

  const executeRelayedNativeRequest = useCallback(async (request: NativeRelayRequest): Promise<string> => {
    const bot = botsRef.current.find(row => row.id === request.agentId);
    const binding = bot?.nativeBinding;
    if (!binding || !binding.sessionId) {
      throw new Error('Phone-native agent is not bound to an active session.');
    }
    if (binding.crossSpace === false) {
      throw new Error('Cross-space communication is disabled for this phone-native agent.');
    }
    const prompt = formatCrossSpacePromptForNative(request.sender, request.message);
    const relayAssistantId = `relay:${request.requestId}`;
    let replyText = '';
    if (binding.provider === 'cue') {
      replyText = await withNativeSessionQueue(binding.accountId, binding.sessionId, () =>
        sendCueMessageWithWatchdog({
          accountId: binding.accountId,
          sessionId: binding.sessionId!,
          threadId: '',
          botId: binding.id,
          prompt,
          assistantId: relayAssistantId,
          label: binding.name,
          idleMs: 110_000,
        }),
      );
      if (replyText.trim()) refreshNativeQuotaInBackground('cue', binding.accountId);
    } else if (binding.provider === 'muse') {
      const initialSessionId = await readCrossSpaceMuseSessionId(binding.accountId);
      replyText = await withNativeSessionQueue(binding.accountId, initialSessionId || `cross-space:${binding.accountId}`, async () => {
        const { createMuseAccountSession, isMuseLazySessionId, MUSE_LAZY_SESSION_ID, museNative: museGateway } = await import('./museNative');
        let sessionId = await readCrossSpaceMuseSessionId(binding.accountId);
        if (!sessionId) {
          const created = await createMuseAccountSession(binding.accountId, museGateway.gatewayRequest).catch(() => '');
          if (created && created !== binding.accountId && !isMuseLazySessionId(created)) {
            sessionId = created;
            await saveCrossSpaceMuseSessionId(binding.accountId, sessionId);
          }
        }
        const requestId = `muse-relay-${request.requestId}`;
        let stopWatchdog: () => void = () => undefined;
        const reply = new Promise<string>((resolve, reject) => {
          stopWatchdog = createLivenessWatchdog(
            () => musePendingRef.current[requestId]?.lastDeltaAt || 0,
            () => {
              delete musePendingRef.current[requestId];
              reject(new Error(`${binding.name} 回复超时。`));
            },
            110_000,
            300_000,
          );
          musePendingRef.current[requestId] = {
            threadId: '',
            botId: binding.id,
            assistantId: relayAssistantId,
            text: '',
            accountId: binding.accountId,
            sessionId: sessionId || MUSE_LAZY_SESSION_ID,
            lastDeltaAt: Date.now(),
            resolve: value => { stopWatchdog(); resolve(value); },
            reject: error => { stopWatchdog(); reject(error); },
          };
        });
        void reply.catch(() => undefined);
        try {
          const relayPayload: Record<string, unknown> = {
            ...(sessionId && !isMuseLazySessionId(sessionId) ? { session_id: sessionId } : {}),
            node_id: museNodeId(binding.accountId),
            items: [{ type: 'text', text: prompt }],
            capabilities: MUSE_CHAT_CAPABILITIES,
          };
          const result = await sendMuseStreamWithRetry({
            requestId,
            accountId: binding.accountId,
            payload: relayPayload,
          });
          if (result.status < 200 || result.status >= 300) throw new Error(`Muse 请求失败（HTTP ${result.status}）`);
          const ackError = museStreamAckError(result.body);
          if (ackError) throw new Error(ackError);
          const ack = museStreamAck(result.body) || museJson(result.body);
          const ackResult = ack.result && typeof ack.result === 'object' ? ack.result as Record<string, any> : {};
          const ackSessionId = String(ack.session_id || ack.sessionId || ackResult.session_id || ackResult.sessionId || '').trim();
          if ((!sessionId || isMuseLazySessionId(sessionId)) && ackSessionId && ackSessionId !== binding.accountId) {
            sessionId = ackSessionId;
            await saveCrossSpaceMuseSessionId(binding.accountId, ackSessionId);
          }
          const pending = musePendingRef.current[requestId];
          if (pending) {
            if (sessionId) pending.sessionId = sessionId;
            pending.userMessageId = String(ack.user_message_id || ack.userMessageId || ack.message_id || ackResult.user_message_id || ackResult.userMessageId || ackResult.message_id || '');
            pending.acknowledged = true;
            const earlyEvents = pending.earlyEvents || [];
            pending.earlyEvents = [];
            for (const event of earlyEvents) museEventHandlerRef.current(event);
          }
          if (pending?.userMessageId && !pending.text.trim() && sessionId && !isMuseLazySessionId(sessionId)) {
            scheduleMuseHistoryBackfill(requestId, binding.accountId, sessionId, pending.userMessageId, 2500);
          }
          return await reply;
        } finally {
          stopWatchdog();
          const pending = musePendingRef.current[requestId];
          if (pending?.doneTimer) clearTimeout(pending.doneTimer);
          if (pending?.fallbackTimer) clearTimeout(pending.fallbackTimer);
          delete musePendingRef.current[requestId];
        }
      });
      if (replyText.trim()) {
        refreshNativeQuotaInBackground('muse', binding.accountId);
        if (looksLikeMuseAvatarRedesign(prompt) || looksLikeMuseAvatarRedesign(replyText)) {
          scheduleMuseAvatarRefresh(binding.accountId, 3500);
        }
      }
    } else {
      throw new Error('Unsupported phone-native provider.');
    }
    const cleanReply = replyText.trim();
    const targetThreadId = `bot:${binding.id}`;
    if (cleanReply && threadsRef.current.some(row => row.id === targetThreadId)) {
      const noticeText = t('已自动回复来自「{0}」的跨空间消息。', { '0': request.sender });
      setMessages(current => ({
        ...current,
        [targetThreadId]: [
          ...(current[targetThreadId] || []),
          { id: `${relayAssistantId}:notice`, from: '', text: noticeText, notice: true },
        ],
      }));
    }
    return cleanReply;
  }, [ensureMuseSubscription, refreshNativeQuotaInBackground, scheduleMuseHistoryBackfill]);

  const relayAgents = useMemo(() => {
    const bindings = bots
      .map(bot => bot.nativeBinding)
      .filter((binding): binding is NativeBinding => Boolean(binding));
    return buildNativeRelayAgents(bindings);
  }, [bots]);
  const relayAgentsSignature = useMemo(() => JSON.stringify(relayAgents), [relayAgents]);

  useEffect(() => {
    const active = client.current;
    if (connection.status !== 'connected' || !appActive || !active?.nativeRelay) return;
    if (
      typeof active.nativeRelay.register !== 'function' ||
      typeof active.nativeRelay.poll !== 'function' ||
      typeof active.nativeRelay.reply !== 'function'
    ) {
      return;
    }
    const agents = JSON.parse(relayAgentsSignature) as ReturnType<typeof buildNativeRelayAgents>;
    const deviceId = relayDeviceIdFor(connection.device, active.token);
    if (agents.length === 0) {
      if (relayWasActiveRef.current) {
        relayWasActiveRef.current = false;
        void active.nativeRelay.register(deviceId, []).catch(() => undefined);
      }
      return;
    }
    relayWasActiveRef.current = true;
    const loop = createNativeRelayLoop({
      deviceId,
      agents,
      transport: active.nativeRelay,
      execute: executeRelayedNativeRequest,
    });
    return () => {
      loop.stop(false);
    };
  }, [connection.status, connection.url, connection.device, appActive, relayAgentsSignature, executeRelayedNativeRequest]);

  useEffect(() => () => {
    replySpeaker.cancel();
    syncGeneration.current++;
    Object.values(watchesRef.current).forEach(watch => watch.detach());
    watchesRef.current = {};
  }, [replySpeaker]);

  /* ----------------------------------------------------------- the bots */

  const addBot = useCallback<Store['addBot']>(
    async ({ name, shape, color, model, section, selectedModel, nativeBinding }) => {
      const label = name.trim() || t("新智能体");
      const cleanSection = normalizeDepartmentName(section);
      if (nativeBinding) {
        const resolvedNativeSection = cleanSection || normalizeDepartmentName(nativeBinding.section) || undefined;
        const createdBinding = await persistNativeBinding({ ...nativeBinding, name: label, section: resolvedNativeSection, avatarColor: color, avatarShape: shape, avatarStyle: nativeBinding.avatarStyle });
        if (!createdBinding.sessionId) throw new BridgeError(t('该账号尚无可用的原生会话。请先刷新账号会话后再创建 Bot。'));
        if (resolvedNativeSection) void registerDepartment(resolvedNativeSection);
        await reloadNativeBindings();
        const id = createdBinding.id;
        const bot: Bot = {
          ...nativeBindingToBot(createdBinding),
          name: label,
          shape: createdBinding.avatarShape || shape,
          color: createdBinding.avatarColor || color,
          avatarStyle: createdBinding.avatarStyle,
          section: createdBinding.section || undefined,
          session: createdBinding.sessionId.slice(0, 8),
        };
        setBots(current => [...current.filter(entry => entry.id !== id), bot]);
        const threadId = `bot:${id}`;
        setThreads(current => {
          const preview = `${t('已绑定 {0} 原生账号', { '0': createdBinding.provider === 'cue' ? 'Cue' : 'Muse' })}${nativeQuotaLabel(createdBinding.quota) ? ` · ${nativeQuotaLabel(createdBinding.quota)}` : ''}`;
          const existing = current.some(entry => entry.id === threadId);
          if (existing) return current.map(entry => entry.id === threadId
            ? { ...entry, name: label, section: bot.section, sessionId: createdBinding.sessionId, preview }
            : entry.kind === 'group' ? withUpdatedGroupMemberBinding(entry, createdBinding) : entry);
          return [{ id: threadId, kind: 'bot', botId: id, name: label, section: bot.section, preview, time: t('刚刚'), threadModel: '', sessionId: createdBinding.sessionId }, ...current];
        });
        setMessages(current => ({ ...current, [threadId]: [] }));
        return threadId;
      }
      const online = syncedRef.current !== null;
      const taken = bots.map((bot) => bot.id);
      // A Hermes profile name is ASCII; the display name travels as the title.
      const profile = profileNameFor(label, taken);
      const id = online ? profile : uniqueId(slug(label), taken);
      const bot: Bot = {
        id,
        name: label,
        shape,
        color,
        section: cleanSection || undefined,
        role: online ? 'Hermes' : t("新建"),
        session: Math.random().toString(16).slice(2, 6),
      };
      if (cleanSection) {
        void registerDepartment(cleanSection);
        if (!online) void writeLocalBotSection(id, cleanSection);
      }
      setBots((current) => [...current, bot]);
      const threadId = online
        ? `bot:${id}`
        : uniqueId(`${id}-thread`, threadsRef.current.map((thread) => thread.id));
      setThreads((current) => [
        {
          id: threadId,
          kind: 'bot',
          botId: bot.id,
          name: label,
          description: bot.description,
          tag: bot.tag,
          section: bot.section,
          preview: online ? t("正在服务器上创建…") : t("已创建演示智能体。"),
          time: t("刚刚"),
          threadModel: online ? '' : model,
        },
        ...current,
      ]);
      setMessages((current) => ({ ...current, [threadId]: [] }));

      if (online && client.current) {
        const active = client.current;
        const createPromise = active
          .createBot({
            name: profile,
            title: label,
            color,
            shape,
            ...(selectedModel ? { model: selectedModel } : {}),
          })
          .then(async (created) => {
            if (client.current !== active) return undefined;
            profilesRef.current[created.id] = created.profile || 'default';
            // Pre-warm both models and the initial conversation session in parallel so
            // the first user message dispatches immediately without waiting on createSession.
            const [options, initialSession] = await Promise.all([
              active.models(created.id).catch(() => undefined),
              active.createSession(created.id, label).catch(() => undefined),
            ]);
            if (client.current !== active) return undefined;
            if (options) {
              optionsRef.current = { ...optionsRef.current, [created.id]: options };
              setModelOptions(optionsRef.current);
            }
            if (selectedModel) {
              const nextPicks = { ...picksRef.current, [created.id]: selectedModel };
              picksRef.current = nextPicks;
              setModelPicks(nextPicks);
            }
            setBots((current) =>
              current.map((entry) => (entry.id === id ? { ...toBot(created), name: label, section: cleanSection || undefined } : entry)),
            );
            if (cleanSection) {
              try {
                const write = modelWrites.current.catch(() => undefined).then(async () => {
                  const saved = await active.prefs();
                  const assignments = { ...((saved.mobileBotSections as Record<string, string> | undefined) || {}), [created.id]: cleanSection };
                  await active.savePrefs({ ...saved, mobileBotSections: assignments });
                });
                modelWrites.current = write;
                await write;
                void writeLocalBotSection(created.id, cleanSection);
              } catch {
                setConnection((state) => ({ ...state, error: t('智能体已创建，但部门设置未保存。请稍后在智能体设置中重试。') }));
              }
            }
            setThreads((current) =>
              current.map((entry) =>
                entry.id === threadId
                  ? {
                      ...entry,
                      botId: created.id,
                      sessionId: entry.sessionId || initialSession?.id,
                      preview: t("暂无会话"),
                      time: '',
                      threadModel: selectedModel?.model || options?.current || '',
                    }
                  : entry,
              ),
            );
            return { botId: created.id, sessionId: initialSession?.id };
          })
          .catch((error: unknown) => {
            const message =
              error instanceof BridgeError ? error.message : t("无法创建智能体。");
            // Nothing exists on the server, so the placeholder goes away.
            setBots((current) => current.filter((entry) => entry.id !== id));
            setThreads((current) => current.filter((entry) => entry.id !== threadId));
            setConnection((state) => ({ ...state, error: t("无法创建智能体：{0}", { "0": message }) }));
            return undefined;
          })
          .finally(() => {
            if (pendingBotCreatesRef.current[id] === createPromise) {
              delete pendingBotCreatesRef.current[id];
            }
          });
        pendingBotCreatesRef.current[id] = createPromise;
      }
      return threadId;
    },
    [bots],
  );

  const updateBot = useCallback<Store['updateBot']>(
    async (id, patch) => {
      const hasSection = patch.section !== undefined;
      const cleanSection = hasSection ? normalizeDepartmentName(patch.section) : '';
      const resolvedSection = cleanSection || undefined;
      const nativeBinding = botsRef.current.find(bot => bot.id === id)?.nativeBinding;
      if (nativeBinding) {
        const nextBinding = await updateNativeBotPresentation(id, {
          ...(patch.name !== undefined ? { name: patch.name } : {}),
          ...(hasSection ? { section: resolvedSection } : {}),
          ...(patch.color !== undefined ? { avatarColor: patch.color } : {}),
          ...(patch.shape !== undefined ? { avatarShape: patch.shape } : {}),
          ...(patch.avatarStyle !== undefined ? { avatarStyle: patch.avatarStyle } : {}),
        });
        if (!nextBinding) throw new BridgeError(t('找不到已绑定的账号。'));
        if (cleanSection) void registerDepartment(cleanSection);
        const syncedSection = normalizeDepartmentName(nextBinding.section) || undefined;
        setBots(current => current.map(bot => bot.id === id ? {
          ...bot, ...patch, avatarStyle: nextBinding.avatarStyle, section: syncedSection, nativeBinding: nextBinding,
        } : bot));
        setThreads(current => current.map(thread => thread.kind === 'bot' && thread.botId === id ? {
          ...thread,
          ...(patch.name !== undefined ? { name: patch.name } : {}),
          ...(hasSection ? { section: syncedSection } : {}),
        } : thread.kind === 'group' ? withUpdatedGroupMemberBinding(thread, nextBinding) : thread));
        return;
      }
      const active = client.current;
      const serverBot = threadsRef.current.some(thread => thread.botId === id && thread.id.startsWith('bot:'));
      const bridgePatch = {
        ...(patch.name ? { title: patch.name } : {}),
        ...(patch.color ? { color: patch.color } : {}),
        ...(patch.shape ? { shape: patch.shape } : {}),
        ...(patch.tag !== undefined ? { tag: patch.tag } : {}),
      };
      const hasBridgeFields = Object.keys(bridgePatch).length > 0;
      if (serverBot || active || savedRef.current) {
        if (!active || syncedRef.current === null) throw new BridgeError(t('请先连接服务器。'));
        if (hasBridgeFields) {
          await active.updateBot(id, bridgePatch);
          if (client.current !== active) throw new BridgeError(t('连接已改变，请重试。'));
        }
      }
      if (hasSection) {
        if (active) {
          const write = modelWrites.current.catch(() => undefined).then(async () => {
            if (client.current !== active) throw new BridgeError(t('连接已改变，请重试。'));
            const saved = await active.prefs();
            const assignments = { ...((saved.mobileBotSections as Record<string, string> | undefined) || {}) };
            if (cleanSection) assignments[id] = cleanSection;
            else delete assignments[id];
            await active.savePrefs({ ...saved, mobileBotSections: assignments });
            if (client.current !== active) throw new BridgeError(t('连接已改变，请重试。'));
          });
          modelWrites.current = write;
          await write;
        }
        await writeLocalBotSection(id, cleanSection);
        if (cleanSection) void registerDepartment(cleanSection);
      }
      setBots((current) => current.map((bot) => (bot.id === id ? { ...bot, ...patch, ...(hasSection ? { section: resolvedSection } : {}) } : bot)));
      if (patch.name) {
        setThreads((current) =>
          current.map((thread) =>
            thread.kind === 'bot' && thread.botId === id ? { ...thread, name: patch.name! } : thread,
          ),
        );
      }
      if (patch.tag !== undefined) {
        setThreads((current) => current.map((thread) =>
          thread.kind === 'bot' && thread.botId === id ? { ...thread, tag: patch.tag } : thread,
        ));
      }
      if (hasSection) {
        setThreads(current => current.map(thread => thread.kind === 'bot' && thread.botId === id
          ? { ...thread, section: resolvedSection } : thread));
      }
    },
    [],
  );

  /* ------------------------------------------- what a bot is and runs */

  const setBotPermissions = useCallback<Store['setBotPermissions']>(async (botId, values) => {
    const existingNative = botsRef.current.find(bot => bot.id === botId)?.nativeBinding;
    if (existingNative) {
      if (values.crossSpace === undefined) return;
      const nextCrossSpace = Boolean(values.crossSpace);
      const updated = await updateNativeBindingCrossSpace(botId, nextCrossSpace);
      if (!updated) throw new BridgeError(t('找不到已绑定的账号。'));
      setBots(current => current.map(bot => bot.id === botId ? {
        ...bot,
        nativeBinding: updated,
        permissions: { crossSpace: nextCrossSpace, manageCreated: false },
      } : bot));
      return;
    }
    const active = client.current;
    if (!active || syncedRef.current === null) throw new BridgeError(t('请先连接服务器。'));
    const snapshot = botsRef.current;
    const before = snapshot.find(bot => bot.id === botId)?.permissions ?? { crossSpace: false, manageCreated: false, coordinator: false };
    const optimisticNext: Bot['permissions'] = values.coordinator === true
      ? { ...before, ...values, crossSpace: true, manageCreated: true, coordinator: true }
      : ({ ...before, ...values } as Bot['permissions']);
    setBots(current => current.map(bot => {
      if (bot.id === botId) return { ...bot, permissions: optimisticNext };
      if (values.coordinator === true && !bot.nativeBinding && bot.permissions?.coordinator) {
        return { ...bot, permissions: { ...bot.permissions, coordinator: false } };
      }
      return bot;
    }));
    try {
      const raw = await active.setPermissions(botId, values);
      if (client.current !== active) throw new BridgeError(t('连接已改变，请重试。'));
      const serverPerms = toBot(raw).permissions ?? { crossSpace: false, manageCreated: false, coordinator: false };
      setBots(current => current.map(bot => {
        if (bot.id === botId) return { ...bot, permissions: serverPerms };
        if (serverPerms.coordinator && !bot.nativeBinding && bot.permissions?.coordinator) {
          return { ...bot, permissions: { ...bot.permissions, coordinator: false } };
        }
        return bot;
      }));
      if (values.coordinator !== undefined && typeof active.prefs === 'function' && typeof active.savePrefs === 'function') {
        void active.prefs().then(saved => {
          if (client.current !== active) return;
          const currentPrefId = typeof saved.mobileCoordinatorBotId === 'string' ? saved.mobileCoordinatorBotId : '';
          const nextPrefId = serverPerms.coordinator ? botId : (currentPrefId === botId ? '' : currentPrefId);
          if (nextPrefId === currentPrefId) return;
          return active.savePrefs({ ...saved, mobileCoordinatorBotId: nextPrefId });
        }).catch(() => undefined);
      }
    } catch (error) {
      const coordinatorUnsupported =
        values.coordinator !== undefined &&
        error instanceof BridgeError &&
        (error.code === 'bad_permissions' || /bad_permissions|crossSpace|manageCreated/i.test(error.message));
      if (coordinatorUnsupported && client.current === active) {
        const nextCoordinator = Boolean(values.coordinator);
        try {
          let fallbackPerms: Bot['permissions'] = {
            crossSpace: nextCoordinator ? true : before.crossSpace === true,
            manageCreated: nextCoordinator ? true : before.manageCreated === true,
            coordinator: nextCoordinator,
          };
          if (nextCoordinator) {
            const fallbackRaw = await active.setPermissions(botId, { crossSpace: true, manageCreated: true });
            if (client.current !== active) throw new BridgeError(t('连接已改变，请重试。'));
            const basePerms = toBot(fallbackRaw).permissions;
            fallbackPerms = {
              crossSpace: basePerms?.crossSpace ?? true,
              manageCreated: basePerms?.manageCreated ?? true,
              coordinator: true,
            };
          }
          if (typeof active.prefs === 'function' && typeof active.savePrefs === 'function') {
            try {
              const saved = await active.prefs();
              if (client.current === active) {
                const currentPrefId = typeof saved.mobileCoordinatorBotId === 'string' ? saved.mobileCoordinatorBotId : '';
                const nextPrefId = nextCoordinator ? botId : (currentPrefId === botId ? '' : currentPrefId);
                await active.savePrefs({ ...saved, mobileCoordinatorBotId: nextPrefId });
              }
            } catch { /* ignore prefs persistence errors */ }
          }
          if (client.current !== active) throw new BridgeError(t('连接已改变，请重试。'));
          setBots(current => current.map(bot => {
            if (bot.id === botId) return { ...bot, permissions: fallbackPerms };
            if (nextCoordinator && !bot.nativeBinding && bot.permissions?.coordinator) {
              return { ...bot, permissions: { ...bot.permissions, coordinator: false } };
            }
            return bot;
          }));
          return;
        } catch (fallbackError) {
          if (client.current === active) setBots(snapshot);
          throw fallbackError;
        }
      }
      if (client.current === active) setBots(snapshot);
      throw error;
    }
  }, []);

  const loadNativeHistory = useCallback<Store['loadNativeHistory']>(async threadId => {
    const generation = (nativeHistoryGeneration.current[threadId] || 0) + 1;
    nativeHistoryGeneration.current[threadId] = generation;
    const thread = threadsRef.current.find(row => row.id === threadId);
    const binding = thread?.kind === 'bot' ? botsRef.current.find(bot => bot.id === thread.botId)?.nativeBinding : undefined;
    if (binding?.provider === 'muse' && binding.accountId) {
      void ensureMuseSubscription(binding.accountId).catch(() => undefined);
    } else if (binding?.provider === 'cue' && binding.accountId && binding.sessionId && typeof cueNative.startSocket === 'function') {
      void cueNative.startSocket(binding.accountId, binding.sessionId).catch(() => undefined);
    }
    if (!binding?.sessionId || (binding.provider !== 'muse' && binding.provider !== 'cue')) return;
    const expectedAccountId = binding.accountId;
    const expectedSessionId = binding.sessionId;
    if (binding.provider === 'cue') {
      const loaded = await loadCueThreadHistory({ cueNative }, binding);
      if (!loaded) return;
      const currentThread = threadsRef.current.find(row => row.id === threadId);
      const currentBinding = currentThread?.kind === 'bot' ? botsRef.current.find(bot => bot.id === currentThread.botId)?.nativeBinding : undefined;
      if (
        nativeHistoryGeneration.current[threadId] !== generation ||
        currentBinding?.provider !== 'cue' ||
        currentBinding.accountId !== expectedAccountId ||
        currentBinding.sessionId !== expectedSessionId ||
        !loaded.messages.length
      ) {
        return;
      }
      const existingCueRows = messagesRef.current[threadId] || [];
      const mergedCue = mergeNativeHistoryMessages(loaded.messages, existingCueRows, loaded.prefix);
      const freshCueReply = currentThread && !currentThread.typing
        ? detectNewNativeAssistantReply({
            existingRows: existingCueRows,
            mergedRows: mergedCue,
            botId: currentThread.botId,
          })
        : null;
      setMessages(current => ({
        ...current,
        [threadId]: mergeNativeHistoryMessages(loaded.messages, current[threadId] || [], loaded.prefix),
      }));
      const last = mergedCue[mergedCue.length - 1] || loaded.messages[loaded.messages.length - 1];
      const lastEpoch = normalizeEpochSec(last?.createdAt) || undefined;
      if (last) patchNativeThread(threadId, last.text, !currentThread?.typing, lastEpoch);
      if (freshCueReply && currentThread) {
        void replyNotifier.complete({
          host: 'native:cue',
          botId: currentThread.botId,
          threadId,
          sessionId: expectedSessionId,
          requestId: `history:${freshCueReply.id}`,
          name: currentThread.name,
          preview: freshCueReply.preview,
        });
      }
      return;
    }
    const loaded = await loadMuseThreadHistory(
      {
        museNative,
        ensureSubscription: ensureMuseSubscription,
        listSessions: listMuseAccountSessions,
        attachSession: attachMuseBindingSession,
        reloadBindings: reloadNativeBindings,
      },
      binding,
    );
    if (!loaded) return;
    const museSessionId = loaded.resolvedSessionId || expectedSessionId;
    if (loaded.extractedPrompts?.length) {
      upsertMusePrompts(binding.accountId, loaded.extractedPrompts);
    }
    void refreshMusePrompts(binding.accountId).catch(() => undefined);
    const currentThread = threadsRef.current.find(row => row.id === threadId);
    const currentBinding = currentThread?.kind === 'bot' ? botsRef.current.find(bot => bot.id === currentThread.botId)?.nativeBinding : undefined;
    const generationMatches =
      nativeHistoryGeneration.current[threadId] === generation ||
      (isMuseLazySessionId(expectedSessionId) && currentBinding?.sessionId === museSessionId);
    if (
      !generationMatches ||
      currentBinding?.provider !== 'muse' ||
      currentBinding.accountId !== expectedAccountId ||
      (currentBinding.sessionId !== expectedSessionId && currentBinding.sessionId !== museSessionId) ||
      !loaded.messages.length
    ) {
      return;
    }
    const existingRows = messagesRef.current[threadId] || [];
    const mergedNow = mergeNativeHistoryMessages(loaded.messages, existingRows, loaded.prefix);
    const freshMuseReply = currentThread && !currentThread.typing
      ? detectNewNativeAssistantReply({
          existingRows,
          mergedRows: mergedNow,
          botId: currentThread.botId,
          isIgnoredText: isPhonePilotInternalReplyText,
        })
      : null;
    setMessages(current => ({
      ...current,
      [threadId]: mergeNativeHistoryMessages(loaded.messages, current[threadId] || [], loaded.prefix),
    }));
    const last = mergedNow[mergedNow.length - 1] || loaded.messages[loaded.messages.length - 1];
    const existingLastCreatedAt = existingRows.length ? existingRows[existingRows.length - 1]?.createdAt : undefined;
    const lastEpoch = normalizeEpochSec(last?.createdAt) || normalizeEpochSec(existingLastCreatedAt) || currentThread?.lastActivityAt || undefined;
    if (last) patchNativeThread(threadId, last.text, !currentThread?.typing, lastEpoch);
    if (freshMuseReply && currentThread) {
      void replyNotifier.complete({
        host: 'native:muse',
        botId: currentThread.botId,
        threadId,
        sessionId: museSessionId,
        requestId: `history:${freshMuseReply.id}`,
        name: currentThread.name,
        preview: freshMuseReply.preview,
      });
    }
  }, [patchNativeThread, refreshMusePrompts, reloadNativeBindings, replyNotifier, upsertMusePrompts]);
  nativeHistoryLoader.current = loadNativeHistory;

  const removeBot = useCallback<Store['removeBot']>(async (id) => {
    if (botById(id)?.primary) throw new BridgeError(t('主智能体不能删除。'));
    const nativeBot = botsRef.current.find(bot => bot.id === id)?.nativeBinding;
    const active = client.current;
    const serverBot = !nativeBot && threadsRef.current.some(thread => thread.botId === id && thread.id.startsWith('bot:'));
    if (!nativeBot && (serverBot || active || savedRef.current)) {
      if (!active || syncedRef.current === null) throw new BridgeError(t('请先连接服务器。'));
      await active.deleteBot(id);
      if (client.current !== active) throw new BridgeError(t('连接已改变，请重试。'));
    }
    const remainingBindings = nativeBot ? await removeNativeBinding(id) : [];
    const removed = new Set(threadsRef.current.filter(thread =>
      (thread.kind === 'bot' && thread.botId === id) ||
      (thread.kind === 'group' && !groupHasEnoughMembers(withoutGroupMember(thread, id)))
    ).map(thread => thread.id));
    await Promise.all(threadsRef.current
      .filter(thread => removed.has(thread.id) && thread.localGroup)
      .map(thread => removeNativeGroupSnapshot(thread.id)));
    invalidateSync();
    for (const thread of threadsRef.current) {
      if (removed.has(thread.id) || thread.kind === 'group' && thread.members?.includes(id)) retireThread(thread.id);
    }
    threadsRef.current = threadsRef.current.filter(thread => !removed.has(thread.id)).map(thread => {
      if (thread.kind !== 'group' || !thread.members?.includes(id) && !thread.nativeMembers?.some(member => member.id === id)) return thread;
      const updated = withoutGroupMember(thread, id);
      return { ...updated, typing: false, tool: undefined,
        subtitle: t('{0} 个智能体 · 原生账号群组', { '0': (updated.members?.length || 0) + (updated.nativeMembers?.length || 0) }) };
    });
    setBots(current => {
      const next = current.filter(bot => bot.id !== id);
      if (!nativeBot) return next;
      const remaining = canonicalNativeBindings(remainingBindings);
      const existingIds = new Set(next.map(bot => bot.id));
      const restored = remaining.filter(binding => !existingIds.has(binding.id)).map(nativeBindingToBot);
      return restored.length ? [...next, ...restored] : next;
    });
    setThreads(threadsRef.current);
    setMessages(current => Object.fromEntries(Object.entries(current).filter(([key]) => !removed.has(key))));
    const nextPicks = { ...picksRef.current }; delete nextPicks[id];
    picksRef.current = nextPicks; setModelPicks(nextPicks);
    const nextOptions = { ...optionsRef.current }; delete nextOptions[id];
    optionsRef.current = nextOptions; setModelOptions(nextOptions);
    const nextChatPreferences = { ...chatPreferencesRef.current }; delete nextChatPreferences[id];
    chatPreferencesRef.current = nextChatPreferences; setChatPreferences(nextChatPreferences);
    delete profilesRef.current[id];
  }, [botById, invalidateSync, retireThread]);

  /* ----------------------------------------------------------- the groups */

  const addGroup = useCallback<Store['addGroup']>(
    async ({ name, members, model, nativeMembers }) => {
      const label = name.trim() || t("团队");
      const active = client.current;
      // A group containing direct Cue/Muse accounts is a local native group.
      // It must never be sent to the Hermes bridge, which cannot impersonate
      // those accounts and would otherwise produce a misleading API group.
      if ((nativeMembers?.length || 0) > 0 || members.some(memberId => botsRef.current.find(bot => bot.id === memberId)?.nativeBinding)) {
        if (members.length && (!active || syncedRef.current === null)) throw new BridgeError(t('混合群还包含 Hermes 智能体，请先连接 Hermes 服务。'));
        const id = uniqueId(`${slug(label)}-group`, threadsRef.current.map(thread => thread.id));
        const firstNative = nativeMembers?.[0];
        const firstHermes = bots.find(bot => bot.id === members[0]);
        const subtitle = t("{0} 个智能体 · 原生账号群组", { '0': members.length + (nativeMembers?.length || 0) });
        const thread: Thread = {
          id,
          kind: 'group',
          botId: firstHermes?.id || firstNative?.id || '',
          name: label,
          preview: t('已创建原生账号群组。'),
          time: t('刚刚'),
          threadModel: model,
          members,
          nativeMembers,
          localGroup: true,
          nativeGroupMode: 'auto',
          subtitle,
        };
        threadsRef.current = [thread, ...threadsRef.current];
        setThreads(threadsRef.current);
        setMessages(current => ({ ...current, [id]: [] }));
        if (nativeGroupsRestored.current) {
          void writeNativeGroupSnapshot(buildNativeGroupSnapshotPayload(threadsRef.current, messages, botsRef.current)).catch(() => undefined);
        }
        return id;
      }
      if (active || savedRef.current) {
        if (!active || syncedRef.current === null) throw new BridgeError(t('请先连接服务器。'));
        const group = await active.createGroup({ name: label, members });
        if (client.current !== active) throw new BridgeError(t('连接已改变，请重试。'));
        invalidateSync();
        revisionsRef.current[group.id] = (revisionsRef.current[group.id] || 0) + 1;
        const revision = revisionsRef.current[group.id];
        threadsRef.current = [groupThread(group, []), ...threadsRef.current.filter(row => row.id !== group.id)];
        setThreads(threadsRef.current);
        setMessages(current => ({ ...current, [group.id]: [] }));
        // Acceptance is authoritative even if the follow-up history read is
        // temporarily unavailable. Never invite a duplicate create after success.
        const rows = await active.groupMessages(group.id).catch(() => undefined);
        if (client.current !== active) throw new BridgeError(t('连接已改变，请重试。'));
        if (rows && revisionsRef.current[group.id] === revision && threadsRef.current.some(row => row.id === group.id)) {
          setThreads(current => current.map(row => row.id === group.id ? { ...row, preview: previewOf(rows, t('暂无会话')) } : row));
          setMessages(current => ({ ...current, [group.id]: rows }));
        }
        return group.id;
      }
      const id = uniqueId(
        `${slug(label)}-group`,
        threads.map((thread) => thread.id),
      );
      const first = bots.find((bot) => bot.id === members[0]);
      setThreads((current) => [
        {
          id,
          kind: 'group',
          botId: members[0] ?? '',
          name: label,
          preview: t("{0} · 已创建演示群组。", {"0": first?.name ?? t("智能体")}),
          time: t("刚刚"),
          threadModel: model,
          members,
          subtitle: t("{0} 个智能体 · 各自独立会话", {"0": members.length}),
        },
        ...current,
      ]);
      setMessages((current) => ({ ...current, [id]: [] }));
      return id;
    },
    [bots, threads, invalidateSync],
  );

  const updateGroup = useCallback<Store['updateGroup']>(async (id, patch) => {
    const thread = threadsRef.current.find(row => row.id === id);
    if (!thread) throw new BridgeError(t('此会话已不存在'));
    if (thread.groupId) {
      const active = client.current;
      if (!active || syncedRef.current === null) throw new BridgeError(t('请先连接服务器。'));
      const group = await active.updateGroup(thread.groupId, patch);
      if (client.current !== active) throw new BridgeError(t('连接已改变，请重试。'));
      invalidateSync();
      retireThread(id);
      if (group.id !== id) retireThread(group.id);
      const revision = revisionsRef.current[group.id];
      threadsRef.current = threadsRef.current.map(row => row.id === id
        ? { ...groupThread(group, []), pinned: row.pinned, preview: row.preview, time: row.time } : row);
      setThreads(threadsRef.current);
      setMessages(current => { const next = { ...current }; delete next[id]; next[group.id] = current[id] || []; return next; });
      const rows = await active.groupMessages(group.id).catch(() => undefined);
      if (client.current !== active) throw new BridgeError(t('连接已改变，请重试。'));
      if (rows && revisionsRef.current[group.id] === revision && threadsRef.current.some(row => row.id === group.id)) {
        setThreads(current => current.map(row => row.id === group.id ? { ...row, preview: previewOf(rows, t('暂无会话')) } : row));
        setMessages(current => ({ ...current, [group.id]: rows }));
      }
      return group.id;
    }
    if (thread.localGroup || thread.nativeMembers?.length || patch.nativeMembers !== undefined || patch.nativeGroupMode !== undefined) {
      const nextMembers = patch.members ?? thread.members ?? [];
      const nextNative = patch.nativeMembers ?? thread.nativeMembers ?? [];
      if (nextMembers.length + nextNative.length < 2) throw new BridgeError(t('群组至少需要两个智能体。'));
      const updated: Thread = {
        ...thread,
        ...patch,
        ...(patch.members !== undefined || patch.nativeMembers !== undefined ? { nativeGroupPendingMembers: [] } : {}),
        members: nextMembers,
        nativeMembers: nextNative,
        localGroup: true,
        botId: nextMembers[0] || nextNative[0]?.id || '',
        subtitle: t('{0} 个智能体 · 原生账号群组', { '0': nextMembers.length + nextNative.length }),
      };
      threadsRef.current = threadsRef.current.map(row => row.id === id ? updated : row);
      setThreads(threadsRef.current);
      if (thread.localGroup && nativeGroupsRestored.current) {
        void writeNativeGroupSnapshot(buildNativeGroupSnapshotPayload(threadsRef.current, messagesRef.current, botsRef.current)).catch(() => undefined);
      }
      return id;
    }
    setThreads((current) =>
      current.map((thread) =>
        thread.id === id
          ? {
              ...thread,
              ...patch,
              subtitle:
                patch.members && patch.members.length > 0
                  ? t("{0} 个智能体 · 各自独立会话", {"0": patch.members.length})
                  : thread.subtitle,
            }
          : thread,
      ),
    );
    return id;
  }, [invalidateSync, retireThread]);

  useEffect(() => {
    if (!nativeGroupsRestored.current || !nativeGroupsHydrated) return;
    const groups = threads.filter(thread => thread.kind === 'group' && thread.nativeGroupPendingMembers?.length);
    if (!groups.length) return;
    const repaired = new Map(groups.map(group => [group.id, clearInterruptedGroupTurns(group)]));
    threadsRef.current = threadsRef.current.map(thread => repaired.get(thread.id) || thread);
    setThreads(threadsRef.current);
    void writeNativeGroupSnapshot(buildNativeGroupSnapshotPayload(threadsRef.current, messagesRef.current, botsRef.current)).catch(() => undefined);
  }, [threads, nativeGroupsHydrated]);

  const leaveGroup = useCallback<Store['leaveGroup']>(async (id) => {
    const thread = threadsRef.current.find(row => row.id === id);
    if (thread?.localGroup) await removeNativeGroupSnapshot(id);
    if (thread?.groupId) {
      const active = client.current;
      if (!active || syncedRef.current === null) throw new BridgeError(t('请先连接服务器。'));
      await active.deleteGroup(thread.groupId);
      if (client.current !== active) throw new BridgeError(t('连接已改变，请重试。'));
    }
    invalidateSync();
    retireThread(id);
    threadsRef.current = threadsRef.current.filter(thread => thread.id !== id);
    setThreads(threadsRef.current);
    setMessages((current) => {
      const next = { ...current };
      delete next[id];
      return next;
    });
  }, [invalidateSync, retireThread]);

  /* -------------------------------------------------------- the threads */

  const patchThread = useCallback((id: string, patch: Partial<Thread>) => {
    setThreads((current) =>
      current.map((thread) => (thread.id === id ? { ...thread, ...patch } : thread)),
    );
  }, []);

  const setModel = useCallback<Store['setModel']>(
    (threadId, model) => patchThread(threadId, { threadModel: model }),
    [patchThread],
  );

  const togglePin = useCallback<Store['togglePin']>(async (threadId) => {
    const active = client.current;
    const write = modelWrites.current.catch(() => undefined).then(async () => {
      const thread = threadsRef.current.find(row => row.id === threadId);
      if (!thread) return;
      const pinned = !thread.pinned;
      const isNativeBot = Boolean(botsRef.current.find(bot => bot.id === thread.botId)?.nativeBinding);
      if (thread.id.startsWith('bot:') && !isNativeBot) {
        if (!active) throw new BridgeError(t('请先连接服务器。'));
        await active.pinBot(thread.botId, pinned);
        if (client.current !== active) return;
      } else {
        localPinnedRef.current = { ...localPinnedRef.current, [threadId]: pinned };
      }
      revisionsRef.current[threadId] = (revisionsRef.current[threadId] || 0) + 1;
      threadsRef.current = threadsRef.current.map(row => row.id === threadId ? { ...row, pinned } : row);
      setThreads(threadsRef.current);
      const nextOrder = pinned
        ? (pinnedOrderRef.current.includes(threadId) ? pinnedOrderRef.current : [...pinnedOrderRef.current, threadId])
        : pinnedOrderRef.current.filter(id => id !== threadId);
      pinnedOrderRef.current = nextOrder;
      setPinnedOrder(nextOrder);
      void writeHermesSnapshot({ pinnedOrder: nextOrder, localPinned: localPinnedRef.current }).catch(() => undefined);
      if (active && client.current === active && typeof active.prefs === 'function' && typeof active.savePrefs === 'function') {
        void active.prefs().then(saved => {
          if (client.current !== active) return;
          return active.savePrefs({ ...saved, mobilePinnedOrder: nextOrder });
        }).catch(() => undefined);
      }
    });
    modelWrites.current = write;
    await write;
  }, []);

  const reorderPinned = useCallback<Store['reorderPinned']>(async (orderedIds) => {
    const deduped: string[] = [];
    for (const id of orderedIds) {
      if (id && !deduped.includes(id)) deduped.push(id);
    }
    pinnedOrderRef.current = deduped;
    setPinnedOrder(deduped);
    await writeHermesSnapshot({ pinnedOrder: deduped, localPinned: localPinnedRef.current }).catch(() => undefined);
    const active = client.current;
    if (!active || syncedRef.current === null || typeof active.prefs !== 'function' || typeof active.savePrefs !== 'function') return;
    const write = modelWrites.current.catch(() => undefined).then(async () => {
      if (client.current !== active) return;
      const saved = await active.prefs();
      if (client.current !== active) return;
      await active.savePrefs({ ...saved, mobilePinnedOrder: deduped });
    });
    modelWrites.current = write;
    await write.catch(() => undefined);
  }, []);

  const clearLocalCache = useCallback(async () => {
    const result = await pruneLocalCacheKeepingRecent(threadsRef.current, pinnedOrderRef.current, localPinnedRef.current);
    const keptSet = new Set(result.keptThreadIds);
    setMessages(current => pruneCachedMessagesByThread(current, threadsRef.current, keptSet, KEEP_RECENT_MESSAGES_ON_CLEAN));
    return {
      freedBytes: result.freedBytes,
      remainingBytes: result.remainingBytes,
      keptCount: result.keptThreadIds.length,
    };
  }, []);

  const refreshThreadMessages = useCallback<Store['refreshThreadMessages']>(async (threadId) => {
    const active = client.current;
    if (!active || syncedRef.current === null) return;
    const thread = threadsRef.current.find(row => row.id === threadId);
    if (!thread) return;
    const isNativeBot = Boolean(botsRef.current.find(bot => bot.id === thread.botId)?.nativeBinding);
    if (isNativeBot) return;
    if (thread.kind === 'group' && thread.groupId) {
      const rows = await active.groupMessages(thread.groupId).catch(() => undefined);
      if (!rows || client.current !== active) return;
      setMessages(current => ({ ...current, [threadId]: rows }));
      setThreads(current => current.map(row => row.id === threadId
        ? { ...row, preview: previewOf(rows, t('暂无会话')) } : row));
      return;
    }
    if (thread.kind === 'bot' && thread.sessionId) {
      const raw = await active.messages(thread.botId, thread.sessionId, 80).catch(() => undefined);
      if (!raw || client.current !== active) return;
      if (threadsRef.current.find(row => row.id === threadId)?.sessionId !== thread.sessionId) return;
      const rows = toMessages(threadId, thread.botId, raw);
      setMessages(current => ({ ...current, [threadId]: mergeRefreshedBotMessages(current[threadId] || [], rows) }));
      setThreads(current => current.map(row => row.id === threadId
        ? { ...row, preview: previewOf(rows, t('暂无会话')) } : row));
    }
  }, []);

  const markRead = useCallback<Store['markRead']>((threadId) => patchThread(threadId, { unread: false, unreadCount: 0 }), [patchThread]);
  const markUnread = useCallback<Store['markUnread']>((threadId) => setThreads(current => current.map(row => row.id === threadId ? { ...row, unread: true, unreadCount: Math.max(1, row.unreadCount || 0) } : row)), []);

  const removeThread = useCallback<Store['removeThread']>(async (threadId) => {
    const thread = threadsRef.current.find((entry) => entry.id === threadId);
    if (!thread) return;
    if (thread.kind === 'group') { await leaveGroup(threadId); return; }
    const nativeBot = botsRef.current.find(bot => bot.id === thread.botId)?.nativeBinding;
    const active = client.current;
    if (thread.kind === 'bot' && !nativeBot && (thread.id.startsWith('bot:') || active || savedRef.current)) {
      if (!active || syncedRef.current === null) throw new BridgeError(t('请先连接服务器。'));
      if (thread.sessionId) await active.deleteSession(thread.botId, thread.sessionId);
      if (client.current !== active) throw new BridgeError(t('连接已改变，请重试。'));
    }
    invalidateSync();
    retireThread(threadId);
    if (thread.kind === 'bot') {
      // A bot's row is the bot itself: deleting the conversation keeps the bot and
      // drops only its server session.
      threadsRef.current = threadsRef.current.map(entry => entry.id === threadId ? resetClearedBotThread(entry) : entry);
      setThreads(threadsRef.current);
      setMessages((current) => ({ ...current, [threadId]: [] }));
    } else {
      threadsRef.current = threadsRef.current.filter(entry => entry.id !== threadId);
      setThreads(threadsRef.current);
      setMessages((current) => {
        const next = { ...current };
        delete next[threadId];
        return next;
      });
    }
  }, [leaveGroup, invalidateSync, retireThread]);

  const clearGroupMessages = useCallback<NonNullable<Store['clearGroupMessages']>>(async (threadId) => {
    const thread = threadsRef.current.find(row => row.id === threadId);
    if (!thread || thread.kind !== 'group') return;
    clearDraft(threadId);
    const nextMessages = { ...messagesRef.current, [threadId]: [] };
    messagesRef.current = nextMessages;
    setMessages(nextMessages);
    threadsRef.current = threadsRef.current.map(row => row.id === threadId
      ? { ...row, preview: t('暂无会话'), lastActivityAt: undefined, time: '', unread: false, unreadCount: 0, typing: false, tool: undefined }
      : row);
    setThreads(threadsRef.current);
    if (nativeGroupsRestored.current && isPersistableNativeGroup(thread, botsRef.current)) {
      await writeNativeGroupSnapshot(buildNativeGroupSnapshotPayload(threadsRef.current, nextMessages, botsRef.current)).catch(() => undefined);
    }
  }, []);

  const clearGroupGoalPreview = useCallback<NonNullable<Store['clearGroupGoalPreview']>>((threadId, clearedGoal) => {
    const thread = threadsRef.current.find(row => row.id === threadId);
    if (!thread || thread.kind !== 'group') return;
    const next = reconcileGroupGoalCleared(thread, messagesRef.current[threadId] ?? [], clearedGoal);
    if (next === thread) return;
    threadsRef.current = threadsRef.current.map(row => (row.id === threadId ? next : row));
    setThreads(threadsRef.current);
    if (nativeGroupsRestored.current && isPersistableNativeGroup(next, botsRef.current)) {
      void writeNativeGroupSnapshot(buildNativeGroupSnapshotPayload(threadsRef.current, messagesRef.current, botsRef.current)).catch(() => undefined);
    }
  }, []);

  const clearThread = removeThread;

  /* ------------------------------------------------------- the messages */

  const send = useCallback<Store['send']>(
    (threadId, payload) => {
      const body = payload.text.trim();
      const wireBody = payload.wireText?.trim() || body;
      if (!body) return;
      const thread = threadsRef.current.find((entry) => entry.id === threadId);
      const nativeBot = thread?.kind === 'bot' ? botsRef.current.find(bot => bot.id === thread.botId)?.nativeBinding : undefined;
      // One turn at a time per conversation: Hermes keeps one session thread.
      if (thread?.typing) return;
      const online =
        syncedRef.current !== null && client.current !== null;
      const nativeOnline = !!thread?.localGroup || !!thread?.nativeMembers?.length;
      const userMessage: Message = {
        id: `m-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
        from: 'user',
        text: body,
        createdAt: Date.now(),
        kind: payload.kind ?? 'text',
        attachment: payload.attachment,
        duration: payload.duration,
      };
      setMessages((current) => ({
        ...current,
        [threadId]: appendOutgoingMessage(current[threadId] ?? [], userMessage, payload),
      }));
      const sentEpochSec = Math.floor(Date.now() / 1000);
      patchThread(threadId, { preview: body, unread: false, unreadCount: 0, lastActivityAt: sentEpochSec, time: relativeTime(sentEpochSec) });

      if (!thread) return;
      if (!online && !nativeOnline && !nativeBot) {
        const offlineNotice = thread.kind === 'group'
          ? t('当前处于离线演示模式或尚未连接到桥接服务，无法在群组中调度成员。请先连接 Hermes 服务，或新建包含直连智能体的群组。')
          : t('尚未连接到桥接服务，无法发送消息。请先前往设置完成连接。');
        setMessages(current => ({
          ...current,
          [threadId]: [
            ...(current[threadId] ?? []),
            { id: `offline:${userMessage.id}`, from: '', text: offlineNotice, notice: true, failed: true },
          ],
        }));
        patchThread(threadId, { preview: offlineNotice });
        return;
      }
      if (payload.kind === 'voice') {
        patchThread(threadId, { preview: t("语音暂不支持发送到桥接服务。") });
        return;
      }

      const active = client.current;
      if (thread.kind === 'bot' && nativeBot) {
        if (payload.kind === 'attachment' && nativeBot.provider !== 'muse' && nativeBot.provider !== 'cue') {
          const noticeText = t('当前 Cue 直连会话暂不支持发送图片或文件附件，请改为粘贴文本或使用 Hermes / Muse 智能体。');
          setMessages(current => ({
            ...current,
            [threadId]: [
              ...(current[threadId] || []),
              { id: `native-attach-unsupported:${userMessage.id}`, from: '', text: noticeText, notice: true },
            ],
          }));
          patchThread(threadId, { typing: false, tool: undefined, toolHistory: undefined, preview: noticeText });
          return;
        }
        const crossTarget = nativeBot.crossSpace !== false && online && active?.nativeRelay && typeof active.nativeRelay.messageHermes === 'function'
          ? extractCrossSpaceHermesTarget(body, botsRef.current.filter(bot => !bot.nativeBinding))
          : null;
        if (crossTarget && active?.nativeRelay) {
          const assistantId = `cross-space:${userMessage.id}`;
          let crossStopped = false;
          const stopCrossTurn = () => {
            if (crossStopped) return;
            crossStopped = true;
            if (turnsRef.current[threadId] === stopCrossTurn) delete turnsRef.current[threadId];
            patchThread(threadId, { typing: false, tool: undefined, toolHistory: undefined, preview: t('已停止'), time: t('刚刚') });
          };
          turnsRef.current[threadId] = stopCrossTurn;
          patchThread(threadId, { typing: true, tool: t('正在联系其他智能体'), toolHistory: undefined });
          void (async () => {
            try {
              const result = await active.nativeRelay.messageHermes(
                nativeBot.id,
                nativeBot.name,
                crossTarget.bot.id,
                crossTarget.message,
              );
              if (crossStopped) return;
              if (turnsRef.current[threadId] === stopCrossTurn) delete turnsRef.current[threadId];
              const targetLabel = result.agentName || crossTarget.bot.name;
              const text = result.reply?.trim()
                ? t('【跨空间 · {0}】\n{1}', { '0': targetLabel, '1': result.reply.trim() })
                : t('「{0}」已完成处理，但没有返回文本。', { '0': targetLabel });
              setMessages(current => ({
                ...current,
                [threadId]: [
                  ...(current[threadId] || []),
                  { id: assistantId, from: crossTarget.bot.id, text, createdAt: Date.now() },
                ],
              }));
              patchNativeThread(threadId, text, true, Math.floor(Date.now() / 1000));
            } catch (error) {
              if (crossStopped) return;
              if (turnsRef.current[threadId] === stopCrossTurn) delete turnsRef.current[threadId];
              const code = (error as { code?: string } | null)?.code;
              const text = code === 'cross_space_disabled'
                ? t('「{0}」尚未开启跨空间智能体通信，请先在其聊天设置中打开该开关。', { '0': crossTarget.bot.name })
                : error instanceof Error && error.message
                  ? error.message
                  : t('跨空间消息发送失败，请重试。');
              setMessages(current => ({
                ...current,
                [threadId]: [
                  ...(current[threadId] || []),
                  { id: `${assistantId}:error`, from: crossTarget.bot.id, text, failed: true },
                ],
              }));
              patchThread(threadId, { typing: false, tool: undefined, toolHistory: undefined, preview: text });
            }
          })();
          return;
        }
        const assistantId = `native:${userMessage.id}`;
        const museRequestId = `muse-${assistantId}`;
        let nativeStopped = false;
        let activeMuseSessionId = nativeBot.provider === 'muse' ? (nativeBot.sessionId || '') : '';
        if (nativeBot.provider === 'muse') {
          dismissMuseOptionsForSession(nativeBot.accountId, activeMuseSessionId);
        }
        const queueAbort = createNativeQueueAbortSignal();
        const stopNativeTurn = () => {
          if (nativeStopped) return;
          nativeStopped = true;
          queueAbort.abort();
          if (turnsRef.current[threadId] === stopNativeTurn) delete turnsRef.current[threadId];
          let partialText = '';
          if (nativeBot.provider === 'cue' && nativeBot.sessionId) {
            const key = cuePendingKey(nativeBot.accountId, nativeBot.sessionId);
            const pending = nativePendingRef.current[key];
            if (pending?.assistantId === assistantId) {
              partialText = pending.text || '';
              delete nativePendingRef.current[key];
              pending.resolve?.(partialText);
            }
          } else if (nativeBot.provider === 'muse') {
            const pending = musePendingRef.current[museRequestId];
            if (pending) {
              partialText = pending.text || '';
              if (pending.sessionId && !isMuseLazySessionId(pending.sessionId)) activeMuseSessionId = pending.sessionId;
              if (pending.doneTimer) clearTimeout(pending.doneTimer);
              if (pending.fallbackTimer) clearTimeout(pending.fallbackTimer);
              if (pending.flushTimer) clearTimeout(pending.flushTimer);
              if (pending.assistantTexts && Object.values(pending.assistantTexts).some(Boolean)) {
                const nowMs = Date.now();
                const finalRows = Object.entries(pending.assistantTexts).filter(([, text]) => text).map(([id, text]) => ({ id, from: pending.botId, text, createdAt: nowMs }));
                const ids = new Set(finalRows.map(item => item.id));
                setMessages(current => ({
                  ...current,
                  [threadId]: [...(current[threadId] || []).filter(item => !ids.has(item.id)), ...finalRows],
                }));
              }
              delete musePendingRef.current[museRequestId];
              pending.resolve?.(partialText);
            }
            void cancelMuseChat(nativeBot.accountId, activeMuseSessionId); // '/chat/cancel'
          }
          const preview = partialText.replace(/\s+/g, ' ').trim().slice(0, 90) || t('已停止');
          const stopEpoch = Math.floor(Date.now() / 1000);
          patchThread(threadId, { typing: false, tool: undefined, toolHistory: undefined, preview, lastActivityAt: stopEpoch, time: t('刚刚') });
        };
        turnsRef.current[threadId] = stopNativeTurn;
        patchThread(threadId, {
          typing: true,
          tool: nativeBot.provider === 'muse' ? t('正在连接 Muse 云端通道…') : undefined,
          toolHistory: undefined,
        });
        void (async () => {
          try {
            if (nativeBot.provider === 'cue' && nativeBot.sessionId) {
              const prompt = payload.kind === 'attachment' ? (payload.attachment?.name || body) : wireBody;
              const text = await withNativeSessionQueue(nativeBot.accountId, nativeBot.sessionId, async () => {
                let cueAttachments: CueUploadedAttachment[] | undefined;
                if (payload.kind === 'attachment' && payload.attachment) {
                  patchThread(threadId, { tool: t('正在上传附件到 Cue…') });
                  const uploaded = await prepareCueAttachment(nativeBot.accountId, payload.attachment);
                  cueAttachments = [uploaded];
                  patchThread(threadId, { tool: undefined });
                }
                return sendCueMessageWithWatchdog({
                  accountId: nativeBot.accountId,
                  sessionId: nativeBot.sessionId!,
                  threadId,
                  botId: thread.botId,
                  prompt,
                  assistantId,
                  label: nativeBot.name,
                  idleMs: 120_000,
                  attachments: cueAttachments,
                  isCancelled: () => nativeStopped,
                });
              }, { signal: queueAbort.signal });
              if (nativeStopped) return;
              if (turnsRef.current[threadId] === stopNativeTurn) delete turnsRef.current[threadId];
              setMessages(current => ({
                ...current,
                [threadId]: (current[threadId] || []).filter(row => !row.failed),
              }));
              patchNativeThread(threadId, text);
              void replyNotifier.complete({
                host: 'native:cue',
                botId: thread.botId,
                threadId,
                sessionId: nativeBot.sessionId,
                requestId: assistantId,
                name: thread.name || nativeBot.name,
                preview: text,
              });
              refreshNativeQuotaInBackground('cue', nativeBot.accountId);
            } else if (nativeBot.provider === 'muse' && nativeBot.sessionId) {
              void ensureMuseSubscription(nativeBot.accountId).catch(() => undefined);
              const queueKey = isMuseLazySessionId(nativeBot.sessionId) ? `lazy:${nativeBot.accountId}` : nativeBot.sessionId;
              const text = await withNativeSessionQueue(nativeBot.accountId, queueKey, async () => {
                if (nativeStopped) return '';
                let activeSessionId = nativeBot.sessionId!;
                if (isMuseLazySessionId(activeSessionId)) {
                  const discovered = await listMuseAccountSessions(nativeBot.accountId)
                    .then(list => list.find(item => item.id && item.id !== nativeBot.accountId))
                    .catch(() => undefined);
                  const created = discovered?.id || await createMuseAccountSession(nativeBot.accountId, museNative.gatewayRequest).catch(() => '');
                  if (created && created !== nativeBot.accountId && !isMuseLazySessionId(created)) {
                    activeSessionId = created;
                    activeMuseSessionId = created;
                    await attachMuseBindingSession(nativeBot.id, created, discovered?.title || 'Muse session').catch(() => undefined);
                    void reloadNativeBindings().catch(() => undefined);
                  }
                }
                if (nativeStopped) return '';
                const requestId = museRequestId;
                let stopWatchdog: () => void = () => undefined;
                const reply = new Promise<string>((resolve, reject) => {
                  stopWatchdog = createLivenessWatchdog(
                    () => musePendingRef.current[requestId]?.lastDeltaAt || 0,
                    () => {
                      const stalled = musePendingRef.current[requestId];
                      delete musePendingRef.current[requestId];
                      if (stalled?.text?.trim()) { stalled.resolve?.(stalled.text.trim()); return; }
                      reject(new Error(`${nativeBot.name} 回复超时。`));
                    },
                    90_000,
                    300_000,
                  );
                  musePendingRef.current[requestId] = {
                    threadId,
                    botId: thread.botId,
                    assistantId,
                    text: '',
                    accountId: nativeBot.accountId,
                    sessionId: activeSessionId,
                    lastDeltaAt: Date.now(),
                    resolve: value => { stopWatchdog(); resolve(value); },
                    reject: error => { stopWatchdog(); reject(error); },
                  };
                });
                void reply.catch(() => undefined);
                try {
                  const chatItems: MuseChatItem[] = [];
                  if (payload.kind === 'attachment' && payload.attachment) {
                    patchThread(threadId, { tool: t('正在上传附件到 Muse…') });
                    const mediaItem = await prepareMuseAttachmentItem(nativeBot.accountId, payload.attachment, museNative.gatewayRequest);
                    if (nativeStopped) return '';
                    const promptText = body && body !== payload.attachment.name
                      ? body
                      : t('请查看我发送的附件：{0}', { '0': payload.attachment.name });
                    chatItems.push({ type: 'text', text: promptText }, mediaItem);
                    patchThread(threadId, { tool: t('正在连接 Muse 云端通道…') });
                  } else {
                    chatItems.push({ type: 'text', text: wireBody });
                  }
                  const streamPayload: Record<string, unknown> = {
                    ...(isMuseLazySessionId(activeSessionId) ? {} : { session_id: activeSessionId }),
                    node_id: museNodeId(nativeBot.accountId),
                    items: chatItems,
                    capabilities: MUSE_CHAT_CAPABILITIES,
                  };
                  const result = await sendMuseStreamWithRetry({
                    requestId,
                    accountId: nativeBot.accountId,
                    payload: streamPayload,
                    isCancelled: () => nativeStopped,
                  });
                  if (nativeStopped) {
                    const lateAck = museStreamAck(result.body) || museJson(result.body);
                    const lateResult = lateAck.result && typeof lateAck.result === 'object' ? lateAck.result as Record<string, any> : {};
                    const cancelSession = String(lateAck.session_id || lateAck.sessionId || lateResult.session_id || lateResult.sessionId || activeSessionId || '').trim();
                    void cancelMuseChat(nativeBot.accountId, cancelSession);
                    return '';
                  }
                  if (result.status < 200 || result.status >= 300) throw new Error(`Muse 请求失败（HTTP ${result.status}）`);
                  const ackError = museStreamAckError(result.body);
                  if (ackError) throw new Error(ackError);
                  const ack = museStreamAck(result.body) || museJson(result.body);
                  const ackResult = ack.result && typeof ack.result === 'object' ? ack.result as Record<string, any> : {};
                  const ackSessionId = String(ack.session_id || ack.sessionId || ackResult.session_id || ackResult.sessionId || '').trim();
                  if (ackSessionId && ackSessionId !== nativeBot.accountId && isMuseLazySessionId(activeSessionId)) {
                    activeSessionId = ackSessionId;
                    activeMuseSessionId = ackSessionId;
                    const activePending = musePendingRef.current[requestId];
                    if (activePending) activePending.sessionId = ackSessionId;
                    await attachMuseBindingSession(nativeBot.id, ackSessionId).catch(() => undefined);
                    void reloadNativeBindings().catch(() => undefined);
                  }
                  // Clear initial channel-connect status once Muse acknowledges the message
                  patchThread(threadId, { tool: undefined });
                  const pending = musePendingRef.current[requestId];
                  if (pending) {
                    pending.userMessageId = String(ack.user_message_id || ack.userMessageId || ack.message_id || ackResult.user_message_id || ackResult.userMessageId || ackResult.message_id || '');
                    pending.acknowledged = true;
                    const earlyEvents = pending.earlyEvents || [];
                    pending.earlyEvents = [];
                    for (const event of earlyEvents) museEventHandlerRef.current(event);
                  }
                  if (pending && !isMuseLazySessionId(activeSessionId)) {
                    scheduleMuseHistoryBackfill(requestId, nativeBot.accountId, activeSessionId, pending.userMessageId || '', pending.text.trim() ? 6000 : 2500);
                  }
                  return await reply;
                } finally { stopWatchdog(); const pending = musePendingRef.current[requestId]; if (pending?.doneTimer) clearTimeout(pending.doneTimer); if (pending?.fallbackTimer) clearTimeout(pending.fallbackTimer); if (pending?.flushTimer) clearTimeout(pending.flushTimer); delete musePendingRef.current[requestId]; }
              }, { signal: queueAbort.signal });
              if (nativeStopped) return;
              if (turnsRef.current[threadId] === stopNativeTurn) delete turnsRef.current[threadId];
              if (text) setMessages(current => {
                const rows = current[threadId] || [];
                const prevRow = rows.find(row => row.id === assistantId);
                const cleanRows = rows.filter(row => !row.failed && row.id !== assistantId && !row.id.startsWith(`${assistantId}:`));
                return {
                  ...current,
                  [threadId]: [
                    ...cleanRows,
                    {
                      id: assistantId,
                      from: thread.botId,
                      text,
                      createdAt: Date.now(),
                      ...(prevRow?.artifacts?.length ? { artifacts: prevRow.artifacts } : {}),
                    },
                  ],
                };
              });
              patchNativeThread(threadId, text || t('Muse 已接受消息。'), true, Math.floor(Date.now() / 1000));
              if (text) {
                void replyNotifier.complete({
                  host: 'native:muse',
                  botId: thread.botId,
                  threadId,
                  sessionId: activeMuseSessionId || nativeBot.sessionId || 'muse:auto',
                  requestId: assistantId,
                  name: thread.name || nativeBot.name,
                  preview: text,
                });
                refreshNativeQuotaInBackground('muse', nativeBot.accountId);
                if (looksLikeMuseAvatarRedesign(body) || looksLikeMuseAvatarRedesign(text)) {
                  scheduleMuseAvatarRefresh(nativeBot.accountId, 3500);
                }
              }
              setTimeout(() => {
                if (!turnsRef.current[threadId]) {
                  void nativeHistoryLoader.current(threadId).catch(() => undefined);
                }
              }, 1800);
            }
          } catch (error) {
            if (nativeStopped) return;
            if (turnsRef.current[threadId] === stopNativeTurn) delete turnsRef.current[threadId];
            const text = error instanceof Error ? error.message : t('无法连接智能体。');
            const errEpoch = Math.floor(Date.now() / 1000);
            setMessages(current => ({
              ...current,
              [threadId]: [
                ...(current[threadId] || []).filter(row => !row.failed),
                { id: `${assistantId}:error`, from: thread.botId, text, createdAt: errEpoch * 1000, failed: true },
              ],
            }));
            patchThread(threadId, { typing: false, tool: undefined, toolHistory: undefined, preview: text, lastActivityAt: errEpoch, time: relativeTime(errEpoch) });
          }
        })();
        return;
      }
      if (thread.kind === 'group') {
        if (thread.localGroup || thread.nativeMembers?.length) {
          const roundId = userMessage.id;
          let cancelled = false;
          patchThread(threadId, { typing: true });
          const cancelNativeRound = () => {
            cancelled = true;
            delete turnsRef.current[threadId];
            for (const [key, pending] of Object.entries(nativePendingRef.current)) {
              if (pending.threadId !== threadId) continue;
              delete nativePendingRef.current[key];
              pending.reject?.(new Error(t('已停止')));
            }
            for (const [key, pending] of Object.entries(musePendingRef.current)) {
              if (pending.threadId !== threadId) continue;
              delete musePendingRef.current[key];
              if (pending.doneTimer) clearTimeout(pending.doneTimer);
              if (pending.fallbackTimer) clearTimeout(pending.fallbackTimer);
              if (pending.flushTimer) clearTimeout(pending.flushTimer);
              if (pending.sessionId && !isMuseLazySessionId(pending.sessionId)) {
                void museNative.gatewayRequest(
                  pending.accountId,
                  '/chat/cancel',
                  'POST',
                  JSON.stringify({ session_id: pending.sessionId }),
                ).catch(() => undefined);
              }
              pending.reject?.(new Error(t('已停止')));
            }
            patchThread(threadId, { typing: false, tool: undefined, toolHistory: undefined, preview: t('已停止') });
          };
          turnsRef.current[threadId] = cancelNativeRound;
          void (async () => {
            const roster = [
              ...(thread.members || []).map(id => botsRef.current.find(bot => bot.id === id)).filter((bot): bot is Bot => !!bot),
              ...(thread.nativeMembers || []).map(member => ({ id: member.id, name: member.name } as Bot)),
            ].map(member => ({ id: member.id, name: member.name }));
            const nativeById = new Map((thread.nativeMembers || []).map(member => [member.id, member]));
            const hostByMember = { ...(thread.nativeGroupHostSessions || {}) };
            const museByMember = { ...(thread.nativeGroupMuseSessions || {}) };
            const recipients = roster;
          let outcome: Awaited<ReturnType<typeof runNativeGroupRound>> = 'complete';
          const persistGroupSnapshot = (threadPatch: Partial<Thread>): Promise<void> => {
            const current = threadsRef.current.find(row => row.id === threadId);
            if (!current) return Promise.resolve();
            const updated = { ...current, ...threadPatch };
            threadsRef.current = threadsRef.current.map(row => row.id === threadId ? updated : row);
            setThreads(threadsRef.current);
            return writeNativeGroupSnapshot(buildNativeGroupSnapshotPayload(threadsRef.current, messagesRef.current, botsRef.current)).catch(() => undefined);
          };
          const sharedMemory = formatGroupSharedMemoryForPrompt(getCachedGroupSharedMemory(threadId) ?? await readGroupSharedMemory(threadId).catch(() => null));
          let roundStatuses: Record<string, import('./data').GroupMemberReceipt> = {};
          const setMemberStatus = (id: string, name: string, state: import('./data').GroupMemberStatusState, detail?: string) => { roundStatuses = patchMemberReceipt(roundStatuses, id, name, state, detail); patchThread(threadId, { memberStatuses: roundStatuses }); };
          const pendingMembers = new Set<string>();
          const coordinatorId = recipients.find(member => {
            const memberBot = botsRef.current.find(bot => bot.id === member.id);
            return memberBot && !memberBot.nativeBinding && memberBot.permissions?.coordinator === true;
          })?.id;
          outcome = await runNativeGroupRound({
              groupName: thread.name,
              brief: body,
              recipients,
              mode: thread.nativeGroupMode || 'auto',
              coordinatorId,
              sharedMemory,
              cancelled: () => cancelled,
              onProgress: recipient => {
                pendingMembers.add(recipient.id);
                persistGroupSnapshot({ nativeGroupPendingMembers: [...pendingMembers] });
              },
              onStatus: (recipient, state, detail) => setMemberStatus(recipient.id, recipient.name, state, detail),
              runTurn: async (recipient, prompt, turn) => {
                if (cancelled) throw new Error(t('已停止'));
                const assistantId = `${roundId}:${turn}:${recipient.id}`;
                const displayReply = (text: string) => {
                  if (!text.trim() || cancelled) return;
                  setMessages(current => {
                    const rows = current[threadId] || [];
                    const next: Message = { id: assistantId, from: recipient.id, text, createdAt: Date.now() };
                    const cleanRows = rows.filter(row => row.id !== assistantId && !row.id.startsWith(`${assistantId}:`));
                    return { ...current, [threadId]: [...cleanRows, next] };
                  });
                };
                const native = nativeById.get(recipient.id);
                if (!native) {
                  if (!active || client.current !== active) throw new Error('需要连接 Hermes 服务才能向该成员发送消息。');
                  let sessionId = hostByMember[recipient.id];
                  if (!sessionId) {
                    const created = await active.createSession(recipient.id, nativeGroupHostSessionKey(thread.id, recipient.id));
                    if (client.current !== active || !created.id) throw new Error('无法为这个群组成员创建独立会话。');
                    sessionId = created.id;
                    hostByMember[recipient.id] = sessionId;
                    persistGroupSnapshot({ nativeGroupHostSessions: { ...hostByMember } });
                  }
                  let text = '';
                  let activeTurn = true;
                  try {
                    await withGroupMemberTimeout(new Promise<void>((resolve, reject) => {
                      active.turn({ bot: recipient.id, session: sessionId!, message: prompt, ...modelForTurn(picksRef.current[recipient.id], optionsRef.current[recipient.id]) }, {
                        onDelta: delta => { if (activeTurn) { text += delta; displayReply(text); } },
                        onDone: answer => { if (!activeTurn) return; text = answer || text; displayReply(text); resolve(); },
                        onError: message => { if (activeTurn) reject(new Error(message)); },
                      });
                    }), recipient.name, () => { activeTurn = false; });
                  } catch (error) { activeTurn = false; throw error; }
                  return text;
                }
                if (native.provider === 'cue' && native.sessionId) {
                  if (!native.accountId) throw new Error(`${native.name} 不是已绑定账号 Bot，无法在群组中安全派发。`);
                  return withNativeSessionQueue(native.accountId, native.sessionId, async () => {
                    const text = await sendCueMessageWithWatchdog({
                      accountId: native.accountId,
                      sessionId: native.sessionId!,
                      threadId,
                      botId: native.id,
                      prompt,
                      assistantId,
                      label: recipient.name,
                      idleMs: 120_000,
                      isCancelled: () => cancelled,
                    });
                    if (text) refreshNativeQuotaInBackground('cue', native.accountId);
                    displayReply(text);
                    return text;
                  });
                }
                if (native.provider === 'muse' && native.sessionId) return withNativeSessionQueue(native.accountId, nativeGroupMuseSessionId(museByMember, native.id) || `group:${threadId}:${native.id}`, async () => {
                  if (cancelled) throw new Error(t('已停止'));
                  const { createMuseAccountSession, MUSE_LAZY_SESSION_ID, museNative: museGateway } = await import('./museNative');
                  let groupSessionId = nativeGroupMuseSessionId(museByMember, native.id) || '';
                  if (!groupSessionId) {
                    const created = await createMuseAccountSession(native.accountId, museGateway.gatewayRequest).catch(() => '');
                    if (created && created !== native.accountId && !isMuseLazySessionId(created)) {
                      groupSessionId = created;
                      museByMember[native.id] = created;
                      await persistGroupSnapshot({ nativeGroupMuseSessions: { ...museByMember } });
                    }
                  }
                  const requestId = `muse-${roundId}-${turn}-${native.id}`;
                  let stopWatchdog: () => void = () => undefined;
                  const reply = new Promise<string>((resolve, reject) => {
                    stopWatchdog = createLivenessWatchdog(
                      () => musePendingRef.current[requestId]?.lastDeltaAt || 0,
                      () => {
                        delete musePendingRef.current[requestId];
                        reject(new Error(`${recipient.name} 回复超时。`));
                      },
                      120_000,
                      300_000,
                    );
                    musePendingRef.current[requestId] = {
                      threadId,
                      botId: native.id,
                      assistantId,
                      text: '',
                      accountId: native.accountId,
                      sessionId: groupSessionId || MUSE_LAZY_SESSION_ID,
                      lastDeltaAt: Date.now(),
                      resolve: value => { stopWatchdog(); resolve(value); },
                      reject: error => { stopWatchdog(); reject(error); },
                    };
                  });
                  void reply.catch(() => undefined);
                  try {
                    const groupStreamPayload: Record<string, unknown> = {
                      ...(groupSessionId && !isMuseLazySessionId(groupSessionId) ? { session_id: groupSessionId } : {}),
                      node_id: museNodeId(native.accountId),
                      items: [{ type: 'text', text: prompt }],
                      capabilities: MUSE_CHAT_CAPABILITIES,
                    };
                    const result = await sendMuseStreamWithRetry({
                      requestId,
                      accountId: native.accountId,
                      payload: groupStreamPayload,
                      isCancelled: () => cancelled,
                    });
                    if (result.status < 200 || result.status >= 300) throw new Error(`Muse 请求失败（HTTP ${result.status}）`);
                    const ackError = museStreamAckError(result.body);
                    if (ackError) throw new Error(ackError);
                    const ack = museStreamAck(result.body) || museJson(result.body);
                    const ackResult = ack.result && typeof ack.result === 'object' ? ack.result as Record<string, any> : {};
                    const ackSessionId = String(ack.session_id || ack.sessionId || ackResult.session_id || ackResult.sessionId || '').trim();
                    if ((!groupSessionId || isMuseLazySessionId(groupSessionId)) && ackSessionId && ackSessionId !== native.accountId) {
                      groupSessionId = ackSessionId;
                      museByMember[native.id] = ackSessionId;
                      void persistGroupSnapshot({ nativeGroupMuseSessions: { ...museByMember } });
                    }
                    const pending = musePendingRef.current[requestId];
                    if (pending) {
                      if (groupSessionId) pending.sessionId = groupSessionId;
                      pending.userMessageId = String(ack.user_message_id || ack.userMessageId || ack.message_id || ackResult.user_message_id || ackResult.userMessageId || ackResult.message_id || '');
                      pending.acknowledged = true;
                      setMemberStatus(recipient.id, recipient.name, 'received');
                      const earlyEvents = pending.earlyEvents || [];
                      pending.earlyEvents = [];
                      for (const event of earlyEvents) museEventHandlerRef.current(event);
                    }
                    if (pending?.userMessageId && !pending.text.trim() && groupSessionId && !isMuseLazySessionId(groupSessionId)) {
                      scheduleMuseHistoryBackfill(requestId, native.accountId, groupSessionId, pending.userMessageId, 2500);
                    }
                    const text = await reply;
                    if (text) refreshNativeQuotaInBackground('muse', native.accountId);
                    displayReply(text);
                    return text;
                  } finally { stopWatchdog(); const pending = musePendingRef.current[requestId]; if (pending?.doneTimer) clearTimeout(pending.doneTimer); if (pending?.fallbackTimer) clearTimeout(pending.fallbackTimer); if (pending?.flushTimer) clearTimeout(pending.flushTimer); delete musePendingRef.current[requestId]; }
                });
                throw new Error(`${native.name} 没有已绑定的可用会话。`);
              },
              onReply: (recipient, text, turn, final) => {
                if (cancelled) return;
                pendingMembers.delete(recipient.id);
                persistGroupSnapshot({ nativeGroupPendingMembers: [...pendingMembers] });
                const id = `${roundId}:${turn}:${recipient.id}`;
                const visible = final && thread.nativeGroupMode !== 'manual' ? `${text}\n\n${t('已完成协作并形成最终答复。')}` : text;
                setMessages(current => ({
                  ...current,
                  [threadId]: [
                    ...(current[threadId] || []).filter(row => row.id !== id && !row.id.startsWith(`${id}:`)),
                    { id, from: recipient.id, text: visible, createdAt: Date.now() },
                  ],
                }));
                patchNativeThread(threadId, text, false, Math.floor(Date.now() / 1000));
                void replyNotifier.complete({ host: 'native:group', botId: recipient.id, threadId, groupId: thread.groupId || threadId, groupName: thread.name, sessionId: `${thread.id}:${recipient.id}`, requestId: id, name: recipient.name, preview: text });
                void autoUpdateGroupMemoryFromReply(threadId, { author: recipient.name, text, isFinal: final, userBrief: body });
              },
              onHandoff: (recipient, target) => {
                if (cancelled) return;
                setMessages(current => ({
                  ...current,
                  [threadId]: [...(current[threadId] || []), {
                    id: `${roundId}:handoff:${recipient.id}:${target.id}:${Date.now()}`,
                    from: '',
                    text: t('已将任务从「{0}」交接给「{1}」。', { '0': recipient.name, '1': target.name }),
                    notice: true,
                  }],
                }));
              },
              onFailure: (recipient, error, turn) => {
                const failure: Message = { id: `${roundId}:error:${turn}:${recipient.id}`, from: '', text: `${recipient.name}：${error instanceof Error ? error.message : String(error)}`, notice: true, failed: true };
                setMessages(current => ({ ...current, [threadId]: [...(current[threadId] || []), failure] }));
              },
            });
            if (!cancelled) persistGroupSnapshot({ nativeGroupPendingMembers: [] });
            if (!cancelled && outcome === 'no-recipient') setMessages(current => ({ ...current, [threadId]: [...(current[threadId] || []), { id: `${roundId}:empty`, from: '', text: t('手动派发模式下请先 @ 一位群成员。'), notice: true }] }));
            if (!cancelled && outcome === 'limit') setMessages(current => ({ ...current, [threadId]: [...(current[threadId] || []), { id: `${roundId}:limit`, from: '', text: t('本轮已达到最大交接次数 {0}，可继续发送消息开始新一轮。', { '0': String(NATIVE_GROUP_TURN_LIMIT) }), notice: true }] }));
            if (!cancelled && outcome === 'waiting') setMessages(current => ({ ...current, [threadId]: [...(current[threadId] || []), { id: `${roundId}:waiting`, from: '', text: t('等待你 @ 指定下一位群成员。'), notice: true }] }));
            if (turnsRef.current[threadId] === cancelNativeRound) {
              delete turnsRef.current[threadId];
              patchThread(threadId, { typing: false });
            }
          })().catch(error => {
            if (cancelled) return;
            setMessages(current => ({ ...current, [threadId]: [...(current[threadId] || []), { id: `${roundId}:error`, from: '', text: error instanceof Error ? error.message : t('操作失败，请重试。'), notice: true, failed: true }] }));
            if (turnsRef.current[threadId] === cancelNativeRound) { delete turnsRef.current[threadId]; patchThread(threadId, { typing: false }); }
          });
          return;
        }
        if (!active) return;
        if (!thread.groupId) return;
        const controller = new AbortController();
        let cancelled = false;
        revisionsRef.current[threadId] = (revisionsRef.current[threadId] || 0) + 1;
        patchThread(threadId, { typing: true });
        turnsRef.current[threadId] = () => { cancelled = true; controller.abort(); delete turnsRef.current[threadId]; patchThread(threadId, { typing: false }); };
        void (async () => {
          try {
            let outgoing = wireBody;
            if (payload.kind === 'attachment') {
              if (!payload.attachment) throw new BridgeError(t('请选择要发送的附件。'), 'bad_attachment');
              const uploaded = await active.uploadAttachment(payload.attachment, controller.signal);
              outgoing += `\n\nAttached: ${uploaded.path}`;
            }
            if (cancelled || client.current !== active) return;
            observeGroup(active, thread, userMessage.id,
              () => active.startGroupRound(thread.groupId!, userMessage.id, outgoing));
          } catch (error) {
            if (cancelled || client.current !== active) return;
            delete turnsRef.current[threadId];
            const text = error instanceof Error ? error.message : t('无法连接智能体。');
            setMessages(current => ({ ...current, [threadId]: [...(current[threadId] || []),
              { id: `${userMessage.id}:error`, from: '', text, notice: true, failed: true }] }));
            patchThread(threadId, { typing: false, preview: text });
          }
        })();
        return;
      }
      if (!active) return;
      const botId = thread.botId;
      const assistantId = `a-${Date.now()}`;
      let answer = '';
      let settled = false;
      const uploadController = new AbortController();

      // Write the assistant message only once there is something to show in it.
      const upsert = (text: string, failed = false) => {
        setMessages((current) => {
          const rows = current[threadId] ?? [];
          const next: Message = { id: assistantId, from: botId, text, createdAt: Date.now(), failed: failed || undefined };
          return {
            ...current,
            [threadId]: rows.some((message) => message.id === assistantId)
              ? rows.map((message) => (message.id === assistantId ? next : message))
              : [...rows, next],
          };
        });
      };

      const settle = (text: string, failed: boolean) => {
        if (settled) return;
        settled = true;
        delete turnsRef.current[threadId];
        if (failed && answer.trim()) {
          // Keep what arrived, then say why it stopped.
          upsert(answer);
          setMessages((current) => ({
            ...current,
            [threadId]: [
              ...(current[threadId] ?? []),
              { id: `${assistantId}-error`, from: botId, text, createdAt: Date.now(), failed: true },
            ],
          }));
        } else if (text.trim()) {
          upsert(text, failed);
        }
        const nowSec = Math.floor(Date.now() / 1000);
        patchThread(threadId, {
          typing: false,
          tool: undefined,
          preview: failed ? `⚠︎ ${text}` : text.replace(/\s+/g, ' ').trim().slice(0, 90),
          lastActivityAt: nowSec,
          time: relativeTime(nowSec),
        });
      };

      let close: (() => void) | undefined;
      // Stopping keeps what arrived. It works before the stream opens, too.
      const halt = () => {
        if (settled) return;
        settled = true;
        delete turnsRef.current[threadId];
        uploadController.abort();
        close?.();
        const nowSec = Math.floor(Date.now() / 1000);
        patchThread(threadId, {
          typing: false,
          tool: undefined,
          preview: answer.trim() ? answer.replace(/\s+/g, ' ').trim().slice(0, 90) : t("已停止"),
          lastActivityAt: nowSec,
          time: relativeTime(nowSec),
        });
      };

      revisionsRef.current[threadId] = (revisionsRef.current[threadId] || 0) + 1;
      patchThread(threadId, { typing: true, tool: undefined });
      turnsRef.current[threadId] = halt;

      void (async () => {
        try {
          let outgoing = wireBody;
          if (payload.kind === 'attachment') {
            if (!payload.attachment) throw new BridgeError(t("请选择要发送的附件。"), 'bad_attachment');
            const uploaded = await active.uploadAttachment(payload.attachment, uploadController.signal);
            if (settled) return;
            outgoing = `${body}\n\nAttached: ${uploaded.path}`;
          }
          if (client.current !== active) {
            settle(t("连接已改变，请重新发送。"), true);
            return;
          }
          let resolvedBotId = botId;
          let sessionId = thread.sessionId;
          const pendingCreate = pendingBotCreatesRef.current[botId];
          if (pendingCreate) {
            const created = await pendingCreate;
            if (settled) return;
            if (created?.botId) resolvedBotId = created.botId;
            if (!sessionId && created?.sessionId) sessionId = created.sessionId;
          }
          if (!sessionId) {
            const created = await active.createSession(resolvedBotId, thread.name);
            if (settled) return;
            sessionId = created.id;
            patchThread(threadId, { sessionId });
          }
          // Dispatch immediately without blocking on /v1/models discovery; refresh
          // server defaults asynchronously only when no options are cached yet.
          if (!picksRef.current[resolvedBotId] && !optionsRef.current[resolvedBotId]) {
            const now = Date.now();
            if (now - (modelRefreshedAtRef.current[resolvedBotId] || 0) > 60_000) {
              modelRefreshedAtRef.current[resolvedBotId] = now;
              void active.models(resolvedBotId).then(options => {
                if (client.current !== active) return;
                optionsRef.current = { ...optionsRef.current, [resolvedBotId]: options };
                setModelOptions(optionsRef.current);
                patchThread(threadId, { threadModel: picksRef.current[resolvedBotId]?.model || options.current });
              }).catch(() => undefined);
            }
          }
          if (settled) return;
          if (client.current !== active) {
            settle(t("连接已改变，请重新发送。"), true);
            return;
          }
          const requestId = userMessage.id;
          const input = { bot: resolvedBotId, session: sessionId, requestId, message: outgoing,
            ...modelForTurn(picksRef.current[resolvedBotId], optionsRef.current[resolvedBotId]) };
          observeRun(active, threadId, resolvedBotId, sessionId, requestId, () => active.startTurn(input));

        } catch (error) {
          settle(
            error instanceof BridgeError ? error.message : t("无法连接智能体。"),
            true,
          );
        }
      })();
    },
    [patchThread, observeRun, observeGroup, scheduleMuseHistoryBackfill, dismissMuseOptionsForSession],
  );

  const stop = useCallback<Store['stop']>((threadId) => {
    const cancel = turnsRef.current[threadId];
    delete turnsRef.current[threadId];
    cancel?.();
    // Safety cleanup: clear any pending Muse/Cue entries and unblock native or detached turns
    // without overriding host-managed Hermes group cancellation checks.
    let clearedNative = false;
    for (const [key, pending] of Object.entries(nativePendingRef.current)) {
      if (pending.threadId !== threadId) continue;
      clearedNative = true;
      delete nativePendingRef.current[key];
      pending.resolve?.(pending.text || '');
    }
    for (const [key, pending] of Object.entries(musePendingRef.current)) {
      if (pending.threadId !== threadId) continue;
      clearedNative = true;
      if (pending.doneTimer) clearTimeout(pending.doneTimer);
      if (pending.fallbackTimer) clearTimeout(pending.fallbackTimer);
      if (pending.flushTimer) clearTimeout(pending.flushTimer);
      delete musePendingRef.current[key];
      pending.resolve?.(pending.text || '');
      void cancelMuseChat(pending.accountId, pending.sessionId);
    }
    const targetThread = threadsRef.current.find(row => row.id === threadId);
    const isNativeBot = Boolean(
      targetThread?.kind === 'bot' &&
      targetThread.botId &&
      botsRef.current.find(bot => bot.id === targetThread.botId)?.nativeBinding,
    );
    if (targetThread?.typing && (clearedNative || isNativeBot || !cancel)) {
      patchThread(threadId, { typing: false, tool: undefined, toolHistory: undefined });
    }
  }, [patchThread]);

  const react = useCallback<Store['react']>((threadId, messageId, emoji) => {
    setMessages((current) => ({
      ...current,
      [threadId]: (current[threadId] ?? []).map((message) => {
        if (message.id !== messageId) return message;
        if (message.reaction?.emoji === emoji) return { ...message, reaction: undefined };
        return { ...message, reaction: { emoji, count: 1 } };
      }),
    }));
  }, []);

  const removeMessage = useCallback<Store['removeMessage']>((threadId, messageId) => {
    const remaining = (messagesRef.current[threadId] ?? []).filter((message) => message.id !== messageId);
    setMessages((current) => ({
      ...current,
      [threadId]: (current[threadId] ?? []).filter((message) => message.id !== messageId),
    }));
    const thread = threadsRef.current.find((row) => row.id === threadId);
    if (!thread) return;
    const nativeBot = thread.kind === 'bot' ? botsRef.current.find((bot) => bot.id === thread.botId)?.nativeBinding : undefined;
    const fallback = nativeBot ? nativeBindingPreview(nativeBot) : t('暂无会话');
    threadsRef.current = threadsRef.current.map((row) =>
      row.id === threadId ? reconcileThreadAfterMessageRemoval(row, remaining, fallback) : row);
    setThreads(threadsRef.current);
  }, []);

  const value = useMemo<Store>(
    () => ({
      bots: display.bots,
      threads: display.threads,
      messages: display.messages,
      toggles,
      toggle,
      prefs,
      setPref,
      connection,
      connect,
      disconnect,
      refresh,
      retry,
      devices,
      revokeDevice,
      modelOptions,
      modelPicks,
      refreshModels,
      selectModel,
      chatPreferences,
      saveChatPreferences,
      setViewingThread,
      loadSessions,
      loadHistory,
      loadTranscript,
      loadMonitor,
      ...codexBridge,
      loadTodos,
      botById,
      threadById,
      addBot,
      updateBot,
      removeBot,
      saveDescription,
      setBotPermissions,
      autoTagBot,
      loadJobs,
      createJob,
      jobAction,
      loadBotTools,
      saveBotMcpServer,
      deleteBotMcpServer,
      loadPushRelay,
      savePushRelay,
      testPushRelay,
      loadRuns,
      loadRunMessages,
      loadNativeHistory,
      reloadNativeBindings,
      setNativeBotTarget,
      createNativeBotSession,
      deleteNativeBotSession,
      refreshNativeBotTargets,
      listNativeBotTargets,
      addGroup,
      updateGroup,
      leaveGroup,
      setModel,
      togglePin,
      pinnedOrder,
      reorderPinned,
      refreshThreadMessages,
      markRead,
      markUnread,
      removeThread,
      clearThread,
      clearGroupMessages,
      clearGroupGoalPreview,
      send,
      stop,
      react,
      removeMessage,
      musePromptsForAccount,
      dismissMusePrompt,
      refreshMusePrompts,
      clearLocalCache,
      activeCall,
      startVoiceCall,
      endVoiceCall,
    }),
    [
      display,
      addBot,
      addGroup,
      botById,
      bots,
      clearThread,
      clearGroupMessages,
      clearGroupGoalPreview,
      connect,
      connection,
      devices,
      disconnect,
      leaveGroup,
      markRead,
      markUnread,
      messages,
      prefs,
      react,
      refresh,
      retry,
      removeBot,
      removeMessage,
      removeThread,
      send,
      stop,
      setModel,
      setPref,
      threadById,
      threads,
      toggle,
      togglePin,
      pinnedOrder,
      reorderPinned,
      refreshThreadMessages,
      toggles,
      updateBot,
      updateGroup,
      revokeDevice,
      modelOptions,
      modelPicks,
      refreshModels,
      selectModel,
      chatPreferences,
      saveChatPreferences,
      setViewingThread,
      loadSessions,
      loadHistory,
      loadNativeHistory,
      reloadNativeBindings,
      setNativeBotTarget,
      createNativeBotSession,
      deleteNativeBotSession,
      refreshNativeBotTargets,
      listNativeBotTargets,
      loadTranscript,
      loadMonitor,
      codexBridge,
      loadTodos,
      saveDescription,
      setBotPermissions,
      autoTagBot,
      loadJobs,
      createJob,
      jobAction,
      loadBotTools,
      saveBotMcpServer,
      deleteBotMcpServer,
      loadPushRelay,
      savePushRelay,
      testPushRelay,
      loadRuns,
      loadRunMessages,
      musePromptsForAccount,
      dismissMusePrompt,
      refreshMusePrompts,
      clearLocalCache,
      activeCall,
      startVoiceCall,
      endVoiceCall,
    ],
  );

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore(): Store {
  const store = useContext(StoreContext);
  if (!store) throw new Error('useStore must be used inside StoreProvider');
  return store;
}

export { DEFAULT_MODEL };
