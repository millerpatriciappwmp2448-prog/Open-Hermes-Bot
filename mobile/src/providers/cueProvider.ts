import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import {
  markPrimaryCueAgents,
  parseCueAgents,
  parseCueHistory,
  parseCueOrchestratorAgent,
  preserveCueAgentPresentation,
  type CueAgentPresentation,
} from '../cueAdapter';
import { addCueOfficialVoiceListener, cueNative } from '../cueNative';
import { BridgeError } from '../api';
import type { Message } from '../data';
import { t } from '../i18n';
import { readNativeAccount, updateNativeBindingsForAccount, type NativeBinding } from '../nativeAgents';
import type {
  AgentProviderDescriptor,
  NativeHistoryLoadResult,
  OfficialVoiceEvent,
  OfficialVoiceTransport,
} from './types';

export interface CueVoiceDeps {
  cueNative?: typeof cueNative;
  addCueOfficialVoiceListener?: typeof addCueOfficialVoiceListener;
}

export function createCueVoiceTransport(deps?: CueVoiceDeps): OfficialVoiceTransport {
  const getApi = () => deps?.cueNative ?? cueNative;
  const getSubscribe = () => deps?.addCueOfficialVoiceListener ?? addCueOfficialVoiceListener;
  return {
    isAvailable(opts) {
      return (
        Platform.OS === 'ios' &&
        Boolean(opts.accountId && opts.sessionId) &&
        typeof getApi().startOfficialVoiceCall === 'function'
      );
    },
    async start(opts) {
      if (!opts.sessionId) {
        throw new Error(t('当前 Cue Bot 尚未绑定有效会话，请先在账号管理刷新后再试。'));
      }
      await getApi().startOfficialVoiceCall?.(
        opts.accountId,
        opts.sessionId,
        opts.displayName,
        opts.languageTag,
      );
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

export const cueProvider: AgentProviderDescriptor = {
  id: 'cue',
  displayName: 'Cue',
  defaultAccent: '#2563eb',
  capabilities: {
    supportsOfficialVoiceCall: true,
    supportsAttachments: true,
    supportsSideSessions: true,
    supportsWorkspaceSheet: true,
    supportsCloudDesktop: true,
    supportsInteractivePrompts: false,
    usePhoneCallIcon: true,
  },
  voice: createCueVoiceTransport(),
  voiceCopy: {
    loading: () => t('正在加载 Cue 通话环境…'),
    waitingButton: () => t('正在查找 Cue 通话入口…'),
    clickingCall: () => t('正在发起 Cue 通话…'),
    connecting: () => t('正在接通 Cue…'),
    reconnecting: () => t('网络波动，正在自动重连 Cue…'),
    speaking: () => t('Cue 回答中 · 说话可打断'),
    thinking: () => t('Cue 正在思考…'),
    disconnected: () => t('Cue 通话已断开，请点击下方按钮重新接通。'),
    restricted: () => t('Cue 通话连接失败，请确认网络或代理可访问 cue.im / LiveKit 后重试。'),
    reconnectLabel: () => t('重连 Cue 语音'),
    missingSession: () => t('当前 Cue Bot 尚未绑定有效会话，请先在账号管理刷新后再试。'),
  },
};

export async function loadCueThreadHistory(
  deps: { cueNative: typeof cueNative },
  binding: NativeBinding,
): Promise<NativeHistoryLoadResult | null> {
  if (!binding.sessionId) return null;
  // Pre-warm Cue Socket.IO connection immediately in parallel with history loading.
  void deps.cueNative.startSocket(binding.accountId, binding.sessionId).catch(() => undefined);
  let result = await deps.cueNative.request(
    binding.accountId,
    `/api/chat/getSessionView?${new URLSearchParams({ sessionId: binding.sessionId, type: 'private', layout: 'events' })}`,
    'GET',
  );
  if (result.status === 404 || result.status >= 400) {
    result = await deps.cueNative.request(
      binding.accountId,
      `/api/chat/getSessionV2?${new URLSearchParams({ sessionId: binding.sessionId, type: 'private', historyLimit: '100' })}`,
      'GET',
    );
  }
  if (result.status < 200 || result.status >= 300) {
    throw new Error(`Cue 历史读取失败（HTTP ${result.status}）`);
  }
  const rows = parseCueHistory(JSON.parse(result.body));
  const history: Message[] = rows.map(row => ({
    id: `cue-history:${row.id}`,
    from: row.role === 'user' ? 'user' : binding.id,
    text: row.text,
    ...(row.createdAtMs ? { createdAt: row.createdAtMs } : {}),
  }));
  return {
    messages: history,
    prefix: 'cue-history:',
    resolvedSessionId: binding.sessionId,
  };
}

export async function refreshCueAccountTargets(
  deps: { cueNative: typeof cueNative },
  accountId: string,
): Promise<void> {
  const [active, accounts] = await Promise.all([
    readNativeAccount('cue'),
    SecureStore.getItemAsync('hermes.cue.accounts'),
  ]);
  const saved = accounts
    ? (JSON.parse(accounts) as Array<{ accountId: string; agents?: CueAgentPresentation[] }>).find(
        row => row.accountId === accountId,
      )
    : undefined;
  const [response, orchestratorRes] = await Promise.all([
    deps.cueNative.request(accountId, '/agents.v1.AgentsService/ListAgents', 'POST', JSON.stringify({ limit: 100 })),
    deps.cueNative.request(
      accountId,
      '/orchestrator.v1.OrchestratorService/GetSession',
      'POST',
      JSON.stringify({ createIfNotExists: false }),
    ).catch(() => ({ status: 0, body: '{}' })),
  ]);
  if (response.status < 200 || response.status >= 300) {
    throw new BridgeError(t('Cue Agent 列表刷新失败。'));
  }
  const orchestratorAgent =
    orchestratorRes.status >= 200 && orchestratorRes.status < 300
      ? (() => {
          try {
            return parseCueOrchestratorAgent(JSON.parse(orchestratorRes.body));
          } catch {
            return null;
          }
        })()
      : null;
  const agents = markPrimaryCueAgents(parseCueAgents(JSON.parse(response.body)), orchestratorAgent);
  const previous = saved?.agents || (active?.accountId === accountId ? active.agents || [] : []);
  const merged = preserveCueAgentPresentation(agents, accountId, accountId, previous);
  await updateNativeBindingsForAccount('cue', accountId, { agents: merged });
  const registry = accounts ? (JSON.parse(accounts) as Array<Record<string, any>>) : [];
  const nextAccounts = [
    ...registry.filter(row => row.accountId !== accountId),
    { ...(saved || (active?.accountId === accountId ? active : {})), accountId, agents: merged },
  ];
  await SecureStore.setItemAsync('hermes.cue.accounts', JSON.stringify(nextAccounts));
}
