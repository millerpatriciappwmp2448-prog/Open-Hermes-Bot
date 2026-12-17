import { Platform } from 'react-native';
import type { Message } from '../data';
import { t } from '../i18n';
import {
  addMuseOfficialVoiceListener,
  isMuseLazySessionId,
  listMuseAccountSessions,
  mergeMessageArtifacts,
  museEventArtifacts,
  museEventInteractivePrompts,
  museEventMessageId,
  museEventName,
  museEventPayload,
  museEventText,
  museEventTimestampMs,
  museHistoryEvents,
  museJson,
  museNative,
  museWidgetCompletedId,
  resumeMuseChat,
  warmupMuseChat,
  type MuseInteractivePrompt,
} from '../museNative';
import { attachMuseBindingSession, type NativeBinding } from '../nativeAgents';
import { redactEphemeralSecretText } from '../ephemeralSecret';
import { isPhonePilotInternalPromptText, isPhonePilotInternalReplyText, isPhonePilotSessionId, loadPhonePilotSessionId } from '../phonePilot';
import type {
  AgentProviderDescriptor,
  NativeHistoryLoadResult,
  OfficialVoiceEvent,
  OfficialVoiceTransport,
} from './types';

export interface MuseVoiceDeps {
  museNative?: typeof museNative;
  addMuseOfficialVoiceListener?: typeof addMuseOfficialVoiceListener;
}

export function createMuseVoiceTransport(deps?: MuseVoiceDeps): OfficialVoiceTransport {
  const getApi = () => deps?.museNative ?? museNative;
  const getSubscribe = () => deps?.addMuseOfficialVoiceListener ?? addMuseOfficialVoiceListener;
  return {
    isAvailable(opts) {
      return Platform.OS === 'ios' && Boolean(opts.accountId) && typeof getApi().startOfficialVoiceCall === 'function';
    },
    async start(opts) {
      await getApi().startOfficialVoiceCall?.(opts.accountId, opts.sessionId);
    },
    async stop() {
      await getApi().stopOfficialVoiceCall?.();
    },
    async setMuted(muted) {
      await getApi().setOfficialVoiceMuted?.(muted);
    },
    async setSpeaker(enabled) {
      await getApi().setOfficialVoiceSpeaker?.(enabled);
    },
    subscribe(listener) {
      const sub = getSubscribe()(event => listener(event as OfficialVoiceEvent));
      return () => sub.remove();
    },
  };
}

export const museProvider: AgentProviderDescriptor = {
  id: 'muse',
  displayName: 'Muse',
  defaultAccent: '#2563eb',
  capabilities: {
    supportsOfficialVoiceCall: true,
    supportsAttachments: true,
    supportsSideSessions: true,
    supportsWorkspaceSheet: true,
    supportsCloudDesktop: true,
    supportsInteractivePrompts: true,
    usePhoneCallIcon: true,
  },
  voice: createMuseVoiceTransport(),
  voiceCopy: {
    loading: () => t('正在加载 Muse 通话环境…'),
    waitingButton: () => t('正在查找 Muse 通话入口…'),
    clickingCall: () => t('正在发起 Muse 通话…'),
    connecting: () => t('正在接通 Muse…'),
    reconnecting: () => t('网络波动，正在自动重连 Muse…'),
    speaking: () => t('Muse 回答中 · 说话可打断'),
    thinking: () => t('Muse 正在思考…'),
    disconnected: () => t('Muse 通话已断开，请点击下方按钮重新接通。'),
    restricted: () => t('Muse 通话连接受限，请确认代理支持 UDP 并放行 facebook.com / meta.ai 后重试。'),
    reconnectLabel: () => t('重连 Muse 语音'),
  },
};

