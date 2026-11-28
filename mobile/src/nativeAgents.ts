import * as SecureStore from 'expo-secure-store';
import type { BloubShape } from './bloubFrames';
import { parseCueQuota } from './cueAdapter';
import { parseMuseQuota } from './museQuota';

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
  accountName?: string;
  quota?: NativeQuota;
};

export type NativeAccountSnapshot = {
  accountId: string;
  displayName: string;
  agents?: Array<{
    id: string;
    name?: string;
    displayName?: string;
    sessionId?: string;
    section?: string;
    avatarColor?: string;
    avatarShape?: BloubShape;
  }>;
  sessions?: Array<{ id: string; title?: string; displayName?: string; preview?: string; section?: string; avatarColor?: string; avatarShape?: BloubShape }>;
  quota?: NativeQuota | Record<string, any>;
};

export function nativeQuotaLabel(quota?: NativeQuota): string | undefined {
  if (!quota) return undefined;
  const parts: string[] = [];
  if (quota.remaining != null) parts.push(`剩余 ${quota.remaining}`);
  if (quota.used != null) parts.push(`已用 ${quota.used}`);
  if (quota.limit != null) parts.push(`总额 ${quota.limit}`);
  if (quota.usedPercent != null) parts.push(`已用 ${quota.usedPercent}%`);
  if (quota.remainingPercent != null) parts.push(`剩余 ${quota.remainingPercent}%`);
  if (quota.weeklyRemaining != null) parts.push(`周剩余 ${quota.weeklyRemaining}`);
  if (quota.purchasedRemaining != null) parts.push(`购买剩余 ${quota.purchasedRemaining}`);
  if (quota.valueLabel) parts.push(quota.valueLabel);
  if (quota.topupLabel) parts.push(quota.topupLabel);
  if (!parts.length && quota.label) parts.push(quota.label);
  return parts.length ? parts.join(' · ') : quota.detail;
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
      avatarColor: saved.avatarColor,
      avatarShape: saved.avatarShape,
    } : session;
  });
}

const BINDINGS_KEY = 'hermes.native.agent-bindings';
const CUE_KEY = 'hermes.cue.account.v1';
const MUSE_KEY = 'hermes.muse.account.v1';
const CUE_ACCOUNTS_KEY = 'hermes.cue.accounts';
const MUSE_ACCOUNTS_KEY = 'hermes.muse.accounts';
const quotaRefreshes = new Map<string, Promise<boolean>>();
const quotaRefreshAt = new Map<string, number>();
let bindingMutationQueue: Promise<void> = Promise.resolve();

async function serializeBindingMutation<T>(mutation: () => Promise<T>): Promise<T> {
  const operation = bindingMutationQueue.then(mutation);
  bindingMutationQueue = operation.then(() => undefined, () => undefined);
  return operation;
}

async function readJson<T>(key: string, fallback: T): Promise<T> {
  try {
    const raw = await SecureStore.getItemAsync(key);
    if (!raw) return fallback;
    const value = JSON.parse(raw) as T;
    return value ?? fallback;
  } catch {
    return fallback;
  }
}

export async function readNativeBindings(): Promise<NativeBinding[]> {
  const rows = await readJson<unknown[]>(BINDINGS_KEY, []);
  return rows.filter((row): row is NativeBinding => {
    if (!row || typeof row !== 'object') return false;
    const value = row as Partial<NativeBinding>;
    return !!value.id && (value.provider === 'cue' || value.provider === 'muse') && !!value.accountId && !!value.agentId && !!value.name;
  });
}

export async function writeNativeBindings(rows: NativeBinding[]): Promise<void> {
  await SecureStore.setItemAsync(BINDINGS_KEY, JSON.stringify(rows));
}

