import { File, Paths } from 'expo-file-system';

const FILE_NAME = 'group-shared-memory-v1.json';
const MAX_ITEMS_PER_SECTION = 12;

export type GroupMemoryItem = {
  id: string;
  text: string;
  author?: string;
  createdAt: number;
};

export type GroupSharedMemory = {
  enabled: boolean;
  goal: string;
  decisions: GroupMemoryItem[];
  openTasks: GroupMemoryItem[];
  notes: string;
  updatedAt: number;
};

export const EMPTY_GROUP_SHARED_MEMORY: GroupSharedMemory = {
  enabled: true,
  goal: '',
  decisions: [],
  openTasks: [],
  notes: '',
  updatedAt: 0,
};

let storageQueue: Promise<unknown> = Promise.resolve();
let storeLoaded = false;
const memoryCache = new Map<string, GroupSharedMemory>();
const listeners = new Map<string, Set<(memory: GroupSharedMemory) => void>>();

function memoryFile(): File {
  return new File(Paths.document, FILE_NAME);
}

function normalizeText(value: unknown): string {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function normalizeItems(raw: unknown): GroupMemoryItem[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const items: GroupMemoryItem[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const entry = raw[i];
    if (!entry || typeof entry !== 'object') continue;
    const row = entry as Record<string, unknown>;
    const text = normalizeText(row.text);
    if (!text) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const id = typeof row.id === 'string' && row.id.trim() ? row.id.trim() : `gm-${i}-${Date.now()}`;
    const author = typeof row.author === 'string' && row.author.trim() ? row.author.trim() : undefined;
    const createdAt = typeof row.createdAt === 'number' && Number.isFinite(row.createdAt) ? row.createdAt : Date.now();
    items.push({ id, text, ...(author ? { author } : {}), createdAt });
    if (items.length >= MAX_ITEMS_PER_SECTION) break;
  }
  return items;
}

export function normalizeGroupSharedMemory(raw: unknown): GroupSharedMemory {
  if (!raw || typeof raw !== 'object') return { ...EMPTY_GROUP_SHARED_MEMORY };
  const row = raw as Record<string, unknown>;
  return {
    enabled: row.enabled !== false,
    goal: typeof row.goal === 'string' ? row.goal.trim() : '',
    decisions: normalizeItems(row.decisions),
    openTasks: normalizeItems(row.openTasks),
    notes: typeof row.notes === 'string' ? row.notes.trim() : '',
    updatedAt: typeof row.updatedAt === 'number' && Number.isFinite(row.updatedAt) ? row.updatedAt : 0,
  };
}

export function hasGroupSharedMemoryContent(memory?: GroupSharedMemory | null): boolean {
  if (!memory) return false;
  return Boolean(
    memory.goal.trim()
    || memory.decisions.length > 0
    || memory.openTasks.length > 0
    || memory.notes.trim(),
  );
}

function notifyListeners(groupKey: string, memory: GroupSharedMemory): void {
  const subs = listeners.get(groupKey);
  if (!subs) return;
  for (const listener of subs) {
    try {
      listener(memory);
    } catch {
      // Ignore individual subscriber failures.
    }
  }
}

export function subscribeGroupSharedMemory(
  groupKey: string,
  listener: (memory: GroupSharedMemory) => void,
): () => void {
  const cleanKey = groupKey.trim();
  if (!cleanKey) return () => {};
  let subs = listeners.get(cleanKey);
  if (!subs) {
    subs = new Set();
    listeners.set(cleanKey, subs);
  }
  subs.add(listener);
  return () => {
    const current = listeners.get(cleanKey);
    if (!current) return;
    current.delete(listener);
    if (current.size === 0) listeners.delete(cleanKey);
  };
}

export function getCachedGroupSharedMemory(groupKey: string): GroupSharedMemory | null {
  const cleanKey = groupKey.trim();
  if (!cleanKey) return null;
  return memoryCache.get(cleanKey) ?? null;
}

async function readAllFromDisk(): Promise<Record<string, GroupSharedMemory>> {
  try {
    const target = memoryFile();
    if (!target.exists) return {};
    const parsed = JSON.parse(await target.text()) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, GroupSharedMemory> = {};
    for (const [key, val] of Object.entries(parsed)) {
      const cleanKey = key.trim();
      if (!cleanKey) continue;
      out[cleanKey] = normalizeGroupSharedMemory(val);
    }
    return out;
  } catch {
    return {};
  }
}

async function writeAllToDisk(records: Record<string, GroupSharedMemory>): Promise<void> {
  const destination = memoryFile();
  const temporary = new File(Paths.document, `${FILE_NAME}.${Date.now()}.tmp`);
  await temporary.write(JSON.stringify(records));
  await temporary.move(destination, { overwrite: true });
}

export async function readGroupSharedMemory(groupKey: string): Promise<GroupSharedMemory> {
  const cleanKey = groupKey.trim();
  if (!cleanKey) return { ...EMPTY_GROUP_SHARED_MEMORY };
  const operation = storageQueue.then(async () => {
    if (!storeLoaded) {
      const all = await readAllFromDisk();
      for (const [key, value] of Object.entries(all)) {
        if (!memoryCache.has(key)) memoryCache.set(key, value);
      }
      storeLoaded = true;
    }
    return memoryCache.get(cleanKey) ?? { ...EMPTY_GROUP_SHARED_MEMORY };
  });
  storageQueue = operation.catch(() => undefined);
  return operation;
}

export async function writeGroupSharedMemory(
  groupKey: string,
  next: GroupSharedMemory,
): Promise<GroupSharedMemory> {
  const cleanKey = groupKey.trim();
  const normalized = normalizeGroupSharedMemory({ ...next, updatedAt: Date.now() });
  if (!cleanKey) return normalized;
  memoryCache.set(cleanKey, normalized);
  notifyListeners(cleanKey, normalized);
  const operation = storageQueue.then(async () => {
    const all = await readAllFromDisk();
    all[cleanKey] = normalized;
    storeLoaded = true;
    await writeAllToDisk(all);
    return normalized;
  });
  storageQueue = operation.catch(() => undefined);
  return operation;
}

export async function clearGroupSharedMemory(groupKey: string): Promise<void> {
  const cleanKey = groupKey.trim();
  const cleared: GroupSharedMemory = { ...EMPTY_GROUP_SHARED_MEMORY, updatedAt: Date.now() };
  if (!cleanKey) return;
  memoryCache.set(cleanKey, cleared);
  notifyListeners(cleanKey, cleared);
  const operation = storageQueue.then(async () => {
    const all = await readAllFromDisk();
    delete all[cleanKey];
    storeLoaded = true;
    await writeAllToDisk(all);
  });
  storageQueue = operation.catch(() => undefined);
  await operation;
}

function appendUniqueItems(
  existing: GroupMemoryItem[],
  candidates: string[],
  author: string,
  prefix: string,
): { items: GroupMemoryItem[]; added: boolean } {
  if (!candidates.length) return { items: existing, added: false };
  const seen = new Set(existing.map(item => normalizeText(item.text).toLowerCase()));
  const next = [...existing];
  let added = false;
  for (let i = 0; i < candidates.length; i += 1) {
    const clean = normalizeText(candidates[i]);
    if (!clean || clean.length < 4) continue;
    const clipped = clean.length > 180 ? `${clean.slice(0, 179)}…` : clean;
    const key = clipped.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    next.push({
      id: `${prefix}-${Date.now()}-${i}`,
      text: clipped,
      author,
      createdAt: Date.now(),
    });
    added = true;
  }
  return {
    items: added ? next.slice(-MAX_ITEMS_PER_SECTION) : existing,
    added,
  };
}

export function mergeReplyIntoGroupMemory(
  current: GroupSharedMemory,
  input: { author: string; text: string; isFinal?: boolean; userBrief?: string },
): { memory: GroupSharedMemory; changed: boolean } {
  const base = normalizeGroupSharedMemory(current);
  let changed = false;
  let nextGoal = base.goal;

  const cleanBrief = normalizeText(input.userBrief || '').replace(/[@＠][^\s]+/g, '').trim();
  if (!nextGoal && cleanBrief.replace(/\s+/g, '').length >= 6) {
    nextGoal = cleanBrief.length > 120 ? `${cleanBrief.slice(0, 119)}…` : cleanBrief;
    changed = true;
  }

  const decisionCandidates: string[] = [];
  const taskCandidates: string[] = [];
  const cleanLines = (input.text || '')
    .replace(/```[\s\S]*?```/g, '')
    .split(/\r?\n+/)
    .map(line => line.replace(/^[-*•\d.)\s]+/, '').trim())
    .filter(Boolean);

  for (const line of cleanLines) {
    const decMatch = /^(?:\[DECISION\]\s*|结论[:：]\s*|决定[:：]\s*|已确认[:：]\s*|拍板[:：]\s*)(.+)$/i.exec(line);
    if (decMatch && decMatch[1]) {
      decisionCandidates.push(decMatch[1]);
      continue;
    }
    const taskMatch = /^(?:\[TASK\]\s*|待办[:：]\s*|下一步[:：]\s*|TODO[:：]\s*|负责[:：]\s*)(.+)$/i.exec(line);
    if (taskMatch && taskMatch[1]) {
      taskCandidates.push(taskMatch[1]);
    }
  }

  if (input.isFinal && decisionCandidates.length === 0) {
    const summaryLine = cleanLines.find(line => {
      const compact = normalizeText(line);
      return compact.length >= 8 && compact.length <= 140 && !/^#{1,6}\s/.test(compact) && !/^\[?(FINAL|HANDOFF)\]?/i.test(compact);
    });
    if (summaryLine) decisionCandidates.push(summaryLine);
  }

  const decRes = appendUniqueItems(base.decisions, decisionCandidates, input.author, 'dec');
  const taskRes = appendUniqueItems(base.openTasks, taskCandidates, input.author, 'task');
  if (decRes.added || taskRes.added) changed = true;

  if (!changed) return { memory: base, changed: false };
  return {
    changed: true,
    memory: {
      ...base,
      goal: nextGoal,
      decisions: decRes.items,
      openTasks: taskRes.items,
      updatedAt: Date.now(),
    },
  };
}

