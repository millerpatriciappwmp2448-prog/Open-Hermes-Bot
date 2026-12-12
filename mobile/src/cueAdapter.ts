import type { BloubShape } from './bloubFrames';

export type CueAgentRecord = { id: string; name: string; description?: string; sessionId?: string; isPrimary?: boolean };
export type CueAgentPresentation = Pick<CueAgentRecord, 'id'> & { displayName?: string; section?: string; avatarColor?: string; avatarShape?: BloubShape; avatarStyle?: 'bloub' | 'brand' | 'muse-live' };
export type CueQuotaRecord = { usedCredits: number | null; remainingCredits: number | null; weeklyRemainingCredits: number | null; purchasedRemainingCredits: number | null; limitCredits: number | null };
export type CueSocketEvent =
  | { kind: 'user-message'; sessionId: string; messageId: string; text: string }
  | { kind: 'delta'; sessionId: string; messageId: string; text: string }
  | { kind: 'message'; sessionId: string; messageId: string; text: string; timestamp?: number }
  | { kind: 'status'; sessionId: string; status: string; messageId?: string };

export type CueSocketControlEvent =
  | { kind: 'sent'; sessionId: string; text: string }
  | { kind: 'error'; sessionId: string; error: string };

const record = (value: unknown): Record<string, any> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, any> : {};
const firstNumber = (...values: unknown[]): number | null => values.find(value => typeof value === 'number' && Number.isFinite(value)) as number | undefined ?? null;

export function parseCueSocketEvent(packet: string, expectedSessionId: string): CueSocketEvent | null {
  if (!packet.startsWith('42')) return null;
  try {
    const start = packet.indexOf('[', 2);
    if (start < 0) return null;
    const [eventName, rawPayload] = JSON.parse(packet.slice(start)) as [unknown, unknown];
    if (eventName !== 'message') return null;
    const payload = record(rawPayload);
    const event = record(payload.event);
    const sessionId = String(payload.sessionId || event.sessionId || '');
    if (!sessionId || sessionId !== expectedSessionId) return null;
    const type = String(event.type || '');
    if (type === 'chat' && String(event.sender || '') === 'user') {
      const text = typeof event.content === 'string' ? event.content : String(event.text || '');
      if (!text) return null;
      return { kind: 'user-message', sessionId, messageId: String(event.id || 'user-message'), text };
    }
    if (type === 'chatDelta' && String(event.sender || '') === 'assistant') {
      const delta = record(event.delta);
      const text = String(delta.content || event.content || '');
      if (!text) return null;
      return { kind: 'delta', sessionId, messageId: String(event.targetEventId || event.id || 'stream'), text };
    }
    if (type === 'chat' && String(event.sender || '') === 'assistant') {
      const text = typeof event.content === 'string' ? event.content : String(event.text || '');
      if (!text) return null;
      const timestamp = Number(event.timestamp);
      return { kind: 'message', sessionId, messageId: String(event.id || 'message'), text, ...(Number.isFinite(timestamp) && timestamp > 0 ? { timestamp } : {}) };
    }
    if (type === 'statusUpdate') return { kind: 'status', sessionId, status: String(event.agentStatus || event.status || ''), ...(event.targetEventId || event.messageId ? { messageId: String(event.targetEventId || event.messageId) } : {}) };
    return null;
  } catch {
    return null;
  }
}

export function parseCueAgents(value: unknown): CueAgentRecord[] {
  const rows: unknown[] = [];
  const visit = (candidate: unknown, depth = 0) => {
    if (depth > 4 || !candidate || typeof candidate !== 'object') return;
    if (Array.isArray(candidate)) { rows.push(...candidate); return; }
    const row = record(candidate);
    for (const key of ['agents', 'items', 'results']) if (Array.isArray(row[key])) row[key].forEach(item => rows.push(item));
    if (row.data && typeof row.data === 'object') visit(row.data, depth + 1);
    if (row.result && typeof row.result === 'object') visit(row.result, depth + 1);
  };
  visit(value);
  return rows.map(item => {
    const agent = record(item);
    const kindTag = String(agent.type || agent.role || agent.agentType || agent.agent_type || '').trim();
    const isPrimary = Boolean(
      agent.isPrimary || agent.is_primary || agent.isDefault || agent.is_default ||
      agent.isMain || agent.is_main || agent.isOrchestrator || agent.is_orchestrator ||
      /^(main|primary|default|orchestrator)$/i.test(kindTag),
    );
    return {
      id: String(agent.id || agent.agentId || agent.agent_id || agent.uid || ''),
      name: String(agent.name || agent.nickname || agent.displayName || agent.displayname || agent.title || 'Cue Agent'),
      description: String(agent.description || agent.about || ''),
      sessionId: String(agent.sessionId || agent.session_id || agent.sessionUid || agent.session_uid || agent.defaultSessionUid || agent.default_session_uid || agent.taskId || agent.task_id || agent.conversationId || agent.conversation_id || '') || undefined,
      ...(isPrimary ? { isPrimary: true } : {}),
    };
  }).filter(agent => agent.id);
}

