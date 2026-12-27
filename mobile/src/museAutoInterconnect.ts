import { t } from './i18n';
import { pairTwoLocalMuseAccounts, type MusePairLocalResult } from './museConnections';

/**
 * 新增 Muse 账号时自动与本机已有 Muse 账号做云端互连（增量）。
 *
 * - 首次运行只记录当前账号作为基线，不会对已有账号批量建链。
 * - 之后每发现一个新的 Muse 账号，就与所有已知账号两两配对（走 SAS 安全码比对，不一致自动中止）。
 * - 失败的账号不会标记为已处理，冷却 10 分钟后在下一次绑定刷新时重试。
 */

export type MuseAutoInterconnectAccount = { accountId: string; name: string };

export type MuseAutoInterconnectResult = {
  at: number;
  baseline?: boolean;
  newAccounts: string[];
  paired: number;
  alreadyPaired: number;
  pending: number;
  errors: string[];
};

type KV = {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
};

type PairFn = (
  a: string,
  b: string,
  opts: { labelA?: string; preset?: 'restricted' | 'collaborator' | 'trusted' },
) => Promise<MusePairLocalResult>;

const PREF_KEY = 'hermes.mobile.muse-auto-interconnect.enabled.v1';
const KNOWN_KEY = 'hermes.mobile.muse-auto-interconnect.known.v1';
const LAST_KEY = 'hermes.mobile.muse-auto-interconnect.last.v1';
const ATTEMPTS_KEY = 'hermes.mobile.muse-auto-interconnect.attempts.v1';
const RETRY_COOLDOWN_MS = 10 * 60 * 1000;
const MAX_FRESH_PER_RUN = 2;

function defaultKv(): KV {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const SecureStore = require('expo-secure-store') as {
    getItemAsync?: (k: string) => Promise<string | null>;
    setItemAsync?: (k: string, v: string) => Promise<void>;
  };
  return {
    get: async key => (await SecureStore.getItemAsync?.(key)) ?? null,
    set: async (key, value) => { await SecureStore.setItemAsync?.(key, value); },
  };
}

let kvOverride: KV | null = null;
let pairOverride: PairFn | null = null;
const kv = (): KV => kvOverride || defaultKv();
const pairFn = (): PairFn => pairOverride || ((a, b, opts) => pairTwoLocalMuseAccounts(a, b, opts));

/** Test hook: inject storage / pairing implementation. */
export function __setMuseAutoInterconnectDeps(deps: { kv?: KV | null; pair?: PairFn | null }): void {
  if ('kv' in deps) kvOverride = deps.kv ?? null;
  if ('pair' in deps) pairOverride = deps.pair ?? null;
  lastAttemptAt.clear();
  running = null;
}

const listeners = new Set<() => void>();
function notify(): void {
  for (const l of listeners) {
    try { l(); } catch { /* ignore */ }
  }
}
export function subscribeMuseAutoInterconnect(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export async function isMuseAutoInterconnectEnabled(): Promise<boolean> {
  const raw = await kv().get(PREF_KEY).catch(() => null);
  // 默认开启：只对之后新增的账号生效
  return raw !== '0';
}

export async function setMuseAutoInterconnectEnabled(enabled: boolean): Promise<void> {
  await kv().set(PREF_KEY, enabled ? '1' : '0');
  notify();
}

export async function readLastMuseAutoInterconnect(): Promise<MuseAutoInterconnectResult | null> {
  const raw = await kv().get(LAST_KEY).catch(() => null);
  if (!raw) return null;
  try { return JSON.parse(raw) as MuseAutoInterconnectResult; } catch { return null; }
}

async function readKnown(): Promise<string[] | null> {
  const raw = await kv().get(KNOWN_KEY).catch(() => null);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String) : null;
  } catch {
    return null;
  }
}

async function readAttempts(now: number): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  const raw = await kv().get(ATTEMPTS_KEY).catch(() => null);
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
          if (typeof v === 'number' && Number.isFinite(v) && now - v < RETRY_COOLDOWN_MS) {
            out[k] = v;
          }
        }
      }
    } catch { /* ignore */ }
  }
  for (const [k, v] of lastAttemptAt.entries()) {
    if (now - v < RETRY_COOLDOWN_MS && (!(k in out) || v > out[k])) {
      out[k] = v;
    }
  }
  return out;
}

async function writeAttempts(attempts: Record<string, number>, now: number): Promise<void> {
  const pruned: Record<string, number> = {};
  for (const [k, v] of Object.entries(attempts)) {
    if (typeof v === 'number' && Number.isFinite(v) && now - v < RETRY_COOLDOWN_MS) {
      pruned[k] = v;
    }
  }
  await kv().set(ATTEMPTS_KEY, JSON.stringify(pruned)).catch(() => undefined);
}

/** Persist recent attempt timestamps so crash/kill during interconnect will not retry-loop on next launch. */
export async function recordMuseAutoInterconnectAttempts(accountIds: string[], now = Date.now()): Promise<void> {
  const cleanIds = Array.from(new Set(accountIds.map(id => String(id || '').trim()).filter(Boolean)));
  if (!cleanIds.length) return;
  const attempts = await readAttempts(now);
  for (const id of cleanIds) {
    lastAttemptAt.set(id, now);
    attempts[id] = now;
  }
  await writeAttempts(attempts, now);
}

