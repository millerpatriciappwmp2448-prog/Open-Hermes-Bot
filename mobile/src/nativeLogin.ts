export type NativeLoginRetryOptions = {
  delaysMs?: readonly number[];
  wait?: (milliseconds: number) => Promise<void>;
};

export type NativeLoginStageOptions<T> = {
  stage: (accountId: string) => Promise<void>;
  verify: (accountId: string) => Promise<T | null>;
  matches: (accountId: string, value: T) => boolean;
  commit: (accountId: string) => Promise<void>;
  discard: (accountId: string) => Promise<void>;
  retry?: NativeLoginRetryOptions;
};

const DEFAULT_DELAYS_MS = [0, 350, 700, 1200, 1800] as const;

export function nativeLoginRetryDelayMs(failedAttempts: number, baseDelayMs = 2500, maxDelayMs = 30000): number {
  const attempts = Math.max(1, Math.floor(Number.isFinite(failedAttempts) ? failedAttempts : 1));
  const base = Math.max(0, Math.floor(Number.isFinite(baseDelayMs) ? baseDelayMs : 2500));
  const maximum = Math.max(base, Math.floor(Number.isFinite(maxDelayMs) ? maxDelayMs : 30000));
  return Math.min(maximum, base * (2 ** Math.min(attempts - 1, 20)));
}

export type NativeLoginAuthState = 'authorized' | 'rejected' | 'inconclusive';
export type NativeLoginCheckpoint = { stage: string; timestamp: number };

export function createNativeLoginCheckpoint(stage: string, timestamp = Date.now()): string {
  return JSON.stringify({ stage: stage.slice(0, 120), timestamp });
}

export function parseNativeLoginCheckpoint(raw: string | null): NativeLoginCheckpoint | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Record<string, unknown>;
    if (typeof value.stage !== 'string' || !value.stage.trim() || typeof value.timestamp !== 'number' || !Number.isFinite(value.timestamp)) return null;
    return { stage: value.stage.slice(0, 120), timestamp: value.timestamp };
  } catch {
    return null;
  }
}

export function classifyNativeLoginAuth(
  statuses: readonly number[],
  identityMatches: boolean,
  explicitlyRejected = false,
): NativeLoginAuthState {
  if (identityMatches) return 'authorized';
  if (explicitlyRejected) return 'rejected';
  if (statuses.length > 0 && statuses.every(status => status === 401 || status === 403)) return 'rejected';
  return 'inconclusive';
}

export async function retryNativeLoginCheck<T>(
  check: () => Promise<T | null>,
  isReady: (value: T) => boolean,
  options: NativeLoginRetryOptions = {},
): Promise<T | null> {
  const wait = options.wait ?? (milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds)));
  for (const delay of options.delaysMs ?? DEFAULT_DELAYS_MS) {
    if (delay > 0) await wait(delay);
    try {
      const value = await check();
      if (value !== null && isReady(value)) return value;
    } catch {
      continue;
    }
  }
  return null;
}

export function nativeLoginFailureDisposition(
  statuses: readonly number[],
  identityMismatch = false,
): 'reauthorize' | 'retry' {
  if (identityMismatch || (statuses.length > 0 && statuses.every(status => status === 401 || status === 403))) {
    return 'reauthorize';
  }
  return 'retry';
}

export async function stageVerifiedNativeLogin<T>(accountId: string, options: NativeLoginStageOptions<T>): Promise<T | null> {
  await options.stage(accountId);
  let committed = false;
  try {
    const identity = await retryNativeLoginCheck(
      () => options.verify(accountId),
      value => options.matches(accountId, value),
      options.retry,
    );
    if (!identity) return null;
    await options.commit(accountId);
    committed = true;
    return identity;
  } finally {
    if (!committed) await options.discard(accountId).catch(() => undefined);
  }
}
