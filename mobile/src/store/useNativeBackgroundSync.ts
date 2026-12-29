import { useCallback, useEffect, useMemo, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import { AppState } from 'react-native';
import type { BridgeClient } from '../api';
import type { ChatPreferences } from '../chatPreferences';
import type { Bot, Message, Thread } from '../data';
import { writeHermesSnapshot } from '../hermesCache';
import type { ModelRef } from '../modelSelection';
import {
  beginBackgroundReplyKeepAlive,
  endBackgroundReplyKeepAlive,
  notificationAccess,
} from '../notificationDevice';
import { parseCueSocketEvent } from '../cueAdapter';
import { listMuseTaskRuns } from '../museNative';
import { detectNewNativeAssistantReply, type ReplyNotice } from '../replyNotifications';
import {
  resumeNativePendingOnForeground,
  setWatchdogForegroundState,
} from './helpers';
import type { Saved } from './types';

function isBotNotificationEnabled(
  chatPreferences: Record<string, ChatPreferences>,
  botId: string,
): boolean {
  return chatPreferences[botId]?.notifications !== false;
}

export function useNativeBackgroundSync(opts: {
  bots: Bot[];
  botsRef: MutableRefObject<Bot[]>;
  threadsRef: MutableRefObject<Thread[]>;
  viewingThreadRef: MutableRefObject<string | null>;
  savedRef: MutableRefObject<Saved | null>;
  watchesRef: MutableRefObject<Record<string, { pause(): void; resume(): void; detach(): void; stop(): void }>>;
  musePendingRef: MutableRefObject<Record<string, { accountId: string; sessionId: string; userMessageId?: string; lastDeltaAt?: number }>>;
  nativePendingRef: MutableRefObject<Record<string, { assistantId: string; prompt: string; lastDeltaAt?: number; resolve?: (value: string) => void }>>;
  museSubscriptionsRef: MutableRefObject<Set<string>>;
  chatPreferencesRef: MutableRefObject<Record<string, ChatPreferences>>;
  nativeHistoryLoader: MutableRefObject<(threadId: string) => Promise<void>>;
  hermesThreadRefresher?: MutableRefObject<(threadId: string) => Promise<void>>;
  ensureMuseSubscription: (accountId: string) => Promise<string>;
  scheduleMuseHistoryBackfill: (requestId: string, accountId: string, sessionId: string, userMessageId: string, delayMs?: number) => void;
  startCueSocket: (accountId: string, sessionId: string) => Promise<void>;
  cueRequest: (accountId: string, path: string, method: 'GET' | 'POST', body?: string | null) => Promise<{ status: number; body: string }>;
  isLazySessionId: (sid?: string | null) => boolean;
  complete?: (notice: ReplyNotice) => Promise<unknown>;
  retry: () => Promise<void>;
  replySpeaker: { cancel(): void };
  setAppActive: (active: boolean) => void;
}) {
  const {
    bots,
    botsRef,
    threadsRef,
    viewingThreadRef,
    savedRef,
    watchesRef,
    musePendingRef,
    nativePendingRef,
    museSubscriptionsRef,
    chatPreferencesRef,
    nativeHistoryLoader,
    hermesThreadRefresher,
    ensureMuseSubscription,
    scheduleMuseHistoryBackfill,
    startCueSocket,
    cueRequest,
    isLazySessionId,
    complete,
    retry,
    replySpeaker,
    setAppActive,
  } = opts;

  const threadBgSyncAtRef = useRef<Record<string, number>>({});
  const museTaskSyncAtRef = useRef<Record<string, number>>({});
  const museTaskBaselineRef = useRef<Record<string, number>>({});
  const pendingSyncTimersRef = useRef<ReturnType<typeof setTimeout>[]>([]);

  const clearPendingSyncTimers = useCallback(() => {
    for (const timer of pendingSyncTimersRef.current) clearTimeout(timer);
    pendingSyncTimersRef.current = [];
  }, []);

  const scheduleSyncTimer = useCallback((fn: () => void, delayMs: number) => {
    const timer = setTimeout(() => {
      pendingSyncTimersRef.current = pendingSyncTimersRef.current.filter(item => item !== timer);
      fn();
    }, delayMs);
    pendingSyncTimersRef.current.push(timer);
  }, []);

  const syncAllNativeBotsInBackground = useCallback((force = false, allowBackground = false, opts?: { skipSubscriptions?: boolean }) => {
    if (force) clearPendingSyncTimers();
    const now = Date.now();
    const prefs = chatPreferencesRef.current;

    const museBots = botsRef.current.filter(
      bot =>
        bot.nativeBinding?.provider === 'muse' &&
        bot.nativeBinding.accountId &&
        (!allowBackground || isBotNotificationEnabled(prefs, bot.id)),
    );
    const cueBots = botsRef.current.filter(
      bot =>
        bot.nativeBinding?.provider === 'cue' &&
        bot.nativeBinding.accountId &&
        bot.nativeBinding.sessionId &&
        (!allowBackground || isBotNotificationEnabled(prefs, bot.id)),
    );

    const activeThread = viewingThreadRef.current
      ? threadsRef.current.find(row => row.id === viewingThreadRef.current)
      : undefined;
    const activeBinding = activeThread?.kind === 'bot'
      ? botsRef.current.find(bot => bot.id === activeThread.botId)?.nativeBinding
      : undefined;

    if (museBots.length && !opts?.skipSubscriptions) {
      const uniqueAccounts = Array.from(new Set(museBots.map(bot => bot.nativeBinding!.accountId)));
      const priorityAcc = activeBinding?.provider === 'muse' ? activeBinding.accountId : '';
      const orderedAccounts = priorityAcc && uniqueAccounts.includes(priorityAcc)
        ? [priorityAcc, ...uniqueAccounts.filter(id => id !== priorityAcc)]
        : uniqueAccounts;
      orderedAccounts.forEach((accId, index) => {
        const delayMs = index === 0 ? 150 : 150 + index * 500;
        scheduleSyncTimer(() => {
          if (!allowBackground && AppState.currentState && AppState.currentState !== 'active') return;
          void ensureMuseSubscription(accId).catch(() => undefined);
        }, delayMs);
      });
    }

    if (cueBots.length) {
      const seenCue = new Set<string>();
      cueBots.forEach((bot, index) => {
        const accId = bot.nativeBinding!.accountId;
        const sid = bot.nativeBinding!.sessionId!;
        const key = `${accId}:${sid}`;
        if (seenCue.has(key)) return;
        seenCue.add(key);
        const delayMs = 200 + index * 400;
        scheduleSyncTimer(() => {
          if (!allowBackground && AppState.currentState && AppState.currentState !== 'active') return;
          void startCueSocket(accId, sid).catch(() => undefined);
        }, delayMs);
      });
    }

    if (museBots.length && complete) {
      const seenAcc = new Set<string>();
      museBots.forEach((bot, index) => {
        const accId = bot.nativeBinding!.accountId;
        if (seenAcc.has(accId)) return;
        seenAcc.add(accId);
        const lastTaskCheck = museTaskSyncAtRef.current[accId] || 0;
        if (!force && now - lastTaskCheck < 24_000) return;
        museTaskSyncAtRef.current[accId] = now;
        scheduleSyncTimer(() => {
          if (!allowBackground && AppState.currentState && AppState.currentState !== 'active') return;
          void listMuseTaskRuns(accId).then(taskRuns => {
            if (!taskRuns.length) return;
            const maxEpoch = taskRuns.reduce((m, r) => Math.max(m, r.lastActive || 0), 0);
            const baseline = museTaskBaselineRef.current[accId];
            if (baseline === undefined) {
              museTaskBaselineRef.current[accId] = maxEpoch || Math.floor(Date.now() / 1000);
              return;
            }
            const freshRun = taskRuns.find(r => (r.lastActive || 0) > baseline && !/running|queued|pending/i.test(r.title || ''));
            if (!freshRun) return;
            museTaskBaselineRef.current[accId] = Math.max(baseline, maxEpoch);
            const targetThread = threadsRef.current.find(th => th.kind === 'bot' && th.botId === bot.id);
            if (!targetThread) return;
            void complete({
              host: 'native:muse',
              botId: bot.id,
              threadId: targetThread.id,
              sessionId: bot.nativeBinding?.sessionId || 'muse:auto',
              requestId: `history:task-run:${freshRun.id}`,
              name: targetThread.name || bot.name,
              accountId: accId,
              preview: freshRun.title || 'Muse 定时任务已完成',
              proactive: true,
            });
          }).catch(() => undefined);
        }, 550 + index * 350);
      });
    }

    const nativeCandidateThreads = threadsRef.current.filter(row => {
      if (row.kind !== 'bot' || row.typing) return false;
      const binding = botsRef.current.find(bot => bot.id === row.botId)?.nativeBinding;
      if (!binding || (binding.provider !== 'muse' && binding.provider !== 'cue')) return false;
      if (!binding.accountId || !binding.sessionId) return false;
      if (allowBackground && !isBotNotificationEnabled(prefs, row.botId)) return false;
      const lastAt = threadBgSyncAtRef.current[row.id] || 0;
      return force || now - lastAt >= 12_000;
    });
    nativeCandidateThreads.forEach((th, index) => {
      threadBgSyncAtRef.current[th.id] = now;
      const delayMs = 350 + index * 450;
      scheduleSyncTimer(() => {
        if (!allowBackground && AppState.currentState && AppState.currentState !== 'active') return;
        const latest = threadsRef.current.find(row => row.id === th.id);
        if (!latest || latest.typing) return;
        void nativeHistoryLoader.current(th.id).catch(() => undefined);
      }, delayMs);
    });

    if (hermesThreadRefresher) {
      const hermesCandidateThreads = threadsRef.current.filter(row => {
        if (row.typing) return false;
        if (row.kind === 'group') {
          if (row.localGroup || !row.groupId) return false;
          const members = row.members || [];
          if (allowBackground && !members.some(id => isBotNotificationEnabled(prefs, id))) return false;
        } else {
          const bot = botsRef.current.find(item => item.id === row.botId);
          if (!bot || bot.nativeBinding || !row.sessionId) return false;
          if (allowBackground && !isBotNotificationEnabled(prefs, row.botId)) return false;
        }
        const lastAt = threadBgSyncAtRef.current[row.id] || 0;
        return force || now - lastAt >= 20_000;
      });
      hermesCandidateThreads.forEach((th, index) => {
        threadBgSyncAtRef.current[th.id] = now;
        const delayMs = 450 + index * 500;
        scheduleSyncTimer(() => {
          if (!allowBackground && AppState.currentState && AppState.currentState !== 'active') return;
          const latest = threadsRef.current.find(row => row.id === th.id);
          if (!latest || latest.typing) return;
          void hermesThreadRefresher.current(th.id).catch(() => undefined);
        }, delayMs);
      });
    }
  }, [botsRef, chatPreferencesRef, clearPendingSyncTimers, complete, ensureMuseSubscription, hermesThreadRefresher, nativeHistoryLoader, scheduleSyncTimer, startCueSocket, threadsRef, viewingThreadRef]);

  const syncedBotSignature = useMemo(
    () =>
      Array.from(
        new Set(
          bots.map(bot =>
            bot.nativeBinding
              ? `${bot.nativeBinding.provider}:${bot.id}:${bot.nativeBinding.accountId}:${bot.nativeBinding.sessionId || ''}`
              : `hermes:${bot.id}`,
          ),
        ),
      ).sort().join('|'),
    [bots],
  );

  useEffect(() => {
    if (!syncedBotSignature) return;
    const initTimer = setTimeout(() => {
      if (AppState.currentState && AppState.currentState !== 'active') return;
      syncAllNativeBotsInBackground(false);
    }, 900);
    const pollInterval = setInterval(() => {
      if (AppState.currentState && AppState.currentState !== 'active') return;
      syncAllNativeBotsInBackground(false);
    }, 25_000);
    if (typeof pollInterval === 'object' && pollInterval && typeof (pollInterval as { unref?: () => void }).unref === 'function') {
      (pollInterval as { unref: () => void }).unref();
    }
    return () => {
      clearTimeout(initTimer);
      clearInterval(pollInterval);
    };
  }, [syncedBotSignature, syncAllNativeBotsInBackground]);

  useEffect(() => {
    let foregroundTimers: ReturnType<typeof setTimeout>[] = [];
    let backgroundPollTimer: ReturnType<typeof setInterval> | null = null;
    const clearForegroundTimers = () => {
      for (const timer of foregroundTimers) clearTimeout(timer);
      foregroundTimers = [];
    };
    const clearBackgroundPoll = () => {
      if (backgroundPollTimer) {
        clearInterval(backgroundPollTimer);
        backgroundPollTimer = null;
      }
    };
    const subscription = AppState.addEventListener('change', (state) => {
      const activeNow = state === 'active';
      setAppActive(activeNow);
      setWatchdogForegroundState(activeNow);
      if (!activeNow) {
        clearForegroundTimers();
        clearPendingSyncTimers();
        clearBackgroundPoll();
        replySpeaker.cancel();
        const hasInFlight =
          Object.keys(watchesRef.current).length > 0 ||
          Object.keys(musePendingRef.current).length > 0 ||
          Object.keys(nativePendingRef.current).length > 0 ||
          threadsRef.current.some(row => row.typing);
        const anyNotifEnabled = botsRef.current.some(
          bot => isBotNotificationEnabled(chatPreferencesRef.current, bot.id),
        );
        if (hasInFlight || anyNotifEnabled) {
          // Acquire background keepalive immediately before iOS suspends the process,
          // then verify OS notification permission asynchronously.
          void beginBackgroundReplyKeepAlive();
          void notificationAccess(false).then(access => {
            if (AppState.currentState === 'active') return;
            if (access !== 'allowed' && !hasInFlight) {
              clearBackgroundPoll();
              Object.values(watchesRef.current).forEach(watch => watch.pause());
              void endBackgroundReplyKeepAlive();
              return;
            }
            if (access === 'allowed' && anyNotifEnabled && !backgroundPollTimer) {
              backgroundPollTimer = setInterval(() => {
                if (AppState.currentState === 'active') return;
                syncAllNativeBotsInBackground(false, true);
              }, 30_000);
              if (typeof backgroundPollTimer === 'object' && backgroundPollTimer && typeof (backgroundPollTimer as { unref?: () => void }).unref === 'function') {
                (backgroundPollTimer as { unref: () => void }).unref();
              }
            }
          }).catch(() => undefined);
        } else {
          Object.values(watchesRef.current).forEach(watch => watch.pause());
        }
        return;
      }
      if (activeNow) {
        clearForegroundTimers();
        clearBackgroundPoll();
        void endBackgroundReplyKeepAlive();
        Object.values(watchesRef.current).forEach(watch => watch.resume());
        if (savedRef.current) void retry();
        resumeNativePendingOnForeground({
          musePending: musePendingRef.current,
          cuePending: nativePendingRef.current,
          ensureMuseSubscription,
          scheduleMuseHistoryBackfill,
          startCueSocket,
          cueRequest,
          isLazySessionId,
        });
        const boundMuseAccounts = botsRef.current
          .filter(bot => bot.nativeBinding?.provider === 'muse' && bot.nativeBinding.accountId)
          .map(bot => bot.nativeBinding!.accountId);
        const subscribedAccounts = Array.from(museSubscriptionsRef.current)
          .map(s => s.startsWith('muse-sub:') ? s.slice(9) : '')
          .filter(Boolean);
        const uniqueAccounts = Array.from(new Set([...boundMuseAccounts, ...subscribedAccounts]));
        if (uniqueAccounts.length) {
          const activeThread = viewingThreadRef.current ? threadsRef.current.find(row => row.id === viewingThreadRef.current) : undefined;
          const activeBinding = activeThread?.kind === 'bot' ? botsRef.current.find(bot => bot.id === activeThread.botId)?.nativeBinding : undefined;
          const priorityAccountId = activeBinding?.provider === 'muse' ? activeBinding.accountId : '';
          const orderedAccounts = priorityAccountId && uniqueAccounts.includes(priorityAccountId)
            ? [priorityAccountId, ...uniqueAccounts.filter(id => id !== priorityAccountId)]
            : uniqueAccounts;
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
          syncAllNativeBotsInBackground(true, false, { skipSubscriptions: true });
        }, 650);
        foregroundTimers.push(syncTimer);
      }
    });
    return () => {
      clearForegroundTimers();
      clearPendingSyncTimers();
      clearBackgroundPoll();
      void endBackgroundReplyKeepAlive();
      subscription.remove();
    };
  }, [
    botsRef, chatPreferencesRef, clearPendingSyncTimers, cueRequest, ensureMuseSubscription, isLazySessionId, musePendingRef,
    museSubscriptionsRef, nativePendingRef, replySpeaker, retry, savedRef,
    scheduleMuseHistoryBackfill, setAppActive, startCueSocket, syncAllNativeBotsInBackground,
    threadsRef, viewingThreadRef, watchesRef,
  ]);

  return { syncAllNativeBotsInBackground };
}

