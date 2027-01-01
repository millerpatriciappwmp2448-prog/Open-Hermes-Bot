import * as SecureStore from 'expo-secure-store';
import type { CodexChatMessage } from './codexSupervisor';
import { t } from './i18n';
import type { HivePendingAttachment } from './hiveAttachments';

const HIVE_DRAFTS_KEY = 'hermes.mobile.hive-drafts.v1';
const HIVE_ALIASES_KEY = 'hermes.mobile.hive-aliases.v1';
const HIVE_SNAPSHOTS_INDEX_KEY = 'hermes.mobile.hive-snapshots-index.v1';

const MAX_DRAFTS = 30;
const MAX_DRAFT_LENGTH = 4000;
const MAX_ALIASES = 120;
const MAX_ALIAS_LENGTH = 80;
const MAX_SNAPSHOTS = 20;
const MAX_SNAPSHOT_MARKDOWN = 512 * 1024;
const MAX_SNAPSHOT_MESSAGES = 120;

export type HiveOfflineSnapshotMessage = {
  role: 'user' | 'assistant';
  text: string;
};

export type HiveOfflineSnapshot = {
  id: string;
  agentId: string;
  agentName: string;
  sessionId: string;
  title: string;
  cwd?: string;
  savedAt: number;
  messageCount: number;
  markdown: string;
  messages: HiveOfflineSnapshotMessage[];
};

type Listener = () => void;

const drafts = new Map<string, string>();
const draftAttachments = new Map<string, HivePendingAttachment[]>();
const aliases = new Map<string, string>();
let snapshotsCache: HiveOfflineSnapshot[] = [];
const listeners = new Set<Listener>();

let hydrated = false;
let hydrating: Promise<void> | null = null;
let draftSaveTimer: ReturnType<typeof setTimeout> | null = null;
let aliasSaveTimer: ReturnType<typeof setTimeout> | null = null;

function notify() {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // Ignore subscriber errors.
    }
  }
}

export function hiveSessionKey(agentId: string, sessionId?: string | null): string {
  const cleanAgent = String(agentId || 'codex').trim() || 'codex';
  const cleanSession = String(sessionId || '__new__').trim() || '__new__';
  return `${cleanAgent}:${cleanSession}`;
}

function schedulePersistDrafts() {
  if (draftSaveTimer !== null) clearTimeout(draftSaveTimer);
  draftSaveTimer = setTimeout(() => {
    draftSaveTimer = null;
    const payload: Record<string, string> = {};
    for (const [key, text] of [...drafts.entries()].slice(-MAX_DRAFTS)) {
      if (text.trim()) payload[key] = text.slice(0, MAX_DRAFT_LENGTH);
    }
    try {
      if (Object.keys(payload).length === 0) {
        void SecureStore.deleteItemAsync?.(HIVE_DRAFTS_KEY)?.catch?.(() => undefined);
      } else {
        void SecureStore.setItemAsync?.(HIVE_DRAFTS_KEY, JSON.stringify(payload))?.catch?.(() => undefined);
      }
    } catch {
      // Ignore SecureStore unavailability in headless environments.
    }
  }, 240);
}

function schedulePersistAliases() {
  if (aliasSaveTimer !== null) clearTimeout(aliasSaveTimer);
  aliasSaveTimer = setTimeout(() => {
    aliasSaveTimer = null;
    const payload: Record<string, string> = {};
    for (const [key, value] of [...aliases.entries()].slice(-MAX_ALIASES)) {
      if (value.trim()) payload[key] = value.slice(0, MAX_ALIAS_LENGTH);
    }
    try {
      if (Object.keys(payload).length === 0) {
        void SecureStore.deleteItemAsync?.(HIVE_ALIASES_KEY)?.catch?.(() => undefined);
      } else {
        void SecureStore.setItemAsync?.(HIVE_ALIASES_KEY, JSON.stringify(payload))?.catch?.(() => undefined);
      }
    } catch {
      // Ignore SecureStore unavailability in headless environments.
    }
  }, 160);
}

function getExpoFileSystem(): any {
  try {
    return require('expo-file-system');
  } catch {
    return null;
  }
}

function snapshotDirUri(): string | null {
  const fsMod = getExpoFileSystem();
  const base = fsMod?.documentDirectory || fsMod?.cacheDirectory;
  if (!base || typeof base !== 'string') return null;
  return `${base.replace(/\/+$/, '')}/hive-snapshots/`;
}

async function persistSnapshotFile(snapshot: HiveOfflineSnapshot): Promise<void> {
  const fsMod = getExpoFileSystem();
  const dir = snapshotDirUri();
  if (!fsMod || !dir) return;
  try {
    if (typeof fsMod.makeDirectoryAsync === 'function') {
      await fsMod.makeDirectoryAsync(dir, { intermediates: true }).catch(() => undefined);
    }
    if (typeof fsMod.writeAsStringAsync === 'function') {
      await fsMod.writeAsStringAsync(`${dir}${snapshot.id}.json`, JSON.stringify(snapshot));
    }
  } catch {
    // Keep in-memory & SecureStore index fallback.
  }
}