export async function persistNativeBinding(binding: NativeBinding): Promise<void> {
  return serializeBindingMutation(async () => {
    const key = binding.provider === 'cue' ? CUE_ACCOUNTS_KEY : MUSE_ACCOUNTS_KEY;
    const accounts = await readJson<NativeAccountSnapshot[]>(key, []);
    const nextAccounts = accounts.map(account => account.accountId !== binding.accountId ? account : {
      ...account,
      ...(binding.provider === 'cue' ? {
        agents: (account.agents || []).map(agent => agent.id !== binding.agentId ? agent : {
          ...agent,
          displayName: binding.name,
          section: binding.section,
          avatarColor: binding.avatarColor,
          avatarShape: binding.avatarShape,
        }),
      } : {
        sessions: (account.sessions || []).map(session => session.id !== binding.agentId ? session : {
          ...session,
          displayName: binding.name,
          section: binding.section,
          avatarColor: binding.avatarColor,
          avatarShape: binding.avatarShape,
        }),
      }),
    });
    await SecureStore.setItemAsync(key, JSON.stringify(nextAccounts));

    const rows = await readNativeBindings();
    await writeNativeBindings([...rows.filter(row => row.id !== binding.id), binding]);
  });
}

export async function updateNativeBindingsForAccount(
  provider: NativeProvider,
  accountId: string,
  patch: { accountName?: string; quota?: NativeQuota | Record<string, any>; sessions?: NativeAccountSnapshot['sessions']; agents?: NativeAccountSnapshot['agents'] },
): Promise<void> {
  return serializeBindingMutation(async () => {
  const rows = await readNativeBindings();
  const sessions = new Map((patch.sessions || []).map(session => [session.id, session]));
  const agents = new Map((patch.agents || []).map(agent => [agent.id, agent]));
  const rawQuota = patch.quota && typeof patch.quota === 'object' ? patch.quota as Record<string, any> : undefined;
  const usage = rawQuota?.usage && typeof rawQuota.usage === 'object' ? rawQuota.usage as Record<string, any> : {};
  const quota: NativeQuota | undefined = rawQuota ? {
    used: typeof rawQuota.used === 'number' ? rawQuota.used : typeof rawQuota.usedCredits === 'number' ? rawQuota.usedCredits : rawQuota.used_credits,
    remaining: typeof rawQuota.remaining === 'number' ? rawQuota.remaining : typeof rawQuota.remainingCredits === 'number' ? rawQuota.remainingCredits : rawQuota.remaining_credits,
    limit: typeof rawQuota.limit === 'number' ? rawQuota.limit : typeof rawQuota.limitCredits === 'number' ? rawQuota.limitCredits : rawQuota.limit_credits,
    usedPercent: typeof rawQuota.usedPercent === 'number' ? rawQuota.usedPercent : typeof rawQuota.percentUsed === 'number' ? rawQuota.percentUsed : typeof rawQuota.percent_used === 'number' ? rawQuota.percent_used : typeof usage.percentUsed === 'number' ? usage.percentUsed : usage.percent_used,
    remainingPercent: typeof rawQuota.remainingPercent === 'number' ? rawQuota.remainingPercent : typeof rawQuota.percentRemaining === 'number' ? rawQuota.percentRemaining : typeof rawQuota.percent_remaining === 'number' ? rawQuota.percent_remaining : typeof usage.percentRemaining === 'number' ? usage.percentRemaining : usage.percent_remaining,
    weeklyRemaining: typeof rawQuota.weeklyRemainingCredits === 'number' ? rawQuota.weeklyRemainingCredits : rawQuota.weekly_remaining_credits,
    purchasedRemaining: typeof rawQuota.purchasedRemainingCredits === 'number' ? rawQuota.purchasedRemainingCredits : rawQuota.purchased_remaining_credits,
    label: rawQuota.usageRowLabel,
    detail: rawQuota.statusSubtitle,
    valueLabel: rawQuota.usageRowValueLabel,
    topupLabel: rawQuota.topupRowValueLabel,
  } : undefined;
  const next = rows.map(binding => {
    if (binding.provider !== provider || binding.accountId !== accountId) return binding;
    const session = binding.sessionId ? sessions.get(binding.sessionId) : undefined;
    const agent = agents.get(binding.agentId);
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
      ...(agent?.sessionId ? { sessionId: agent.sessionId } : {}),
      ...(patch.accountName ? { accountName: patch.accountName } : {}),
      ...(mergedQuota ? { quota: mergedQuota } : {}),
      ...(session?.displayName
        ? { name: session.displayName, section: session.section, avatarColor: session.avatarColor, avatarShape: session.avatarShape }
        : session?.title && binding.name.startsWith('Muse ') ? { name: session.title } : {}),
    };
  });
  await writeNativeBindings(next);
  });
}

