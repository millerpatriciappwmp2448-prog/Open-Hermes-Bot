import type { BridgeBot, BridgeGroup } from '../api';
import type { BloubShape } from '../bloubFrames';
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

export function createLivenessWatchdog(
  getLastActivityAt: () => number,
  onTimeout: () => void,
  idleMs: number,
  maxMs = 300_000,
): () => void {
  const startedAt = Date.now();
  let stopped = false;
  const interval = setInterval(() => {
    if (stopped) return;
    const now = Date.now();
    const last = Math.max(startedAt, getLastActivityAt() || startedAt);
    if (now - last >= idleMs || now - startedAt >= maxMs) {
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

export function previewOf(rows: Message[], fallback: string): string {
  const last = [...rows].reverse().find(message => message.text.trim());
  if (!last) return fallback;
  return last.text.replace(/\s+/g, ' ').trim().slice(0, 90);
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
