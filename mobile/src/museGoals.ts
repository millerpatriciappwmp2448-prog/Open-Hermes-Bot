import { museJson, museNative } from './museNative';

export type MuseGoalStatus = 'active' | 'paused' | 'retired' | 'completed';
export type MuseGoalMomentumStatus = 'on_track' | 'at_risk' | 'behind';

export type MuseGoal = {
  id: string;
  title: string;
  summary?: string;
  description?: string;
  momentum?: string;
  momentumStatus?: MuseGoalMomentumStatus;
  emoji?: string;
  imageUrl?: string;
  source?: 'user_goal' | 'assistant_tracking';
  status: MuseGoalStatus;
  createdAt?: string;
  lastEventAt?: string;
  parentGoalId?: string;
  sortOrder: number;
  subGoals: MuseGoal[];
  sessionId?: string;
  isThread?: boolean;
};

export type MuseGoalUpdate = {
  id: string;
  goalId: string;
  title?: string;
  summary?: string;
  description?: string;
  effectiveAt?: string;
  createdAt?: string;
};

export type MuseGoalSuggestion = {
  id: string;
  goalId: string;
  ideaId?: string;
  status: 'suggested' | 'accepted' | 'dismissed';
  title: string;
  summary?: string;
  kind?: string;
  categoryLabel?: string;
  tags?: string[];
};

export type MuseGoalAction = {
  id: string;
  goalId: string;
  title: string;
  summary?: string;
  kind?: string;
  status?: string;
  createdAt?: string;
};

export type MuseGoalDetail = {
  goal: MuseGoal;
  updates: MuseGoalUpdate[];
  suggestions: MuseGoalSuggestion[];
  briefingPath?: string;
};

export type MuseGatewayRequester = (
  accountId: string,
  path: string,
  method: string,
  body?: string | null,
) => Promise<{ status: number; body: string }>;

function normalizeGoalStatus(raw: unknown): MuseGoalStatus {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'paused' || s === 'retired' || s === 'completed') return s;
  return 'active';
}

function normalizeMomentumStatus(raw: unknown): MuseGoalMomentumStatus | undefined {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'on_track' || s === 'at_risk' || s === 'behind') return s;
  return undefined;
}

export function normalizeMuseGoal(raw: unknown): MuseGoal | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const row = raw as Record<string, any>;
  const id = String(row.goal_id || row.goalId || row.id || '').trim();
  if (!id) return null;
  const rawSubs = Array.isArray(row.sub_goals) ? row.sub_goals : Array.isArray(row.subGoals) ? row.subGoals : [];
  const subGoals = rawSubs.map(normalizeMuseGoal).filter((g): g is MuseGoal => Boolean(g));
  const rawOrder = Number(row.sort_order ?? row.sortOrder ?? 0);
  const srcRaw = String(row.source || '').trim();
  const source = srcRaw === 'user_goal' || srcRaw === 'assistant_tracking' ? srcRaw : undefined;
  return {
    id,
    title: String(row.title || row.name || '未命名目标').trim(),
    summary: typeof row.summary === 'string' && row.summary.trim() ? row.summary.trim() : undefined,
    description: typeof row.description === 'string' && row.description.trim() ? row.description.trim() : undefined,
    momentum: typeof row.momentum === 'string' && row.momentum.trim() ? row.momentum.trim() : undefined,
    momentumStatus: normalizeMomentumStatus(row.momentum_status ?? row.momentumStatus),
    emoji: typeof row.emoji === 'string' && row.emoji.trim() ? row.emoji.trim() : undefined,
    imageUrl: String(row.image_url || row.imageUrl || '').trim() || undefined,
    ...(source ? { source } : {}),
    status: normalizeGoalStatus(row.status),
    createdAt: String(row.created_at || row.createdAt || '').trim() || undefined,
    lastEventAt: String(row.last_event_at || row.lastEventAt || '').trim() || undefined,
    parentGoalId: String(row.parent_goal_id || row.parentGoalId || '').trim() || undefined,
    sortOrder: Number.isFinite(rawOrder) ? rawOrder : 0,
    subGoals,
    sessionId: String(row.session_id || row.sessionId || '').trim() || undefined,
    isThread: row.is_thread === true || row.isThread === true,
  };
}

export function parseMuseGoalsList(raw: unknown): MuseGoal[] {
  let cursor = raw;
  for (let depth = 0; depth < 4 && cursor && typeof cursor === 'object' && !Array.isArray(cursor); depth += 1) {
    const row = cursor as Record<string, any>;
    if (Array.isArray(row.goals)) {
      return row.goals.map(normalizeMuseGoal).filter((g): g is MuseGoal => Boolean(g));
    }
    if ('result' in row) {
      cursor = row.result;
      continue;
    }
    if ('data' in row) {
      cursor = row.data;
      continue;
    }
    break;
  }
  if (Array.isArray(cursor)) {
    return cursor.map(normalizeMuseGoal).filter((g): g is MuseGoal => Boolean(g));
  }
  return [];
}

