import { Platform } from 'react-native';
import type { Message } from '../data';
import { t } from '../i18n';
import {
  addMuseOfficialVoiceListener,
  isMuseLazySessionId,
  listMuseAccountSessions,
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
  type MuseInteractivePrompt,
} from '../museNative';
import { attachMuseBindingSession, type NativeBinding } from '../nativeAgents';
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
  if (isMuseLazySessionId(museSessionId)) {
    const listSessionsFn = deps.listSessions ?? listMuseAccountSessions;
    const attachFn = deps.attachSession ?? attachMuseBindingSession;
    const discovered = await listSessionsFn(binding.accountId)
      .then(list => list.find(item => item.id && item.id !== binding.accountId))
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
  let lastUserIndex = -1;
  for (const [index, item] of events.entries()) {
    if (!item || typeof item !== 'object') continue;
    const event = item as Record<string, unknown>;
    const name = museEventName(event);
    const payload = museEventPayload(event);
    const role = String(payload.role || payload.author_role || '').trim().toLowerCase();
    if (name === 'message.user' || role === 'user') {
      lastUserIndex = index;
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
    if (index >= trailingStart) {
      for (const prompt of museEventInteractivePrompts(event, binding.accountId, museSessionId)) {
        if ('widgetId' in prompt && prompt.widgetId && completedWidgetIds.has(prompt.widgetId)) continue;
        // Options prompts before or at the latest user turn have already been answered/superseded.
        if (prompt.kind === 'options' && index <= lastUserIndex) continue;
        extractedById.set(prompt.id, prompt);
      }
    }
    const isUser = rawType === 'message.user' || (!rawType && role === 'user');
    const isAssistant = rawType === 'message.assistant' || rawType === 'delta.message_done' || (!rawType && role === 'assistant');
    if (!isUser && !isAssistant) continue;
    const textMode = rawType === 'delta.message_done' ? 'delta.message_done' : isUser ? 'message.user' : 'message.assistant';
    const content = museEventText(textMode, { ...event, ...payload });
    const artifacts = museEventArtifacts({ ...event, ...payload });
    if (!content && !artifacts.length) continue;
    const msgId = museEventMessageId(event);
    const createdAt = museEventTimestampMs(event);
    const textVal = content || artifacts.map(a => a.name).join(', ');
    const dedupKey = msgId ? `${isUser ? 'user' : 'assistant'}:${msgId}` : '';
    const existingIdx = dedupKey ? historyIdxByMsgId.get(dedupKey) : undefined;
    if (existingIdx !== undefined) {
      const prev = history[existingIdx];
      history[existingIdx] = {
        ...prev,
        text: textVal.length >= prev.text.length ? textVal : prev.text,
        ...(artifacts.length ? { artifacts } : prev.artifacts ? { artifacts: prev.artifacts } : {}),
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
  return {
    messages: history,
    prefix: 'muse-history:',
    resolvedSessionId: museSessionId,
    extractedPrompts: Array.from(extractedById.values()),
  };
}
