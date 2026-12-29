import { t } from './i18n';
import type { Attachment, Message } from './data';
import { parseTodos, type TodoItem } from './taskDock';
import type {
  CodexSidebar,
  CodexSupervisorStatus,
  CodexWatchSpec,
  CodexChat,
  CodexMessagesResponse,
  DesktopHiveRoom,
  DesktopHiveRoomSummary,
  HostAgentsResponse,
} from './codexSupervisor';

export type { TodoItem, TodoStatus } from './taskDock';

/** The phone talks to the bridge; Hermes keys and conversations stay on the host. */
export type BridgeHealth = {
  ok: boolean;
  service: string;
  version: string;
  hermes: { ok: boolean; url: string; primaryKey: boolean };
  pairing: { required: boolean; pending: boolean; expiresAt: number };
};

export type BridgeBot = {
  id: string;
  profile: string;
  name: string;
  title: string;
  tag?: string;
  description: string;
  color: string;
  shape: string;
  primary: boolean;
  hasKey: boolean;
  /** The app's block in the bot's SOUL.md: what the bot is for. */
  role?: string;
  capabilities?: string[];
  tagAuto?: boolean;
  createdBy?: string;
  permissions?: { crossSpace?: boolean; manageCreated?: boolean; coordinator?: boolean };
};

export type BridgeSession = {
  bot: string;
  id: string;
  title: string;
  messageCount: number;
  lastActive: number;
  archived: boolean;
  source?: string;
  /** Opened by another agent through message_agent. */
  fromAgent?: boolean;
};

export type BridgeMessage = { id?: string; role: string; content: string; timestamp: number };
export type HistoryPage = { sessions: BridgeSession[]; nextOffset: number | null };
export type TranscriptPage = { messages: BridgeMessage[]; nextOffset: number | null };

export type ServerMonitor = {
  resources: {
    sampledAt: number;
    cpuPercent: number | null;
    memory: { totalBytes: number; usedBytes: number; percent: number } | null;
    disk: { totalBytes: number; usedBytes: number; percent: number } | null;
  };
  gateway: {
    available: boolean;
    error?: 'unsupported' | 'unavailable';
    version?: string | null;
    activeAgents?: number | null;
    usage?: {
      day: string | null;
      requests: number | null;
      messages: number | null;
      tokens: number | null;
      latencyP95Ms: number | null;
    };
  };
};

export type BridgeDevice = {
  id: string;
  name: string;
  createdAt: number;
  lastSeenAt: number;
};

export type BridgeRun = {
  bot: string; sessionId: string; requestId: string; id: string;
  status: string; text: string; tool: string; error: string;
  toolHistory?: { name: string; status: 'running' | 'done' }[];
  longPoll?: boolean;
};

export type BridgeMcpServer = {
  name: string;
  enabled: boolean;
  transport: 'http' | 'stdio';
  target: string;
  url?: string;
  command?: string;
  args?: string[];
  managed?: boolean;
  toolCount?: number | null;
  description?: string;
};

export type BridgeSkill = {
  id: string;
  name: string;
  description: string;
  scope: 'global' | 'profile';
};

export type BridgeToolCatalog = {
  bot: string;
  profile: string;
  mcpServers: BridgeMcpServer[];
  skills: BridgeSkill[];
  toolsets: string[];
};

export type PushRelayConfig = {
  enabled: boolean;
  kind: 'bark' | 'ntfy' | 'webhook';
  url: string;
  token?: string;
  group?: string;
};

export type BridgeGroup = {
  id: string; name: string; lastActive: number;
  members: { bot: string; name: string; sessionId: string; lastActive?: number }[];
};
export type GroupRunRef = { groupId: string; requestId: string; status: string };
export type BridgeGroupRun = GroupRunRef & {
  messages: Message[]; error?: string; failures?: { bot: string; wave: number; status: string }[];
  /** Speakers with a non-silent reply in this round, not in the full history. */
  responded?: string[];
};

export type BridgeModels = {
  current: string;
  currentProvider: string;
  providers: { slug: string; name: string; models: { id: string; name: string }[] }[];
};

/** A failure the bridge already wrote as a sentence, with a code to branch on. */
export class BridgeError extends Error {
  code: string;
  status: number;
  reason?: string;
  canFork?: boolean;

  constructor(message: string, code = 'error', status = 0, meta?: { reason?: string; canFork?: boolean }) {
    super(message);
    this.name = 'BridgeError';
    this.code = code;
    this.status = status;
    this.reason = meta?.reason;
    this.canFork = meta?.canFork;
  }
}

export function normalizeUrl(raw: string): string {
  let url = raw.trim();
  if (!url) return '';
  if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
  return url.replace(/\/+$/, '');
}

