import { Platform } from 'react-native';
import { EventEmitter, requireNativeModule } from 'expo-modules-core';
import type { BridgeSession } from './api';
import type { Attachment } from './data';
import { t } from './i18n';
import { parseMuseQuota } from './museQuota';
import { sortSchedules, type Schedule } from './schedules';
export { museEventName, museEventText, museEventArtifacts, museEventPayload, museEventSessionId, museEventUserMessageId, museEventMessageId, museEventTimestampMs, mergeNativeHistoryMessages, museEventSequence, museEventActivityCode, museActivityBusy, museTurnCanSettle, museEventToolInfo, museActivityLabelKey, museHistoryEvents, museStreamAck, museStreamAckError, museAssistantReplyAfterAck } from './museEvents';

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
  prepareAccountStore(accountId: string): Promise<string>;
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
  prepareAccountStore: unavailable as MuseModule['prepareAccountStore'],
  activateAccount: unavailable as MuseModule['activateAccount'], signOut: unavailable as MuseModule['signOut'],
};

type MuseEvents = { onMuseGatewayEvent: (event: { accountId?: string; requestId: string; line: string }) => void };
const emitter = Platform.OS === 'ios' ? new EventEmitter<MuseEvents>(native as unknown as EventEmitter<MuseEvents>) : null;

export const museNative = native;
export const addMuseGatewayListener = (listener: MuseEvents['onMuseGatewayEvent']) => emitter?.addListener('onMuseGatewayEvent', listener) ?? { remove() {} };

export function museJson(body: string): Record<string, any> {
  try { const value = JSON.parse(body); return value && typeof value === 'object' ? value : {}; } catch { return {}; }
}

