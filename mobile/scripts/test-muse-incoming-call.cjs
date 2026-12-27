const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');

const ts = require('typescript');
require.extensions['.ts'] = (mod, filename) => mod._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText, filename);

const root = path.resolve(__dirname, '..');
const secureStoreMap = new Map();
const speechCalls = [];
const fetchCalls = [];
const originalFetch = global.fetch;
const originalLoad = Module._load;

let triggerImpl = async () => ({ ok: true });

Module._load = function (request, parent, isMain) {
  if (request === 'react-native') {
    return {
      Platform: { OS: 'ios', select: obj => obj.ios ?? obj.default },
      AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) },
    };
  }
  if (request === 'expo-secure-store') {
    return {
      getItemAsync: async k => (secureStoreMap.has(k) ? secureStoreMap.get(k) : null),
      setItemAsync: async (k, v) => { secureStoreMap.set(k, String(v)); },
    };
  }
  if (request === 'expo-modules-core') {
    return {
      requireNativeModule: name => {
        if (name === 'HermesPilot') {
          return {
            triggerIncomingCallReminder: (...args) => triggerImpl(...args),
            endIncomingCallReminder: async () => true,
          };
        }
        return {};
      },
      EventEmitter: class {
        addListener() { return { remove() {} }; }
      },
    };
  }
  if (request === 'expo-speech') {
    return {
      stop: async () => { speechCalls.push({ op: 'stop' }); },
      speak: (text, opts) => { speechCalls.push({ op: 'speak', text, opts }); },
    };
  }
  return originalLoad.call(this, request, parent, isMain);
};

global.fetch = async (url, init) => {
  fetchCalls.push({ url: String(url), init });
  return { ok: true, status: 200, text: async () => 'ok' };
};

const callReminder = require(path.join(root, 'src/callReminder.ts'));
const { createReplyNotifier, onReplyCompleted } = require(path.join(root, 'src/replyNotifications.ts'));

test('parseMuseCallTrigger detects explicit markers, strips markdown, and respects proactive auto-call mode', () => {
  assert.equal(callReminder.parseMuseCallTrigger('普通聊天消息，不应拨号').triggered, false);

  const marked = callReminder.parseMuseCallTrigger('[call] **准备开会**，查看 [会议纪要](https://example.com)');
  assert.equal(marked.triggered, true);
  assert.equal(marked.message, '准备开会 ，查看 会议纪要');

  const emoji = callReminder.parseMuseCallTrigger('📞 该吃药了');
  assert.equal(emoji.triggered, true);
  assert.equal(emoji.message, '该吃药了');

  const cnLabel = callReminder.parseMuseCallTrigger('来电提醒：晚上 9 点检查部署');
  assert.equal(cnLabel.triggered, true);
  assert.equal(cnLabel.message, '晚上 9 点检查部署');

  const proactiveOff = callReminder.parseMuseCallTrigger('你的定时简报已生成', { isProactive: true, autoCallScheduled: false });
  assert.equal(proactiveOff.triggered, false);

  const proactiveOn = callReminder.parseMuseCallTrigger('你的定时简报已生成', { isProactive: true, autoCallScheduled: true });
  assert.equal(proactiveOn.triggered, true);
  assert.equal(proactiveOn.message, '你的定时简报已生成');
});

test('handleMuseIncomingReplyNotice triggers on native:muse, deduplicates, ignores non-Muse, and honors config', async () => {
  secureStoreMap.clear();
  callReminder.__resetCallReminderStateForTests();
  const nativeCalls = [];
  triggerImpl = async (...args) => {
    nativeCalls.push(args);
    return { ok: true };
  };

  const nonMuse = await callReminder.handleMuseIncomingReplyNotice({
    host: 'native:cue',
    botId: 'b1',
    threadId: 'bot:b1',
    sessionId: 's1',
    requestId: 'r1',
    name: 'Cue',
    preview: '[call] 不应触发',
  });
  assert.equal(nonMuse, false);
  assert.equal(nativeCalls.length, 0);

  const ok = await callReminder.handleMuseIncomingReplyNotice({
    host: 'native:muse',
    botId: 'm1',
    threadId: 'bot:m1',
    sessionId: 's1',
    requestId: 'idle:1',
    name: 'Muse',
    preview: '[call] 10 分钟后开会',
  });
  assert.equal(ok, true);
  assert.equal(nativeCalls.length, 1);
  assert.equal(nativeCalls[0][1], 'Muse');
  assert.equal(nativeCalls[0][2], '10 分钟后开会');

  // Duplicate requestId must not ring twice.
  const dup = await callReminder.handleMuseIncomingReplyNotice({
    host: 'native:muse',
    botId: 'm1',
    threadId: 'bot:m1',
    sessionId: 's1',
    requestId: 'idle:1',
    name: 'Muse',
    preview: '[call] 10 分钟后开会',
  });
  assert.equal(dup, false);
  assert.equal(nativeCalls.length, 1);

  // Scheduled auto-call fires on unmarked proactive idle/history message when enabled.
  await callReminder.updateCallReminderConfig({ museCallTriggerEnabled: false, museScheduledAutoCall: true });
  const explicitWhileDisabled = await callReminder.handleMuseIncomingReplyNotice({
    host: 'native:muse',
    botId: 'm1',
    threadId: 'bot:m1',
    sessionId: 's1',
    requestId: 'req:2',
    name: 'Muse',
    preview: '[call] 普通回复禁用时不应触发',
  });
  assert.equal(explicitWhileDisabled, false);

  const scheduled = await callReminder.handleMuseIncomingReplyNotice({
    host: 'native:muse',
    botId: 'm1',
    threadId: 'bot:m1',
    sessionId: 's1',
    requestId: 'history:msg-9',
    name: 'Muse',
    preview: '早安，今日任务清单已准备好',
  });
  assert.equal(scheduled, true);
  assert.equal(nativeCalls.length, 2);
});

