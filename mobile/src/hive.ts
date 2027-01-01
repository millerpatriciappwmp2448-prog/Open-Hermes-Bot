import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { File, Paths } from 'expo-file-system';
import type {
  CodexChat,
  CodexMessagesResponse,
  CreateDesktopHiveRoomInput,
  DesktopHiveRoom,
  DesktopHiveRoomSummary,
  HiveArtifactDeliveryPolicy,
  HiveArtifactItem,
  HiveArtifactTicketResponse,
  HiveArtifactsListResponse,
  HiveFileReadResult,
  HiveGithubRunSummary,
  HivePermissionMode,
  HiveReasoningEffort,
  HiveRunningResponse,
  HiveWorkspace,
  HiveWorkspaceEntry,
  HostAgentsResponse,
  SecondLookResult,
} from './codexSupervisor';

const CONFIG_KEY = 'hermes.hive.companion';
const ROOMS_FILE = 'hermes-hive-rooms-v1.json';
const WORKSPACES_FILE = 'hermes-hive-workspaces-v1.json';
const THREAD_ID = /^[a-zA-Z0-9_-]{1,160}$/;
const MAX_PROMPT = 8000;
const MAX_MARKER_PREFIX = 48;
export const MAX_HIVE_GOAL = MAX_PROMPT - MAX_MARKER_PREFIX;
const MAX_RESPONSE = 1024 * 1024;
const TERMINAL = new Set(['completed', 'failed', 'interrupted', 'cancelled']);

export type HiveThread = {
  id: string;
  title: string;
  updatedAt: number;
  status: string;
  cwd: string;
  projectId: string;
  agentId?: string;
  readOnly?: boolean;
  running?: boolean;
  doing?: string;
};

export type HiveRoom = {
  id: string;
  name: string;
  agent: 'codex';
  threadId: string;
  threadTitle: string;
  goal: string;
  status: string;
  delivery: 'pending' | 'sent' | 'rejected' | 'unknown';
  createdAt: number;
  updatedAt: number;
  latest?: string | null;
  outOfWindow?: boolean;
  error?: string;
};

export type HiveStatus = {
  ok: boolean;
  connected: boolean;
  credentialStored: boolean;
  state: string;
  endpoint: string;
  hostName?: string;
  error?: string;
};

type StoredConfig = { endpoint: string; token: string };
export type Observed = {
  threadId?: string;
  title?: string;
  turnStatus?: string;
  attention?: boolean;
  items?: { type?: string; text?: string; phase?: string }[];
};

export class HiveHttpError extends Error {
  status: number;
  code?: string;
  reason?: string;
  canFork?: boolean;
  constructor(message: string, status: number, meta?: { code?: string; reason?: string; canFork?: boolean }) {
    super(message);
    this.name = 'HiveHttpError';
    this.status = status;
    this.code = meta?.code;
    this.reason = meta?.reason;
    this.canFork = meta?.canFork;
  }
}

function errorText(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message.slice(0, 300) : fallback;
}

/** Separate explicit HTTP 4xx rejections (safe to edit & resend) from uncertain transport failures. */
export function classifySendError(error: unknown): { delivery: 'rejected' | 'unknown'; status: 'failed' | 'delivery_unknown'; deliveryUnknown: boolean; message: string } {
  if (error instanceof HiveHttpError && error.status >= 400 && error.status < 500 && error.status !== 408 && error.status !== 429) {
    return {
      delivery: 'rejected',
      status: 'failed',
      deliveryUnknown: false,
      message: errorText(error, `Companion 拒绝了请求（HTTP ${error.status}）。`),
    };
  }
  return {
    delivery: 'unknown',
    status: 'delivery_unknown',
    deliveryUnknown: true,
    message: errorText(error, '任务送达状态未知。'),
  };
}

