import type { BridgeBot, BridgeGroup } from '../api';
import type { BloubShape } from '../bloubFrames';
import { parseCueHistory } from '../cueAdapter';
import type { Bot, Message, Thread } from '../data';
import { t } from '../i18n';
import { canonicalizeNativeBindings, type NativeBinding } from '../nativeAgents';
import { normalizeEpochSec, relativeTime } from '../time';
import type { Saved } from './types';

export const MUSE_CHAT_CAPABILITIES = [
  'hotel_results',
  'chat_cancel',
  'delta_stream',
  'custom_reactions',
  'custom_reactions_facebook_thumbs_up_v1',
];

export function museReplyText(body: string): string {
  const candidates: unknown[] = [];
  try {
    candidates.push(JSON.parse(body));
  } catch {
    for (const line of body.split(/\r?\n/).map(value => value.trim()).filter(Boolean)) {
      try {
        candidates.push(JSON.parse(line));
      } catch {
        /* ignore non-JSON framing */
      }
    }
  }
  const visit = (value: unknown): string => {
    if (!value || typeof value !== 'object') return '';
    const row = value as Record<string, unknown>;
    for (const key of ['text', 'content', 'text_append', 'message']) {
      if (typeof row[key] === 'string' && row[key]) return String(row[key]);
    }
    for (const key of ['delta', 'event', 'payload', 'data', 'result']) {
      const nested = visit(row[key]);
      if (nested) return nested;
    }
    return '';
  };
  return candidates.map(visit).filter(Boolean).join('');
}