async function deleteSnapshotFile(id: string): Promise<void> {
  const fsMod = getExpoFileSystem();
  const dir = snapshotDirUri();
  if (!fsMod || !dir || typeof fsMod.deleteAsync !== 'function') return;
  try {
    await fsMod.deleteAsync(`${dir}${id}.json`, { idempotent: true });
  } catch {
    // Ignore file cleanup failures.
  }
}

async function persistSnapshotIndex(list: HiveOfflineSnapshot[]): Promise<void> {
  const compactIndex = list.slice(0, MAX_SNAPSHOTS).map(item => ({
    id: item.id,
    agentId: item.agentId,
    agentName: item.agentName,
    sessionId: item.sessionId,
    title: item.title,
    cwd: item.cwd,
    savedAt: item.savedAt,
    messageCount: item.messageCount,
    // Keep small preview in index if file storage is unavailable
    markdown: item.markdown.slice(0, 1200),
  }));
  try {
    if (compactIndex.length === 0) {
      await SecureStore.deleteItemAsync?.(HIVE_SNAPSHOTS_INDEX_KEY);
    } else {
      await SecureStore.setItemAsync?.(HIVE_SNAPSHOTS_INDEX_KEY, JSON.stringify(compactIndex));
    }
  } catch {
    // Ignore SecureStore unavailability.
  }
}

export async function hydrateHiveSessionStore(): Promise<void> {
  if (hydrated) return;
  if (hydrating) return hydrating;
  hydrating = (async () => {
    try {
      const [rawDrafts, rawAliases, rawSnapIdx] = await Promise.all([
        SecureStore.getItemAsync?.(HIVE_DRAFTS_KEY).catch(() => null),
        SecureStore.getItemAsync?.(HIVE_ALIASES_KEY).catch(() => null),
        SecureStore.getItemAsync?.(HIVE_SNAPSHOTS_INDEX_KEY).catch(() => null),
      ]);
      let changed = false;
      if (rawDrafts) {
        const parsed = JSON.parse(rawDrafts) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          for (const [key, val] of Object.entries(parsed as Record<string, unknown>)) {
            if (typeof val === 'string' && val.trim() && !drafts.has(key)) {
              drafts.set(key, val.slice(0, MAX_DRAFT_LENGTH));
              changed = true;
            }
          }
        }
      }
      if (rawAliases) {
        const parsed = JSON.parse(rawAliases) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          for (const [key, val] of Object.entries(parsed as Record<string, unknown>)) {
            if (typeof val === 'string' && val.trim() && !aliases.has(key)) {
              aliases.set(key, val.slice(0, MAX_ALIAS_LENGTH));
              changed = true;
            }
          }
        }
      }
      if (rawSnapIdx && snapshotsCache.length === 0) {
        const parsed = JSON.parse(rawSnapIdx) as unknown;
        if (Array.isArray(parsed)) {
          const fsMod = getExpoFileSystem();
          const dir = snapshotDirUri();
          const loaded: HiveOfflineSnapshot[] = [];
          for (const entry of parsed.slice(0, MAX_SNAPSHOTS)) {
            if (!entry || typeof entry !== 'object' || typeof (entry as any).id !== 'string') continue;
            const id = String((entry as any).id);
            let full: HiveOfflineSnapshot | null = null;
            if (fsMod && dir && typeof fsMod.readAsStringAsync === 'function') {
              try {
                const rawFile = await fsMod.readAsStringAsync(`${dir}${id}.json`);
                const parsedFile = JSON.parse(rawFile) as HiveOfflineSnapshot;
                if (parsedFile && parsedFile.id === id) full = parsedFile;
              } catch {
                // Fall back to index metadata.
              }
            }
            if (full) {
              loaded.push(full);
            } else {
              loaded.push({
                id,
                agentId: String((entry as any).agentId || 'codex'),
                agentName: String((entry as any).agentName || 'Codex'),
                sessionId: String((entry as any).sessionId || ''),
                title: String((entry as any).title || 'Hive'),
                cwd: typeof (entry as any).cwd === 'string' ? (entry as any).cwd : undefined,
                savedAt: Number((entry as any).savedAt || Date.now()),
                messageCount: Number((entry as any).messageCount || 0),
                markdown: String((entry as any).markdown || ''),
                messages: [],
              });
            }
          }
          if (loaded.length > 0) {
            snapshotsCache = loaded;
            changed = true;
          }
        }
      }
      if (changed) notify();
    } catch {
      // Ignore corrupt storage gracefully.
    } finally {
      hydrated = true;
      hydrating = null;
    }
  })();
  return hydrating;
}

