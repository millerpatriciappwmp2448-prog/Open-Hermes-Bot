import { useCallback, useEffect, useMemo, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import type { BridgeClient, NativeRelayRequest } from '../api';
import { looksLikeMuseAvatarRedesign } from '../components/MuseLiveAvatar';
import type { Bot, Message, Thread } from '../data';
import { t } from '../i18n';
import {
  readCrossSpaceMuseSessionId,
  saveCrossSpaceMuseSessionId,
  type NativeBinding,
} from '../nativeAgents';
import {
  buildNativeRelayAgents,
  createNativeRelayLoop,
  formatCrossSpacePromptForNative,
} from '../nativeRelay';
import { withNativeSessionQueue } from '../nativeSessionQueue';
import { createLivenessWatchdog, MUSE_CHAT_CAPABILITIES, relayDeviceIdFor } from './helpers';
import type { Connection, MusePendingEntry } from './types';

type MuseRelayHelpers = {
  gatewayRequest: (accountId: string, path: string, method: string, body?: string | null) => Promise<{ status: number; body: string }>;
  createMuseAccountSession: (accountId: string, gatewayRequest: MuseRelayHelpers['gatewayRequest']) => Promise<string>;
  isMuseLazySessionId: (id?: string | null) => boolean;
  MUSE_LAZY_SESSION_ID: string;
  museNodeId: (accountId: string) => string;
  museJson: (raw: string) => Record<string, any>;
  museStreamAck: (raw: string) => Record<string, any> | null;
  museStreamAckError: (raw: string) => string | null;
};

export function useNativeRelaySync(params: {
  bots: Bot[];
  connection: Connection;
  appActive: boolean;
  clientRef: MutableRefObject<BridgeClient | null>;
  botsRef: MutableRefObject<Bot[]>;
  threadsRef: MutableRefObject<Thread[]>;
  musePendingRef: MutableRefObject<Record<string, MusePendingEntry>>;
  museEventHandlerRef: MutableRefObject<(event: { accountId?: string; requestId: string; line: string }) => void>;
  relayWasActiveRef: MutableRefObject<boolean>;
  setMessages: Dispatch<SetStateAction<Record<string, Message[]>>>;
  sendCueMessageWithWatchdog: (opts: {
    accountId: string;
    sessionId: string;
    threadId: string;
    botId: string;
    prompt: string;
    assistantId: string;
    label: string;
    idleMs: number;
  }) => Promise<string>;
  sendMuseStreamWithRetry: (opts: {
    requestId: string;
    accountId: string;
    payload: Record<string, unknown>;
  }) => Promise<{ status: number; body: string }>;
  refreshNativeQuotaInBackground: (provider: 'cue' | 'muse', accountId: string) => void;
  scheduleMuseHistoryBackfill: (
    requestId: string,
    accountId: string,
    sessionId: string,
    userMessageId: string,
    delayMs?: number,
  ) => void;
  scheduleMuseAvatarRefresh: (accountId?: string, followUpMs?: number) => void;
  museHelpers: MuseRelayHelpers;
}) {
  const {
    bots,
    connection,
    appActive,
    clientRef,
    botsRef,
    threadsRef,
    musePendingRef,
    museEventHandlerRef,
    relayWasActiveRef,
    setMessages,
    sendCueMessageWithWatchdog,
    sendMuseStreamWithRetry,
    refreshNativeQuotaInBackground,
    scheduleMuseHistoryBackfill,
    scheduleMuseAvatarRefresh,
    museHelpers,
  } = params;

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
        let sessionId = await readCrossSpaceMuseSessionId(binding.accountId);
        if (!sessionId) {
          const created = await museHelpers.createMuseAccountSession(binding.accountId, museHelpers.gatewayRequest).catch(() => '');
          if (created && created !== binding.accountId && !museHelpers.isMuseLazySessionId(created)) {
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
            sessionId: sessionId || museHelpers.MUSE_LAZY_SESSION_ID,
            lastDeltaAt: Date.now(),
            resolve: value => { stopWatchdog(); resolve(value); },
            reject: error => { stopWatchdog(); reject(error); },
          };
        });
        void reply.catch(() => undefined);
        try {
          const relayPayload: Record<string, unknown> = {
            ...(sessionId && !museHelpers.isMuseLazySessionId(sessionId) ? { session_id: sessionId } : {}),
            node_id: museHelpers.museNodeId(binding.accountId),
            items: [{ type: 'text', text: prompt }],
            capabilities: MUSE_CHAT_CAPABILITIES,
          };
          const result = await sendMuseStreamWithRetry({
            requestId,
            accountId: binding.accountId,
            payload: relayPayload,
          });
          if (result.status < 200 || result.status >= 300) throw new Error(`Muse 请求失败（HTTP ${result.status}）`);
          const ackError = museHelpers.museStreamAckError(result.body);
          if (ackError) throw new Error(ackError);
          const ack = museHelpers.museStreamAck(result.body) || museHelpers.museJson(result.body);
          const ackResult = ack.result && typeof ack.result === 'object' ? ack.result as Record<string, any> : {};
          const ackSessionId = String(ack.session_id || ack.sessionId || ackResult.session_id || ackResult.sessionId || '').trim();
          if ((!sessionId || museHelpers.isMuseLazySessionId(sessionId)) && ackSessionId && ackSessionId !== binding.accountId) {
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
          if (pending?.userMessageId && !pending.text.trim() && sessionId && !museHelpers.isMuseLazySessionId(sessionId)) {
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
  }, [botsRef, threadsRef, musePendingRef, museEventHandlerRef, setMessages, sendCueMessageWithWatchdog, sendMuseStreamWithRetry, refreshNativeQuotaInBackground, scheduleMuseHistoryBackfill, scheduleMuseAvatarRefresh, museHelpers]);

  const relayAgents = useMemo(() => {
    const bindings = bots
      .map(bot => bot.nativeBinding)
      .filter((binding): binding is NativeBinding => Boolean(binding));
    return buildNativeRelayAgents(bindings);
  }, [bots]);
  const relayAgentsSignature = useMemo(() => JSON.stringify(relayAgents), [relayAgents]);

  useEffect(() => {
    const active = clientRef.current;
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
  }, [connection.status, connection.url, connection.device, appActive, relayAgentsSignature, clientRef, relayWasActiveRef, executeRelayedNativeRequest]);
}
