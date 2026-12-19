const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const ts = require('typescript');
require.extensions['.ts'] = (mod, filename) => mod._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, filename);
const { watchTurn } = require('../src/turnRecovery.ts');

test('a suspended/failed phone connection resumes the SAME run, without failing or duplicating deltas', async () => {
  let starts = 0, reads = 0, fail = true;
  const snapshots = [], errors = [], done = [];
  const timers = new Map(); let tid = 0;
  const handle = watchTurn({
    start: async () => { starts++; return { status: 'running', text: '' }; },
    read: async () => { reads++; if (fail) throw { code: 'unreachable', status: 0 }; return { status: 'completed', text: 'full reply' }; },
    stop: async () => {},
  }, { snapshot: x => snapshots.push(x.text), done: x => done.push(x), error: x => errors.push(x) }, {
    later: fn => { timers.set(++tid, fn); return tid; }, cancel: id => timers.delete(id),
  });
  await new Promise(setImmediate);
  const tick = async () => { const [id, fn] = timers.entries().next().value; timers.delete(id); fn(); await new Promise(setImmediate); };
  await tick();
  assert.equal(errors.length, 0, 'a phone transport failure is not an agent failure');
  handle.pause();
  assert.equal(timers.size, 0);
  fail = false;
  handle.resume();
  await new Promise(setImmediate);
  assert.deepEqual(done, ['full reply']);
  assert.equal(starts, 1);
  assert.equal(reads, 2);
  assert.equal(timers.size, 0);
  assert.equal(errors.length, 0);
});

test('lost acceptance retries start with the same request identity; detach never stops server work', async () => {
  let starts = 0, stopped = 0;
  const timers = [];
  const handle = watchTurn({
    start: async () => { if (++starts === 1) throw { code: 'timeout' }; return { status: 'running', text: '' }; },
    read: async () => ({ status: 'running', text: '' }), stop: async () => { stopped++; },
  }, { snapshot() {}, done() {}, error() { assert.fail('transient'); } }, { later: fn => { timers.push(fn); return 1; }, cancel() {} });
  await new Promise(setImmediate);
  timers.shift()(); await new Promise(setImmediate);
  assert.equal(starts, 2);
  handle.detach();
  assert.equal(stopped, 0);
});

test('explicit stop calls host; permanent rejection is reported once', async () => {
  let stopped = 0, errors = 0;
  const handle = watchTurn({ start: async () => ({ status: 'running' }), read: async () => ({ status: 'running' }), stop: async () => { stopped++; } },
    { snapshot() {}, done() {}, error() {} });
  await new Promise(setImmediate);
  handle.stop(); await new Promise(setImmediate);
  assert.equal(stopped, 1);
  handle.detach();
  watchTurn({ start: async () => { throw { status: 401, code: 'unauthorized' }; }, read() {}, stop() {} },
    { snapshot() {}, done() {}, error() { errors++; } });
  await new Promise(setImmediate);
  assert.equal(errors, 1);
});

test('cancelled and completed runs keep distinct outcomes for reply notifications', async () => {
  const outcomes = [];
  for (const status of ['cancelled', 'completed']) {
    watchTurn({ start: async () => ({ status, text: 'partial' }), read() {}, stop() {} },
      { snapshot() {}, done: (text, state) => outcomes.push([text, state]), error() { assert.fail(); } });
    await new Promise(setImmediate);
  }
  assert.deepEqual(outcomes, [['partial', 'cancelled'], ['partial', 'completed']]);
});

function recoveryClock() {
  const timers = new Map(); let next = 0;
  return {
    later(fn) { timers.set(++next, fn); return next; }, cancel(id) { timers.delete(id); },
    size: () => timers.size,
    async tick() {
      const [id, fn] = timers.entries().next().value || [];
      assert.equal(typeof fn, 'function', 'pending work must keep its recovery timer');
      timers.delete(id); fn(); await new Promise(setImmediate);
    },
  };
}

