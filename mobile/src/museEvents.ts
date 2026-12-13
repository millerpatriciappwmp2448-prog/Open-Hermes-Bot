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

const IMAGE_NAME_RE = /\.(png|jpe?g|webp|gif|heic|heif|svg|bmp)$/i;
const AUDIO_NAME_RE = /\.(mp3|m4a|wav|ogg|flac|aac|opus)$/i;
const ARTIFACT_NAME_RE = /\.(html?|pdf|pptx?|docx?|xlsx?|csv|md|markdown|json|svg)$/i;
const ARTIFACT_PART_TYPES = new Set(['image', 'audio', 'voice', 'voice_note', 'podcast', 'media', 'file', 'file_ref', 'artifact', 'sandbox_file', 'output_file']);
const MUSE_LOCAL_MEDIA_RE = /^(?:sandbox:\/\/|\/?(?:workspace|home|tmp|Users)\/|\/(?:fs|media)\/raw\/|\/api\/session\/fileserver-read\?)/i;

function inferArtifactKind(rawType: string, name: string, mimeType?: string): MessageArtifact['kind'] {
  const cleanMime = String(mimeType || '').toLowerCase();
  if (rawType === 'image' || cleanMime.startsWith('image/') || IMAGE_NAME_RE.test(name)) return 'image';
  if (rawType === 'audio' || rawType === 'voice' || rawType === 'voice_note' || rawType === 'podcast' || cleanMime.startsWith('audio/') || AUDIO_NAME_RE.test(name)) {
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
  const looksLikeArtifact = ARTIFACT_PART_TYPES.has(rawType) || Boolean(path || dataBase64 || nested.artifact_id || nested.artifactId || row.imageId || row.image_id);
  if (!looksLikeArtifact || (!name && !path && !url)) return null;
  const sizeVal = Number(nested.size_bytes ?? nested.sizeBytes ?? nested.size ?? row.size_bytes ?? row.size);
  const id = String(nested.id || nested.artifact_id || nested.artifactId || nested.imageId || row.id || row.imageId || path || url || `${name}:${indexHint}`);
  const finalName = name || path.split('?')[0].split('/').pop() || 'artifact';
  const kind = inferArtifactKind(rawType, finalName, mimeType);
  const durationSec = parseDurationSeconds(row, nested);
  const isVoiceNote = rawType === 'voice' || rawType === 'voice_note';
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
  };
}