export async function updateNativeAgentPresentation(
  provider: NativeProvider,
  accountId: string,
  agentId: string,
  patch: Pick<NativeBinding, 'name' | 'section' | 'avatarColor' | 'avatarShape'>,
): Promise<void> {
  return serializeBindingMutation(async () => {
  const rows = await readNativeBindings();
  await writeNativeBindings(rows.map(binding =>
    binding.provider === provider && binding.accountId === accountId && binding.agentId === agentId
      ? { ...binding, ...patch }
      : binding,
  ));

  const key = provider === 'cue' ? CUE_ACCOUNTS_KEY : MUSE_ACCOUNTS_KEY;
  const accounts = await readJson<NativeAccountSnapshot[]>(key, []);
  const nextAccounts = accounts.map(account => account.accountId !== accountId ? account : {
    ...account,
    ...(provider === 'cue' ? {
      agents: (account.agents || []).map(agent => agent.id !== agentId ? agent : {
        ...agent,
        displayName: patch.name,
        section: patch.section,
        avatarColor: patch.avatarColor,
        avatarShape: patch.avatarShape,
      }),
    } : {
      sessions: (account.sessions || []).map(session => session.id !== agentId ? session : {
        ...session,
        displayName: patch.name,
        section: patch.section,
        avatarColor: patch.avatarColor,
        avatarShape: patch.avatarShape,
      }),
    }),
  });
  await SecureStore.setItemAsync(key, JSON.stringify(nextAccounts));
  });
}

export async function readNativeAccount(provider: NativeProvider): Promise<NativeAccountSnapshot | null> {
  const value = await readJson<NativeAccountSnapshot | null>(provider === 'cue' ? CUE_KEY : MUSE_KEY, null);
  return value?.accountId ? value : null;
}

export async function refreshNativeAccountQuota(provider: NativeProvider, accountId: string): Promise<boolean> {
  const key = `${provider}:${accountId}`;
  const inFlight = quotaRefreshes.get(key);
  if (inFlight) return inFlight;
  if (Date.now() - (quotaRefreshAt.get(key) || 0) < 30_000) return false;
  quotaRefreshAt.set(key, Date.now());
  const refresh = (async () => {
    const accountKey = provider === 'cue' ? CUE_ACCOUNTS_KEY : MUSE_ACCOUNTS_KEY;
    const activeKey = provider === 'cue' ? CUE_KEY : MUSE_KEY;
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
    await serializeBindingMutation(async () => {
      const latestAccounts = await readJson<NativeAccountSnapshot[]>(accountKey, []);
      const latestAccount = latestAccounts.find(account => account.accountId === accountId) || saved;
      const nextAccount = { ...latestAccount, quota };
      const nextAccounts = [...latestAccounts.filter(account => account.accountId !== accountId), nextAccount];
      await SecureStore.setItemAsync(accountKey, JSON.stringify(nextAccounts));
      const active = await readJson<NativeAccountSnapshot | null>(activeKey, null);
      if (active?.accountId === accountId) await SecureStore.setItemAsync(activeKey, JSON.stringify({ ...active, quota }));
    });
    await updateNativeBindingsForAccount(provider, accountId, { quota });
    return true;
  })().catch(() => false).finally(() => quotaRefreshes.delete(key));
  quotaRefreshes.set(key, refresh);
  return refresh;
}

