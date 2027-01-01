import * as SecureStore from 'expo-secure-store';
import type { BloubShape } from './bloubFrames';
import { parseCueQuota } from './cueAdapter';
import { parseMuseQuota } from './museQuota';
import { isGenericNativeLabel, nativeAccountEmail, pickPreferredAccountEmail } from './nativeAccountIdentity';
import { probeMuseVoiceCallCapability, type MuseVoiceCapabilityResult } from './museVoiceCapability';
import { classifyAuthCheckResponse } from './nativeLogin';

export type NativeProvider = 'cue' | 'muse';

export type NativeQuota = {
  used?: number | null;
  remaining?: number | null;
  limit?: number | null;
  usedPercent?: number | null;
  remainingPercent?: number | null;
  weeklyRemaining?: number | null;
  purchasedRemaining?: number | null;
  label?: string;
  detail?: string;
  valueLabel?: string;
  topupLabel?: string;
};

export type NativeBinding = {
  id: string;
  provider: NativeProvider;
  accountId: string;
  agentId: string;
  sessionId?: string;
  name: string;
  section?: string;
  avatarColor?: string;
  avatarShape?: BloubShape;
  avatarStyle?: 'bloub' | 'brand' | 'muse-live';
  isPrimary?: boolean;
  description?: string;
  accountName?: string;
  accountEmail?: string;
  quota?: NativeQuota;
  crossSpace?: boolean;
};

export type NativeAccountSnapshot = {
  accountId: string;
  displayName: string;
  email?: string;
  note?: string;
  sessionStoreId?: string;
  signedOut?: boolean;
  signedInAt?: number;
  agents?: Array<{
    id: string;
    name?: string;
    displayName?: string;
    description?: string;
    isPrimary?: boolean;
    sessionId?: string;
    section?: string;
    avatarColor?: string;
    avatarShape?: BloubShape;
    avatarStyle?: 'bloub' | 'brand' | 'muse-live';
  }>;
  sessions?: Array<{ id: string; title?: string; displayName?: string; preview?: string; section?: string; isPrimary?: boolean; isThread?: boolean; pinned?: boolean; avatarColor?: string; avatarShape?: BloubShape; avatarStyle?: 'bloub' | 'brand' | 'muse-live' }>;
  quota?: NativeQuota | Record<string, any>;
  voiceCallEnabled?: boolean;
  vmType?: string;
};

export function normalizeNativeQuota(value?: NativeQuota | Record<string, any> | null): NativeQuota | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const row = value as Record<string, any>;
  const usage = row.usage && typeof row.usage === 'object' ? row.usage as Record<string, any> : {};
  const tier = row.tier && typeof row.tier === 'object' ? row.tier as Record<string, any> : undefined;
  const num = (...vals: unknown[]): number | null => {
    for (const v of vals) {
      if (typeof v === 'number' && Number.isFinite(v)) return v;
    }
    return null;
  };
  const str = (...vals: unknown[]): string | undefined => {
    for (const v of vals) {
      if (typeof v === 'string' && v.trim()) return v.trim();
    }
    return undefined;
  };
  const used = num(row.used, row.usedCredits, row.used_credits, usage.used);
  const remaining = num(row.remaining, row.remainingCredits, row.remaining_credits, row.availableCredits, row.available_credits, usage.remaining);
  const limit = num(row.limit, row.limitCredits, row.limit_credits, row.totalCredits, row.total_credits, usage.limit);
  const usedPercent = num(row.usedPercent, row.percentUsed, row.percent_used, usage.percentUsed, usage.percent_used);
  const remainingPercent = num(row.remainingPercent, row.percentRemaining, row.percent_remaining, usage.percentRemaining, usage.percent_remaining)
    ?? (usedPercent == null ? null : Math.max(0, Math.min(100, Math.round(100 - usedPercent))));
  const weeklyRemaining = num(row.weeklyRemaining, row.weeklyRemainingCredits, row.weekly_remaining_credits);
  const purchasedRemaining = num(row.purchasedRemaining, row.purchasedRemainingCredits, row.purchased_remaining_credits);
  const label = str(row.label, row.usageRowLabel, row.usage_row_label, tier?.name);
  const detail = str(row.detail, row.statusSubtitle, row.status_subtitle);
  const valueLabel = str(row.valueLabel, row.usageRowValueLabel, row.usage_row_value_label);
  const topupLabel = str(row.topupLabel, row.topupRowValueLabel, row.topup_row_value_label);
  if ([used, remaining, limit, usedPercent, remainingPercent, weeklyRemaining, purchasedRemaining].every(item => item == null) && !label && !detail && !valueLabel && !topupLabel) {
    return undefined;
  }
  return { used, remaining, limit, usedPercent, remainingPercent, weeklyRemaining, purchasedRemaining, label, detail, valueLabel, topupLabel };
}

export function nativeQuotaRemainingPercent(quota?: NativeQuota | Record<string, any> | null): number | null {
  const normalized = normalizeNativeQuota(quota);
  if (!normalized) return null;
  if (normalized.remainingPercent != null) return Math.max(0, Math.min(100, Math.round(normalized.remainingPercent)));
  if (normalized.usedPercent != null) return Math.max(0, Math.min(100, Math.round(100 - normalized.usedPercent)));
  if (normalized.remaining != null && normalized.limit != null && normalized.limit > 0) {
    return Math.max(0, Math.min(100, Math.round((normalized.remaining / normalized.limit) * 100)));
  }
  if (normalized.remaining != null && normalized.used != null && normalized.remaining + normalized.used > 0) {
    return Math.max(0, Math.min(100, Math.round((normalized.remaining / (normalized.remaining + normalized.used)) * 100)));
  }
  return null;
}

export function isNativeAccountConnected(account: Pick<NativeAccountSnapshot, 'signedOut' | 'sessionStoreId' | 'agents' | 'sessions'>): boolean {
  if (account.signedOut === true) return false;
  if (account.sessionStoreId === '') return false;
  return Boolean(account.sessionStoreId || (account.agents && account.agents.length > 0) || (account.sessions && account.sessions.length > 0));
}

export function nativeQuotaLabel(quota?: NativeQuota | Record<string, any> | null): string | undefined {
  const normalized = normalizeNativeQuota(quota);
  if (!normalized) return undefined;
  const parts: string[] = [];
  if (normalized.remaining != null) parts.push(`剩余 ${normalized.remaining}`);
  if (normalized.used != null) parts.push(`已用 ${normalized.used}`);
  if (normalized.limit != null) parts.push(`总额 ${normalized.limit}`);
  if (normalized.weeklyRemaining != null) parts.push(`周剩余 ${normalized.weeklyRemaining}`);
  if (normalized.purchasedRemaining != null) parts.push(`购买剩余 ${normalized.purchasedRemaining}`);
  if (normalized.valueLabel) {
    parts.push(normalized.valueLabel);
    if (normalized.remainingPercent != null && !/剩余|remaining/i.test(normalized.valueLabel)) {
      parts.push(`剩余 ${normalized.remainingPercent}%`);
    }
    if (normalized.usedPercent != null && !/%|已用|已使用|used/i.test(normalized.valueLabel)) {
      parts.push(`已用 ${normalized.usedPercent}%`);
    }
  } else {
    if (normalized.usedPercent != null) parts.push(`已用 ${normalized.usedPercent}%`);
    if (normalized.remainingPercent != null) parts.push(`剩余 ${normalized.remainingPercent}%`);
  }
  if (normalized.topupLabel) parts.push(normalized.topupLabel);
  if (!parts.length && normalized.label) parts.push(normalized.label);
  return parts.length ? parts.join(' · ') : normalized.detail;
}

export function preserveMuseSessionPresentation(
  sessions: NativeAccountSnapshot['sessions'],
  previous: NativeAccountSnapshot['sessions'],
): NonNullable<NativeAccountSnapshot['sessions']> {
  const previousById = new Map((previous || []).map(session => [session.id, session]));
  return (sessions || []).map(session => {
    const saved = previousById.get(session.id);
    return saved ? {
      ...session,
      displayName: saved.displayName,
      section: saved.section,
      isPrimary: session.isPrimary ?? saved.isPrimary,
      isThread: session.isThread ?? saved.isThread,
      pinned: session.pinned ?? saved.pinned,
      avatarColor: saved.avatarColor,
      avatarShape: saved.avatarShape,
      ...(saved.avatarStyle ? { avatarStyle: saved.avatarStyle } : {}),
    } : session;
  });
}

const BINDINGS_KEY = 'hermes.native.agent-bindings';
const DISMISSED_AUTO_BINDINGS_KEY = 'hermes.native.dismissed-auto-bindings';
const CROSS_SPACE_MUSE_SESSIONS_KEY = 'hermes.native.cross-space-muse-sessions';
const CUE_KEY = 'hermes.cue.account.v1';
const MUSE_KEY = 'hermes.muse.account.v1';
const CUE_ACCOUNTS_KEY = 'hermes.cue.accounts';
const MUSE_ACCOUNTS_KEY = 'hermes.muse.accounts';
const quotaRefreshes = new Map<string, Promise<boolean>>();
const quotaRefreshAt = new Map<string, number>();
const voiceCapRefreshes = new Map<string, Promise<boolean>>();
const voiceCapRefreshAt = new Map<string, number>();
let bindingMutationQueue: Promise<void> = Promise.resolve();

async function serializeBindingMutation<T>(mutation: () => Promise<T>): Promise<T> {
  const operation = bindingMutationQueue.then(mutation);
  bindingMutationQueue = operation.then(() => undefined, () => undefined);
  return operation;
}

export function nativeBindingKey(binding: Pick<NativeBinding, 'provider' | 'accountId' | 'agentId'>): string {
  if (binding.provider === 'cue' && binding.agentId) {
    return `cue:${binding.accountId}:${binding.agentId}`;
  }
  return `${binding.provider}:${binding.accountId}`;
}

export function canonicalNativeBindingId(provider: NativeProvider, accountId: string, agentId?: string): string {
  if (provider === 'cue' && agentId) return `native:cue:${accountId}:${agentId}`;
  return `native:${provider}:${accountId}`;
}

export function canonicalizeNativeBindings(bindings: readonly NativeBinding[]): NativeBinding[] {
  const canonical = new Map<string, NativeBinding>();
  for (const binding of bindings) {
    const key = nativeBindingKey(binding);
    const current = canonical.get(key);
    const primaryId = canonicalNativeBindingId(binding.provider, binding.accountId, binding.agentId);
    const accountIdOnly = `native:${binding.provider}:${binding.accountId}`;
    if (!current || (binding.id === primaryId && current.id !== primaryId) || (binding.id === accountIdOnly && current.id !== primaryId && current.id !== accountIdOnly)) {
      canonical.set(key, binding);
    }
  }
  return [...canonical.values()];
}

const inFlightJsonReads = new Map<string, Promise<unknown>>();
const SECURE_WRITE_OPTIONS = typeof (SecureStore as { AFTER_FIRST_UNLOCK?: unknown }).AFTER_FIRST_UNLOCK === 'number'
  ? { keychainAccessible: (SecureStore as { AFTER_FIRST_UNLOCK: number }).AFTER_FIRST_UNLOCK }
  : undefined;