export async function autoUpdateGroupMemoryFromReply(
  groupKey: string,
  input: { author: string; text: string; isFinal?: boolean; userBrief?: string },
): Promise<void> {
  const cleanKey = groupKey.trim();
  if (!cleanKey) return;
  const current = await readGroupSharedMemory(cleanKey);
  if (!current.enabled) return;
  const { memory, changed } = mergeReplyIntoGroupMemory(current, input);
  if (!changed) return;
  await writeGroupSharedMemory(cleanKey, memory);
}

export function formatGroupSharedMemoryForPrompt(memory?: GroupSharedMemory | null): string {
  if (!memory || !memory.enabled || !hasGroupSharedMemoryContent(memory)) return '';
  const sections: string[] = [];
  if (memory.goal.trim()) sections.push(`- 群目标：${memory.goal.trim()}`);
  if (memory.decisions.length > 0) {
    sections.push(`- 已确认结论：\n${memory.decisions.map(item => `  · ${item.text}${item.author ? `（${item.author}）` : ''}`).join('\n')}`);
  }
  if (memory.openTasks.length > 0) {
    sections.push(`- 进行中分工 / 待办：\n${memory.openTasks.map(item => `  · ${item.text}${item.author ? `（${item.author}）` : ''}`).join('\n')}`);
  }
  if (memory.notes.trim()) sections.push(`- 补充笔记：${memory.notes.trim()}`);
  if (!sections.length) return '';
  return `【群共享记忆（HIVE）】\n${sections.join('\n')}`;
}
