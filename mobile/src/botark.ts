export type BotArkPlatform = 'meta-muse' | 'grok' | 'hark' | 'dot' | 'hermes' | 'antigravity' | 'cue' | 'ds-bot';
export type BotArkMessage = { id: string; botId: string; accountId: string; role: 'user' | 'bot'; text: string; createdAt: number; delivery?: string; error?: string };
export type BotArkSnapshot = {
  version: 1;
  updatedAtMs: number;
  hostName: string;
  selectedBotId: string | null;
  groups: { id: string; name: string; collapsed: boolean }[];
  bots: { id: string; platformId: BotArkPlatform; name: string; avatar?: string; avatarShape?: string; avatarColor?: string; emoji?: string; groupId: string; pinned?: boolean; activeAccountId: string; activeSessionId?: string; lastActivityAt: number }[];
  accounts: Record<string, { id: string; platformId: BotArkPlatform; displayName: string; handle: string; status: string; statusDetail?: string }>;
  messages: Record<string, BotArkMessage[]>;
  approvals: Record<string, unknown[]>;
};
export type BotArkPair = { baseUrl: string; deviceToken: string; deviceId: string; hostName: string; fingerprint: string };
export type BotArkEvent = { type: 'snapshot'; snapshot: BotArkSnapshot } | { type: 'message_delta'; botId: string; accountId: string; messageId: string; text: string } | { type: 'message'; botId: string; message: BotArkMessage } | { type: 'typing'; botId: string; isTyping: boolean } | { type: 'status'; accountId: string; status: string; detail?: string };
export type BotArkCollaborationGroup = { id: string; name: string; members: string[]; moderatorBotId: string };
export type BotArkCollaborationResult = { startedAt: number; replies: { botId: string; botName: string; text: string }[]; missing: string[]; deliveryFailures: string[]; synthesisReply?: string; synthesisTimedOut?: boolean; synthesisFailure?: string };

export function parseBotArkPairingUri(raw: string): { hosts: string[]; port: number; token: string; key: string; name: string; fingerprint: string } {
  let url: URL;
  try { url = new URL(raw.trim()); } catch { throw new Error('配对链接格式无效。'); }
  if (url.protocol !== 'botark:' || url.hostname !== 'pair') throw new Error('这不是 BotArk Desktop 配对链接。');
  const hosts = (url.searchParams.get('hosts') || '').split(',').map(host => host.trim()).filter(Boolean);
  const port = Number(url.searchParams.get('port'));
  const token = (url.searchParams.get('token') || '').trim();
  const key = (url.searchParams.get('key') || '').trim();
  const name = (url.searchParams.get('name') || 'BotArk Desktop').trim();
  const fingerprint = (url.searchParams.get('fp') || '').trim();
  if (!hosts.length || !Number.isInteger(port) || port < 1 || port > 65535 || !token || !key) throw new Error('配对链接缺少主机、端口或一次性配对凭据。');
  return { hosts, port, token, key, name, fingerprint };
}

function origin(host: string, port: number): string {
  const url = new URL(host.includes('://') ? host : `http://${host}`);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('BotArk 主机地址协议无效。');
  if (url.port) return url.origin;
  url.port = String(port);
  return url.origin;
}

export async function pairBotArk(raw: string): Promise<{ pair: BotArkPair; snapshot: BotArkSnapshot }> {
  const pairing = parseBotArkPairingUri(raw);
  let lastError: unknown;
  for (const host of pairing.hosts) {
    const baseUrl = origin(host, pairing.port);
    try {
      const response = await fetch(`${baseUrl}/api/mobile/v1/pair`, {
        method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ pairToken: pairing.token, deviceName: 'Hermes Bot', deviceModel: 'iOS' }),
      });
      const body = await response.json() as { ok?: boolean; message?: string; deviceId?: string; deviceToken?: string; hostName?: string; fp?: string; snapshot?: BotArkSnapshot };
      if (!response.ok || !body.ok || !body.deviceToken || !body.deviceId || !body.snapshot) throw new Error(body.message || `配对失败（HTTP ${response.status}）。`);
      if (pairing.fingerprint && body.fp && pairing.fingerprint !== body.fp) throw new Error('桌面指纹与配对链接不一致，请在 BotArk Desktop 核对后重试。');
      return { pair: { baseUrl, deviceToken: body.deviceToken, deviceId: body.deviceId, hostName: body.hostName || pairing.name, fingerprint: body.fp || pairing.fingerprint }, snapshot: body.snapshot };
    } catch (error) { lastError = error; }
  }
  throw lastError instanceof Error ? lastError : new Error('无法连接 BotArk Desktop。');
}