function setSecureItem(key: string, value: string): Promise<void> {
  return SECURE_WRITE_OPTIONS
    ? SecureStore.setItemAsync(key, value, SECURE_WRITE_OPTIONS)
    : SecureStore.setItemAsync(key, value);
}

async function readJsonStrict<T>(key: string, fallback: T): Promise<{ ok: boolean; value: T }> {
  try {
    const raw = await SecureStore.getItemAsync(key);
    if (!raw) return { ok: true, value: fallback };
    return { ok: true, value: JSON.parse(raw) as T };
  } catch {
    return { ok: false, value: fallback };
  }
}

async function readNativeBindingsStrict(): Promise<{ ok: boolean; rows: NativeBinding[] }> {
  const res = await readJsonStrict<unknown[]>(BINDINGS_KEY, []);
  if (!res.ok || !Array.isArray(res.value)) return { ok: false, rows: [] };
  const rows = res.value.filter((row): row is NativeBinding => {
    if (!row || typeof row !== 'object') return false;
    const value = row as Partial<NativeBinding>;
    return !!value.id && (value.provider === 'cue' || value.provider === 'muse') && !!value.accountId && typeof value.agentId === 'string' && !!value.name;
  });
  return { ok: true, rows };
}

async function readJson<T>(key: string, fallback: T): Promise<T> {
  const existing = inFlightJsonReads.get(key);
  if (existing) {
    try {
      const value = await existing;
      return (value === undefined ? fallback : value) as T;
    } catch {
      return fallback;
    }
  }
  const task = (async (): Promise<unknown> => {
    try {
      const raw = await SecureStore.getItemAsync(key);
      if (!raw) return undefined;
      return JSON.parse(raw) as unknown;
    } catch {
      return undefined;
    }
  })().finally(() => {
    if (inFlightJsonReads.get(key) === task) {
      inFlightJsonReads.delete(key);
    }
  });
  inFlightJsonReads.set(key, task);
  const value = await task;
  return (value === undefined ? fallback : value) as T;
}

export async function readNativeBindings(): Promise<NativeBinding[]> {
  const rows = await readJson<unknown[]>(BINDINGS_KEY, []);
  return rows.filter((row): row is NativeBinding => {
    if (!row || typeof row !== 'object') return false;
    const value = row as Partial<NativeBinding>;
    return !!value.id && (value.provider === 'cue' || value.provider === 'muse') && !!value.accountId && typeof value.agentId === 'string' && !!value.name;
  });
}

export async function writeNativeBindings(rows: NativeBinding[]): Promise<void> {
  await setSecureItem(BINDINGS_KEY, JSON.stringify(rows));
}

export async function persistNativeBinding(binding: NativeBinding): Promise<NativeBinding> {
  return serializeBindingMutation(async () => {
    const strictRows = await readNativeBindingsStrict();
    if (!strictRows.ok) throw new Error('无法读取本地 Bot 绑定（设备可能处于锁定状态），已中止写入以避免覆盖。');
    const rows = strictRows.rows;
    const bindingKey = nativeBindingKey(binding);
    const existing = rows.find(row => row.id === binding.id)
      || canonicalizeNativeBindings(rows).find(row => nativeBindingKey(row) === bindingKey);
    let targetAgentId = binding.agentId;
    let targetSessionId = binding.sessionId;
    if (binding.provider === 'muse' && !hasNativeSession(binding)) {
      const { createMuseAccountSession, listMuseAccountSessions, MUSE_LAZY_SESSION_ID, museNative } = await import('./museNative');
      const existingSessions = await listMuseAccountSessions(binding.accountId)
        .then(list => list.filter(session => session.id && session.id !== binding.accountId))
        .catch(() => [] as Array<{ id: string; title: string; preview?: string }>);
      const session = existingSessions[0];
      if (session?.id) {
        targetSessionId = session.id;
        targetAgentId = session.id;
        await cacheMuseSessions(binding.accountId, existingSessions);
      } else {
        try {
          targetSessionId = await createMuseAccountSession(binding.accountId, museNative.gatewayRequest);
          targetAgentId = targetSessionId;
          await cacheMuseSessions(binding.accountId, [{ id: targetSessionId, title: 'Muse session' }]);
        } catch {
          targetSessionId = MUSE_LAZY_SESSION_ID;
          targetAgentId = MUSE_LAZY_SESSION_ID;
        }
      }
    }
    if (!hasNativeSession({ ...binding, agentId: targetAgentId, sessionId: targetSessionId })) throw new Error('该账号尚无可用的原生会话。');
    const resolvedId = existing?.id || binding.id || canonicalNativeBindingId(binding.provider, binding.accountId, targetAgentId);
    const next = existing ? {
      ...existing,
      ...binding,
      id: existing.id,
      agentId: targetAgentId,
      sessionId: targetSessionId,
    } : { ...binding, id: resolvedId, agentId: targetAgentId, sessionId: targetSessionId };
    await writeNativeBindings(existing ? rows.map(row => row.id === existing.id ? next : row) : [...rows, next]);
    await syncNativePresentation(next, true);
    return next;
  });
}

async function syncNativePresentation(binding: NativeBinding, syncMuseDisplayName = false): Promise<void> {
  const key = binding.provider === 'cue' ? CUE_ACCOUNTS_KEY : MUSE_ACCOUNTS_KEY;
  const strictAccounts = await readJsonStrict<NativeAccountSnapshot[]>(key, []);
  if (!strictAccounts.ok || !Array.isArray(strictAccounts.value)) return;
  const accounts = strictAccounts.value;
  const nextAccounts = accounts.map(account => account.accountId !== binding.accountId ? account : {
    ...account,
    ...(binding.provider === 'cue' ? {
      agents: (account.agents || []).map(agent => agent.id !== binding.agentId ? agent : {
        ...agent,
        displayName: binding.name,
        section: binding.section,
        avatarColor: binding.avatarColor,
        avatarShape: binding.avatarShape,
        avatarStyle: binding.avatarStyle,
      }),
    } : {
      sessions: (account.sessions || []).map(session => session.id !== binding.sessionId ? session : {
        ...session,
        ...(syncMuseDisplayName ? { displayName: binding.name } : {}),
        section: binding.section,
        avatarColor: binding.avatarColor,
        avatarShape: binding.avatarShape,
        avatarStyle: binding.avatarStyle,
      }),
    }),
  });
  if (nextAccounts.some((account, index) => account !== accounts[index])) {
    await setSecureItem(key, JSON.stringify(nextAccounts));
    const active = await readNativeAccount(binding.provider);
    if (active?.accountId === binding.accountId) {
      const updatedActive = nextAccounts.find(account => account.accountId === binding.accountId);
      if (updatedActive) {
        await setSecureItem(binding.provider === 'cue' ? CUE_KEY : MUSE_KEY, JSON.stringify(updatedActive));
      }
    }
  }
}

export async function removeNativeBinding(bindingId: string): Promise<NativeBinding[]> {
  return serializeBindingMutation(async () => {
    const strictExisting = await readNativeBindingsStrict();
    if (!strictExisting.ok) throw new Error('无法读取本地 Bot 绑定（设备可能处于锁定状态），已中止写入以避免覆盖。');
    const existing = strictExisting.rows;
    const removed = existing.find(binding => binding.id === bindingId);
    const rows = existing.filter(binding => binding.id !== bindingId);
    await writeNativeBindings(rows);
    if (removed) {
      const strictDismissed = await readJsonStrict<string[]>(DISMISSED_AUTO_BINDINGS_KEY, []);
      if (strictDismissed.ok && Array.isArray(strictDismissed.value)) {
        const dismissed = strictDismissed.value;
        const key = nativeBindingKey(removed);
        if (!dismissed.includes(key)) {
          await setSecureItem(DISMISSED_AUTO_BINDINGS_KEY, JSON.stringify([...dismissed, key])).catch(() => undefined);
        }
      }
    }
    return rows;
  });
}

const CUE_BOT_COLORS = ['#2563eb', '#8b5cf6', '#10b981', '#f97316', '#ec4899', '#0ea5e9'] as const;
const CUE_BOT_SHAPES: readonly BloubShape[] = ['cercle', 'capsule', 'goutte', 'squircle', 'nuage', 'hexagone'];

