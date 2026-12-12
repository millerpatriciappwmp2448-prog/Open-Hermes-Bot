const tails = new Map<string, Promise<void>>();

export type NativeQueueAbortSignal = {
  aborted: boolean;
  onAbort?: (listener: () => void) => () => void;
};

export function createNativeQueueAbortSignal() {
  const listeners = new Set<() => void>();
  let aborted = false;
  return {
    signal: {
      get aborted() {
        return aborted;
      },
      onAbort(listener: () => void) {
        if (aborted) {
          listener();
          return () => {};
        }
        listeners.add(listener);
        return () => { listeners.delete(listener); };
      },
    } satisfies NativeQueueAbortSignal,
    abort() {
      if (aborted) return;
      aborted = true;
      for (const listener of [...listeners]) {
        try { listener(); } catch { /* ignore */ }
      }
      listeners.clear();
    },
  };
}

export async function withNativeSessionQueue<T>(
  accountId: string,
  sessionId: string,
  operation: () => Promise<T>,
  options?: { signal?: NativeQueueAbortSignal },
): Promise<T> {
  const key = `${accountId}::${sessionId}`;
  const previous = tails.get(key) || Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>(resolve => { release = resolve; });
  let released = false;
  const releaseOnce = () => {
    if (released) return;
    released = true;
    release();
    if (tails.get(key) === current) tails.delete(key);
  };
  tails.set(key, current);
  const signal = options?.signal;
  if (signal?.aborted) {
    releaseOnce();
    return undefined as T;
  }

  let abortUnsub: (() => void) | undefined;
  const abortPromise = signal?.onAbort
    ? new Promise<T>(resolve => {
        abortUnsub = signal.onAbort!(() => {
          releaseOnce();
          resolve(undefined as T);
        });
      })
    : null;

  try {
    if (abortPromise) {
      await Promise.race([previous.catch(() => undefined), abortPromise]);
    } else {
      await previous.catch(() => undefined);
    }
    if (signal?.aborted) {
      releaseOnce();
      return undefined as T;
    }
    const opPromise = operation();
    if (abortPromise) {
      // Prevent late unhandled rejections when a hung native request settles after abort.
      opPromise.catch(() => undefined);
      return await Promise.race([opPromise, abortPromise]);
    }
    return await opPromise;
  } finally {
    abortUnsub?.();
    releaseOnce();
  }
}
