/** Transport lifetime is independent of a Hermes run's lifetime. */
export type RunSnapshot = {
  status: string; text?: string; tool?: string; toolHistory?: { name: string; status: 'running' | 'done' }[]; error?: string; sessionId?: string; longPoll?: boolean;
};
export type TurnWatch = { pause(): void; resume(): void; detach(): void; stop(): void };

export function watchTurn<T extends RunSnapshot = RunSnapshot>(
  transport: {
    start(): Promise<T>;
    read(): Promise<T>;
    stop(): Promise<unknown>;
    stream?: (handlers: { snapshot(run: T): void; unsupported(): void; closed(): void }) => () => void;
  },
  handlers: { snapshot(run: T): void; done(text: string, status: 'completed' | 'cancelled'): void; error(error: unknown): void; reconnecting?(): void },
  clock = { later: (fn: () => void, ms: number) => setTimeout(fn, ms), cancel: (id: ReturnType<typeof setTimeout>) => clearTimeout(id) },
): TurnWatch {
  let accepted = false, ended = false, paused = false, busy = false, wake = false, failures = 0;
  let lastText = '', lastTool = '', idlePolls = 0, lastChanged = false, lastLongPoll = false, lastElapsed = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let closeStream: (() => void) | undefined;
  let streamUnsupported = false;
  let streamDropsWithoutProgress = 0;
  let stopRequested = false, stopAcknowledged = false;
  const clear = () => { if (timer !== undefined) clock.cancel(timer); timer = undefined; };
  const dropStream = () => {
    const close = closeStream;
    closeStream = undefined;
    close?.();
  };
  const consume = (run: T) => {
    if (ended) return;
    const nextText = run.text || '';
    const nextTool = run.tool || '';
    lastLongPoll = run.longPoll === true;
    if (nextText !== lastText || nextTool !== lastTool) {
      lastText = nextText;
      lastTool = nextTool;
      idlePolls = 0;
      lastChanged = true;
    } else {
      idlePolls++;
      lastChanged = false;
    }
    handlers.snapshot(run);
    if (run.status === 'completed') { ended = true; dropStream(); clear(); handlers.done(run.text || '', 'completed'); }
    else if (['failed', 'interrupted', 'unknown'].includes(run.status)) {
      ended = true; dropStream(); clear(); handlers.error({ code: 'turn_failed', message: run.error || run.status });
    } else if (run.status === 'cancelled') { ended = true; dropStream(); clear(); handlers.done(run.text || '', 'cancelled'); }
  };
  const attachStream = (): boolean => {
    if (!transport.stream || streamUnsupported || closeStream || ended || paused || stopRequested) return false;
    let active = true;
    let sawProgressOnStream = false;
    closeStream = transport.stream({
      snapshot: run => {
        if (!active || ended) return;
        failures = 0;
        if ((run.text || '') !== lastText || (run.tool || '') !== lastTool) {
          sawProgressOnStream = true;
          streamDropsWithoutProgress = 0;
        }
        consume(run);
      },
      unsupported: () => {
        if (!active) return;
        active = false;
        closeStream = undefined;
        streamUnsupported = true;
        if (!ended && !paused) void tick();
      },
      closed: () => {
        if (!active) return;
        active = false;
        closeStream = undefined;
        if (!sawProgressOnStream) {
          streamDropsWithoutProgress += 1;
          if (streamDropsWithoutProgress >= 2) streamUnsupported = true;
        }
        if (!ended && !paused) {
          timer = clock.later(() => { void tick(); }, 150);
        }
      },
    });
    return Boolean(closeStream);
  };
  const tick = async () => {
    clear();
    if (ended || paused) return;
    if (busy) { wake = true; return; }
    busy = true;
    const startedAt = Date.now();
    try {
      const run = await (accepted ? transport.read() : transport.start());
      lastElapsed = Date.now() - startedAt;
      accepted = true;
      failures = 0;
      if (ended) return;
      consume(run);
      if (!ended && stopRequested && !stopAcknowledged) {
        const result = await transport.stop();
        stopAcknowledged = true;
        // The acknowledgement may still say "running". Only a terminal
        // snapshot ends observation; a lost response retries the same stop.
        if (result && typeof result === 'object' && 'status' in result && typeof result.status === 'string') consume(result as T);
      }
    } catch (error) {
      if (ended) return;
      const fault = error as { status?: number; code?: string };
      if (fault.status && fault.status < 500 && ![408, 429].includes(fault.status)) {
        ended = true; dropStream(); handlers.error(error);
      } else {
        failures++; handlers.reconnecting?.();
      }
    } finally {
      busy = false;
      if (!ended && !paused) {
        if (accepted && !failures && !stopRequested && attachStream()) return;
        const immediateLongPoll = lastLongPoll && (lastChanged || lastElapsed >= 50);
        const pollDelay = immediateLongPoll ? 0 : (idlePolls <= 1 ? 250 : idlePolls === 2 ? 350 : idlePolls === 3 ? 500 : 750);
        const delay = wake ? 0 : failures ? Math.min(15000, 1000 * 2 ** Math.min(failures, 4)) : pollDelay;
        wake = false;
        timer = clock.later(() => { void tick(); }, delay);
      }
    }
  };
  void tick();
  return {
    pause() { paused = true; dropStream(); clear(); },
    resume() { if (ended) return; paused = false; void tick(); },
    detach() { ended = true; dropStream(); clear(); },
    stop() {
      if (ended || stopRequested) return;
      stopRequested = true;
      dropStream();
      if (!paused) void tick();
    },
  };
}