export async function ensureNativeBindingsForAccount(
  provider: NativeProvider,
  account: NativeAccountSnapshot,
  options: { force?: boolean } = {},
): Promise<NativeBinding[]> {
  if (!account?.accountId) return [];
  const allTargets = nativeAccountTargets(provider, account);
  let targetsToEnsure = provider === 'cue' ? allTargets : allTargets.slice(0, 1);
  if (provider === 'muse' && !targetsToEnsure.length && isNativeAccountConnected(account)) {
    targetsToEnsure = [{ id: 'muse:auto', name: account.displayName || 'Meta Muse', sessionId: 'muse:auto' }];
  }
  if (!targetsToEnsure.length) return [];
  return serializeBindingMutation(async () => {
    const strictDismissed = await readJsonStrict<string[]>(DISMISSED_AUTO_BINDINGS_KEY, []);
    const strictRows = await readNativeBindingsStrict();
    if (!strictDismissed.ok || !strictRows.ok) return [];
    let dismissed = Array.isArray(strictDismissed.value) ? strictDismissed.value : [];
    let dismissedChanged = false;
    let rows = strictRows.rows;
    let rowsChanged = false;
    const rawQuota = account.quota && typeof account.quota === 'object' ? account.quota as Record<string, any> : undefined;
    const normalizedQuota: NativeQuota | undefined = rawQuota ? {
      used: typeof rawQuota.used === 'number' ? rawQuota.used : typeof rawQuota.usedCredits === 'number' ? rawQuota.usedCredits : rawQuota.used_credits,
      remaining: typeof rawQuota.remaining === 'number' ? rawQuota.remaining : typeof rawQuota.remainingCredits === 'number' ? rawQuota.remainingCredits : rawQuota.remaining_credits,
      limit: typeof rawQuota.limit === 'number' ? rawQuota.limit : typeof rawQuota.limitCredits === 'number' ? rawQuota.limitCredits : rawQuota.limit_credits,
      usedPercent: typeof rawQuota.usedPercent === 'number' ? rawQuota.usedPercent : typeof rawQuota.percentUsed === 'number' ? rawQuota.percentUsed : rawQuota.usage?.percentUsed,
      remainingPercent: typeof rawQuota.remainingPercent === 'number' ? rawQuota.remainingPercent : typeof rawQuota.percentRemaining === 'number' ? rawQuota.percentRemaining : rawQuota.usage?.percentRemaining,
      weeklyRemaining: typeof rawQuota.weeklyRemainingCredits === 'number' ? rawQuota.weeklyRemainingCredits : rawQuota.weekly_remaining_credits,
      purchasedRemaining: typeof rawQuota.purchasedRemainingCredits === 'number' ? rawQuota.purchasedRemainingCredits : rawQuota.purchased_remaining_credits,
      label: rawQuota.usageRowLabel ?? rawQuota.label,
      detail: rawQuota.statusSubtitle ?? rawQuota.detail,
      valueLabel: rawQuota.usageRowValueLabel ?? rawQuota.valueLabel,
      topupLabel: rawQuota.topupRowValueLabel ?? rawQuota.topupLabel,
    } : undefined;

    const ensured: NativeBinding[] = [];
    for (const [index, target] of targetsToEnsure.entries()) {
      if (!target.sessionId) continue;
      const key = nativeBindingKey({ provider, accountId: account.accountId, agentId: target.id });
      const accountKey = `${provider}:${account.accountId}`;
      if (options.force) {
        if (dismissed.includes(key) || dismissed.includes(accountKey)) {
          dismissed = dismissed.filter(item => item !== key && item !== accountKey);
          dismissedChanged = true;
        }
      } else if (dismissed.includes(key) || (provider === 'muse' && dismissed.includes(accountKey))) {
        continue;
      }

      const existing = provider === 'cue'
        ? rows.find(row => row.provider === 'cue' && row.accountId === account.accountId && row.agentId === target.id)
        : canonicalizeNativeBindings(rows).find(row => row.provider === 'muse' && row.accountId === account.accountId);

      if (existing) {
        const upgradeMuseLazy = provider === 'muse' && existing.sessionId === 'muse:auto' && target.sessionId && target.sessionId !== 'muse:auto';
        const next: NativeBinding = {
          ...existing,
          ...(hasNativeSession(existing) && !upgradeMuseLazy ? {} : { agentId: target.id, sessionId: target.sessionId }),
          ...(provider === 'cue' && target.sessionId ? { sessionId: target.sessionId } : {}),
          ...(provider === 'cue' && target.isPrimary !== undefined ? { isPrimary: target.isPrimary } : {}),
          ...(provider === 'cue' && target.description ? { description: target.description } : {}),
          ...(target.avatarStyle && !existing.avatarStyle ? { avatarStyle: target.avatarStyle } : {}),
          ...(account.displayName ? { accountName: account.displayName } : {}),
          ...(account.email ? { accountEmail: account.email } : {}),
          ...(normalizedQuota ? { quota: { ...existing.quota, ...normalizedQuota } } : {}),
        };
        rows = rows.map(row => row.id === existing.id ? next : row);
        rowsChanged = true;
        ensured.push(next);
        continue;
      }

      const preferredName =
        provider === 'cue'
          ? (target.name && target.name !== 'Cue Agent' ? target.name : (account.displayName && account.displayName !== 'Cue' ? account.displayName : 'Cue (Manus)'))
          : (account.displayName && account.displayName !== 'Muse' ? account.displayName : 'Meta Muse');
      const created: NativeBinding = {
        id: canonicalNativeBindingId(provider, account.accountId, provider === 'cue' ? target.id : undefined),
        provider,
        accountId: account.accountId,
        agentId: target.id,
        sessionId: target.sessionId,
        name: preferredName,
        ...(provider === 'cue' && target.isPrimary !== undefined ? { isPrimary: target.isPrimary } : {}),
        ...(provider === 'cue' && target.description ? { description: target.description } : {}),
        accountName: account.displayName || undefined,
        accountEmail: account.email || undefined,
        avatarColor: target.avatarColor || (provider === 'cue' ? CUE_BOT_COLORS[index % CUE_BOT_COLORS.length] : '#1d4ed8'),
        avatarShape: target.avatarShape || (provider === 'cue' ? CUE_BOT_SHAPES[index % CUE_BOT_SHAPES.length] : 'cercle'),
        ...(target.avatarStyle ? { avatarStyle: target.avatarStyle } : {}),
        quota: normalizedQuota,
        crossSpace: true,
      };
      rows = [...rows, created];
      rowsChanged = true;
      ensured.push(created);
    }

    if (dismissedChanged) {
      await setSecureItem(DISMISSED_AUTO_BINDINGS_KEY, JSON.stringify(dismissed)).catch(() => undefined);
    }
    if (rowsChanged) {
      await writeNativeBindings(rows);
    }
    return ensured;
  });
}

export async function ensureNativeBindingForAccount(
  provider: NativeProvider,
  account: NativeAccountSnapshot,
  options: { force?: boolean } = {},
): Promise<NativeBinding | null> {
  const ensured = await ensureNativeBindingsForAccount(provider, account, options);
  return ensured[0] || null;
}

export async function autoEnsureBindingsForConnectedAccounts(): Promise<void> {
  const [cueActive, museActive, cueRegistry, museRegistry] = await Promise.all([
    readNativeAccount('cue'),
    readNativeAccount('muse'),
    readJson<NativeAccountSnapshot[]>(CUE_ACCOUNTS_KEY, []),
    readJson<NativeAccountSnapshot[]>(MUSE_ACCOUNTS_KEY, []),
  ]);
  const seen = new Set<string>();
  const pairs: Array<[NativeProvider, NativeAccountSnapshot]> = [];
  for (const account of [...cueRegistry, ...(cueActive ? [cueActive] : [])]) {
    if (!account?.accountId || seen.has(`cue:${account.accountId}`)) continue;
    seen.add(`cue:${account.accountId}`);
    if (isNativeAccountConnected(account)) pairs.push(['cue', account]);
  }
  for (const account of [...museRegistry, ...(museActive ? [museActive] : [])]) {
    if (!account?.accountId || seen.has(`muse:${account.accountId}`)) continue;
    seen.add(`muse:${account.accountId}`);
    if (isNativeAccountConnected(account)) pairs.push(['muse', account]);
  }
  for (const [provider, account] of pairs) {
    await ensureNativeBindingForAccount(provider, account, { force: false }).catch(() => undefined);
  }
}

async function cacheMuseSessions(accountId: string, discovered: NonNullable<NativeAccountSnapshot['sessions']>) {
  const [active, strictAccounts] = await Promise.all([readNativeAccount('muse'), readJsonStrict<NativeAccountSnapshot[]>(MUSE_ACCOUNTS_KEY, [])]);
  if (!strictAccounts.ok || !Array.isArray(strictAccounts.value)) return;
  const accounts = strictAccounts.value;
  const saved = accounts.find(row => row.accountId === accountId) || (active?.accountId === accountId ? active : null);
  if (!saved) return;
  const additions = preserveMuseSessionPresentation(discovered, saved.sessions);
  const merged = [...additions, ...(saved.sessions || []).filter(row => !additions.some(session => session.id === row.id))];
  const isMainSession = (row: NonNullable<NativeAccountSnapshot['sessions']>[number]) =>
    row.isPrimary === true || row.isThread === false;
  const sessions = [
    ...merged.filter(isMainSession),
    ...merged.filter(row => !isMainSession(row) && row.pinned === true),
    ...merged.filter(row => !isMainSession(row) && row.pinned !== true),
  ];
  const next = { ...saved, sessions };
  await setSecureItem(MUSE_ACCOUNTS_KEY, JSON.stringify([...accounts.filter(row => row.accountId !== accountId), next]));
  if (active?.accountId === accountId) await setSecureItem(MUSE_KEY, JSON.stringify(next));
}

export async function updateNativeBindingTarget(bindingId: string, targetId: string): Promise<NativeBinding | null> {
  return serializeBindingMutation(async () => {
    const strictRows = await readNativeBindingsStrict();
    if (!strictRows.ok) return null;
    const rows = strictRows.rows;
    const binding = rows.find(row => row.id === bindingId);
    if (!binding) return null;
    const account = await readNativeAccount(binding.provider);
    const key = binding.provider === 'cue' ? CUE_ACCOUNTS_KEY : MUSE_ACCOUNTS_KEY;
    const registry = await readJson<NativeAccountSnapshot[]>(key, []);
    const snapshot = registry.find(row => row.accountId === binding.accountId) || (account?.accountId === binding.accountId ? account : null);
    if (!snapshot) return null;
    const target = binding.provider === 'cue'
      ? snapshot.agents?.find(row => row.id === targetId && row.sessionId)
      : snapshot.sessions?.find(row => row.id === targetId);
    if (!target) return null;
    const targetSessionId = 'sessionId' in target ? target.sessionId : target.id;
    if (!targetSessionId) return null;
    const next: NativeBinding = {
      ...binding,
      agentId: target.id,
      sessionId: targetSessionId,
    };
    await writeNativeBindings(rows.map(row => row.id === bindingId ? next : row));
    await syncNativePresentation(next);
    return next;
  });
}

export async function createMuseBindingSession(bindingId: string): Promise<NativeBinding | null> {
  return serializeBindingMutation(async () => {
    const strictRows = await readNativeBindingsStrict();
    if (!strictRows.ok) return null;
    const rows = strictRows.rows;
    const binding = rows.find(row => row.id === bindingId && row.provider === 'muse');
    if (!binding) return null;
    const { createMuseAccountSession, isMuseLazySessionId, MUSE_LAZY_SESSION_ID, museNative } = await import('./museNative');
    const sessionId = await createMuseAccountSession(binding.accountId, museNative.gatewayRequest).catch(() => MUSE_LAZY_SESSION_ID);
    if (!isMuseLazySessionId(sessionId)) {
      const [active, accounts] = await Promise.all([readNativeAccount('muse'), readJson<NativeAccountSnapshot[]>(MUSE_ACCOUNTS_KEY, [])]);
      const saved = accounts.find(row => row.accountId === binding.accountId) || (active?.accountId === binding.accountId ? active : null);
      const hasExisting = Boolean(saved?.sessions?.some(row => row.id && row.id !== binding.accountId && row.id !== sessionId));
      await cacheMuseSessions(binding.accountId, [{
        id: sessionId,
        title: 'Muse session',
        ...(hasExisting ? { isThread: true, isPrimary: false } : { isThread: false, isPrimary: true }),
      }]);
    }
    const nextBinding = { ...binding, agentId: sessionId, sessionId };
    await writeNativeBindings(rows.map(row => row.id === bindingId ? nextBinding : row));
    await syncNativePresentation(nextBinding);
    return nextBinding;
  });
}

export async function deleteMuseBindingSession(bindingId: string, sessionId: string): Promise<NativeBinding | null> {
  const cleanId = sessionId.trim();
  if (!cleanId) return null;
  return serializeBindingMutation(async () => {
    const strictRows = await readNativeBindingsStrict();
    if (!strictRows.ok) return null;
    const rows = strictRows.rows;
    const binding = rows.find(row => row.id === bindingId && row.provider === 'muse');
    if (!binding) return null;
    const { deleteMuseAccountSession, MUSE_LAZY_SESSION_ID, museNative } = await import('./museNative');
    await deleteMuseAccountSession(binding.accountId, cleanId, museNative.gatewayRequest);
    const [active, strictAccounts] = await Promise.all([readNativeAccount('muse'), readJsonStrict<NativeAccountSnapshot[]>(MUSE_ACCOUNTS_KEY, [])]);
    if (!strictAccounts.ok || !Array.isArray(strictAccounts.value)) return binding;
    const accounts = strictAccounts.value;
    const saved = accounts.find(row => row.accountId === binding.accountId) || (active?.accountId === binding.accountId ? active : null);
    let remainingSessions: NonNullable<NativeAccountSnapshot['sessions']> = [];
    if (saved) {
      remainingSessions = (saved.sessions || []).filter(row => row.id !== cleanId);
      const nextSaved = { ...saved, sessions: remainingSessions };
      await setSecureItem(MUSE_ACCOUNTS_KEY, JSON.stringify([...accounts.filter(row => row.accountId !== binding.accountId), nextSaved]));
      if (active?.accountId === binding.accountId) await setSecureItem(MUSE_KEY, JSON.stringify(nextSaved));
    }
    if (binding.sessionId !== cleanId && binding.agentId !== cleanId) {
      return binding;
    }
    const fallbackId = remainingSessions.find(row => row.isPrimary === true || row.isThread === false)?.id
      || remainingSessions[0]?.id
      || MUSE_LAZY_SESSION_ID;
    const nextBinding: NativeBinding = { ...binding, agentId: fallbackId, sessionId: fallbackId };
    await writeNativeBindings(rows.map(row => row.id === bindingId ? nextBinding : row));
    await syncNativePresentation(nextBinding);
    return nextBinding;
  });
}