export function museSessions(value: unknown): { id: string; title: string; preview?: string; isThread?: boolean }[] {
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
    isThread: row.is_thread === true || row.isThread === true ? true : undefined,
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

/** Build the authenticated Muse official live voice call URL. */
export function buildMuseCallUrl(sessionId?: string | null): string {
  return sessionId && !isMuseLazySessionId(sessionId)
    ? `https://muse.ai/chat/${encodeURIComponent(sessionId)}`
    : 'https://muse.ai/';
}

/** Stable per-account client device identifier sent with Muse /chat/stream requests. */
export function museNodeId(accountId: string): string {
  const clean = String(accountId || 'default').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || 'default';
  return `hermes-ios-${clean}`;
}

function extractRequiredMethodPath(body: string): string | null {
  const match = /`method`\s+must\s+be\s+`(\/[A-Za-z0-9_./-]+)`/i.exec(body || '');
  const candidate = match?.[1]?.trim();
  if (!candidate || candidate.includes('..') || candidate.startsWith('//')) return null;
  return candidate;
}

export async function listMuseAccountSessions(accountId: string): Promise<ReturnType<typeof museSessions>> {
  const candidates: Array<{ path: string; method: 'GET' | 'POST'; body: string | null }> = [
    { path: '/api/session/list', method: 'GET', body: null },
    { path: '/session/list', method: 'GET', body: null },
    { path: '/sessions/list', method: 'GET', body: null },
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
  const queue: Array<{ path: string; body: Record<string, unknown> }> = [
    { path: '/api/session/start', body: {} },
    { path: '/api/session/start', body: { method: '/api/session/start' } },
    { path: '/session/start', body: {} },
  ];
  const seen = new Set<string>();
  let lastStatus = 0;
  let lastSnippet = '';
  for (let idx = 0; idx < queue.length && idx < 4; idx++) {
    const candidate = queue[idx];
    const sig = `${candidate.path}:${JSON.stringify(candidate.body)}`;
    if (seen.has(sig)) continue;
    seen.add(sig);
    const response = await gatewayRequest(accountId, candidate.path, 'POST', JSON.stringify(candidate.body));
    lastStatus = response.status;
    lastSnippet = (response.body || '').replace(/\s+/g, ' ').trim().slice(0, 120);
    if (response.status >= 200 && response.status < 300) {
      const body = museJson(response.body);
      const sessionId = extractMuseStartedSessionId(body);
      if (sessionId && sessionId !== accountId) return sessionId;
      continue;
    }
    if (response.status === 400) {
      const required = extractRequiredMethodPath(response.body || '');
      if (required) queue.splice(idx + 1, 0, { path: required, body: { method: required } });
      continue;
    }
    if (![404, 405, 501].includes(response.status)) break;
  }
  throw new Error(`Muse 创建会话失败（HTTP ${lastStatus || '未知'}${lastSnippet ? `：${lastSnippet}` : ''}）。`);
}

export async function deleteMuseAccountSession(
  accountId: string,
  sessionId: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<void> {
  const cleanId = sessionId.trim();
  if (!cleanId || isMuseLazySessionId(cleanId)) return;
  const candidates: Array<{ path: string; body: Record<string, unknown> }> = [
    { path: '/api/session/delete', body: { method: '/api/session/delete', session_id: cleanId } },
    { path: '/session/delete', body: { method: '/session/delete', session_id: cleanId } },
  ];
  let lastStatus = 0;
  let lastSnippet = '';
  for (const candidate of candidates) {
    const response = await gatewayRequest(accountId, candidate.path, 'POST', JSON.stringify(candidate.body));
    lastStatus = response.status;
    lastSnippet = (response.body || '').replace(/\s+/g, ' ').trim().slice(0, 120);
    if (response.status >= 200 && response.status < 300) {
      const parsed = museJson(response.body);
      if (parsed.ok !== false && parsed.success !== false && !parsed.error) return;
      continue;
    }
    if (![400, 404, 405, 501].includes(response.status)) break;
  }
  throw new Error(`Muse 删除分会话失败（HTTP ${lastStatus || '未知'}${lastSnippet ? `：${lastSnippet}` : ''}）。`);
}

const MUSE_WEEKDAYS: Record<string, string> = {
  sun: 'Sun',
  mon: 'Mon',
  tue: 'Tue',
  wed: 'Wed',
  thu: 'Thu',
  fri: 'Fri',
  sat: 'Sat',
};

function formatMuseScheduleKey(key: string): string {
  const raw = key.trim();
  if (!raw) return '';
  const at = raw.indexOf('@');
  const kind = (at >= 0 ? raw.slice(0, at) : raw).toLowerCase();
  const payload = at >= 0 ? raw.slice(at + 1) : '';
  switch (kind) {
    case 'runonce':
      return payload ? `${t('单次')} · ${payload.replace('T', ' ').replace(/\.\d+Z?$/, ' UTC')}` : t('单次');
    case 'interval': {
      const m = /^(\d+)([smh])$/i.exec(payload);
      if (!m) return payload ? t('每 {0}', { '0': payload }) : t('定时间隔');
      const n = Number(m[1]);
      const unit = m[2].toLowerCase();
      if (unit === 'h') return t('每{0}小时', { '0': n });
      if (unit === 'm') return t('每{0}分钟', { '0': n });
      return t('每 {0} 秒', { '0': n });
    }
    case 'hourly':
      return t('每小时');
    case 'daily':
      return payload ? `${t('每天')} · ${payload}` : t('每天');
    case 'weekly': {
      const [days, time] = payload.split('-');
      const dayLabel = (days || '')
        .split(',')
        .map(d => MUSE_WEEKDAYS[d.trim().toLowerCase()] || d.trim())
        .filter(Boolean)
        .join(', ');
      return time ? `${t('每周')} · ${dayLabel} ${time}` : `${t('每周')} · ${dayLabel || payload}`;
    }
    case 'monthly': {
      const [doms, time] = payload.split('-');
      return time ? `${t('每月')} · ${doms} · ${time}` : `${t('每月')} · ${payload}`;
    }
    case 'yearly':
      return payload ? `${t('每年')} · ${payload}` : t('每年');
    default:
      return raw;
  }
}

function museEpochMs(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return value < 1e12 ? Math.round(value * 1000) : Math.round(value);
  }
  if (typeof value === 'string' && value.trim()) {
    const asNum = Number(value.trim());
    if (Number.isFinite(asNum) && asNum > 0) {
      return asNum < 1e12 ? Math.round(asNum * 1000) : Math.round(asNum);
    }
    const parsed = Date.parse(value.trim());
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return 0;
}

/** Parse Muse `/tasks` RPC payload into the shared Schedule list shape (filters out heartbeat jobs). */
export function parseMuseSchedules(raw: unknown): Schedule[] {
  let root: unknown = raw;
  if (typeof root === 'string') root = museJson(root);
  if (root && typeof root === 'object' && !Array.isArray(root)) {
    const o = root as Record<string, unknown>;
    if (o.ok === false || o.success === false) return [];
    if ('result' in o && o.result && typeof o.result === 'object') root = o.result;
    else if ('data' in o && o.data && typeof o.data === 'object' && !Array.isArray(o.schedules) && !Array.isArray(o.tasks)) root = o.data;
  }
  const obj = root && typeof root === 'object' && !Array.isArray(root) ? root as Record<string, unknown> : {};
  const list = obj.schedules ?? obj.tasks ?? obj.items ?? (Array.isArray(root) ? root : []);
  if (!Array.isArray(list)) return [];
  const rows: Schedule[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    const id = String(row.id || row.job_id || row.schedule_id || '').trim();
    if (!id) continue;
    const mode = String(row.mode || '').trim().toLowerCase();
    const isHeartbeat = row.is_heartbeat === true || row.isHeartbeat === true || mode === 'heartbeat';
    if (isHeartbeat) continue;
    const scheduleKey = String(row.schedule_key || row.scheduleKey || '').trim();
    const cadence = row.cadence && typeof row.cadence === 'object' ? row.cadence as Record<string, unknown> : null;
    let when = '';
    if (cadence && String(cadence.kind || '').toLowerCase() === 'interval') {
      const sec = Number(cadence.interval_seconds ?? cadence.intervalSeconds ?? 0);
      if (Number.isFinite(sec) && sec > 0) {
        if (sec % 3600 === 0) when = t('每{0}小时', { '0': sec / 3600 });
        else if (sec % 60 === 0) when = t('每{0}分钟', { '0': sec / 60 });
        else when = t('每 {0} 秒', { '0': sec });
      }
    }
    if (!when) when = formatMuseScheduleKey(scheduleKey);
    const timezone = String(row.timezone || row.time_zone || '').trim();
    if (timezone && when && !when.includes(timezone)) {
      when = `${when} (${timezone})`;
    }
    const enabled = row.enabled !== false;
    const rawStatus = String(row.status || row.state || '').trim().toLowerCase();
    const state: Schedule['state'] = !enabled || rawStatus === 'paused'
      ? 'paused'
      : rawStatus === 'failed' || rawStatus === 'error'
        ? 'failed'
        : rawStatus === 'done' || rawStatus === 'completed'
          ? 'done'
          : 'scheduled';
    rows.push({
      id,
      name: String(row.title || row.name || '').trim() || t('未命名任务'),
      when: when || t('定时执行'),
      expression: scheduleKey,
      prompt: String(row.prompt || row.instruction || row.description || '').trim(),
      state,
      nextRun: museEpochMs(row.next_run_at_utc ?? row.nextRunAtUtc ?? row.next_run_at),
      lastRun: museEpochMs(row.last_run_at_utc ?? row.lastRunAtUtc ?? row.last_run_at),
      lastStatus: String(row.last_status || row.lastStatus || '').trim(),
      lastError: String(row.last_error || row.lastError || '').trim(),
      lastDeliveryError: '',
      deliver: 'muse',
      noAgent: false,
      completed: 0,
      source: 'muse',
    });
  }
  return sortSchedules(rows);
}

/** Parse Muse `/tasks/runs` RPC payload into BridgeSession-like rows for AutomationsScreen / JobsPage. */
export function parseMuseTaskRuns(raw: unknown): BridgeSession[] {
  let root: unknown = raw;
  if (typeof root === 'string') root = museJson(root);
  if (root && typeof root === 'object' && !Array.isArray(root)) {
    const o = root as Record<string, unknown>;
    if (o.ok === false || o.success === false) return [];
    if ('result' in o && o.result && typeof o.result === 'object') root = o.result;
    else if ('data' in o && o.data && typeof o.data === 'object' && !Array.isArray(o.runs) && !Array.isArray(o.items)) root = o.data;
  }
  const obj = root && typeof root === 'object' && !Array.isArray(root) ? root as Record<string, unknown> : {};
  const list = obj.runs ?? obj.items ?? obj.results ?? (Array.isArray(root) ? root : []);
  if (!Array.isArray(list)) return [];
  const rows: BridgeSession[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    const runId = String(row.id || row.run_id || '').trim();
    const jobId = String(row.job_id || row.schedule_id || row.task_id || '').trim();
    if (!runId && !jobId) continue;
    const finishedMs = museEpochMs(row.finished_at_utc ?? row.finishedAtUtc ?? row.finished_at);
    const startedMs = museEpochMs(row.started_at_utc ?? row.startedAtUtc ?? row.started_at);
    const atMs = finishedMs || startedMs;
    const tsDate = atMs ? new Date(atMs) : new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const stamp = `${tsDate.getUTCFullYear()}${pad(tsDate.getUTCMonth() + 1)}${pad(tsDate.getUTCDate())}_${pad(tsDate.getUTCHours())}${pad(tsDate.getUTCMinutes())}${pad(tsDate.getUTCSeconds())}`;
    const status = String(row.status || row.state || '').trim();
    const titleBase = String(row.title || '').trim() || t('Muse 定时运行');
    const title = status ? `${titleBase} · ${status}` : titleBase;
    rows.push({
      id: jobId ? `cron_${jobId}_${stamp}` : runId,
      bot: 'muse',
      title,
      messageCount: 1,
      lastActive: atMs ? Math.floor(atMs / 1000) : 0,
      archived: false,
      source: 'muse',
    });
  }
  return rows.sort((a, b) => (b.lastActive || 0) - (a.lastActive || 0));
}

export async function listMuseSchedules(accountId: string): Promise<Schedule[]> {
  const response = await museNative.gatewayRequest(accountId, '/tasks', 'GET', null);
  if (response.status < 200 || response.status >= 300) {
    throw new Error(t('读取 Muse 定时任务失败（HTTP {0}）。', { '0': response.status || 0 }));
  }
  return parseMuseSchedules(response.body);
}

export async function listMuseTaskRuns(accountId: string): Promise<BridgeSession[]> {
  const response = await museNative.gatewayRequest(accountId, '/tasks/runs', 'GET', null);
  if (response.status < 200 || response.status >= 300) return [];
  return parseMuseTaskRuns(response.body);
}

export async function runMuseSchedule(accountId: string, jobId: string): Promise<void> {
  const response = await museNative.gatewayRequest(accountId, `/tasks/${encodeURIComponent(jobId)}/run`, 'POST', '{}');
  if (response.status < 200 || response.status >= 300) {
    throw new Error(t('触发 Muse 定时任务失败（HTTP {0}）。', { '0': response.status || 0 }));
  }
}

export async function deleteMuseSchedule(accountId: string, jobId: string): Promise<void> {
  const response = await museNative.gatewayRequest(accountId, `/api/tasks/${encodeURIComponent(jobId)}`, 'DELETE', null);
  if (response.status < 200 || response.status >= 300) {
    throw new Error(t('删除 Muse 定时任务失败（HTTP {0}）。', { '0': response.status || 0 }));
  }
}

export type MuseChatItem = {
  type: 'text' | 'image' | 'file' | 'file_ref';
  text?: string;
  mime_type?: string;
  data_base64?: string;
  filename?: string;
  path?: string;
};

// 699,048 base64 chars = 174,762 * 4 chars = 524,286 raw bytes (~512 KiB), matching official Muse fs.write chunking.
const MUSE_FS_CHUNK_B64_CHARS = 699_048;
const MUSE_INLINE_IMAGE_MAX_BYTES = 6 * 1024 * 1024;
const MUSE_UPLOAD_MAX_BYTES = 20 * 1024 * 1024;

export function buildMuseWorkspaceUploadPath(filename: string): string {
  const safe = String(filename || 'file').replace(/[^a-zA-Z0-9._-]/g, '_') || 'file';
  const dot = safe.lastIndexOf('.');
  const base = (dot > 0 ? safe.slice(0, dot) : safe).slice(0, 64) || 'file';
  const ext = dot > 0 ? safe.slice(dot).replace(/[^a-zA-Z0-9.]/g, '_').slice(0, 16) : '';
  const rand = Math.random().toString(36).slice(2, 8);
  return `workspace/user/files/${base}_${Date.now().toString(36)}_${rand}${ext}`;
}

export function inferMuseAttachmentMime(attachment: Pick<Attachment, 'name' | 'mimeType'>): string {
  const explicit = String(attachment.mimeType || '').trim().toLowerCase();
  if (explicit && explicit !== 'application/octet-stream') return explicit;
  const lower = String(attachment.name || '').toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.heic') || lower.endsWith('.heif')) return 'image/heic';
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.txt') || lower.endsWith('.md')) return 'text/plain';
  if (lower.endsWith('.csv')) return 'text/csv';
  if (lower.endsWith('.json')) return 'application/json';
  return explicit || 'application/octet-stream';
}

function uint8ToBase64(bytes: Uint8Array): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const has1 = i + 1 < bytes.length;
    const has2 = i + 2 < bytes.length;
    const b1 = has1 ? bytes[i + 1] : 0;
    const b2 = has2 ? bytes[i + 2] : 0;
    const triple = (b0 << 16) | (b1 << 8) | b2;
    out += alphabet[(triple >> 18) & 63];
    out += alphabet[(triple >> 12) & 63];
    out += has1 ? alphabet[(triple >> 6) & 63] : '=';
    out += has2 ? alphabet[triple & 63] : '=';
  }
  return out;
}

async function readAttachmentBase64(attachment: Attachment): Promise<{ base64: string; bytes: number }> {
  if (attachment.file && typeof attachment.file.arrayBuffer === 'function') {
    const buf = new Uint8Array(await attachment.file.arrayBuffer());
    return { base64: uint8ToBase64(buf), bytes: buf.byteLength };
  }
  if (!attachment.uri) {
    throw new Error(t('无法读取所选附件，请重新选择。'));
  }
  const fsMod = await import('expo-file-system');
  const FileCtor = fsMod?.File;
  if (typeof FileCtor === 'function') {
    const fileObj = new FileCtor(attachment.uri);
    const raw = await fileObj.base64();
    const clean = String(raw || '').replace(/\s+/g, '');
    const pad = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
    const bytes = Math.max(0, Math.floor((clean.length * 3) / 4) - pad);
    return { base64: clean, bytes };
  }
  throw new Error(t('当前平台不支持读取本地附件。'));
}

/** Upload base64 payload to Muse CVM workspace via official chunked `POST /fs/write` (+ staging rename when multi-chunk). */
export async function uploadMuseWorkspaceFile(
  accountId: string,
  filename: string,
  base64Data: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<string> {
  const clean = String(base64Data || '').replace(/\s+/g, '');
  const dest = buildMuseWorkspaceUploadPath(filename);
  const chunks: string[] = [];
  if (clean.length === 0) {
    chunks.push('');
  } else {
    for (let offset = 0; offset < clean.length; offset += MUSE_FS_CHUNK_B64_CHARS) {
      chunks.push(clean.slice(offset, offset + MUSE_FS_CHUNK_B64_CHARS));
    }
  }
  const staged = chunks.length > 1;
  const slash = dest.lastIndexOf('/');
  const dir = slash >= 0 ? dest.slice(0, slash + 1) : '';
  const stagingPath = `${dir}.upload-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}.part`;
  const targetPath = staged ? stagingPath : dest;

  for (let i = 0; i < chunks.length; i += 1) {
    const res = await gatewayRequest(
      accountId,
      '/fs/write',
      'POST',
      JSON.stringify({
        path: targetPath,
        data_base64: chunks[i],
        overwrite: i === 0,
        append: i !== 0,
        create_parent: i === 0,
      }),
    );
    if (res.status < 200 || res.status >= 300) {
      throw new Error(t('上传附件到 Muse 失败（HTTP {0}）。', { '0': res.status || 0 }));
    }
  }

  if (staged) {
    const renamed = await gatewayRequest(
      accountId,
      '/fs/rename',
      'POST',
      JSON.stringify({
        source: stagingPath,
        destination: dest,
        create_parent: true,
        overwrite: true,
      }),
    );
    if (renamed.status < 200 || renamed.status >= 300) {
      throw new Error(t('保存 Muse 附件失败（HTTP {0}）。', { '0': renamed.status || 0 }));
    }
  }
  return dest;
}

/** Read and prepare an image or file attachment for Muse `/chat/stream` `items`. */
export async function prepareMuseAttachmentItem(
  accountId: string,
  attachment: Attachment,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<MuseChatItem> {
  const declaredBytes = attachment.bytes ?? attachment.file?.size;
  if (declaredBytes !== undefined && declaredBytes > MUSE_UPLOAD_MAX_BYTES) {
    throw new Error(t('Muse 单次附件不能超过 20 MB，请压缩后重试。'));
  }
  const { base64, bytes } = await readAttachmentBase64(attachment);
  if (bytes <= 0) {
    throw new Error(t('所选附件为空，请重新选择。'));
  }
  if (bytes > MUSE_UPLOAD_MAX_BYTES) {
    throw new Error(t('Muse 单次附件不能超过 20 MB，请压缩后重试。'));
  }
  const mime = inferMuseAttachmentMime(attachment);
  const filename = attachment.name || 'attachment';
  if (mime.startsWith('image/') && bytes <= MUSE_INLINE_IMAGE_MAX_BYTES) {
    return {
      type: 'image',
      mime_type: mime,
      data_base64: base64,
      filename,
    };
  }
  const uploadedPath = await uploadMuseWorkspaceFile(accountId, filename, base64, gatewayRequest);
  return {
    type: 'file_ref',
    path: uploadedPath,
    filename,
    mime_type: mime,
  };
}

export type MuseWorkspaceFile = {
  path: string;
  name: string;
  isDir: boolean;
  sizeBytes?: number;
  modifiedAtMs?: number;
  mimeType?: string;
  kind: 'dir' | 'image' | 'file' | 'artifact';
  source?: 'workspace' | 'artifact' | 'chat';
  url?: string;
};

export type MuseSkillSummary = {
  id: string;
  name: string;
  description?: string;
  enabled?: boolean;
};

export type MuseFeedItem = {
  id: string;
  title: string;
  summary?: string;
  createdAtMs?: number;
};

export type MuseSpaceSummary = {
  id: string;
  name: string;
  slug?: string;
};

export type MuseOverviewSnapshot = {
  vmId?: string;
  vmType?: string;
  vmState?: string;
  status?: string;
  endpointHost?: string;
  quota?: Record<string, any> | null;
  skills: MuseSkillSummary[];
  feed: MuseFeedItem[];
  spaces: MuseSpaceSummary[];
};

const WORKSPACE_IMAGE_RE = /\.(png|jpe?g|webp|gif|heic|heif|svg|bmp)$/i;
const WORKSPACE_ARTIFACT_RE = /\.(html?|pdf|pptx?|docx?|xlsx?|csv|md|markdown|json)$/i;

function joinWorkspacePath(base: string | undefined, child: string): string {
  const cleanChild = child.replace(/^\/+/, '');
  if (!base || cleanChild.includes('/')) return cleanChild || base || '';
  const cleanBase = base.replace(/\/+$/, '');
  return cleanBase ? `${cleanBase}/${cleanChild}` : cleanChild;
}

export function parseMuseWorkspaceEntries(
  raw: unknown,
  basePath?: string,
  source: MuseWorkspaceFile['source'] = 'workspace',
): MuseWorkspaceFile[] {
  let root: unknown = typeof raw === 'string' ? museJson(raw) : raw;
  for (let depth = 0; depth < 3 && root && typeof root === 'object' && !Array.isArray(root); depth++) {
    const obj = root as Record<string, any>;
    if (obj.ok === false || obj.success === false) return [];
    if ('result' in obj && obj.result !== undefined) { root = obj.result; continue; }
    if ('data' in obj && obj.data !== undefined && !Array.isArray(obj.entries) && !Array.isArray(obj.files) && !Array.isArray(obj.artifacts) && !Array.isArray(obj.items)) {
      root = obj.data;
      continue;
    }
    break;
  }
  const container = root && typeof root === 'object' && !Array.isArray(root) ? root as Record<string, any> : {};
  const list = Array.isArray(root)
    ? root
    : Array.isArray(container.entries)
      ? container.entries
      : Array.isArray(container.files)
        ? container.files
        : Array.isArray(container.artifacts)
          ? container.artifacts
          : Array.isArray(container.items)
            ? container.items
            : Array.isArray(container.results)
              ? container.results
              : Array.isArray(container.children)
                ? container.children
                : [];
  const entries: MuseWorkspaceFile[] = [];
  for (const item of list) {
    if (typeof item === 'string') {
      const clean = item.trim();
      if (!clean) continue;
      const isDir = clean.endsWith('/');
      const normalized = clean.replace(/\/+$/, '');
      const fullPath = joinWorkspacePath(basePath, normalized);
      const name = normalized.split('/').pop() || normalized;
      const kind: MuseWorkspaceFile['kind'] = isDir
        ? 'dir'
        : WORKSPACE_IMAGE_RE.test(name)
          ? 'image'
          : WORKSPACE_ARTIFACT_RE.test(name) || source === 'artifact'
            ? 'artifact'
            : 'file';
      entries.push({ path: fullPath, name, isDir, kind, source });
      continue;
    }
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, any>;
    const rawPath = String(row.path || row.file_path || row.filePath || row.relative_path || '').trim();
    const rawName = String(row.name || row.filename || row.title || (rawPath ? rawPath.split('/').pop() : '')).trim();
    if (!rawPath && !rawName) continue;
    const fullPath = rawPath ? joinWorkspacePath(undefined, rawPath) : joinWorkspacePath(basePath, rawName);
    const name = rawName || fullPath.split('/').pop() || fullPath;
    const typeLower = String(row.type || row.kind || '').trim().toLowerCase();
    const isDir = row.is_dir === true || row.isDir === true || typeLower === 'dir' || typeLower === 'directory' || typeLower === 'folder';
    const sizeVal = Number(row.size_bytes ?? row.sizeBytes ?? row.size);
    const modifiedAtMs = museEpochMs(row.modified_at_ms ?? row.updated_at_ms ?? row.mtime_ms ?? row.modified_at ?? row.updated_at ?? row.created_at) || undefined;
    const mimeType = String(row.mime_type || row.mimeType || '').trim() || undefined;
    const url = String(row.url || row.preview_url || row.previewUrl || '').trim() || undefined;
    const kind: MuseWorkspaceFile['kind'] = isDir
      ? 'dir'
      : (mimeType?.startsWith('image/') || WORKSPACE_IMAGE_RE.test(name))
        ? 'image'
        : (source === 'artifact' || WORKSPACE_ARTIFACT_RE.test(name))
          ? 'artifact'
          : 'file';
    entries.push({
      path: fullPath,
      name,
      isDir,
      ...(Number.isFinite(sizeVal) && sizeVal >= 0 ? { sizeBytes: sizeVal } : {}),
      ...(modifiedAtMs ? { modifiedAtMs } : {}),
      ...(mimeType ? { mimeType } : {}),
      ...(url ? { url } : {}),
      kind,
      source,
    });
  }
  const dedup = new Map<string, MuseWorkspaceFile>();
  for (const entry of entries) {
    const key = entry.path.toLowerCase();
    if (!dedup.has(key)) dedup.set(key, entry);
  }
  return Array.from(dedup.values()).sort((a, b) => {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
    if ((b.modifiedAtMs || 0) !== (a.modifiedAtMs || 0)) return (b.modifiedAtMs || 0) - (a.modifiedAtMs || 0);
    return a.name.localeCompare(b.name);
  });
}

function base64ToUint8(base64: string): Uint8Array {
  const clean = String(base64 || '').replace(/[^A-Za-z0-9+/=]/g, '');
  if (!clean) return new Uint8Array(0);
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const lookup = new Int16Array(256).fill(-1);
  for (let i = 0; i < alphabet.length; i++) lookup[alphabet.charCodeAt(i)] = i;
  const pad = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  const byteLen = Math.max(0, Math.floor((clean.length * 3) / 4) - pad);
  const out = new Uint8Array(byteLen);
  let outIdx = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const c0 = lookup[clean.charCodeAt(i)] ?? 0;
    const c1 = lookup[clean.charCodeAt(i + 1)] ?? 0;
    const c2 = lookup[clean.charCodeAt(i + 2)];
    const c3 = lookup[clean.charCodeAt(i + 3)];
    const n = (c0 << 18) | (c1 << 12) | ((c2 >= 0 ? c2 : 0) << 6) | (c3 >= 0 ? c3 : 0);
    if (outIdx < byteLen) out[outIdx++] = (n >> 16) & 255;
    if (c2 >= 0 && outIdx < byteLen) out[outIdx++] = (n >> 8) & 255;
    if (c3 >= 0 && outIdx < byteLen) out[outIdx++] = n & 255;
  }
  return out;
}

function decodeUtf8Bytes(bytes: Uint8Array): string {
  if (!bytes.length) return '';
  if (typeof TextDecoder === 'function') {
    try { return new TextDecoder('utf-8', { fatal: false }).decode(bytes); } catch { /* fallback below */ }
  }
  let s = '';
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (b < 0x80) s += String.fromCharCode(b);
    else if ((b & 0xe0) === 0xc0 && i + 1 < bytes.length) {
      s += String.fromCharCode(((b & 0x1f) << 6) | (bytes[++i] & 0x3f));
    } else if ((b & 0xf0) === 0xe0 && i + 2 < bytes.length) {
      s += String.fromCharCode(((b & 0x0f) << 12) | ((bytes[++i] & 0x3f) << 6) | (bytes[++i] & 0x3f));
    } else {
      s += '\ufffd';
    }
  }
  return s;
}

function looksTextReadable(name: string, mimeType: string): boolean {
  const m = mimeType.toLowerCase();
  if (m.startsWith('text/') || m.includes('json') || m.includes('xml') || m.includes('javascript') || m.includes('typescript') || m.includes('yaml')) {
    return true;
  }
  return /\.(txt|md|markdown|json|jsonl|html?|css|js|jsx|ts|tsx|py|swift|sh|yaml|yml|toml|csv|log|sql|xml|svg|env)$/i.test(name);
}

export async function listMuseWorkspaceFiles(
  accountId: string,
  dirPath = 'workspace',
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<MuseWorkspaceFile[]> {
  const cleanDir = dirPath.trim() || 'workspace';
  const encoded = encodeURIComponent(cleanDir);
  const candidates: Array<{ path: string; method: 'GET' | 'POST'; body: string | null }> = [
    { path: '/fs/list', method: 'POST', body: JSON.stringify({ path: cleanDir }) },
    { path: `/fs/list?path=${encoded}`, method: 'GET', body: null },
    { path: '/api/fs/list', method: 'POST', body: JSON.stringify({ path: cleanDir }) },
    { path: `/api/files?path=${encoded}`, method: 'GET', body: null },
  ];
  let lastStatus = 0;
  let lastSnippet = '';
  for (const candidate of candidates) {
    const res = await gatewayRequest(accountId, candidate.path, candidate.method, candidate.body);
    lastStatus = res.status;
    lastSnippet = (res.body || '').replace(/\s+/g, ' ').trim().slice(0, 100);
    if (res.status >= 200 && res.status < 300) {
      const parsed = museJson(res.body);
      if (parsed.ok === false || parsed.success === false) continue;
      return parseMuseWorkspaceEntries(parsed, cleanDir, 'workspace');
    }
    if (![400, 404, 405, 501].includes(res.status)) break;
  }
  throw new Error(t('读取工作区文件失败（HTTP {0}）。', { '0': `${lastStatus || 0}${lastSnippet ? ` · ${lastSnippet}` : ''}` }));
}

export async function listMuseArtifacts(
  accountId: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<MuseWorkspaceFile[]> {
  const artifactRoutes: Array<{ path: string; method: 'GET' | 'POST'; body: string | null }> = [
    { path: '/artifacts', method: 'GET', body: null },
    { path: '/artifacts/list', method: 'POST', body: '{}' },
    { path: '/api/artifacts', method: 'GET', body: null },
  ];
  const probeDirs = ['workspace/artifacts', 'workspace/outputs', 'workspace/user/files', 'workspace'];

  const [routeResults, dirResults] = await Promise.all([
    Promise.allSettled(artifactRoutes.map(r => gatewayRequest(accountId, r.path, r.method, r.body))),
    Promise.allSettled(probeDirs.map(dir => listMuseWorkspaceFiles(accountId, dir, gatewayRequest))),
  ]);

  const merged = new Map<string, MuseWorkspaceFile>();
  const add = (row: MuseWorkspaceFile) => {
    if (row.isDir) return;
    const key = row.path.toLowerCase();
    const prev = merged.get(key);
    if (!prev) {
      merged.set(key, { ...row, source: row.source || 'artifact' });
    } else if (row.kind === 'artifact' && prev.kind !== 'artifact') {
      merged.set(key, { ...prev, ...row, source: 'artifact' });
    }
  };

  for (const res of routeResults) {
    if (res.status !== 'fulfilled' || res.value.status < 200 || res.value.status >= 300) continue;
    for (const item of parseMuseWorkspaceEntries(res.value.body, 'workspace/artifacts', 'artifact')) {
      add(item);
    }
  }
  for (let i = 0; i < dirResults.length; i++) {
    const res = dirResults[i];
    if (res.status !== 'fulfilled') continue;
    const fromDedicatedDir = probeDirs[i] !== 'workspace';
    for (const item of res.value) {
      if (item.isDir) continue;
      if (fromDedicatedDir || item.kind === 'image' || item.kind === 'artifact') {
        add({ ...item, source: fromDedicatedDir ? 'artifact' : item.source });
      }
    }
  }

  return Array.from(merged.values()).sort((a, b) => {
    if ((b.modifiedAtMs || 0) !== (a.modifiedAtMs || 0)) return (b.modifiedAtMs || 0) - (a.modifiedAtMs || 0);
    return a.name.localeCompare(b.name);
  });
}

export async function readMuseWorkspaceFile(
  accountId: string,
  filePath: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<{ path: string; name: string; mimeType: string; text?: string; dataBase64?: string; sizeBytes?: number }> {
  const cleanPath = filePath.trim();
  if (!cleanPath) throw new Error(t('文件路径为空。'));
  const encoded = encodeURIComponent(cleanPath);
  const candidates: Array<{ path: string; method: 'GET' | 'POST'; body: string | null }> = [
    { path: '/fs/read', method: 'POST', body: JSON.stringify({ path: cleanPath }) },
    { path: `/fs/read?path=${encoded}`, method: 'GET', body: null },
    { path: '/api/fs/read', method: 'POST', body: JSON.stringify({ path: cleanPath }) },
  ];
  let lastStatus = 0;
  for (const candidate of candidates) {
    const res = await gatewayRequest(accountId, candidate.path, candidate.method, candidate.body);
    lastStatus = res.status;
    if (res.status < 200 || res.status >= 300) {
      if ([400, 404, 405, 501].includes(res.status)) continue;
      break;
    }
    const parsed = museJson(res.body);
    if (parsed.ok === false || parsed.success === false) continue;
    const root = (parsed.result && typeof parsed.result === 'object'
      ? parsed.result
      : parsed.data && typeof parsed.data === 'object'
        ? parsed.data
        : parsed) as Record<string, any>;
    const name = cleanPath.split('/').pop() || cleanPath;
    const mimeType = String(root.mime_type || root.mimeType || inferMuseAttachmentMime({ name, mimeType: '' }));
    const dataBase64 = typeof root.data_base64 === 'string'
      ? root.data_base64
      : typeof root.base64 === 'string'
        ? root.base64
        : undefined;
    let text = typeof root.text === 'string'
      ? root.text
      : typeof root.content === 'string'
        ? root.content
        : undefined;
    const rawBytes = dataBase64 ? base64ToUint8(dataBase64) : undefined;
    if (text === undefined && rawBytes && looksTextReadable(name, mimeType)) {
      text = decodeUtf8Bytes(rawBytes);
    }
    const sizeVal = Number(root.size_bytes ?? root.sizeBytes ?? root.size ?? rawBytes?.byteLength ?? (text ? text.length : 0));
    return {
      path: cleanPath,
      name,
      mimeType,
      ...(text !== undefined ? { text } : {}),
      ...(dataBase64 ? { dataBase64 } : {}),
      ...(Number.isFinite(sizeVal) && sizeVal > 0 ? { sizeBytes: sizeVal } : {}),
    };
  }
  throw new Error(t('读取文件内容失败（HTTP {0}）。', { '0': lastStatus || 0 }));
}

function unwrapMuseCollection(raw: unknown, keys: string[]): Record<string, any>[] {
  let payload: unknown = typeof raw === 'string' ? museJson(raw) : raw;
  for (let depth = 0; depth < 3 && payload && typeof payload === 'object' && !Array.isArray(payload); depth++) {
    const obj = payload as Record<string, any>;
    if (obj.ok === false || obj.success === false) return [];
    if ('result' in obj && obj.result !== undefined) { payload = obj.result; continue; }
    if ('data' in obj && obj.data !== undefined && !keys.some(k => Array.isArray(obj[k]))) { payload = obj.data; continue; }
    break;
  }
  if (Array.isArray(payload)) return payload.filter(item => item && typeof item === 'object') as Record<string, any>[];
  if (payload && typeof payload === 'object') {
    const obj = payload as Record<string, any>;
    for (const key of keys) {
      if (Array.isArray(obj[key])) return obj[key].filter((item: unknown) => item && typeof item === 'object') as Record<string, any>[];
    }
  }
  return [];
}

async function queryMuseFirstOk(
  accountId: string,
  routes: Array<{ path: string; method: 'GET' | 'POST'; body: string | null }>,
  gatewayRequest: MuseModule['gatewayRequest'],
): Promise<unknown> {
  for (const r of routes) {
    try {
      const res = await gatewayRequest(accountId, r.path, r.method, r.body);
      if (res.status >= 200 && res.status < 300) return museJson(res.body);
      if (![400, 404, 405, 501].includes(res.status)) return null;
    } catch { /* ignore unsupported VM routes */ }
  }
  return null;
}

export async function fetchMuseWorkspaceOverview(
  accountId: string,
  deps?: {
    request?: MuseModule['request'];
    gatewayRequest?: MuseModule['gatewayRequest'];
    quotaAction?: MuseModule['quotaAction'];
  },
): Promise<MuseOverviewSnapshot> {
  const req = deps?.request ?? museNative.request;
  const gwReq = deps?.gatewayRequest ?? museNative.gatewayRequest;
  const quotaFn = deps?.quotaAction ?? museNative.quotaAction;

  const [sessionRes, quotaRes, skillsRaw, feedRaw, spacesRaw] = await Promise.allSettled([
    req(accountId, '/api/session?vm_state=live', 'GET', null),
    quotaFn(accountId),
    queryMuseFirstOk(accountId, [{ path: '/skills', method: 'GET', body: null }, { path: '/skills/list', method: 'POST', body: '{}' }], gwReq),
    queryMuseFirstOk(accountId, [{ path: '/feed', method: 'GET', body: null }, { path: '/feed/list', method: 'POST', body: '{}' }], gwReq),
    queryMuseFirstOk(accountId, [{ path: '/spaces', method: 'GET', body: null }, { path: '/spaces/list', method: 'POST', body: '{}' }], gwReq),
  ]);

  let vmId: string | undefined;
  let vmType: string | undefined;
  let vmState: string | undefined;
  let status: string | undefined;
  let endpointHost: string | undefined;
  if (sessionRes.status === 'fulfilled' && sessionRes.value.status >= 200 && sessionRes.value.status < 300) {
    const sess = museJson(sessionRes.value.body);
    const vms = Array.isArray(sess.vms) ? sess.vms : [];
    const preferred = vms.find((v: any) => v?.is_preferred) || vms[0] || sess;
    vmId = String(preferred?.vm_id || sess.vm_id || preferred?.id || '').trim() || undefined;
    vmType = String(preferred?.vm_type || sess.vm_type || '').trim() || undefined;
    vmState = String(preferred?.vm_state || sess.vm_state || '').trim() || undefined;
    status = String(sess.status || '').trim() || undefined;
    const ep = String(preferred?.endpoint_url || sess.endpoint_url || '').trim();
    if (ep) {
      try { endpointHost = new URL(ep.replace(/^wss:/i, 'https:')).host; } catch { endpointHost = ep; }
    }
  }

  let quota: Record<string, any> | null = null;
  if (quotaRes.status === 'fulfilled' && quotaRes.value.status >= 200 && quotaRes.value.status < 300) {
    quota = parseMuseQuota(quotaRes.value.body);
  }

  const skills: MuseSkillSummary[] = skillsRaw.status === 'fulfilled' && skillsRaw.value
    ? unwrapMuseCollection(skillsRaw.value, ['skills', 'items', 'results']).map((row, idx) => ({
        id: String(row.id || row.skill_id || row.name || idx),
        name: String(row.name || row.title || row.id || 'Skill').trim(),
        ...(row.description || row.summary ? { description: String(row.description || row.summary).trim() } : {}),
        ...(row.enabled !== undefined ? { enabled: Boolean(row.enabled) } : {}),
      })).filter(item => item.name)
    : [];

  const feed: MuseFeedItem[] = feedRaw.status === 'fulfilled' && feedRaw.value
    ? unwrapMuseCollection(feedRaw.value, ['feed', 'entries', 'items', 'editions', 'results']).map((row, idx) => ({
        id: String(row.id || row.edition_id || idx),
        title: String(row.title || row.headline || row.name || t('Muse 动态')).trim(),
        ...(row.summary || row.subtitle || row.preview ? { summary: String(row.summary || row.subtitle || row.preview).trim() } : {}),
        ...(museEpochMs(row.created_at_ms ?? row.published_at_ms ?? row.created_at ?? row.updated_at) ? { createdAtMs: museEpochMs(row.created_at_ms ?? row.published_at_ms ?? row.created_at ?? row.updated_at) } : {}),
      }))
    : [];

  const spaces: MuseSpaceSummary[] = spacesRaw.status === 'fulfilled' && spacesRaw.value
    ? unwrapMuseCollection(spacesRaw.value, ['spaces', 'items', 'results']).map((row, idx) => ({
        id: String(row.id || row.space_id || row.slug || idx),
        name: String(row.name || row.title || row.slug || 'Space').trim(),
        ...(row.slug ? { slug: String(row.slug).trim() } : {}),
      }))
    : [];

  return { vmId, vmType, vmState, status, endpointHost, quota, skills, feed, spaces };
}
