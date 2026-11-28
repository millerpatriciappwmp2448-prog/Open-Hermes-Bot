export function museEventName(value: Record<string, any>): string {
  return String(value.event || value.event_name || value.name || '');
}

export function museEventSequence(value: Record<string, any>): number {
  const row = museEventPayload(value);
  const candidate = row.seq ?? row.sequence ?? row.event_seq ?? row.eventSequence;
  const sequence = typeof candidate === 'number' ? candidate : Number(candidate);
  return Number.isFinite(sequence) && sequence > 0 ? sequence : 0;
}

export function museEventActivityCode(value: Record<string, any>): string {
  const row = museEventPayload(value);
  return String(row.activity_code || row.activityCode || row.status || row.state || '').trim().toLowerCase();
}

export function museActivityBusy(code: string, explicitBusy?: unknown): boolean {
  if (typeof explicitBusy === 'boolean') return explicitBusy;
  const normalized = code.trim().toLowerCase();
  if (!normalized) return false;
  return !['idle', 'online', 'completed', 'complete', 'finished', 'done', 'ready'].includes(normalized);
}

export function museTurnCanSettle(activityCode: string, completedMessages: number, hasIncompleteMessage: boolean): boolean {
  return completedMessages > 0 && !hasIncompleteMessage && !museActivityBusy(activityCode);
}

function nestedObject(value: unknown): Record<string, any> {
  return value && typeof value === 'object' ? value as Record<string, any> : {};
}

/** Extract history/event rows from the gateway's changing envelope shapes. */
export function museHistoryEvents(value: unknown): Record<string, any>[] {
  const visit = (candidate: unknown, depth = 0): Record<string, any>[] => {
    if (!candidate || depth > 6) return [];
    if (Array.isArray(candidate)) return candidate.filter(row => row && typeof row === 'object') as Record<string, any>[];
    if (typeof candidate !== 'object') return [];
    const row = candidate as Record<string, any>;
    for (const key of ['chat_events', 'events', 'messages', 'items']) {
      if (Array.isArray(row[key])) return row[key].filter((item: unknown) => item && typeof item === 'object') as Record<string, any>[];
    }
    for (const key of ['result', 'data', 'history', 'payload']) {
      const nested = visit(row[key], depth + 1);
      if (nested.length) return nested;
    }
    return [];
  };
  return visit(value);
}

/** Muse events put routing fields at different levels across gateway versions. */
export function museEventPayload(value: Record<string, any>): Record<string, any> {
  const payload = nestedObject(value.payload);
  const message = nestedObject(value.message || payload.message);
  const context = nestedObject(value.chat_context || payload.chat_context || message.chat_context);
  return { ...value, ...payload, ...message, chat_context: context };
}

export function museEventSessionId(value: Record<string, any>): string {
  const row = museEventPayload(value);
  const context = nestedObject(row.chat_context);
  return String(row.session_id || row.sessionId || row.thread_id || row.threadId || context.session_id || context.sessionId || context.thread_id || context.threadId || '');
}

export function museEventUserMessageId(value: Record<string, any>): string {
  const row = museEventPayload(value);
  const context = nestedObject(row.chat_context);
  return String(row.user_message_id || row.userMessageId || row.parent_message_id || row.parentMessageId || context.user_message_id || context.userMessageId || context.parent_message_id || context.parentMessageId || '');
}

export function museEventMessageId(value: Record<string, any>): string {
  const row = museEventPayload(value);
  const context = nestedObject(row.chat_context);
  return String(row.message_id || row.messageId || row.id || context.message_id || context.messageId || context.id || '');
}