export async function refreshMuseAccountTargets(accountId: string): Promise<void> {
  const { listMuseAccountSessions } = await import('./museNative');
  const sessions = await listMuseAccountSessions(accountId);
  await serializeBindingMutation(() => cacheMuseSessions(accountId, sessions));
}

export async function cacheMuseAccountSession(accountId: string, session: NonNullable<NativeAccountSnapshot['sessions']>[number]): Promise<void> {
  if (!session.id || session.id === accountId) throw new Error('Muse 没有返回有效会话 ID。');
  await serializeBindingMutation(() => cacheMuseSessions(accountId, [session]));
}

export async function attachMuseBindingSession(bindingId: string, sessionId: string, title = 'Muse session'): Promise<NativeBinding | null> {
  const trimmed = sessionId.trim();
  if (!trimmed || trimmed === 'muse:auto') return null;
  return serializeBindingMutation(async () => {
    const strictRows = await readNativeBindingsStrict();
    if (!strictRows.ok) return null;
    const rows = strictRows.rows;
    const binding = rows.find(row => row.id === bindingId && row.provider === 'muse');
    if (!binding || trimmed === binding.accountId) return null;
    await cacheMuseSessions(binding.accountId, [{ id: trimmed, title }]);
    const next: NativeBinding = { ...binding, agentId: trimmed, sessionId: trimmed };
    await writeNativeBindings(rows.map(row => row.id === bindingId ? next : row));
    await syncNativePresentation(next);
    return next;
  });
}

export function nativeAccountTargets(provider: NativeProvider, account: NativeAccountSnapshot): Array<{ id: string; name: string; sessionId: string; description?: string; isPrimary?: boolean; pinned?: boolean; avatarColor?: string; avatarShape?: BloubShape; avatarStyle?: 'bloub' | 'brand' | 'muse-live' }> {
  if (provider === 'cue') {
    const raw = (account.agents || []).flatMap(row => row.id && row.sessionId ? [{
      id: row.id,
      name: row.displayName || row.name || 'Cue Agent',
      sessionId: row.sessionId,
      description: row.description,
      isPrimary: row.isPrimary,
      avatarColor: row.avatarColor,
      avatarShape: row.avatarShape,
      avatarStyle: row.avatarStyle,
    }] : []);
    if (!raw.length) return raw;
    const hasMarkedPrimary = raw.some(item => item.isPrimary);
    const normalized = raw.map((item, idx) => ({
      ...item,
      isPrimary: hasMarkedPrimary ? Boolean(item.isPrimary) : idx === 0,
    }));
    return [
      ...normalized.filter(item => item.isPrimary),
      ...normalized.filter(item => !item.isPrimary),
    ];
  }
  const raw = (account.sessions || []).flatMap(row => row.id && row.id !== account.accountId ? [{
    id: row.id,
    name: row.title || row.displayName || 'Muse session',
    sessionId: row.id,
    isPrimary: row.isPrimary,
    isThread: row.isThread,
    pinned: row.pinned,
    avatarColor: row.avatarColor,
    avatarShape: row.avatarShape,
    avatarStyle: row.avatarStyle,
  }] : []);
  if (!raw.length) return raw;
  const primaryIdx = (() => {
    const explicit = raw.findIndex(item => item.isPrimary === true);
    if (explicit >= 0) return explicit;
    const nonThread = raw.findIndex(item => item.isThread === false);
    if (nonThread >= 0) return nonThread;
    const unknownThread = raw.findIndex(item => item.isThread !== true);
    return unknownThread >= 0 ? unknownThread : 0;
  })();
  const normalized = raw.map((item, idx) => ({
    id: item.id,
    name: item.name,
    sessionId: item.sessionId,
    isPrimary: item.isPrimary === true || idx === primaryIdx,
    ...(item.pinned ? { pinned: true } : {}),
    avatarColor: item.avatarColor,
    avatarShape: item.avatarShape,
    avatarStyle: item.avatarStyle,
  }));
  return [
    ...normalized.filter(item => item.isPrimary),
    ...normalized.filter(item => !item.isPrimary && item.pinned),
    ...normalized.filter(item => !item.isPrimary && !item.pinned),
  ];
}

export function hasNativeSession(binding: NativeBinding): boolean {
  return Boolean(binding.agentId && binding.sessionId && (binding.provider !== 'muse' || binding.sessionId !== binding.accountId));
}

export async function readNativeGroupCandidates(): Promise<NativeBinding[]> {
  const [bindings, cueActive, museActive, cueRegistry, museRegistry] = await Promise.all([
    readNativeBindings(),
    readNativeAccount('cue'),
    readNativeAccount('muse'),
    readJson<NativeAccountSnapshot[]>(CUE_ACCOUNTS_KEY, []),
    readJson<NativeAccountSnapshot[]>(MUSE_ACCOUNTS_KEY, []),
  ]);
  const accounts = new Map<string, NativeAccountSnapshot>();
  for (const account of [...(cueActive ? [cueActive] : []), ...cueRegistry, ...(museActive ? [museActive] : []), ...museRegistry]) {
    if (account?.accountId) accounts.set(account.accountId, account);
  }
  return canonicalizeNativeBindings(bindings).filter(hasNativeSession).map(binding => {
    const account = accounts.get(binding.accountId);
    return account ? { ...binding, accountName: account.displayName || binding.accountName, quota: binding.quota || account.quota as NativeQuota | undefined } : binding;
  });
}

export async function ensureNativeAccountSession(provider: NativeProvider, accountId: string): Promise<NativeBinding> {
  return serializeBindingMutation(async () => {
    const strictRows = await readNativeBindingsStrict();
    if (!strictRows.ok) throw new Error('无法读取本地 Bot 绑定（设备可能处于锁定状态）。');
    const rows = strictRows.rows;
    const binding = canonicalizeNativeBindings(rows).find(row => row.provider === provider && row.accountId === accountId);
    if (!binding) throw new Error('该账号尚未创建 Bot。');
    if (hasNativeSession(binding) && (provider !== 'muse' || binding.sessionId !== 'muse:auto')) return binding;
    if (provider !== 'muse') throw new Error('Cue 账号尚无可用的原生 Agent 会话。');
    const { createMuseAccountSession, listMuseAccountSessions, museNative } = await import('./museNative');
    const existingSessions = (await listMuseAccountSessions(accountId)).filter(session => session.id && session.id !== accountId);
    const sessionId = existingSessions[0]?.id || await createMuseAccountSession(accountId, museNative.gatewayRequest);
    if (!sessionId || sessionId === accountId) throw new Error('Muse 没有返回有效会话 ID。');
    const sessions = existingSessions.some(session => session.id === sessionId) ? existingSessions : [{ id: sessionId, title: 'Muse session' }, ...existingSessions];
    await cacheMuseSessions(accountId, sessions);
    const next = { ...binding, agentId: sessionId, sessionId };
    await writeNativeBindings(rows.map(row => row.id === binding.id ? next : row));
    await syncNativePresentation(next);
    return next;
  });
}

export async function readNativeAccountTargets(provider: NativeProvider, accountId: string): Promise<ReturnType<typeof nativeAccountTargets>> {
  const active = await readNativeAccount(provider);
  const registry = await readJson<NativeAccountSnapshot[]>(provider === 'cue' ? CUE_ACCOUNTS_KEY : MUSE_ACCOUNTS_KEY, []);
  const account = registry.find(row => row.accountId === accountId) || (active?.accountId === accountId ? active : null);
  return account ? nativeAccountTargets(provider, account) : [];
}

export async function updateNativeBindingsForAccount(
  provider: NativeProvider,
  accountId: string,
  patch: { accountName?: string; accountEmail?: string; quota?: NativeQuota | Record<string, any>; sessions?: NativeAccountSnapshot['sessions']; agents?: NativeAccountSnapshot['agents'] },
): Promise<void> {
  return serializeBindingMutation(async () => {
  const strictRows = await readNativeBindingsStrict();
  if (!strictRows.ok) return;
  const rows = strictRows.rows;
  const agents = new Map((patch.agents || []).map(agent => [agent.id, agent]));
  const rawQuota = patch.quota && typeof patch.quota === 'object' ? patch.quota as Record<string, any> : undefined;
  const quota: NativeQuota | undefined = normalizeNativeQuota(rawQuota);
  const firstValidMuseSession = provider === 'muse'
    ? (patch.sessions || []).find(session => session.id && session.id !== accountId && session.id !== 'muse:auto')
    : undefined;
  const next = rows.map(binding => {
    if (binding.provider !== provider || binding.accountId !== accountId) return binding;
    const agent = agents.get(binding.agentId);
    const upgradeLazyMuse = provider === 'muse' && binding.sessionId === 'muse:auto' && firstValidMuseSession?.id;
    const mergedQuota = quota ? {
      used: quota.used ?? binding.quota?.used,
      remaining: quota.remaining ?? binding.quota?.remaining,
      limit: quota.limit ?? binding.quota?.limit,
      usedPercent: quota.usedPercent ?? binding.quota?.usedPercent,
      remainingPercent: quota.remainingPercent ?? binding.quota?.remainingPercent,
      weeklyRemaining: quota.weeklyRemaining ?? binding.quota?.weeklyRemaining,
      purchasedRemaining: quota.purchasedRemaining ?? binding.quota?.purchasedRemaining,
      label: quota.label ?? binding.quota?.label,
      detail: quota.detail ?? binding.quota?.detail,
      valueLabel: quota.valueLabel ?? binding.quota?.valueLabel,
      topupLabel: quota.topupLabel ?? binding.quota?.topupLabel,
    } : undefined;
    return {
      ...binding,
      ...(upgradeLazyMuse ? { agentId: firstValidMuseSession.id, sessionId: firstValidMuseSession.id } : {}),
      ...(agent?.sessionId ? { sessionId: agent.sessionId } : {}),
      ...(agent && agent.isPrimary !== undefined ? { isPrimary: agent.isPrimary } : {}),
      ...(agent?.description ? { description: agent.description } : {}),
      ...(patch.accountName ? { accountName: patch.accountName } : {}),
      ...(patch.accountEmail ? { accountEmail: patch.accountEmail } : {}),
      ...(mergedQuota ? { quota: mergedQuota } : {}),
    };
  });
  await writeNativeBindings(next);
  });
}