export function getHiveDraft(key: string): string {
  if (!key) return '';
  return drafts.get(key) ?? '';
}

export function setHiveDraft(key: string, text: string): void {
  if (!key) return;
  const trimmed = text.trim();
  const prev = drafts.get(key) ?? '';
  if (!trimmed) {
    if (!drafts.has(key)) return;
    drafts.delete(key);
  } else {
    const capped = text.slice(0, MAX_DRAFT_LENGTH);
    if (prev === capped) return;
    drafts.delete(key);
    drafts.set(key, capped);
    while (drafts.size > MAX_DRAFTS) {
      const oldest = drafts.keys().next().value;
      if (oldest === undefined) break;
      drafts.delete(oldest);
    }
  }
  notify();
  schedulePersistDrafts();
}

export function getHiveDraftAttachments(key: string): HivePendingAttachment[] {
  if (!key) return [];
  return draftAttachments.get(key)?.slice() ?? [];
}

export function setHiveDraftAttachments(key: string, items: HivePendingAttachment[]): void {
  if (!key) return;
  if (!items || items.length === 0) {
    if (!draftAttachments.has(key)) return;
    draftAttachments.delete(key);
  } else {
    draftAttachments.set(key, items.slice());
  }
  notify();
}

export function getHiveSessionAlias(agentId: string, sessionId?: string | null): string {
  if (!sessionId || sessionId === '__new__') return '';
  return aliases.get(hiveSessionKey(agentId, sessionId)) ?? '';
}

export function setHiveSessionAlias(agentId: string, sessionId: string, alias: string): void {
  if (!sessionId || sessionId === '__new__') return;
  const key = hiveSessionKey(agentId, sessionId);
  const clean = String(alias || '').trim().slice(0, MAX_ALIAS_LENGTH);
  if (!clean) {
    if (!aliases.has(key)) return;
    aliases.delete(key);
  } else {
    if (aliases.get(key) === clean) return;
    aliases.delete(key);
    aliases.set(key, clean);
    while (aliases.size > MAX_ALIASES) {
      const oldest = aliases.keys().next().value;
      if (oldest === undefined) break;
      aliases.delete(oldest);
    }
  }
  notify();
  schedulePersistAliases();
}

export function resolveHiveSessionTitle(
  agentId: string,
  sessionId: string | null | undefined,
  fallbackTitle: string,
): string {
  const alias = getHiveSessionAlias(agentId, sessionId);
  return alias || fallbackTitle;
}

export function formatHiveSnapshotMarkdown(input: {
  title: string;
  agentName: string;
  cwd?: string;
  savedAt: number;
  messages: HiveOfflineSnapshotMessage[];
}): string {
  const iso = new Date(input.savedAt || Date.now()).toISOString().replace('T', ' ').slice(0, 19);
  const lines: string[] = [
    `# ${input.title || 'Hive Session'}`,
    '',
    `- Agent: ${input.agentName || 'Codex'}`,
    ...(input.cwd ? [`- Workspace: \`${input.cwd}\``] : []),
    `- Saved: ${iso}`,
    `- Messages: ${input.messages.length}`,
    '',
    '---',
    '',
  ];
  for (const msg of input.messages) {
    const speaker = msg.role === 'user' ? 'User' : (input.agentName || 'Assistant');
    lines.push(`### ${speaker}`, '', String(msg.text || '').trim(), '');
  }
  return lines.join('\n').slice(0, MAX_SNAPSHOT_MARKDOWN);
}

export async function saveHiveOfflineSnapshot(input: {
  agentId: string;
  agentName: string;
  sessionId: string;
  title: string;
  cwd?: string;
  messages: HiveOfflineSnapshotMessage[];
}): Promise<HiveOfflineSnapshot> {
  const savedAt = Date.now();
  const cleanMessages = input.messages
    .filter(m => m && String(m.text || '').trim().length > 0)
    .slice(-MAX_SNAPSHOT_MESSAGES)
    .map(m => ({ role: m.role, text: String(m.text).slice(0, 24000) }));
  const id = `snap_${savedAt}_${Math.random().toString(36).slice(2, 7)}`;
  const markdown = formatHiveSnapshotMarkdown({
    title: input.title,
    agentName: input.agentName,
    cwd: input.cwd,
    savedAt,
    messages: cleanMessages,
  });
  const snapshot: HiveOfflineSnapshot = {
    id,
    agentId: input.agentId || 'codex',
    agentName: input.agentName || input.agentId || 'Codex',
    sessionId: input.sessionId || '__new__',
    title: input.title || 'Hive Session',
    cwd: input.cwd || undefined,
    savedAt,
    messageCount: cleanMessages.length,
    markdown,
    messages: cleanMessages,
  };
  snapshotsCache = [snapshot, ...snapshotsCache.filter(s => s.id !== id)].slice(0, MAX_SNAPSHOTS);
  notify();
  await persistSnapshotFile(snapshot);
  await persistSnapshotIndex(snapshotsCache);
  return snapshot;
}