export function parseMuseGoalDetail(raw: unknown): MuseGoalDetail | null {
  let cursor = raw;
  for (let depth = 0; depth < 3 && cursor && typeof cursor === 'object' && !Array.isArray(cursor); depth += 1) {
    const row = cursor as Record<string, any>;
    if ('result' in row && !row.goal) {
      cursor = row.result;
      continue;
    }
    break;
  }
  if (!cursor || typeof cursor !== 'object' || Array.isArray(cursor)) return null;
  const row = cursor as Record<string, any>;
  const goal = normalizeMuseGoal(row.goal ?? row);
  if (!goal) return null;

  const updates: MuseGoalUpdate[] = (Array.isArray(row.updates) ? row.updates : [])
    .filter((u: any) => u && typeof u === 'object')
    .map((u: any, idx: number) => ({
      id: String(u.update_id || u.updateId || u.id || `upd-${idx}`).trim(),
      goalId: String(u.goal_id || u.goalId || goal.id).trim(),
      title: typeof u.title === 'string' && u.title.trim() ? u.title.trim() : undefined,
      summary: typeof u.summary === 'string' && u.summary.trim() ? u.summary.trim() : undefined,
      description: typeof u.description === 'string' && u.description.trim() ? u.description.trim() : undefined,
      effectiveAt: String(u.effective_at || u.effectiveAt || '').trim() || undefined,
      createdAt: String(u.created_at || u.createdAt || '').trim() || undefined,
    }));

  const suggestions: MuseGoalSuggestion[] = (Array.isArray(row.suggestions) ? row.suggestions : [])
    .filter((s: any) => s && typeof s === 'object')
    .map((s: any, idx: number) => {
      const idea = s.idea && typeof s.idea === 'object' ? (s.idea as Record<string, any>) : {};
      const st = String(s.status || 'suggested').trim().toLowerCase();
      return {
        id: String(s.suggestion_id || s.suggestionId || s.id || `sug-${idx}`).trim(),
        goalId: String(s.goal_id || s.goalId || goal.id).trim(),
        ideaId: String(s.idea_id || s.ideaId || idea.id || '').trim() || undefined,
        status: st === 'accepted' || st === 'dismissed' ? st : 'suggested',
        title: String(idea.title || s.title || '建议行动').trim(),
        summary: typeof (idea.summary || s.summary) === 'string' ? String(idea.summary || s.summary).trim() || undefined : undefined,
        kind: typeof idea.kind === 'string' ? idea.kind.trim() || undefined : undefined,
        categoryLabel: typeof idea.category_label === 'string' ? idea.category_label.trim() || undefined : undefined,
        tags: Array.isArray(idea.tags) ? idea.tags.map((t: unknown) => String(t)).filter(Boolean) : undefined,
      };
    });

  const recentBriefing = row.recent_briefing || row.recentBriefing;
  const briefingPath = recentBriefing && typeof recentBriefing === 'object'
    ? String(recentBriefing.path || '').trim() || undefined
    : undefined;

  return { goal, updates, suggestions, ...(briefingPath ? { briefingPath } : {}) };
}

function assertGatewayOk(status: number, body: string, fallback: string): unknown {
  if (status < 200 || status >= 300) {
    const parsed = museJson(body) as Record<string, any> | null;
    const msg = parsed?.error || parsed?.message || '';
    throw new Error(msg ? `${fallback}（HTTP ${status}：${msg}）` : `${fallback}（HTTP ${status}）`);
  }
  return body ? museJson(body) : {};
}

export async function listMuseGoals(
  accountId: string,
  options?: { status?: MuseGoalStatus; source?: 'user_goal' | 'assistant_tracking' },
  gatewayReq: MuseGatewayRequester = museNative.gatewayRequest,
): Promise<MuseGoal[]> {
  const params: string[] = [];
  if (options?.source) params.push(`source=${encodeURIComponent(options.source)}`);
  if (options?.status) params.push(`status=${encodeURIComponent(options.status)}`);
  const query = params.length ? `?${params.join('&')}` : '';
  const res = await gatewayReq(accountId, `/goals${query}`, 'GET', null);
  const parsed = assertGatewayOk(res.status, res.body, '读取 Muse 目标列表失败');
  return parseMuseGoalsList(parsed);
}

export async function getMuseGoalDetail(
  accountId: string,
  goalId: string,
  gatewayReq: MuseGatewayRequester = museNative.gatewayRequest,
): Promise<MuseGoalDetail | null> {
  const cleanId = String(goalId || '').trim();
  if (!cleanId) throw new Error('缺少目标 ID');
  const res = await gatewayReq(accountId, `/goals/${encodeURIComponent(cleanId)}`, 'GET', null);
  const parsed = assertGatewayOk(res.status, res.body, '读取目标详情失败');
  return parseMuseGoalDetail(parsed);
}