test('onReplyCompleted fires for viewing-thread Muse replies without changing notifier return status', async () => {
  const seen = [];
  const unsub = onReplyCompleted(n => seen.push(n));
  const notifier = createReplyNotifier({
    state: () => ({ enabled: true, foreground: true, viewingThread: 'bot:m1' }),
    allowed: async () => true,
    present: async () => undefined,
  });
  const outcome = await notifier.complete({
    host: 'native:muse',
    botId: 'm1',
    threadId: 'bot:m1',
    sessionId: 's1',
    requestId: 'req-live-1',
    name: 'Muse',
    preview: '[call] 立刻提醒我',
  });
  unsub();
  assert.equal(outcome, 'viewing');
  assert.equal(seen.length, 1);
  assert.equal(seen[0].requestId, 'req-live-1');
});

test('China-iPhone CallKit rejection falls back to full-screen in-app ringing, TTS answer, and timeout webhook fallback', async () => {
  secureStoreMap.clear();
  speechCalls.length = 0;
  fetchCalls.length = 0;
  callReminder.__resetCallReminderStateForTests();
  await callReminder.updateCallReminderConfig({
    fallbackMode: 'callkit',
    autoFallbackOnMiss: true,
    webhookUrl: 'https://example.com/call-hook',
    repeatCount: 2,
  });

  let latestSnap = null;
  const unsub = callReminder.useCallReminders ? null : null;
  void unsub;

  triggerImpl = async () => ({ ok: true });
  const res = await callReminder.fireCallReminderNow({
    title: '重要提醒',
    message: '该出发去机场了',
    callerName: 'Muse',
    source: 'agent',
    threadId: 'bot:m1',
    botId: 'm1',
  });
  assert.equal(res.ok, true);

  // Simulate iOS CH/A CallKit rejection event.
  callReminder.__dispatchCallReminderNativeEventForTests({
    event: 'ended',
    callId: res.item.id,
    callerName: 'Muse',
    reason: 'failed:com.apple.CallKit.error.incomingcall error 1',
    timestampMs: Date.now(),
  });

  // Answering plays TTS readout inside the app.
  callReminder.answerInAppCallReminder();
  assert.ok(speechCalls.some(c => c.op === 'speak' && c.text.includes('该出发去机场了')));

  // Unanswered timeout on a new in-app call triggers external webhook fallback.
  const res2 = await callReminder.fireCallReminderNow({
    title: '二次提醒',
    message: '请查看部署状态',
    callerName: 'Muse',
    forceInApp: true,
  });
  assert.equal(res2.ok, true);
  callReminder.dismissInAppCallReminder('timeout');
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(fetchCalls.length, 1);
  assert.equal(fetchCalls[0].url, 'https://example.com/call-hook');
  void latestSnap;
});

test('UI wiring contracts for IncomingCallOverlay, App, and CallReminderScreen', () => {
  const overlaySrc = fs.readFileSync(path.join(root, 'src/components/IncomingCallOverlay.tsx'), 'utf8');
  assert.match(overlaySrc, /if \(!inAppCall\) return null;/);
  assert.match(overlaySrc, /startVoiceCall\?\.\(thread\.id\)/);
  assert.match(overlaySrc, /animated=\{false\}/);

  const appSrc = fs.readFileSync(path.join(root, 'App.tsx'), 'utf8');
  assert.match(appSrc, /<IncomingCallOverlay navigation=\{navigation\} ready=\{navigationReady\} \/>/);

  const screenSrc = fs.readFileSync(path.join(root, 'src/screens/CallReminderScreen.tsx'), 'utf8');
  assert.match(screenSrc, /museCallTriggerEnabled/);
  assert.match(screenSrc, /museScheduledAutoCall/);
  assert.match(screenSrc, /forceInApp:\s*true/);
});

test.after(() => {
  Module._load = originalLoad;
  global.fetch = originalFetch;
});