export function withGroupMemberTimeout<T>(
  promise: Promise<T>,
  memberName: string,
  onTimeout?: () => void,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      onTimeout?.();
      reject(new Error(`${memberName} 回复超时。`));
    }, 120_000);
    promise.then(
      value => {
        clearTimeout(timer);
        resolve(value);
      },
      error => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

type BackgroundPauseWindow = { from: number; to: number };

let watchdogForeground = true;
let watchdogPausedAt = 0;
let watchdogGraceUntil = 0;
const watchdogPauseWindows: BackgroundPauseWindow[] = [];

function recordBackgroundWindow(from: number, to: number): void {
  if (to <= from) return;
  const last = watchdogPauseWindows[watchdogPauseWindows.length - 1];
  if (last && from <= last.to) {
    last.to = Math.max(last.to, to);
    return;
  }
  watchdogPauseWindows.push({ from, to });
  if (watchdogPauseWindows.length > 24) {
    watchdogPauseWindows.splice(0, watchdogPauseWindows.length - 24);
  }
}

export function setWatchdogForegroundState(active: boolean): void {
  const now = Date.now();
  if (active === watchdogForeground) return;
  watchdogForeground = active;
  if (!active) {
    watchdogPausedAt = now;
    return;
  }
  if (watchdogPausedAt > 0) {
    recordBackgroundWindow(watchdogPausedAt, now);
    watchdogPausedAt = 0;
  }
  watchdogGraceUntil = Math.max(watchdogGraceUntil, now + 25_000);
}

export function resetWatchdogForegroundStateForTests(): void {
  watchdogForeground = true;
  watchdogPausedAt = 0;
  watchdogGraceUntil = 0;
  watchdogPauseWindows.length = 0;
}

function backgroundOverlapMs(sinceMs: number, untilMs: number): number {
  let total = 0;
  for (const win of watchdogPauseWindows) {
    const start = Math.max(sinceMs, win.from);
    const end = Math.min(untilMs, win.to);
    if (end > start) total += end - start;
  }
  if (!watchdogForeground && watchdogPausedAt > 0) {
    const start = Math.max(sinceMs, watchdogPausedAt);
    if (untilMs > start) total += untilMs - start;
  }
  return total;
}

export function createLivenessWatchdog(
  getLastActivityAt: () => number,
  onTimeout: () => void,
  idleMs: number,
  maxMs = 300_000,
): () => void {
  const startedAt = Date.now();
  let prevTickAt = startedAt;
  let localGraceUntil = 0;
  let stopped = false;
  const interval = setInterval(() => {
    if (stopped) return;
    const now = Date.now();
    // Detect silent iOS JS thread suspension gaps even before AppState delivers a resume event.
    if (now - prevTickAt > 25_000 && watchdogForeground) {
      recordBackgroundWindow(prevTickAt + 10_000, now);
      localGraceUntil = Math.max(localGraceUntil, now + 25_000);
    }
    prevTickAt = now;
    if (!watchdogForeground) return;
    if (now < Math.max(localGraceUntil, watchdogGraceUntil)) return;
    const last = Math.max(startedAt, getLastActivityAt() || startedAt);
    const activeIdle = (now - last) - backgroundOverlapMs(last, now);
    const activeTotal = (now - startedAt) - backgroundOverlapMs(startedAt, now);
    if (activeIdle >= idleMs || activeTotal >= maxMs) {
      stopped = true;
      clearInterval(interval);
      onTimeout();
    }
  }, 10_000);
  if (typeof interval === 'object' && interval && typeof (interval as { unref?: () => void }).unref === 'function') {
    (interval as { unref: () => void }).unref();
  }
  return () => {
    stopped = true;
    clearInterval(interval);
  };
}

export async function recoverCuePendingReply(opts: {
  accountId: string;
  sessionId: string;
  prompt: string;
  request: (accountId: string, path: string, method: 'GET' | 'POST', body?: string | null) => Promise<{ status: number; body: string }>;
  parseHistory: (value: unknown) => Array<{ id: string; role: 'user' | 'bot'; text: string; createdAtMs?: number }>;
}): Promise<string> {
  if (!opts.accountId || !opts.sessionId) return '';
  let res = await opts.request(
    opts.accountId,
    `/api/chat/getSessionView?${new URLSearchParams({ sessionId: opts.sessionId, type: 'private', layout: 'events' })}`,
    'GET',
  );
  if (res.status === 404 || res.status >= 400) {
    res = await opts.request(
      opts.accountId,
      `/api/chat/getSessionV2?${new URLSearchParams({ sessionId: opts.sessionId, type: 'private', historyLimit: '40' })}`,
      'GET',
    );
  }
  if (res.status < 200 || res.status >= 300) return '';
  let parsed: unknown;
  try {
    parsed = JSON.parse(res.body);
  } catch {
    return '';
  }
  const rows = opts.parseHistory(parsed);
  if (!rows.length) return '';
  const targetPrompt = opts.prompt.trim();
  let matchUserIdx = -1;
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    if (rows[i].role === 'user' && (!targetPrompt || rows[i].text.trim() === targetPrompt)) {
      matchUserIdx = i;
      break;
    }
  }
  if (matchUserIdx < 0) return '';
  for (let j = rows.length - 1; j > matchUserIdx; j -= 1) {
    if (rows[j].role === 'bot' && rows[j].text.trim()) {
      return rows[j].text.trim();
    }
  }
  return '';
}

export function resumeNativePendingOnForeground(opts: {
  musePending: Record<string, { accountId: string; sessionId: string; userMessageId?: string; lastDeltaAt?: number }>;
  cuePending: Record<string, { assistantId: string; prompt: string; lastDeltaAt?: number; resolve?: (value: string) => void }>;
  ensureMuseSubscription: (accountId: string) => Promise<string>;
  scheduleMuseHistoryBackfill: (requestId: string, accountId: string, sessionId: string, userMessageId: string, delayMs?: number) => void;
  startCueSocket: (accountId: string, sessionId: string) => Promise<void>;
  cueRequest: (accountId: string, path: string, method: 'GET' | 'POST', body?: string | null) => Promise<{ status: number; body: string }>;
  isLazySessionId: (sid?: string | null) => boolean;
}): void {
  const now = Date.now();
  for (const [reqId, pending] of Object.entries(opts.musePending)) {
    pending.lastDeltaAt = now;
    if (pending.accountId) void opts.ensureMuseSubscription(pending.accountId).catch(() => undefined);
    if (pending.accountId && pending.sessionId && !opts.isLazySessionId(pending.sessionId)) {
      opts.scheduleMuseHistoryBackfill(reqId, pending.accountId, pending.sessionId, pending.userMessageId || '', 150);
    }
  }
  for (const [key, pending] of Object.entries(opts.cuePending)) {
    const sep = key.indexOf('::');
    if (sep <= 0) continue;
    const accId = key.slice(0, sep);
    const sid = key.slice(sep + 2);
    pending.lastDeltaAt = now;
    if (!accId || !sid) continue;
    void opts.startCueSocket(accId, sid).catch(() => undefined);
    void recoverCuePendingReply({
      accountId: accId,
      sessionId: sid,
      prompt: pending.prompt,
      request: opts.cueRequest,
      parseHistory: parseCueHistory,
    }).then(reply => {
      if (reply && opts.cuePending[key]?.assistantId === pending.assistantId) {
        delete opts.cuePending[key];
        pending.resolve?.(reply);
      }
    }).catch(() => undefined);
  }
}

