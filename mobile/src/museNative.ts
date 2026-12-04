import { Platform } from 'react-native';
import { EventEmitter, requireNativeModule } from 'expo-modules-core';
export { museEventName, museEventText, museEventPayload, museEventSessionId, museEventUserMessageId, museEventMessageId, museEventSequence, museEventActivityCode, museActivityBusy, museTurnCanSettle, museHistoryEvents, museStreamAck, museStreamAckError, museAssistantReplyAfterAck } from './museEvents';

type MuseCookieEntry = { name: string; value: string; domain?: string; path?: string };
type NativeProxyPayload = { enabled: boolean; scheme: string; host: string; port: number; username?: string; password?: string };

type MuseModule = {
  request(accountId: string, path: string, method: string, body?: string | null): Promise<{ status: number; body: string }>;
  currentRequest(path: string, method: string, body?: string | null): Promise<{ status: number; body: string }>;
  stagedRequest(accountId: string, path: string, method: string, body?: string | null): Promise<{ status: number; body: string }>;
  selectLoginSession(storeId: string, accountId: string): Promise<void>;
  clearLoginSession(storeId: string): Promise<void>;
  removeLoginStore(storeId: string): Promise<void>;
  hasLoginSession(storeId: string): Promise<boolean>;
  hasAuthCookie(storeId: string): Promise<boolean>;
  importSessionCookies(storeId: string, entries: MuseCookieEntry[]): Promise<void>;
  setProxyConfig(config: NativeProxyPayload): Promise<void>;
  quotaAction(accountId: string): Promise<{ status: number; body: string }>;
  gatewayRequest(accountId: string, path: string, method: string, body?: string | null): Promise<{ status: number; body: string }>;
  gatewayStream(accountId: string, path: string, method: string, body: string | null, requestId: string): Promise<{ status: number; body: string }>;
  startChatSubscription(accountId: string, subscriptionId: string): Promise<void>;
  stopChatSubscription(subscriptionId: string): Promise<void>;
  captureAccount(accountId: string, storeId: string): Promise<void>;
  commitStagedAccount(accountId: string, storeId: string): Promise<void>;
  discardStagedAccount(accountId: string): Promise<void>;
  activateAccount(accountId: string, storeId: string): Promise<void>;
  signOut(accountId: string, storeId?: string): Promise<void>;
};

const unavailable = async () => { throw new Error('Muse account access is only available in the iOS app.'); };
const native: MuseModule = Platform.OS === 'ios' ? requireNativeModule<MuseModule>('HermesMuse') : {
  request: unavailable as MuseModule['request'], currentRequest: unavailable as MuseModule['currentRequest'], stagedRequest: unavailable as MuseModule['stagedRequest'], selectLoginSession: unavailable as MuseModule['selectLoginSession'], clearLoginSession: async () => undefined, removeLoginStore: async () => undefined, hasLoginSession: async () => false, hasAuthCookie: async () => false, importSessionCookies: unavailable as MuseModule['importSessionCookies'], setProxyConfig: async () => undefined, captureAccount: unavailable as MuseModule['captureAccount'],
  commitStagedAccount: unavailable as MuseModule['commitStagedAccount'], discardStagedAccount: unavailable as MuseModule['discardStagedAccount'],
  quotaAction: unavailable as MuseModule['quotaAction'],
  gatewayRequest: unavailable as MuseModule['gatewayRequest'],
  gatewayStream: unavailable as MuseModule['gatewayStream'],
  startChatSubscription: unavailable as MuseModule['startChatSubscription'],
  stopChatSubscription: unavailable as MuseModule['stopChatSubscription'],
  activateAccount: unavailable as MuseModule['activateAccount'], signOut: unavailable as MuseModule['signOut'],
};

type MuseEvents = { onMuseGatewayEvent: (event: { accountId?: string; requestId: string; line: string }) => void };
const emitter = Platform.OS === 'ios' ? new EventEmitter<MuseEvents>(native as unknown as EventEmitter<MuseEvents>) : null;

export const museNative = native;
export const addMuseGatewayListener = (listener: MuseEvents['onMuseGatewayEvent']) => emitter?.addListener('onMuseGatewayEvent', listener) ?? { remove() {} };

export function museJson(body: string): Record<string, any> {
  try { const value = JSON.parse(body); return value && typeof value === 'object' ? value : {}; } catch { return {}; }
}

export function museSessions(value: unknown): { id: string; title: string; preview?: string }[] {
  let payload = value;
  for (let depth = 0; depth < 3; depth++) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) break;
    const record = payload as Record<string, any>;
    if (record.ok === false || record.success === false) return [];
    if ('result' in record) { payload = record.result; continue; }
    if ('data' in record && !Array.isArray(record.sessions) && !Array.isArray(record.items)) { payload = record.data; continue; }
    break;
  }
  const root = payload && typeof payload === 'object' ? payload as Record<string, any> : {};
  const rows = Array.isArray(root.sessions)
    ? root.sessions
    : Array.isArray(root.items)
      ? root.items
      : Array.isArray(root.results)
        ? root.results
        : Array.isArray(root.threads)
          ? root.threads
          : Array.isArray(root.conversations)
            ? root.conversations
            : Array.isArray(root.chat_sessions)
              ? root.chat_sessions
              : Array.isArray(payload)
                ? payload
                : [];
  return rows.map((row: any) => ({
    id: String(row.id || row.session_id || row.sessionId || row.thread_id || row.threadId || row.conversation_id || row.conversationId || ''),
    title: String(row.title || row.name || row.display_title || row.displayTitle || 'Muse session'),
    preview: String(row.preview || row.snippet || row.last_message_preview || row.subtitle || ''),
  })).filter((row: any) => row.id);
}