export async function updateNativeAgentPresentation(
  provider: NativeProvider,
  accountId: string,
  agentId: string,
  patch: Partial<Pick<NativeBinding, 'name' | 'section' | 'avatarColor' | 'avatarShape' | 'avatarStyle'>>,
): Promise<NativeBinding | null> {
  return serializeBindingMutation(async () => {
  const strictRows = await readNativeBindingsStrict();
  if (!strictRows.ok) return null;
  const rows = strictRows.rows;
  const existing = rows.filter(row => row.provider === provider && row.accountId === accountId);
  const canonical = (provider === 'cue' ? existing.find(row => row.agentId === agentId) : undefined)
    || existing.find(row => row.id === canonicalNativeBindingId(provider, accountId, provider === 'cue' ? agentId : undefined))
    || existing.find(row => row.id === `native:${provider}:${accountId}`)
    || existing[0];
  const nextBinding = canonical ? { ...canonical, ...patch } : null;
  if (nextBinding) await writeNativeBindings(rows.map(row => row.id === canonical!.id ? nextBinding : row));

  const key = provider === 'cue' ? CUE_ACCOUNTS_KEY : MUSE_ACCOUNTS_KEY;
  const strictAccounts = await readJsonStrict<NativeAccountSnapshot[]>(key, []);
  if (!strictAccounts.ok || !Array.isArray(strictAccounts.value)) return nextBinding;
  const accounts = strictAccounts.value;
  const nextAccounts = accounts.map(account => account.accountId !== accountId ? account : {
    ...account,
    ...(provider === 'cue' ? {
      agents: (account.agents || []).map(agent => agent.id !== agentId ? agent : {
        ...agent,
        ...(patch.name !== undefined ? { displayName: patch.name } : {}),
        ...(patch.section !== undefined ? { section: patch.section } : {}),
        ...(patch.avatarColor !== undefined ? { avatarColor: patch.avatarColor } : {}),
        ...(patch.avatarShape !== undefined ? { avatarShape: patch.avatarShape } : {}),
        ...(patch.avatarStyle !== undefined ? { avatarStyle: patch.avatarStyle } : {}),
      }),
    } : {
      sessions: (account.sessions || []).map(session => session.id !== agentId ? session : {
        ...session,
        ...(patch.name !== undefined ? { displayName: patch.name } : {}),
        ...(patch.section !== undefined ? { section: patch.section } : {}),
        ...(patch.avatarColor !== undefined ? { avatarColor: patch.avatarColor } : {}),
        ...(patch.avatarShape !== undefined ? { avatarShape: patch.avatarShape } : {}),
        ...(patch.avatarStyle !== undefined ? { avatarStyle: patch.avatarStyle } : {}),
      }),
    }),
  });
  await setSecureItem(key, JSON.stringify(nextAccounts));
  return nextBinding;
  });
}

export async function updateNativeBotPresentation(
  bindingId: string,
  patch: Partial<Pick<NativeBinding, 'name' | 'section' | 'avatarColor' | 'avatarShape' | 'avatarStyle'>>,
): Promise<NativeBinding | null> {
  return serializeBindingMutation(async () => {
    const strictRows = await readNativeBindingsStrict();
    if (!strictRows.ok) return null;
    const rows = strictRows.rows;
    const binding = rows.find(row => row.id === bindingId);
    if (!binding) return null;
    const next = { ...binding, ...patch };
    await writeNativeBindings(rows.map(row => row.id === bindingId ? next : row));
    const key = binding.provider === 'cue' ? CUE_ACCOUNTS_KEY : MUSE_ACCOUNTS_KEY;
    const activeKey = binding.provider === 'cue' ? CUE_KEY : MUSE_KEY;
    const strictAccounts = await readJsonStrict<NativeAccountSnapshot[]>(key, []);
    if (!strictAccounts.ok || !Array.isArray(strictAccounts.value)) return next;
    const accounts = strictAccounts.value;
    const updateTargets = (account: NativeAccountSnapshot) => binding.provider === 'cue'
      ? { ...account, agents: (account.agents || []).map(agent => agent.id !== binding.agentId ? agent : {
          ...agent,
          ...(patch.name !== undefined ? { displayName: patch.name } : {}),
          ...(patch.section !== undefined ? { section: patch.section } : {}),
          ...(patch.avatarColor !== undefined ? { avatarColor: patch.avatarColor } : {}),
          ...(patch.avatarShape !== undefined ? { avatarShape: patch.avatarShape } : {}),
          ...(patch.avatarStyle !== undefined ? { avatarStyle: patch.avatarStyle } : {}),
        }) }
      : { ...account, sessions: (account.sessions || []).map(session => session.id !== binding.sessionId ? session : {
          ...session,
          ...(patch.section !== undefined ? { section: patch.section } : {}),
          ...(patch.avatarColor !== undefined ? { avatarColor: patch.avatarColor } : {}),
          ...(patch.avatarShape !== undefined ? { avatarShape: patch.avatarShape } : {}),
          ...(patch.avatarStyle !== undefined ? { avatarStyle: patch.avatarStyle } : {}),
        }) };
    const nextAccounts = accounts.map(account => account.accountId === binding.accountId ? updateTargets(account) : account);
    await setSecureItem(key, JSON.stringify(nextAccounts));
    const active = await readJsonStrict<NativeAccountSnapshot | null>(activeKey, null);
    if (active.ok && active.value?.accountId === binding.accountId) await setSecureItem(activeKey, JSON.stringify(updateTargets(active.value)));
    return next;
  });
}

export async function updateNativeBindingPresentation(
  bindingId: string,
  patch: Pick<NativeBinding, 'name' | 'section' | 'avatarColor' | 'avatarShape' | 'avatarStyle'>,
): Promise<NativeBinding | null> {
  return serializeBindingMutation(async () => {
    const strictRows = await readNativeBindingsStrict();
    if (!strictRows.ok) return null;
    const rows = strictRows.rows;
    const binding = rows.find(row => row.id === bindingId);
    if (!binding) return null;
    const next = { ...binding, ...patch };
    await writeNativeBindings(rows.map(row => row.id === bindingId ? next : row));
    return next;
  });
}

export async function updateNativeBindingPresentations(
  patches: Array<{ bindingId: string; presentation: Pick<NativeBinding, 'name' | 'section' | 'avatarColor' | 'avatarShape' | 'avatarStyle'> }>,
): Promise<void> {
  return serializeBindingMutation(async () => {
    const pending = new Map(patches.map(row => [row.bindingId, row.presentation]));
    const strictRows = await readNativeBindingsStrict();
    if (!strictRows.ok) return;
    const rows = strictRows.rows;
    let changed = false;
    const next = rows.map(binding => {
      const presentation = pending.get(binding.id);
      if (!presentation) return binding;
      changed = true;
      return { ...binding, ...presentation };
    });
    if (changed) await writeNativeBindings(next);
  });
}

export async function readNativeAccount(provider: NativeProvider): Promise<NativeAccountSnapshot | null> {
  const value = await readJson<NativeAccountSnapshot | null>(provider === 'cue' ? CUE_KEY : MUSE_KEY, null);
  return value?.accountId ? value : null;
}

export async function persistNativeAccountQuota(
  provider: NativeProvider,
  accountId: string,
  quota: NativeQuota | Record<string, any>,
): Promise<void> {
  const accountKey = provider === 'cue' ? CUE_ACCOUNTS_KEY : MUSE_ACCOUNTS_KEY;
  const activeKey = provider === 'cue' ? CUE_KEY : MUSE_KEY;
  await serializeBindingMutation(async () => {
    const strictAccounts = await readJsonStrict<NativeAccountSnapshot[]>(accountKey, []);
    if (!strictAccounts.ok || !Array.isArray(strictAccounts.value)) return;
    const latestAccounts = strictAccounts.value;
    const existing = latestAccounts.find(account => account.accountId === accountId);
    if (existing) {
      const nextAccount = { ...existing, quota };
      const nextAccounts = [...latestAccounts.filter(account => account.accountId !== accountId), nextAccount];
      await setSecureItem(accountKey, JSON.stringify(nextAccounts));
    }
    const active = await readJsonStrict<NativeAccountSnapshot | null>(activeKey, null);
    if (active.ok && active.value?.accountId === accountId) {
      await setSecureItem(activeKey, JSON.stringify({ ...active.value, quota }));
    }
  });
  await updateNativeBindingsForAccount(provider, accountId, { quota });
}

export async function refreshNativeAccountQuota(provider: NativeProvider, accountId: string, opts: { force?: boolean } = {}): Promise<boolean> {
  const key = `${provider}:${accountId}`;
  const inFlight = quotaRefreshes.get(key);
  if (inFlight) return inFlight;
  if (!opts.force && Date.now() - (quotaRefreshAt.get(key) || 0) < 600_000) return false;
  quotaRefreshAt.set(key, Date.now());
  const refresh = (async () => {
    const accountKey = provider === 'cue' ? CUE_ACCOUNTS_KEY : MUSE_ACCOUNTS_KEY;
    const accounts = await readJson<NativeAccountSnapshot[]>(accountKey, []);
    const saved = accounts.find(account => account.accountId === accountId);
    if (!saved) return false;
    let quota: NativeAccountSnapshot['quota'] | undefined;
    if (provider === 'cue') {
      const { cueNative } = await import('./cueNative');
      const [membership, credits] = await Promise.all([
        cueNative.request(accountId, '/user.v1.SubscriptionService/GetAgentsMembership', 'POST', '{}'),
        cueNative.request(accountId, '/user.v1.SubscriptionService/GetAgentsAvailableCredits', 'POST', '{}'),
      ]);
      if ([membership, credits].some(result => result.status < 200 || result.status >= 300)) return false;
      const parsed = parseCueQuota(JSON.parse(membership.body), JSON.parse(credits.body));
      if (Object.values(parsed).every(value => value == null)) return false;
      quota = parsed as NativeQuota;
    } else {
      const { museNative } = await import('./museNative');
      const result = await museNative.quotaAction(accountId);
      if (result.status < 200 || result.status >= 300) return false;
      const parsed = parseMuseQuota(result.body);
      if (!parsed) return false;
      quota = parsed;
    }
    await persistNativeAccountQuota(provider, accountId, quota);
    return true;
  })().catch(() => false).finally(() => quotaRefreshes.delete(key));
  quotaRefreshes.set(key, refresh);
  return refresh;
}