/** Pure reconciliation logic so older confirmed tasks outside the 20-turn window do not regress to delivery_unknown. */
export function reconcileHiveRoom(
  room: HiveRoom,
  observed: Observed,
  marker: string,
  now = Date.now(),
): { room: HiveRoom; turnStatus: string; attention: boolean } {
  const next: HiveRoom = { ...room };
  const items = observed.items || [];
  const task = markedAnswer(items, marker);
  if (!task.delivered) {
    const alreadyConfirmed = next.delivery === 'sent' && (TERMINAL.has(next.status) || Boolean(next.latest));
    if (alreadyConfirmed) {
      next.outOfWindow = true;
    } else if (next.delivery !== 'rejected') {
      next.delivery = 'unknown';
      next.status = 'delivery_unknown';
    }
  } else {
    next.delivery = 'sent';
    next.outOfWindow = false;
    next.latest = task.latest;
    const turnStatus = observed.turnStatus || 'unknown';
    if (turnStatus === 'completed') next.status = 'completed';
    else if (TERMINAL.has(turnStatus)) next.status = turnStatus;
    else if (observed.attention) next.status = 'needs_attention';
    else next.status = 'running';
  }
  next.updatedAt = now;
  delete next.error;
  return { room: next, turnStatus: observed.turnStatus || 'unknown', attention: Boolean(observed.attention) };
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]', '0.0.0.0']);

export function normalizeHiveEndpoint(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) throw new Error('请输入 HTTPS 地址，例如 https://dshgo.oxneu.com。');
  const candidate = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed) ? trimmed : `https://${trimmed}`;
  let url: URL;
  try { url = new URL(candidate); }
  catch { throw new Error('请输入有效的 HTTPS 地址，例如 https://dshgo.oxneu.com。'); }
  const hostname = url.hostname.toLowerCase();
  if (url.protocol !== 'https:') {
    throw new Error('手机蜂巢仅支持 HTTPS 地址，例如 https://dshgo.oxneu.com。');
  }
  if (!hostname || !hostname.includes('.') || LOOPBACK_HOSTS.has(hostname) || hostname.startsWith('127.')) {
    throw new Error('请输入可从手机访问的域名地址（不能填写本机 127.0.0.1 或 localhost）。');
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error('地址不能包含账号密码、查询参数或锚点。');
  }
  const cleanPath = url.pathname.replace(/\/+$/, '');
  if (cleanPath && (cleanPath.includes('..') || cleanPath.includes('//'))) {
    throw new Error('地址路径格式无效。');
  }
  return `${url.origin}${cleanPath}`;
}

function validateToken(raw: string): string {
  const token = raw.trim();
  if (token.length < 32 || token.length > 512 || /\s/.test(token)) {
    throw new Error('Companion token 必须是 32–512 个不含空格的字符。');
  }
  return token;
}