export function isTransientMuseGatewayError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error || '');
  if (!msg) return false;
  if (/401|403|412|owner_rv|cvm_disabled|重新登录|登录已过期|已停止|abort/i.test(msg)) return false;
  return /socket|websocket|connection|reset|closed|broken|timeout|timed out|超时|通道已关闭|通道已断开|重置|连接等待已取消|HTTP 50[234]|gateway/i.test(msg);
}

export function cuePendingKey(accountId: string, sessionId: string): string {
  return `${accountId}::${sessionId}`;
}

export function canonicalNativeBindings(rows: NativeBinding[]): NativeBinding[] {
  return canonicalizeNativeBindings(rows);
}

export function nativeBindingToBot(binding: NativeBinding): Bot {
  return {
    id: binding.id,
    name: binding.name,
    shape: binding.avatarShape || ('cercle' as BloubShape),
    color: binding.avatarColor || '#8b5cf6',
    avatarStyle: binding.avatarStyle,
    role: binding.provider === 'cue' ? 'Cue' : 'Muse',
    session: binding.sessionId?.slice(0, 8) || '',
    section: binding.section,
    permissions: {
      crossSpace: binding.crossSpace !== false,
      manageCreated: false,
    },
    nativeBinding: binding,
  };
}

export function relayDeviceIdFor(device: string, token: string): string {
  let hash = 2166136261;
  for (let i = 0; i < token.length; i++) {
    hash ^= token.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const cleanDevice = (device || 'iphone').trim().replace(/[^a-zA-Z0-9._-]+/g, '-').slice(0, 32) || 'iphone';
  return `${cleanDevice}-${(hash >>> 0).toString(16)}`;
}

export function slug(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'bot'
  );
}

export function uniqueId(base: string, taken: string[]): string {
  if (!taken.includes(base)) return base;
  let index = 2;
  while (taken.includes(`${base}-${index}`)) index += 1;
  return `${base}-${index}`;
}

export function clipPreviewText(text: string): string {
  return String(text || '').replace(/\s+/g, ' ').trim().slice(0, 90);
}

export function previewOf(rows: Message[], fallback: string): string {
  const last = [...rows].reverse().find(message => message.text.trim());
  if (!last) return fallback;
  return clipPreviewText(last.text);
}

export function latestActivityFromMessages(rows: Message[]): { lastActivityAt?: number; time: string } {
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const epoch = normalizeEpochSec(rows[i]?.createdAt);
    if (epoch) return { lastActivityAt: epoch, time: relativeTime(epoch) };
  }
  return { lastActivityAt: undefined, time: '' };
}

export function reconcileThreadAfterMessageRemoval(
  thread: Thread,
  remaining: Message[],
  fallbackPreview: string,
): Thread {
  const preview = previewOf(remaining, fallbackPreview);
  if (remaining.length === 0) {
    return {
      ...thread,
      preview,
      lastActivityAt: undefined,
      time: '',
      unread: false,
      unreadCount: 0,
    };
  }
  const latest = latestActivityFromMessages(remaining);
  return {
    ...thread,
    preview,
    ...(latest.lastActivityAt ? { lastActivityAt: latest.lastActivityAt, time: latest.time } : {}),
  };
}

