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

export type NativeLoginAuthState = 'authorized' | 'rejected' | 'inconclusive';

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