/** Mark Muse accounts as already processed by manual/UI interconnect so startup auto-interconnect skips redundant work. */
export async function markMuseAutoInterconnectKnown(accountIds: string[]): Promise<void> {
  const cleanIds = Array.from(new Set(accountIds.map(id => String(id || '').trim()).filter(Boolean)));
  if (!cleanIds.length) return;
  const existing = (await readKnown()) ?? [];
  const merged = Array.from(new Set([...existing, ...cleanIds]));
  await kv().set(KNOWN_KEY, JSON.stringify(merged)).catch(() => undefined);
}

function uniqueAccounts(accounts: MuseAutoInterconnectAccount[]): MuseAutoInterconnectAccount[] {
  const seen = new Set<string>();
  const out: MuseAutoInterconnectAccount[] = [];
  for (const acc of accounts) {
    const id = String(acc?.accountId || '').trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({ accountId: id, name: acc.name || id });
  }
  return out;
}

const lastAttemptAt = new Map<string, number>();
let running: Promise<MuseAutoInterconnectResult | null> | null = null;

export function runMuseAutoInterconnect(
  accounts: MuseAutoInterconnectAccount[],
  opts: { now?: number } = {},
): Promise<MuseAutoInterconnectResult | null> {
  if (running) return running;
  running = (async () => {
    try {
      if (!(await isMuseAutoInterconnectEnabled())) return null;
      const present = uniqueAccounts(accounts);
      const now = opts.now ?? Date.now();
      const known = await readKnown();
      if (!known) {
        await kv().set(KNOWN_KEY, JSON.stringify(present.map(a => a.accountId)));
        return { at: now, baseline: true, newAccounts: [], paired: 0, alreadyPaired: 0, pending: 0, errors: [] };
      }
      const attempts = await readAttempts(now);
      const knownSet = new Set(known);
      const fresh = present.filter(a => !knownSet.has(a.accountId))
        .filter(a => {
          const last = attempts[a.accountId] ?? lastAttemptAt.get(a.accountId);
          return last === undefined || now - last >= RETRY_COOLDOWN_MS;
        })
        .slice(0, MAX_FRESH_PER_RUN);
      if (!fresh.length) return null;

      // Persist cooldown BEFORE pairing so a mid-flight network/process interruption never retry-loops on reopen.
      for (const acc of fresh) {
        lastAttemptAt.set(acc.accountId, now);
        attempts[acc.accountId] = now;
      }
      await writeAttempts(attempts, now);

      const result: MuseAutoInterconnectResult = {
        at: now,
        newAccounts: fresh.map(a => a.name),
        paired: 0,
        alreadyPaired: 0,
        pending: 0,
        errors: [],
      };
      const established = present.filter(a => knownSet.has(a.accountId));
      const done = new Set(known.filter(id => present.some(a => a.accountId === id)));

      for (const acc of fresh) {
        lastAttemptAt.set(acc.accountId, now);
        let failed = false;
        for (const peer of established) {
          try {
            const res = await pairFn()(peer.accountId, acc.accountId, { labelA: acc.name, preset: 'trusted' });
            if (res.status === 'already_paired') result.alreadyPaired += 1;
            else if (res.status === 'paired') result.paired += 1;
            else result.pending += 1;
          } catch (err) {
            failed = true;
            result.errors.push(`${peer.name} ↔ ${acc.name}: ${err instanceof Error ? err.message : t('互联失败')}`);
          }
        }
        if (!failed) {
          done.add(acc.accountId);
          established.push(acc);
        }
      }
      await kv().set(KNOWN_KEY, JSON.stringify([...done]));
      await kv().set(LAST_KEY, JSON.stringify(result)).catch(() => undefined);
      notify();
      return result;
    } finally {
      running = null;
    }
  })();
  return running;
}

let scheduleTimer: ReturnType<typeof setTimeout> | null = null;
let pendingAccounts: MuseAutoInterconnectAccount[] = [];

/** Debounced fire-and-forget entry, called whenever native bindings are reloaded. */
export function scheduleMuseAutoInterconnect(
  bindings: Array<{ provider?: string; accountId?: string; accountName?: string; name?: string }>,
  delayMs = 4000,
): void {
  pendingAccounts = bindings
    .filter(b => b?.provider === 'muse' && b.accountId)
    .map(b => ({ accountId: String(b.accountId), name: b.name || b.accountName || String(b.accountId) }));
  if (scheduleTimer) clearTimeout(scheduleTimer);
  scheduleTimer = setTimeout(() => {
    scheduleTimer = null;
    void runMuseAutoInterconnect(pendingAccounts).catch(() => undefined);
  }, delayMs);
  (scheduleTimer as { unref?: () => void })?.unref?.();
}

export function describeMuseAutoInterconnect(result: MuseAutoInterconnectResult | null): string {
  if (!result || result.baseline || !result.newAccounts.length) return '';
  const parts: string[] = [];
  if (result.paired) parts.push(t('新配对 {0} 组', { 0: String(result.paired) }));
  if (result.alreadyPaired) parts.push(t('已互连 {0} 组', { 0: String(result.alreadyPaired) }));
  if (result.pending) parts.push(t('待确认 {0} 组', { 0: String(result.pending) }));
  if (result.errors.length) parts.push(t('失败 {0} 组', { 0: String(result.errors.length) }));
  return t('最近自动互连：{0}（{1}）', { 0: result.newAccounts.join('、'), 1: parts.join(' · ') || t('已完成检查') });
}
