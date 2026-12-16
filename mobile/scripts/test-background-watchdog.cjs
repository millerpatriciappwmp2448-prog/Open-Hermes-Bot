const assert = require('node:assert/strict');
const { test } = require('node:test');
require('./helpers/native-screen-harness.cjs');

const {
  createLivenessWatchdog,
  resetWatchdogForegroundStateForTests,
  resumeNativePendingOnForeground,
  setWatchdogForegroundState,
} = require('../src/store/helpers.ts');

test('createLivenessWatchdog excludes background-suspended time and grants foreground recovery grace', () => {
  const realDateNow = Date.now;
  const realSetInterval = global.setInterval;
  const realClearInterval = global.clearInterval;
  let now = 1_000_000;
  let tickFn = null;
  let cleared = false;

  Date.now = () => now;
  global.setInterval = fn => {
    tickFn = fn;
    return { unref() {} };
  };
  global.clearInterval = () => {
    cleared = true;
  };

  try {
    resetWatchdogForegroundStateForTests();
    let timedOut = 0;
    const stop = createLivenessWatchdog(() => 1_000_000, () => { timedOut += 1; }, 90_000, 300_000);
    assert.ok(typeof tickFn === 'function');

    // User switches to another app for 180 seconds (well past 90s idleMs)
    now += 10_000;
    setWatchdogForegroundState(false);
    now += 180_000;
    setWatchdogForegroundState(true);

    // Immediate tick on returning to foreground must NOT timeout during recovery grace window
    tickFn();
    assert.equal(timedOut, 0);

    // Advance in 10s foreground ticks past the 25s grace window: active foreground silence is ~40s < 90s -> still no timeout
    for (let i = 0; i < 4; i += 1) {
      now += 10_000;
      tickFn();
    }
    assert.equal(timedOut, 0);

    // Continue foreground silence until active foreground time reaches 90s -> timeout triggers
    for (let i = 0; i < 5; i += 1) {
      now += 10_000;
      tickFn();
    }
    assert.equal(timedOut, 1);
    assert.equal(cleared, true);
    stop();
  } finally {
    resetWatchdogForegroundStateForTests();
    Date.now = realDateNow;
    global.setInterval = realSetInterval;
    global.clearInterval = realClearInterval;
  }
});

test('resumeNativePendingOnForeground immediately schedules Muse backfill and resolves completed Cue turns from history', async () => {
  const subscribed = [];
  const backfills = [];
  const cueSockets = [];
  let cueResolved = '';

  const musePending = {
    'req-m1': {
      accountId: 'muse-acc-1',
      sessionId: 'sess-m1',
      userMessageId: 'msg-u1',
      lastDeltaAt: 100,
    },
  };
  const cuePending = {
    'cue-acc-1::sess-c1': {
      assistantId: 'a-c1',
      prompt: '查一下明天的日程',
      lastDeltaAt: 100,
      resolve: val => { cueResolved = val; },
    },
  };

  resumeNativePendingOnForeground({
    musePending,
    cuePending,
    ensureMuseSubscription: async acc => {
      subscribed.push(acc);
      return `muse-sub:${acc}`;
    },
    scheduleMuseHistoryBackfill: (reqId, acc, sid, userMsgId, delayMs) => {
      backfills.push({ reqId, acc, sid, userMsgId, delayMs });
    },
    startCueSocket: async (acc, sid) => {
      cueSockets.push({ acc, sid });
    },
    cueRequest: async () => ({
      status: 200,
      body: JSON.stringify({
        events: [
          { id: 'u1', role: 'user', text: '查一下明天的日程' },
          { id: 'b1', role: 'assistant', text: '明天上午 10 点有产品评审会议。' },
        ],
      }),
    }),
    isLazySessionId: () => false,
  });

  await new Promise(resolve => setTimeout(resolve, 20));

  assert.deepEqual(subscribed, ['muse-acc-1']);
  assert.deepEqual(backfills, [{ reqId: 'req-m1', acc: 'muse-acc-1', sid: 'sess-m1', userMsgId: 'msg-u1', delayMs: 150 }]);
  assert.deepEqual(cueSockets, [{ acc: 'cue-acc-1', sid: 'sess-c1' }]);
  assert.equal(cueResolved, '明天上午 10 点有产品评审会议。');
  assert.equal(cuePending['cue-acc-1::sess-c1'], undefined);
  assert.ok(musePending['req-m1'].lastDeltaAt > 100);
});