export async function persistMuseAccountVoiceCapability(
  accountId: string,
  capability: MuseVoiceCapabilityResult,
): Promise<boolean> {
  const cleanId = String(accountId || '').trim();
  if (!cleanId) return false;
  if (capability.voiceCallEnabled === undefined && capability.vmType === undefined) return false;
  return serializeBindingMutation(async () => {
    let changed = false;
    const patchAccount = (acc: NativeAccountSnapshot): NativeAccountSnapshot => {
      const nextVoice = capability.voiceCallEnabled !== undefined ? capability.voiceCallEnabled : acc.voiceCallEnabled;
      const nextVmType = capability.vmType !== undefined ? capability.vmType : acc.vmType;
      if (nextVoice === acc.voiceCallEnabled && nextVmType === acc.vmType) return acc;
      changed = true;
      return {
        ...acc,
        ...(nextVoice !== undefined ? { voiceCallEnabled: nextVoice } : {}),
        ...(nextVmType !== undefined ? { vmType: nextVmType } : {}),
      };
    };
    const strictLatest = await readJsonStrict<NativeAccountSnapshot[]>(MUSE_ACCOUNTS_KEY, []);
    if (!strictLatest.ok || !Array.isArray(strictLatest.value)) return false;
    const latestAccounts = strictLatest.value;
    const nextAccounts = latestAccounts.map(acc => (acc.accountId === cleanId ? patchAccount(acc) : acc));
    if (changed) {
      await setSecureItem(MUSE_ACCOUNTS_KEY, JSON.stringify(nextAccounts));
    }
    const active = await readJsonStrict<NativeAccountSnapshot | null>(MUSE_KEY, null);
    if (active.ok && active.value?.accountId === cleanId) {
      const nextActive = patchAccount(active.value);
      if (nextActive !== active.value) {
        await setSecureItem(MUSE_KEY, JSON.stringify(nextActive));
      }
    }
    return changed;
  });
}

export async function refreshMuseAccountVoiceCapability(
  accountId: string,
  opts: { force?: boolean } = {},
): Promise<boolean> {
  const cleanId = String(accountId || '').trim();
  if (!cleanId) return false;
  const inFlight = voiceCapRefreshes.get(cleanId);
  if (inFlight) return inFlight;
  if (!opts.force && Date.now() - (voiceCapRefreshAt.get(cleanId) || 0) < 300_000) return false;
  voiceCapRefreshAt.set(cleanId, Date.now());
  const task = (async () => {
    const accounts = await readJson<NativeAccountSnapshot[]>(MUSE_ACCOUNTS_KEY, []);
    const active = await readJson<NativeAccountSnapshot | null>(MUSE_KEY, null);
    const exists = accounts.some(acc => acc.accountId === cleanId) || active?.accountId === cleanId;
    if (!exists) return false;
    const cap = await probeMuseVoiceCallCapability(cleanId);
    return persistMuseAccountVoiceCapability(cleanId, cap);
  })().catch(() => false).finally(() => voiceCapRefreshes.delete(cleanId));
  voiceCapRefreshes.set(cleanId, task);
  return task;
}

export async function readNativePickerAgents(): Promise<NativeBinding[]> {
  const [bindings, cue, muse, cueRegistry, museRegistry] = await Promise.all([
    readNativeBindings(),
    readNativeAccount('cue'),
    readNativeAccount('muse'),
    readJson<NativeAccountSnapshot[]>(CUE_ACCOUNTS_KEY, []),
    readJson<NativeAccountSnapshot[]>(MUSE_ACCOUNTS_KEY, []),
  ]);
  const output: NativeBinding[] = [];
  const canonicalBindings = canonicalizeNativeBindings(bindings);
  const bindingsByKey = new Map(canonicalBindings.map(binding => [nativeBindingKey(binding), binding]));
  const quotaFor = normalizeNativeQuota;
  const cueAccounts = [...cueRegistry, ...(cue ? [cue] : [])].filter((row, index, all) => row?.accountId && all.findIndex(other => other.accountId === row.accountId) === index);
  const museAccounts = [...museRegistry, ...(muse ? [muse] : [])].filter((row, index, all) => row?.accountId && all.findIndex(other => other.accountId === row.accountId) === index);
  const addAccount = (provider: NativeProvider, account: NativeAccountSnapshot) => {
    if (provider === 'cue') {
      const targets = nativeAccountTargets('cue', account);
      if (targets.length > 0) {
        for (const target of targets) {
          const previous = bindingsByKey.get(nativeBindingKey({ provider: 'cue', accountId: account.accountId, agentId: target.id }));
          output.push({
            ...previous,
            id: previous?.id || canonicalNativeBindingId('cue', account.accountId, target.id),
            provider: 'cue',
            accountId: account.accountId,
            agentId: target.id,
            sessionId: target.sessionId,
            name: previous?.name || target.name || account.displayName || 'Cue',
            section: previous?.section,
            isPrimary: target.isPrimary ?? previous?.isPrimary,
            description: target.description || previous?.description,
            avatarColor: previous?.avatarColor || target.avatarColor,
            avatarShape: previous?.avatarShape || target.avatarShape,
            avatarStyle: previous?.avatarStyle || target.avatarStyle,
            accountName: account.displayName,
            accountEmail: account.email || previous?.accountEmail,
            quota: quotaFor(account.quota) || previous?.quota,
          });
        }
        return;
      }
    }
    const previous = bindingsByKey.get(`${provider}:${account.accountId}`);
    const activeTarget = previous && hasNativeSession(previous) ? { id: previous.agentId, sessionId: previous.sessionId } : nativeAccountTargets(provider, account)[0];
    const discovered: NativeBinding = {
      ...previous,
      id: previous?.id || `native:${provider}:${account.accountId}`,
      provider,
      accountId: account.accountId,
      agentId: activeTarget?.id || '',
      sessionId: activeTarget?.sessionId,
      name: previous?.name || account.displayName || (provider === 'cue' ? 'Cue' : 'Muse'),
      section: previous?.section,
      avatarColor: previous?.avatarColor,
      avatarShape: previous?.avatarShape,
      avatarStyle: previous?.avatarStyle,
      accountName: account.displayName,
      accountEmail: account.email || previous?.accountEmail,
      quota: quotaFor(account.quota) || previous?.quota,
    };
    output.push(discovered);
  };
  cueAccounts.forEach(account => addAccount('cue', account));
  museAccounts.forEach(account => addAccount('muse', account));
  for (const binding of canonicalBindings) {
    const bindingKey = nativeBindingKey(binding);
    if (output.some(row => nativeBindingKey(row) === bindingKey)) continue;
    output.push(binding);
  }
  return output;
}

export async function readNativeAccountDirectory(): Promise<Array<NativeAccountSnapshot & { provider: NativeProvider; botCount: number; botId?: string; botBinding?: NativeBinding; linkedBots: NativeBinding[] }>> {
  const [bindings, cueActive, museActive, cueRegistry, museRegistry] = await Promise.all([
    readNativeBindings(),
    readNativeAccount('cue'),
    readNativeAccount('muse'),
    readJson<NativeAccountSnapshot[]>(CUE_ACCOUNTS_KEY, []),
    readJson<NativeAccountSnapshot[]>(MUSE_ACCOUNTS_KEY, []),
  ]);
  const rows: Awaited<ReturnType<typeof readNativeAccountDirectory>> = [];
  for (const [provider, registry, active] of [
    ['cue', cueRegistry, cueActive],
    ['muse', museRegistry, museActive],
  ] as const) {
    const accounts = [...registry, ...(active ? [active] : [])];
    for (const account of accounts) {
      if (!account?.accountId || rows.some(row => row.provider === provider && row.accountId === account.accountId)) continue;
      const linkedBots = canonicalizeNativeBindings(bindings.filter(binding => binding.provider === provider && binding.accountId === account.accountId));
      rows.push({
        ...account,
        provider,
        botCount: linkedBots.length,
        botId: linkedBots[0]?.id,
        botBinding: linkedBots[0],
        linkedBots,
      });
    }
  }
  return rows;
}

