import type { MessageArtifact } from './data';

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

/** Detect pre-tool commentary assistant messages that precede the real final reply. */
export function isMuseCommentaryEvent(value: Record<string, any>): boolean {
  if (!value || typeof value !== 'object') return false;
  const payload = nestedObject(value.payload);
  const message = nestedObject(value.message || payload.message);
  for (const holder of [value, payload, message]) {
    const meta = nestedObject(holder.metadata);
    if (
      meta.public_commentary ||
      meta.publicCommentary ||
      String(meta.message_kind || meta.messageKind || '').trim().toLowerCase() === 'commentary' ||
      String(meta.recipient || '').trim().toLowerCase() === 'commentary'
    ) {
      return true;
    }
  }
  return false;
}

export function museTurnCanSettle(activityCode: string, completedMessages: number, hasIncompleteMessage: boolean): boolean {
  return completedMessages > 0 && !hasIncompleteMessage && !museActivityBusy(activityCode);
}

const MUSE_TOOL_EVENT_RE = /(?:^|\.)(?:tool|remote_tool|function|call|action|search|browser|command|shell|terminal|code_exec|mcp)(?:[._-]|$)/i;
const MUSE_TOOL_DONE_RE = /(?:done|complete|completed|finish|finished|end|ended|result|output|error|failed|cancelled)$/i;

/** Extract live tool name & running/done state from Muse gateway tool/delta events. */
export function museEventToolInfo(
  name: string,
  value: Record<string, any>,
): { name: string; status: 'running' | 'done' } | null {
  const eventName = String(name || '').trim();
  if (!eventName || eventName === 'agent.status' || eventName === 'delta.text_append' || eventName === 'delta.message_start' || eventName === 'delta.message_done' || eventName === 'message.assistant' || eventName === 'message.user') {
    return null;
  }
  const row = museEventPayload(value);
  const toolObj = row.tool && typeof row.tool === 'object' ? row.tool as Record<string, any> : {};
  const callObj = row.tool_call && typeof row.tool_call === 'object' ? row.tool_call as Record<string, any> : {};
  const rawName = String(
    row.tool_name ||
    row.toolName ||
    toolObj.name ||
    toolObj.tool_name ||
    callObj.name ||
    callObj.tool_name ||
    row.function_name ||
    row.command_name ||
    (typeof row.tool === 'string' ? row.tool : '') ||
    (MUSE_TOOL_EVENT_RE.test(eventName) ? (row.name || row.title || row.label || '') : ''),
  ).trim();
  if (!rawName && !MUSE_TOOL_EVENT_RE.test(eventName)) return null;
  const rawStatus = String(row.status || row.state || toolObj.status || callObj.status || '').trim().toLowerCase();
  const isDone =
    MUSE_TOOL_DONE_RE.test(eventName) ||
    ['done', 'completed', 'complete', 'finished', 'success', 'succeeded', 'failed', 'error', 'cancelled'].includes(rawStatus);
  const label = rawName || eventName.replace(/^(?:delta|remote|agent)\./i, '');
  return { name: label, status: isDone ? 'done' : 'running' };
}

/** Friendly Chinese activity status key for Muse `agent.status` busy codes (pass through `t()` in UI). */
export function museActivityLabelKey(code: string): string {
  const normalized = String(code || '').trim().toLowerCase();
  if (!normalized || !museActivityBusy(normalized)) return '';
  if (/brows|navigate|page|computer|screen/.test(normalized)) return '正在浏览网页与电脑';
  if (/search|web|lookup|query/.test(normalized)) return '正在联网搜索';
  if (/code|exec|run|bash|shell|terminal|script|build|test/.test(normalized)) return '正在运行代码与命令';
  if (/tool|mcp|call|plugin/.test(normalized)) return '正在调用工具';
  if (/subagent|delegate|wait/.test(normalized)) return '正在等待子智能体协作';
  if (/plan|reason|think|analy/.test(normalized)) return '正在深度思考';
  if (/write|edit|file|read|doc/.test(normalized)) return '正在读写文件';
  return '正在处理任务';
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
  return String(
    row.message_id ||
    row.messageId ||
    row.host_message_id ||
    row.hostMessageId ||
    row.id ||
    context.message_id ||
    context.messageId ||
    context.host_message_id ||
    context.hostMessageId ||
    context.id ||
    '',
  );
}

/** Extract Unix epoch milliseconds from a Muse history/gateway event when present. */
export function museEventTimestampMs(value: Record<string, any>): number | undefined {
  const row = museEventPayload(value);
  const candidates = [
    value.ts_ms,
    value.timestamp_ms,
    value.occurred_at_ms,
    row.ts_ms,
    row.timestamp_ms,
    row.occurred_at_ms,
    row.created_at_ms,
    row.createdAtMs,
    row.timestamp,
    row.occurred_at,
    row.created_at,
    row.createdAt,
    value.timestamp,
    value.occurred_at,
    value.created_at,
  ];
  for (const raw of candidates) {
    if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
      return raw < 1e12 ? Math.round(raw * 1000) : Math.round(raw);
    }
    if (typeof raw === 'string' && raw.trim()) {
      const asNum = Number(raw.trim());
      if (Number.isFinite(asNum) && asNum > 0) {
        return asNum < 1e12 ? Math.round(asNum * 1000) : Math.round(asNum);
      }
      const parsed = Date.parse(raw.trim());
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
  }
  return undefined;
}

function normalizeNativeCompareText(text: string): string {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

/**
 * Merge authoritative cloud history with local in-memory messages without duplicating
 * messages already sent/replied in the current session, while preserving local errors,
 * notices, and unsynced in-flight turns.
 */
export function mergeNativeHistoryMessages<T extends { id: string; from: string; text: string; failed?: boolean; notice?: boolean; kind?: string; createdAt?: number; attachment?: { name?: string } }>(
  history: T[],
  existing: T[],
  historyPrefix: 'muse-history:' | 'cue-history:',
): T[] {
  const allHistoryIds = new Set(history.map(row => row.id));
  const allHistoryAssistantNorms = new Set(
    history.filter(row => row.from !== 'user').map(row => normalizeNativeCompareText(row.text)).filter(Boolean),
  );
  const maxHistoryCreatedAt = history.reduce(
    (max, row) => (typeof row.createdAt === 'number' && Number.isFinite(row.createdAt) && row.createdAt > max ? row.createdAt : max),
    0,
  );
  let lastSyncedHistoryIdxInExisting = -1;
  for (let i = existing.length - 1; i >= 0; i -= 1) {
    const row = existing[i];
    if (!row.id.startsWith(historyPrefix)) continue;
    const norm = normalizeNativeCompareText(row.text);
    if (allHistoryIds.has(row.id) || (row.from !== 'user' && norm && allHistoryAssistantNorms.has(norm))) {
      lastSyncedHistoryIdxInExisting = i;
      break;
    }
  }
  const liveEntries = existing
    .map((row, origIdx) => ({ row, origIdx }))
    .filter(({ row }) => !row.id.startsWith(historyPrefix));
  let lastHistoryUserIdx = -1;
  for (let i = history.length - 1; i >= 0; i -= 1) {
    if (history[i].from === 'user') {
      lastHistoryUserIdx = i;
      break;
    }
  }
  const trailingHistory = history.slice(lastHistoryUserIdx + 1);
  const trailingAssistantTexts = trailingHistory
    .filter(h => h.from !== 'user')
    .map(h => normalizeNativeCompareText(h.text))
    .filter(Boolean);

  let lastExistingUserIdx = -1;
  for (let i = existing.length - 1; i >= 0; i -= 1) {
    if (existing[i].from === 'user') {
      lastExistingUserIdx = i;
      break;
    }
  }
  const existingTrailingHistory = existing
    .slice(lastExistingUserIdx + 1)
    .filter(
      row =>
        row.id.startsWith(historyPrefix) &&
        row.from !== 'user' &&
        !row.failed &&
        !row.notice &&
        normalizeNativeCompareText(row.text).length > 0,
    );

  const remainingLive: T[] = [];
  if (liveEntries.length) {
    // Build multiset counts from cloud history so repeated identical prompts
    // only deduplicate as many times as history contains them.
    const counts = new Map<string, number>();
    const assistantCounts = new Map<string, number>();
    let lastHistoryAssistantCreatedAt = 0;
    for (const row of history) {
      if (row.from !== 'user' && !row.failed && !row.notice && typeof row.createdAt === 'number' && Number.isFinite(row.createdAt)) {
        if (row.createdAt > lastHistoryAssistantCreatedAt) lastHistoryAssistantCreatedAt = row.createdAt;
      }
      const norm = normalizeNativeCompareText(row.text);
      if (!norm) continue;
      const key = `${row.from}::${norm}`;
      counts.set(key, (counts.get(key) || 0) + 1);
      if (row.from !== 'user') {
        assistantCounts.set(norm, (assistantCounts.get(norm) || 0) + 1);
      }
    }
    let lastLiveSuccessIdx = -1;
    let lastFailedIdx = -1;
    for (let i = 0; i < liveEntries.length; i += 1) {
      const item = liveEntries[i].row;
      if (item.failed) lastFailedIdx = i;
      else if (item.from !== 'user' && !item.notice && normalizeNativeCompareText(item.text).length > 0) {
        lastLiveSuccessIdx = i;
      }
    }
    let seenUnsyncedUserTurn = false;
    for (let i = 0; i < liveEntries.length; i += 1) {
      const { row, origIdx } = liveEntries[i];
      if (row.notice) {
        remainingLive.push(row);
        continue;
      }
      if (row.failed) {
        // Drop stale failure bubbles once a newer successful reply exists (locally or in cloud history),
        // and collapse multiple stacked error cards down to the single latest failure.
        if (lastLiveSuccessIdx > i) continue;
        if (
          lastHistoryAssistantCreatedAt > 0 &&
          typeof row.createdAt === 'number' &&
          Number.isFinite(row.createdAt) &&
          row.createdAt < lastHistoryAssistantCreatedAt
        ) {
          continue;
        }
        if (i < lastFailedIdx) continue;
        remainingLive.push(row);
        continue;
      }
      if (history.length > 0 && origIdx < lastSyncedHistoryIdxInExisting) {
        continue;
      }
      if (
        maxHistoryCreatedAt > 0 &&
        typeof row.createdAt === 'number' &&
        Number.isFinite(row.createdAt) &&
        row.createdAt < maxHistoryCreatedAt
      ) {
        continue;
      }
      const norm = normalizeNativeCompareText(row.text);
      if (row.from === 'user') {
        const key = `${row.from}::${norm}`;
        const available = counts.get(key) || 0;
        if (available > 0) {
          counts.set(key, available - 1);
          continue;
        }
        seenUnsyncedUserTurn = true;
        remainingLive.push(row);
        continue;
      }
      if (!seenUnsyncedUserTurn) {
        const key = `${row.from}::${norm}`;
        const available = counts.get(key) || 0;
        if (available > 0) {
          counts.set(key, available - 1);
          if (norm) assistantCounts.set(norm, Math.max(0, (assistantCounts.get(norm) || 0) - 1));
          continue;
        }
        const availAssistant = norm ? (assistantCounts.get(norm) || 0) : 0;
        if (availAssistant > 0) {
          assistantCounts.set(norm, availAssistant - 1);
          continue;
        }
        if (norm) {
          const supersededByFullReply = trailingAssistantTexts.some(
            hNorm =>
              hNorm.length > norm.length &&
              ((norm.length >= 2 && hNorm.startsWith(norm)) || (norm.length >= 6 && hNorm.includes(norm))),
          );
          if (supersededByFullReply) continue;
        }
      }
      // Also match attachment bubbles whose prompt text was echoed into history
      if (row.kind === 'attachment' && row.attachment?.name) {
        const attachName = normalizeNativeCompareText(row.attachment.name);
        const matchedAttach = history.some(
          h => h.from === row.from && normalizeNativeCompareText(h.text).includes(attachName),
        );
        if (matchedAttach) continue;
      }
      remainingLive.push(row);
    }
  }

  const preservedSyncedTrailing: T[] = [];
  if (existingTrailingHistory.length > 0) {
    const maxExistingTrailingCreatedAt = existingTrailingHistory.reduce(
      (max, row) => (typeof row.createdAt === 'number' && Number.isFinite(row.createdAt) && row.createdAt > max ? row.createdAt : max),
      0,
    );
    const historyClearlyNewer =
      maxHistoryCreatedAt > 0 &&
      maxExistingTrailingCreatedAt > 0 &&
      maxExistingTrailingCreatedAt <= maxHistoryCreatedAt;
    const lastExistingUserText = lastExistingUserIdx >= 0 ? normalizeNativeCompareText(existing[lastExistingUserIdx].text) : '';
    const lastHistoryUserText = lastHistoryUserIdx >= 0 ? normalizeNativeCompareText(history[lastHistoryUserIdx].text) : '';
    const endsOnMatchingUser =
      history.length > 0 &&
      history[history.length - 1].from === 'user' &&
      (!lastExistingUserText || !lastHistoryUserText || lastExistingUserText === lastHistoryUserText);
    const lastHistoryRow = history.length > 0 ? history[history.length - 1] : undefined;
    const lastHistoryIdxInExisting = lastHistoryRow
      ? existing.findIndex(
          r =>
            r.id === lastHistoryRow.id ||
            (r.from === lastHistoryRow.from &&
              normalizeNativeCompareText(r.text) === normalizeNativeCompareText(lastHistoryRow.text)),
        )
      : -1;
    const existingTrailingStartIdx = lastExistingUserIdx + 1;
    const existingStrictlyAheadOfHistory = Boolean(
      lastHistoryRow &&
      lastHistoryIdxInExisting >= 0 &&
      lastHistoryIdxInExisting < existingTrailingStartIdx &&
      (!lastExistingUserText || !history.some(h => h.from === 'user' && normalizeNativeCompareText(h.text) === lastExistingUserText)),
    );
    const isLagging = historyClearlyNewer
      ? false
      : history.length === 0 ||
        endsOnMatchingUser ||
        (maxExistingTrailingCreatedAt > 0 && maxHistoryCreatedAt > 0 && maxExistingTrailingCreatedAt > maxHistoryCreatedAt) ||
        existingStrictlyAheadOfHistory;
    if (isLagging) {
      const existingLiveIds = new Set(remainingLive.map(row => row.id));
      const existingLiveTexts = new Set(remainingLive.map(row => normalizeNativeCompareText(row.text)).filter(Boolean));
      for (const row of existingTrailingHistory) {
        const norm = normalizeNativeCompareText(row.text);
        if (allHistoryIds.has(row.id) || (norm && allHistoryAssistantNorms.has(norm))) continue;
        if (existingLiveIds.has(row.id) || (norm && existingLiveTexts.has(norm))) continue;
        if (
          maxHistoryCreatedAt > 0 &&
          typeof row.createdAt === 'number' &&
          Number.isFinite(row.createdAt) &&
          row.createdAt > 0 &&
          row.createdAt < maxHistoryCreatedAt
        ) {
          continue;
        }
        preservedSyncedTrailing.push(row);
      }
    }
  }

  return [...history, ...preservedSyncedTrailing, ...remainingLive];
}

const INLINE_WORKSPACE_IMAGE_RE = /\[image:([a-z0-9.+-]+\/[a-z0-9.+-]+)\s+((?:\/?workspace\/)[^\]]+)\]/gi;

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
    return text
      .replace(/\[\[hatch_widget:[^\]]+\]\]/g, '')
      .replace(INLINE_WORKSPACE_IMAGE_RE, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }
  return '';
}

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function decodeBase64UrlToBytes(input: string): Uint8Array | null {
  const clean = String(input || '').replace(/-/g, '+').replace(/_/g, '/').replace(/\s+/g, '');
  if (!clean) return null;
  const padLen = clean.length % 4;
  const padded = padLen === 0 ? clean : padLen === 2 ? `${clean}==` : padLen === 3 ? `${clean}=` : '';
  if (!padded) return null;
  const bytes: number[] = [];
  for (let i = 0; i < padded.length; i += 4) {
    const c1 = BASE64_ALPHABET.indexOf(padded[i]);
    const c2 = BASE64_ALPHABET.indexOf(padded[i + 1]);
    const c3 = padded[i + 2] === '=' ? -1 : BASE64_ALPHABET.indexOf(padded[i + 2]);
    const c4 = padded[i + 3] === '=' ? -1 : BASE64_ALPHABET.indexOf(padded[i + 3]);
    if (c1 < 0 || c2 < 0 || (padded[i + 2] !== '=' && c3 < 0) || (padded[i + 3] !== '=' && c4 < 0)) {
      return null;
    }
    const triplet = (c1 << 18) | (c2 << 12) | (Math.max(0, c3) << 6) | Math.max(0, c4);
    bytes.push((triplet >> 16) & 0xff);
    if (c3 >= 0) bytes.push((triplet >> 8) & 0xff);
    if (c4 >= 0) bytes.push(triplet & 0xff);
  }
  return new Uint8Array(bytes);
}

