import type { Message, MessageArtifact } from './data';
export type NativeGroupReply = { name: string; text: string };
export type NativeGroupRecipient = { id: string; name: string };
export type NativeGroupCompletion = 'complete' | 'limit' | 'cancelled' | 'no-recipient' | 'waiting';
export type GroupMembers = { members?: string[]; nativeMembers?: { id: string }[]; memberSessions?: Record<string, string>; nativeGroupHostSessions?: Record<string, string>; nativeGroupMuseSessions?: Record<string, string>; nativeGroupPendingMembers?: string[] };
export type NativeGroupMode = 'manual' | 'auto';
export const NATIVE_GROUP_TURN_LIMIT = 20;
export const NATIVE_GROUP_HERMES_TITLE = 'Mobile room · ';

export function nativeGroupHostSessionKey(groupId: string, botId: string): string {
  return `Mobile room · ${groupId} · ${botId}`;
}

export function nativeGroupMuseSessionId(sessions: Record<string, string>, botId: string): string | undefined {
  const sessionId = sessions[botId]?.trim();
  return sessionId || undefined;
}

export function collectGroupTurnArtifacts(rows: readonly Message[], baseId: string): MessageArtifact[] | undefined {
  const collected: MessageArtifact[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (row.id !== baseId && !row.id.startsWith(`${baseId}:`)) continue;
    for (const art of row.artifacts || []) {
      const k = art.widgetId || art.id || `${art.kind}:${art.name}:${art.url || art.path || ''}`;
      if (seen.has(k)) continue;
      seen.add(k);
      collected.push(art);
    }
  }
  return collected.length ? collected : undefined;
}