export function parseCueOrchestratorAgent(value: unknown): CueAgentRecord | null {
  const row = record(value);
  const session = record(row.session);
  const sessionUid = String(row.sessionUid || row.session_uid || session.sessionUid || session.session_uid || '').trim();
  if (!sessionUid) return null;
  const personality = record(row.personality || session.personality);
  const name = String(personality.nickname || personality.name || 'Cue').trim() || 'Cue';
  const description = String(personality.about || '').trim();
  return { id: `orchestrator:${sessionUid}`, name, description, sessionId: sessionUid, isPrimary: true };
}

export function markPrimaryCueAgents(agents: CueAgentRecord[], orchestrator?: CueAgentRecord | null): CueAgentRecord[] {
  if (!agents.length) return orchestrator ? [orchestrator] : [];
  let primaryIndex = -1;
  if (orchestrator?.sessionId) {
    primaryIndex = agents.findIndex(agent => agent.sessionId === orchestrator.sessionId || agent.id === orchestrator.id);
  }
  if (primaryIndex < 0) {
    primaryIndex = agents.findIndex(agent => agent.isPrimary);
  }
  if (primaryIndex < 0) {
    primaryIndex = 0;
  }
  const tagged = agents.map((agent, index) => ({
    ...agent,
    isPrimary: index === primaryIndex,
  }));
  return [
    ...tagged.filter(agent => agent.isPrimary),
    ...tagged.filter(agent => !agent.isPrimary),
  ];
}

export function preserveCueAgentPresentation<T extends CueAgentRecord>(
  agents: T[],
  accountId: string,
  previousAccountId: string | undefined,
  previousAgents: CueAgentPresentation[] | undefined,
): (T & CueAgentPresentation)[] {
  if (!accountId || accountId !== previousAccountId || !previousAgents?.length) return agents;
  const previousById = new Map(previousAgents.map(agent => [agent.id, agent]));
  return agents.map(agent => {
    const previous = previousById.get(agent.id);
    return previous ? {
      ...agent,
      displayName: previous.displayName,
      section: previous.section,
      avatarColor: previous.avatarColor,
      avatarShape: previous.avatarShape,
      ...(previous.avatarStyle ? { avatarStyle: previous.avatarStyle } : {}),
    } : agent;
  });
}

export function parseCueQuota(membershipValue: unknown, creditsValue: unknown): CueQuotaRecord {
  const membership = record(record(membershipValue).membership || membershipValue);
  const credits = record(record(creditsValue).credits || creditsValue);
  const source = { ...membership, ...credits };
  return {
    usedCredits: firstNumber(source.usedCredits, source.used_credits),
    remainingCredits: firstNumber(source.remainingCredits, source.remaining_credits, source.availableCredits, source.available_credits),
    weeklyRemainingCredits: firstNumber(source.weeklyRemainingCredits, source.weekly_remaining_credits),
    purchasedRemainingCredits: firstNumber(source.purchasedRemainingCredits, source.purchased_remaining_credits),
    limitCredits: firstNumber(source.limitCredits, source.limit_credits, source.totalCredits, source.total_credits),
  };
}

export function parseCueHistory(value: unknown): { id: string; role: 'user' | 'bot'; text: string; createdAtMs?: number }[] {
  const output: { id: string; role: 'user' | 'bot'; text: string; createdAtMs?: number }[] = [];
  const visit = (candidate: unknown) => {
    if (Array.isArray(candidate)) { candidate.forEach(visit); return; }
    const row = record(candidate);
    const id = row.id || row.eventId || row.event_id;
    const sender = String(row.sender || row.role || '').toLowerCase();
    const delta = record(row.delta);
    const content = typeof row.content === 'string' ? row.content : typeof row.text === 'string' ? row.text : typeof delta.content === 'string' ? delta.content : '';
    if (id && content && ['user', 'assistant', 'bot'].includes(sender)) output.push({ id: String(id), role: sender === 'user' ? 'user' : 'bot', text: content, createdAtMs: Number(row.timestamp || row.createdAt || row.created_at) || undefined });
    Object.values(row).forEach(child => { if (child && typeof child === 'object') visit(child); });
  };
  visit(value);
  return [...new Map(output.map(row => [row.id, row])).values()].sort((left, right) => (left.createdAtMs || 0) - (right.createdAtMs || 0));
}
