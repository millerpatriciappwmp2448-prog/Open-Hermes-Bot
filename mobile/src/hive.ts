import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { File, Paths } from 'expo-file-system';

const CONFIG_KEY = 'hermes.hive.companion';
const ROOMS_FILE = 'hermes-hive-rooms-v1.json';
const THREAD_ID = /^[a-zA-Z0-9_-]{1,160}$/;
const MAX_PROMPT = 8000;
const MAX_RESPONSE = 1024 * 1024;
const TERMINAL = new Set(['completed', 'failed', 'interrupted', 'cancelled']);

export type HiveThread = {
  id: string;
  title: string;
  updatedAt: number;
  status: string;
  cwd: string;
  projectId: string;
};

export type HiveRoom = {
  id: string;
  name: string;
  agent: 'codex';
  threadId: string;
  threadTitle: string;
  goal: string;
  status: string;
  delivery: 'pending' | 'sent' | 'unknown';
  createdAt: number;
  updatedAt: number;
  latest?: string | null;
  error?: string;
};

export type HiveStatus = {
  ok: boolean;
  connected: boolean;
  credentialStored: boolean;
  state: string;
  endpoint: string;
  error?: string;
};

type StoredConfig = { endpoint: string; token: string };
type Observed = {
  threadId?: string;
  title?: string;
  turnStatus?: string;
  attention?: boolean;
  items?: { type?: string; text?: string; phase?: string }[];
};

function errorText(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message.slice(0, 300) : fallback;
}

export function normalizeHiveEndpoint(raw: string): string {
  let url: URL;
  try { url = new URL(raw.trim()); }
  catch { throw new Error('请输入 Tailscale HTTPS 地址，例如 https://电脑名.你的尾网.ts.net。'); }
  const hostname = url.hostname.toLowerCase();
  if (url.protocol !== 'https:' || !hostname.endsWith('.ts.net') || url.username || url.password ||
      url.search || url.hash || url.pathname !== '/') {
    throw new Error('手机蜂巢只接受 Tailscale 的 https://…ts.net 根地址。');
  }
  return url.origin;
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
  const temporary = new File(Paths.document, `${ROOMS_FILE}.${Date.now()}.tmp`);
  await temporary.write(JSON.stringify(rows.slice(-100)));
  await temporary.move(destination, { overwrite: true });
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
    let body: unknown = {};
    try { body = raw ? JSON.parse(raw) : {}; } catch { throw new Error('Companion 返回了无法读取的内容。'); }
    if (!response.ok) {
      const message = (body as { error?: { message?: unknown } })?.error?.message;
      throw new Error(typeof message === 'string' ? message.slice(0, 300) : `Companion 返回 HTTP ${response.status}。`);
    }
    return body as T;
  } catch (error) {
    if ((error as Error)?.name === 'AbortError') throw new Error('Companion 响应超时，请检查 Tailscale 和电脑端服务。');
    if (error instanceof TypeError) throw new Error('无法连接 Companion，请检查 Tailscale 和地址。');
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
    const item = row as { id: string; title?: unknown; updatedAt?: unknown; status?: unknown; cwd?: unknown; projectId?: unknown };
    const status = typeof item.status === 'string' ? item.status :
      item.status && typeof item.status === 'object' && typeof (item.status as { type?: unknown }).type === 'string'
        ? (item.status as { type: string }).type : 'unknown';
    return [{ id: item.id, title: typeof item.title === 'string' && item.title.trim() ? item.title.trim() : item.id,
      updatedAt: Number(item.updatedAt) || 0, status, cwd: typeof item.cwd === 'string' ? item.cwd : '',
      projectId: typeof item.projectId === 'string' ? item.projectId : '' }];
  }).slice(0, 100) : [];
  return { threads, nextCursor: typeof result.nextCursor === 'string' ? result.nextCursor : null };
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
  if (!goal || goal.length > MAX_PROMPT) throw new Error('请输入不超过 8,000 字符的任务目标。');
  const config = await requireConfig();
  const observed = await readObserved(config, input.threadId);
  const now = Date.now();
  const room: HiveRoom = { id: taskId(), name: input.threadTitle?.trim() || 'Codex 任务', agent: 'codex', threadId: input.threadId,
    threadTitle: observed.title || input.threadTitle?.trim() || input.threadId, goal, status: 'sending', delivery: 'pending', createdAt: now, updatedAt: now };
  const rows = await readRooms();
  await writeRooms([...rows, room]);
  try {
    const result = await request<{ status?: unknown }>(config, '/send', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ threadId: input.threadId, prompt: `[hive-task:${room.id}]\n${goal}` }),
    });
    const updatedRows = await readRooms();
    const current = updatedRows.find(item => item.id === room.id) || room;
    const sent = result.status === 'sent';
    current.delivery = sent ? 'sent' : 'unknown'; current.status = sent ? 'running' : 'delivery_unknown'; current.updatedAt = Date.now();
    await writeRooms(updatedRows.map(item => item.id === current.id ? current : item));
    return { room: current, deliveryUnknown: !sent };
  } catch (error) {
    const updatedRows = await readRooms();
    const current = updatedRows.find(item => item.id === room.id) || room;
    current.delivery = 'unknown'; current.status = 'delivery_unknown'; current.error = errorText(error, '任务送达状态未知。'); current.updatedAt = Date.now();
    await writeRooms(updatedRows.map(item => item.id === current.id ? current : item));
    return { room: current, deliveryUnknown: true };
  }
}

export async function refreshHiveRoom(roomId: string): Promise<{ room: HiveRoom; turnStatus: string; attention: boolean }> {
  const rows = await readRooms();
  const room = rows.find(item => item.id === roomId);
  if (!room) throw new Error('找不到该蜂巢任务。');
  const marker = `[hive-task:${room.id}]`;
  const observed = await readObserved(await requireConfig(), room.threadId, marker);
  const items = observed.items || [];
  const task = markedAnswer(items, marker);
  if (!task.delivered) {
    room.delivery = 'unknown'; room.status = 'delivery_unknown';
  } else {
    room.latest = task.latest;
    const turnStatus = observed.turnStatus || 'unknown';
    if (turnStatus === 'completed') room.status = 'completed';
    else if (TERMINAL.has(turnStatus)) room.status = turnStatus;
    else if (observed.attention) room.status = 'needs_attention';
    else room.status = room.delivery === 'sent' ? 'running' : 'delivery_unknown';
  }
  room.updatedAt = Date.now(); delete room.error;
  await writeRooms(rows);
  return { room, turnStatus: observed.turnStatus || 'unknown', attention: Boolean(observed.attention) };
}
