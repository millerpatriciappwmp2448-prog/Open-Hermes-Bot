export type ManusAgent = { id: string; task_id: string; nickname: string; about?: string };
export type ManusCreditBalance = {
  total_credits: number;
  free_credits?: number;
  periodic_credits?: number;
  addon_credits?: number;
  event_credits?: number;
  refresh_credits?: number;
  next_refresh_time?: number;
  current_period_end?: number;
};
export type ManusTaskEvent = {
  id: string;
  type: 'user_message' | 'assistant_message' | 'error_message' | 'status_update' | string;
  timestamp: number;
  user_message?: { content?: string };
  assistant_message?: { content?: string };
  error_message?: { content?: string };
  status_update?: { agent_status?: string; brief?: string; description?: string };
};

export class ManusApiError extends Error {
  constructor(message: string, readonly status?: number, readonly code?: string) {
    super(message);
    this.name = 'ManusApiError';
  }
}

type ManusResponse<T> = { ok?: boolean; data?: T; error?: { code?: string; message?: string } };

export function createManusClient(apiKey: string, fetcher: typeof fetch = fetch) {
  const key = apiKey.trim();
  if (!key) throw new ManusApiError('请填写 Manus API Key。');

  async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
    let response: Response;
    try {
      response = await fetcher(`https://api.manus.ai/v2/${path}`, {
        ...init,
        headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'x-manus-api-key': key, ...(init.headers || {}) },
      });
    } catch {
      throw new ManusApiError('无法连接 Manus API，请检查网络。');
    }
    let body: ManusResponse<T>;
    try { body = await response.json() as ManusResponse<T>; }
    catch { throw new ManusApiError(`Manus API 返回了无法读取的响应（HTTP ${response.status}）。`, response.status); }
    if (!response.ok || body.ok === false || body.error) {
      throw new ManusApiError(body.error?.message || `Manus API 请求失败（HTTP ${response.status}）。`, response.status, body.error?.code);
    }
    return body as T;
  }

  return {
    user: () => request<{ user_id: string; name?: string; email?: string; avatar_url?: string }>('user.me', { method: 'GET' }),
    availableCredits: async () => {
      const response = await request<{ data?: ManusCreditBalance }>('usage.availableCredits', { method: 'GET' });
      if (!response.data || !Number.isFinite(response.data.total_credits)) throw new ManusApiError('Manus API 未返回可用积分。');
      return response.data;
    },
    agents: async () => {
      const response = await request<{ data?: ManusAgent[] }>('agent.list', { method: 'GET' });
      const agents = response.data;
      if (!Array.isArray(agents)) throw new ManusApiError('Manus API 未返回 Agent 列表。');
      return agents.filter(agent => typeof agent.id === 'string' && typeof agent.task_id === 'string' && typeof agent.nickname === 'string');
    },
    messages: async (taskId: string, cursor?: string) => {
      const query = new URLSearchParams({ task_id: taskId, order: 'desc', limit: '100' });
      if (cursor) query.set('cursor', cursor);
      const response = await request<{ messages?: ManusTaskEvent[]; next_cursor?: string; has_more?: boolean }>(`task.listMessages?${query}`, { method: 'GET' });
      if (!Array.isArray(response.messages)) throw new ManusApiError('Manus API 未返回会话消息。');
      return { messages: response.messages, nextCursor: response.next_cursor, hasMore: Boolean(response.has_more) };
    },
    allMessages: async (taskId: string, maxPages = 10) => {
      const messages: ManusTaskEvent[] = [];
      let cursor: string | undefined;
      for (let pageNumber = 0; pageNumber < Math.max(1, maxPages); pageNumber += 1) {
        const page = await request<{ messages?: ManusTaskEvent[]; next_cursor?: string; has_more?: boolean }>(`task.listMessages?${new URLSearchParams({ task_id: taskId, order: 'desc', limit: '100', ...(cursor ? { cursor } : {}) })}`, { method: 'GET' });
        if (!Array.isArray(page.messages)) throw new ManusApiError('Manus API 未返回会话消息。');
        messages.push(...page.messages);
        if (!page.has_more || !page.next_cursor) break;
        cursor = page.next_cursor;
      }
      return messages;
    },
    send: (taskId: string, text: string) => request<{ ok: boolean; request_id: string; task_id: string }>('task.sendMessage', {
      method: 'POST', body: JSON.stringify({ task_id: taskId, message: { content: text } }),
    }),
  };
}