test('a lost stop response keeps recovering the accepted run until cancellation is confirmed', async () => {
  let starts = 0, stopped = 0;
  const snapshots = [], done = [], errors = [], clock = recoveryClock();
  const handle = watchTurn({
    start: async () => { starts++; return { status: 'running', text: 'Partial' }; },
    read: async () => ({ status: 'running', text: 'Partial' }),
    stop: async () => { if (++stopped === 1) throw { status: 503 }; return { status: 'cancelled', text: 'Saved partial' }; },
  }, { snapshot: run => snapshots.push(run.status), done: (text, status) => done.push([text, status]), error: error => errors.push(error) }, clock);
  await new Promise(setImmediate);
  handle.stop(); await new Promise(setImmediate);
  assert.deepEqual(done, [], 'a failed stop is not cancellation');
  await clock.tick();
  assert.deepEqual(done, [['Saved partial', 'cancelled']]);
  assert.equal(starts, 1); assert.equal(stopped, 2); assert.deepEqual(errors, []);
  assert.equal(snapshots.at(-1), 'cancelled'); assert.equal(clock.size(), 0);
});

test('stop during acceptance waits for the same run and accepts a completed race without sending stop', async () => {
  let accept, stops = 0;
  const done = [], clock = recoveryClock();
  const handle = watchTurn({
    start: () => new Promise(resolve => { accept = resolve; }),
    read: async () => ({ status: 'running' }),
    stop: async () => { stops++; return { status: 'cancelled' }; },
  }, { snapshot() {}, done: (_, status) => done.push(status), error() { assert.fail(); } }, clock);
  handle.stop(); handle.stop();
  accept({ status: 'completed', text: 'Already finished' }); await new Promise(setImmediate);
  assert.deepEqual(done, ['completed']); assert.equal(stops, 0); assert.equal(clock.size(), 0);
});

test('a nonterminal stop acknowledgement polls status without repeated stop requests', async () => {
  let stopped = 0, reads = 0;
  const done = [], clock = recoveryClock();
  const handle = watchTurn({
    start: async () => ({ status: 'running' }),
    read: async () => ({ status: ++reads === 1 ? 'running' : 'cancelled' }),
    stop: async () => { stopped++; return { status: 'running' }; },
  }, { snapshot() {}, done: (_, status) => done.push(status), error() { assert.fail(); } }, clock);
  await new Promise(setImmediate); handle.stop(); await new Promise(setImmediate);
  assert.deepEqual(done, []);
  await clock.tick();
  assert.deepEqual(done, ['cancelled']); assert.equal(stopped, 1);
});

test('watchTurn polls quickly during streaming, backs off gently when idle, and snaps back on new deltas', async () => {
  const delays = [];
  const timers = new Map(); let next = 0;
  let step = 0;
  const responses = [
    { status: 'running', text: '' },
    { status: 'running', text: '' },
    { status: 'running', text: '' },
    { status: 'running', text: '' },
    { status: 'running', text: 'Hello' },
    { status: 'completed', text: 'Hello world' },
  ];
  const handle = watchTurn({
    start: async () => responses[step++],
    read: async () => responses[step++],
    stop: async () => {},
  }, { snapshot() {}, done() {}, error() { assert.fail(); } }, {
    later(fn, ms) { delays.push(ms); timers.set(++next, fn); return next; },
    cancel(id) { timers.delete(id); },
  });
  await new Promise(setImmediate);
  for (let i = 0; i < 5; i++) {
    const [id, fn] = timers.entries().next().value;
    timers.delete(id); fn(); await new Promise(setImmediate);
  }
  assert.deepEqual(delays, [250, 350, 500, 750, 250]);
  handle.detach();
});

test('watchTurn chains long-poll responses immediately at 0ms delay when deltas stream', async () => {
  const delays = [];
  const timers = new Map(); let next = 0;
  let step = 0;
  const responses = [
    { status: 'running', text: '', longPoll: true },
    { status: 'running', text: 'Hel', longPoll: true },
    { status: 'running', text: 'Hello', longPoll: true },
    { status: 'completed', text: 'Hello!', longPoll: true },
  ];
  const handle = watchTurn({
    start: async () => responses[step++],
    read: async () => responses[step++],
    stop: async () => {},
  }, { snapshot() {}, done() {}, error() { assert.fail(); } }, {
    later(fn, ms) { delays.push(ms); timers.set(++next, fn); return next; },
    cancel(id) { timers.delete(id); },
  });
  await new Promise(setImmediate);
  for (let i = 0; i < 3; i++) {
    const [id, fn] = timers.entries().next().value;
    timers.delete(id); fn(); await new Promise(setImmediate);
  }
  assert.deepEqual(delays, [250, 0, 0]);
  handle.detach();
});

