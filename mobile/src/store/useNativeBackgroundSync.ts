import { useCallback, useEffect, useMemo, useRef, type MutableRefObject } from 'react';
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
import { detectNewNativeAssistantReply, type ReplyNotice } from '../replyNotifications';
import {
  resumeNativePendingOnForeground,
  setWatchdogForegroundState,
} from './helpers';
import type { Saved } from './types';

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
  ensureMuseSubscription: (accountId: string) => Promise<string>;
  scheduleMuseHistoryBackfill: (requestId: string, accountId: string, sessionId: string, userMessageId: string, delayMs?: number) => void;
  startCueSocket: (accountId: string, sessionId: string) => Promise<void>;
  cueRequest: (accountId: string, path: string, method: 'GET' | 'POST', body?: string | null) => Promise<{ status: number; body: string }>;
  isLazySessionId: (sid?: string | null) => boolean;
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
    ensureMuseSubscription,
    scheduleMuseHistoryBackfill,
    startCueSocket,
    cueRequest,
    isLazySessionId,
    retry,
    replySpeaker,
    setAppActive,
  } = opts;

  const museBgSyncAtRef = useRef<Record<string, number>>({});

  const syncAllNativeBotsInBackground = useCallback((force = false, allowBackground = false) => {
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
        if (!allowBackground && AppState.currentState && AppState.currentState !== 'active') return;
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
        if (!allowBackground && AppState.currentState && AppState.currentState !== 'active') return;
        const latest = threadsRef.current.find(row => row.id === th.id);
        if (!latest || latest.typing) return;
        void nativeHistoryLoader.current(th.id).catch(() => undefined);
      }, delayMs);
    });
  }, [botsRef, ensureMuseSubscription, nativeHistoryLoader, threadsRef, viewingThreadRef]);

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
        clearBackgroundPoll();
        replySpeaker.cancel();
        const hasInFlight =
          Object.keys(watchesRef.current).length > 0 ||
          Object.keys(musePendingRef.current).length > 0 ||
          Object.keys(nativePendingRef.current).length > 0 ||
          threadsRef.current.some(row => row.typing);
        const anyNotifEnabled = botsRef.current.some(
          bot => chatPreferencesRef.current[bot.id]?.notifications !== false,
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
          syncAllNativeBotsInBackground(true);
        }, 650);
        foregroundTimers.push(syncTimer);
      }
    });
    return () => {
      clearForegroundTimers();
      clearBackgroundPoll();
      void endBackgroundReplyKeepAlive();
      subscription.remove();
    };
  }, [
    botsRef, chatPreferencesRef, cueRequest, ensureMuseSubscription, isLazySessionId, musePendingRef,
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
        ...(active ? { hostUrl, bots: serverBots, threads: serverThreads, modelPicks: picksRef.current, chatPreferences: chatPreferencesRef.current } : {}),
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

export function notifyNativeHistoryDelta(opts: {
  provider: 'muse' | 'cue';
  thread?: Thread;
  threadId: string;
  sessionId: string;
  existingRows: Message[];
  mergedRows: Message[];
  isIgnoredText?: (text: string) => boolean;
  complete: (notice: ReplyNotice) => Promise<unknown>;
}): void {
  const { provider, thread, threadId, sessionId, existingRows, mergedRows, isIgnoredText, complete } = opts;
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
    requestId: `history:${fresh.id}`,
    name: thread.name,
    preview: fresh.preview,
  });
}