export async function fetchBotArkSnapshot(pair: BotArkPair): Promise<BotArkSnapshot> {
  const response = await fetch(`${pair.baseUrl}/api/mobile/v1/snapshot`, { headers: { Accept: 'application/json', Authorization: `Bearer ${pair.deviceToken}` } });
  const body = await response.json() as { ok?: boolean; message?: string; snapshot?: BotArkSnapshot };
  if (!response.ok || !body.ok || !body.snapshot) throw new Error(body.message || `读取桌面快照失败（HTTP ${response.status}）。`);
  return body.snapshot;
}

export async function sendBotArkMessage(pair: BotArkPair, botId: string, text: string): Promise<void> {
  const response = await fetch(`${pair.baseUrl}/api/mobile/v1/bots/${encodeURIComponent(botId)}/send`, {
    method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${pair.deviceToken}` },
    body: JSON.stringify({ text, clientMessageId: `hermes_${Date.now()}_${Math.random().toString(36).slice(2, 10)}` }),
  });
  const body = await response.json() as { ok?: boolean; message?: string };
  if (!response.ok || !body.ok) throw new Error(body.message || `消息未发送（HTTP ${response.status}）。`);
}

export async function synthesizeBotArkReplies(pair: BotArkPair, botId: string, groupName: string, prompt: string, replies: { botName: string; text: string }[], timeoutMs = 30000): Promise<string | undefined> {
  const snapshot = await fetchBotArkSnapshot(pair);
  const baseline = new Set((snapshot.messages[botId] || []).map(message => message.id));
  const marker = `hermes-summary-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const evidence = replies.map(reply => `【${reply.botName}】\n${reply.text}`).join('\n\n');
  await sendBotArkMessage(pair, botId, `你是协作群「${groupName}」主持人。综合以下各平台成员的本轮真实回复，标注共识、分歧和未验证事项，不得编造意见。\n总结编号：${marker}\n原任务：${prompt}\n\n${evidence || '没有成员回复。'}`);
  const deadline = Date.now() + Math.max(1000, timeoutMs);
  while (Date.now() < deadline) {
    const current = await fetchBotArkSnapshot(pair);
    const messages = current.messages[botId] || [];
    const task = messages.find(message => message.role === 'user' && message.text.includes(marker));
    if (task) {
      const reply = messages.filter(message => message.role === 'bot' && !baseline.has(message.id) && message.createdAt >= task.createdAt).sort((left, right) => right.createdAt - left.createdAt)[0];
      if (reply?.text.trim()) return reply.text.trim();
    }
    await new Promise(resolve => setTimeout(resolve, Math.min(2500, Math.max(1, deadline - Date.now()))));
  }
  return undefined;
}

export async function runSingleBotCollaboration(pair: BotArkPair, botId: string, groupName: string, prompt: string, timeoutMs = 90000): Promise<{ botId: string; botName: string; text: string } | undefined> {
  const before = await fetchBotArkSnapshot(pair);
  const baseline = new Set((before.messages[botId] || []).map(message => message.id));
  const marker = `hermes-task-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  await sendBotArkMessage(pair, botId, `协作群「${groupName}」成员任务。请给出独立结论、依据和不确定点。任务编号：${marker}\n\n${prompt}`);
  const deadline = Date.now() + Math.max(1000, timeoutMs);
  while (Date.now() < deadline) {
    const current = await fetchBotArkSnapshot(pair);
    const messages = current.messages[botId] || [];
    const task = messages.find(message => message.role === 'user' && message.text.includes(marker));
    if (task) {
      const reply = messages.filter(message => message.role === 'bot' && !baseline.has(message.id) && message.createdAt >= task.createdAt).sort((left, right) => right.createdAt - left.createdAt)[0];
      if (reply?.text.trim()) return { botId, botName: current.bots.find(bot => bot.id === botId)?.name || botId, text: reply.text.trim() };
    }
    await new Promise(resolve => setTimeout(resolve, Math.min(3000, Math.max(1, deadline - Date.now()))));
  }
  return undefined;
}

export async function runBotArkCollaboration(
  pair: BotArkPair,
  group: BotArkCollaborationGroup,
  prompt: string,
  options: { timeoutMs?: number; pollMs?: number; synthesize?: boolean; onProgress?: (result: BotArkCollaborationResult) => void } = {},
): Promise<BotArkCollaborationResult> {
  const startedAt = Date.now();
  const timeoutMs = Math.max(1000, options.timeoutMs ?? 90000);
  const pollMs = Math.max(250, options.pollMs ?? 3000);
  const snapshot = await fetchBotArkSnapshot(pair);
  const baselineIds = new Set(Object.values(snapshot.messages).flatMap(messages => messages.map(message => message.id)));
  const knownBots = new Map(snapshot.bots.map(bot => [bot.id, bot.name]));
  const members = [...new Set(group.members)].filter(id => knownBots.has(id));
  if (members.length < 2 || !members.includes(group.moderatorBotId)) throw new Error('协作群成员或主持智能体已失效，请检查群组设置。');
  const roundId = `hermes-collab-${startedAt}-${Math.random().toString(36).slice(2, 10)}`;
  const memberPrompts = new Map(members.map(botId => [botId,
    `你是协作群「${group.name}」成员。请独立完成以下任务，给出结论、依据和不确定点；不要声称看到了其他成员的答案，稍后将由主持人汇总。\n\n任务编号：${roundId}\n任务：\n${prompt}`]));
  const result: BotArkCollaborationResult = { startedAt, replies: [], missing: [...members], deliveryFailures: [] };
  const deliveries = await Promise.allSettled(members.map(botId => sendBotArkMessage(pair, botId, memberPrompts.get(botId)!)));
  result.deliveryFailures = deliveries.flatMap((delivery, index) => delivery.status === 'rejected'
    ? [`${knownBots.get(members[index]!) || members[index]}: ${delivery.reason instanceof Error ? delivery.reason.message : String(delivery.reason)}`]
    : []);
  const deadline = Date.now() + timeoutMs;
  do {
    const current = await fetchBotArkSnapshot(pair);
    result.replies = members.flatMap(botId => {
      const messages = current.messages[botId] || [];
      const echoedTask = messages.filter(message => message.role === 'user' && message.text.includes(roundId))
        .sort((left, right) => left.createdAt - right.createdAt)[0];
      if (!echoedTask) return [];
      const reply = messages.filter(message => message.role === 'bot' && !baselineIds.has(message.id) && message.createdAt >= echoedTask.createdAt)
        .sort((left, right) => right.createdAt - left.createdAt)[0];
      return reply?.text.trim() ? [{ botId, botName: knownBots.get(botId) || botId, text: reply.text.trim() }] : [];
    });
    result.missing = members.filter(botId => !result.replies.some(reply => reply.botId === botId));
    options.onProgress?.(result);
    if (!result.missing.length || Date.now() >= deadline) break;
    await new Promise(resolve => setTimeout(resolve, Math.min(pollMs, Math.max(1, deadline - Date.now()))));
  } while (Date.now() < deadline);

  if (options.synthesize === false) return result;
  const moderator = knownBots.get(group.moderatorBotId) || group.moderatorBotId;
  const evidence = result.replies.map(reply => `【${reply.botName}】\n${reply.text}`).join('\n\n');
  const omissions = result.missing.map(id => knownBots.get(id) || id).join('、');
  const synthesisId = `${roundId}-summary`;
  try {
    await sendBotArkMessage(pair, group.moderatorBotId,
      `你是协作群「${group.name}」主持人。请综合成员本轮的真实回复，标注共识、分歧、建议及未验证事项。不得编造缺失成员的意见。\n\n总结编号：${synthesisId}\n原任务：\n${prompt}\n\n成员回复：\n${evidence || '目前尚未收到成员回复。'}\n\n${omissions ? `未在时限内收到回复的成员：${omissions}。` : '已收到所有成员回复。'}`);
    const synthesisDeadline = Date.now() + Math.min(30000, timeoutMs);
    while (Date.now() < synthesisDeadline) {
      const current = await fetchBotArkSnapshot(pair);
      const messages = current.messages[group.moderatorBotId] || [];
      const taskIndex = messages.findIndex(message => message.role === 'user' && message.text.includes(synthesisId));
      if (taskIndex >= 0) {
        const nextUserIndex = messages.findIndex((message, index) => index > taskIndex && message.role === 'user');
        const reply = messages.slice(taskIndex + 1, nextUserIndex < 0 ? undefined : nextUserIndex)
          .filter(message => message.role === 'bot' && message.text.trim())
          .sort((left, right) => right.createdAt - left.createdAt)[0];
        if (reply) { result.synthesisReply = reply.text.trim(); break; }
      }
      await new Promise(resolve => setTimeout(resolve, Math.min(pollMs, Math.max(1, synthesisDeadline - Date.now()))));
    }
    if (!result.synthesisReply) result.synthesisTimedOut = true;
  } catch (error) {
    result.synthesisFailure = `${moderator}: ${error instanceof Error ? error.message : String(error)}`;
  }
  return result;
}

export function botArkWebSocketUrl(pair: BotArkPair): string {
  const url = new URL('/api/mobile/v1/ws', pair.baseUrl);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  url.searchParams.set('token', pair.deviceToken);
  return url.toString();
}