// Translate stable bridge codes; keep unknown upstream details available.
const BRIDGE_ERRORS: Readonly<Record<string, string>> = {
  bad_code: '配对码错误或已过期，请在服务器上重新生成。',
  too_many: '尝试次数过多，请等待几分钟后重试。',
  unauthorized: '本机尚未授权或授权已撤销，请重新配对。',
  no_key: '服务器尚未配置此智能体的 API_SERVER_KEY，请在服务器上配置并重启 Hermes。',
  bad_key: '服务器的 API_SERVER_KEY 与 Hermes 网关不匹配，请检查服务器配置。',
  unreachable: '桥接服务无法连接 Hermes，请检查服务器上的 Hermes 网关和 API 服务。',
  no_bot: '找不到该智能体，请刷新服务器数据。',
  no_session: 'Hermes 未返回会话编号，请检查服务器日志。',
  no_device: '找不到该配对设备，请刷新设备列表。',
  no_title: '请输入会话名称。',
  empty_message: '请先输入消息内容。',
  empty: '发送内容为空。',
  too_large: '发送内容过大，请缩小后重试。',
  bad_json: '请求格式错误，请检查应用与桥接服务的版本。',
  bad_length: '请求长度无效，请重试。',
  bad_prefs: '设置格式无效，请重试。',
  not_found: '桥接服务不支持此接口，请检查地址和服务版本。',
  internal: '桥接服务发生内部错误，请查看服务器日志。',
  bad_name: '配置名称格式无效，请使用小写英文字母、数字或连字符。',
  reserved_name: '该名称由 Hermes 保留，请换一个名称。',
  exists: '该智能体已存在，请换一个名称。',
  bad_color: '不支持此颜色，请重新选择。',
  bad_shape: '不支持此外观形状，请重新选择。',
  bad_model: '模型选择无效，请从服务器模型列表重新选择。',
  primary: '主智能体是 Hermes 本身，无法删除。',
  timeout: 'Hermes 回复超时，请稍后重试。',
  silent: 'Hermes 长时间没有返回数据，请检查服务器状态。',
  no_cron: '服务器 Hermes 未启用定时任务，请更新 Hermes 并保持网关与 cron 运行。',
  no_job: '该定时任务已不存在，请刷新。',
  bad_pagination: '无法读取这一页，请刷新重试。',
};

function bridgeErrorMessage(code: string, fallback: string): string {
  if (Object.hasOwn(BRIDGE_ERRORS, code)) return t(BRIDGE_ERRORS[code]);
  if (code === 'hermes_error' || code === 'turn_failed') {
    return t("Hermes 执行失败：{0}", {"0": fallback});
  }
  if (code === 'bad_schedule') return t("定时任务无效：{0}", {"0": fallback});
  return fallback;
}

async function readError(response: Response, fallback: string): Promise<BridgeError> {
  let code = 'error';
  let message = fallback;
  let reason: string | undefined;
  let canFork: boolean | undefined;
  try {
    const body = await response.json();
    if (body?.error?.message) {
      message = String(body.error.message);
      code = String(body.error.code || code);
      if (typeof body.error.reason === 'string' && body.error.reason.trim()) reason = body.error.reason.trim();
      if (typeof body.error.canFork === 'boolean') canFork = body.error.canFork;
    }
  } catch {
    // A proxy, a tailnet error page: the status is all we have.
  }
  return new BridgeError(bridgeErrorMessage(code, message), code, response.status, { reason, canFork });
}

async function withTimeout<T>(
  run: (signal: AbortSignal) => Promise<T>,
  milliseconds: number,
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), milliseconds);
  try {
    return await run(controller.signal);
  } catch (error) {
    if ((error as Error)?.name === 'AbortError') {
      throw new BridgeError(
        t("连接超时，请检查 Tailscale 和服务器是否正常运行。"),
        'timeout',
      );
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/** The public probe, before any token exists. */
export function bridgeHealth(baseUrl: string): Promise<BridgeHealth> {
  const root = normalizeUrl(baseUrl);
  return withTimeout(async (signal) => {
    let response: Response;
    try {
      response = await fetch(`${root}/v1/health`, { signal, headers: { Accept: 'application/json' } });
    } catch {
      throw new BridgeError(
        t("该地址无响应，请确认手机与服务器位于同一 Tailscale 网络，且桥接服务已启动。"),
        'unreachable',
      );
    }
    if (!response.ok) throw await readError(response, t("桥接服务返回 HTTP {0}", {"0": response.status}));
    return (await response.json()) as BridgeHealth;
  }, 15000);
}

/** The code is worth a token; the token is worth a device. */
export async function bridgePair(
  baseUrl: string,
  code: string,
  deviceName: string,
): Promise<{ token: string; device: BridgeDevice }> {
  const root = normalizeUrl(baseUrl);
  return withTimeout(async (signal) => {
    const response = await fetch(`${root}/v1/pair`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ code: code.trim().toUpperCase(), name: deviceName }),
      signal,
    });
    if (!response.ok) throw await readError(response, t("配对码被拒绝，请在服务器重新生成配对码。"));
    const body = await response.json();
    return { token: String(body.token), device: body.device as BridgeDevice };
  }, 20000);
}

export type TurnHandlers = {
  onDelta?: (text: string) => void;
  onTool?: (tool: string) => void;
  /** The agent's task list changed during the turn. */
  onTodos?: (todos: TodoItem[]) => void;
  onDone?: (text: string) => void;
  onError?: (message: string, code?: string) => void;
};

export type BridgeClient = ReturnType<typeof createBridgeClient>;

export type JobInput = {
  name: string;
  schedule: string;
  prompt: string;
  deliver: string;
  repeat?: number;
};

export type JobAction = 'pause' | 'resume' | 'run';

export type LinkedProvider = 'cue' | 'muse';
export type LinkedAccount = {id: string; provider: LinkedProvider; name: string; connected: number; shape: string; color: string; department?: string};
export type WorkRoom = {id: string; name: string};
export type WorkDetail = {members: {id: string; name: string; available: number}[]; events: {id: number; sender: string; body: string; task: string | null; assignee: string | null; status: string | null; result: string | null}[]};
export type LinkedMessage = {id: number; sender: string; recipient: string; message: string; created: number};
export type NativeRelayAgent = { id: string; provider: 'cue' | 'muse'; name: string; tag?: string; description?: string };
export type NativeRelayRequest = { requestId: string; agentId: string; sender: string; senderId: string; message: string };
export type PhoneGroupMeta = { id: string; name: string; members: string[] };
export type PhoneGroupPost = {
  id: string;
  groupId: string;
  groupName: string;
  senderId: string;
  senderName: string;
  message: string;
  createdAt: number;
};