function decodeUtf8Bytes(bytes: Uint8Array): string {
  if (typeof TextDecoder === 'function') {
    try { return new TextDecoder('utf-8').decode(bytes); } catch { /* fallback below */ }
  }
  let out = '';
  for (let i = 0; i < bytes.length; ) {
    const b1 = bytes[i++];
    if (b1 < 0x80) {
      out += String.fromCharCode(b1);
    } else if (b1 >= 0xc2 && b1 < 0xe0 && i < bytes.length) {
      const b2 = bytes[i++];
      out += String.fromCharCode(((b1 & 0x1f) << 6) | (b2 & 0x3f));
    } else if (b1 >= 0xe0 && b1 < 0xf0 && i + 1 < bytes.length) {
      const b2 = bytes[i++];
      const b3 = bytes[i++];
      out += String.fromCharCode(((b1 & 0x0f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f));
    } else if (b1 >= 0xf0 && i + 2 < bytes.length) {
      const b2 = bytes[i++];
      const b3 = bytes[i++];
      const b4 = bytes[i++];
      const cp = (((b1 & 0x07) << 18) | ((b2 & 0x3f) << 12) | ((b3 & 0x3f) << 6) | (b4 & 0x3f)) - 0x10000;
      out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
    } else {
      out += String.fromCharCode(b1);
    }
  }
  return out;
}

export type MuseApiKeyLinkSpec = {
  url: string;
  serviceName: string;
  specVersion?: 1 | 2;
  connectorSpec?: Record<string, unknown>;
  dynamicCredentialSpec?: Record<string, unknown>;
  fromHistory?: boolean;
};

export function parseMuseApiKeyLinkUrl(rawUrl: string): MuseApiKeyLinkSpec | null {
  const cleanUrl = String(rawUrl || '').trim();
  if (!cleanUrl) return null;
  const noHash = cleanUrl.split('#')[0];
  const qIdx = noHash.indexOf('?');
  const base = qIdx >= 0 ? noHash.slice(0, qIdx) : noHash;
  const query = qIdx >= 0 ? noHash.slice(qIdx + 1) : '';
  const apiKeyProto = /^api-key:(?:\/\/)?([^/?]*)/i.exec(base);
  const connectPath = /^(?:https?:\/\/(?:[^/]+\.)?(?:muse\.ai|meta\.ai|metaaivm\.com|metaaiusercontent\.com))?\/connect\/api-key(?:\/([^/?]+))?$/i.exec(base);
  if (!apiKeyProto && !connectPath) return null;

  let serviceFromPath = '';
  const rawSeg = apiKeyProto ? apiKeyProto[1] : connectPath?.[1] || '';
  if (rawSeg) {
    try { serviceFromPath = decodeURIComponent(rawSeg).trim(); } catch { serviceFromPath = rawSeg.trim(); }
  }

  let rawSpec = '';
  if (query) {
    for (const part of query.split('&')) {
      const eq = part.indexOf('=');
      const k = eq >= 0 ? part.slice(0, eq) : part;
      const v = eq >= 0 ? part.slice(eq + 1) : '';
      if (k === 'spec' && v) {
        try { rawSpec = decodeURIComponent(v.replace(/\+/g, '%2B')).trim(); } catch { rawSpec = v.trim(); }
        break;
      }
    }
  }

  let parsedSpec: Record<string, any> | null = null;
  if (rawSpec) {
    if (rawSpec.startsWith('{')) {
      try { parsedSpec = JSON.parse(rawSpec) as Record<string, any>; } catch { parsedSpec = null; }
    }
    if (!parsedSpec) {
      const bytes = decodeBase64UrlToBytes(rawSpec);
      if (bytes) {
        try {
          const decoded = JSON.parse(decodeUtf8Bytes(bytes));
          if (decoded && typeof decoded === 'object') parsedSpec = decoded as Record<string, any>;
        } catch {
          parsedSpec = null;
        }
      }
    }
  }

  if (parsedSpec && Number(parsedSpec.version) === 2 && parsedSpec.connector && typeof parsedSpec.connector === 'object') {
    const connector = parsedSpec.connector as Record<string, unknown>;
    const serviceName = String(connector.name || serviceFromPath || 'custom_connector').trim();
    return {
      url: cleanUrl,
      serviceName,
      specVersion: 2,
      connectorSpec: connector,
    };
  }
  if (parsedSpec && Number(parsedSpec.version) === 1 && parsedSpec.credential && typeof parsedSpec.credential === 'object') {
    const credential = parsedSpec.credential as Record<string, unknown>;
    const serviceName = String(credential.name || serviceFromPath || 'api_key').trim();
    return {
      url: cleanUrl,
      serviceName,
      specVersion: 1,
      dynamicCredentialSpec: credential,
    };
  }
  return {
    url: cleanUrl,
    serviceName: serviceFromPath || 'api_key',
  };
}

export type MuseCredentialLinkSpec = {
  pageUrl: string;
  capture: 'sign_in' | 'verification_code';
  authMethod: 'login' | 'email' | 'otp';
  credentialId?: string;
  usernameLabel?: string;
  passwordLabel?: string;
  verificationCodeLabel?: string;
  captureAuthorization?: string;
};

export function parseMuseCredentialLinkUrl(rawUrl: string): MuseCredentialLinkSpec | null {
  const cleanUrl = String(rawUrl || '').trim();
  if (!cleanUrl) return null;
  const hashIdx = cleanUrl.indexOf('#');
  const qIdx = cleanUrl.indexOf('?');
  const splitIdx = hashIdx >= 0 ? hashIdx : qIdx;
  const base = splitIdx >= 0 ? cleanUrl.slice(0, splitIdx) : cleanUrl;
  const isCredRoute = /\/connect\/(?:browser-)?credentials\b/i.test(base) || /^credentials:/i.test(cleanUrl);
  if (!isCredRoute) return null;
  const queryPart = qIdx >= 0 ? cleanUrl.slice(qIdx + 1, hashIdx > qIdx ? hashIdx : undefined) : '';
  const hashPart = hashIdx >= 0 ? cleanUrl.slice(hashIdx + 1) : '';
  const params = new URLSearchParams(hashPart || queryPart);
  if (hashPart && queryPart) {
    const qParams = new URLSearchParams(queryPart);
    qParams.forEach((v, k) => {
      if (!params.has(k)) params.set(k, v);
    });
  }
  const pageUrl = String(params.get('page_url') || params.get('pageUrl') || '').trim() || cleanUrl;
  const captureRaw = String(params.get('capture') || 'sign_in').trim().toLowerCase();
  const capture: 'sign_in' | 'verification_code' = captureRaw === 'verification_code' ? 'verification_code' : 'sign_in';
  const authMethodRaw = String(params.get('auth_method') || params.get('authMethod') || (capture === 'verification_code' ? 'otp' : 'login')).trim().toLowerCase();
  const authMethod: 'login' | 'email' | 'otp' =
    authMethodRaw === 'email' ? 'email' : authMethodRaw === 'otp' ? 'otp' : 'login';
  const credentialId = String(params.get('credential_id') || params.get('credentialId') || '').trim() || undefined;
  const usernameLabel = String(params.get('username_label') || params.get('usernameLabel') || '').trim() || undefined;
  const passwordLabel = String(params.get('password_label') || params.get('passwordLabel') || '').trim() || undefined;
  const verificationCodeLabel = String(params.get('verification_code_label') || params.get('verificationCodeLabel') || '').trim() || undefined;
  const captureAuthorization = String(params.get('capture_authorization') || params.get('captureAuthorization') || '').trim() || undefined;
  return {
    pageUrl,
    capture,
    authMethod,
    ...(credentialId ? { credentialId } : {}),
    ...(usernameLabel ? { usernameLabel } : {}),
    ...(passwordLabel ? { passwordLabel } : {}),
    ...(verificationCodeLabel ? { verificationCodeLabel } : {}),
    ...(captureAuthorization ? { captureAuthorization } : {}),
  };
}

const MUSE_PRESENTATION_KINDS = new Set([
  'internal_link_action_card',
  'option',
  'image_options',
  'external_link',
  'link_preview',
  'url_preview',
  'website',
  'open_graph',
  'og_metadata',
  'text_with_button',
  'complimentary_subscription',
  'muse_mail',
  'mail',
  'file',
  'slides',
  'letter',
  'audio',
  'video',
  'image',
  'html',
  'generic_list',
  'flight',
  'flights',
  'flight_results',
  'flight_options',
  'calendar',
  'schedule',
  'agenda',
  'local_map',
  'maps_app_navigation_link',
  'marketplace_map',
  'shopping_results',
  'shopping_results_v2',
  'shopping_cart',
  'hotel_results',
  'hotel_results_v2',
  'experience_options',
  'idea',
  'idea_group',
  'navigation',
  'voice_options',
  'avatar_share',
  'space_proposal',
  'space_build_completed',
  'shared_space',
  'shared_game',
  'pairing_launcher',
  'meeting',
  'phone_call',
  'payment_handoff',
  'professional_consent',
  'peloton_classes',
  'browser_task',
  'browser_activity',
  'node_card',
  'fallback',
]);

function collectMusePresentations(
  value: Record<string, any>,
  row: Record<string, any>,
  message: Record<string, any>,
): Record<string, any>[] {
  const presRow = nestedObject(row.presentation);
  const presMsg = nestedObject(message.presentation);
  const presVal = nestedObject(value.presentation);
  const candidates: unknown[] = [
    ...(Array.isArray(row.widgets) ? row.widgets : []),
    ...(Array.isArray(row.presentations) ? row.presentations : []),
    ...(Array.isArray(presRow.widgets) ? presRow.widgets : []),
    ...(Array.isArray(presRow.presentations) ? presRow.presentations : []),
    ...(Array.isArray(message.widgets) ? message.widgets : []),
    ...(Array.isArray(message.presentations) ? message.presentations : []),
    ...(Array.isArray(presMsg.widgets) ? presMsg.widgets : []),
    ...(Array.isArray(presMsg.presentations) ? presMsg.presentations : []),
    ...(Array.isArray(value.widgets) ? value.widgets : []),
    ...(Array.isArray(value.presentations) ? value.presentations : []),
    ...(Array.isArray(presVal.widgets) ? presVal.widgets : []),
    ...(Array.isArray(presVal.presentations) ? presVal.presentations : []),
    row.presentation,
    message.presentation,
    value.presentation,
    row.widget,
    message.widget,
    value.widget,
  ];
  const rowKind = String(row.kind || row.type || '').trim().toLowerCase();
  const rowData = row.data && typeof row.data === 'object' ? (row.data as Record<string, any>) : null;
  if (
    MUSE_PRESENTATION_KINDS.has(rowKind) ||
    (rowKind === 'json' && String(rowData?.widget_type || '') === 'peloton_classes') ||
    (rowData && (rowData.images || rowData.videos || rowData.video || rowData.action || rowData.options || rowData.file || rowData.deck || rowData.audio || rowData.html || rowData.items || rowData.products || rowData.ideas || rowData.typed_data || rowData.proposal || rowData.button))
  ) {
    candidates.push(row);
  }
  const seen = new Set<string>();
  const out: Record<string, any>[] = [];
  for (let i = 0; i < candidates.length; i += 1) {
    const item = candidates[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const w = item as Record<string, any>;
    const kind = String(w.kind || w.type || '').trim();
    const data = nestedObject(w.data || w);
    const hasPayload = Boolean(
      kind || data.action || data.options || data.images || data.videos || data.video || data.file || data.deck || data.audio ||
      data.html || data.items || data.products || data.ideas || data.typed_data || data.proposal || data.button || data.url || data.title,
    );
    if (!hasPayload) continue;
    const rawId = String(w.widgetId || w.widget_id || w.presentationId || w.presentation_id || w.id || '').trim();
    const actionUrl = String(nestedObject(data.action).url || data.url || '').trim();
    const dedupKey = (rawId ? `${kind}:${rawId}` : `${kind}:${actionUrl}:${String(data.title || '')}:${i}`).toLowerCase();
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);
    out.push(w);
  }
  return out;
}

const IMAGE_NAME_RE = /\.(png|jpe?g|webp|gif|heic|heif|svg|bmp)$/i;
const VIDEO_NAME_RE = /\.(mp4|mov|m4v|webm|mkv)$/i;
const AUDIO_NAME_RE = /\.(mp3|m4a|wav|ogg|flac|aac|opus)$/i;
const ARTIFACT_NAME_RE = /\.(html?|pdf|pptx?|docx?|xlsx?|csv|tsv|txt|rtf|md|markdown|mdx|json|jsonl|ya?ml|xml|log|svg)$/i;
const DOCUMENT_NAME_RE = /\.(pdf|pptx?|docx?|xlsx?|csv|tsv|txt|rtf|md|markdown|mdx|json|jsonl|html?|ya?ml|xml|log)$/i;
const DOWNLOADABLE_DOC_NAME_RE = /\.(pdf|pptx?|docx?|xlsx?|csv|tsv|txt|rtf|md|markdown|mdx|json|jsonl|log)$/i;
const MUSE_HOST_URL_RE = /^https?:\/\/[^/]*(?:muse\.ai|metaaiusercontent\.com|metaaivm\.com)\//i;
const ARTIFACT_PART_TYPES = new Set(['image', 'video', 'audio', 'voice', 'voice_note', 'podcast', 'podcast_episode', 'media', 'file', 'file_ref', 'artifact', 'sandbox_file', 'output_file']);
const MUSE_LOCAL_MEDIA_RE = /^(?:sandbox:\/\/|\/?(?:workspace|home|tmp|Users)\/|\/(?:fs|media)\/raw\/|\/api\/session\/fileserver-read\?)/i;

function normalizeMuseSandboxPath(raw: string): string {
  const trimmed = String(raw || '').trim();
  const fsReadMatch = /^(?:https?:\/\/[^/]+)?\/api\/session\/fileserver-read\?[^#]*\bpath=([^&#]+)/i.exec(trimmed);
  if (fsReadMatch?.[1]) {
    try {
      return decodeURIComponent(fsReadMatch[1]).trim().replace(/^sandbox:\/\//i, '').replace(/^\/+/, '');
    } catch {
      return fsReadMatch[1].trim().replace(/^sandbox:\/\//i, '').replace(/^\/+/, '');
    }
  }
  return trimmed.replace(/^sandbox:\/\//i, '').replace(/^\/+/, '');
}

function inferArtifactKind(rawType: string, name: string, mimeType?: string): MessageArtifact['kind'] {
  const cleanMime = String(mimeType || '').toLowerCase();
  if (rawType === 'image' || cleanMime.startsWith('image/') || IMAGE_NAME_RE.test(name)) return 'image';
  if (rawType === 'video' || cleanMime.startsWith('video/') || VIDEO_NAME_RE.test(name)) return 'video';
  if (rawType === 'audio' || rawType === 'voice' || rawType === 'voice_note' || rawType === 'podcast' || rawType === 'podcast_episode' || cleanMime.startsWith('audio/') || AUDIO_NAME_RE.test(name)) {
    return 'audio';
  }
  if (rawType === 'widget' || rawType === 'hatch_widget') return 'widget';
  if (rawType === 'artifact' || rawType === 'sandbox_file' || rawType === 'output_file' || ARTIFACT_NAME_RE.test(name)) {
    return 'artifact';
  }
  return 'file';
}

function parseDurationSeconds(row: Record<string, any>, nested: Record<string, any>): number | undefined {
  const rawSec = nested.duration_secs ?? nested.durationSecs ?? nested.duration_sec ?? nested.durationSec ?? nested.duration ?? row.duration_secs ?? row.durationSecs ?? row.duration_sec ?? row.durationSec ?? row.duration;
  const sec = typeof rawSec === 'number' ? rawSec : Number(rawSec);
  if (Number.isFinite(sec) && sec > 0) return sec;
  const rawMs = nested.duration_ms ?? nested.durationMs ?? row.duration_ms ?? row.durationMs;
  const ms = typeof rawMs === 'number' ? rawMs : Number(rawMs);
  if (Number.isFinite(ms) && ms > 0) return ms / 1000;
  return undefined;
}

function artifactFromRecord(raw: unknown, indexHint: number, typeHint = ''): MessageArtifact | null {
  if (typeof raw === 'string') {
    const clean = raw.trim();
    if (!clean) return null;
    const baseName = clean.split('?')[0].split('/').pop() || (typeHint === 'image' ? `image-${indexHint + 1}.png` : `media-${indexHint + 1}`);
    const inferred = inferArtifactKind(typeHint, baseName);
    const isLocalPath = MUSE_LOCAL_MEDIA_RE.test(clean);
    return {
      id: `${typeHint || inferred}:${clean}:${indexHint}`,
      name: baseName,
      ...(isLocalPath || !/^https?:\/\//i.test(clean) ? { path: clean } : { url: clean }),
      kind: typeHint === 'image' || typeHint === 'audio' ? typeHint : inferred,
    };
  }
  if (!raw || typeof raw !== 'object') return null;
  const row = raw as Record<string, any>;
  const outerKind = String(row.kind || row.type || '').trim().toLowerCase();
  if (outerKind === 'citation' && !row.media && !row.audio && !row.image) return null;
  const nested = (
    row.media && typeof row.media === 'object' ? row.media
      : row.artifact && typeof row.artifact === 'object' ? row.artifact
        : row.file && typeof row.file === 'object' ? row.file
          : row
  ) as Record<string, any>;
  const rawType = String(row.type || row.kind || nested.type || nested.kind || typeHint || '').trim().toLowerCase();
  const rawPath = String(
    nested.path || nested.file_path || nested.filePath || nested.relativePath || nested.relative_path ||
    row.path || row.file_path || row.filePath || row.relativePath || row.relative_path || '',
  ).trim();
  const rawUrl = String(
    nested.url || nested.preview_url || nested.previewUrl || nested.image_url || nested.imageUrl || nested.audio_url || nested.audioUrl || row.url || '',
  ).trim();
  const path = rawPath || (MUSE_LOCAL_MEDIA_RE.test(rawUrl) ? rawUrl : '');
  const url = rawUrl && rawUrl !== path ? rawUrl : (!path && rawUrl ? rawUrl : '');
  const dataBase64 = String(nested.data_base64 || nested.dataBase64 || row.data_base64 || row.dataBase64 || '').trim();
  const mimeType = String(nested.mime_type || nested.mimeType || row.mime_type || row.mimeType || '').trim();
  const rawName = String(
    nested.filename || nested.fileName || nested.name || nested.title || nested.label ||
    row.filename || row.fileName || row.name || row.title || row.caption ||
    (path ? path.split('?')[0].split('/').pop() : ''),
  ).trim();
  const name = rawName || (url ? url.split('?')[0].split('/').pop() || 'artifact' : '');
  const isKnownDocName = Boolean(
    name && (
      DOWNLOADABLE_DOC_NAME_RE.test(name) ||
      (DOCUMENT_NAME_RE.test(name) && (!url || MUSE_HOST_URL_RE.test(url)))
    ),
  );
  const looksLikeArtifact = ARTIFACT_PART_TYPES.has(rawType) || Boolean(path || dataBase64 || nested.artifact_id || nested.artifactId || row.imageId || row.image_id || isKnownDocName);
  if (!looksLikeArtifact || (!name && !path && !url)) return null;
  const sizeVal = Number(nested.size_bytes ?? nested.sizeBytes ?? nested.size ?? row.size_bytes ?? row.size);
  const id = String(nested.id || nested.artifact_id || nested.artifactId || nested.imageId || row.id || row.imageId || path || url || `${name}:${indexHint}`);
  const finalName = name || path.split('?')[0].split('/').pop() || 'artifact';
  const kind = inferArtifactKind(rawType, finalName, mimeType);
  const durationSec = parseDurationSeconds(row, nested);
  const isVoiceNote = rawType === 'voice' || rawType === 'voice_note';
  const isPodcast = rawType === 'podcast' || rawType === 'podcast_episode' || Boolean(nested.episode_slug || row.episode_slug || /\/podcasts?\//i.test(path || url));
  const coverImage = String(
    nested.cover_image_url || nested.cover_url || nested.coverUrl || nested.artwork_url || nested.artworkUrl || nested.thumbnail_url ||
    row.cover_image_url || row.cover_url || row.coverUrl || row.artwork_url || row.artworkUrl || '',
  ).trim() || undefined;
  const feedName = String(nested.show_name || nested.feed_title || nested.feed_name || row.show_name || row.feed_title || row.feed_name || '').trim() || undefined;
  const subtitle = String(nested.summary || nested.description || nested.subtitle || row.summary || row.description || row.subtitle || '').trim() || undefined;
  return {
    id,
    name: isVoiceNote && (!rawName || rawName === 'artifact') ? '语音消息' : finalName,
    ...(path ? { path } : {}),
    kind,
    ...(mimeType ? { mimeType } : {}),
    ...(Number.isFinite(sizeVal) && sizeVal > 0 ? { sizeBytes: sizeVal } : {}),
    ...(url ? { url } : {}),
    ...(dataBase64 ? { dataBase64 } : {}),
    ...(durationSec !== undefined ? { durationSec } : {}),
    ...(isVoiceNote ? { isVoiceNote: true } : {}),
    ...(isPodcast ? { isPodcast: true } : {}),
    ...(isPodcast && coverImage ? { imageUrl: coverImage } : {}),
    ...(isPodcast && feedName ? { feedName } : {}),
    ...(isPodcast && subtitle ? { subtitle: subtitle.slice(0, 160) } : {}),
  };
}

export function mergeMessageArtifacts(prev?: MessageArtifact[], incoming?: MessageArtifact[]): MessageArtifact[] | undefined {
  const combined = [...(prev || []), ...(incoming || [])];
  if (!combined.length) return undefined;
  const dedup = new Map<string, MessageArtifact>();
  for (const item of combined) {
    const key = (item.kind === 'action_card'
      ? `card:${item.widgetId || item.url || item.id}`
      : item.kind === 'option_group'
        ? `opt:${item.widgetId || item.id}`
        : item.kind === 'rich_card' || item.kind === 'html'
          ? `${item.kind}:${item.widgetId || item.id}`
          : item.widgetId && item.optionIndex !== undefined
            ? `widget:${item.widgetId}:${item.optionIndex}`
            : (item.path || item.url || item.id || item.name)
    ).toLowerCase();
    const existing = dedup.get(key);
    if (!existing) {
      dedup.set(key, item);
    } else {
      dedup.set(key, {
        ...existing,
        ...item,
        path: item.path || existing.path,
        url: item.url || existing.url,
        dataBase64: item.dataBase64 || existing.dataBase64,
        posterUrl: item.posterUrl || existing.posterUrl,
        width: item.width ?? existing.width,
        height: item.height ?? existing.height,
        htmlContent: item.htmlContent || existing.htmlContent,
        cardType: item.cardType || existing.cardType,
        cardData: item.cardData || existing.cardData,
        sizeBytes: item.sizeBytes ?? existing.sizeBytes,
        mimeType: item.mimeType || existing.mimeType,
        durationSec: item.durationSec ?? existing.durationSec,
        isVoiceNote: item.isVoiceNote ?? existing.isVoiceNote,
        selected: item.selected !== undefined ? item.selected : existing.selected,
        subtitle: item.subtitle || existing.subtitle,
        actionType: item.actionType || existing.actionType,
        actionLabel: item.actionLabel || existing.actionLabel,
        connectorId: item.connectorId || existing.connectorId,
        provider: item.provider || existing.provider,
        promptId: item.promptId || existing.promptId,
        imageUrl: item.imageUrl || existing.imageUrl,
        completed: item.completed !== undefined ? item.completed : existing.completed,
        options: item.options?.length ? item.options : existing.options,
        buttonStyle: item.buttonStyle || existing.buttonStyle,
        selectedText: item.selectedText || existing.selectedText,
        stateVersion: item.stateVersion ?? existing.stateVersion,
        customInputPlaceholder: item.customInputPlaceholder || existing.customInputPlaceholder,
      });
    }
  }
  return Array.from(dedup.values());
}

export function unwrapMuseOutboundUrl(rawUrl: string): string {
  const clean = String(rawUrl || '').trim();
  if (!clean) return '';
  try {
    const parsed = new URL(clean);
    const host = parsed.hostname.toLowerCase();
    if (host === 'l.meta.ai' || host === 'l.facebook.com' || host === 'lm.facebook.com') {
      const target = parsed.searchParams.get('u');
      if (target && /^https?:\/\//i.test(target.trim())) {
        return target.trim();
      }
    }
  } catch { /* keep non-URL or relative paths unchanged */ }
  return clean;
}

function formatMinorPrice(amount: unknown, currency = ''): string {
  const num = Number(amount);
  if (!Number.isFinite(num) || num <= 0) return '';
  const code = String(currency || '').trim().toUpperCase();
  const formatted = Number.isInteger(num) ? String(num) : num.toFixed(2);
  return code ? `${code} ${formatted}` : formatted;
}

function normalizeGenericListItem(raw: any): Record<string, any> | null {
  if (!raw || typeof raw !== 'object') return null;
  const itemData = nestedObject(raw.data);
  const itemType = String(raw.type || 'generic').trim().toLowerCase();
  const title = String(raw.title || raw.name || '').trim();
  const subtitleParts: string[] = [];
  if (typeof raw.subtitle === 'string' && raw.subtitle.trim()) subtitleParts.push(raw.subtitle.trim());
  if (typeof raw.tertiary_title === 'string' && raw.tertiary_title.trim()) subtitleParts.push(raw.tertiary_title.trim());

  let actionUrl = unwrapMuseOutboundUrl(String(itemData.url || itemData.href || raw.url || raw.href || '').trim()) || undefined;
  let sendText = String(
    itemData.sendText ||
    itemData.send_text ||
    itemData.message ||
    itemData.prompt ||
    itemData.text ||
    raw.sendText ||
    raw.send_text ||
    '',
  ).trim() || undefined;
  let filePath = normalizeMuseSandboxPath(String(itemData.path || itemData.file_path || raw.path || '').trim()) || undefined;
  let metaText = '';

  const flight = nestedObject(itemData.flight_data || (itemType === 'flight' ? raw : null));
  let flightInfo: Record<string, any> | undefined;
  if (Object.keys(flight).length && (flight.airline || flight.flight_number || itemData.flight_data)) {
    actionUrl = String(flight.flight_link || actionUrl || '').trim() || undefined;
    sendText = String(flight.response_message || sendText || '').trim() || undefined;
    const airline = String(flight.airline || flight.carrier || flight.airline_name || title || '').trim();
    const depTime = String(flight.departure_time || flight.depart_time || flight.dep_time || '').trim() || undefined;
    const arrTime = String(flight.arrival_time || flight.arrive_time || flight.arr_time || '').trim() || undefined;
    const origin = String(flight.origin || flight.from || flight.departure_airport || '').trim();
    const dest = String(flight.destination || flight.to || flight.arrival_airport || '').trim();
    const route = String(flight.route || (origin && dest ? `${origin}到${dest}` : '')).trim() || undefined;
    const duration = String(flight.duration || '').trim() || undefined;
    const stops = String(flight.stops || flight.stop_summary || (flight.direct === true || flight.nonstop === true ? '直达' : '')).trim() || undefined;
    const price = String(flight.total_price || flight.price || flight.price_text || '').trim() || undefined;
    metaText = [airline, duration, price].filter(Boolean).join(' · ');
    flightInfo = {
      ...(airline ? { airline, monogram: airline.slice(0, 1).toUpperCase() } : {}),
      ...(depTime ? { depTime } : {}),
      ...(arrTime ? { arrTime } : {}),
      ...(route ? { route } : {}),
      ...(duration ? { duration } : {}),
      ...(stops ? { stops } : {}),
      ...(price ? { price } : {}),
    };
  }
  const domain = (() => {
    if (!actionUrl) return undefined;
    try { return new URL(actionUrl).hostname.replace(/^www\./i, ''); } catch { return undefined; }
  })();
  const car = nestedObject(itemData.car_rental_data);
  if (Object.keys(car).length) {
    metaText = [car.supplier, car.car, formatMinorPrice(car.total_amount, car.total_currency)].filter(Boolean).join(' · ');
  }
  const exp = nestedObject(itemData.experience_data);
  if (Object.keys(exp).length) {
    metaText = [exp.rating ? `★ ${exp.rating}` : '', exp.duration, exp.from_price].filter(Boolean).join(' · ');
  }
  const appt = nestedObject(itemData.appointment_data);
  if (Object.keys(appt).length) {
    metaText = [appt.category, appt.location, appt.rating ? `★ ${appt.rating}` : ''].filter(Boolean).join(' · ');
  }
  if (!title && !subtitleParts.length && !metaText) return null;
  return {
    title: title || '列表项',
    type: itemType,
    subtitle: [subtitleParts.join(' · '), metaText].filter(Boolean).join(' · ') || undefined,
    imageUrl: String(raw.image_url || raw.imageUrl || exp.images?.[0] || appt.photo_url || '').trim() || undefined,
    ...(domain ? { domain } : {}),
    ...(flightInfo ? { flightInfo } : {}),
    ...(actionUrl ? { url: actionUrl } : {}),
    ...(sendText ? { sendText } : {}),
    ...(filePath ? { path: filePath } : {}),
  };
}

function unpackInternalLinkActionCard(
  data: Record<string, any>,
  stateObj: Record<string, any>,
  stateData: Record<string, any>,
  kind: string,
) {
  const wireAction = nestedObject(data.action);
  const wireInner = nestedObject(data.data);
  const action = Object.keys(wireAction).length ? wireAction : wireInner;
  const rawActionType = String(
    wireAction.type || data.type || (kind === 'external_link' ? 'external_link' : ''),
  ).trim().toLowerCase();
  const rawUrl = String(
    action.url || action.page_url || action.pageUrl || data.url || data.href || '',
  ).trim();
  const apiKeySpec = rawUrl ? parseMuseApiKeyLinkUrl(rawUrl) : null;
  const credentialSpec = rawUrl ? parseMuseCredentialLinkUrl(rawUrl) : null;
  const connectorId = String(
    action.connector_id || action.connectorId || data.connector_id || data.connectorId || '',
  ).trim() || undefined;
  const isCustomApiKeyConnector = Boolean(
    connectorId?.startsWith('custom.')
    || rawActionType === 'custom_connector'
    || rawActionType === 'api_key_link',
  );
  const looksLikeTravelerProfile = /\/traveler-profile\b|traveler_profile/i.test(`${rawActionType} ${rawUrl}`)
    || /^旅客详情|traveler details$/i.test(String(data.title || '').trim());
  const looksLikeSecureStore = /^secure store$/i.test(String(data.title || '').trim())
    || /credentials_vault|browser-credentials/i.test(`${rawActionType} ${rawUrl}`);
  const actionType = (apiKeySpec || isCustomApiKeyConnector)
    ? 'api_key'
    : looksLikeTravelerProfile
      ? 'traveler_profile'
      : (credentialSpec || looksLikeSecureStore)
        ? 'credentials_vault'
        : rawActionType;
  const provider = String(
    apiKeySpec?.serviceName || action.provider || connectorId || data.title || '',
  ).trim() || undefined;
  const title = String(
    data.title || apiKeySpec?.serviceName || provider || action.label || action.actionLabel || action.action_label || '打开链接',
  ).trim();
  const subtitle = String(
    data.subtitle || data.description || data.text || (looksLikeTravelerProfile ? '安全凭证存储' : '') || (rawActionType.startsWith('connector') ? '连接器' : '') || '',
  ).trim() || undefined;
  const actionLabel = String(
    action.actionLabel ||
    action.action_label ||
    action.label ||
    data.button_label ||
    data.buttonLabel ||
    (actionType === 'traveler_profile' ? '添加' : actionType === 'credentials_vault' ? '立即填写' : actionType === 'api_key' ? '填写 API Key' : '连接'),
  ).trim();
  const imageUrl = String(data.imageUrl || data.image_url || action.image_url || action.imageUrl || '').trim() || undefined;
  const completed = Boolean(
    stateData.credential_capture_completed === true ||
    stateData.completed === true ||
    stateObj.completed === true,
  );
  return {
    action,
    rawActionType,
    actionType,
    rawUrl,
    apiKeySpec,
    connectorId,
    provider,
    title,
    subtitle,
    actionLabel,
    imageUrl,
    completed,
  };
}

function parseMuseRichCardPresentation(
  kind: string,
  data: Record<string, any>,
  w: Record<string, any>,
  widgetId: string,
  hostMsgId?: string,
): MessageArtifact | null {
  const base = (cardType: string, name: string, cardData: Record<string, any>, extra?: Partial<MessageArtifact>): MessageArtifact => ({
    id: `${cardType}:${widgetId}`,
    name: name || cardType,
    kind: 'rich_card',
    cardType,
    cardData,
    widgetId,
    ...(hostMsgId ? { hostMessageId: hostMsgId } : {}),
    ...extra,
  });

  if (kind === 'flight' || kind === 'flights' || kind === 'flight_results' || kind === 'flight_options') {
    const rawFlights = Array.isArray(data.flights)
      ? data.flights
      : Array.isArray(data.itineraries)
        ? data.itineraries
        : Array.isArray(data.options)
          ? data.options
          : Array.isArray(data.results)
            ? data.results
            : Array.isArray(data.items)
              ? data.items
              : [];
    const flights = rawFlights
      .filter((f: any) => f && typeof f === 'object')
      .map((f: any) => {
        const fd = nestedObject(f.flight_data || f.data?.flight_data || f);
        const airline = String(fd.airline || fd.carrier || fd.airline_name || f.title || '航班').trim();
        const price = String(fd.total_price || fd.price || fd.price_text || f.price || '').trim() || undefined;
        const depTime = String(fd.departure_time || fd.depart_time || fd.dep_time || '').trim() || undefined;
        const arrTime = String(fd.arrival_time || fd.arrive_time || fd.arr_time || '').trim() || undefined;
        const origin = String(fd.origin || fd.from || fd.departure_airport || '').trim();
        const dest = String(fd.destination || fd.to || fd.arrival_airport || '').trim();
        const route = String(fd.route || (origin && dest ? `${origin}到${dest}` : '')).trim() || undefined;
        const duration = String(fd.duration || '').trim() || undefined;
        const stops = String(fd.stops || fd.stop_summary || (fd.direct === true || fd.nonstop === true ? '直达' : '')).trim() || undefined;
        const url = unwrapMuseOutboundUrl(String(fd.flight_link || f.url || '').trim()) || undefined;
        const sendText = String(fd.response_message || f.response_message || '').trim() || undefined;
        return {
          title: airline,
          subtitle: [depTime && arrTime ? `${depTime} – ${arrTime}` : depTime, route, duration, stops].filter(Boolean).join(' · ') || undefined,
          badge: price,
          imageUrl: String(fd.airline_logo_url || f.image_url || f.imageUrl || '').trim() || undefined,
          ...(url ? { url } : {}),
          ...(sendText ? { sendText } : {}),
          flightInfo: {
            airline,
            monogram: airline.slice(0, 1).toUpperCase() || 'F',
            ...(depTime ? { depTime } : {}),
            ...(arrTime ? { arrTime } : {}),
            ...(route ? { route } : {}),
            ...(duration ? { duration } : {}),
            ...(stops ? { stops } : {}),
            ...(price ? { price } : {}),
          },
        };
      });
    const dateLabel = String(data.date || data.departure_date || '').trim() || undefined;
    const travelersLabel = String(data.travelers || data.passengers_label || (typeof data.passengers === 'number' ? `${data.passengers} 位旅客` : '')).trim() || undefined;
    return base('flights', String(data.title || '航班推荐').trim(), {
      flights,
      ...(dateLabel ? { date: dateLabel } : {}),
      ...(travelersLabel ? { travelers: travelersLabel } : {}),
    }, {
      subtitle: [dateLabel, travelersLabel].filter(Boolean).join(' · ') || undefined,
    });
  }

  if (kind === 'link_preview' || kind === 'url_preview' || kind === 'website' || kind === 'open_graph' || kind === 'og_metadata') {
    const targetUrl = unwrapMuseOutboundUrl(String(data.url || data.href || nestedObject(data.action).url || '').trim());
    const domain = (() => {
      const explicit = String(data.domain || data.site_name || data.siteName || '').trim();
      if (explicit) return explicit;
      if (!targetUrl) return undefined;
      try { return new URL(targetUrl).hostname.replace(/^www\./i, ''); } catch { return undefined; }
    })();
    const title = String(data.title || domain || '网页链接').trim();
    const imageUrl = String(
      data.image_url || data.imageUrl || data.og_image || data.ogImage || data.preview_image_url || data.thumbnail_url || '',
    ).trim() || undefined;
    const faviconUrl = String(
      data.favicon_url || data.faviconUrl || data.icon_url || data.iconUrl || '',
    ).trim() || undefined;
    const rawDesc = String(data.description || data.subtitle || '').trim();
    const description = rawDesc
      && rawDesc.toLowerCase() !== title.toLowerCase()
      && (!domain || rawDesc.toLowerCase() !== domain.toLowerCase())
      ? rawDesc
      : undefined;
    if (!title && !targetUrl) return null;
    return base('link_preview', title, {
      ...(targetUrl ? { url: targetUrl } : {}),
      ...(domain ? { domain } : {}),
      ...(description ? { description } : {}),
      ...(imageUrl ? { imageUrl } : {}),
      ...(faviconUrl ? { faviconUrl } : {}),
    }, {
      ...(targetUrl ? { url: targetUrl } : {}),
      ...(imageUrl ? { imageUrl } : {}),
      subtitle: domain || description,
    });
  }

  if (kind === 'calendar' || kind === 'schedule' || kind === 'agenda') {
    const rawEvents = Array.isArray(data.events)
      ? data.events
      : Array.isArray(data.items)
        ? data.items
        : Array.isArray(data.entries)
          ? data.entries
          : [];
    const events = rawEvents
      .filter((ev: any) => ev && typeof ev === 'object')
      .map((ev: any) => ({
        title: String(ev.title || ev.name || '日程事项').trim(),
        time: String(ev.time || ev.when || ev.start_time || ev.date_label || '').trim() || undefined,
        subtitle: String(ev.subtitle || ev.location || ev.description || '').trim() || undefined,
        category: String(ev.kind || ev.type || ev.category || '').trim() || undefined,
      }))
      .filter((ev: any) => ev.title);
    const title = String(data.title || '日程卡').trim();
    return base('schedule', title, {
      events,
      rangeLabel: String(data.range_label || data.period || data.date_label || '').trim() || undefined,
      summary: String(data.summary || data.description || '').trim() || undefined,
    }, {
      subtitle: String(data.range_label || data.summary || '').trim() || undefined,
    });
  }

  if (kind === 'generic_list' || kind === 'list' || kind === 'interactive_list' || kind === 'appointment_results') {
    const rawItems = Array.isArray(data.items)
      ? data.items
      : Array.isArray(data.appointments)
        ? data.appointments
        : Array.isArray(data.results)
          ? data.results
          : [];
    const rawMore = Array.isArray(data.more_items)
      ? data.more_items
      : Array.isArray(data.moreItems)
        ? data.moreItems
        : [];
    const items = [...rawItems, ...rawMore].map(normalizeGenericListItem).filter(Boolean);
    if (!items.length && !data.title) return null;
    const providerName = String(data.provider || data.attribution || '').trim() || undefined;
    return base('generic_list', String(data.title || providerName || (kind === 'appointment_results' ? '预约选项' : '推荐列表')).trim(), {
      items,
      primaryCount: rawItems.length || items.length,
      provider: providerName,
    }, {
      subtitle: String(data.subtitle || providerName || '').trim() || undefined,
    });
  }

  if (kind === 'local_map' || kind === 'maps_app_navigation_link' || kind === 'marketplace_map' || kind === 'map') {
    const typedRaw = nestedObject(data.typed_data);
    const mapsRaw = nestedObject(data.maps);
    const typed = Object.keys(typedRaw).length ? typedRaw : mapsRaw;
    const trip = nestedObject(typed.trip || data.trip);
    const navLink = nestedObject(
      typed.maps_app_navigation_link ||
      typed.mapsAppNavigationLink ||
      mapsRaw.maps_app_navigation_link ||
      mapsRaw.mapsAppNavigationLink ||
      data.maps_app_navigation_link ||
      data.mapsAppNavigationLink,
    );
    const hasDestination = Boolean(Object.keys(nestedObject(trip.destination || data.destination)).length);
    const isNav = kind === 'maps_app_navigation_link'
      || Number(typed.schema_version) === 2 && typed.kind === 'maps'
      || (hasDestination && Boolean(Object.keys(nestedObject(trip.source)).length));
    const htmlStr = typeof data.html === 'string' && data.html.trim() ? data.html.trim() : undefined;
    if (isNav) {
      const dest = nestedObject(trip.destination || data.destination);
      const src = nestedObject(trip.source);
      const destLabel = String(dest.name || dest.title || dest.address || dest.label || navLink.title || data.title || '目的地').trim();
      const destCoord = nestedObject(dest.coordinate);
      const srcCoord = nestedObject(src.coordinate);
      const lat = Number(destCoord.latitude ?? dest.latitude ?? dest.lat);
      const lng = Number(destCoord.longitude ?? dest.longitude ?? dest.lng);
      const srcLat = Number(srcCoord.latitude ?? src.latitude ?? src.lat);
      const srcLng = Number(srcCoord.longitude ?? src.longitude ?? src.lng);
      const explicitNavUrl = unwrapMuseOutboundUrl(String(navLink.url || (typeof typed.mapsAppNavigationLink === 'string' ? typed.mapsAppNavigationLink : '') || data.url || '').trim());
      const mapUrl = explicitNavUrl || (
        Number.isFinite(lat) && Number.isFinite(lng)
          ? `https://maps.apple.com/?daddr=${lat},${lng}${Number.isFinite(srcLat) && Number.isFinite(srcLng) ? `&saddr=${srcLat},${srcLng}` : ''}`
          : `https://maps.apple.com/?q=${encodeURIComponent(destLabel)}`
      );
      return base('maps_navigation', String(navLink.title || destLabel || '路线导航').trim(), {
        source: String(src.name || src.address || '').trim() || undefined,
        destination: destLabel,
        destinationName: destLabel,
        ...(Number.isFinite(lat) && Number.isFinite(lng) ? { latitude: lat, longitude: lng } : {}),
        travelModes: Array.isArray(navLink.travel_modes) ? navLink.travel_modes : [],
        mapUrl,
      }, {
        url: mapUrl,
        ...(htmlStr ? { htmlContent: htmlStr } : {}),
        subtitle: String(typed.motivation || dest.subtitle || dest.address || '').trim() || undefined,
      });
    }
    const elements = Array.isArray(typed.elements)
      ? typed.elements
      : Array.isArray(data.places)
        ? data.places
        : Array.isArray(data.markers)
          ? data.markers
          : [];
    const fallbackPlace = nestedObject(
      hasDestination
        ? (trip.destination || data.destination)
        : (Object.keys(nestedObject(typed.place)).length ? typed.place : (Object.keys(nestedObject(data.place)).length ? data.place : data.location)),
    );
    const placeRows = elements.length
      ? elements
      : (Object.keys(fallbackPlace).length || data.title || data.address
          ? [{
              name: fallbackPlace.name || fallbackPlace.title || data.title || data.address || '地图位置',
              subtitle: fallbackPlace.subtitle || fallbackPlace.address || data.subtitle || data.address,
              category: fallbackPlace.category,
              latitude: fallbackPlace.latitude ?? fallbackPlace.lat ?? data.latitude ?? data.lat,
              longitude: fallbackPlace.longitude ?? fallbackPlace.lng ?? data.longitude ?? data.lng,
              coordinate: fallbackPlace.coordinate,
              url: fallbackPlace.url || navLink.url || (typeof mapsRaw.mapsAppNavigationLink === 'string' ? mapsRaw.mapsAppNavigationLink : '') || data.url,
              image_url: fallbackPlace.image_url || fallbackPlace.imageUrl,
            }]
          : []);
    const places = placeRows
      .filter((el: any) => el && typeof el === 'object')
      .map((el: any) => {
        const coord = nestedObject(el.coordinate);
        const lat = Number(coord.latitude ?? el.latitude ?? el.lat);
        const lng = Number(coord.longitude ?? el.longitude ?? el.lng);
        const placeName = String(el.name || el.title || el.label || '地点').trim();
        const explicitUrl = unwrapMuseOutboundUrl(String(el.url || '').trim());
        const mapUrl = explicitUrl || (
          Number.isFinite(lat) && Number.isFinite(lng)
            ? `https://maps.apple.com/?ll=${lat},${lng}&q=${encodeURIComponent(placeName)}`
            : `https://maps.apple.com/?q=${encodeURIComponent(placeName)}`
        );
        return {
          name: placeName,
          subtitle: String(el.subtitle || el.description || el.address || el.category || '').trim() || undefined,
          category: String(el.category || '').trim() || undefined,
          imageUrl: String(el.background_image_url || el.image_url || '').trim() || undefined,
          ...(Number.isFinite(lat) && Number.isFinite(lng) ? { latitude: lat, longitude: lng } : {}),
          url: mapUrl,
        };
      });
    const firstPlaceUrl = places[0]?.url;
    const firstLat = typeof places[0]?.latitude === 'number' ? places[0].latitude : undefined;
    const firstLng = typeof places[0]?.longitude === 'number' ? places[0].longitude : undefined;
    const resolvedMapTitle = String(data.title || places[0]?.name || '地图位置').trim();
    return base('local_map', resolvedMapTitle, {
      places,
      destinationName: String(places[0]?.name || resolvedMapTitle).trim(),
      ...(firstLat !== undefined && firstLng !== undefined ? { latitude: firstLat, longitude: firstLng } : {}),
      motivation: String(typed.motivation || data.motivation || '').trim() || undefined,
      mapUrl: firstPlaceUrl,
      hasHtml: Boolean(htmlStr),
    }, {
      ...(firstPlaceUrl ? { url: firstPlaceUrl } : {}),
      ...(htmlStr ? { htmlContent: htmlStr } : {}),
      subtitle: places[0]?.subtitle || (places.length > 0 ? `${places.length} 个地点` : (typeof typed.motivation === 'string' ? typed.motivation : undefined)),
    });
  }

  if (kind === 'shopping_results' || kind === 'shopping_results_v2' || kind === 'shopping_cart') {
    const isCart = kind === 'shopping_cart';
    const rawList = Array.isArray(data.products) ? data.products : Array.isArray(data.items) ? data.items : [];
    const items = rawList.filter((p: any) => p && typeof p === 'object').map((p: any) => ({
      title: String(p.name || p.title || '商品').trim(),
      brand: String(p.brand || p.merchant || p.retailer_name || '').trim() || undefined,
      price: String(p.line_price || p.unit_price || p.price || p.price_text || '').trim() || undefined,
      quantity: typeof p.quantity === 'number' ? p.quantity : undefined,
      selectionSummary: String(p.selection_summary || '').trim() || undefined,
      imageUrl: String(p.image_url || p.imageUrl || p.thumbnail_url || '').trim() || undefined,
      url: String(p.url || p.product_url || '').trim() || undefined,
    }));
    const retailer = String(data.retailer_name || nestedObject(data.attribution).name || '').trim() || undefined;
    const title = isCart
      ? String(retailer ? `${retailer} 购物车` : '购物车').trim()
      : String(data.title || nestedObject(data.collection).title || '商品推荐').trim();
    return base(isCart ? 'shopping_cart' : 'shopping_results', title, {
      items,
      subtotal: String(data.subtotal || '').trim() || undefined,
      pickupLocation: String(data.pickup_location_name || '').trim() || undefined,
      retailer,
    }, {
      subtitle: [retailer, data.subtotal ? `小计 ${data.subtotal}` : ''].filter(Boolean).join(' · ') || undefined,
    });
  }

  if (kind === 'hotel_results' || kind === 'hotel_results_v2' || kind === 'experience_options') {
    const isExp = kind === 'experience_options';
    const rawList = Array.isArray(data.options) ? data.options : Array.isArray(data.hotels) ? data.hotels : Array.isArray(data.results) ? data.results : Array.isArray(data.items) ? data.items : [];
    const items = rawList.filter((r: any) => r && typeof r === 'object').map((r: any) => ({
      title: String(r.name || r.title || '选项').trim(),
      subtitle: [r.location || r.neighborhood || r.address, r.rating ? `★ ${r.rating}` : '', r.duration].filter(Boolean).join(' · ') || undefined,
      price: String(r.price || r.total_price || r.from_price || r.nightly_rate || '').trim() || undefined,
      imageUrl: String(r.image_url || r.photo_url || r.thumbnail_url || (Array.isArray(r.images) ? r.images[0] : '') || '').trim() || undefined,
      url: String(r.url || r.booking_url || '').trim() || undefined,
    }));
    const expInfo = nestedObject(data.experience);
    const title = String(data.title || expInfo.title || (isExp ? '体验项目选项' : '酒店推荐')).trim();
    return base(isExp ? 'experience_options' : 'hotel_results', title, {
      items,
      date: String(data.date || '').trim() || undefined,
    }, {
      subtitle: [data.date, items.length ? `${items.length} 个方案` : ''].filter(Boolean).join(' · ') || undefined,
    });
  }

  if (kind === 'idea' || kind === 'idea_group') {
    const rawIdeas = kind === 'idea_group' && Array.isArray(data.ideas) ? data.ideas : [data];
    const ideas = rawIdeas.filter((row: any) => row && typeof row === 'object').map((row: any) => ({
      title: String(row.title || '创意方案').trim(),
      summary: String(row.summary || row.rationale || '').trim() || undefined,
      categoryLabel: String(row.category_label || '').trim() || undefined,
      tags: Array.isArray(row.tags) ? row.tags.slice(0, 4).map((x: unknown) => String(x)).filter(Boolean) : [],
      imageUrl: String(row.preview_image_url || '').trim() || undefined,
      showDoIt: Boolean(row.show_do_it_button),
    }));
    if (!ideas.length) return null;
    const primary = ideas[0];
    return base('idea', primary.title, { ideas }, {
      subtitle: primary.categoryLabel || primary.summary,
      ...(primary.imageUrl ? { imageUrl: primary.imageUrl } : {}),
    });
  }

  if (kind === 'navigation') {
    const uiControl = nestedObject(data.ui_control);
    const cta = nestedObject(data.cta);
    const target = String(uiControl.target || '').trim();
    const action = String(uiControl.action || '').trim();
    return base('navigation', String(data.title || '快捷导航').trim(), {
      summary: String(data.summary || '').trim() || undefined,
      ctaLabel: String(cta.label || '').trim() || undefined,
      action,
      target,
      params: nestedObject(uiControl.params),
    }, {
      subtitle: String(data.summary || '').trim() || undefined,
    });
  }

  if (kind === 'avatar_share') {
    const mediaUrl = String(
      data.preview_image_url || data.poster_url || data.image_url || data.imageUrl || data.video_url || '',
    ).trim() || undefined;
    return base('avatar_share', String(data.title || '形象分享').trim(), {
      buttonText: String(data.button_text || '').trim() || undefined,
      subtitle: String(data.subtitle || data.fallback_text || '').trim() || undefined,
      variant: String(data.video_variant || '').trim() || undefined,
      ...(mediaUrl ? { mediaUrl } : {}),
    }, {
      subtitle: String(data.subtitle || data.fallback_text || '').trim() || undefined,
      ...(mediaUrl ? { imageUrl: mediaUrl } : {}),
    });
  }

  if (kind === 'space_proposal' || kind === 'space_build_completed' || kind === 'shared_space' || kind === 'shared_game') {
    const proposal = nestedObject(data.proposal);
    const spaceObj = nestedObject(data.space);
    const previewImg = nestedObject(data.preview_image || proposal.preview_image || spaceObj.preview_image);
    const title = String(
      proposal.name
        || proposal.title
        || data.space_name
        || spaceObj.name
        || data.display_name
        || data.name
        || data.title
        || data.game
        || (kind === 'space_build_completed' ? 'Muse 空间' : '共享空间'),
    ).trim();
    const slug = String(
      data.slug
        || data.space_slug
        || proposal.slug
        || proposal.space_slug
        || spaceObj.slug
        || data.space_id
        || proposal.space_id
        || spaceObj.space_id
        || '',
    ).trim() || undefined;
    const spaceId = String(data.space_id || proposal.space_id || spaceObj.space_id || '').trim() || undefined;
    const hostMuse = String(data.host_muse || data.hostMuse || spaceObj.host_muse || '').trim() || undefined;
    const rawState = String(
      proposal.constructionStatus
        || proposal.construction_status
        || proposal.proposalState
        || proposal.proposal_state
        || data.construction_status
        || data.build_status
        || data.status
        || data.state
        || '',
    ).trim() || undefined;
    const description = String(
      proposal.description || data.description || data.summary || spaceObj.description || '',
    ).trim() || undefined;
    const senderName = String(data.sender_name || data.owner_name || '').trim() || undefined;
    const subtitle = description || (senderName ? `来自 ${senderName}` : undefined);
    const rawFeatures = Array.isArray(proposal.features)
      ? proposal.features
      : Array.isArray(data.features)
        ? data.features
        : [];
    const features = rawFeatures
      .map((f: any) => {
        if (typeof f === 'string') return f.trim();
        if (f && typeof f === 'object') {
          const head = String(f.title || f.name || f.label || '').trim();
          const desc = String(f.description || f.summary || '').trim();
          return head && desc ? `${head}：${desc}` : head || desc;
        }
        return '';
      })
      .filter(Boolean);
    const urlCandidates = [
      data.share_url,
      data.view_url,
      data.space_url,
      data.url,
      proposal.share_url,
      proposal.view_url,
      proposal.url,
      spaceObj.share_url,
      spaceObj.view_url,
      spaceObj.url,
    ];
    const spaceUrl = urlCandidates
      .map(u => String(u || '').trim())
      .find(u => /^https?:\/\//i.test(u));
    const indexPath = String(
      data.index_path || data.entry_path || data.path || proposal.index_path || spaceObj.index_path || '',
    ).trim() || undefined;
    const isRenderable = (u: string) =>
      Boolean(u)
      && !/^icon:/i.test(u)
      && !u.includes('..')
      && (
        /^(https?:\/\/|data:image\/)/i.test(u)
        || /^sandbox:\/\//i.test(u)
        || /^\/(?!\/)[^\s]+$/.test(u)
        || /^(?:workspace|spaces)\/[^\s]+$/i.test(u)
        || /^[^\s]+\.(?:png|jpe?g|webp|gif|svg|avif)(\?[^\s]*)?$/i.test(u)
      );
    const previewImgUrl = [
      previewImg.preview_card_url,
      previewImg.thumbnail_url,
      data.preview_card_url,
      data.thumbnail_url,
    ]
      .map(u => String(u || '').trim())
      .find(isRenderable);
    const iconUrl = [
      previewImg.icon_url,
      data.icon_url,
      proposal.icon_url,
      proposal.imageUrl,
      proposal.image_url,
      data.image_url,
      spaceObj.image_url,
    ]
      .map(u => String(u || '').trim())
      .find(isRenderable);
    const imgUrl = previewImgUrl || iconUrl;
    return base(kind, title, {
      ...(slug ? { slug } : {}),
      ...(spaceId ? { spaceId } : {}),
      ...(hostMuse ? { hostMuse } : {}),
      ...(indexPath ? { indexPath } : {}),
      ...(description ? { description } : {}),
      ...(previewImgUrl ? { previewImageUrl: previewImgUrl } : {}),
      ...(iconUrl ? { iconUrl } : {}),
      features,
      ...(rawState ? { state: rawState } : {}),
      players: Array.isArray(data.players) ? data.players.map((p: any) => String(p?.name || '')).filter(Boolean) : [],
      ...(senderName ? { senderName } : {}),
    }, {
      ...(subtitle ? { subtitle } : {}),
      ...(spaceUrl ? { url: spaceUrl } : {}),
      ...(indexPath ? { path: indexPath } : {}),
      ...(imgUrl ? { imageUrl: imgUrl } : {}),
    });
  }

  if (kind === 'pairing_launcher') {
    const title = String(data.title || data.person_name || data.space_request_name || '协作配对邀请').trim();
    const url = String(data.invitation_url || '').trim() || undefined;
    return base('pairing_launcher', title, {
      body: String(data.body || '').trim() || undefined,
      buttonLabel: String(data.button_label || '查看邀请').trim(),
      level: String(data.level || '').trim() || undefined,
      url,
    }, {
      ...(url ? { url } : {}),
      subtitle: String(data.body || '').trim() || undefined,
    });
  }

  if (kind === 'meeting' || kind === 'meeting_card' || kind === 'phone_call' || kind === 'phone_call_card') {
    const isMeeting = kind === 'meeting' || kind === 'meeting_card';
    const notes = nestedObject(data.notes);
    const rawSummary = Array.isArray(notes.summary)
      ? notes.summary
      : Array.isArray(data.summary)
        ? data.summary
        : Array.isArray(data.highlights)
          ? data.highlights
          : [];
    const summaryArr = rawSummary.map((x: unknown) => String(x)).filter(Boolean);
    const insightsArr = Array.isArray(data.insights) ? data.insights.map((x: any) => String(x?.text || x || '')).filter(Boolean) : [];
    const phoneObj = nestedObject(data.phoneCall || data.phone_call);
    const statusText = String(data.status || phoneObj.status || '').trim() || undefined;
    return base(isMeeting ? 'meeting' : 'phone_call', String(data.title || (isMeeting ? '会议助手记录' : '电话任务记录')).trim(), {
      status: statusText,
      summary: summaryArr,
      insights: insightsArr.slice(0, 5),
    }, {
      subtitle: statusText || summaryArr[0],
    });
  }

  if (kind === 'payment_handoff') {
    const merchant = nestedObject(data.merchant);
    const amount = nestedObject(data.amount);
    const upi = nestedObject(data.upi);
    const priceLabel = formatMinorPrice(
      typeof amount.minor === 'number' ? amount.minor / 100 : amount.minor,
      String(amount.currency || ''),
    );
    return base('payment_handoff', String(merchant.display_name || '支付请求').trim(), {
      amount: priceLabel || undefined,
      qrLink: String(upi.qr_link || '').trim() || undefined,
      payee: String(upi.payee_vpa || '').trim() || undefined,
    }, {
      ...(typeof upi.qr_link === 'string' && upi.qr_link ? { url: upi.qr_link } : {}),
      subtitle: priceLabel || undefined,
    });
  }

  if (kind === 'professional_consent') {
    return base('professional_consent', '专业工具授权', {
      toolFamily: String(data.tool_family || '').trim() || undefined,
      consentScope: String(data.consent_scope || '').trim() || undefined,
      status: String(data.status || '').trim() || undefined,
    }, {
      subtitle: String(data.consent_scope || data.status || '').trim() || undefined,
    });
  }

  if (kind === 'peloton_classes' || (kind === 'json' && String(data.widget_type || '') === 'peloton_classes')) {
    const classes = (Array.isArray(data.classes) ? data.classes : []).map((c: any) => ({
      title: String(c?.title || '课程').trim(),
      subtitle: [c?.instructor_name, c?.duration_minutes ? `${c.duration_minutes} 分钟` : ''].filter(Boolean).join(' · ') || undefined,
      imageUrl: String(c?.thumbnail_url || '').trim() || undefined,
    }));
    return base('peloton_classes', String(data.title || '课程推荐').trim(), { classes }, {
      subtitle: String(data.subtitle || '').trim() || undefined,
    });
  }

  if (kind === 'browser_task' || kind === 'browser_activity') {
    const taskObj = nestedObject(data.browserTask || data.browser_task || data);
    const rawStatus = String(taskObj.status || data.status || '').trim();
    const rawTitle = String(
      taskObj.title || taskObj.label || taskObj.goal || taskObj.task_title || taskObj.name || '',
    ).trim();
    const displayRaw = String(w.display_text || '').trim();
    const isStatusOnly = (s: string) => /^(?:completed|done|succeeded|success|superseded|needs[_\s-]?user|needs[_\s-]?input|running|in[_\s-]?progress|failed|error|cancelled|canceled|stopped)$/i.test(s.trim());
    const title = (rawTitle && !isStatusOnly(rawTitle) ? rawTitle : '')
      || (displayRaw && !isStatusOnly(displayRaw) ? displayRaw : '')
      || '浏览器任务';
    const statusLabel = rawStatus || (isStatusOnly(displayRaw) ? displayRaw : (isStatusOnly(rawTitle) ? rawTitle : ''));
    const summary = String(taskObj.summary || taskObj.description || '').trim() || undefined;
    const url = String(taskObj.url || nestedObject(taskObj.current_site).url || data.url || '').trim() || undefined;
    const siteDomain = String(nestedObject(taskObj.current_site).domain || data.domain || '').trim() || undefined;
    const taskId = String(
      taskObj.browser_task_id || taskObj.browserTaskId || taskObj.task_id || taskObj.id || data.browser_task_id || '',
    ).trim() || undefined;
    const previewPath = String(
      taskObj.screenshot_path || taskObj.preview_path || taskObj.image_path ||
      nestedObject(taskObj.screenshot).path || nestedObject(taskObj.preview).path ||
      data.screenshot_path || data.image_path || '',
    ).trim() || undefined;
    const previewUrl = String(
      taskObj.screenshot_url || taskObj.preview_url || taskObj.image_url ||
      nestedObject(taskObj.screenshot).url || nestedObject(taskObj.preview).url ||
      data.screenshot_url || data.image_url || '',
    ).trim() || undefined;
    return base('browser_task', title, {
      status: statusLabel || undefined,
      taskId,
      summary,
      url,
      siteDomain,
      previewPath,
      previewUrl,
    }, {
      ...(url ? { url } : {}),
      ...(previewUrl ? { imageUrl: previewUrl } : {}),
      ...(previewPath ? { path: previewPath } : {}),
      subtitle: summary || siteDomain,
    });
  }

  if (kind === 'node_card') {
    const title = String(data.title || data.name || data.label || w.display_text || '节点卡片').trim();
    const summary = String(data.summary || data.description || data.text || data.markdown || '').trim() || undefined;
    const url = String(data.url || nestedObject(data.action).url || '').trim() || undefined;
    return base('node_card', title, {
      nodeType: String(data.type || '').trim() || undefined,
      markdown: summary,
      url,
    }, {
      ...(url ? { url } : {}),
      subtitle: summary,
    });
  }

  if (
    kind === 'end_call'
    || kind === 'call_end'
    || kind === 'call_ended'
    || kind === 'voice_call_end'
    || kind === 'call_in'
    || kind === 'start_call'
  ) {
    const isStart = kind === 'call_in' || kind === 'start_call';
    const rawDetail = String(data.markdown || data.summary || data.text || w.display_text || '').trim();
    const defaultTitle = isStart ? '已开启语音通话' : '语音通话已结束';
    const cleanedDetail = /^(?:end_call|call_end|call_ended|call_in|call\s+in|start_call|语音通话已结束|已开启语音通话)$/i.test(rawDetail)
      ? ''
      : rawDetail;
    const durationSec = parseDurationSeconds(data, w);
    const rawDurationText = typeof data.duration === 'string' ? data.duration.trim() : '';
    const rawTurns = Array.isArray(data.turns)
      ? data.turns
      : Array.isArray(nestedObject(data.transcript).messages)
        ? nestedObject(data.transcript).messages
        : [];
    const parsedTurns = rawTurns
      .map((item: any) => {
        if (!item || typeof item !== 'object') return null;
        const rawRole = String(item.role || item.sender || '').toLowerCase();
        const role = rawRole === 'user' ? 'user' : rawRole === 'assistant' || rawRole === 'bot' ? 'assistant' : null;
        const text = String(item.text || item.content || '').trim();
        return role && text ? { role, text } : null;
      })
      .filter(Boolean);
    return base('call_status', defaultTitle, {
      status: isStart ? 'started' : 'ended',
      ...(cleanedDetail ? { summary: cleanedDetail } : {}),
      ...(durationSec !== undefined ? { durationSec } : {}),
      ...(rawDurationText ? { duration: rawDurationText } : {}),
      ...(parsedTurns.length > 0 ? { turns: parsedTurns } : {}),
    }, {
      ...(cleanedDetail ? { subtitle: cleanedDetail.slice(0, 120) } : {}),
      ...(durationSec !== undefined ? { durationSec } : {}),
    });
  }

  if (kind === 'podcast' || kind === 'podcast_episode') {
    const audioObj = nestedObject(data.audio || data.episode || w.audio);
    const title = String(data.title || audioObj.title || w.display_text || '播客剧集').trim();
    const audioPath = String(data.audio_file_path || data.audio_path || data.audioPath || data.file_path || audioObj.audio_file_path || audioObj.audio_path || audioObj.path || '').trim() || undefined;
    const audioUrl = String(data.audio_url || data.audioUrl || data.enclosure_url || data.url || audioObj.audio_url || audioObj.url || '').trim() || undefined;
    const coverUrl = String(
      data.cover_image_url || data.cover_url || data.coverUrl || data.artwork_url || data.artworkUrl || data.thumbnail_url || data.image_url ||
      audioObj.cover_image_url || audioObj.cover_url || audioObj.artwork_url || '',
    ).trim() || undefined;
    const feedName = String(data.show_name || data.feed_title || data.feed_name || audioObj.show_name || audioObj.feed_title || '').trim() || undefined;
    const summary = String(data.summary || data.description || data.subtitle || audioObj.summary || '').trim() || undefined;
    const durationSec = parseDurationSeconds(data, audioObj);
    if (!audioPath && !audioUrl) return null;
    return {
      id: `podcast:${widgetId}`,
      name: title,
      kind: 'audio',
      isPodcast: true,
      ...(audioPath ? { path: audioPath } : {}),
      ...(audioUrl ? { url: audioUrl } : {}),
      ...(coverUrl ? { imageUrl: coverUrl } : {}),
      ...(feedName ? { feedName } : {}),
      ...(summary ? { subtitle: summary.slice(0, 160) } : {}),
      ...(durationSec !== undefined ? { durationSec } : {}),
      widgetId,
      ...(hostMsgId ? { hostMessageId: hostMsgId } : {}),
    };
  }

  if (kind === 'fallback') {
    const md = String(data.markdown || w.display_text || '').trim();
    if (!md) return null;
    const originKind = String(data.originWidgetKind || '').trim();
    if (/^(?:end_call|call_end|call_ended|voice_call_end|call_in|start_call)$/i.test(originKind)) {
      const isStart = /^(?:call_in|start_call)$/i.test(originKind);
      const defaultTitle = isStart ? '已开启语音通话' : '语音通话已结束';
      const cleanedDetail = /^(?:end_call|call_end|call_ended|call_in|call\s+in|start_call|语音通话已结束|已开启语音通话)$/i.test(md) ? '' : md;
      const durationSec = parseDurationSeconds(data, w);
      return base('call_status', defaultTitle, {
        status: isStart ? 'started' : 'ended',
        ...(cleanedDetail ? { summary: cleanedDetail } : {}),
        ...(durationSec !== undefined ? { durationSec } : {}),
      }, {
        ...(cleanedDetail ? { subtitle: cleanedDetail.slice(0, 120) } : {}),
        ...(durationSec !== undefined ? { durationSec } : {}),
      });
    }
    const cleanTitle = originKind && !/^[a-z0-9_]+$/i.test(originKind) ? originKind : '富媒体卡片';
    return base('fallback', cleanTitle, {
      markdown: md,
      ...(originKind ? { originWidgetKind: originKind } : {}),
    });
  }

  return null;
}

export function museEventArtifacts(value: Record<string, any>): MessageArtifact[] {
  const payload = museEventPayload(value);
  const message = payload.message && typeof payload.message === 'object' ? payload.message as Record<string, any> : {};
  const transcript = payload.transcript && typeof payload.transcript === 'object' ? payload.transcript as Record<string, any> : {};
  const defaultHostMessageId = museEventMessageId(value) || undefined;
  const found: MessageArtifact[] = [];
  const push = (item: MessageArtifact | null) => {
    if (item) found.push(item);
  };

  const inspectParts = (parts: unknown, typeHint = '') => {
    if (!Array.isArray(parts)) return;
    parts.forEach((part, idx) => push(artifactFromRecord(part, idx, typeHint)));
  };

  if (Array.isArray(transcript.messages)) {
    for (const msg of transcript.messages) {
      if (msg && typeof msg === 'object') {
        inspectParts(msg.content);
        inspectParts(msg.artifacts);
        inspectParts(msg.files);
        inspectParts(msg.images, 'image');
        inspectParts(msg.resources);
        inspectParts(msg.attachments);
        inspectParts(msg.media);
      }
    }
  }
  inspectParts(payload.content);
  inspectParts(message.content);
  inspectParts(payload.items);
  inspectParts(payload.artifacts);
  inspectParts(message.artifacts);
  inspectParts(payload.files);
  inspectParts(message.files);
  inspectParts(payload.attachments);
  inspectParts(message.attachments);
  inspectParts(payload.images, 'image');
  inspectParts(message.images, 'image');
  inspectParts(payload.resources);
  inspectParts(message.resources);
  inspectParts(payload.media);
  inspectParts(message.media);

  if (payload.tool_result && typeof payload.tool_result === 'object') {
    push(artifactFromRecord(payload.tool_result, found.length));
    inspectParts(payload.tool_result.files);
    inspectParts(payload.tool_result.artifacts);
    inspectParts(payload.tool_result.images, 'image');
  }
  push(artifactFromRecord(payload.artifact, found.length));
  push(artifactFromRecord(payload.sandbox_file, found.length));

  const widgetCandidates = collectMusePresentations(value, payload, message);
  const seenWidgetIds = new Set<string>();
  for (let wIdx = 0; wIdx < widgetCandidates.length; wIdx += 1) {
    const w = widgetCandidates[wIdx];
    const kind = String(w.kind || w.type || '').trim().toLowerCase();
    const data = nestedObject(w.data || w);
    const widgetId = String(w.widgetId || w.widget_id || w.presentationId || w.presentation_id || w.id || `w-${wIdx}`).trim();
    const hostMsgId = String(w.host_message_id || w.hostMessageId || payload.host_message_id || payload.hostMessageId || payload.reply_to_message_id || payload.replyToMessageId || defaultHostMessageId || '').trim() || undefined;
    const stateObj = nestedObject(w.state);
    const stateData = nestedObject(stateObj.data);

    if (kind === 'internal_link_action_card' || kind === 'external_link' || (kind === 'text_with_button' && (data.action || (data.type && data.data)))) {
      const rawExtUrl = String(data.url || data.href || data.action?.url || '').trim();
      const rawExtType = String(data.action?.type || data.type || '').trim().toLowerCase();
      const isPlainExternalLink = (
        kind === 'external_link'
        || (kind === 'internal_link_action_card' && rawExtType === 'external_link' && !data.button_label && !data.buttonLabel && !data.action?.label && !data.action?.actionLabel && !data.action?.action_label)
      )
        && !data.action?.connector_id
        && !data.connector_id
        && !data.action?.connectorId
        && !data.connectorId
        && !/connector|api_key|credential|traveler/i.test(rawExtType)
        && !parseMuseApiKeyLinkUrl(rawExtUrl)
        && !parseMuseCredentialLinkUrl(rawExtUrl)
        && !/\/traveler-profile\b/i.test(rawExtUrl);
      if (isPlainExternalLink) {
        const previewCard = parseMuseRichCardPresentation('link_preview', data, w, widgetId, hostMsgId);
        if (previewCard && !seenWidgetIds.has(widgetId)) {
          seenWidgetIds.add(widgetId);
          found.push(previewCard);
          continue;
        }
      }
      const unpacked = unpackInternalLinkActionCard(data, stateObj, stateData, kind);
      if (unpacked.rawUrl || unpacked.connectorId || unpacked.rawActionType || data.title) {
        found.push({
          id: `action-card:${widgetId}`,
          name: unpacked.title,
          kind: 'action_card',
          ...(unpacked.rawUrl ? { url: unpacked.rawUrl } : {}),
          widgetId,
          ...(hostMsgId ? { hostMessageId: hostMsgId } : {}),
          promptId: `widget:${widgetId}`,
          ...(unpacked.subtitle ? { subtitle: unpacked.subtitle } : {}),
          ...(unpacked.actionType ? { actionType: unpacked.actionType } : {}),
          ...(unpacked.actionLabel ? { actionLabel: unpacked.actionLabel } : {}),
          ...(unpacked.connectorId ? { connectorId: unpacked.connectorId } : {}),
          ...(unpacked.provider ? { provider: unpacked.provider } : {}),
          ...(unpacked.imageUrl ? { imageUrl: unpacked.imageUrl } : {}),
          ...(unpacked.completed ? { completed: unpacked.completed } : {}),
        });
      }
      continue;
    }

    if (kind === 'text_with_button' || kind === 'complimentary_subscription') {
      const headerObj = nestedObject(data.header);
      const rawButtons = Array.isArray(data.buttons) ? data.buttons : [];
      const btnObj = nestedObject(data.button || rawButtons[0]);
      const secBtns = Array.isArray(data.secondary_buttons) ? data.secondary_buttons : rawButtons.slice(1);
      const title = String(headerObj.title || data.title || (kind === 'complimentary_subscription' ? '会员权益提示' : '操作提示')).trim();
      const bodyText = String(data.text || '').trim();
      const btnLabel = String(btnObj.label || btnObj.buttonText || btnObj.title || '').trim();
      if ((bodyText || btnLabel) && !seenWidgetIds.has(widgetId)) {
        seenWidgetIds.add(widgetId);
        found.push({
          id: `${kind}:${widgetId}`,
          name: title,
          subtitle: String(headerObj.subtitle || '').trim() || undefined,
          kind: 'rich_card',
          cardType: 'text_with_button',
          cardData: {
            text: bodyText,
            button: btnLabel ? {
              label: btnLabel,
              url: typeof (btnObj.url || btnObj.buttonUrl) === 'string' && kind !== 'complimentary_subscription'
                ? String(btnObj.url || btnObj.buttonUrl)
                : undefined,
              value: typeof (btnObj.value || btnObj.replyToText) === 'string'
                ? String(btnObj.value || btnObj.replyToText)
                : undefined,
              disabled: Boolean(btnObj.disabled),
              style: String(btnObj.style || 'primary'),
            } : undefined,
            secondaryButtons: secBtns.filter((b: any) => b && (b.label || b.buttonText)).map((b: any) => ({
              label: String(b.label || b.buttonText),
              url: typeof (b.url || b.buttonUrl) === 'string' ? String(b.url || b.buttonUrl) : undefined,
              value: typeof (b.value || b.replyToText) === 'string' ? String(b.value || b.replyToText) : undefined,
              disabled: Boolean(b.disabled),
            })),
          },
          widgetId,
          ...(hostMsgId ? { hostMessageId: hostMsgId } : {}),
        });
      }
      continue;
    }

    if (kind === 'voice_options') {
      const rawVoices = Array.isArray(data.options) ? data.options : [];
      const options = rawVoices
        .filter((v: any) => v && typeof v === 'object' && (v.label || v.name || v.voice_id))
        .map((v: any) => {
          const nameLabel = String(v.label || v.name || v.voice_id).trim();
          const voiceId = String(v.voice_id || v.voiceId || '').trim();
          const audioUrl = String(v.preview_url || v.audio_url || v.sample_url || v.audioUrl || v.url || '').trim() || undefined;
          return {
            label: nameLabel,
            value: voiceId ? `我想切换语音音色为 ${nameLabel} (voice_id: ${voiceId})` : nameLabel,
            ...(voiceId && voiceId !== nameLabel ? { description: voiceId } : {}),
            ...(voiceId ? { voiceId } : {}),
            ...(audioUrl ? { audioUrl } : {}),
          };
        });
      if (options.length && !seenWidgetIds.has(widgetId)) {
        seenWidgetIds.add(widgetId);
        const selectedVoice = String(stateData.selectedText || stateObj.selectedText || stateData.voice_id || '').trim();
        found.push({
          id: `voice-options:${widgetId}`,
          name: String(data.title || '选择语音音色').trim(),
          kind: 'option_group',
          widgetId,
          ...(hostMsgId ? { hostMessageId: hostMsgId } : {}),
          options,
          buttonStyle: 'voice_circles',
          ...(selectedVoice ? { selectedText: selectedVoice } : {}),
          cardData: {
            ...(typeof data.browse_all_url === 'string' && data.browse_all_url ? { browseAllUrl: data.browse_all_url } : {}),
          },
        });
      }
      continue;
    }

    if (kind === 'option') {
      const rawOptions = Array.isArray(data.options) ? data.options : [];
      const options = rawOptions
        .map((opt: any) => {
          if (typeof opt === 'string') {
            const clean = opt.trim();
            return clean ? { label: clean, value: clean } : null;
          }
          if (!opt || typeof opt !== 'object') return null;
          const label = String(opt.label || opt.title || opt.text || opt.value || opt.caption || '').trim();
          const val = String(opt.value || opt.text || opt.label || opt.title || '').trim();
          const description = String(opt.description || opt.subtitle || opt.detail || '').trim() || undefined;
          return label ? { label, value: val || label, ...(description ? { description } : {}) } : null;
        })
        .filter(Boolean) as Array<{ label: string; value: string; description?: string }>;
      if (!options.length) continue;
      if (seenWidgetIds.has(widgetId)) continue;
      seenWidgetIds.add(widgetId);
      const selectedText = String(
        stateData.selectedText || stateObj.selectedText || stateData.selectedOption || stateObj.selectedOption || stateData.selectedValue || stateObj.selectedValue || '',
      ).trim();
      const rawVersion = Number(stateObj.version ?? stateData.version ?? 0);
      const stateVersion = Number.isFinite(rawVersion) && rawVersion >= 0 ? rawVersion : 0;
      const customObj = nestedObject(data.custom_input || data.customInput);
      const customInputPlaceholder = typeof customObj.placeholder === 'string' && customObj.placeholder.trim() ? customObj.placeholder.trim() : undefined;
      const buttonStyle = String(data.button_style || data.buttonStyle || '').trim() === 'center_aligned_filled'
        ? 'center_aligned_filled'
        : 'dotted_lines';
      const title = String(data.title || data.display_text || w.display_text || '快捷选项').trim();
      const completed = isOptionWidgetCompleted(stateObj, stateData) || Boolean(selectedText);
      found.push({
        id: `option-group:${widgetId}`,
        name: title,
        kind: 'option_group',
        widgetId,
        ...(hostMsgId ? { hostMessageId: hostMsgId } : {}),
        options,
        buttonStyle,
        ...(selectedText ? { selectedText } : {}),
        stateVersion,
        ...(customInputPlaceholder ? { customInputPlaceholder } : {}),
        ...(completed ? { completed } : {}),
      });
      continue;
    }

    if (kind === 'file' || kind === 'slides') {
      const fileObj = nestedObject(kind === 'slides' ? (data.deck || data.file || data) : (data.file || data));
      if (!fileObj.missing) {
        const rawPath = String(fileObj.path || fileObj.file_path || fileObj.filePath || '').trim();
        const rawUrl = String(fileObj.url || data.url || '').trim();
        const path = normalizeMuseSandboxPath(rawPath) || (MUSE_LOCAL_MEDIA_RE.test(rawUrl) ? normalizeMuseSandboxPath(rawUrl) : '');
        const url = rawUrl && !path ? rawUrl : '';
        if (path || url) {
          const mimeType = String(fileObj.mime || fileObj.mime_type || fileObj.mimeType || '').trim()
            || (kind === 'slides' ? 'application/vnd.openxmlformats-officedocument.presentationml.presentation' : undefined);
          const sizeBytes = Number(fileObj.byte_len ?? fileObj.byteLen ?? fileObj.size_bytes ?? fileObj.size);
          const label = String(
            fileObj.label || fileObj.title || fileObj.filename || fileObj.name ||
            data.title || data.label || path.split('?')[0].split('/').pop() || '文档',
          ).trim();
          const artKind = kind === 'slides' ? 'artifact' : inferArtifactKind('artifact', path || label, mimeType);
          if (!seenWidgetIds.has(widgetId)) {
            seenWidgetIds.add(widgetId);
            found.push({
              id: `${kind}:${widgetId}`,
              name: label,
              ...(path ? { path } : {}),
              ...(url ? { url } : {}),
              kind: artKind,
              ...(mimeType ? { mimeType } : {}),
              ...(Number.isFinite(sizeBytes) && sizeBytes > 0 ? { sizeBytes } : {}),
              widgetId,
              ...(hostMsgId ? { hostMessageId: hostMsgId } : {}),
            });
          }
        }
      }
      continue;
    }

    if (kind === 'letter') {
      const title = String(data.title || data.label || w.display_text || '简报').trim();
      const rawPreview = data.body_preview ?? data.bodyPreview;
      const previewObj = nestedObject(rawPreview);
      const previewObjData = nestedObject(previewObj.data);
      const previewImgPath = normalizeMuseSandboxPath(String(previewObjData.path || previewObj.path || '').trim());
      const preview = typeof rawPreview === 'string'
        ? rawPreview.trim() || undefined
        : (typeof data.subtitle === 'string' && data.subtitle.trim()) || (typeof data.byline === 'string' && data.byline.trim()) || undefined;
      const contentObj = nestedObject(data.content);
      const contentData = nestedObject(contentObj.data);
      const path = normalizeMuseSandboxPath(String(contentData.path || data.path || '').trim());
      if ((title || path || preview || previewImgPath) && !seenWidgetIds.has(widgetId)) {
        seenWidgetIds.add(widgetId);
        found.push({
          id: `letter:${widgetId}`,
          name: `${typeof data.emoji === 'string' && data.emoji.trim() ? `${data.emoji.trim()} ` : ''}${title}`,
          ...(path ? { path } : {}),
          ...(preview ? { subtitle: preview } : {}),
          ...(previewImgPath ? { posterUrl: previewImgPath } : {}),
          kind: 'artifact',
          widgetId,
          ...(hostMsgId ? { hostMessageId: hostMsgId } : {}),
        });
      }
      continue;
    }

    if (kind === 'html') {
      const htmlStr = String(data.html || '').trim();
      if (htmlStr && !seenWidgetIds.has(widgetId)) {
        seenWidgetIds.add(widgetId);
        found.push({
          id: `html:${widgetId}`,
          name: String(data.name || data.title || '交互页面').trim(),
          subtitle: String(data.fallback_text || data.fallbackText || '').trim() || undefined,
          kind: 'html',
          mimeType: 'text/html',
          htmlContent: htmlStr,
          widgetId,
          ...(hostMsgId ? { hostMessageId: hostMsgId } : {}),
        });
      }
      continue;
    }

    if (kind === 'video') {
      const vids = Array.isArray(data.videos) ? data.videos : (data.video ? [data.video] : [data]);
      if (!seenWidgetIds.has(widgetId)) {
        seenWidgetIds.add(widgetId);
        vids.forEach((vid: any, vidIdx: number) => {
          if (!vid || typeof vid !== 'object' || vid.missing) return;
          const variants = nestedObject(vid.variants);
          const rawVidPath = String(vid.path || vid.filePath || vid.file_path || '').trim();
          const rawVidUrl = String(variants.original || vid.url || vid.video_url || vid.videoUrl || '').trim();
          const path = normalizeMuseSandboxPath(rawVidPath) || (MUSE_LOCAL_MEDIA_RE.test(rawVidUrl) ? normalizeMuseSandboxPath(rawVidUrl) : '');
          const url = rawVidUrl && !path ? rawVidUrl : '';
          if (!path && !url) return;
          const label = String(vid.label || vid.title || vid.name || (path || url).split('?')[0].split('/').pop() || `video-${vidIdx + 1}.mp4`).trim();
          const durationMs = Number(vid.duration_ms ?? vid.durationMs);
          const durationSec = Number.isFinite(durationMs) && durationMs > 0
            ? durationMs / 1000
            : parseDurationSeconds(vid, data);
          const width = Number(vid.width);
          const height = Number(vid.height);
          const sizeBytes = Number(vid.byte_len ?? vid.byteLen ?? vid.size_bytes ?? vid.size);
          const mimeType = String(vid.mime || vid.mime_type || vid.mimeType || '').trim() || 'video/mp4';
          const posterRaw = String(vid.poster || vid.thumbnail || vid.thumbnail_url || vid.thumbnailUrl || '').trim();
          found.push({
            id: `video:${widgetId}:${vidIdx}`,
            name: label,
            ...(path ? { path } : {}),
            ...(url ? { url } : {}),
            kind: 'video',
            mimeType,
            ...(Number.isFinite(sizeBytes) && sizeBytes > 0 ? { sizeBytes } : {}),
            ...(durationSec !== undefined ? { durationSec } : {}),
            ...(Number.isFinite(width) && width > 0 ? { width } : {}),
            ...(Number.isFinite(height) && height > 0 ? { height } : {}),
            ...(posterRaw ? { posterUrl: posterRaw } : {}),
            widgetId,
            ...(hostMsgId ? { hostMessageId: hostMsgId } : {}),
          });
        });
      }
      continue;
    }

    if (kind === 'audio') {
      const audioObj = nestedObject(data.audio || data);
      if (!audioObj.missing) {
        const rawPath = String(audioObj.path || '').trim();
        const rawUrl = String(audioObj.url || data.url || '').trim();
        const path = normalizeMuseSandboxPath(rawPath) || (MUSE_LOCAL_MEDIA_RE.test(rawUrl) ? normalizeMuseSandboxPath(rawUrl) : '');
        const url = rawUrl && !path ? rawUrl : '';
        if (path || url) {
          const label = String(audioObj.label || path.split('?')[0].split('/').pop() || '语音消息').trim();
          const durationMs = Number(audioObj.duration_ms ?? audioObj.durationMs);
          if (!seenWidgetIds.has(widgetId)) {
            seenWidgetIds.add(widgetId);
            found.push({
              id: `audio:${widgetId}`,
              name: label,
              ...(path ? { path } : {}),
              ...(url ? { url } : {}),
              kind: 'audio',
              ...(Number.isFinite(durationMs) && durationMs > 0 ? { durationSec: durationMs / 1000 } : {}),
              isVoiceNote: true,
              widgetId,
              ...(hostMsgId ? { hostMessageId: hostMsgId } : {}),
            });
          }
        }
      }
      continue;
    }

    if (kind === 'image') {
      const imgs = Array.isArray(data.images) ? data.images : (data.image ? [data.image] : [data]);
      if (!seenWidgetIds.has(widgetId)) {
        seenWidgetIds.add(widgetId);
        imgs.forEach((img: any, imgIdx: number) => {
          if (!img || typeof img !== 'object' || img.missing) return;
          const variants = nestedObject(img.variants);
          const rawImgPath = String(img.path || img.filePath || img.file_path || '').trim();
          const rawImgUrl = String(variants.original || img.url || img.image_url || img.imageUrl || '').trim();
          const path = normalizeMuseSandboxPath(rawImgPath) || (MUSE_LOCAL_MEDIA_RE.test(rawImgUrl) ? normalizeMuseSandboxPath(rawImgUrl) : '');
          const url = rawImgUrl && !path ? rawImgUrl : '';
          if (!path && !url) return;
          const label = String(img.label || img.title || (path || url).split('?')[0].split('/').pop() || `image-${imgIdx + 1}.png`).trim();
          found.push({
            id: `image:${widgetId}:${imgIdx}`,
            name: label,
            ...(path ? { path } : {}),
            ...(url ? { url } : {}),
            kind: 'image',
            widgetId,
            ...(hostMsgId ? { hostMessageId: hostMsgId } : {}),
          });
        });
      }
      continue;
    }

    const richCard = parseMuseRichCardPresentation(kind, data, w, widgetId, hostMsgId);
    if (richCard) {
      if (!seenWidgetIds.has(widgetId)) {
        seenWidgetIds.add(widgetId);
        found.push(richCard);
      }
      continue;
    }

    const images = Array.isArray(data.images) ? data.images : [];
    if (kind !== 'image_options' && !images.length) {
      if (kind && kind !== 'scheduled_task_created_activity') {
        const fbTitle = String(data.title || data.name || data.label || w.display_text || kind).trim();
        const fbMarkdown = String(data.markdown || data.summary || data.description || data.text || w.reply_to_text || w.display_text || '').trim();
        const fbUrl = String(data.url || data.href || nestedObject(data.action).url || nestedObject(data.data).url || '').trim() || undefined;
        if ((fbMarkdown || fbUrl || data.title || data.name) && !seenWidgetIds.has(widgetId)) {
          seenWidgetIds.add(widgetId);
          const isCallMarker = /^(?:end_call|call_end|call_ended|voice_call_end|call_in|start_call)$/i.test(kind)
            || /^(?:end_call|call_end|call_ended|voice_call_end|call_in|start_call)$/i.test(fbTitle);
          if (isCallMarker) {
            const isStart = /^(?:call_in|start_call)$/i.test(kind) || /^(?:call_in|start_call)$/i.test(fbTitle);
            const defaultTitle = isStart ? '已开启语音通话' : '语音通话已结束';
            const cleanedDetail = /^(?:end_call|call_end|call_ended|call_in|call\s+in|start_call|语音通话已结束|已开启语音通话)$/i.test(fbMarkdown)
              ? ''
              : fbMarkdown;
            found.push({
              id: `call_status:${widgetId}`,
              name: defaultTitle,
              kind: 'rich_card',
              cardType: 'call_status',
              cardData: {
                status: isStart ? 'started' : 'ended',
                ...(cleanedDetail ? { summary: cleanedDetail } : {}),
              },
              ...(cleanedDetail ? { subtitle: cleanedDetail.slice(0, 120) } : {}),
              widgetId,
              ...(hostMsgId ? { hostMessageId: hostMsgId } : {}),
            });
          } else {
            const humanTitle = fbTitle && !/^[a-z0-9_]+$/i.test(fbTitle) ? fbTitle : '提示卡片';
            const bodyMd = fbMarkdown && fbMarkdown !== humanTitle ? fbMarkdown : '';
            found.push({
              id: `fallback:${widgetId}`,
              name: humanTitle,
              kind: 'rich_card',
              cardType: 'fallback',
              cardData: {
                markdown: bodyMd || fbMarkdown || humanTitle,
                originWidgetKind: kind,
                ...(fbUrl ? { url: fbUrl } : {}),
              },
              ...(fbUrl ? { url: fbUrl } : {}),
              widgetId,
              ...(hostMsgId ? { hostMessageId: hostMsgId } : {}),
            });
          }
        }
      }
      continue;
    }
    if (seenWidgetIds.has(widgetId)) continue;
    seenWidgetIds.add(widgetId);
    const rawSelected = Array.isArray(stateData.selectedIndices)
      ? stateData.selectedIndices
      : Array.isArray(stateObj.selectedIndices)
        ? stateObj.selectedIndices
        : [];
    const selectedSet = new Set(rawSelected.map((n: unknown) => Number(n)).filter((n: number) => Number.isFinite(n)));
    images.forEach((img: any, imgIdx: number) => {
      if (!img) return;
      const rec = typeof img === 'string' ? { path: img } : (img as Record<string, any>);
      const rawImgPath = String(rec.path || rec.filePath || rec.file_path || '').trim();
      const rawImgUrl = String(rec.url || rec.image_url || rec.imageUrl || '').trim();
      const path = rawImgPath || (MUSE_LOCAL_MEDIA_RE.test(rawImgUrl) ? rawImgUrl : '');
      const url = rawImgUrl && rawImgUrl !== path ? rawImgUrl : (!path && rawImgUrl ? rawImgUrl : '');
      if (!path && !url) return;
      const imageId = String(rec.imageId || rec.image_id || '').trim() || undefined;
      const name = String(rec.label || rec.title || rec.name || (path || url).split('?')[0].split('/').pop() || `option-${imgIdx + 1}.png`).trim();
      found.push({
        id: `${widgetId}:${imageId || imgIdx}`,
        name,
        ...(path ? { path } : {}),
        ...(url ? { url } : {}),
        kind: 'image',
        widgetId,
        ...(hostMsgId ? { hostMessageId: hostMsgId } : {}),
        ...(imageId ? { imageId } : {}),
        optionIndex: imgIdx,
        selected: selectedSet.has(imgIdx),
        multiSelect: Boolean(data.multiSelect ?? data.multi_select),
      });
    });
  }

  const rawTextCandidates = [
    payload.display_text,
    payload.markdown,
    payload.text,
    message.text,
    typeof payload.content === 'string' ? payload.content : '',
    typeof message.content === 'string' ? message.content : '',
    ...(Array.isArray(payload.content) ? payload.content.map((p: any) => p?.text || p?.markdown || '') : []),
    ...(Array.isArray(message.content) ? message.content.map((p: any) => p?.text || p?.markdown || '') : []),
  ];
  const widgetRe = /\[\[hatch_widget:([^\]]+)\]\]/g;
  const mdMediaRe = /(!?)\[([^\]]*)\]\(([^)\s]+)\)/g;
  const existingActionUrls = new Set(
    found.filter(item => item.kind === 'action_card' && item.url).map(item => String(item.url).trim()),
  );
  const existingPaths = new Set(
    found.map(item => normalizeMuseSandboxPath(String(item.path || ''))).filter(Boolean),
  );
  for (const raw of rawTextCandidates) {
    if (typeof raw !== 'string') continue;
    if (raw.includes('[image:')) {
      let im: RegExpExecArray | null;
      INLINE_WORKSPACE_IMAGE_RE.lastIndex = 0;
      while ((im = INLINE_WORKSPACE_IMAGE_RE.exec(raw)) !== null) {
        const mimeType = String(im[1] || '').trim() || undefined;
        const normalizedPath = normalizeMuseSandboxPath(String(im[2] || '').trim());
        if (!normalizedPath || existingPaths.has(normalizedPath)) continue;
        existingPaths.add(normalizedPath);
        const imgName = normalizedPath.split('?')[0].split('/').pop() || 'image.jpg';
        found.push({
          id: `inline-img:${normalizedPath}`,
          name: imgName,
          path: normalizedPath,
          kind: 'image',
          ...(mimeType ? { mimeType } : {}),
        });
      }
    }
    if (raw.includes('[[hatch_widget:')) {
      let m: RegExpExecArray | null;
      widgetRe.lastIndex = 0;
      while ((m = widgetRe.exec(raw)) !== null) {
        const inner = m[1].trim();
        let parsedName = '';
        let parsedPath = '';
        let parsedId = '';
        if (inner.startsWith('{')) {
          try {
            const obj = JSON.parse(inner) as Record<string, unknown>;
            parsedName = String(obj.filename || obj.name || obj.title || '').trim();
            parsedPath = String(obj.path || obj.file_path || '').trim();
            parsedId = String(obj.id || obj.widget_id || '').trim();
          } catch { /* ignore malformed widget json */ }
        }
        if (!parsedName && !parsedPath) {
          const kv = /([^\s|:]+(?:\.[A-Za-z0-9]{1,8}))/.exec(inner);
          if (kv) parsedPath = kv[1];
          parsedName = parsedPath.split('/').pop() || inner.split(/[|:]/)[0].trim() || 'Muse Artifact';
        }
        if (!parsedPath) continue;
        const normPath = normalizeMuseSandboxPath(parsedPath);
        if (!normPath || existingPaths.has(normPath)) continue;
        existingPaths.add(normPath);
        found.push({
          id: parsedId || parsedPath || `widget:${parsedName}:${found.length}`,
          name: parsedName || parsedPath.split('/').pop() || 'Muse Artifact',
          path: parsedPath,
          kind: inferArtifactKind('artifact', parsedPath),
        });
      }
    }
    if (raw.includes('](')) {
      let mm: RegExpExecArray | null;
      mdMediaRe.lastIndex = 0;
      while ((mm = mdMediaRe.exec(raw)) !== null) {
        const isBang = mm[1] === '!';
        const label = mm[2].trim();
        const src = mm[3].trim();
        const cleanSrc = src.split('?')[0];
        const isAudio = AUDIO_NAME_RE.test(cleanSrc);
        const isVideo = VIDEO_NAME_RE.test(cleanSrc);
        const isMuseLocal = MUSE_LOCAL_MEDIA_RE.test(src);
        if (!isBang && !isAudio && !isVideo) {
          const apiKeySpec = parseMuseApiKeyLinkUrl(src);
          if (apiKeySpec && !existingActionUrls.has(apiKeySpec.url)) {
            existingActionUrls.add(apiKeySpec.url);
            found.push({
              id: `action-card:link:${found.length}`,
              name: apiKeySpec.serviceName || label || 'API Key',
              subtitle: '连接器',
              kind: 'action_card',
              url: apiKeySpec.url,
              actionType: 'api_key',
              actionLabel: label || '填写 API Key',
              provider: apiKeySpec.serviceName,
            });
            continue;
          }
          const isDocLink =
            isMuseLocal ||
            DOWNLOADABLE_DOC_NAME_RE.test(cleanSrc) ||
            (MUSE_HOST_URL_RE.test(src) && DOCUMENT_NAME_RE.test(cleanSrc));
          if (isDocLink) {
            const normPath = isMuseLocal ? normalizeMuseSandboxPath(src) : '';
            if (normPath && existingPaths.has(normPath)) continue;
            if (normPath) existingPaths.add(normPath);
            const fallbackName = (normPath || cleanSrc).split('/').pop() || 'document';
            const docName = label && /\.[A-Za-z0-9]{1,8}$/.test(label) ? label : (label && fallbackName.includes('.') ? label : fallbackName);
            found.push({
              id: `md-doc:${normPath || src}:${found.length}`,
              name: docName,
              ...(normPath ? { path: normPath } : !/^https?:\/\//i.test(src) ? { path: normalizeMuseSandboxPath(src) } : { url: src }),
              kind: inferArtifactKind('artifact', normPath || cleanSrc),
            });
          }
          continue;
        }
        if (!isAudio && !isVideo && !(isBang && isMuseLocal)) continue;
        const name = label || cleanSrc.split('/').pop() || (isVideo ? 'video.mp4' : isAudio ? '语音消息' : 'image.png');
        found.push({
          id: `md:${src}:${found.length}`,
          name,
          ...(isMuseLocal || !/^https?:\/\//i.test(src) ? { path: src } : { url: src }),
          kind: isVideo ? 'video' : isAudio ? 'audio' : inferArtifactKind('image', name),
        });
      }
    }
  }

  return mergeMessageArtifacts(undefined, found) || [];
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

export function museHistoryTurnStatus(
  body: string,
  userMessageId: string,
): { reply: string; hasFinal: boolean; busy: boolean } {
  const candidates: Record<string, any>[] = [];
  try { candidates.push(JSON.parse(body)); } catch {
    for (const line of body.split(/\r?\n/).map(value => value.trim()).filter(Boolean)) {
      try { candidates.push(JSON.parse(line)); } catch { /* Ignore non-JSON framing. */ }
    }
  }
  const events = candidates.flatMap(value => museHistoryEvents(value));
  const payloadOf = (row: Record<string, any>) => museEventPayload(row);
  const userIndex = userMessageId
    ? events.findIndex(event => {
        const row = payloadOf(event);
        const type = String(event.event || event.event_name || event.type || '').toLowerCase();
        const role = String(row.role || row.author_role || '').toLowerCase();
        return (type === 'message.user' || role === 'user') && String(row.message_id || row.user_message_id || row.id || '') === userMessageId;
      })
    : Math.max(-1, events.length - 12);
  if (userMessageId && userIndex < 0) return { reply: '', hasFinal: false, busy: false };
  const sliceStart = userIndex >= 0 ? userIndex + 1 : 0;
  const replies: string[] = [];
  let hasFinal = false;
  let busy = false;
  for (const event of events.slice(sliceStart)) {
    const row = payloadOf(event);
    const type = String(event.event || event.event_name || event.type || '').toLowerCase();
    const role = String(row.role || row.author_role || '').toLowerCase();
    if (userMessageId && (type === 'message.user' || role === 'user')) break;
    if (type === 'agent.status') {
      const code = museEventActivityCode({ ...event, ...row });
      busy = museActivityBusy(code, row.busy);
      continue;
    }
    if (type !== 'message.assistant' && type !== 'delta.message_done' && role !== 'assistant') continue;
    const parentId = String(row.user_message_id || row.reply_to_message_id || row.parent_message_id || '');
    if (userMessageId && parentId && parentId !== userMessageId) continue;
    const text = museEventText(type === 'delta.message_done' ? type : 'message.assistant', row);
    if (text && replies[replies.length - 1] !== text) replies.push(text);
    if (type === 'delta.message_done' || type === 'message.assistant' || role === 'assistant') {
      hasFinal = true;
    }
  }
  return { reply: replies.join('\n\n').trim(), hasFinal, busy };
}

export function museAssistantReplyAfterAck(body: string, userMessageId: string): string {
  return museHistoryTurnStatus(body, userMessageId).reply;
}

export type MuseCredentialPrompt = {
  kind: 'credentials';
  id: string;
  accountId: string;
  sessionId?: string;
  hostMessageId?: string;
  widgetId?: string;
  approvalId?: string;
  title: string;
  subtitle?: string;
  contextText?: string;
  pageUrl: string;
  capture: 'sign_in' | 'verification_code';
  authMethod: 'login' | 'email' | 'otp';
  credentialId?: string;
  usernameLabel?: string;
  passwordLabel?: string;
  verificationCodeLabel?: string;
  captureAuthorization?: string;
  authProviders?: string[];
  candidates?: Array<{ credentialId: string; label: string }>;
  completed?: boolean;
  fromHistory?: boolean;
};

export type MuseApprovalDecisionOption = {
  kind: string;
  labelText?: string;
  scope?: string;
  opensUrl?: string;
};

export type MuseApprovalPrompt = {
  kind: 'approval';
  id: string;
  accountId: string;
  approvalId: string;
  sessionId?: string;
  threadId?: string;
  sessionScopeId?: string;
  scopeType?: string;
  title: string;
  summary?: string;
  contextText?: string;
  approvalType?: string;
  host?: string;
  reason?: string;
  permissionCaption?: string;
  detailSummary?: string;
  detailRows?: Array<{ label: string; value: string }>;
  decisionOptions: string[];
  decisionOptionItems?: MuseApprovalDecisionOption[];
  alwaysScope?: string;
  candidates?: Array<{ credentialId: string; label: string }>;
  credentialSelectionRequired?: boolean;
  origin?: string;
  editableMessage?: { subject?: string; body?: string };
  messageRevision?: number;
};

export type MuseOptionsPrompt = {
  kind: 'options';
  id: string;
  accountId: string;
  sessionId?: string;
  hostMessageId?: string;
  widgetId?: string;
  title?: string;
  subtitle?: string;
  contextText?: string;
  options: Array<{ label: string; value: string; description?: string }>;
  customInputPlaceholder?: string;
};

export type MuseApiKeyPrompt = {
  kind: 'api_key';
  id: string;
  accountId: string;
  sessionId?: string;
  widgetId?: string;
  hostMessageId?: string;
  connectorId?: string;
  actionLabel?: string;
  title: string;
  subtitle?: string;
  contextText?: string;
  provider: string;
  url?: string;
  connectorSpec?: Record<string, unknown>;
  dynamicCredentialSpec?: Record<string, unknown>;
  fromHistory?: boolean;
};

export type MuseInteractivePrompt =
  | MuseCredentialPrompt
  | MuseApprovalPrompt
  | MuseOptionsPrompt
  | MuseApiKeyPrompt;

function isOptionWidgetCompleted(state: Record<string, any>, stateData: Record<string, any>): boolean {
  if (
    (typeof state.selectedText === 'string' && state.selectedText.trim()) ||
    (typeof stateData.selectedText === 'string' && stateData.selectedText.trim()) ||
    (typeof state.selectedValue === 'string' && state.selectedValue.trim()) ||
    (typeof state.selectedOption === 'string' && state.selectedOption.trim()) ||
    (typeof state.selected === 'string' && state.selected.trim()) ||
    (state.selectedIndex !== undefined && state.selectedIndex !== null) ||
    state.completed === true ||
    state.submitted === true ||
    state.answered === true ||
    state.dismissed === true ||
    stateData.completed === true ||
    stateData.submitted === true ||
    stateData.answered === true
  ) {
    return true;
  }
  const status = String(state.status || stateData.status || '').trim().toLowerCase();
  return ['completed', 'submitted', 'answered', 'resolved', 'dismissed'].includes(status);
}

export function museWidgetCompletedId(value: Record<string, any>): string | null {
  const name = museEventName(value);
  if (name !== 'widget.state_updated') return null;
  const row = museEventPayload(value);
  const widgetId = String(row.widget_id || row.widgetId || row.id || '').trim();
  if (!widgetId) return null;
  const state = nestedObject(row.state);
  const data = nestedObject(state.data);
  if (data.credential_capture_completed === true || isOptionWidgetCompleted(state, data)) {
    return widgetId;
  }
  return null;
}

function parseApprovalDecisionItems(rawList: unknown): MuseApprovalDecisionOption[] {
  if (!Array.isArray(rawList)) return [];
  const items: MuseApprovalDecisionOption[] = [];
  for (const entry of rawList) {
    if (typeof entry === 'string') {
      const kind = entry.trim();
      if (kind) items.push({ kind });
      continue;
    }
    if (!entry || typeof entry !== 'object') continue;
    const row = entry as Record<string, any>;
    const labelObj = nestedObject(row.label);
    const kind = String(row.kind || row.decision || labelObj.kind || '').trim();
    if (!kind) continue;
    const labelText = String(row.label_text || row.labelText || (typeof row.label === 'string' ? row.label : '') || '').trim() || undefined;
    const rawScope = row.scope ?? labelObj.scope;
    const scope = typeof rawScope === 'string'
      ? rawScope.trim() || undefined
      : rawScope && typeof rawScope === 'object'
        ? String((rawScope as Record<string, any>).scope || (rawScope as Record<string, any>).type || (rawScope as Record<string, any>).value || '').trim() || undefined
        : undefined;
    const opensUrl = String(row.opens_url || row.opensUrl || '').trim() || undefined;
    items.push({ kind, ...(labelText ? { labelText } : {}), ...(scope ? { scope } : {}), ...(opensUrl ? { opensUrl } : {}) });
  }
  return items;
}

function collectApprovalDetailRows(
  serverPres: Record<string, any>,
  display: Record<string, any>,
  netPayload: Record<string, any>,
  connPayload: Record<string, any>,
  host?: string,
  itemFallback?: Record<string, any>,
): Array<{ label: string; value: string }> {
  const rows: Array<{ label: string; value: string }> = [];
  const rawPresRows = Array.isArray(serverPres.detailRows || serverPres.detail_rows) ? (serverPres.detailRows || serverPres.detail_rows) : [];
  for (const r of rawPresRows) {
    if (!r || typeof r !== 'object') continue;
    const label = String(r.label || r.name || '').trim();
    const value = String(r.value ?? r.text ?? '').trim();
    if (label && value) rows.push({ label, value });
  }
  const previewDoc = nestedObject(display.request_preview_document || display.requestPreviewDocument);
  const blocks = Array.isArray(previewDoc.blocks) ? previewDoc.blocks : [];
  for (const blk of blocks) {
    if (!blk || typeof blk !== 'object') continue;
    const fields = Array.isArray(blk.fields) ? blk.fields : [];
    for (const f of fields) {
      if (!f || typeof f !== 'object') continue;
      const label = String(f.label || f.key || f.name || '').trim();
      const value = String(f.value ?? f.text ?? '').trim();
      if (label && value) rows.push({ label, value });
    }
    const blkText = String(blk.text || blk.content || '').trim();
    if (blkText) {
      rows.push({ label: String(blk.title || blk.label || '详情').trim(), value: blkText });
    }
    const listItems = Array.isArray(blk.items) ? blk.items.map((x: unknown) => (typeof x === 'string' ? x : JSON.stringify(x))).filter(Boolean) : [];
    if (listItems.length) {
      rows.push({ label: String(blk.title || '列表').trim(), value: listItems.slice(0, 6).join('\n') });
    }
  }
  if (!rows.length) {
    if (host) rows.push({ label: '目标域名', value: host });
    const method = String(netPayload.method || itemFallback?.method || '').trim().toUpperCase();
    const path = String(netPayload.path || itemFallback?.path || '').trim();
    if (method || path) rows.push({ label: '请求路径', value: `${method} ${path}`.trim() });
    const actionName = String(connPayload.action || display.action_label || itemFallback?.action_label || '').trim();
    if (actionName) rows.push({ label: '执行操作', value: actionName });
    const preview = String(netPayload.payload_preview || connPayload.payload_preview || itemFallback?.payload_preview || '').trim();
    if (preview) rows.push({ label: '请求预览', value: preview.slice(0, 500) });
  }
  const seen = new Set<string>();
  return rows.filter(r => {
    const key = `${r.label}:${r.value}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function parseMuseApprovalObject(item: Record<string, any>, accountId: string): MuseApprovalPrompt | null {
  const cleanAccountId = String(accountId || '').trim();
  if (!cleanAccountId || !item || typeof item !== 'object') return null;
  const status = String(item.status || item.state || 'pending').trim().toLowerCase();
  if (status && status !== 'pending') return null;
  const approvalId = String(item.approval_id || item.id || '').trim();
  if (!approvalId) return null;

  const display = nestedObject(item.display);
  const serverPres = nestedObject(display.serverPresentation || display.server_presentation);
  const permQ = nestedObject(display.permission_question || display.permissionQuestion);
  const scopeObj = nestedObject(item.scope);
  const payloadObj = nestedObject(item.payload);
  const netPayload = nestedObject(payloadObj.network_payload || payloadObj.networkPayload);
  const connPayload = nestedObject(payloadObj.connector_payload || payloadObj.connectorPayload);

  const approvalType = String(item.approval_type || item.type || payloadObj.type || '').trim() || undefined;
  const host = String(
    netPayload.host || connPayload.host || item.host || item.domain || permQ.subject || '',
  ).trim() || undefined;
  const threadId = String(scopeObj.thread_id || item.thread_id || '').trim() || undefined;
  const sessionScopeId = String(scopeObj.session_scope_id || item.session_scope_id || '').trim() || undefined;
  const scopeType = String(scopeObj.scope_type || item.scope_type || '').trim() || undefined;
  const sessionId = String(
    threadId || item.session_id || item.sessionId || sessionScopeId || '',
  ).trim() || undefined;
  const title = String(
    permQ.text
    || serverPres.cardTitle
    || serverPres.card_title
    || display.display_name
    || item.display_name
    || item.title
    || item.action
    || item.tool
    || netPayload.policy_subject
    || item.policy_subject
    || (host ? `允许 Muse 与 ${host} 分享信息？` : '')
    || approvalType
    || approvalId,
  ).trim();
  const detailSummary = String(
    display.short_explanation
    || display.shortExplanation
    || display.purpose_summary
    || display.purposeSummary
    || display.rich_explanation
    || display.richExplanation
    || display.action_description
    || display.reason
    || item.short_explanation
    || item.purpose_summary
    || item.rich_explanation
    || item.action_description
    || item.reason
    || item.summary
    || item.description
    || '',
  ).trim() || undefined;
  const detailRows = collectApprovalDetailRows(serverPres, display, netPayload, connPayload, host, item);

  const parsedItems = parseApprovalDecisionItems(item.decision_options);
  const decisionOptions = parsedItems.length
    ? parsedItems.map(x => x.kind)
    : (host ? ['allow_once', 'allow_always', 'deny'] : ['allow_once', 'allow_session', 'deny']);
  const allowAlwaysItem = parsedItems.find(x => x.kind === 'allow_always');
  const rawAlwaysScope = item.always_scope ?? allowAlwaysItem?.scope;
  const alwaysScope = (
    typeof rawAlwaysScope === 'string'
      ? rawAlwaysScope.trim()
      : rawAlwaysScope && typeof rawAlwaysScope === 'object'
        ? String((rawAlwaysScope as Record<string, any>).scope || (rawAlwaysScope as Record<string, any>).type || (rawAlwaysScope as Record<string, any>).value || '').trim()
        : ''
  ) || (host ? 'destination_domain' : '');

  const rawCaption = String(serverPres.permissionCaption || serverPres.permission_caption || '').trim();
  const permissionCaption = rawCaption
    ? rawCaption.replace(/\{assistant\}/gi, 'Muse')
    : (host && decisionOptions.includes('allow_always')
        ? `“始终允许”将覆盖 ${host} 及其所有子域，而不仅限于此页面。`
        : undefined);

  const credSel = nestedObject(item.browser_credential_selection);
  const origin = String(credSel.origin || item.url || (host ? `https://${host}` : '')).trim() || undefined;
  const rawCandidates = Array.isArray(credSel.candidates) ? credSel.candidates : [];
  const candidates = rawCandidates
    .filter((c: any) => c && typeof c === 'object' && String(c.credential_id || c.id || '').trim())
    .map((c: any) => ({
      credentialId: String(c.credential_id || c.id).trim(),
      label: String(c.label || c.username || c.credential_id || c.id).trim(),
    }));
  const editableRaw = nestedObject(item.editable_message);
  const editableMessage = (editableRaw.subject || editableRaw.body)
    ? {
        ...(typeof editableRaw.subject === 'string' ? { subject: editableRaw.subject } : {}),
        ...(typeof editableRaw.body === 'string' ? { body: editableRaw.body } : {}),
      }
    : undefined;
  const rawRev = item.message_revision;
  const revNum = typeof rawRev === 'number' && Number.isInteger(rawRev) && rawRev >= 0 ? rawRev : undefined;
  const credentialSelectionRequired = Boolean(
    item.browser_credential_selection_required === true
    || netPayload.browser_credential_selection_required === true
    || connPayload.browser_credential_selection_required === true,
  );

  return {
    kind: 'approval',
    id: `approval:${approvalId}`,
    accountId: cleanAccountId,
    approvalId,
    ...(sessionId ? { sessionId } : {}),
    ...(threadId ? { threadId } : {}),
    ...(sessionScopeId ? { sessionScopeId } : {}),
    ...(scopeType ? { scopeType } : {}),
    title,
    ...(detailSummary ? { summary: detailSummary, reason: detailSummary, detailSummary } : {}),
    ...(approvalType ? { approvalType } : {}),
    ...(host ? { host } : {}),
    ...(permissionCaption ? { permissionCaption } : {}),
    ...(detailRows.length ? { detailRows } : {}),
    decisionOptions,
    ...(parsedItems.length ? { decisionOptionItems: parsedItems } : {}),
    ...(alwaysScope ? { alwaysScope } : {}),
    ...(candidates.length ? { candidates } : {}),
    ...(credentialSelectionRequired ? { credentialSelectionRequired: true } : {}),
    ...(origin ? { origin } : {}),
    ...(editableMessage ? { editableMessage } : {}),
    ...(revNum !== undefined ? { messageRevision: revNum } : {}),
  };
}

export function museEventInteractivePrompts(
  value: Record<string, any>,
  accountId: string,
  sessionIdHint?: string,
): MuseInteractivePrompt[] {
  const cleanAccountId = String(accountId || '').trim();
  if (!cleanAccountId || !value || typeof value !== 'object') return [];
  const name = museEventName(value);
  const row = museEventPayload(value);
  const message = nestedObject(row.message);
  const sessionId = museEventSessionId(value) || sessionIdHint || undefined;
  const hostMessageId = museEventMessageId(value) || undefined;
  const rawContextText = (
    museEventText(name || 'message.assistant', { ...row, ...message })
    || String(row.display_text || row.markdown || row.text || message.text || '')
  ).replace(/\s+/g, ' ').trim();
  const contextText = rawContextText ? rawContextText.slice(0, 360) : undefined;
  const out: MuseInteractivePrompt[] = [];

  // 1. Live approval snapshot & single approval events (`approvals.snapshot` / `approval.*`)
  const approvalRows = [
    ...(Array.isArray(row.pending_approvals) ? row.pending_approvals : []),
    ...(Array.isArray(row.pending) ? row.pending : []),
    ...(Array.isArray(row.approvals) ? row.approvals : []),
    ...(name === 'approvals.snapshot' && Array.isArray(row.items) ? row.items : []),
    ...(row.approval && typeof row.approval === 'object' ? [row.approval] : []),
  ];
  for (let i = 0; i < approvalRows.length; i += 1) {
    const parsedApproval = parseMuseApprovalObject(approvalRows[i], cleanAccountId);
    if (parsedApproval) out.push(parsedApproval);
  }

  // 2. Interactive chat widgets (credentials_vault / api_key_auth / connector / option / image_options)
  const widgets = collectMusePresentations(value, row, message);
  const seenApiKeyUrls = new Set<string>();
  for (let i = 0; i < widgets.length; i += 1) {
    const widget = widgets[i];
    const widgetId = String(widget.widgetId || widget.widget_id || widget.presentationId || widget.presentation_id || widget.id || `w-${i}`).trim();
    const widgetHostMsgId = String(widget.hostMessageId || widget.host_message_id || hostMessageId || '').trim() || undefined;
    const kind = String(widget.kind || widget.type || '').trim();
    const data = nestedObject(widget.data || widget);
    const state = nestedObject(widget.state);
    const stateData = nestedObject(state.data);

    if (kind === 'internal_link_action_card') {
      const unpacked = unpackInternalLinkActionCard(data, state, stateData, kind);
      const { action, actionType, rawUrl: rawActionUrl, apiKeySpec, connectorId, provider, actionLabel } = unpacked;
      const isConnectorApiKey =
        (actionType === 'connector' || actionType === 'connector_add_account' || actionType === 'connector_reconnect' || actionType === 'connector_scope' || actionType === 'api_key') &&
        (Boolean(apiKeySpec) || actionType === 'api_key');

      if (actionType === 'credentials_vault') {
        if (
          stateData.credential_capture_completed === true ||
          stateData.completed === true ||
          state.credential_capture_completed === true ||
          state.completed === true
        ) continue;
        const captureRaw = String(action.capture || 'sign_in').trim();
        const capture: 'sign_in' | 'verification_code' = captureRaw === 'verification_code' ? 'verification_code' : 'sign_in';
        const authMethodRaw = String(action.auth_method || action.authMethod || (capture === 'verification_code' ? 'otp' : 'login')).trim();
        const authMethod: 'login' | 'email' | 'otp' =
          authMethodRaw === 'email' ? 'email' : authMethodRaw === 'otp' ? 'otp' : 'login';
        const pageUrl = rawActionUrl;
        const rawCandidates = Array.isArray(action.candidates) ? action.candidates : [];
        const candidates = rawCandidates
          .filter((c: any) => c && typeof c === 'object' && String(c.credential_id || c.credentialId || c.id || '').trim())
          .map((c: any) => ({
            credentialId: String(c.credential_id || c.credentialId || c.id).trim(),
            label: String(c.label || c.username || c.credential_id || c.credentialId || c.id).trim(),
          }));
        const approvalId = String(action.approval_id || action.approvalId || '').trim();
        const credentialId = String(action.credential_id || action.credentialId || action.savedCredentialId || '').trim();
        out.push({
          kind: 'credentials',
          id: `widget:${widgetId}`,
          accountId: cleanAccountId,
          ...(sessionId ? { sessionId } : {}),
          ...(widgetHostMsgId ? { hostMessageId: widgetHostMsgId } : {}),
          widgetId,
          ...(approvalId ? { approvalId } : {}),
          title: String(data.title || (capture === 'verification_code' ? '输入验证码' : '输入账号或密码')).trim(),
          ...(typeof data.subtitle === 'string' && data.subtitle.trim() ? { subtitle: data.subtitle.trim() } : {}),
          ...(contextText ? { contextText } : {}),
          pageUrl,
          capture,
          authMethod,
          ...(credentialId ? { credentialId } : {}),
          ...(typeof (action.username_label || action.usernameLabel) === 'string' && String(action.username_label || action.usernameLabel).trim()
            ? { usernameLabel: String(action.username_label || action.usernameLabel).trim() } : {}),
          ...(typeof (action.password_label || action.passwordLabel) === 'string' && String(action.password_label || action.passwordLabel).trim()
            ? { passwordLabel: String(action.password_label || action.passwordLabel).trim() } : {}),
          ...(typeof (action.verification_code_label || action.verificationCodeLabel) === 'string' && String(action.verification_code_label || action.verificationCodeLabel).trim()
            ? { verificationCodeLabel: String(action.verification_code_label || action.verificationCodeLabel).trim() } : {}),
          ...(typeof (action.capture_authorization || action.captureAuthorization) === 'string' && String(action.capture_authorization || action.captureAuthorization).trim()
            ? { captureAuthorization: String(action.capture_authorization || action.captureAuthorization).trim() } : {}),
          ...(Array.isArray(action.auth_providers || action.authProviders)
            ? { authProviders: (action.auth_providers || action.authProviders).map((p: unknown) => String(p).trim()).filter(Boolean) } : {}),
          ...(candidates.length ? { candidates } : {}),
        });
      } else if (actionType === 'api_key_auth' || isConnectorApiKey) {
        if (stateData.completed === true || state.completed === true) continue;
        const resolvedProvider = String(provider || 'api_key').trim();
        if (rawActionUrl) seenApiKeyUrls.add(rawActionUrl);
        out.push({
          kind: 'api_key',
          id: `widget:${widgetId}`,
          accountId: cleanAccountId,
          ...(sessionId ? { sessionId } : {}),
          widgetId,
          ...(widgetHostMsgId ? { hostMessageId: widgetHostMsgId } : {}),
          ...(connectorId ? { connectorId } : {}),
          ...(actionLabel ? { actionLabel } : {}),
          title: String(data.title || `输入 ${resolvedProvider} API Key`).trim(),
          ...(typeof data.subtitle === 'string' && data.subtitle.trim() ? { subtitle: data.subtitle.trim() } : {}),
          ...(contextText ? { contextText } : {}),
          provider: resolvedProvider,
          ...(rawActionUrl ? { url: rawActionUrl } : {}),
          ...(apiKeySpec?.connectorSpec ? { connectorSpec: apiKeySpec.connectorSpec } : {}),
          ...(apiKeySpec?.dynamicCredentialSpec ? { dynamicCredentialSpec: apiKeySpec.dynamicCredentialSpec } : {}),
        });
      }
    } else if (kind === 'option' || kind === 'image_options') {
      if (isOptionWidgetCompleted(state, stateData)) continue;
      const rawOptions = Array.isArray(data.options)
        ? data.options
        : Array.isArray(data.images)
          ? data.images
          : [];
      const options = rawOptions
        .map((opt: any) => {
          if (typeof opt === 'string') return { label: opt, value: opt };
          if (!opt || typeof opt !== 'object') return null;
          const label = String(opt.label || opt.title || opt.text || opt.value || opt.caption || '').trim();
          const val = String(opt.value || opt.text || opt.label || opt.title || '').trim();
          const description = String(opt.description || opt.subtitle || opt.detail || '').trim() || undefined;
          return label ? { label, value: val || label, ...(description ? { description } : {}) } : null;
        })
        .filter(Boolean) as Array<{ label: string; value: string; description?: string }>;
      if (!options.length) continue;
      const customObj = nestedObject(data.custom_input || data.customInput);
      const subtitle = String(data.subtitle || data.description || data.prompt || '').trim() || undefined;
      out.push({
        kind: 'options',
        id: `widget:${widgetId}`,
        accountId: cleanAccountId,
        ...(sessionId ? { sessionId } : {}),
        ...(widgetHostMsgId ? { hostMessageId: widgetHostMsgId } : {}),
        widgetId,
        ...(typeof data.title === 'string' && data.title.trim() ? { title: data.title.trim() } : {}),
        ...(subtitle ? { subtitle } : {}),
        ...(contextText ? { contextText } : {}),
        options,
        ...(typeof customObj.placeholder === 'string' && customObj.placeholder.trim() ? { customInputPlaceholder: customObj.placeholder.trim() } : {}),
      });
    }
  }

  // 3. Inline markdown API-key links ([label](api-key:...) or [label](/connect/api-key?spec=...))
  const textCandidates = [
    row.display_text,
    row.markdown,
    row.text,
    message.text,
    ...(Array.isArray(row.content) ? row.content.map((p: any) => p?.text || p?.markdown || '') : []),
    ...(Array.isArray(message.content) ? message.content.map((p: any) => p?.text || p?.markdown || '') : []),
  ];
  const mdLinkRe = /\[([^\]]+)\]\(([^)\s]+)\)/g;
  for (const rawText of textCandidates) {
    if (typeof rawText !== 'string' || !rawText.includes('](')) continue;
    mdLinkRe.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = mdLinkRe.exec(rawText)) !== null) {
      const label = m[1].trim();
      const url = m[2].trim();
      const spec = parseMuseApiKeyLinkUrl(url);
      if (!spec || seenApiKeyUrls.has(spec.url)) continue;
      seenApiKeyUrls.add(spec.url);
      out.push({
        kind: 'api_key',
        id: `link:${hostMessageId || 'msg'}:${out.length}`,
        accountId: cleanAccountId,
        ...(sessionId ? { sessionId } : {}),
        ...(hostMessageId ? { hostMessageId } : {}),
        title: spec.serviceName || label || 'API Key',
        subtitle: label || undefined,
        ...(contextText ? { contextText } : {}),
        provider: spec.serviceName,
        url: spec.url,
        ...(spec.connectorSpec ? { connectorSpec: spec.connectorSpec } : {}),
        ...(spec.dynamicCredentialSpec ? { dynamicCredentialSpec: spec.dynamicCredentialSpec } : {}),
      });
    }
  }

  return out;
}

export function matchMusePromptsForThread(
  prompts: MuseInteractivePrompt[],
  opts: {
    sessionId?: string;
    isPrimaryThread?: boolean;
    otherSessionIds?: Iterable<string>;
  },
): { matched: MuseInteractivePrompt[]; otherSessionApprovals: MuseApprovalPrompt[] } {
  const cleanSid = String(opts.sessionId || '').trim();
  const otherSet = new Set(
    Array.from(opts.otherSessionIds || [])
      .map(s => String(s || '').trim())
      .filter(s => s.length > 0 && s !== cleanSid && s !== 'muse:auto'),
  );
  const matched: MuseInteractivePrompt[] = [];
  const otherSessionApprovals: MuseApprovalPrompt[] = [];

  for (const item of prompts) {
    if (!item) continue;
    if (item.kind !== 'approval') {
      if (!item.sessionId || !cleanSid || cleanSid === 'muse:auto' || item.sessionId === cleanSid) {
        matched.push(item);
      }
      continue;
    }

    const tid = (item.threadId || '').trim();
    const scopeSid = (item.sessionScopeId || '').trim();
    const fallbackSid = (item.sessionId || '').trim();

    const matchesCurrent =
      !cleanSid ||
      cleanSid === 'muse:auto' ||
      (tid.length > 0 && tid === cleanSid) ||
      (!tid && scopeSid.length > 0 && scopeSid === cleanSid) ||
      (!tid && !scopeSid && (!fallbackSid || fallbackSid === cleanSid)) ||
      (Boolean(opts.isPrimaryThread) &&
        (!tid || !otherSet.has(tid)) &&
        (!scopeSid || !otherSet.has(scopeSid)) &&
        (!fallbackSid || !otherSet.has(fallbackSid)));

    if (matchesCurrent) {
      matched.push(item);
    } else {
      otherSessionApprovals.push(item);
    }
  }

  return { matched, otherSessionApprovals };
}

export type MuseBrowserTaskSummary = {
  taskId: string;
  title: string;
  status: string;
  displayStatus?: string;
  url?: string;
  previewAvailable?: boolean;
  activityThreadId?: string;
  sessionId?: string;
  currentSite?: string;
  latestActionId?: string;
  latestScreenshotSha256?: string;
  controlOwner?: string;
  ownerKind?: string;
  nodeId?: string;
  updatedAtMs?: number;
};

export function museEventBrowserTasks(value: Record<string, any>): MuseBrowserTaskSummary[] {
  if (!value || typeof value !== 'object') return [];
  const row = museEventPayload(value);
  const message = nestedObject(row.message);
  const presRow = nestedObject(row.presentation);
  const presMsg = nestedObject(message.presentation);
  const presVal = nestedObject(value.presentation);
  const candidates = [
    ...(Array.isArray(row.browser_tasks) ? row.browser_tasks : []),
    ...(Array.isArray(row.tasks) ? row.tasks : []),
    ...(Array.isArray(value.tasks) ? value.tasks : []),
    ...(Array.isArray(row.widgets) ? row.widgets : []),
    ...(Array.isArray(presRow.widgets) ? presRow.widgets : []),
    ...(Array.isArray(message.widgets) ? message.widgets : []),
    ...(Array.isArray(presMsg.widgets) ? presMsg.widgets : []),
    ...(Array.isArray(value.widgets) ? value.widgets : []),
    ...(Array.isArray(presVal.widgets) ? presVal.widgets : []),
  ];
  const byId = new Map<string, MuseBrowserTaskSummary>();
  for (const item of candidates) {
    if (!item || typeof item !== 'object') continue;
    const data = nestedObject(item.data || item);
    const kind = String(item.kind || item.type || '').trim().toLowerCase();
    const taskId = String(
      data.browser_task_id || data.browserTaskId || item.browser_task_id || item.browserTaskId ||
      (kind === 'browser_task' ? (data.task_id || data.id || item.id) : ''),
    ).trim();
    if (!taskId) continue;
    const status = String(data.status || item.status || 'running').trim();
    const displayStatus = String(data.display_status || data.displayStatus || data.activity_title || item.display_status || '').trim() || undefined;
    const latestTab = nestedObject(data.latest_tab || data.active_tab || item.latest_tab || item.active_tab);
    const currentSiteObj = nestedObject(data.current_site || item.current_site);
    const latestShot = data.latest_screenshot ?? item.latest_screenshot;
    const leaseObj = nestedObject(data.lease || item.lease);
    const url = String(latestTab.url || data.url || data.current_url || data.page_url || item.url || '').trim() || undefined;
    const currentSite = String(currentSiteObj.domain || '').trim() || undefined;
    const title = String(latestTab.title || data.title || data.activity_title || data.label || displayStatus || currentSite || url || taskId).trim();
    const activityThreadId = String(data.activity_thread_id || data.activityThreadId || '').trim() || undefined;
    const previewAvailable = data.preview_available !== undefined ? Boolean(data.preview_available) : undefined;
    const sessionId = String(data.session_id || data.sessionId || item.session_id || '').trim() || undefined;
    const latestActionId = String(data.latest_action_id || data.latestActionId || item.latest_action_id || '').trim() || undefined;
    const latestScreenshotSha256 = (typeof latestShot === 'string'
      ? latestShot
      : String(latestShot?.sha256 || latestShot?.hash || '')).trim() || undefined;
    const controlOwner = String(data.control_owner || leaseObj.control_owner || item.control_owner || '').trim() || undefined;
    const ownerKind = String(data.owner_kind || item.owner_kind || '').trim() || undefined;
    const nodeId = String(data.node_id || item.node_id || '').trim() || undefined;
    const rawUpdated = Number(data.updated_at_ms ?? data.updatedAtMs ?? item.updated_at_ms);
    const updatedAtMs = Number.isFinite(rawUpdated) && rawUpdated > 0 ? rawUpdated : undefined;
    byId.set(taskId, {
      taskId,
      title,
      status,
      ...(displayStatus ? { displayStatus } : {}),
      ...(url ? { url } : {}),
      ...(previewAvailable !== undefined ? { previewAvailable } : {}),
      ...(activityThreadId ? { activityThreadId } : {}),
      ...(sessionId ? { sessionId } : {}),
      ...(currentSite ? { currentSite } : {}),
      ...(latestActionId ? { latestActionId } : {}),
      ...(latestScreenshotSha256 ? { latestScreenshotSha256 } : {}),
      ...(controlOwner ? { controlOwner } : {}),
      ...(ownerKind ? { ownerKind } : {}),
      ...(nodeId ? { nodeId } : {}),
      ...(updatedAtMs !== undefined ? { updatedAtMs } : {}),
    });
  }
  return Array.from(byId.values());
}