export async function syncNativeAccountDirectoryItem(provider: NativeProvider, accountId: string): Promise<{ ok: boolean; authExpired?: boolean; blocked?: boolean; warning?: string }> {
  const accountKey = provider === 'cue' ? CUE_ACCOUNTS_KEY : MUSE_ACCOUNTS_KEY;
  const activeKey = provider === 'cue' ? CUE_KEY : MUSE_KEY;
  const accounts = await readJson<NativeAccountSnapshot[]>(accountKey, []);
  const saved = accounts.find(account => account.accountId === accountId);
  if (!saved) return { ok: false };
  if (provider === 'cue') {
    const { cueNative } = await import('./cueNative');
    const { markPrimaryCueAgents, parseCueAgents, parseCueOrchestratorAgent, preserveCueAgentPresentation } = await import('./cueAdapter');
    const agentsRes = await cueNative.request(accountId, '/agents.v1.AgentsService/ListAgents', 'POST', JSON.stringify({ limit: 100 }));
    const cueAuthState = classifyAuthCheckResponse(agentsRes.status, agentsRes.body);
    if (cueAuthState === 'expired') {
      await markNativeAccountSignedOut('cue', accountId);
      return { ok: false, authExpired: true };
    }
    if (cueAuthState === 'blocked_or_waf') {
      return { ok: false, blocked: true, warning: '代理节点或网络被拦截（HTTP 403），已保留当前登录会话，请切换节点后重试。' };
    }
    if (agentsRes.status < 200 || agentsRes.status >= 300) return { ok: false };
    const [userInfoRes, membershipRes, creditsRes, orchestratorRes] = await Promise.all([
      cueNative.request(accountId, '/user.v1.UserService/UserInfo', 'POST', '{}').catch(() => ({ status: 0, body: '{}' })),
      cueNative.request(accountId, '/user.v1.SubscriptionService/GetAgentsMembership', 'POST', '{}').catch(() => ({ status: 0, body: '{}' })),
      cueNative.request(accountId, '/user.v1.SubscriptionService/GetAgentsAvailableCredits', 'POST', '{}').catch(() => ({ status: 0, body: '{}' })),
      cueNative.request(accountId, '/orchestrator.v1.OrchestratorService/GetSession', 'POST', JSON.stringify({ createIfNotExists: false })).catch(() => ({ status: 0, body: '{}' })),
    ]);
    const userInfo = userInfoRes.status >= 200 && userInfoRes.status < 300 ? (() => { try { return JSON.parse(userInfoRes.body) as Record<string, any>; } catch { return {}; } })() : {};
    const userObj = userInfo.user || userInfo.viewer || userInfo.data || userInfo;
    const syncedEmail = nativeAccountEmail(userInfo) || saved.email;
    const syncedFullName = [userObj.firstname || userObj.firstName, userObj.lastname || userObj.lastName].filter(Boolean).map(String).join(' ').trim();
    const rawName = String(userObj.nickname || syncedFullName || userObj.displayName || userObj.display_name || userObj.displayname || userObj.name || '').trim();
    const syncedName = (rawName && rawName.toLowerCase() !== 'cue' ? rawName : '') || (syncedEmail ? syncedEmail.split('@')[0] : '') || syncedEmail || saved.displayName;
    const parsedQuota = parseCueQuota(
      membershipRes.status >= 200 && membershipRes.status < 300 ? JSON.parse(membershipRes.body) : {},
      creditsRes.status >= 200 && creditsRes.status < 300 ? JSON.parse(creditsRes.body) : {},
    );
    const hasQuota = Object.values(parsedQuota).some(value => value != null);
    const orchestratorAgent = orchestratorRes.status >= 200 && orchestratorRes.status < 300
      ? (() => { try { return parseCueOrchestratorAgent(JSON.parse(orchestratorRes.body)); } catch { return null; } })()
      : null;
    const parsedAgents = markPrimaryCueAgents(parseCueAgents(JSON.parse(agentsRes.body)), orchestratorAgent);
    const agents = preserveCueAgentPresentation(parsedAgents, accountId, saved.accountId, saved.agents as any);
    const next: NativeAccountSnapshot = { ...saved, displayName: syncedName || saved.displayName, email: syncedEmail, signedOut: false, signedInAt: Date.now(), agents, quota: hasQuota ? (parsedQuota as NativeQuota) : saved.quota };
    await serializeBindingMutation(async () => {
      const strictLatest = await readJsonStrict<NativeAccountSnapshot[]>(accountKey, []);
      if (!strictLatest.ok || !Array.isArray(strictLatest.value)) return;
      const latest = strictLatest.value;
      await setSecureItem(accountKey, JSON.stringify([...latest.filter(row => row.accountId !== accountId), next]));
      const active = await readJsonStrict<NativeAccountSnapshot | null>(activeKey, null);
      if (active.ok && active.value?.accountId === accountId) await setSecureItem(activeKey, JSON.stringify(next));
    });
    await updateNativeBindingsForAccount('cue', accountId, { accountName: next.displayName, accountEmail: next.email, quota: next.quota, agents: next.agents });
    await ensureNativeBindingForAccount('cue', next, { force: true }).catch(() => undefined);
    return { ok: true };
  }
  const { museNative, museJson, createMuseAccountSession, listMuseAccountSessions } = await import('./museNative');
  const authRes = await museNative.request(accountId, '/api/auth/check', 'POST', '{}');
  const museAuthState = classifyAuthCheckResponse(authRes.status, authRes.body);
  if (museAuthState === 'expired') {
    await markNativeAccountSignedOut('muse', accountId);
    return { ok: false, authExpired: true };
  }
  if (museAuthState === 'blocked_or_waf') {
    return { ok: false, blocked: true, warning: '代理节点或网络被拦截（HTTP 403），已保留当前登录会话，请切换节点后重试。' };
  }
  if (authRes.status < 200 || authRes.status >= 300) return { ok: false };
  const authData = museJson(authRes.body);
  const existingLinkedEmail = (await readNativeBindings().catch(() => []))
    .find(row => row.provider === 'muse' && row.accountId === accountId && row.accountEmail)?.accountEmail || '';
  let sessionWarning = '';
  const [listedSessions, quotaRes, discoveredEmailInfo, voiceCap] = await Promise.all([
    listMuseAccountSessions(accountId).catch(err => {
      sessionWarning = err instanceof Error ? err.message : String(err);
      return null;
    }),
    museNative.quotaAction(accountId).catch(() => ({ status: 0, body: '' })),
    discoverMuseAccountEmail(accountId, {
      authData,
      hintEmail: saved.email || existingLinkedEmail,
    }).catch((): { email?: string; displayName?: string } => ({})),
    probeMuseVoiceCallCapability(accountId).catch((): MuseVoiceCapabilityResult => ({})),
  ]);
  const parsedQuota = quotaRes.status >= 200 && quotaRes.status < 300 ? parseMuseQuota(quotaRes.body) : null;
  const noteEmail = saved.note && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(saved.note.trim()) ? saved.note.trim() : undefined;
  const museEmail = pickPreferredAccountEmail([
    noteEmail,
    discoveredEmailInfo.email,
    nativeAccountEmail(parsedQuota || undefined),
    saved.email,
    existingLinkedEmail,
  ]);
  const rawAuthName = String(authData.name || authData.displayName || authData.display_name || authData.user?.name || '').trim();
  const nonGenericAuthName = rawAuthName && !isGenericNativeLabel(rawAuthName) ? rawAuthName : '';
  const nonGenericDiscoveredName = discoveredEmailInfo.displayName && !isGenericNativeLabel(discoveredEmailInfo.displayName)
    ? discoveredEmailInfo.displayName
    : '';
  const nonGenericSavedName = saved.displayName && !isGenericNativeLabel(saved.displayName) ? saved.displayName : '';
  const museName = nonGenericAuthName || nonGenericDiscoveredName || (museEmail ? museEmail.split('@')[0] : '') || nonGenericSavedName || saved.displayName;
  let sessions = preserveMuseSessionPresentation(listedSessions || saved.sessions || [], saved.sessions);
  if (!sessions.length) {
    try {
      const createdId = await createMuseAccountSession(accountId, museNative.gatewayRequest);
      if (createdId && createdId !== accountId) {
        sessions = [{ id: createdId, title: 'Muse session' }];
        sessionWarning = '';
      }
    } catch (err) {
      if (!sessionWarning) sessionWarning = err instanceof Error ? err.message : String(err);
    }
  }
  const next: NativeAccountSnapshot = {
    ...saved,
    displayName: museName || saved.displayName,
    email: museEmail,
    signedOut: false,
    signedInAt: Date.now(),
    sessions,
    quota: parsedQuota || saved.quota,
    ...(voiceCap.voiceCallEnabled !== undefined ? { voiceCallEnabled: voiceCap.voiceCallEnabled } : {}),
    ...(voiceCap.vmType !== undefined ? { vmType: voiceCap.vmType } : {}),
  };
  await serializeBindingMutation(async () => {
    const strictLatest = await readJsonStrict<NativeAccountSnapshot[]>(accountKey, []);
    if (!strictLatest.ok || !Array.isArray(strictLatest.value)) return;
    const latest = strictLatest.value;
    await setSecureItem(accountKey, JSON.stringify([...latest.filter(row => row.accountId !== accountId), next]));
    const active = await readJsonStrict<NativeAccountSnapshot | null>(activeKey, null);
    if (active.ok && active.value?.accountId === accountId) await setSecureItem(activeKey, JSON.stringify(next));
  });
  await updateNativeBindingsForAccount('muse', accountId, { accountName: next.displayName, accountEmail: next.email, quota: next.quota, sessions: next.sessions });
  await ensureNativeBindingForAccount('muse', next, { force: true }).catch(() => undefined);
  return { ok: true, ...(sessionWarning ? { warning: sessionWarning } : {}) };
}

async function markNativeAccountSignedOut(provider: NativeProvider, accountId: string): Promise<void> {
  const accountKey = provider === 'cue' ? CUE_ACCOUNTS_KEY : MUSE_ACCOUNTS_KEY;
  const activeKey = provider === 'cue' ? CUE_KEY : MUSE_KEY;
  await serializeBindingMutation(async () => {
    const strictLatest = await readJsonStrict<NativeAccountSnapshot[]>(accountKey, []);
    if (!strictLatest.ok || !Array.isArray(strictLatest.value)) return;
    const latest = strictLatest.value;
    const next = latest.map(row => row.accountId === accountId ? { ...row, sessionStoreId: undefined, signedOut: true } : row);
    await setSecureItem(accountKey, JSON.stringify(next));
    const active = await readJsonStrict<NativeAccountSnapshot | null>(activeKey, null);
    if (active.ok && active.value?.accountId === accountId) await SecureStore.deleteItemAsync(activeKey).catch(() => undefined);
  });
}

async function clearNativeAccountSession(provider: NativeProvider, accountId: string, sessionStoreId?: string): Promise<void> {
  if (provider === 'cue') {
    const { cueNative } = await import('./cueNative').catch(() => ({ cueNative: null as any }));
    await cueNative?.signOut?.(accountId, sessionStoreId).catch(() => undefined);
    if (sessionStoreId) {
      await cueNative?.clearLoginSession?.(sessionStoreId).catch(() => undefined);
      await cueNative?.removeLoginStore?.(sessionStoreId).catch(() => undefined);
    }
    return;
  }
  const { museNative } = await import('./museNative').catch(() => ({ museNative: null as any }));
  await museNative?.signOut?.(accountId, sessionStoreId).catch(() => undefined);
  await (await import('./components/MuseLiveAvatar').catch(() => null))?.clearMuseAvatarMemoryCache?.(accountId);
  if (sessionStoreId) {
    await museNative?.clearLoginSession?.(sessionStoreId).catch(() => undefined);
    await museNative?.removeLoginStore?.(sessionStoreId).catch(() => undefined);
  }
}

export async function signOutNativeAccountDirectoryItem(provider: NativeProvider, accountId: string, sessionStoreId?: string): Promise<void> {
  await clearNativeAccountSession(provider, accountId, sessionStoreId);
  await markNativeAccountSignedOut(provider, accountId);
}

export async function deleteNativeAccountDirectoryItem(
  provider: NativeProvider,
  accountId: string,
  sessionStoreId?: string,
): Promise<{ removedBindingIds: string[] }> {
  await clearNativeAccountSession(provider, accountId, sessionStoreId);

  return serializeBindingMutation(async () => {
    const accountKey = provider === 'cue' ? CUE_ACCOUNTS_KEY : MUSE_ACCOUNTS_KEY;
    const activeKey = provider === 'cue' ? CUE_KEY : MUSE_KEY;
    const strictLatest = await readJsonStrict<NativeAccountSnapshot[]>(accountKey, []);
    if (!strictLatest.ok || !Array.isArray(strictLatest.value)) return { removedBindingIds: [] };
    const latestAccounts = strictLatest.value;
    const nextAccounts = latestAccounts.filter(row => row.accountId !== accountId);
    await setSecureItem(accountKey, JSON.stringify(nextAccounts));

    const active = await readJsonStrict<NativeAccountSnapshot | null>(activeKey, null);
    if (active.ok && active.value?.accountId === accountId) {
      const replacement = nextAccounts.find(isNativeAccountConnected) || nextAccounts[0];
      if (replacement) {
        await setSecureItem(activeKey, JSON.stringify(replacement));
      } else {
        await SecureStore.deleteItemAsync(activeKey).catch(() => undefined);
      }
    }

    const strictBindings = await readNativeBindingsStrict();
    const removedBindingIds: string[] = [];
    if (strictBindings.ok) {
      const bindings = strictBindings.rows;
      removedBindingIds.push(...bindings
        .filter(row => row.provider === provider && row.accountId === accountId)
        .map(row => row.id));
      const remainingBindings = bindings.filter(row => !(row.provider === provider && row.accountId === accountId));
      if (remainingBindings.length !== bindings.length) {
        await writeNativeBindings(remainingBindings);
      }
    }

    const strictDismissed = await readJsonStrict<string[]>(DISMISSED_AUTO_BINDINGS_KEY, []);
    if (strictDismissed.ok && Array.isArray(strictDismissed.value)) {
      const dismissed = strictDismissed.value;
      const accountPrefix = `${provider}:${accountId}:`;
      const filteredDismissed = dismissed.filter(entry => entry !== `${provider}:${accountId}` && !entry.startsWith(accountPrefix));
      if (filteredDismissed.length !== dismissed.length) {
        await setSecureItem(DISMISSED_AUTO_BINDINGS_KEY, JSON.stringify(filteredDismissed)).catch(() => undefined);
      }
    }

    if (provider === 'muse') {
      const strictCrossSpace = await readJsonStrict<Record<string, string>>(CROSS_SPACE_MUSE_SESSIONS_KEY, {});
      if (strictCrossSpace.ok && strictCrossSpace.value && Object.prototype.hasOwnProperty.call(strictCrossSpace.value, accountId)) {
        const crossSpace = strictCrossSpace.value;
        delete crossSpace[accountId];
        await setSecureItem(CROSS_SPACE_MUSE_SESSIONS_KEY, JSON.stringify(crossSpace)).catch(() => undefined);
      }
    }

    return { removedBindingIds };
  });
}