test('watchTurn prefers live SSE stream and falls back cleanly to polling when unsupported or dropped', async () => {
  const snapshots = [], done = [];
  let reads = 0, closed = false;
  let handlersRef = null;
  const handle = watchTurn({
    start: async () => ({ status: 'running', text: '' }),
    read: async () => { reads++; return { status: 'completed', text: 'polled finish' }; },
    stream: handlers => {
      handlersRef = handlers;
      return () => { closed = true; };
    },
    stop: async () => {},
  }, {
    snapshot: run => snapshots.push(run.text || ''),
    done: (text, status) => done.push([text, status]),
    error: () => assert.fail('unexpected error'),
  });
  await new Promise(setImmediate);
  assert.ok(handlersRef, 'should attach SSE stream immediately after start');
  handlersRef.snapshot({ status: 'running', text: 'Fast ' });
  handlersRef.snapshot({ status: 'running', text: 'Fast SSE!' });
  handlersRef.snapshot({ status: 'completed', text: 'Fast SSE!' });
  assert.deepEqual(snapshots, ['', 'Fast ', 'Fast SSE!', 'Fast SSE!']);
  assert.deepEqual(done, [['Fast SSE!', 'completed']]);
  assert.equal(reads, 0, 'completed SSE turn should require zero poll reads');
  assert.equal(closed, true, 'completed turn should close its SSE handle');

  // Verify fallback on unsupported (e.g., older bridge returning 404)
  const fallbackDone = [];
  let fallbackReads = 0;
  const clock = recoveryClock();
  const handle2 = watchTurn({
    start: async () => ({ status: 'running', text: '' }),
    read: async () => { fallbackReads++; return { status: 'completed', text: 'from poll' }; },
    stream: handlers => {
      queueMicrotask(() => handlers.unsupported());
      return () => {};
    },
    stop: async () => {},
  }, {
    snapshot() {},
    done: (text, status) => fallbackDone.push([text, status]),
    error: () => assert.fail('fallback must not fail'),
  }, clock);
  await new Promise(setImmediate);
  assert.equal(fallbackReads, 1);
  assert.deepEqual(fallbackDone, [['from poll', 'completed']]);
  handle2.detach();

  // Verify dropped SSE stream schedules recovery timer and finishes cleanly
  const dropDone = [];
  let dropReads = 0;
  let dropStreamCalls = 0;
  const dropClock = recoveryClock();
  const handle3 = watchTurn({
    start: async () => ({ status: 'running', text: '' }),
    read: async () => { dropReads++; return { status: 'completed', text: 'after drop' }; },
    stream: handlers => {
      dropStreamCalls++;
      queueMicrotask(() => handlers.closed());
      return () => {};
    },
    stop: async () => {},
  }, {
    snapshot() {},
    done: (text, status) => dropDone.push([text, status]),
    error: () => assert.fail('stream drop must recover via poll'),
  }, dropClock);
  await new Promise(setImmediate);
  assert.equal(dropStreamCalls, 1);
  await dropClock.tick();
  assert.equal(dropReads, 1);
  assert.deepEqual(dropDone, [['after drop', 'completed']]);
  handle3.detach();
});

test('watchTurn stops re-attaching SSE after repeated zero-progress drops and stays on fast polling', async () => {
  let streamCalls = 0;
  let readCalls = 0;
  const done = [];
  const clock = recoveryClock();
  const handle = watchTurn({
    start: async () => ({ status: 'running', text: '' }),
    read: async () => {
      readCalls++;
      if (readCalls >= 3) return { status: 'completed', text: 'fast via poll', longPoll: true };
      return { status: 'running', text: `chunk-${readCalls}`, longPoll: true };
    },
    stream: handlers => {
      streamCalls++;
      queueMicrotask(() => handlers.closed());
      return () => {};
    },
    stop: async () => {},
  }, {
    snapshot() {},
    done: (text, status) => done.push([text, status]),
    error: () => assert.fail('unexpected error'),
  }, clock);
  await new Promise(setImmediate);
  assert.equal(streamCalls, 1);
  await clock.tick();
  assert.equal(streamCalls, 2);
  await clock.tick();
  await clock.tick();
  assert.equal(streamCalls, 2, 'should stop retrying stalled SSE after 2 zero-progress drops');
  assert.equal(readCalls, 3);
  assert.deepEqual(done, [['fast via poll', 'completed']]);
  handle.detach();
});