function escapeMention(name: string): string {
  return name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function mentionedNativeGroupRecipients<T extends NativeGroupRecipient>(text: string, recipients: readonly T[]): T[] {
  if (!text || !recipients.length || !/[@＠]/u.test(text)) return [];
  const byName = new Map<string, T>();
  const normalize = (name: string) => name.normalize('NFC').replace(/[\p{Zs}\t]+/gu, ' ').replace(/ *[·•・] */g, '·').trim().toLowerCase();
  for (const recipient of recipients) {
    const name = normalize(recipient.name);
    if (name && !byName.has(name)) byName.set(name, recipient);
  }
  const names = [...byName.keys()].sort((left, right) => right.length - left.length).map(name => name.split(/([ ·])/).map(part => part === ' ' ? '[\\p{Zs}\\t]+' : part === '·' ? '[\\p{Zs}\\t]*[·•・][\\p{Zs}\\t]*' : escapeMention(part)).join(''));
  if (!names.length) return [];
  const start = String.raw`(?:(?<![\p{Script=Latin}\p{M}\p{N}_.+@＠-])|(?<=(?<![\p{Script=Latin}\p{N}_])__))[@＠]`;
  const after = String.raw`(?![\p{Script=Latin}\p{M}\p{N}]|_(?!_(?![\p{Script=Latin}\p{N}_]))|[.-][\p{L}\p{N}_]|[\p{Zs}\t]*[·•・][\p{Zs}\t]*[\p{L}\p{N}])`;
  const matcher = new RegExp(`${start}(${names.join('|')})${after}`, 'giu');
  const ignoredMentionText = new RegExp([
    /^[\p{Zs}\t]*(?<fence>(?<fenceChar>`|~)\k<fenceChar>{2,})[^\r\n]*\r?\n[\s\S]*?(?:^[\p{Zs}\t]*\k<fence>\k<fenceChar>*[\p{Zs}\t]*\r?$|(?![\s\S]))/u.source,
    String.raw`^[\p{Zs}\t]*>[^\n]*`,
    /(?<!`)(?<ticks>`+)(?!`)[\s\S]*?(?<!`)\k<ticks>(?!`)/u.source,
    String.raw`(?<=\]\()[^)\r\n]+`,
    /(?:\b(?:[a-z][a-z\d+.-]*:\/\/|www\.|(?:[a-z\d-]+\.)+[a-z]{2,}(?=[/#?]))|\/)[^\s<>"'`()\[\]，。！？；、：]+/u.source,
  ].join('|'), 'gimu');
  const normalized = text.normalize('NFC');
  const ignored = normalized.matchAll(ignoredMentionText);
  let excluded = ignored.next().value;
  const matched = new Set<string>();
  for (const match of normalized.matchAll(matcher)) {
    const end = match.index + match[0].length;
    while (excluded && excluded.index + excluded[0].length <= match.index) excluded = ignored.next().value;
    if (!excluded || end <= excluded.index) matched.add(normalize(match[1]));
  }
  return [...byName].filter(([name]) => matched.has(name)).map(([, recipient]) => recipient);
}

export function selectNativeGroupRecipients<T extends NativeGroupRecipient>(text: string, recipients: readonly T[], mode: NativeGroupMode = 'auto'): T[] {
  const mentioned = mentionedNativeGroupRecipients(text, recipients);
  return mentioned.length || mode === 'manual' ? mentioned : mode === 'auto' ? [...recipients] : [];
}

export function nativeGroupMentionDraft(text: string): RegExpExecArray | null {
  return /(?:^|[^\p{L}\p{M}\p{N}_.+@＠-])[@＠]([^\s@＠.,!?;:，。！？；：、]*)$/u.exec(text);
}

export function insertNativeGroupMention(text: string, name: string): string {
  const pending = nativeGroupMentionDraft(text);
  return pending ? `${text.slice(0, text.length - pending[1].length - 1)}@${name} ` : text;
}

function readGroupReply(text: string) {
  const reply = text.trim();
  const final = /^\[FINAL\](?:\s|$)/i.exec(reply);
  if (final) return { text: reply.slice(final[0].length).trim(), final: true, targetIds: [] as string[] };
  const handoff = /^\[HANDOFF\][ \t]*(\[[^\r\n]*\])[ \t]*\r?\n/iu.exec(reply);
  if (handoff) {
    try {
      const ids: unknown = JSON.parse(handoff[1]);
      if (Array.isArray(ids) && ids.length && ids.every((id): id is string => typeof id === 'string')) {
        return { text: reply.slice(handoff[0].length).trim(), final: false, targetIds: [...new Set(ids)] };
      }
    } catch { /* Invalid instructions remain visible as ordinary text. */ }
  }
  return { text: reply, final: false, targetIds: [] as string[] };
}

export async function runNativeGroupRound<T extends NativeGroupRecipient>({
  groupName, brief, recipients, mode, coordinatorId, sharedMemory, cancelled, onProgress, onStatus, runTurn, onReply, onHandoff, onFailure, initialAssignments,
}: {
  groupName: string;
  brief: string;
  recipients: readonly T[];
  mode: NativeGroupMode;
  coordinatorId?: string;
  sharedMemory?: string;
  cancelled?: () => boolean;
  onProgress?: (recipient: T, turn: number) => void;
  onStatus?: (recipient: T, state: 'queued' | 'received' | 'working' | 'replied' | 'failed', detail?: string) => void;
  runTurn: (recipient: T, prompt: string, turn: number) => Promise<string>;
  onReply: (recipient: T, text: string, turn: number, final: boolean) => void;
  onHandoff: (recipient: T, target: T, text: string) => void;
  onFailure: (recipient: T, error: unknown, turn: number) => void;
  initialAssignments?: Readonly<Record<string, readonly NativeGroupReply[]>>;
}): Promise<NativeGroupCompletion> {
  const userMentioned = mentionedNativeGroupRecipients(brief, recipients);
  const coordinator = coordinatorId ? recipients.find(member => member.id === coordinatorId) : undefined;
  const coordinatorLed = Boolean(mode === 'auto' && coordinator && userMentioned.length === 0);
  const selected = coordinatorLed && coordinator ? [coordinator] : selectNativeGroupRecipients(brief, recipients, mode);
  const queue: Array<{ recipient: T; assignments: NativeGroupReply[]; roleHint?: 'lead' | 'summary' }> = selected.map(recipient => ({
    recipient,
    assignments: [...(initialAssignments?.[recipient.id] || [])],
    roleHint: coordinatorLed && coordinator && recipient.id === coordinator.id ? 'lead' : undefined,
  }));
  if (!queue.length) return 'no-recipient';
  queue.forEach(item => onStatus?.(item.recipient, 'queued'));
  const queuedRecipientIds = new Set(queue.map(item => item.recipient.id));
  const completedRecipientIds = new Set<string>();
  const replies: NativeGroupReply[] = [];
  let receivedReply = false;
  let delegateSpoke = false;
  let summaryQueued = false;
  for (let turn = 1; queue.length && turn <= NATIVE_GROUP_TURN_LIMIT; turn++) {
    if (cancelled?.()) return 'cancelled';
    const { recipient, assignments, roleHint } = queue.shift()!;
    queuedRecipientIds.delete(recipient.id);
    const teammates = recipients.filter(member => member.id !== recipient.id);
    onProgress?.(recipient, turn);
    onStatus?.(recipient, 'working');
    const prompt = buildNativeGroupPrompt(groupName, recipient.name, brief, replies, teammates.map(member => member.name), { mode, teammates, assignments, coordinatorRole: roleHint, sharedMemory });
    try {
      const reply = readGroupReply(await runTurn(recipient, prompt, turn));
      if (cancelled?.()) return 'cancelled';
      if (!reply.text) throw new Error('智能体未返回可用于协作的文本。');
      completedRecipientIds.add(recipient.id);
      const hasExplicitPendingWork = userMentioned.length > 0 || queue.some(item => item.assignments.length > 0);
      const isNonCoordinatorWorker = Boolean(coordinatorLed && coordinator && recipient.id !== coordinator.id);
      const effectiveFinal = Boolean(
        reply.final &&
        mode === 'auto' &&
        !isNonCoordinatorWorker &&
        (!queue.length || !hasExplicitPendingWork),
      );
      onReply(recipient, reply.text, turn, effectiveFinal);
      onStatus?.(recipient, 'replied');
      if (effectiveFinal) {
        queue.length = 0;
        return 'complete';
      }
      if (coordinator && recipient.id !== coordinator.id) delegateSpoke = true;
      const publicReply = { name: recipient.name, text: reply.text };
      replies.push(publicReply);
      receivedReply = true;
      const targets = mode !== 'auto' || reply.final ? [] : reply.targetIds.length
        ? reply.targetIds.map(id => teammates.find(member => member.id === id)).filter((member): member is T => member !== undefined)
        : mentionedNativeGroupRecipients(reply.text, teammates);
      if (mode === 'auto') for (const target of targets) {
        if (!reply.targetIds.length && completedRecipientIds.has(target.id)) continue;
        onHandoff(recipient, target, reply.text);
        onStatus?.(target, 'queued');
        const queued = queue.find(item => item.recipient.id === target.id);
        if (queued) queued.assignments.push(publicReply);
        else {
          queuedRecipientIds.add(target.id);
          queue.push({ recipient: target, assignments: [publicReply] });
        }
      }
      if (reply.targetIds.length && !targets.length) onFailure(recipient, new Error('交接目标不在当前群组内，已忽略。'), turn);
      if (mode === 'auto' && coordinatorLed && coordinator && !queue.length && delegateSpoke && !summaryQueued && turn < NATIVE_GROUP_TURN_LIMIT && recipient.id !== coordinator.id) {
        summaryQueued = true;
        queue.push({ recipient: coordinator, assignments: [], roleHint: 'summary' });
      }
    } catch (error) {
      if (cancelled?.()) return 'cancelled';
      onStatus?.(recipient, 'failed', error instanceof Error ? error.message : String(error));
      onFailure(recipient, error, turn);
    }
  }
  if (queue.length) return 'limit';
  return mode === 'manual' && receivedReply ? 'waiting' : 'complete';
}

export function withUpdatedGroupMemberBinding<T extends GroupMembers & { nativeMembers?: import('./nativeAgents').NativeBinding[] }>(group: T, binding: import('./nativeAgents').NativeBinding): T {
  if (!group.nativeMembers?.some(member => member.id === binding.id)) return group;
  return { ...group, nativeMembers: group.nativeMembers.map(member => member.id === binding.id ? binding : member) };
}

export function canonicalizeNativeGroupBindings<T extends { nativeMembers?: import('./nativeAgents').NativeBinding[] }>(
  groups: T[],
  bindings: import('./nativeAgents').NativeBinding[],
): T[] {
  const canonical = new Map<string, import('./nativeAgents').NativeBinding>();
  for (const binding of bindings) {
    const key = `${binding.provider}:${binding.accountId}`;
    const current = canonical.get(key);
    if (!current || binding.id === `native:${key}` && current.id !== `native:${key}`) canonical.set(key, binding);
  }
  const canonicalById = new Map<string, import('./nativeAgents').NativeBinding>();
  for (const binding of bindings) canonicalById.set(binding.id, canonical.get(`${binding.provider}:${binding.accountId}`)!);
  return groups.map(group => {
    const members = new Map<string, import('./nativeAgents').NativeBinding>();
    for (const member of group.nativeMembers || []) {
      const primary = canonicalById.get(member.id) || member;
      members.set(primary.id, primary);
    }
    return { ...group, nativeMembers: [...members.values()] };
  });
}

export function clearInterruptedGroupTurns<T extends GroupMembers>(group: T): T {
  return { ...group, nativeGroupPendingMembers: [] };
}

export function withoutGroupMember<T extends GroupMembers>(group: T, memberId: string): T {
  const members = (group.members || []).filter(id => id !== memberId);
  const nativeMembers = (group.nativeMembers || []).filter(member => member.id !== memberId);
  const memberSessions = Object.fromEntries(Object.entries(group.memberSessions || {}).filter(([id]) => id !== memberId));
  const nativeGroupHostSessions = Object.fromEntries(Object.entries(group.nativeGroupHostSessions || {}).filter(([id]) => id !== memberId));
  const nativeGroupMuseSessions = Object.fromEntries(Object.entries(group.nativeGroupMuseSessions || {}).filter(([id]) => id !== memberId));
  return { ...group, members, nativeMembers, memberSessions, nativeGroupHostSessions, nativeGroupMuseSessions };
}

export function groupHasEnoughMembers(group: GroupMembers): boolean {
  return (group.members?.length || 0) + (group.nativeMembers?.length || 0) >= 2;
}

export function buildNativeGroupPrompt(groupName: string, agentName: string, userMessage: string, priorReplies: NativeGroupReply[], roster: string[] = [], collaboration?: {
  mode: NativeGroupMode;
  teammates: readonly NativeGroupRecipient[];
  assignments: NativeGroupReply[];
  coordinatorRole?: 'lead' | 'summary';
  sharedMemory?: string;
}): string {
  const shared = priorReplies
    .slice(-8)
    .filter(reply => reply.text.trim())
    .map(reply => `【${reply.name}】\n${reply.text.trim()}`)
    .join('\n\n');
  const assignments = collaboration?.assignments.map(reply => `【${reply.name}】\n${reply.text}`).join('\n\n');
  const coordinatorNote = collaboration?.coordinatorRole === 'lead'
    ? '你是本群的总协调机器人，用户本条消息未点名具体成员，请先由你统筹：简单问题直接回答（首行加 [FINAL]），需要分工时用 @精确成员名 或首行 [HANDOFF] ["成员ID"] 分派成员处理。'
    : collaboration?.coordinatorRole === 'summary'
      ? '你是本群的总协调机器人。以上成员已完成分派执行，请综合所有回复向用户给出最终汇总结论，并在首行写 [FINAL]。'
      : '';
  const teammatesCount = collaboration?.teammates.length || 0;
  const finalHint = collaboration?.coordinatorRole === 'summary' || collaboration?.coordinatorRole === 'lead' || teammatesCount === 0
    ? '如已完成并交付最终结果，首行写 [FINAL]，下一行给出结论。'
    : '请只回答你负责的部分；若群内还有其他成员待回复或另有汇总安排，请不要在首行写 [FINAL]。只有当你确定全部讨论都已结束且无需其他成员继续时才写 [FINAL]。';
  const rules = collaboration?.mode === 'auto'
    ? `${coordinatorNote ? `${coordinatorNote} ` : ''}用户面向全群或直接向你提问时，请从你的职责出发给出具体回答；只有确实需要另一位成员接手时才交接。回复正文提及 @精确成员名会自动将已完成的任务交给该成员；也可在首行写 [HANDOFF] 后跟该成员 ID 的 JSON 数组，下一行写明要执行的任务。仅用于派单的开头 @成员 指令不一定触发交接；汇报结果、引用内容、致谢、代码块、链接与网址中的提及不会交接。被交接成员会看到当前任务和你的公开回复。可交接成员：${roster.join('、') || '无'}。成员 ID：${JSON.stringify(collaboration.teammates.map(member => [member.name, member.id]))}。${finalHint}`
    : `只回复用户，不交接。可交接成员：${roster.join('、') || '无'}。`;
  const sharedBlock = collaboration?.sharedMemory?.trim() ? `\n\n${collaboration.sharedMemory.trim()}` : '';
  return `你是协作群「${groupName}」中的智能体「${agentName}」。只处理当前轮次，不读取其他成员私聊历史。仅依据用户要求和下列群内公开内容，不分享私聊或凭据。${rules}${sharedBlock}\n\n用户消息：\n${userMessage.trim()}${shared ? `\n\n群内此前智能体公开回复：\n${shared}` : ''}${assignments ? `\n\n分配给你的任务：\n${assignments}` : ''}`;
}