export async function updateNativeBindingCrossSpace(bindingId: string, crossSpace: boolean): Promise<NativeBinding | null> {
  return serializeBindingMutation(async () => {
    const rows = await readNativeBindings();
    const binding = rows.find(row => row.id === bindingId);
    if (!binding) return null;
    const next = { ...binding, crossSpace };
    await writeNativeBindings(rows.map(row => row.id === bindingId ? next : row));
    return next;
  });
}

export async function readCrossSpaceMuseSessionId(accountId: string): Promise<string | undefined> {
  const map = await readJson<Record<string, string>>(CROSS_SPACE_MUSE_SESSIONS_KEY, {});
  const value = map[accountId]?.trim();
  return value || undefined;
}

export async function saveCrossSpaceMuseSessionId(accountId: string, sessionId: string): Promise<void> {
  const trimmed = sessionId.trim();
  if (!trimmed) return;
  await serializeBindingMutation(async () => {
    const strictMap = await readJsonStrict<Record<string, string>>(CROSS_SPACE_MUSE_SESSIONS_KEY, {});
    if (!strictMap.ok || !strictMap.value || typeof strictMap.value !== 'object') return;
    const map = strictMap.value;
    map[accountId] = trimmed;
    await setSecureItem(CROSS_SPACE_MUSE_SESSIONS_KEY, JSON.stringify(map));
  });
}

export function nativeBindingForBot(bindings: NativeBinding[], botId: string): NativeBinding | undefined {
  return bindings.find(row => row.id === botId);
}

const MUSE_MAILBOX_EMAIL_RE = /@(?:[^@]*\.)?muse\.ai$/i;

function pickDisplayNameFromPayload(payload: unknown): string | undefined {
  if (!payload || typeof payload !== 'object') return undefined;
  const obj = payload as Record<string, any>;
  const root = obj.result && typeof obj.result === 'object' ? obj.result : obj.data && typeof obj.data === 'object' ? obj.data : obj;
  const rows = Array.isArray(root) ? root : Array.isArray(root.owners) ? root.owners : Array.isArray(root.accounts) ? root.accounts : Array.isArray(root.candidates) ? root.candidates : [root];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const rec = row as Record<string, any>;
    for (const candidate of [rec.owner_name, rec.ownerName, rec.display_name, rec.displayName, rec.full_name, rec.fullName, rec.name]) {
      if (typeof candidate !== 'string') continue;
      const trimmed = candidate.trim();
      if (trimmed && !isGenericNativeLabel(trimmed)) return trimmed;
    }
  }
  return undefined;
}

export async function discoverMuseAccountEmail(
  accountId: string,
  opts: { authData?: Record<string, any>; quotaData?: Record<string, any>; hintEmail?: string } = {},
): Promise<{ email?: string; displayName?: string }> {
  const cleanId = (accountId || '').trim();
  const seedCandidates: Array<string | undefined> = [
    opts.hintEmail,
    nativeAccountEmail(opts.authData),
    nativeAccountEmail(opts.quotaData),
  ];
  let bestDisplayName = pickDisplayNameFromPayload(opts.authData);
  const directPersonal = pickPreferredAccountEmail(seedCandidates, { allowMuseDomain: false });
  if (directPersonal || !cleanId) {
    const email = directPersonal || pickPreferredAccountEmail(seedCandidates);
    return {
      ...(email ? { email } : {}),
      ...(bestDisplayName ? { displayName: bestDisplayName } : {}),
    };
  }

  const { museNative, museJson } = await import('./museNative');
  const daemonGet = (path: string) =>
    typeof museNative.gatewayServiceRequest === 'function'
      ? museNative.gatewayServiceRequest(cleanId, 'daemon', path, 'GET', null).catch(() => null)
      : museNative.gatewayRequest(cleanId, path, 'GET', null).catch(() => null);

  const [ownersRes, candidatesRes, mailboxRes, foaHttpRes, identityRes] = await Promise.all([
    daemonGet('/api/email/owners'),
    daemonGet('/api/email/owner-candidates'),
    daemonGet('/api/email/mailbox'),
    museNative.request(cleanId, '/api/foa/accounts', 'GET', null).catch(() => null),
    museNative.gatewayRequest(cleanId, '/identity', 'GET', null).catch(() => null),
  ]);

  const responses: Array<{ status?: number; body?: string } | null> = [
    ownersRes,
    candidatesRes,
    mailboxRes,
    foaHttpRes,
    identityRes,
  ];
  const foaOkEmail =
    foaHttpRes && foaHttpRes.status >= 200 && foaHttpRes.status < 300
      ? nativeAccountEmail(museJson(foaHttpRes.body))
      : undefined;
  if (!foaOkEmail) {
    const foaGwRes = await museNative.gatewayRequest(cleanId, '/api/foa/accounts', 'GET', null).catch(() => null);
    if (foaGwRes) responses.push(foaGwRes);
  }

  for (const res of responses) {
    if (!res || typeof res.status !== 'number' || res.status < 200 || res.status >= 300 || !res.body) continue;
    const parsed = museJson(res.body);
    const found = nativeAccountEmail(parsed);
    if (found) seedCandidates.push(found);
    if (!bestDisplayName) bestDisplayName = pickDisplayNameFromPayload(parsed);
  }

  const email = pickPreferredAccountEmail(seedCandidates);
  return {
    ...(email ? { email } : {}),
    ...(bestDisplayName ? { displayName: bestDisplayName } : {}),
  };
}

const museEmailBackfills = new Map<string, Promise<string | undefined>>();

export async function backfillMuseAccountEmail(accountId: string): Promise<string | undefined> {
  const cleanId = (accountId || '').trim();
  if (!cleanId) return undefined;
  const pending = museEmailBackfills.get(cleanId);
  if (pending) return pending;

  const task = (async (): Promise<string | undefined> => {
    const accounts = await readJson<NativeAccountSnapshot[]>(MUSE_ACCOUNTS_KEY, []);
    const saved = accounts.find(row => row.accountId === cleanId);
    if (!saved || saved.signedOut) return saved?.email;
    const hasPersonalEmail = Boolean(saved.email && !MUSE_MAILBOX_EMAIL_RE.test(saved.email));
    if (hasPersonalEmail && !isGenericNativeLabel(saved.displayName || '')) {
      return saved.email;
    }

    const discovered = await discoverMuseAccountEmail(cleanId, { hintEmail: saved.email }).catch(() => ({ email: undefined, displayName: undefined }));
    const nextEmail = pickPreferredAccountEmail([discovered.email, saved.email]);
    const shouldUpgradeDisplayName = isGenericNativeLabel(saved.displayName || '');
    const candidateName = (discovered.displayName && !isGenericNativeLabel(discovered.displayName) ? discovered.displayName : '')
      || (nextEmail ? nextEmail.split('@')[0] : '');
    const nextDisplayName = shouldUpgradeDisplayName && candidateName ? candidateName : saved.displayName;
    if (!nextEmail && nextDisplayName === saved.displayName) return saved.email;
    if (nextEmail === saved.email && nextDisplayName === saved.displayName) return saved.email;

    await serializeBindingMutation(async () => {
      const strictLatest = await readJsonStrict<NativeAccountSnapshot[]>(MUSE_ACCOUNTS_KEY, []);
      if (!strictLatest.ok || !Array.isArray(strictLatest.value)) return;
      const latest = strictLatest.value;
      const target = latest.find(row => row.accountId === cleanId);
      if (!target || target.signedOut) return;
      const updated: NativeAccountSnapshot = {
        ...target,
        ...(nextEmail ? { email: nextEmail } : {}),
        ...(nextDisplayName ? { displayName: nextDisplayName } : {}),
      };
      await setSecureItem(
        MUSE_ACCOUNTS_KEY,
        JSON.stringify([...latest.filter(row => row.accountId !== cleanId), updated]),
      );
      const active = await readJsonStrict<NativeAccountSnapshot | null>(MUSE_KEY, null);
      if (active.ok && active.value?.accountId === cleanId) {
        await setSecureItem(MUSE_KEY, JSON.stringify(updated));
      }
    });
    await updateNativeBindingsForAccount('muse', cleanId, {
      ...(nextEmail ? { accountEmail: nextEmail } : {}),
      ...(shouldUpgradeDisplayName && candidateName ? { accountName: candidateName } : {}),
    });
    return nextEmail || saved.email;
  })()
    .catch(() => undefined)
    .finally(() => {
      museEmailBackfills.delete(cleanId);
    });

  museEmailBackfills.set(cleanId, task);
  return task;
}

export async function updateNativeAccountNote(
  provider: NativeProvider,
  accountId: string,
  rawNote: string,
): Promise<{ note?: string; email?: string }> {
  const cleanId = (accountId || '').trim();
  if (!cleanId) return {};
  const trimmed = (rawNote || '').trim();
  const noteIsEmail = Boolean(trimmed && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed));
  const accountKey = provider === 'cue' ? CUE_ACCOUNTS_KEY : MUSE_ACCOUNTS_KEY;
  const activeKey = provider === 'cue' ? CUE_KEY : MUSE_KEY;

  let persistedEmail: string | undefined;
  let upgradedDisplayName: string | undefined;

  await serializeBindingMutation(async () => {
    const strictAccounts = await readJsonStrict<NativeAccountSnapshot[]>(accountKey, []);
    if (!strictAccounts.ok || !Array.isArray(strictAccounts.value)) return;
    const accounts = strictAccounts.value;
    const target = accounts.find(row => row.accountId === cleanId);
    if (!target) return;
    const nextEmail = noteIsEmail ? trimmed : target.email;
    persistedEmail = nextEmail;
    let nextDisplayName = target.displayName;
    if (trimmed && isGenericNativeLabel(target.displayName || '')) {
      nextDisplayName = noteIsEmail ? trimmed.split('@')[0] : trimmed;
      upgradedDisplayName = nextDisplayName;
    }
    const updated: NativeAccountSnapshot = {
      ...target,
      note: trimmed || undefined,
      email: nextEmail,
      displayName: nextDisplayName,
    };
    if (!trimmed) {
      delete updated.note;
    }
    await setSecureItem(
      accountKey,
      JSON.stringify([...accounts.filter(row => row.accountId !== cleanId), updated]),
    );
    const active = await readJsonStrict<NativeAccountSnapshot | null>(activeKey, null);
    if (active.ok && active.value?.accountId === cleanId) {
      await setSecureItem(activeKey, JSON.stringify(updated));
    }
  });

  if (persistedEmail || upgradedDisplayName) {
    await updateNativeBindingsForAccount(provider, cleanId, {
      ...(persistedEmail ? { accountEmail: persistedEmail } : {}),
      ...(upgradedDisplayName ? { accountName: upgradedDisplayName } : {}),
    });
  }
  return {
    ...(trimmed ? { note: trimmed } : {}),
    ...(persistedEmail ? { email: persistedEmail } : {}),
  };
}