export function manusEventText(event: ManusTaskEvent): string {
  if (event.type === 'user_message') return event.user_message?.content || '';
  if (event.type === 'assistant_message') return event.assistant_message?.content || '';
  if (event.type === 'error_message') return event.error_message?.content || '';
  if (event.type === 'status_update') return event.status_update?.brief || event.status_update?.description || '';
  return '';
}

export async function runManusCollaboration(
  apiKey: string,
  agents: ManusAgent[],
  groupName: string,
  prompt: string,
  options: { timeoutMs?: number; pollMs?: number; moderatorAgentId?: string; synthesize?: boolean; onProgress?: (replies: { botId: string; botName: string; text: string }[]) => void } = {},
): Promise<{ replies: { botId: string; botName: string; text: string }[]; missing: string[]; deliveryFailures: string[]; synthesisReply?: string }> {
  const client = createManusClient(apiKey);
  const roundId = `hermes-cue-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
  const baselines = new Map<string, Set<string>>();
  const deliveryFailures: string[] = [];
  await Promise.all(agents.map(async agent => {
    try {
      const page = await client.messages(agent.task_id);
      baselines.set(agent.id, new Set(page.messages.map(event => event.id)));
      await client.send(agent.task_id, `你是协作群「${groupName}」成员。请独立回答任务，并提供依据和不确定点。任务编号：${roundId}:${agent.id}\n\n${prompt}`);
    } catch (error) {
      deliveryFailures.push(`${agent.nickname}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }));
  const deadline = Date.now() + Math.max(1000, options.timeoutMs ?? 90000);
  const pollMs = Math.max(1000, options.pollMs ?? 5000);
  let replies: { botId: string; botName: string; text: string }[] = [];
  do {
    replies = (await Promise.all(agents.map(async agent => {
      if (!baselines.has(agent.id)) return null;
      try {
        const page = await client.messages(agent.task_id);
        const taskMarker = `${roundId}:${agent.id}`;
        const task = page.messages.find(event => event.type === 'user_message' && (event.user_message?.content || '').includes(taskMarker));
        if (!task) return null;
        const response = page.messages
          .filter(event => !baselines.get(agent.id)?.has(event.id) && event.type === 'assistant_message' && event.timestamp >= task.timestamp)
          .sort((left, right) => right.timestamp - left.timestamp)[0];
        const text = response ? manusEventText(response).trim() : '';
        return text ? { botId: `cue:${agent.id}`, botName: agent.nickname, text } : null;
      } catch { return null; }
    }))).filter((reply): reply is { botId: string; botName: string; text: string } => Boolean(reply));
    options.onProgress?.(replies);
    if (replies.length + deliveryFailures.length >= agents.length || Date.now() >= deadline) break;
    await new Promise(resolve => setTimeout(resolve, Math.min(pollMs, Math.max(1, deadline - Date.now()))));
  } while (Date.now() < deadline);
  let synthesisReply: string | undefined;
  const moderator = agents.find(agent => agent.id === options.moderatorAgentId) || agents[0];
  if (options.synthesize !== false && moderator && replies.length) {
    try {
      const before = await client.messages(moderator.task_id);
      const baseline = new Set(before.messages.map(event => event.id));
      const evidence = replies.map(reply => `【${reply.botName}】\n${reply.text}`).join('\n\n');
      const summaryId = `${roundId}:summary`;
      await client.send(moderator.task_id, `你是协作群「${groupName}」主持人。综合以下成员本轮真实回复，指出共识、分歧和未验证事项，不得编造意见。编号：${summaryId}\n\n原任务：${prompt}\n\n${evidence}`);
      const synthesisDeadline = Math.min(deadline, Date.now() + 30000);
      while (Date.now() < synthesisDeadline) {
        const page = await client.messages(moderator.task_id);
        const summary = page.messages.filter(event => !baseline.has(event.id) && event.type === 'assistant_message').sort((left, right) => right.timestamp - left.timestamp)[0];
        if (summary) { synthesisReply = manusEventText(summary).trim() || undefined; if (synthesisReply) break; }
        await new Promise(resolve => setTimeout(resolve, Math.min(pollMs, Math.max(1, synthesisDeadline - Date.now()))));
      }
    } catch (error) { deliveryFailures.push(`${moderator.nickname}（主持总结）: ${error instanceof Error ? error.message : String(error)}`); }
  }
  return { replies, missing: agents.filter(agent => !replies.some(reply => reply.botId === `cue:${agent.id}`)).map(agent => `cue:${agent.id}`), deliveryFailures, synthesisReply };
}
