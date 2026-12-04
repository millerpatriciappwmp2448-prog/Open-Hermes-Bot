import * as SecureStore from 'expo-secure-store';

export const DEPARTMENTS_KEY = 'hermes.mobile.departments';
export const COLLAPSED_SECTIONS_KEY = 'hermes.mobile.collapsed-sections';
export const LOCAL_BOT_SECTIONS_KEY = 'hermes.mobile.bot-sections';

export const DEPARTMENT_MAX_LENGTH = 40;

const DEPARTMENT_ACCENTS = [
  '#6366f1', // indigo
  '#0ea5e9', // sky
  '#10b981', // emerald
  '#f59e0b', // amber
  '#ec4899', // pink
  '#8b5cf6', // violet
  '#14b8a6', // teal
  '#f97316', // orange
] as const;

export function normalizeDepartmentName(value?: string | null): string {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim().slice(0, DEPARTMENT_MAX_LENGTH);
}

export function sameDepartmentName(left?: string | null, right?: string | null): boolean {
  const a = normalizeDepartmentName(left);
  const b = normalizeDepartmentName(right);
  return Boolean(a && b && a.toLocaleLowerCase() === b.toLocaleLowerCase());
}

export function sortDepartmentNames(names: Iterable<string>): string[] {
  const unique = new Map<string, string>();
  for (const raw of names) {
    const clean = normalizeDepartmentName(raw);
    if (!clean) continue;
    const key = clean.toLocaleLowerCase();
    if (!unique.has(key)) unique.set(key, clean);
  }
  return [...unique.values()].sort((left, right) => left.localeCompare(right));
}

export function mergeDepartmentNames(
  stored: readonly string[],
  bots: readonly { section?: string }[] = [],
): string[] {
  return sortDepartmentNames([
    ...stored,
    ...bots.map(bot => bot.section || ''),
  ]);
}

export function departmentAccent(name: string): string {
  const clean = normalizeDepartmentName(name);
  if (!clean) return DEPARTMENT_ACCENTS[0];
  let hash = 2166136261;
  for (let index = 0; index < clean.length; index += 1) {
    hash ^= clean.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return DEPARTMENT_ACCENTS[(hash >>> 0) % DEPARTMENT_ACCENTS.length];
}

export async function readStoredDepartments(): Promise<string[]> {
  const raw = await SecureStore.getItemAsync(DEPARTMENTS_KEY);
  if (!raw) return [];
  const parsed = JSON.parse(raw) as unknown;
  if (!Array.isArray(parsed)) return [];
  return sortDepartmentNames(parsed.filter((item): item is string => typeof item === 'string'));
}

export async function readDepartments(
  bots: readonly { section?: string }[] = [],
): Promise<string[]> {
  const stored = await readStoredDepartments();
  return mergeDepartmentNames(stored, bots);
}

export async function writeDepartments(names: readonly string[]): Promise<string[]> {
  const sorted = sortDepartmentNames(names);
  await SecureStore.setItemAsync(DEPARTMENTS_KEY, JSON.stringify(sorted));
  return sorted;
}

export async function registerDepartment(name?: string | null): Promise<string[]> {
  const clean = normalizeDepartmentName(name);
  if (!clean) {
    try {
      return await readStoredDepartments();
    } catch {
      return [];
    }
  }
  try {
    const existing = await readStoredDepartments();
    if (existing.some(item => sameDepartmentName(item, clean))) return existing;
    return await writeDepartments([...existing, clean]);
  } catch {
    return [clean];
  }
}

export async function readCollapsedSections(): Promise<Record<string, boolean>> {
  try {
    const raw = await SecureStore.getItemAsync(COLLAPSED_SECTIONS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed as Record<string, unknown>).filter(([, collapsed]) => collapsed === true),
    ) as Record<string, boolean>;
  } catch {
    return {};
  }
}

export async function writeCollapsedSections(state: Record<string, boolean>): Promise<void> {
  const cleaned = Object.fromEntries(
    Object.entries(state).filter(([, collapsed]) => collapsed === true),
  );
  await SecureStore.setItemAsync(COLLAPSED_SECTIONS_KEY, JSON.stringify(cleaned)).catch(() => undefined);
}

export async function migrateCollapsedSection(
  previousName: string,
  nextName: string | null,
): Promise<void> {
  const prev = normalizeDepartmentName(previousName);
  if (!prev) return;
  try {
    const current = await readCollapsedSections();
    if (!current[prev]) return;
    const next = { ...current };
    delete next[prev];
    const renamed = nextName ? normalizeDepartmentName(nextName) : '';
    if (renamed) next[renamed] = true;
    await writeCollapsedSections(next);
  } catch {
    // Non-fatal UI state cleanup.
  }
}

export async function readLocalBotSections(): Promise<Record<string, string>> {
  try {
    const raw = await SecureStore.getItemAsync(LOCAL_BOT_SECTIONS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [botId, section] of Object.entries(parsed as Record<string, unknown>)) {
      const clean = normalizeDepartmentName(typeof section === 'string' ? section : '');
      if (botId && clean) out[botId] = clean;
    }
    return out;
  } catch {
    return {};
  }
}

export async function writeLocalBotSection(botId: string, section?: string | null): Promise<void> {
  if (!botId) return;
  try {
    const current = await readLocalBotSections();
    const clean = normalizeDepartmentName(section);
    if (clean) current[botId] = clean;
    else delete current[botId];
    await SecureStore.setItemAsync(LOCAL_BOT_SECTIONS_KEY, JSON.stringify(current));
  } catch {
    // Best-effort local persistence.
  }
}