export async function loadMuseThreadHistory(
  deps: {
    museNative: typeof museNative;
    ensureSubscription: (accountId: string) => Promise<string>;
    listSessions?: typeof listMuseAccountSessions;
    attachSession?: typeof attachMuseBindingSession;
    reloadBindings: () => Promise<void>;
  },
  binding: NativeBinding,
): Promise<NativeHistoryLoadResult | null> {
  // Pre-warm Muse subscription and VM gateway ticket cache in parallel with history loading.
  void deps.ensureSubscription(binding.accountId).catch(() => undefined);
  let museSessionId = binding.sessionId || '';
  if (!museSessionId) return null;
  if (!isMuseLazySessionId(museSessionId) && typeof deps.museNative.gatewayRequest === 'function') {
    void warmupMuseChat(binding.accountId, museSessionId, deps.museNative.gatewayRequest);
  }
  if (isMuseLazySessionId(museSessionId)) {
    const listSessionsFn = deps.listSessions ?? listMuseAccountSessions;
    const attachFn = deps.attachSession ?? attachMuseBindingSession;
    await loadPhonePilotSessionId(binding.accountId).catch(() => '');
    const discovered = await listSessionsFn(binding.accountId)
      .then(list => {
        const eligible = list.filter(item => item.id && item.id !== binding.accountId && !isPhonePilotSessionId(binding.accountId, item.id));
        return eligible.find(item => item.isPrimary) || eligible[0];
      })
      .catch(() => undefined);
    if (!discovered?.id) return null;
    museSessionId = discovered.id;
    await attachFn(binding.id, discovered.id, discovered.title || 'Muse session').catch(() => undefined);
    await deps.reloadBindings().catch(() => undefined);
  }
  const result = await deps.museNative.gatewayRequest(
    binding.accountId,
    '/chat/history?session_id=' + encodeURIComponent(museSessionId) + '&limit=120',
    'GET',
    null,
  );
  if (result.status < 200 || result.status >= 300) {
    throw new Error(`Muse 历史读取失败（HTTP ${result.status}）`);
  }
  const parsed = museJson(result.body);
  const events = museHistoryEvents(parsed);
  const history: Message[] = [];
  const historyIdxByMsgId = new Map<string, number>();
  const extractedById = new Map<string, MuseInteractivePrompt>();
  const completedWidgetIds = new Set<string>();
  const widgetSelectedIndicesByWidgetId = new Map<string, number[]>();
  const widgetSelectedTextByWidgetId = new Map<string, string>();
  const widgetVersionByWidgetId = new Map<string, number>();
  let lastUserIndex = -1;
  for (const [index, item] of events.entries()) {
    if (!item || typeof item !== 'object') continue;
    const event = item as Record<string, unknown>;
    const name = museEventName(event);
    const payload = museEventPayload(event);
    const role = String(payload.role || payload.author_role || '').trim().toLowerCase();
    if (name === 'message.user' || role === 'user') {
      const userText = museEventText('message.user', { ...event, ...payload });
      if (!isPhonePilotInternalPromptText(userText)) {
        lastUserIndex = index;
      }
    }
    if (name === 'widget.state_updated') {
      const wid = String(payload.widget_id || payload.widgetId || payload.id || '').trim();
      const stateObj = (payload.state && typeof payload.state === 'object' ? payload.state : {}) as Record<string, any>;
      const stateData = (stateObj.data && typeof stateObj.data === 'object' ? stateObj.data : {}) as Record<string, any>;
      const sel = Array.isArray(stateData.selectedIndices)
        ? stateData.selectedIndices
        : Array.isArray(stateObj.selectedIndices)
          ? stateObj.selectedIndices
          : null;
      if (wid && sel) {
        widgetSelectedIndicesByWidgetId.set(wid, sel.map((n: unknown) => Number(n)).filter((n: number) => Number.isFinite(n)));
      }
      const selectedText = String(stateData.selectedText || stateObj.selectedText || stateData.selectedOption || stateObj.selectedOption || '').trim();
      if (wid && selectedText) {
        widgetSelectedTextByWidgetId.set(wid, selectedText);
      }
      const ver = Number(stateObj.version ?? stateData.version);
      if (wid && Number.isFinite(ver) && ver >= 0) {
        widgetVersionByWidgetId.set(wid, ver);
      }
    }
    const completedId = museWidgetCompletedId(event);
    if (completedId) completedWidgetIds.add(completedId);
  }
  const trailingStart = Math.max(0, events.length - 8);
  for (const [index, item] of events.entries()) {
    if (!item || typeof item !== 'object') continue;
    const event = item as Record<string, unknown>;
    const name = museEventName(event);
    const rawType = String(name || event.type || '').trim().toLowerCase();
    const payload = museEventPayload(event);
    const role = String(payload.role || payload.author_role || '').trim().toLowerCase();
    for (const prompt of museEventInteractivePrompts(event, binding.accountId, museSessionId)) {
      if ('widgetId' in prompt && prompt.widgetId && completedWidgetIds.has(prompt.widgetId)) continue;
      // Options prompts before or at the latest user turn (or outside trailing window) have already been answered/superseded.
      if (prompt.kind === 'options' && (index < trailingStart || index <= lastUserIndex)) continue;
      extractedById.set(prompt.id, prompt);
    }
    if (rawType === 'delta.presentation' || rawType === 'presentation.created' || rawType === 'widget.created') {
      const presArtifacts = museEventArtifacts({ ...event, ...payload });
      if (!presArtifacts.length) continue;
      const presObj = (payload.presentation && typeof payload.presentation === 'object' ? payload.presentation : {}) as Record<string, any>;
      const widgetObj = (payload.widget && typeof payload.widget === 'object' ? payload.widget : {}) as Record<string, any>;
      const hostId = String(
        payload.host_message_id ||
        payload.hostMessageId ||
        presObj.hostMessageId ||
        presObj.host_message_id ||
        widgetObj.hostMessageId ||
        widgetObj.host_message_id ||
        payload.reply_to_message_id ||
        payload.replyToMessageId ||
        payload.message_id ||
        '',
      ).trim();
      const targetIdx = (hostId ? historyIdxByMsgId.get(`assistant:${hostId}`) : undefined)
        ?? (() => {
          for (let j = history.length - 1; j >= 0; j -= 1) {
            if (history[j].from === 'user') return undefined;
            return j;
          }
          return undefined;
        })();
      const createdAt = museEventTimestampMs(event);
      if (targetIdx !== undefined) {
        const prev = history[targetIdx];
        const mergedArtifacts = mergeMessageArtifacts(prev.artifacts, presArtifacts) || [];
        history[targetIdx] = { ...prev, artifacts: mergedArtifacts };
      } else {
        const msgKey = `muse-history:${hostId || index}`;
        if (hostId) historyIdxByMsgId.set(`assistant:${hostId}`, history.length);
        history.push({
          id: msgKey,
          from: binding.id,
          text: '',
          artifacts: presArtifacts,
          ...(createdAt ? { createdAt } : {}),
        });
      }
      continue;
    }
    const isUser = rawType === 'message.user' || (!rawType && role === 'user');
    const isAssistant = rawType === 'message.assistant' || rawType === 'delta.message_done' || (!rawType && role === 'assistant');
    if (!isUser && !isAssistant) continue;
    const textMode = rawType === 'delta.message_done' ? 'delta.message_done' : isUser ? 'message.user' : 'message.assistant';
    const rawContent = museEventText(textMode, { ...event, ...payload });
    if (isUser && isPhonePilotInternalPromptText(rawContent)) continue;
    if (isAssistant && isPhonePilotInternalReplyText(rawContent)) continue;
    const content = isUser ? redactEphemeralSecretText(rawContent) : rawContent;
    const artifacts = museEventArtifacts({ ...event, ...payload });
    if (!content && !artifacts.length) continue;
    const msgId = museEventMessageId(event);
    const createdAt = museEventTimestampMs(event);
    const mediaOnly = !content && artifacts.length > 0 && artifacts.every(a => (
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
    const textVal = content || (mediaOnly ? '' : artifacts.map(a => a.name).join(', '));
    const dedupKey = msgId ? `${isUser ? 'user' : 'assistant'}:${msgId}` : '';
    const existingIdx = dedupKey ? historyIdxByMsgId.get(dedupKey) : undefined;
    if (existingIdx !== undefined) {
      const prev = history[existingIdx];
      const mergedArtifacts = mergeMessageArtifacts(prev.artifacts, artifacts) || [];
      history[existingIdx] = {
        ...prev,
        text: textVal.length >= prev.text.length ? textVal : prev.text,
        ...(mergedArtifacts.length ? { artifacts: mergedArtifacts } : {}),
        ...(createdAt && !prev.createdAt ? { createdAt } : {}),
      };
      continue;
    }
    if (dedupKey) historyIdxByMsgId.set(dedupKey, history.length);
    history.push({
      id: `muse-history:${msgId || index}`,
      from: isUser ? 'user' : binding.id,
      text: textVal,
      ...(artifacts.length ? { artifacts } : {}),
      ...(createdAt ? { createdAt } : {}),
    });
  }
  if (widgetSelectedIndicesByWidgetId.size > 0 || widgetSelectedTextByWidgetId.size > 0 || completedWidgetIds.size > 0) {
    for (const msg of history) {
      if (!msg.artifacts?.length) continue;
      msg.artifacts = msg.artifacts.map(art => {
        if (!art.widgetId) return art;
        if (art.kind === 'option_group') {
          const selText = widgetSelectedTextByWidgetId.get(art.widgetId);
          const nextVer = widgetVersionByWidgetId.get(art.widgetId);
          const done = completedWidgetIds.has(art.widgetId);
          if (!selText && nextVer === undefined && !done) return art;
          if (
    history.length > 0
    && history[history.length - 1]?.from === 'user'
    && !isMuseLazySessionId(museSessionId)
    && typeof deps.museNative.gatewayRequest === 'function'
  ) {
    void resumeMuseChat(binding.accountId, museSessionId, undefined, deps.museNative.gatewayRequest);
  }
  return {
            ...art,
            ...(selText ? { selectedText: selText } : {}),
            ...(nextVer !== undefined ? { stateVersion: nextVer } : {}),
            ...(done || selText ? { completed: true } : {}),
          };
        }
        if (art.optionIndex === undefined) return art;
        const sel = widgetSelectedIndicesByWidgetId.get(art.widgetId);
        return sel ? { ...art, selected: sel.includes(art.optionIndex) } : art;
      });
    }
  }
  if (history.length > 1) {
    const allTimestamped = history.every(msg => typeof msg.createdAt === 'number' && Number.isFinite(msg.createdAt) && msg.createdAt > 0);
    if (allTimestamped) {
      const indexed = history.map((msg, idx) => ({ msg, idx }));
      indexed.sort((a, b) => (a.msg.createdAt! - b.msg.createdAt!) || (a.idx - b.idx));
      for (let i = 0; i < indexed.length; i += 1) history[i] = indexed[i].msg;
    } else {
      for (let i = 1; i < history.length; i += 1) {
        const ts = history[i].createdAt;
        if (typeof ts !== 'number' || !Number.isFinite(ts) || ts <= 0) continue;
        let insertAt = i;
        for (let j = 0; j < i; j += 1) {
          const earlierTs = history[j].createdAt;
          if (typeof earlierTs === 'number' && Number.isFinite(earlierTs) && earlierTs > ts + 5000) {
            insertAt = j;
            break;
          }
        }
        if (insertAt < i) {
          const [moved] = history.splice(i, 1);
          history.splice(insertAt, 0, moved);
        }
      }
    }
  }
  if (
    history.length > 0
    && history[history.length - 1]?.from === 'user'
    && !isMuseLazySessionId(museSessionId)
    && typeof deps.museNative.gatewayRequest === 'function'
  ) {
    void resumeMuseChat(binding.accountId, museSessionId, undefined, deps.museNative.gatewayRequest);
  }
  if (
    history.length > 0
    && history[history.length - 1]?.from === 'user'
    && !isMuseLazySessionId(museSessionId)
    && typeof deps.museNative.gatewayRequest === 'function'
  ) {
    void resumeMuseChat(binding.accountId, museSessionId, undefined, deps.museNative.gatewayRequest);
  }
  return {
    messages: history,
    prefix: 'muse-history:',
    resolvedSessionId: museSessionId,
    extractedPrompts: Array.from(extractedById.values()),
  };
}