export function reconcileGroupThreadPreview(thread: Thread, rows: Message[]): Thread {
  if (thread.kind !== 'group') return thread;
  const emptyLabel = t('暂无会话');
  if (rows.length === 0) {
    const initialLocal = t('已创建原生账号群组。');
    if (thread.preview === initialLocal || thread.preview === emptyLabel) return thread;
    return { ...thread, preview: emptyLabel, lastActivityAt: undefined, time: '' };
  }
  const latestPreview = previewOf(rows, emptyLabel);
  const latestActivity = latestActivityFromMessages(rows);
  if (
    clipPreviewText(thread.preview) === clipPreviewText(latestPreview) &&
    (!latestActivity.lastActivityAt || thread.lastActivityAt === latestActivity.lastActivityAt)
  ) {
    return thread;
  }
  return {
    ...thread,
    preview: latestPreview,
    ...(latestActivity.lastActivityAt ? { lastActivityAt: latestActivity.lastActivityAt, time: latestActivity.time } : {}),
  };
}

export function groupThread(group: BridgeGroup, rows: Message[], existingPinned = false): Thread {
  const lastActivityAt = normalizeEpochSec(group.lastActive) || undefined;
  return {
    id: group.id,
    groupId: group.id,
    kind: 'group',
    name: group.name,
    botId: group.members[0]?.bot || '',
    members: group.members.map(member => member.bot),
    memberSessions: Object.fromEntries(group.members.map(member => [member.bot, member.sessionId])),
    pinned: existingPinned,
    preview: previewOf(rows, t('暂无会话')),
    lastActivityAt,
    time: relativeTime(lastActivityAt),
    threadModel: '',
    subtitle: t('{0} 个智能体 · 各自独立会话', { '0': group.members.length }),
  };
}

export function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url.replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
  }
}

export const KEEP = 'hermes.bridge';

let keychain: typeof import('expo-secure-store') | null = null;
try {
  // SecureStore is the Keychain on iOS. The browser has none of it, so the
  // token lives in memory there — and a reload asks for the code again.
  keychain = require('expo-secure-store');
} catch {
  keychain = null;
}

export async function readSaved(): Promise<Saved | null> {
  if (!keychain) return null;
  try {
    const raw = await keychain.getItemAsync(KEEP);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed?.url || !parsed?.token) return null;
    return { url: String(parsed.url), token: String(parsed.token), device: String(parsed.device || '') };
  } catch {
    return null;
  }
}

export async function writeSaved(value: Saved | null): Promise<void> {
  if (!keychain) return;
  try {
    if (value) await keychain.setItemAsync(KEEP, JSON.stringify(value));
    else await keychain.deleteItemAsync(KEEP);
  } catch {
    // The Keychain refused: the session works, it just will not survive a
    // restart.
  }
}

export function toBot(raw: BridgeBot): Bot {
  return {
    id: raw.id,
    name: raw.name,
    shape: (raw.shape || 'cercle') as BloubShape,
    color: raw.color || '#8b5cf6',
    role: raw.primary ? t('默认') : 'Hermes',
    session: raw.profile === 'default' ? '' : raw.profile.slice(0, 4),
    description: raw.role || '',
    tag: raw.tag || '',
    primary: raw.primary,
    capabilities: raw.capabilities || [],
    tagAuto: raw.tagAuto === true,
    createdBy: raw.createdBy || '',
    permissions: {
      crossSpace: raw.permissions?.crossSpace === true,
      manageCreated: raw.permissions?.manageCreated === true,
      coordinator: raw.permissions?.coordinator === true,
    },
  };
}

export function toMessages(threadId: string, botId: string, rows: { role: string; content: string }[]): Message[] {
  const out: Message[] = [];
  rows.forEach((row, index) => {
    if (row.role !== 'user' && row.role !== 'assistant') return;
    if (!row.content) return;
    out.push({
      id: `${threadId}:${index}`,
      from: row.role === 'user' ? 'user' : botId,
      text: row.content,
    });
  });
  return out;
}

function normalizeRetryText(text: string | undefined): string {
  return (text || '').replace(/\s+/g, ' ').trim();
}