export function museEventText(name: string, payload: Record<string, any>): string {
  payload = museEventPayload(payload);
  const message = payload.message && typeof payload.message === 'object' ? payload.message as Record<string, any> : {};
  const transcript = payload.transcript && typeof payload.transcript === 'object' ? payload.transcript as Record<string, any> : {};
  const transcriptMessages = Array.isArray(transcript.messages) ? transcript.messages : [];
  const fromTranscript = transcriptMessages
    .filter((row: any) => !row?.role || row.role === 'assistant')
    .map((row: any) => {
      if (typeof row?.content === 'string') return row.content;
      if (!Array.isArray(row?.content)) return '';
      return row.content.map((part: any) => typeof part?.text === 'string' ? part.text : typeof part?.markdown === 'string' ? part.markdown : '').filter(Boolean).join('\n\n');
    }).filter(Boolean).join('\n\n');
  const content = payload.content ?? message.content;
  const fromContent = Array.isArray(content)
    ? content.map((part: any) => typeof part?.text === 'string' ? part.text : typeof part?.markdown === 'string' ? part.markdown : '').filter(Boolean).join('\n\n')
    : typeof content === 'string' ? content : '';
  if (name === 'delta.text_append') return typeof payload.text === 'string' ? payload.text : '';
  if (name === 'delta.message_done' || name === 'message.assistant' || name === 'message.user') {
    const text = String(fromTranscript || payload.display_text || payload.markdown || fromContent || payload.text || message.text || '');
    return text.replace(/\[\[hatch_widget:[^\]]+\]\]/g, '').trim();
  }
  return '';
}

export function museStreamAck(body: string): Record<string, any> | null {
  for (const line of body.split(/\r?\n/).map(value => value.trim()).filter(Boolean)) {
    try {
      const value = JSON.parse(line);
      if (!value || typeof value !== 'object' || value.type === 'event') continue;
      return value as Record<string, any>;
    } catch { continue; }
  }
  return null;
}

export function museStreamAckError(body: string): string | null {
  const ack = museStreamAck(body);
  if (!ack) return 'Muse 未确认本次消息发送。';
  if (ack.ok === false || ack.success === false) return String(ack.error || ack.message || 'Muse 拒绝了本次消息。');
  const result = ack.result && typeof ack.result === 'object' ? ack.result as Record<string, any> : {};
  if (!ack.session_id && !ack.sessionId && !result.session_id && !result.sessionId && !ack.message_id && !ack.user_message_id && !result.message_id && !result.user_message_id) {
    return 'Muse 返回的发送确认缺少会话或消息 ID。';
  }
  return null;
}

export function museAssistantReplyAfterAck(body: string, userMessageId: string): string {
  const candidates: Record<string, any>[] = [];
  try { candidates.push(JSON.parse(body)); } catch {
    for (const line of body.split(/\r?\n/).map(value => value.trim()).filter(Boolean)) {
      try { candidates.push(JSON.parse(line)); } catch { /* Ignore non-JSON framing. */ }
    }
  }
  const events = candidates.flatMap(value => museHistoryEvents(value));
  const payloadOf = (row: Record<string, any>) => museEventPayload(row);
  const userIndex = events.findIndex(event => {
    const row = payloadOf(event);
    const type = String(event.event || event.event_name || event.type || '').toLowerCase();
    const role = String(row.role || row.author_role || '').toLowerCase();
    return (type === 'message.user' || role === 'user') && String(row.message_id || row.user_message_id || row.id || '') === userMessageId;
  });
  if (userIndex < 0) return '';
  const replies: string[] = [];
  for (const event of events.slice(userIndex + 1)) {
    const row = payloadOf(event);
    const type = String(event.event || event.event_name || event.type || '').toLowerCase();
    if (type === 'message.user' || String(row.role || row.author_role || '').toLowerCase() === 'user') break;
    if (type !== 'message.assistant' && type !== 'delta.message_done' && String(row.role || row.author_role || '').toLowerCase() !== 'assistant') continue;
    const parentId = String(row.user_message_id || row.reply_to_message_id || row.parent_message_id || '');
    if (parentId && parentId !== userMessageId) continue;
    const text = museEventText(type === 'delta.message_done' ? type : 'message.assistant', row);
    if (text && replies[replies.length - 1] !== text) replies.push(text);
  }
  return replies.join('\n\n').trim();
}