export async function readNativePickerAgents(): Promise<NativeBinding[]> {
  const [bindings, cue, muse, cueRegistry, museRegistry] = await Promise.all([
    readNativeBindings(),
    readNativeAccount('cue'),
    readNativeAccount('muse'),
    readJson<NativeAccountSnapshot[]>(CUE_ACCOUNTS_KEY, []),
    readJson<NativeAccountSnapshot[]>(MUSE_ACCOUNTS_KEY, []),
  ]);
  const byId = new Map(bindings.map(row => [row.id, row]));
  const output = [...bindings];
  const quotaFor = (value: NativeAccountSnapshot['quota']): NativeQuota | undefined => {
    if (!value || typeof value !== 'object') return undefined;
    const row = value as Record<string, any>;
    const number = (...keys: string[]) => {
      for (const key of keys) {
        const candidate = row[key];
        if (typeof candidate === 'number' && Number.isFinite(candidate)) return candidate;
      }
      return null;
    };
    const usage = row.usage && typeof row.usage === 'object' ? row.usage : {};
    const used = number('used', 'usedCredits', 'used_credits') ?? (typeof usage.used === 'number' ? usage.used : null);
    const remaining = number('remaining', 'remainingCredits', 'remaining_credits', 'availableCredits', 'available_credits') ?? (typeof usage.remaining === 'number' ? usage.remaining : null);
    const limit = number('limit', 'limitCredits', 'limit_credits', 'totalCredits', 'total_credits') ?? (typeof usage.limit === 'number' ? usage.limit : null);
    const usedPercent = number('usedPercent', 'percentUsed', 'percent_used') ?? (typeof usage.percentUsed === 'number' ? usage.percentUsed : typeof usage.percent_used === 'number' ? usage.percent_used : null);
    const remainingPercent = number('remainingPercent', 'percentRemaining', 'percent_remaining') ?? (usedPercent == null ? null : Math.max(0, Math.min(100, 100 - usedPercent)));
    const weeklyRemaining = number('weeklyRemaining', 'weeklyRemainingCredits', 'weekly_remaining_credits');
    const purchasedRemaining = number('purchasedRemaining', 'purchasedRemainingCredits', 'purchased_remaining_credits');
    const label = typeof row.usageRowLabel === 'string' ? row.usageRowLabel : typeof row.tier?.name === 'string' ? row.tier.name : undefined;
    const detail = typeof row.statusSubtitle === 'string' ? row.statusSubtitle : undefined;
    const valueLabel = typeof row.usageRowValueLabel === 'string' ? row.usageRowValueLabel : undefined;
    const topupLabel = typeof row.topupRowValueLabel === 'string' ? row.topupRowValueLabel : undefined;
    if ([used, remaining, limit, usedPercent, remainingPercent, weeklyRemaining, purchasedRemaining].every(item => item == null) && !label && !detail && !valueLabel && !topupLabel) return undefined;
    return { used, remaining, limit, usedPercent, remainingPercent, weeklyRemaining, purchasedRemaining, label, detail, valueLabel, topupLabel };
  };
  const add = (provider: NativeProvider, account: NativeAccountSnapshot, item: { id: string; name?: string; displayName?: string; sessionId?: string; section?: string; avatarColor?: string; avatarShape?: BloubShape }) => {
    const id = `native:${provider}:${account.accountId}:${item.id}`;
    const discovered: NativeBinding = {
      id,
      provider,
      accountId: account.accountId,
      agentId: item.id,
      sessionId: item.sessionId,
      name: item.displayName || item.name || (provider === 'cue' ? 'Cue Agent' : 'Muse 会话'),
      section: item.section,
      avatarColor: item.avatarColor,
      avatarShape: item.avatarShape,
      accountName: account.displayName,
      quota: quotaFor(account.quota),
    };
    const previous = byId.get(id);
    if (!previous) {
      byId.set(id, discovered);
      output.push(discovered);
      return;
    }
    const index = output.findIndex(row => row.id === id);
    if (index >= 0) output[index] = {
      ...previous,
      accountId: discovered.accountId,
      agentId: discovered.agentId,
      sessionId: discovered.sessionId || previous.sessionId,
      accountName: discovered.accountName,
      quota: discovered.quota || previous.quota,
    };
  };
  const cueAccounts = [...cueRegistry, ...(cue ? [cue] : [])].filter((row, index, all) => row?.accountId && all.findIndex(other => other.accountId === row.accountId) === index);
  const museAccounts = [...museRegistry, ...(muse ? [muse] : [])].filter((row, index, all) => row?.accountId && all.findIndex(other => other.accountId === row.accountId) === index);
  cueAccounts.forEach(account => account.agents?.forEach(item => add('cue', account, item)));
  museAccounts.forEach(account => account.sessions?.forEach(item => add('muse', account, {
    id: item.id,
    name: item.displayName || item.title,
    displayName: item.displayName,
    sessionId: item.id,
    section: item.section,
    avatarColor: item.avatarColor,
    avatarShape: item.avatarShape,
  })));
  return output;
}

export function nativeBindingForBot(bindings: NativeBinding[], botId: string): NativeBinding | undefined {
  return bindings.find(row => row.id === botId);
}