function sameOutgoingUserMessage(a: Message, b: Message): boolean {
  if (a.from !== 'user' || b.from !== 'user') return false;
  if ((a.kind ?? 'text') !== (b.kind ?? 'text')) return false;
  if (normalizeRetryText(a.text) !== normalizeRetryText(b.text)) return false;
  if ((a.kind ?? 'text') === 'attachment') {
    const aAtt = a.attachment;
    const bAtt = b.attachment;
    if ((aAtt?.name || '') !== (bAtt?.name || '')) return false;
    if (aAtt?.uri && bAtt?.uri && aAtt.uri !== bAtt.uri) return false;
  }
  return true;
}

/**
 * Append an outgoing user message while collapsing any preceding failed attempt
 * (either explicitly retried via retryMessageId/retryFailedMessageId or resent
 * immediately after a trailing failure) so only one user bubble is shown.
 */
export function appendOutgoingMessage(
  existing: Message[],
  userMessage: Message,
  options?: { retryMessageId?: string; retryFailedMessageId?: string },
): Message[] {
  const rows = existing.slice();
  const retryMessageId = options?.retryMessageId?.trim() || '';
  const retryFailedMessageId = options?.retryFailedMessageId?.trim() || '';

  // 1. Explicit retry/resend targeting a specific failed error bubble or user message.
  if (retryFailedMessageId || retryMessageId) {
    const dropIds = new Set<string>();
    const failedIdx = retryFailedMessageId
      ? rows.findIndex(row => row.id === retryFailedMessageId && row.failed)
      : -1;
    let userIdx = retryMessageId
      ? rows.findIndex(row => row.id === retryMessageId && row.from === 'user')
      : -1;

    if (failedIdx >= 0) {
      dropIds.add(rows[failedIdx].id);
      if (userIdx < 0) {
        for (let i = failedIdx - 1; i >= 0; i -= 1) {
          if (rows[i].failed) {
            dropIds.add(rows[i].id);
            continue;
          }
          if (rows[i].from === 'user') {
            userIdx = i;
            break;
          }
          break;
        }
      }
    }

    if (userIdx >= 0) {
      let hasSuccessfulReply = false;
      const adjacentFailedIds: string[] = [];
      for (let i = userIdx + 1; i < rows.length; i += 1) {
        const next = rows[i];
        if (next.from === 'user') break;
        if (next.failed) {
          adjacentFailedIds.push(next.id);
          continue;
        }
        if (next.notice) continue;
        hasSuccessfulReply = true;
        break;
      }
      const isTrailingUnanswered = userIdx === rows.length - 1;
      if (!hasSuccessfulReply && (adjacentFailedIds.length > 0 || failedIdx >= 0 || isTrailingUnanswered)) {
        dropIds.add(rows[userIdx].id);
        for (const id of adjacentFailedIds) dropIds.add(id);
        // Also collapse any immediately preceding stacked duplicate failed user attempts.
        for (let i = userIdx - 1; i >= 0; i -= 1) {
          const prev = rows[i];
          if (prev.failed) {
            dropIds.add(prev.id);
            continue;
          }
          if (sameOutgoingUserMessage(prev, userMessage)) {
            dropIds.add(prev.id);
            continue;
          }
          break;
        }
      }
    }

    if (dropIds.size > 0) {
      return [...rows.filter(row => !dropIds.has(row.id)), userMessage];
    }
  }

  // 2. Implicit resend: manually re-sending the exact same text/attachment right after a failure.
  let end = rows.length;
  let sawTrailingFailure = false;
  while (end > 0 && rows[end - 1].failed) {
    sawTrailingFailure = true;
    end -= 1;
  }
  if (sawTrailingFailure) {
    let matchedUser = false;
    while (end > 0) {
      const candidate = rows[end - 1];
      if (candidate.failed) {
        end -= 1;
        continue;
      }
      if (sameOutgoingUserMessage(candidate, userMessage)) {
        matchedUser = true;
        end -= 1;
        continue;
      }
      break;
    }
    if (matchedUser) {
      return [...rows.slice(0, end), userMessage];
    }
  }

  return [...rows, userMessage];
}

export function reconcileGroupGoalCleared(thread: Thread, rows: Message[], clearedGoal: string): Thread {
  const target = clipPreviewText(clearedGoal);
  if (!target || thread.kind !== 'group') return thread;
  const nonGoalRows = rows.filter(row => clipPreviewText(row.text) !== target);
  if (clipPreviewText(thread.preview) !== target && nonGoalRows.length === rows.length) return thread;
  const latest = latestActivityFromMessages(nonGoalRows);
  return { ...thread, preview: previewOf(nonGoalRows, t('暂无会话')), lastActivityAt: latest.lastActivityAt, time: latest.time };
}