export function useHermesSnapshotPersistence(opts: {
  client: MutableRefObject<BridgeClient | null>;
  savedRef: MutableRefObject<Saved | null>;
  bots: Bot[];
  botsRef: MutableRefObject<Bot[]>;
  threads: Thread[];
  threadsRef: MutableRefObject<Thread[]>;
  messages: Record<string, Message[]>;
  messagesRef: MutableRefObject<Record<string, Message[]>>;
  pinnedOrder: string[];
  pinnedOrderRef: MutableRefObject<string[]>;
  localPinnedRef: MutableRefObject<Record<string, boolean>>;
  modelPicks: Record<string, ModelRef>;
  picksRef: MutableRefObject<Record<string, ModelRef>>;
  chatPreferences: Record<string, ChatPreferences>;
  chatPreferencesRef: MutableRefObject<Record<string, ChatPreferences>>;
  snapshotCacheTimerRef: MutableRefObject<ReturnType<typeof setTimeout> | null>;
}) {
  const {
    client, savedRef, bots, botsRef, threads, threadsRef, messages, messagesRef,
    pinnedOrder, pinnedOrderRef, localPinnedRef, modelPicks, picksRef,
    chatPreferences, chatPreferencesRef, snapshotCacheTimerRef,
  } = opts;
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
        ...(active ? { hostUrl, bots: serverBots, threads: serverThreads, modelPicks: picksRef.current } : {}),
        chatPreferences: chatPreferencesRef.current,
        messages: messagesRef.current,
        pinnedOrder: pinnedOrderRef.current,
        localPinned: localPinnedRef.current,
      }).catch(() => undefined);
    }, streamingNow ? 1800 : 450);
    return () => {
      if (snapshotCacheTimerRef.current) clearTimeout(snapshotCacheTimerRef.current);
    };
  }, [
    bots, botsRef, chatPreferences, chatPreferencesRef, client, localPinnedRef,
    messages, messagesRef, modelPicks, picksRef, pinnedOrder, pinnedOrderRef,
    savedRef, snapshotCacheTimerRef, threads, threadsRef,
  ]);
}