export function createBridgeClient(rawBase: string, token: string) {
  const root = normalizeUrl(rawBase);
  const auth = { Authorization: `Bearer ${token}` };

  async function request<T>(path: string, init: RequestInit = {}, timeout = 30000): Promise<T> {
    const method = (init.method || 'GET').toUpperCase();
    const retryable = method === 'GET' && !path.startsWith('/v1/native-relay/poll');
    const maxAttempts = retryable ? 2 : 1;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      let shouldRetry = false;
      let retryWait = false;
      try {
        return await withTimeout(async (signal) => {
          let response: Response;
          try {
            response = await fetch(`${root}${path}`, {
              ...init,
              signal,
              headers: { Accept: 'application/json', ...auth, ...(init.headers ?? {}) },
            });
          } catch (error) {
            if (error instanceof BridgeError) throw error;
            if ((error as Error)?.name === 'AbortError') {
              if (retryable && !init.signal?.aborted && attempt + 1 < maxAttempts) {
                shouldRetry = true;
                retryWait = false;
              }
              throw error;
            }
            if (attempt + 1 < maxAttempts) {
              shouldRetry = true;
              retryWait = true;
            }
            throw new BridgeError(t("桥接服务未响应。"), 'unreachable');
          }
          if (!response.ok) {
            if ((response.status === 502 || response.status === 503 || response.status === 504) && attempt + 1 < maxAttempts) {
              shouldRetry = true;
              retryWait = true;
            }
            throw await readError(response, t("桥接服务返回 HTTP {0}", {"0": response.status}));
          }
          if (response.status === 204) return {} as T;
          return (await response.json()) as T;
        }, timeout);
      } catch (error) {
        if (shouldRetry && attempt + 1 < maxAttempts) {
          if (retryWait) {
            await new Promise(resolve => setTimeout(resolve, 400));
          }
          continue;
        }
        throw error;
      }
    }
    throw new BridgeError(t("桥接服务未响应。"), 'unreachable');
  }

  const bot = (id: string) => encodeURIComponent(id);
  const session = (id: string) => encodeURIComponent(id);

  return {
    baseUrl: root,
    token,

    health: () => bridgeHealth(root),

    linkedAccounts: {
      rooms: () => request<{rooms: WorkRoom[]}>('/v1/workgroups'),
      room: (id: string) => request<WorkDetail>(`/v1/workgroups/${session(id)}`),
      createRoom: (name: string, members: string[], thread: string, codexThreads: {id: string; title: string}[] = []) => request<{id: string}>('/v1/workgroups', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({name,members,thread,codexThreads})}),
      roomAction: (id: string, op: 'messages'|'tasks'|'sync', body: Record<string,string>) => request<{status?: string}>(`/v1/workgroups/${session(id)}/${op}`, {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)}),
      list: () => request<{accounts: LinkedAccount[]}>('/v1/linked-accounts'),
      create: (provider: LinkedProvider, name: string, shape = 'cercle', color = '#8b5cf6', department = '') => request<{id: string; token: string; schemaUrl?: string}>('/v1/linked-accounts', {
        method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({provider, name, shape, color, department}),
      }),
      updateDepartment: (id: string, department: string) => request<{account: LinkedAccount}>(`/v1/linked-accounts/${session(id)}`, {method: 'PATCH', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({department})}),
      remove: (id: string) => request(`/v1/linked-accounts/${session(id)}`, {method: 'DELETE'}),
      history: (id: string) => request<{messages: LinkedMessage[]}>(`/v1/linked-accounts/${session(id)}/messages`),
      send: (id: string, message: string) => request(`/v1/linked-accounts/${session(id)}/messages`, {
        method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({message}),
      }),
    },

    nativeRelay: {
      register: (deviceId: string, agents: NativeRelayAgent[]) =>
        request<{ agents: NativeRelayAgent[] }>('/v1/native-relay/agents', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ deviceId, agents }),
        }),
      poll: (deviceId: string, waitSec = 20) =>
        request<{ requests: NativeRelayRequest[] }>(
          `/v1/native-relay/poll?deviceId=${encodeURIComponent(deviceId)}&wait=${encodeURIComponent(String(waitSec))}`,
          {},
          Math.max(15000, (waitSec + 12) * 1000),
        ),
      reply: (deviceId: string, requestId: string, payload: { reply?: string; error?: string }) =>
        request<{ status: string }>('/v1/native-relay/reply', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ deviceId, requestId, ...payload }),
        }),
      messageHermes: (senderId: string, senderName: string, agent: string, message: string) =>
        request<{ agent: string; agentName?: string; session: string; reply: string }>(
          '/v1/native-relay/message-hermes',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ senderId, senderName, agent, message }),
          },
          150000,
        ),
    },

    phoneGroups: {
      sync: (groups: PhoneGroupMeta[]) =>
        request<{ groups: PhoneGroupMeta[]; count: number }>('/v1/phone-groups/sync', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ groups }),
        }),
      posts: () =>
        request<{ posts: PhoneGroupPost[] }>('/v1/phone-groups/posts'),
      ack: (ids: string[]) =>
        request<{ acked: number }>('/v1/phone-groups/ack', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ids }),
        }),
    },

    groups: async (pages?: number): Promise<BridgeGroup[]> =>
      (await request<{ groups: BridgeGroup[] }>(pages ? `/v1/groups?pages=${pages}` : '/v1/groups')).groups,
    groupMessages: async (id: string): Promise<Message[]> =>
      (await request<{ messages: Message[] }>(`/v1/groups/${session(id)}/messages`)).messages,
    createGroup: async (input: { name: string; members: string[] }): Promise<BridgeGroup> =>
      (await request<{ group: BridgeGroup }>('/v1/groups', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
      })).group,
    updateGroup: async (id: string, input: { name?: string; members?: string[] }): Promise<BridgeGroup> =>
      (await request<{ group: BridgeGroup }>(`/v1/groups/${session(id)}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
      })).group,
    deleteGroup: (id: string) => request<void>(`/v1/groups/${session(id)}`, { method: 'DELETE' }),
    activeGroupRounds: async (): Promise<GroupRunRef[]> =>
      (await request<{ runs: GroupRunRef[] }>('/v1/active-group-rounds')).runs,
    startGroupRound: async (id: string, requestId: string, message: string): Promise<BridgeGroupRun> =>
      (await request<{ run: BridgeGroupRun }>(`/v1/groups/${session(id)}/rounds/${session(requestId)}`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message }),
      })).run,
    readGroupRound: async (id: string, requestId: string): Promise<BridgeGroupRun> =>
      (await request<{ run: BridgeGroupRun }>(`/v1/groups/${session(id)}/rounds/${session(requestId)}`)).run,
    stopGroupRound: async (id: string, requestId: string): Promise<BridgeGroupRun> =>
      (await request<{ run: BridgeGroupRun }>(`/v1/groups/${session(id)}/rounds/${session(requestId)}/stop`, { method: 'POST' })).run,

    codexStatus: () => request<CodexSupervisorStatus>('/v1/codex/status'),
    ensureCodexAgent: async (): Promise<BridgeBot> =>
      (await request<{ bot: BridgeBot }>('/v1/codex/agent', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).bot,
    codexChats: async (cursor?: string): Promise<CodexSidebar> => request<CodexSidebar>('/v1/codex/threads', cursor
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cursor }) } : {}),
    codexMessages: async (threadId: string, includeDetails = false): Promise<CodexMessagesResponse> => {
      if (!includeDetails) {
        return request(`/v1/codex/messages`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ threadId }) });
      }
      try {
        return await request(`/v1/codex/messages`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ threadId, includeDetails: true }),
        });
      } catch (err) {
        // Older desktop companions reject unknown keys with HTTP 400; fall back gracefully.
        if (err instanceof BridgeError && err.status === 400) {
          return request(`/v1/codex/messages`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ threadId }) });
        }
        throw err;
      }
    },
    codexAgents: (): Promise<HostAgentsResponse> => request<HostAgentsResponse>('/v1/codex/agents'),
    codexHiveRunning: (): Promise<import('./codexSupervisor').HiveRunningResponse> =>
      request<import('./codexSupervisor').HiveRunningResponse>('/v1/codex/hive/running'),
    codexAgentThreads: (agent: string): Promise<{ agent: string; hostName: string; readOnly: boolean; threads: CodexChat[] }> =>
      request('/v1/codex/agent/threads', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ agent }) }),
    codexAgentMessages: (agent: string, threadId: string): Promise<CodexMessagesResponse> =>
      request('/v1/codex/agent/messages', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ agent, threadId }) }),
    codexAgentDelete: (agent: string, threadId: string): Promise<{ deleted: boolean; removedCount?: number }> =>
      request('/v1/codex/agent/delete', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ agent, threadId }) }),
    codexAgentSend: (input: { agent: string; threadId?: string; prompt: string; model?: string; cwd?: string; permissionMode?: import('./codexSupervisor').HivePermissionMode; reasoningEffort?: import('./codexSupervisor').HiveReasoningEffort | ''; attachments?: Array<{ name: string; mime?: string; path: string }>; allowFork?: boolean }): Promise<{ status: string; reply?: string; sessionId?: string; conversationId?: string; jobId?: string; doing?: string; liveText?: string }> =>
      request('/v1/codex/agent/send', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) }, 60000),
    codexHiveUpload: (input: { name: string; mimeType: string; base64: string }): Promise<{ ok: boolean; name: string; mime: string; path: string; size: number }> =>
      request('/v1/codex/hive/upload', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) }, 60000),
    codexHiveFilesList: (input: { cwd: string; relPath?: string }): Promise<{ cwd: string; relPath: string; parentRelPath: string; entries: import('./codexSupervisor').HiveWorkspaceEntry[] }> =>
      request('/v1/codex/hive/files/list', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) }),
    codexHiveFilesRead: (input: { cwd: string; relPath: string }): Promise<import('./codexSupervisor').HiveFileReadResult> =>
      request('/v1/codex/hive/files/read', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) }),
    codexHiveFilesRevert: (input: { cwd: string; relPath: string }): Promise<{ ok: boolean; cwd: string; relPath: string }> =>
      request('/v1/codex/hive/files/revert', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) }),
    codexAgentJob: (jobId: string): Promise<{ jobId: string; status: 'running' | 'done' | 'error' | 'aborted'; doing?: string; liveText?: string; reply?: string; sessionId?: string; conversationId?: string; error?: string; code?: string; reason?: string; canFork?: boolean }> =>
      request('/v1/codex/agent/job', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jobId }) }, 20000),
    codexAgentStop: (input: { jobId?: string; agent?: string; threadId?: string }): Promise<{ ok: boolean; stopped: boolean; stoppedJobIds?: string[]; status?: string }> =>
      request('/v1/codex/agent/stop', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) }, 15000),
    codexHiveRooms: (): Promise<{ hostName: string; rooms: DesktopHiveRoomSummary[] }> =>
      request('/v1/codex/hive/rooms'),
    codexHiveWorkspaces: (): Promise<{ hostName: string; homeDir?: string; workspaces: import('./codexSupervisor').HiveWorkspace[] }> =>
      request('/v1/codex/hive/workspaces'),
    codexHiveWorkspacesAction: (input: { action: 'browse' | 'add' | 'remove'; path?: string; name?: string }): Promise<{
      hostName: string;
      currentPath?: string;
      parentPath?: string;
      entries?: Array<{ name: string; path: string }>;
      workspaces?: import('./codexSupervisor').HiveWorkspace[];
      workspace?: import('./codexSupervisor').HiveWorkspace;
      removed?: boolean;
    }> =>
      request('/v1/codex/hive/workspaces', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) }),
    codexHiveRoomCreate: (input: import('./codexSupervisor').CreateDesktopHiveRoomInput): Promise<{ room: DesktopHiveRoom }> =>
      request('/v1/codex/hive/rooms', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) }),
    codexHiveRoomGet: (roomId: string): Promise<{ room: DesktopHiveRoom }> =>
      request('/v1/codex/hive/room/get', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ roomId }) }),
    codexHiveRoomSay: (roomId: string, text: string, toSeatIds?: string[], attachments?: Array<{ name: string; mime?: string; path: string }>): Promise<{ room: DesktopHiveRoom }> =>
      request('/v1/codex/hive/room/say', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ roomId, text, ...(toSeatIds?.length ? { toSeatIds } : {}), ...(attachments?.length ? { attachments } : {}) }) }),
    codexHiveRoomTask: (roomId: string, title: string, assigneeSeatId?: string, details?: string): Promise<{ room: DesktopHiveRoom }> =>
      request('/v1/codex/hive/room/task', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ roomId, title, ...(assigneeSeatId ? { assigneeSeatId } : {}), ...(details ? { details } : {}) }) }),
    codexHiveRoomStop: (roomId: string): Promise<{ room: DesktopHiveRoom }> =>
      request('/v1/codex/hive/room/stop', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ roomId }) }),
    codexHiveRoomSeat: (input: {
      roomId: string;
      seatId: string;
      action: 'mode' | 'model' | 'effort' | 'workspace' | 'add' | 'rebind' | 'swap' | 'remove' | 'rename';
      permissionMode?: import('./codexSupervisor').HivePermissionMode;
      reasoningEffort?: import('./codexSupervisor').HiveReasoningEffort | '';
      workspaceCwd?: string;
      useWorktree?: boolean;
      reset?: boolean;
      agentId?: string;
      label?: string;
      model?: string;
    }): Promise<{ room: DesktopHiveRoom }> =>
      request('/v1/codex/hive/room/seat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) }),
    codexHiveRoomTaskAction: (input: { roomId: string; taskId: string; action: 'reassign' | 'note'; assigneeSeatId?: string; note?: string }): Promise<{ room: DesktopHiveRoom }> =>
      request('/v1/codex/hive/room/task-action', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) }),
    codexHiveRoomAsk: (input: { roomId: string; askId?: string; decision: 'allow' | 'allow_room' | 'deny' | 'answer' | 'allow_all'; text?: string }): Promise<{ room: DesktopHiveRoom }> =>
      request('/v1/codex/hive/room/ask', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) }),
    codexAgentSecondLook: (input: { selfAgent: string; reviewers: string[]; contextSummary: string; focus?: string; cwd?: string }): Promise<import('./codexSupervisor').SecondLookResult> =>
      request('/v1/codex/agent/second-look', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) }, 195000),
    codexHiveRoomDelete: (roomId: string): Promise<{ deleted: boolean }> =>
      request('/v1/codex/hive/room/delete', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ roomId }) }),
    codexSend: async (threadId: string, prompt: string, allowFork?: boolean): Promise<{ status: string; reply?: string; sessionId?: string; jobId?: string; doing?: string; liveText?: string }> =>
      request(`/v1/codex/send`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ threadId, prompt, ...(allowFork === true ? { allowFork: true } : {}) }) }, 60000),
    startCodexWatch: (spec: CodexWatchSpec) => request<CodexSupervisorStatus>('/v1/codex/watch', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(spec),
    }),
    pauseCodexWatch: () => request<CodexSupervisorStatus>('/v1/codex/pause', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
    }),

    uploadAttachment: async (
      attachment: Attachment,
      callerSignal?: AbortSignal,
    ): Promise<{ name: string; path: string; bytes: number; mime: string }> => {
      const size = attachment.bytes ?? attachment.file?.size;
      if (!attachment.name.trim() || (!attachment.file && !attachment.uri) ||
          (size !== undefined && (!Number.isFinite(size) || size <= 0 || size > 25 * 1024 * 1024))) {
        throw new BridgeError(t("请选择不超过 25 MB 的非空文件。"), 'bad_attachment');
      }
      const controller = new AbortController();
      const abort = () => controller.abort();
      callerSignal?.addEventListener('abort', abort);
      if (callerSignal?.aborted) controller.abort();
      const timer = setTimeout(abort, 120000);
      try {
        // RCTNetworking reads a native file URI into the raw HTTP body.
        // On web, fetch accepts the picker File directly. Neither sends a phone path to Hermes.
        const body = attachment.file ?? ({ uri: attachment.uri } as unknown as BodyInit);
        const response = await fetch(`${root}/v1/attachments?filename=${encodeURIComponent(attachment.name)}`, {
          method: 'POST',
          headers: { ...auth, Accept: 'application/json', 'Content-Type': attachment.mimeType || 'application/octet-stream' },
          body,
          signal: controller.signal,
        });
        if (!response.ok) throw await readError(response, t("附件上传失败，请重试。"));
        const uploaded = await response.json();
        if (typeof uploaded.path !== 'string' || !uploaded.path.startsWith('/') ||
            uploaded.path.includes('\0') || !Number.isFinite(uploaded.bytes) || uploaded.bytes <= 0) {
          throw new BridgeError(t("服务器未返回有效的附件路径。"), 'bad_upload');
        }
        return uploaded;
      } catch (error) {
        if (callerSignal?.aborted) throw new BridgeError(t("已取消上传。"), 'cancelled');
        if (controller.signal.aborted) throw new BridgeError(t("附件上传超时，请重试。"), 'timeout');
        if (error instanceof BridgeError) throw error;
        throw new BridgeError(t("附件上传失败，请检查网络后重试。"), 'unreachable');
      } finally {
        clearTimeout(timer);
        callerSignal?.removeEventListener('abort', abort);
      }
    },

    monitor: (): Promise<ServerMonitor> => request<ServerMonitor>('/v1/monitor', undefined, 12000),

    bots: async (): Promise<BridgeBot[]> => (await request<{ bots: BridgeBot[] }>('/v1/bots')).bots,

    sessions: async (botId?: string): Promise<BridgeSession[]> => {
      const result = await request<{
        sessions: BridgeSession[];
        errors?: { bot: string; code: string; message: string }[];
      }>(`/v1/sessions${botId ? `?bot=${bot(botId)}` : ''}`);
      const error = botId ? result.errors?.find(item => item.bot === botId) : undefined;
      if (error) throw new BridgeError(bridgeErrorMessage(error.code, error.message), error.code);
      return result.sessions;
    },

    history: (botId: string, offset = 0): Promise<HistoryPage> =>
      request<HistoryPage>(`/v1/history?bot=${bot(botId)}&limit=50&offset=${offset}`),

    transcript: (botId: string, sessionId: string, offset = 0): Promise<TranscriptPage> =>
      request<TranscriptPage>(`/v1/sessions/${bot(botId)}/${session(sessionId)}/messages?limit=100&offset=${offset}`),

    messages: async (botId: string, sessionId: string, limit = 200): Promise<BridgeMessage[]> =>
      (
        await request<{ messages: BridgeMessage[] }>(
          `/v1/sessions/${bot(botId)}/${session(sessionId)}/messages?limit=${limit}`,
        )
      ).messages,

    /** The task list Hermes keeps for a session, newest valid one. */
    todos: async (botId: string, sessionId: string): Promise<TodoItem[]> =>
      parseTodos(
        (await request<{ todos: unknown }>(`/v1/sessions/${bot(botId)}/${session(sessionId)}/todos`)).todos,
      ),

    createSession: async (botId: string, title: string): Promise<BridgeSession> =>
      (
        await request<{ session: BridgeSession }>('/v1/sessions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ bot: botId, title }),
        })
      ).session,

    renameSession: (botId: string, sessionId: string, title: string) =>
      request<{ ok: boolean }>(`/v1/sessions/${bot(botId)}/${session(sessionId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title }),
      }),

    deleteSession: (botId: string, sessionId: string) =>
      request<{ ok: boolean }>(`/v1/sessions/${bot(botId)}/${session(sessionId)}`, {
        method: 'DELETE',
      }),

    models: async (botId: string): Promise<BridgeModels> =>
      (await request<{ models: BridgeModels }>(`/v1/models?bot=${bot(botId)}`)).models,

    createBot: async (input: {
      name: string;
      title: string;
      color: string;
      shape: string;
      description?: string;
      tag?: string;
      model?: { model: string; provider: string };
      soul?: boolean;
    }): Promise<BridgeBot> =>
      (
        await request<{ bot: BridgeBot }>('/v1/bots', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(input),
        }, 60000)
      ).bot,

    updateBot: async (
      botId: string,
      patch: Partial<Pick<BridgeBot, 'title' | 'tag' | 'color' | 'shape' | 'description'>> & { soul?: boolean },
    ): Promise<BridgeBot> =>
      (
        await request<{ bot: BridgeBot }>(`/v1/bots/${bot(botId)}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        })
      ).bot,

    deleteBot: (botId: string) =>
      request<{ ok: boolean }>(`/v1/bots/${bot(botId)}`, { method: 'DELETE' }, 45000),

    setPermissions: async (botId: string, values: { crossSpace?: boolean; manageCreated?: boolean; coordinator?: boolean }): Promise<BridgeBot> =>
      (
        await request<{ bot: BridgeBot }>(`/v1/bots/${bot(botId)}/permissions`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(values),
        })
      ).bot,

    autoTag: async (botId: string, onlyIfAuto = false): Promise<BridgeBot> =>
      (
        await request<{ bot: BridgeBot }>(`/v1/bots/${bot(botId)}/tag`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ auto: true, onlyIfAuto }),
        }, 180000)
      ).bot,

    botTools: (botId: string): Promise<BridgeToolCatalog> =>
      request<BridgeToolCatalog>(`/v1/bots/${bot(botId)}/tools`),

    saveBotMcpServer: (
      botId: string,
      name: string,
      spec: { enabled?: boolean; url?: string; command?: string; args?: string[]; description?: string },
    ): Promise<BridgeToolCatalog> =>
      request<BridgeToolCatalog>(`/v1/bots/${bot(botId)}/tools/mcp/${encodeURIComponent(name)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(spec),
      }),

    deleteBotMcpServer: (botId: string, name: string): Promise<BridgeToolCatalog> =>
      request<BridgeToolCatalog>(`/v1/bots/${bot(botId)}/tools/mcp/${encodeURIComponent(name)}`, {
        method: 'DELETE',
      }),

    testPushRelay: (relay: PushRelayConfig, title?: string, body?: string): Promise<{ ok: boolean; status?: number; error?: string }> =>
      request<{ ok: boolean; status?: number; error?: string }>('/v1/push/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ relay, ...(title ? { title } : {}), ...(body ? { body } : {}) }),
      }, 15000),

    /** The raw `{ jobs }` answer; `readSchedules` reads it defensively. */
    jobs: (botId: string): Promise<unknown> => request<unknown>(`/v1/jobs?bot=${bot(botId)}`),

    createJob: async (botId: string, input: JobInput): Promise<unknown> =>
      (
        await request<{ job: unknown }>('/v1/jobs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ bot: botId, ...input }),
        })
      ).job,

    jobAction: async (botId: string, jobId: string, action: JobAction): Promise<unknown> =>
      (
        await request<{ job: unknown }>(
          `/v1/jobs/${bot(botId)}/${encodeURIComponent(jobId)}/${action}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: '{}',
          },
          action === 'run' ? 60000 : 30000,
        )
      ).job,

    /** Sessions written by scheduled runs, newest first. */
    runs: async (botId: string): Promise<BridgeSession[]> =>
      (await request<{ runs: BridgeSession[] }>(`/v1/runs?bot=${bot(botId)}`)).runs ?? [],

    devices: async (): Promise<BridgeDevice[]> =>
      (await request<{ devices: BridgeDevice[] }>('/v1/devices')).devices,

    revokeDevice: async (deviceId: string): Promise<void> => {
      await request<{ ok: boolean }>(`/v1/devices/${encodeURIComponent(deviceId)}`, {
        method: 'DELETE',
      });
    },

    prefs: async (): Promise<Record<string, unknown>> =>
      (await request<{ prefs: Record<string, unknown> }>('/v1/prefs')).prefs,

    savePrefs: (prefs: Record<string, unknown>) =>
      request<{ prefs: Record<string, unknown> }>('/v1/prefs', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prefs }),
      }),

    pinBot: async (botId: string, pinned: boolean): Promise<void> => {
      await request(`/v1/bots/${bot(botId)}/pin`, { method: 'PUT',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pinned }) });
    },

    activeTurns: async (): Promise<BridgeRun[]> =>
      (await request<{ runs: BridgeRun[] }>('/v1/active-turns')).runs,

    startTurn: async (input: { bot: string; session: string; requestId: string; message: string; model?: string; provider?: string }): Promise<BridgeRun> =>
      (await request<{ run: BridgeRun }>(`/v1/sessions/${bot(input.bot)}/${session(input.session)}/turns/${encodeURIComponent(input.requestId)}`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: input.message, model: input.model, provider: input.provider }),
      })).run,

    readTurn: async (
      botId: string,
      sessionId: string,
      requestId: string,
      cursor?: { wait?: number; len?: number; tool?: string; status?: string },
    ): Promise<BridgeRun> => {
      const waitSec = cursor?.wait && cursor.wait > 0 ? Math.min(10, cursor.wait) : 0;
      const query = waitSec > 0
        ? `?wait=${encodeURIComponent(String(waitSec))}&len=${encodeURIComponent(String(cursor?.len ?? 0))}&tool=${encodeURIComponent(cursor?.tool ?? '')}&status=${encodeURIComponent(cursor?.status ?? '')}`
        : '';
      const timeout = waitSec > 0 ? Math.max(20000, (waitSec + 12) * 1000) : 30000;
      return (await request<{ run: BridgeRun }>(
        `/v1/sessions/${bot(botId)}/${session(sessionId)}/turns/${encodeURIComponent(requestId)}${query}`,
        {},
        timeout,
      )).run;
    },

    stopTurn: async (botId: string, sessionId: string, requestId: string): Promise<BridgeRun> =>
      (await request<{ run: BridgeRun }>(`/v1/sessions/${bot(botId)}/${session(sessionId)}/turns/${encodeURIComponent(requestId)}/stop`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
      })).run,

    /**
     * Attach a live SSE stream to a detached turn. Closing this stream never
     * cancels the server-owned run; unsupported bridges fall back to readTurn.
     */
    streamTurn(
      botId: string,
      sessionId: string,
      requestId: string,
      handlers: {
        snapshot: (run: BridgeRun) => void;
        unsupported: () => void;
        closed: () => void;
      },
    ): () => void {
      if (typeof XMLHttpRequest === 'undefined') {
        handlers.unsupported();
        return () => {};
      }
      const xhr = new XMLHttpRequest();
      let seen = 0;
      let buffer = '';
      let closed = false;
      let receivedSnapshot = false;
      let stallTimer: ReturnType<typeof setTimeout> | undefined;

      const clearStall = () => {
        if (stallTimer !== undefined) {
          clearTimeout(stallTimer);
          stallTimer = undefined;
        }
      };

      const armStall = () => {
        clearStall();
        if (closed) return;
        // Bridge emits an initial snapshot immediately on connect; if a proxy buffers SSE
        // for >4s without delivering it, downgrade cleanly to fast long-polling instead of
        // waiting 22s per attempt. Once flowing, bridge sends keepalives every 8s -> 14s stall check.
        const limitMs = receivedSnapshot ? 14000 : 4000;
        stallTimer = setTimeout(() => {
          if (closed) return;
          const onStall = receivedSnapshot ? handlers.closed : handlers.unsupported;
          finish(() => onStall());
          try { xhr.abort(); } catch {}
        }, limitMs);
      };

      const finish = (callback?: () => void) => {
        if (closed) return;
        closed = true;
        clearStall();
        callback?.();
      };

      const emit = (frame: string) => {
        if (closed) return;
        let event = 'message';
        const data: string[] = [];
        for (const line of frame.split('\n')) {
          if (line.startsWith('event:')) event = line.slice(6).trim();
          else if (line.startsWith('data:')) data.push(line.slice(5).trim());
        }
        if (!data.length) return;
        let payload: Record<string, unknown> = {};
        try {
          payload = JSON.parse(data.join('\n'));
        } catch {
          return;
        }
        if (event === 'snapshot' && payload.run && typeof payload.run === 'object') {
          receivedSnapshot = true;
          armStall();
          handlers.snapshot(payload.run as BridgeRun);
        }
      };

      const pump = (flush = false) => {
        if (closed) return;
        armStall();
        const text = xhr.responseText ?? '';
        if (text.length > seen) {
          buffer = (buffer + text.slice(seen)).replace(/\r\n/g, '\n');
          seen = text.length;
        }
        let split = buffer.indexOf('\n\n');
        while (split !== -1) {
          const frame = buffer.slice(0, split);
          buffer = buffer.slice(split + 2);
          split = buffer.indexOf('\n\n');
          if (frame.trim()) emit(frame);
        }
        if (flush && buffer.trim()) {
          const frame = buffer;
          buffer = '';
          emit(frame);
        }
      };

      xhr.open(
        'GET',
        `${root}/v1/sessions/${bot(botId)}/${session(sessionId)}/turns/${encodeURIComponent(requestId)}/stream`,
      );
      xhr.setRequestHeader('Authorization', `Bearer ${token}`);
      xhr.setRequestHeader('Accept', 'text/event-stream');
      xhr.timeout = 5 * 60 * 1000;
      xhr.onreadystatechange = () => {
        if (closed) return;
        if (xhr.readyState >= 2 && [404, 405, 501].includes(xhr.status)) {
          finish(() => handlers.unsupported());
          try { xhr.abort(); } catch {}
        }
      };
      xhr.onprogress = () => pump();
      xhr.onerror = () => finish(() => handlers.closed());
      xhr.ontimeout = () => finish(() => handlers.closed());
      xhr.onload = () => {
        if (closed) return;
        if ([404, 405, 501].includes(xhr.status)) {
          finish(() => handlers.unsupported());
          return;
        }
        if (xhr.status >= 200 && xhr.status < 300) {
          pump(true);
        }
        finish(() => handlers.closed());
      };
      armStall();
      xhr.send();
      return () => {
        closed = true;
        clearStall();
        try { xhr.abort(); } catch {}
      };
    },

    /**
     * One turn. Streams over XHR because a phone's fetch does not hand out a
     * readable body; `onprogress` is the one stream both iOS and the web give.
     */
    turn(
      input: { bot: string; session: string; message: string; model?: string; provider?: string },
      handlers: TurnHandlers,
    ): () => void {
      const xhr = new XMLHttpRequest();
      let seen = 0;
      let buffer = '';
      let finished = false;

      const close = () => {
        // Stopping is a decision made on the phone: no handler fires after it.
        finished = true;
        try {
          xhr.abort();
        } catch {
          // Already closed.
        }
      };

      const emit = (frame: string) => {
        if (finished) return;
        let event = 'message';
        const data: string[] = [];
        for (const line of frame.split('\n')) {
          if (line.startsWith('event:')) event = line.slice(6).trim();
          else if (line.startsWith('data:')) data.push(line.slice(5).trim());
        }
        if (!data.length) return;
        let payload: Record<string, unknown> = {};
        try {
          payload = JSON.parse(data.join('\n'));
        } catch {
          payload = { text: data.join('\n') };
        }
        if (event === 'delta') handlers.onDelta?.(String(payload.text ?? ''));
        else if (event === 'tool') handlers.onTool?.(String(payload.tool ?? ''));
        else if (event === 'todos') handlers.onTodos?.(parseTodos(payload.todos));
        else if (event === 'done') {
          finished = true;
          handlers.onDone?.(String(payload.text ?? ''));
        } else if (event === 'error') {
          finished = true;
          handlers.onError?.(
            bridgeErrorMessage(String(payload.code ?? ''), String(payload.message ?? t("智能体在回复前停止了运行。"))),
            payload.code ? String(payload.code) : undefined,
          );
        }
      };

      xhr.open('POST', `${root}/v1/sessions/${bot(input.bot)}/${session(input.session)}/turns`);
      xhr.setRequestHeader('Authorization', `Bearer ${token}`);
      xhr.setRequestHeader('Content-Type', 'application/json');
      xhr.setRequestHeader('Accept', 'text/event-stream');
      xhr.timeout = 5 * 60 * 1000;

      // Read every complete frame received so far; `flush` also takes a final frame
      // that arrived without its blank-line terminator.
      const pump = (flush = false) => {
        const text = xhr.responseText ?? '';
        if (text.length > seen) {
          buffer = (buffer + text.slice(seen)).replace(/\r\n/g, '\n');
          seen = text.length;
        }
        let split = buffer.indexOf('\n\n');
        while (split !== -1) {
          const frame = buffer.slice(0, split);
          buffer = buffer.slice(split + 2);
          split = buffer.indexOf('\n\n');
          if (frame.trim()) emit(frame);
        }
        if (flush && buffer.trim()) {
          const frame = buffer;
          buffer = '';
          emit(frame);
        }
      };

      xhr.onprogress = () => pump();

      xhr.onerror = () => {
        if (finished) return;
        finished = true;
        handlers.onError?.(t("与桥接服务的连接已断开。"), 'network');
      };

      xhr.ontimeout = () => {
        if (finished) return;
        finished = true;
        handlers.onError?.(t("智能体回复超时，已等待超过五分钟。"), 'timeout');
      };

      xhr.onload = () => {
        if (finished) return;
        if (xhr.status >= 400) {
          let message = t("桥接服务返回 HTTP {0}", {"0": xhr.status});
          let code = 'error';
          try {
            const body = JSON.parse(xhr.responseText || '{}');
            message = String(body?.error?.message ?? message);
            code = String(body?.error?.code ?? code);
          } catch {
            // Keep the status.
          }
          finished = true;
          handlers.onError?.(bridgeErrorMessage(code, message), code);
          return;
        }
        // A stream that ended without `done` is still an answer that stopped.
        pump(true);
        if (finished) return;
        finished = true;
        handlers.onError?.(t("回复尚未完成，桥接服务就关闭了连接。"), 'incomplete');
      };

      xhr.send(
        JSON.stringify({
          message: input.message,
          ...(input.model ? { model: input.model, provider: input.provider } : {}),
        }),
      );

      return close;
    },
  };
}