function localMessageTimestampMs(message: Message): number {
  const sec = normalizeEpochSec(message.createdAt);
  if (sec > 0) return sec * 1000;
  const idMatch = message.id.match(/(?:^|[:\-])(?:m|a)-(\d{13})\b/);
  if (idMatch) {
    const parsed = Number(idMatch[1]);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return 0;
}

function isLocalErrorMessage(message: Message): boolean {
  return Boolean(
    message.failed ||
    message.id.endsWith(':error') ||
    message.id.endsWith('-error'),
  );
}

export function mergeRefreshedBotMessages(
  existingRows: Message[],
  serverRows: Message[],
  options?: { hasActiveTurn?: boolean },
): Message[] {
  const hasActiveTurn = options?.hasActiveTurn === true;
  const serverIds = new Set(serverRows.map(message => message.id));
  let latestServerMs = 0;
  for (const row of serverRows) {
    const sec = normalizeEpochSec(row.createdAt);
    if (sec > 0) {
      const ms = sec * 1000;
      if (ms > latestServerMs) latestServerMs = ms;
    }
  }
  const localTurnMessages = existingRows.filter(message => {
    const isLocalTurn =
      (message.from === 'user' && message.id.startsWith('m-')) ||
      message.id.startsWith('run:');
    if (!isLocalTurn) return false;
    if (serverIds.has(message.id)) return false;
    const normalizedText = (message.text || '').trim();
    if (serverRows.some(serverMessage =>
      serverMessage.from === message.from && (serverMessage.text || '').trim() === normalizedText)) {
      return false;
    }
    const msgMs = localMessageTimestampMs(message);
    if (isLocalErrorMessage(message)) {
      // Drop stale failed/error bubbles once a newer turn is active or newer server messages exist.
      if (hasActiveTurn) return false;
      if (latestServerMs > 0 && (msgMs === 0 || msgMs < latestServerMs - 2000)) return false;
      return true;
    }
    // Never glue orphaned local messages from earlier days/turns underneath newer server replies.
    if (!hasActiveTurn && latestServerMs > 0 && msgMs > 0 && msgMs < latestServerMs - 5000) {
      return false;
    }
    return true;
  });
  return [...serverRows, ...localTurnMessages];
}

export function pruneCachedMessagesByThread(
  current: Record<string, Message[]>,
  threads: Thread[],
  keptSet: Set<string>,
  keepRecent: number,
): Record<string, Message[]> {
  const next: Record<string, Message[]> = {};
  for (const [tid, rows] of Object.entries(current)) {
    if (threads.some(row => row.id === tid && row.typing)) {
      next[tid] = rows;
    } else if (keptSet.has(tid) && Array.isArray(rows) && rows.length) {
      next[tid] = rows.slice(-keepRecent);
    }
  }
  return next;
}

export function resetClearedBotThread(entry: Thread): Thread {
  return {
    ...entry,
    sessionId: undefined,
    typing: false,
    tool: undefined,
    todos: undefined,
    preview: t('暂无会话'),
    lastActivityAt: undefined,
    time: '',
    unread: false,
    unreadCount: 0,
  };
}

export function isPersistableNativeGroup(thread: Thread, bots: Bot[]): boolean {
  return thread.kind === 'group' && Boolean(
    thread.localGroup ||
    thread.nativeMembers?.length ||
    thread.members?.some(memberId => bots.find(bot => bot.id === memberId)?.nativeBinding),
  );
}

export function buildNativeGroupSnapshotPayload(
  threads: Thread[],
  messagesByThread: Record<string, Message[]>,
  bots: Bot[],
): { threads: Thread[]; messages: Record<string, Message[]> } {
  const groups = threads.filter(row => isPersistableNativeGroup(row, bots));
  return {
    threads: groups,
    messages: Object.fromEntries(groups.map(group => [group.id, messagesByThread[group.id] || []])),
  };
}