export async function createMuseGoalFromPrompt(
  accountId: string,
  prompt: string,
  gatewayReq: MuseGatewayRequester = museNative.gatewayRequest,
): Promise<MuseGoalDetail | null> {
  const clean = String(prompt || '').trim();
  if (!clean) throw new Error('请输入要创建的目标描述');
  const res = await gatewayReq(accountId, '/goal_prompt', 'POST', JSON.stringify({ prompt: clean }));
  const parsed = assertGatewayOk(res.status, res.body, '创建 Muse 目标失败');
  return parseMuseGoalDetail(parsed);
}

export async function updateMuseGoal(
  accountId: string,
  goalId: string,
  patch: { title?: string; description?: string; status?: MuseGoalStatus; parent_goal_id?: string | null },
  gatewayReq: MuseGatewayRequester = museNative.gatewayRequest,
): Promise<MuseGoalDetail | null> {
  const cleanId = String(goalId || '').trim();
  if (!cleanId) throw new Error('缺少目标 ID');
  const res = await gatewayReq(
    accountId,
    `/goals/${encodeURIComponent(cleanId)}`,
    'PATCH',
    JSON.stringify({ id: cleanId, ...patch }),
  );
  const parsed = assertGatewayOk(res.status, res.body, '更新 Muse 目标失败');
  return parseMuseGoalDetail(parsed);
}

export async function deleteMuseGoal(
  accountId: string,
  goalId: string,
  gatewayReq: MuseGatewayRequester = museNative.gatewayRequest,
): Promise<void> {
  const cleanId = String(goalId || '').trim();
  if (!cleanId) throw new Error('缺少目标 ID');
  const res = await gatewayReq(accountId, `/goals/${encodeURIComponent(cleanId)}`, 'DELETE', null);
  assertGatewayOk(res.status, res.body, '删除 Muse 目标失败');
}

export async function decideMuseGoalSuggestion(
  accountId: string,
  goalId: string,
  suggestionId: string,
  decision: 'accepted' | 'dismissed',
  gatewayReq: MuseGatewayRequester = museNative.gatewayRequest,
): Promise<void> {
  const cleanGoal = String(goalId || '').trim();
  const cleanSug = String(suggestionId || '').trim();
  if (!cleanGoal || !cleanSug) throw new Error('缺少目标或建议 ID');
  const res = await gatewayReq(
    accountId,
    `/goals/${encodeURIComponent(cleanGoal)}/suggestions/${encodeURIComponent(cleanSug)}/decision`,
    'POST',
    JSON.stringify({ goal_id: cleanGoal, suggestion_id: cleanSug, decision }),
  );
  assertGatewayOk(res.status, res.body, '处理目标建议失败');
}

export async function listMuseGoalActions(
  accountId: string,
  goalId: string,
  limit = 20,
  gatewayReq: MuseGatewayRequester = museNative.gatewayRequest,
): Promise<MuseGoalAction[]> {
  const cleanGoal = String(goalId || '').trim();
  if (!accountId || !cleanGoal) return [];
  const res = await gatewayReq(
    accountId,
    `/activity/goals/${encodeURIComponent(cleanGoal)}/actions?limit=${Math.max(1, Math.min(50, limit))}`,
    'GET',
    null,
  );
  if (res.status < 200 || res.status >= 300) return [];
  const parsed = res.body ? museJson(res.body) : {};
  const list = Array.isArray(parsed.actions)
    ? parsed.actions
    : Array.isArray(parsed.items)
      ? parsed.items
      : Array.isArray(parsed.result?.actions)
        ? parsed.result.actions
        : Array.isArray(parsed)
          ? parsed
          : [];
  return list
    .filter((row: any) => row && typeof row === 'object')
    .map((row: any, idx: number) => ({
      id: String(row.id || row.action_id || row.activity_id || `act-${idx}`).trim(),
      goalId: cleanGoal,
      title: String(row.title || row.summary || row.action || row.name || '目标进展').trim(),
      ...(typeof (row.summary || row.description) === 'string' && String(row.summary || row.description).trim()
        ? { summary: String(row.summary || row.description).trim() }
        : {}),
      ...(typeof row.kind === 'string' && row.kind.trim() ? { kind: row.kind.trim() } : {}),
      ...(typeof row.status === 'string' && row.status.trim() ? { status: row.status.trim() } : {}),
      ...(typeof (row.created_at || row.timestamp) === 'string'
        ? { createdAt: String(row.created_at || row.timestamp).trim() }
        : {}),
    }));
}

export async function reorderMuseGoal(
  accountId: string,
  goalId: string,
  opts: { parentGoalId?: string | null; sortOrder?: number },
  gatewayReq: MuseGatewayRequester = museNative.gatewayRequest,
): Promise<boolean> {
  const cleanGoal = String(goalId || '').trim();
  if (!accountId || !cleanGoal) return false;
  const payload: Record<string, any> = { id: cleanGoal };
  if ('parentGoalId' in opts) payload.parent_goal_id = opts.parentGoalId;
  if (typeof opts.sortOrder === 'number') payload.sort_order = opts.sortOrder;
  const res = await gatewayReq(
    accountId,
    `/goals/${encodeURIComponent(cleanGoal)}/order`,
    'PATCH',
    JSON.stringify(payload),
  );
  return res.status >= 200 && res.status < 300;
}