export function handleIdleCuePacket(opts: {
  accountId: string;
  sessionId: string;
  data: string;
  bots: Bot[];
  threads: Thread[];
  messages: Record<string, Message[]>;
  setMessages: Dispatch<SetStateAction<Record<string, Message[]>>>;
  patchNativeThread: (threadId: string, text: string, finish?: boolean, activitySec?: number) => void;
  complete: (notice: ReplyNotice) => Promise<unknown>;
}): void {
  const { accountId, sessionId, data, bots, threads, messages, setMessages, patchNativeThread, complete } = opts;
  const parsed = parseCueSocketEvent(data, sessionId);
  if (!parsed || parsed.kind !== 'message') return;
  const text = parsed.text.trim();
  if (!text) return;
  const bot = bots.find(
    item =>
      item.nativeBinding?.provider === 'cue' &&
      (!accountId || item.nativeBinding.accountId === accountId) &&
      item.nativeBinding.sessionId === sessionId,
  );
  if (!bot) return;
  const thread = threads.find(row => row.kind === 'bot' && row.botId === bot.id);
  if (!thread || thread.typing) return;
  const existing = messages[thread.id] || [];
  const norm = text.replace(/\s+/g, ' ').trim();
  const last = existing[existing.length - 1];
  if (last && last.from === bot.id && last.text.replace(/\s+/g, ' ').trim() === norm) return;
  const nowMs = Date.now();
  const msgId = `cue-idle-${nowMs}-${norm.length}`;
  setMessages(current => {
    const rows = current[thread.id] || [];
    const prev = rows[rows.length - 1];
    if (prev && prev.from === bot.id && prev.text.replace(/\s+/g, ' ').trim() === norm) return current;
    return {
      ...current,
      [thread.id]: [...rows, { id: msgId, from: bot.id, text, createdAt: nowMs }],
    };
  });
  patchNativeThread(thread.id, text, true, Math.floor(nowMs / 1000));
  void complete({
    host: 'native:cue',
    botId: bot.id,
    threadId: thread.id,
    sessionId,
    requestId: `cue-idle:${msgId}`,
    name: thread.name || bot.name,
    preview: text,
  });
}