export function listHiveOfflineSnapshots(): HiveOfflineSnapshot[] {
  return snapshotsCache.slice();
}

export async function deleteHiveOfflineSnapshot(id: string): Promise<void> {
  const before = snapshotsCache.length;
  snapshotsCache = snapshotsCache.filter(s => s.id !== id);
  if (snapshotsCache.length !== before) notify();
  await deleteSnapshotFile(id);
  await persistSnapshotIndex(snapshotsCache);
}

export function buildHiveBranchPrompt(
  turns: Array<{ role: string; text: string }>,
  userInstruction: string,
): string {
  const cleanTurns = turns
    .map(row => ({
      role: row.role === 'user' ? 'User' : 'Assistant',
      text: String(row.text || '').trim(),
    }))
    .filter(row => row.text.length > 0);
  const recent = cleanTurns.slice(-8);
  const maxContextChars = 5000;
  const segments: string[] = [];
  let used = 0;
  for (let i = recent.length - 1; i >= 0; i -= 1) {
    const item = recent[i];
    const snippet = item.text.length > 1400 ? `${item.text.slice(0, 1400)}…` : item.text;
    const block = `[${item.role}]\n${snippet}`;
    if (used + block.length > maxContextChars && segments.length > 0) break;
    segments.unshift(block);
    used += block.length + 2;
  }
  const instruction = String(userInstruction || '').trim();
  if (segments.length === 0) return instruction;
  return [
    t('以下是分叉前的历史对话上下文（请在此基础上继续）：'),
    '---',
    segments.join('\n\n'),
    '---',
    '',
    instruction || t('请基于以上上下文继续。'),
  ].join('\n');
}

function normalizeMsgKey(msg: Pick<CodexChatMessage, 'role' | 'phase' | 'content'>): string {
  const role = String(msg.role || '').trim().toLowerCase();
  const phase = String(msg.phase || '').trim().toLowerCase();
  const text = String(msg.content || '').replace(/\s+/g, ' ').trim();
  return `${role}|${phase}|${text}`;
}

function normalizeRoleText(role: string, content: string): string {
  return `${String(role || '').trim().toLowerCase()}|${String(content || '').replace(/\s+/g, ' ').trim()}`;
}

export function mergeAndDedupeHiveMessages(
  remote: CodexChatMessage[],
  local: CodexChatMessage[] = [],
  opts: { preserveOptimisticPending?: boolean } = {},
): CodexChatMessage[] {
  const deduped: CodexChatMessage[] = [];
  for (const msg of Array.isArray(remote) ? remote : []) {
    if (!msg) continue;
    const key = normalizeMsgKey(msg);
    const prev = deduped[deduped.length - 1];
    if (prev && normalizeMsgKey(prev) === key) {
      // Collapse adjacent identical reconnect echo while keeping richer metadata if present.
      const prevTools = prev.tools?.length ?? 0;
      const nextTools = msg.tools?.length ?? 0;
      const prevChanges = prev.fileChanges?.length ?? 0;
      const nextChanges = msg.fileChanges?.length ?? 0;
      if (nextTools > prevTools || nextChanges > prevChanges) {
        deduped[deduped.length - 1] = msg;
      }
      continue;
    }
    deduped.push(msg);
  }

  if (opts.preserveOptimisticPending && Array.isArray(local) && local.length > 0) {
    const tailRemoteKeys = new Set(
      deduped.slice(-4).map(m => normalizeRoleText(m.role, m.content)),
    );
    // Find trailing optimistic user messages from local state not yet echoed by host
    const trailingOptimistic: CodexChatMessage[] = [];
    for (let i = local.length - 1; i >= 0; i -= 1) {
      const candidate = local[i];
      if (!candidate || candidate.role !== 'user') break;
      const rt = normalizeRoleText(candidate.role, candidate.content);
      if (tailRemoteKeys.has(rt)) break;
      trailingOptimistic.unshift(candidate);
    }
    if (trailingOptimistic.length > 0) {
      deduped.push(...trailingOptimistic);
    }
  }
  return deduped;
}

export function subscribeHiveSessionStore(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function resetHiveSessionStoreForTests(): void {
  drafts.clear();
  draftAttachments.clear();
  aliases.clear();
  snapshotsCache = [];
  hydrated = false;
  hydrating = null;
  if (draftSaveTimer !== null) { clearTimeout(draftSaveTimer); draftSaveTimer = null; }
  if (aliasSaveTimer !== null) { clearTimeout(aliasSaveTimer); aliasSaveTimer = null; }
}