async function readStoredConfig(): Promise<StoredConfig | null> {
  if (Platform.OS === 'web') return null;
  try {
    const raw = await SecureStore.getItemAsync(CONFIG_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as { endpoint?: unknown; token?: unknown };
    if (typeof value.endpoint !== 'string' || typeof value.token !== 'string') return null;
    return { endpoint: normalizeHiveEndpoint(value.endpoint), token: validateToken(value.token) };
  } catch {
    return null;
  }
}

async function writeStoredConfig(config: StoredConfig): Promise<void> {
  if (Platform.OS === 'web') throw new Error('网页预览不支持直接连接 Companion，请使用 iOS 应用。');
  await SecureStore.setItemAsync(CONFIG_KEY, JSON.stringify(config));
}

export async function readHiveConfig(): Promise<{ endpoint: string; tokenStored: boolean }> {
  const config = await readStoredConfig();
  return { endpoint: config?.endpoint || '', tokenStored: Boolean(config?.token) };
}

export async function disconnectHive(): Promise<void> {
  if (Platform.OS === 'web') return;
  await SecureStore.deleteItemAsync(CONFIG_KEY).catch(() => undefined);
}

async function readRooms(): Promise<HiveRoom[]> {
  try {
    const target = new File(Paths.document, ROOMS_FILE);
    if (!target.exists) return [];
    const rows = JSON.parse(await target.text());
    return Array.isArray(rows) ? rows.filter((row): row is HiveRoom => Boolean(row && typeof row.id === 'string')) : [];
  } catch {
    return [];
  }
}

async function writeRooms(rows: HiveRoom[]): Promise<void> {
  const destination = new File(Paths.document, ROOMS_FILE);
  const temporary = new File(Paths.document, `${ROOMS_FILE}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}.tmp`);
  await temporary.write(JSON.stringify(rows.slice(-100)));
  await temporary.move(destination, { overwrite: true });
}

/** Serialize disk mutations and re-read latest rows so concurrent refresh/create never clobber each other. */
let roomMutationQueue: Promise<unknown> = Promise.resolve();
async function mutateRooms<T>(updater: (rows: HiveRoom[]) => { rows: HiveRoom[]; result: T }): Promise<T> {
  const run = async (): Promise<T> => {
    const latest = await readRooms();
    const { rows, result } = updater(latest);
    await writeRooms(rows);
    return result;
  };
  const next = roomMutationQueue.then(run, run);
  roomMutationQueue = next.catch(() => undefined);
  return next;
}

async function request<T>(config: StoredConfig, pathname: string, init: RequestInit = {}, timeout = 15000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(`${config.endpoint}${pathname}`, {
      ...init,
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${config.token}`,
        ...(init.headers || {}),
      },
    });
    const raw = await response.text();
    if (raw.length > MAX_RESPONSE) throw new Error('Companion 返回内容过大。');
    if (!response.ok) {
      let message: unknown;
      let errCode: string | undefined;
      let errReason: string | undefined;
      let errCanFork: boolean | undefined;
      try {
        const parsed = raw ? JSON.parse(raw) : {};
        const errObj = (parsed as { error?: { message?: unknown; code?: unknown; reason?: unknown; canFork?: unknown } })?.error;
        message = errObj?.message;
        if (typeof errObj?.code === 'string' && errObj.code.trim()) errCode = errObj.code.trim();
        if (typeof errObj?.reason === 'string' && errObj.reason.trim()) errReason = errObj.reason.trim();
        if (typeof errObj?.canFork === 'boolean') errCanFork = errObj.canFork;
      } catch {
        message = undefined;
      }
      if (typeof message === 'string' && message.trim()) {
        throw new HiveHttpError(message.slice(0, 300), response.status, { code: errCode, reason: errReason, canFork: errCanFork });
      }
      if (response.status === 530) {
        throw new HiveHttpError(
          'Cloudflare 隧道已断开（HTTP 530），请检查电脑端 cloudflared 隧道与 Companion 服务是否正在运行。',
          response.status,
        );
      }
      if (response.status === 502 || response.status === 503 || response.status === 504) {
        throw new HiveHttpError(
          `电脑端 Companion 服务暂不可达（HTTP ${response.status}），请确认 Companion 与网络隧道已启动。`,
          response.status,
        );
      }
      throw new HiveHttpError(`Companion 返回 HTTP ${response.status}。`, response.status);
    }
    let body: unknown = {};
    try { body = raw ? JSON.parse(raw) : {}; } catch { throw new Error('Companion 返回了无法读取的内容。'); }
    return body as T;
  } catch (error) {
    if ((error as Error)?.name === 'AbortError') throw new Error('Companion 响应超时，请检查网络隧道和电脑端服务。');
    if (error instanceof TypeError) throw new Error('无法连接 Companion，请检查域名、隧道和电脑端服务。');
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function requireConfig(): Promise<StoredConfig> {
  const config = await readStoredConfig();
  if (!config) throw new Error('请先配置 Companion 地址和 token。');
  return config;
}

export async function connectHive(input: { endpoint: string; token?: string }): Promise<HiveStatus> {
  const endpoint = normalizeHiveEndpoint(input.endpoint);
  const previous = await readStoredConfig();
  const token = input.token?.trim() ? validateToken(input.token) : previous?.token;
  if (!token) throw new Error('请输入 Companion token。');
  await writeStoredConfig({ endpoint, token });
  try {
    const result = await request<{ state?: unknown }>({ endpoint, token }, '/status');
    return { ok: true, connected: true, credentialStored: true, state: typeof result.state === 'string' ? result.state : 'connected', endpoint };
  } catch (error) {
    return { ok: false, connected: false, credentialStored: true, state: 'unavailable', endpoint, error: errorText(error, 'Companion 不可用。') };
  }
}

export async function hiveStatus(): Promise<HiveStatus> {
  const config = await readStoredConfig();
  if (!config) return { ok: true, connected: false, credentialStored: false, state: 'not_configured', endpoint: '' };
  try {
    const result = await request<{ state?: unknown }>(config, '/status');
    return { ok: true, connected: true, credentialStored: true, state: typeof result.state === 'string' ? result.state : 'connected', endpoint: config.endpoint };
  } catch (error) {
    return { ok: false, connected: false, credentialStored: true, state: 'unavailable', endpoint: config.endpoint, error: errorText(error, 'Companion 不可用。') };
  }
}

export async function listHiveThreads(cursor?: string): Promise<{ threads: HiveThread[]; nextCursor: string | null }> {
  const config = await requireConfig();
  const result = cursor
    ? await request<{ threads?: unknown; nextCursor?: unknown }>(config, '/threads', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cursor }),
    })
    : await request<{ threads?: unknown; nextCursor?: unknown }>(config, '/threads');
  const threads = Array.isArray(result.threads) ? result.threads.flatMap((row): HiveThread[] => {
    if (!row || typeof row !== 'object' || typeof (row as { id?: unknown }).id !== 'string' ||
        !THREAD_ID.test((row as { id: string }).id)) return [];
    const item = row as { id: string; title?: unknown; updatedAt?: unknown; status?: unknown; cwd?: unknown; projectId?: unknown; running?: unknown; doing?: unknown };
    const status = typeof item.status === 'string' ? item.status :
      item.status && typeof item.status === 'object' && typeof (item.status as { type?: unknown }).type === 'string'
        ? (item.status as { type: string }).type : 'unknown';
    const running = item.running === true || status === 'active';
    const doing = typeof item.doing === 'string' && item.doing.trim() ? item.doing.trim() : undefined;
    return [{ id: item.id, title: typeof item.title === 'string' && item.title.trim() ? item.title.trim() : item.id,
      updatedAt: Number(item.updatedAt) || 0, status, cwd: typeof item.cwd === 'string' ? item.cwd : '',
      projectId: typeof item.projectId === 'string' ? item.projectId : '', agentId: 'codex', readOnly: false,
      ...(running ? { running: true } : {}),
      ...(doing ? { doing } : {}) }];
  }).slice(0, 100) : [];
  return { threads, nextCursor: typeof result.nextCursor === 'string' ? result.nextCursor : null };
}

export async function readDirectHiveMessages(threadId: string, includeDetails = true): Promise<CodexMessagesResponse> {
  if (!THREAD_ID.test(threadId)) throw new Error('请选择有效的 Codex 会话。');
  const config = await requireConfig();
  if (!includeDetails) {
    return request<CodexMessagesResponse>(config, '/messages', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ threadId }),
    });
  }
  try {
    return await request<CodexMessagesResponse>(config, '/messages', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ threadId, includeDetails: true }),
    });
  } catch (err) {
    if (err instanceof HiveHttpError && err.status === 400) {
      return request<CodexMessagesResponse>(config, '/messages', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ threadId }),
      });
    }
    throw err;
  }
}

export async function sendDirectHiveMessage(threadId: string, prompt: string, allowFork?: boolean): Promise<{ status: string; reply?: string; sessionId?: string; jobId?: string; doing?: string; liveText?: string }> {
  if (!THREAD_ID.test(threadId)) throw new Error('请选择有效的 Codex 会话。');
  const clean = prompt.trim();
  if (!clean || clean.length > MAX_PROMPT) throw new Error('请输入不超过 8,000 字符的消息。');
  const config = await requireConfig();
  return request<{ status: string; reply?: string; sessionId?: string; jobId?: string; doing?: string; liveText?: string }>(config, '/send', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ threadId, prompt: clean, ...(allowFork === true ? { allowFork: true } : {}) }),
  }, 60000);
}

export async function listDirectHiveAgents(forceRefresh = false): Promise<HostAgentsResponse> {
  const config = await requireConfig();
  return request<HostAgentsResponse>(config, forceRefresh ? '/agents?refresh=1' : '/agents');
}

export async function listDirectHiveRunning(): Promise<HiveRunningResponse> {
  const config = await requireConfig();
  return request<HiveRunningResponse>(config, '/hive/running');
}

export async function listDirectAgentThreads(agent: string): Promise<{ agent: string; hostName: string; readOnly: boolean; threads: CodexChat[] }> {
  const config = await requireConfig();
  return request(config, '/agent/threads', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ agent }),
  });
}

export async function readDirectAgentMessages(agent: string, threadId: string): Promise<CodexMessagesResponse> {
  if (!THREAD_ID.test(threadId)) throw new Error('请选择有效的会话。');
  const config = await requireConfig();
  return request<CodexMessagesResponse>(config, '/agent/messages', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ agent, threadId }),
  });
}

export async function deleteDirectAgentThread(agent: string, threadId: string): Promise<{ deleted: boolean; removedCount?: number }> {
  if (!THREAD_ID.test(threadId)) throw new Error('请选择有效的会话。');
  const config = await requireConfig();
  return request<{ deleted: boolean; removedCount?: number }>(config, '/agent/delete', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ agent, threadId }),
  });
}

export async function readCustomHiveWorkspaces(): Promise<HiveWorkspace[]> {
  try {
    const target = new File(Paths.document, WORKSPACES_FILE);
    if (!target.exists) return [];
    const rows = JSON.parse(await target.text());
    return Array.isArray(rows)
      ? rows.filter((row): row is HiveWorkspace => Boolean(row && typeof row.path === 'string' && row.path.trim()))
      : [];
  } catch {
    return [];
  }
}

export async function saveCustomHiveWorkspaces(rows: HiveWorkspace[]): Promise<void> {
  try {
    const destination = new File(Paths.document, WORKSPACES_FILE);
    const temporary = new File(Paths.document, `${WORKSPACES_FILE}.${Date.now()}.tmp`);
    await temporary.write(JSON.stringify(rows.slice(0, 40)));
    await temporary.move(destination, { overwrite: true });
  } catch {
    // Ignore storage write errors on web preview.
  }
}

export async function uploadDirectHiveFile(input: {
  name: string;
  mimeType: string;
  base64: string;
}): Promise<{ ok: boolean; name: string; mime: string; path: string; size: number }> {
  const config = await requireConfig();
  return request(config, '/hive/upload', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  }, 60000);
}

export async function listDirectHiveFiles(input: { cwd: string; relPath?: string }): Promise<{ cwd: string; relPath: string; parentRelPath: string; entries: HiveWorkspaceEntry[] }> {
  const config = await requireConfig();
  return request(config, '/hive/files/list', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
}

export async function readDirectHiveFile(input: { cwd: string; relPath: string }): Promise<HiveFileReadResult> {
  const config = await requireConfig();
  return request(config, '/hive/files/read', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
}

export async function revertDirectHiveFile(input: { cwd: string; relPath: string }): Promise<{ ok: boolean; cwd: string; relPath: string }> {
  const config = await requireConfig();
  return request(config, '/hive/files/revert', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
}

export function joinHiveEndpoint(endpoint: string, pathname: string): string {
  const base = String(endpoint || '').trim().replace(/\/+$/, '');
  const suffix = String(pathname || '').trim();
  if (!suffix) return base;
  return `${base}${suffix.startsWith('/') ? suffix : `/${suffix}`}`;
}

export async function issueDirectWorkspaceFileTicket(input: {
  cwd: string;
  relPath: string;
}): Promise<HiveArtifactTicketResponse> {
  const config = await requireConfig();
  const res = await request<Omit<HiveArtifactTicketResponse, 'downloadUrl'>>(config, '/hive/files/ticket', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  return {
    ...res,
    downloadUrl: joinHiveEndpoint(config.endpoint, res.path),
  };
}

export async function listDirectHiveArtifacts(): Promise<HiveArtifactsListResponse> {
  const config = await requireConfig();
  return request(config, '/hive/artifacts');
}

export async function publishDirectHiveArtifact(input: {
  source?: 'github' | 'workspace' | 'local';
  cwd?: string;
  relPath?: string;
  filePath?: string;
  repo?: string;
  runId?: string | number;
  artifactId?: string | number;
  project?: string;
  agentId?: string;
  note?: string;
  deliver?: boolean;
  force?: boolean;
}): Promise<{ skipped: boolean; reason?: string; item?: HiveArtifactItem }> {
  const config = await requireConfig();
  return request(config, '/hive/artifacts/publish', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  }, 180000);
}

export async function listDirectGithubRuns(input: {
  cwd?: string;
  repo?: string;
  limit?: number;
}): Promise<{ repo: string; runs: HiveGithubRunSummary[] }> {
  const config = await requireConfig();
  return request(config, '/hive/artifacts/github-runs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  }, 30000);
}

export async function issueDirectHiveArtifactTicket(artifactId: string): Promise<HiveArtifactTicketResponse> {
  const config = await requireConfig();
  const res = await request<Omit<HiveArtifactTicketResponse, 'downloadUrl'>>(config, '/hive/artifacts/ticket', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ artifactId }),
  });
  return {
    ...res,
    downloadUrl: joinHiveEndpoint(config.endpoint, res.path),
  };
}

export async function markDirectHiveArtifactUsed(
  artifactId: string,
  deleteHostCopy = false,
  deferDeleteMs = 0,
): Promise<{ ok: boolean; deleted: boolean; scheduledDelete?: boolean; stagingBytes?: number }> {
  const config = await requireConfig();
  return request(config, '/hive/artifacts/mark-used', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      artifactId,
      deleteHostCopy,
      ...(deferDeleteMs > 0 ? { deferDeleteMs } : {}),
    }),
  });
}

export async function deleteDirectHiveArtifact(input: {
  artifactId?: string;
  clearAll?: boolean;
  clearUsedOnly?: boolean;
}): Promise<{ ok: boolean; removedCount: number; stagingBytes: number }> {
  const config = await requireConfig();
  return request(config, '/hive/artifacts/delete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
}

export async function setDirectHiveArtifactPolicy(
  projectKey: string,
  policy: HiveArtifactDeliveryPolicy,
): Promise<{ projectKey: string; policy: HiveArtifactDeliveryPolicy; policies: Record<string, HiveArtifactDeliveryPolicy> }> {
  const config = await requireConfig();
  return request(config, '/hive/artifacts/policy', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ projectKey, policy }),
  });
}

export async function sendDirectAgentMessage(input: {
  agent: string;
  threadId?: string;
  prompt: string;
  model?: string;
  cwd?: string;
  permissionMode?: HivePermissionMode;
  reasoningEffort?: HiveReasoningEffort | '';
  attachments?: Array<{ name: string; mime?: string; path: string }>;
  allowFork?: boolean;
}): Promise<{ status: string; reply?: string; sessionId?: string; conversationId?: string; jobId?: string; doing?: string; liveText?: string }> {
  const clean = input.prompt.trim();
  const hasAtt = Boolean(input.attachments?.length);
  if ((!clean && !hasAtt) || clean.length > MAX_PROMPT) throw new Error('请输入不超过 8,000 字符的消息。');
  const config = await requireConfig();
  return request(config, '/agent/send', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      agent: input.agent,
      prompt: clean,
      ...(input.threadId ? { threadId: input.threadId } : {}),
      ...(input.model && input.model !== 'default' ? { model: input.model } : {}),
      ...(input.cwd ? { cwd: input.cwd } : {}),
      ...(input.permissionMode && input.permissionMode !== 'default' ? { permissionMode: input.permissionMode } : {}),
      ...(input.reasoningEffort ? { reasoningEffort: input.reasoningEffort } : {}),
      ...(hasAtt ? { attachments: input.attachments } : {}),
      ...(input.allowFork === true ? { allowFork: true } : {}),
    }),
  }, 60000);
}

export async function pollDirectAgentJob(jobId: string): Promise<{
  jobId: string;
  status: 'running' | 'done' | 'error' | 'aborted';
  doing?: string;
  liveText?: string;
  reply?: string;
  sessionId?: string;
  conversationId?: string;
  error?: string;
  code?: string;
  reason?: string;
  canFork?: boolean;
}> {
  const config = await requireConfig();
  return request(config, '/agent/job', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jobId }),
  }, 20000);
}

export async function stopDirectAgentJob(input: {
  jobId?: string;
  agent?: string;
  threadId?: string;
}): Promise<{ ok: boolean; stopped: boolean; stoppedJobIds?: string[]; status?: string }> {
  const config = await requireConfig();
  return request(config, '/agent/stop', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...(input.jobId ? { jobId: input.jobId } : {}),
      ...(input.agent ? { agent: input.agent } : {}),
      ...(input.threadId ? { threadId: input.threadId } : {}),
    }),
  }, 15000);
}

export async function listDirectHiveWorkspaces(): Promise<{ hostName: string; homeDir?: string; workspaces: HiveWorkspace[] }> {
  const config = await requireConfig();
  return request(config, '/hive/workspaces');
}

export async function browseDirectHiveWorkspaces(dirPath = ''): Promise<{
  hostName: string;
  currentPath: string;
  parentPath: string;
  entries: Array<{ name: string; path: string }>;
}> {
  const config = await requireConfig();
  return request(config, '/hive/workspaces', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'browse', path: dirPath }),
  });
}

export async function addDirectHiveWorkspace(input: { path: string; name?: string }): Promise<{
  hostName: string;
  workspace: HiveWorkspace;
  workspaces: HiveWorkspace[];
}> {
  const config = await requireConfig();
  return request(config, '/hive/workspaces', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'add', path: input.path, ...(input.name ? { name: input.name } : {}) }),
  });
}

export async function removeDirectHiveWorkspace(dirPath: string): Promise<{
  hostName: string;
  removed: boolean;
  workspaces: HiveWorkspace[];
}> {
  const config = await requireConfig();
  return request(config, '/hive/workspaces', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'remove', path: dirPath }),
  });
}

export async function listDirectDesktopHiveRooms(): Promise<{ hostName: string; rooms: DesktopHiveRoomSummary[] }> {
  const config = await requireConfig();
  return request(config, '/hive/rooms');
}

export async function createDirectDesktopHiveRoom(input: CreateDesktopHiveRoomInput): Promise<{ room: DesktopHiveRoom }> {
  const config = await requireConfig();
  return request(config, '/hive/rooms', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
  });
}

export async function getDirectDesktopHiveRoom(roomId: string): Promise<{ room: DesktopHiveRoom }> {
  const config = await requireConfig();
  return request(config, '/hive/room/get', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ roomId }),
  });
}

export async function sayDirectDesktopHiveRoom(
  roomId: string,
  text: string,
  toSeatIds?: string[],
  attachments?: Array<{ name: string; mime?: string; path: string }>,
): Promise<{ room: DesktopHiveRoom }> {
  const config = await requireConfig();
  return request(config, '/hive/room/say', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      roomId,
      text,
      ...(toSeatIds?.length ? { toSeatIds } : {}),
      ...(attachments?.length ? { attachments } : {}),
    }),
  });
}

export async function addTaskDirectDesktopHiveRoom(roomId: string, title: string, assigneeSeatId?: string, details?: string): Promise<{ room: DesktopHiveRoom }> {
  const config = await requireConfig();
  return request(config, '/hive/room/task', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ roomId, title, ...(assigneeSeatId ? { assigneeSeatId } : {}), ...(details ? { details } : {}) }),
  });
}

export async function stopDirectDesktopHiveRoom(roomId: string): Promise<{ room: DesktopHiveRoom }> {
  const config = await requireConfig();
  return request(config, '/hive/room/stop', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ roomId }),
  });
}

export async function updateDirectDesktopHiveSeat(input: {
  roomId: string;
  seatId: string;
  action: 'mode' | 'model' | 'effort' | 'workspace' | 'add' | 'rebind' | 'swap' | 'remove' | 'rename';
  permissionMode?: HivePermissionMode;
  reasoningEffort?: HiveReasoningEffort | '';
  workspaceCwd?: string;
  useWorktree?: boolean;
  reset?: boolean;
  agentId?: string;
  label?: string;
  model?: string;
}): Promise<{ room: DesktopHiveRoom }> {
  const config = await requireConfig();
  return request(config, '/hive/room/seat', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
  });
}

export async function taskActionDirectDesktopHiveRoom(input: {
  roomId: string;
  taskId: string;
  action: 'reassign' | 'note';
  assigneeSeatId?: string;
  note?: string;
}): Promise<{ room: DesktopHiveRoom }> {
  const config = await requireConfig();
  return request(config, '/hive/room/task-action', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
  });
}

export async function answerAskDirectDesktopHiveRoom(input: {
  roomId: string;
  askId?: string;
  decision: 'allow' | 'allow_room' | 'deny' | 'answer' | 'allow_all';
  text?: string;
}): Promise<{ room: DesktopHiveRoom }> {
  const config = await requireConfig();
  return request(config, '/hive/room/ask', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
  });
}

export async function runDirectSecondLook(input: {
  selfAgent: string;
  reviewers: string[];
  contextSummary: string;
  focus?: string;
  cwd?: string;
}): Promise<SecondLookResult> {
  const config = await requireConfig();
  return request(config, '/agent/second-look', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
  }, 185000);
}

export async function deleteDirectDesktopHiveRoom(roomId: string): Promise<{ deleted: boolean }> {
  const config = await requireConfig();
  return request(config, '/hive/room/delete', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ roomId }),
  });
}

export async function listHiveRooms(): Promise<HiveRoom[]> {
  return (await readRooms()).sort((left, right) => right.updatedAt - left.updatedAt);
}

async function readObserved(config: StoredConfig, threadId: string, marker?: string): Promise<Observed> {
  const result = await request<{ observed?: Observed }>(config, '/read', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ threadId, ...(marker ? { marker } : {}) }),
  });
  if (!result.observed || result.observed.threadId !== threadId) throw new Error('Codex 未确认所选会话。');
  return result.observed;
}

export function markedAnswer(entries: NonNullable<Observed['items']>, marker: string): { delivered: boolean; latest: string | null } {
  const markerIndex = entries.findIndex(item => item.type === 'userMessage' && typeof item.text === 'string' && item.text.includes(marker));
  if (markerIndex < 0) return { delivered: false, latest: null };
  const taskItems: NonNullable<Observed['items']> = [];
  for (const item of entries.slice(markerIndex + 1)) {
    if (item.type === 'userMessage') break;
    taskItems.push(item);
  }
  const answer = [...taskItems].reverse().find(item => item.type === 'agentMessage' && item.phase === 'final_answer' && typeof item.text === 'string')
    || [...taskItems].reverse().find(item => item.type === 'agentMessage' && typeof item.text === 'string');
  return { delivered: true, latest: answer?.text ? answer.text.slice(0, 20000) : null };
}

function taskId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

export async function createHiveTask(input: { threadId: string; threadTitle?: string; goal: string }): Promise<{ room: HiveRoom; deliveryUnknown: boolean }> {
  if (!THREAD_ID.test(input.threadId)) throw new Error('请选择有效的 Codex 会话。');
  const goal = input.goal.trim();
  const id = taskId();
  const prompt = `[hive-task:${id}]\n${goal}`;
  if (!goal || prompt.length > MAX_PROMPT) {
    throw new Error(`请输入不超过 ${MAX_HIVE_GOAL} 字符的任务目标。`);
  }
  const config = await requireConfig();
  const observed = await readObserved(config, input.threadId);
  const now = Date.now();
  const room: HiveRoom = {
    id,
    name: input.threadTitle?.trim() || 'Codex 任务',
    agent: 'codex',
    threadId: input.threadId,
    threadTitle: observed.title || input.threadTitle?.trim() || input.threadId,
    goal,
    status: 'sending',
    delivery: 'pending',
    createdAt: now,
    updatedAt: now,
  };
  await mutateRooms(rows => ({ rows: [...rows.filter(item => item.id !== room.id), room], result: room }));
  try {
    const result = await request<{ status?: unknown }>(config, '/send', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ threadId: input.threadId, prompt }),
    });
    const sent = result.status === 'sent';
    const updated = await mutateRooms(rows => {
      const existing = rows.find(item => item.id === room.id) || room;
      const next: HiveRoom = {
        ...existing,
        delivery: sent ? 'sent' : 'unknown',
        status: sent ? 'running' : 'delivery_unknown',
        updatedAt: Date.now(),
      };
      return {
        rows: rows.some(item => item.id === next.id) ? rows.map(item => item.id === next.id ? next : item) : [...rows, next],
        result: next,
      };
    });
    return { room: updated, deliveryUnknown: !sent };
  } catch (error) {
    const classified = classifySendError(error);
    const updated = await mutateRooms(rows => {
      const existing = rows.find(item => item.id === room.id) || room;
      const next: HiveRoom = {
        ...existing,
        delivery: classified.delivery,
        status: classified.status,
        error: classified.message,
        updatedAt: Date.now(),
      };
      return {
        rows: rows.some(item => item.id === next.id) ? rows.map(item => item.id === next.id ? next : item) : [...rows, next],
        result: next,
      };
    });
    return { room: updated, deliveryUnknown: classified.deliveryUnknown };
  }
}

export async function refreshHiveRoom(roomId: string): Promise<{ room: HiveRoom; turnStatus: string; attention: boolean }> {
  const initial = (await readRooms()).find(item => item.id === roomId);
  if (!initial) throw new Error('找不到该蜂巢任务。');
  const marker = `[hive-task:${initial.id}]`;
  const observed = await readObserved(await requireConfig(), initial.threadId, marker);
  return mutateRooms(rows => {
    const current = rows.find(item => item.id === roomId) || initial;
    const reconciled = reconcileHiveRoom(current, observed, marker, Date.now());
    const nextRows = rows.some(item => item.id === roomId)
      ? rows.map(item => item.id === roomId ? reconciled.room : item)
      : [...rows, reconciled.room];
    return { rows: nextRows, result: reconciled };
  });
}