export function notifyNativeHistoryDelta(opts: {
  provider: 'muse' | 'cue';
  thread?: Thread;
  threadId: string;
  sessionId: string;
  accountId?: string;
  existingRows: Message[];
  mergedRows: Message[];
  isIgnoredText?: (text: string) => boolean;
  complete: (notice: ReplyNotice) => Promise<unknown>;
}): void {
  const { provider, thread, threadId, sessionId, accountId, existingRows, mergedRows, isIgnoredText, complete } = opts;
  if (!thread || thread.typing) return;
  const fresh = detectNewNativeAssistantReply({
    existingRows,
    mergedRows,
    botId: thread.botId,
    isIgnoredText,
  });
  if (!fresh) return;
  void complete({
    host: provider === 'muse' ? 'native:muse' : 'native:cue',
    botId: thread.botId,
    threadId,
    sessionId,
    ...(accountId ? { accountId } : {}),
    requestId: `history:${fresh.id}`,
    name: thread.name,
    preview: fresh.preview,
    proactive: true,
  });
}

export function notifyHermesHistoryDelta(opts: {
  host: string;
  thread?: Thread;
  threadId: string;
  bots: Bot[];
  existingRows: Message[];
  mergedRows: Message[];
  complete: (notice: ReplyNotice) => Promise<unknown>;
}): void {
  const { host, thread, threadId, bots, existingRows, mergedRows, complete } = opts;
  if (!host || !thread || thread.typing || !existingRows.length || !mergedRows.length) return;
  if (thread.kind === 'bot') {
    if (!thread.sessionId) return;
    const fresh = detectNewNativeAssistantReply({
      existingRows,
      mergedRows,
      botId: thread.botId,
    });
    if (!fresh) return;
    void complete({
      host,
      botId: thread.botId,
      threadId,
      sessionId: thread.sessionId,
      requestId: `history:${fresh.id}`,
      name: thread.name,
      preview: fresh.preview,
    });
    return;
  }
  if (thread.kind === 'group' && thread.groupId) {
    const existingIds = new Set(existingRows.map(r => r.id));
    for (let i = mergedRows.length - 1; i >= 0; i -= 1) {
      const row = mergedRows[i];
      if (!row || row.from === 'user' || row.notice || row.failed) continue;
      if (existingIds.has(row.id)) break;
      const text = (row.text || '').trim();
      if (!text) continue;
      const sessionId = thread.memberSessions?.[row.from];
      if (!sessionId) continue;
      const senderName = bots.find(b => b.id === row.from)?.name || thread.name;
      void complete({
        host,
        botId: row.from,
        threadId,
        groupId: thread.groupId,
        groupName: thread.name,
        sessionId,
        requestId: `history:${row.id}`,
        name: senderName,
        preview: text,
      });
      break;
    }
  }
}