export function extractMuseStartedSessionId(value: unknown): string | null {
  const visit = (candidate: unknown, depth: number): string | null => {
    if (depth > 5 || candidate == null) return null;
    if (typeof candidate === 'string') {
      try { return visit(JSON.parse(candidate), depth + 1); } catch { return null; }
    }
    if (Array.isArray(candidate) || typeof candidate !== 'object') return null;
    const row = candidate as Record<string, unknown>;
    if (row.ok === false || row.success === false || row.error) return null;
    for (const key of ['result', 'data', 'session', 'thread', 'conversation']) {
      if (!(key in row)) continue;
      const id = visit(row[key], depth + 1);
      if (id) return id;
      if (key === 'result' || key === 'data') return null;
    }
    for (const key of ['session_id', 'sessionId', 'thread_id', 'threadId', 'conversation_id', 'conversationId', 'id']) {
      const id = row[key];
      if (typeof id === 'string' && id.trim()) return id.trim();
    }
    return null;
  };
  return visit(value, 0);
}

export const MUSE_LAZY_SESSION_ID = 'muse:auto';

export function isMuseLazySessionId(sessionId?: string | null): boolean {
  return !sessionId || sessionId === MUSE_LAZY_SESSION_ID;
}

export async function listMuseAccountSessions(accountId: string): Promise<ReturnType<typeof museSessions>> {
  const candidates: Array<{ path: string; method: 'GET' | 'POST'; body: string | null }> = [
    { path: '/sessions/list', method: 'GET', body: null },
    { path: '/sessions/list', method: 'POST', body: '{}' },
    { path: '/api/sessions/list', method: 'GET', body: null },
    { path: '/api/sessions/list', method: 'POST', body: '{}' },
    { path: '/api/session/list', method: 'GET', body: null },
    { path: '/api/session/list', method: 'POST', body: '{}' },
    { path: '/session/list', method: 'GET', body: null },
    { path: '/session/list', method: 'POST', body: '{}' },
    { path: '/sessions', method: 'GET', body: null },
    { path: '/api/sessions', method: 'GET', body: null },
  ];
  let lastStatus = 0;
  let lastSnippet = '';
  for (const candidate of candidates) {
    const response = await museNative.gatewayRequest(accountId, candidate.path, candidate.method, candidate.body);
    lastStatus = response.status;
    lastSnippet = (response.body || '').replace(/\s+/g, ' ').trim().slice(0, 100);
    if (response.status >= 200 && response.status < 300) {
      const data: unknown = museJson(response.body);
      let payload = data;
      let explicitFailure = false;
      for (let depth = 0; depth < 4 && payload && typeof payload === 'object'; depth++) {
        if (Array.isArray(payload)) return museSessions(data);
        const row = payload as Record<string, unknown>;
        if (row.ok === false || row.success === false || row.error) { explicitFailure = true; break; }
        if (['sessions', 'items', 'results', 'threads', 'conversations', 'chat_sessions'].some(key => Array.isArray(row[key]))) return museSessions(data);
        payload = row.result ?? row.data;
      }
      if (!explicitFailure) return museSessions(data);
      continue;
    }
    if (![400, 404, 405, 501].includes(response.status)) break;
  }
  throw new Error(`Muse 会话列表读取失败（HTTP ${lastStatus || '未知'}${lastSnippet ? `：${lastSnippet}` : ''}）。`);
}

export async function createMuseAccountSession(
  accountId: string,
  gatewayRequest: MuseModule['gatewayRequest'],
): Promise<string> {
  const candidates = [
    { path: '/session/start', body: { method: '/api/session/start' } },
    { path: '/session/start', body: {} },
    { path: '/api/session/start', body: { method: '/api/session/start' } },
    { path: '/api/session/start', body: {} },
    { path: '/sessions/start', body: {} },
    { path: '/api/sessions/start', body: {} },
    { path: '/api/session/create', body: {} },
    { path: '/sessions', body: {} },
    { path: '/api/sessions', body: {} },
  ];
  let lastStatus = 0;
  let lastSnippet = '';
  for (const candidate of candidates) {
    const response = await gatewayRequest(accountId, candidate.path, 'POST', JSON.stringify(candidate.body));
    lastStatus = response.status;
    lastSnippet = (response.body || '').replace(/\s+/g, ' ').trim().slice(0, 120);
    if (response.status >= 200 && response.status < 300) {
      const body = museJson(response.body);
      const sessionId = extractMuseStartedSessionId(body);
      if (sessionId && sessionId !== accountId) return sessionId;
      continue;
    }
    if (![400, 404, 405, 501].includes(response.status)) break;
  }
  throw new Error(`Muse 创建会话失败（HTTP ${lastStatus || '未知'}${lastSnippet ? `：${lastSnippet}` : ''}）。`);
}