export function mergeMessageArtifacts(prev?: MessageArtifact[], incoming?: MessageArtifact[]): MessageArtifact[] | undefined {
  const combined = [...(prev || []), ...(incoming || [])];
  if (!combined.length) return undefined;
  const dedup = new Map<string, MessageArtifact>();
  for (const item of combined) {
    const key = (item.widgetId && item.optionIndex !== undefined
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
        sizeBytes: item.sizeBytes ?? existing.sizeBytes,
        mimeType: item.mimeType || existing.mimeType,
        durationSec: item.durationSec ?? existing.durationSec,
        isVoiceNote: item.isVoiceNote ?? existing.isVoiceNote,
        selected: item.selected !== undefined ? item.selected : existing.selected,
      });
    }
  }
  return Array.from(dedup.values());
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

  const presRow = nestedObject(payload.presentation);
  const presMsg = nestedObject(message.presentation);
  const presVal = nestedObject(value.presentation);
  const widgetCandidates: unknown[] = [
    ...(Array.isArray(payload.widgets) ? payload.widgets : []),
    ...(Array.isArray(presRow.widgets) ? presRow.widgets : []),
    ...(Array.isArray(message.widgets) ? message.widgets : []),
    ...(Array.isArray(presMsg.widgets) ? presMsg.widgets : []),
    ...(Array.isArray(value.widgets) ? value.widgets : []),
    ...(Array.isArray(presVal.widgets) ? presVal.widgets : []),
  ];
  const topKind = String(payload.kind || value.kind || '').trim().toLowerCase();
  if (topKind === 'image_options' || (payload.data && Array.isArray((payload.data as any).images))) {
    widgetCandidates.push(payload);
  }
  const seenWidgetIds = new Set<string>();
  for (let wIdx = 0; wIdx < widgetCandidates.length; wIdx += 1) {
    const widget = widgetCandidates[wIdx];
    if (!widget || typeof widget !== 'object') continue;
    const w = widget as Record<string, any>;
    const kind = String(w.kind || w.type || '').trim().toLowerCase();
    const data = nestedObject(w.data || w);
    const images = Array.isArray(data.images) ? data.images : [];
    if (kind !== 'image_options' && !images.length) continue;
    const widgetId = String(w.widgetId || w.widget_id || w.id || `img-widget-${wIdx}`).trim();
    if (seenWidgetIds.has(widgetId)) continue;
    seenWidgetIds.add(widgetId);
    const hostMsgId = String(w.host_message_id || w.hostMessageId || payload.host_message_id || payload.hostMessageId || defaultHostMessageId || '').trim() || undefined;
    const stateObj = nestedObject(w.state);
    const stateData = nestedObject(stateObj.data);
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
    ...(Array.isArray(payload.content) ? payload.content.map((p: any) => p?.text || p?.markdown || '') : []),
    ...(Array.isArray(message.content) ? message.content.map((p: any) => p?.text || p?.markdown || '') : []),
  ];
  const widgetRe = /\[\[hatch_widget:([^\]]+)\]\]/g;
  const mdMediaRe = /(!?)\[([^\]]*)\]\(([^)\s]+)\)/g;
  for (const raw of rawTextCandidates) {
    if (typeof raw !== 'string') continue;
    if (raw.includes('[[hatch_widget:')) {
      let m: RegExpExecArray | null;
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
        found.push({
          id: parsedId || parsedPath || `widget:${parsedName}:${found.length}`,
          name: parsedName || parsedPath.split('/').pop() || 'Muse Artifact',
          ...(parsedPath ? { path: parsedPath } : {}),
          kind: parsedPath ? inferArtifactKind('artifact', parsedPath) : 'widget',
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
        const isMuseLocal = MUSE_LOCAL_MEDIA_RE.test(src);
        if (!isAudio && !(isBang && isMuseLocal)) continue;
        const name = label || cleanSrc.split('/').pop() || (isAudio ? '语音消息' : 'image.png');
        found.push({
          id: `md:${src}:${found.length}`,
          name,
          ...(isMuseLocal || !/^https?:\/\//i.test(src) ? { path: src } : { url: src }),
          kind: isAudio ? 'audio' : inferArtifactKind('image', name),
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
};

export type MuseApprovalPrompt = {
  kind: 'approval';
  id: string;
  accountId: string;
  approvalId: string;
  title: string;
  summary?: string;
  approvalType?: string;
  host?: string;
  reason?: string;
  decisionOptions: string[];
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
  options: Array<{ label: string; value: string; description?: string }>;
  customInputPlaceholder?: string;
};

export type MuseApiKeyPrompt = {
  kind: 'api_key';
  id: string;
  accountId: string;
  sessionId?: string;
  title: string;
  subtitle?: string;
  provider: string;
  url?: string;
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
  const out: MuseInteractivePrompt[] = [];

  // 1. Live approval snapshot events (GET /approvals & WS `approvals.snapshot`)
  const approvalRows = [
    ...(Array.isArray(row.pending_approvals) ? row.pending_approvals : []),
    ...(Array.isArray(row.approvals) ? row.approvals : []),
    ...(name === 'approvals.snapshot' && Array.isArray(row.items) ? row.items : []),
  ];
  for (let i = 0; i < approvalRows.length; i += 1) {
    const item = approvalRows[i];
    if (!item || typeof item !== 'object') continue;
    const status = String(item.status || item.state || 'pending').trim().toLowerCase();
    if (status && status !== 'pending') continue;
    const approvalId = String(item.approval_id || item.id || '').trim();
    if (!approvalId) continue;
    const approvalType = String(item.approval_type || item.type || '').trim() || undefined;
    const host = String(item.host || item.domain || '').trim() || undefined;
    const title = String(item.display_name || item.title || item.action || item.policy_subject || approvalType || approvalId).trim();
    const reason = String(item.reason || item.summary || item.description || '').trim() || undefined;
    const credSel = nestedObject(item.browser_credential_selection);
    const origin = String(credSel.origin || item.url || (host ? `https://${host}` : '')).trim() || undefined;
    const rawCandidates = Array.isArray(credSel.candidates) ? credSel.candidates : [];
    const candidates = rawCandidates
      .filter((c: any) => c && typeof c === 'object' && String(c.credential_id || c.id || '').trim())
      .map((c: any) => ({
        credentialId: String(c.credential_id || c.id).trim(),
        label: String(c.label || c.username || c.credential_id || c.id).trim(),
      }));
    const rawDecisions = Array.isArray(item.decision_options) ? item.decision_options.map((d: unknown) => String(d).trim()).filter(Boolean) : [];
    const decisionOptions = rawDecisions.length ? rawDecisions : ['allow_once', 'allow_session', 'deny'];
    const editableRaw = nestedObject(item.editable_message);
    const editableMessage = (editableRaw.subject || editableRaw.body)
      ? {
          ...(typeof editableRaw.subject === 'string' ? { subject: editableRaw.subject } : {}),
          ...(typeof editableRaw.body === 'string' ? { body: editableRaw.body } : {}),
        }
      : undefined;
    const revNum = Number(item.message_revision);
    out.push({
      kind: 'approval',
      id: `approval:${approvalId}`,
      accountId: cleanAccountId,
      approvalId,
      title,
      ...(reason ? { summary: reason, reason } : {}),
      ...(approvalType ? { approvalType } : {}),
      ...(host ? { host } : {}),
      decisionOptions,
      ...(candidates.length ? { candidates } : {}),
      ...(item.browser_credential_selection_required === true ? { credentialSelectionRequired: true } : {}),
      ...(origin ? { origin } : {}),
      ...(editableMessage ? { editableMessage } : {}),
      ...(Number.isFinite(revNum) && revNum >= 0 ? { messageRevision: revNum } : {}),
    });
  }

  // 2. Interactive chat widgets (credentials_vault / api_key_auth / option / image_options)
  const presRow = nestedObject(row.presentation);
  const presMsg = nestedObject(message.presentation);
  const presVal = nestedObject(value.presentation);
  const widgetLists = [
    row.widgets,
    presRow.widgets,
    message.widgets,
    presMsg.widgets,
    value.widgets,
    presVal.widgets,
  ];
  const seenWidgetIds = new Set<string>();
  for (const list of widgetLists) {
    if (!Array.isArray(list)) continue;
    for (let i = 0; i < list.length; i += 1) {
      const widget = list[i];
      if (!widget || typeof widget !== 'object') continue;
      const widgetId = String(widget.widgetId || widget.widget_id || widget.id || `w-${i}`).trim();
      if (seenWidgetIds.has(widgetId)) continue;
      seenWidgetIds.add(widgetId);
      const kind = String(widget.kind || widget.type || '').trim();
      const data = nestedObject(widget.data || widget);
      const state = nestedObject(widget.state);
      const stateData = nestedObject(state.data);

      if (kind === 'internal_link_action_card') {
        const action = nestedObject(data.action);
        const actionType = String(action.type || '').trim();
        if (actionType === 'credentials_vault') {
          if (stateData.credential_capture_completed === true) continue;
          const captureRaw = String(action.capture || 'sign_in').trim();
          const capture: 'sign_in' | 'verification_code' = captureRaw === 'verification_code' ? 'verification_code' : 'sign_in';
          const authMethodRaw = String(action.auth_method || (capture === 'verification_code' ? 'otp' : 'login')).trim();
          const authMethod: 'login' | 'email' | 'otp' =
            authMethodRaw === 'email' ? 'email' : authMethodRaw === 'otp' ? 'otp' : 'login';
          const pageUrl = String(action.page_url || action.url || '').trim();
          const rawCandidates = Array.isArray(action.candidates) ? action.candidates : [];
          const candidates = rawCandidates
            .filter((c: any) => c && typeof c === 'object' && String(c.credential_id || c.id || '').trim())
            .map((c: any) => ({
              credentialId: String(c.credential_id || c.id).trim(),
              label: String(c.label || c.username || c.credential_id || c.id).trim(),
            }));
          out.push({
            kind: 'credentials',
            id: `widget:${widgetId}`,
            accountId: cleanAccountId,
            ...(sessionId ? { sessionId } : {}),
            ...(hostMessageId ? { hostMessageId } : {}),
            widgetId,
            ...(typeof action.approval_id === 'string' && action.approval_id.trim() ? { approvalId: action.approval_id.trim() } : {}),
            title: String(data.title || (capture === 'verification_code' ? '输入验证码' : '输入账号或密码')).trim(),
            ...(typeof data.subtitle === 'string' && data.subtitle.trim() ? { subtitle: data.subtitle.trim() } : {}),
            pageUrl,
            capture,
            authMethod,
            ...(typeof action.credential_id === 'string' && action.credential_id.trim() ? { credentialId: action.credential_id.trim() } : {}),
            ...(typeof action.username_label === 'string' && action.username_label.trim() ? { usernameLabel: action.username_label.trim() } : {}),
            ...(typeof action.password_label === 'string' && action.password_label.trim() ? { passwordLabel: action.password_label.trim() } : {}),
            ...(typeof action.verification_code_label === 'string' && action.verification_code_label.trim() ? { verificationCodeLabel: action.verification_code_label.trim() } : {}),
            ...(typeof action.capture_authorization === 'string' && action.capture_authorization.trim() ? { captureAuthorization: action.capture_authorization.trim() } : {}),
            ...(Array.isArray(action.auth_providers) ? { authProviders: action.auth_providers.map((p: unknown) => String(p).trim()).filter(Boolean) } : {}),
            ...(candidates.length ? { candidates } : {}),
          });
        } else if (actionType === 'api_key_auth') {
          const provider = String(action.provider || action.connector_id || data.title || 'api_key').trim();
          out.push({
            kind: 'api_key',
            id: `widget:${widgetId}`,
            accountId: cleanAccountId,
            ...(sessionId ? { sessionId } : {}),
            title: String(data.title || `输入 ${provider} API Key`).trim(),
            ...(typeof data.subtitle === 'string' && data.subtitle.trim() ? { subtitle: data.subtitle.trim() } : {}),
            provider,
            ...(typeof action.url === 'string' && action.url.trim() ? { url: action.url.trim() } : {}),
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
        const customObj = nestedObject(data.custom_input);
        const subtitle = String(data.subtitle || data.description || data.prompt || '').trim() || undefined;
        out.push({
          kind: 'options',
          id: `widget:${widgetId}`,
          accountId: cleanAccountId,
          ...(sessionId ? { sessionId } : {}),
          ...(hostMessageId ? { hostMessageId } : {}),
          widgetId,
          ...(typeof data.title === 'string' && data.title.trim() ? { title: data.title.trim() } : {}),
          ...(subtitle ? { subtitle } : {}),
          options,
          ...(typeof customObj.placeholder === 'string' && customObj.placeholder.trim() ? { customInputPlaceholder: customObj.placeholder.trim() } : {}),
        });
      }
    }
  }

  return out;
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
