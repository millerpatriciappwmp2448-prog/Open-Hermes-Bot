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
const ringtoneCalls = [];
const scheduledNotifCalls = [];
const cancelledNotifCalls = [];
const cloudVoiceCalls = [];
let cloudVoiceShouldSucceed = false;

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
            startInAppCallRingtone: async () => { ringtoneCalls.push('start'); return true; },
            stopInAppCallRingtone: async () => { ringtoneCalls.push('stop'); return true; },
            scheduleCallReminderNotification: async (...args) => { scheduledNotifCalls.push(args); return true; },
            cancelCallReminderNotification: async id => { cancelledNotifCalls.push(id); return true; },
          };
        }
        if (name === 'HermesMuse') {
          return {
            speakMuseCloudVoice: async (...args) => {
              cloudVoiceCalls.push(args);
              return cloudVoiceShouldSucceed;
            },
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
      maxSpeechInputLength: 4000,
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

  // Explicit proactive flag must also work when Muse assigns a raw server UUID as requestId.
  const proactiveWithUuid = await callReminder.handleMuseIncomingReplyNotice({
    host: 'native:muse',
    botId: 'm1',
    threadId: 'bot:m1',
    sessionId: 's1',
    requestId: 'msg-uuid-9876',
    name: 'Muse',
    preview: '云端定时早报送达',
    proactive: true,
  });
  assert.equal(proactiveWithUuid, true);
  assert.equal(nativeCalls.length, 3);

  // Scheduled task run mentioning a call triggers even without explicit [call] markers when enabled.
  await callReminder.updateCallReminderConfig({ museCallTriggerEnabled: true, museScheduledAutoCall: false });
  const taskRunCall = await callReminder.handleMuseIncomingReplyNotice({
    host: 'native:muse',
    botId: 'm1',
    threadId: 'bot:m1',
    sessionId: 's1',
    requestId: 'history:task-run:cron_1',
    name: 'Muse',
    preview: '打电话叫我起床 · completed',
    proactive: true,
  });
  assert.equal(taskRunCall, true);
  assert.equal(nativeCalls.length, 4);
});

test('parseNaturalCallSchedule & maybeTriggerMuseCallFromTurn support direct conversational call requests', async () => {
  secureStoreMap.clear();
  ringtoneCalls.length = 0;
  scheduledNotifCalls.length = 0;
  callReminder.__resetCallReminderStateForTests();
  const baseNow = new Date('2026-12-29T10:00:00').getTime();

  const rel = callReminder.parseNaturalCallSchedule('5分钟后给我打电话叫我开会', baseNow);
  assert.ok(rel);
  assert.equal(rel.isImmediate, false);
  assert.equal(rel.delayMs, 300_000);
  assert.equal(rel.title, '开会');

  const imm = callReminder.parseNaturalCallSchedule('现在立刻给我打个电话', baseNow);
  assert.ok(imm);
  assert.equal(imm.isImmediate, true);

  // Troubleshooting questions must never trigger phantom calls.
  assert.equal(callReminder.parseNaturalCallSchedule('为什么Muse不会主动给我打电话', baseNow), null);

  const scheduledRes = await callReminder.maybeTriggerMuseCallFromTurn({
    userText: '2分钟后打电话提醒我检查服务器',
    replyText: '好的，我会在两分钟后提醒你。',
    botId: 'm1',
    threadId: 'bot:m1',
    callerName: 'Muse',
    requestId: 'nat-1',
  });
  assert.equal(scheduledRes?.kind, 'scheduled');
  assert.equal(scheduledNotifCalls.length, 1);

  const nativeCalls = [];
  triggerImpl = async (...args) => {
    nativeCalls.push(args);
    return { ok: true };
  };
  const immediateRes = await callReminder.maybeTriggerMuseCallFromTurn({
    userText: '现在马上给我打电话',
    replyText: '好的，马上为你接通。',
    botId: 'm1',
    threadId: 'bot:m1',
    callerName: 'Muse',
    requestId: 'nat-2',
  });
  assert.equal(immediateRes?.kind, 'immediate');
  assert.equal(nativeCalls.length, 1);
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
  ringtoneCalls.length = 0;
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
  assert.ok(ringtoneCalls.includes('start'), 'In-app fallback ringing must start ringtone playback');

  // Answering plays Muse cloud voice when accountId is available and falls back to local TTS cleanly.
  cloudVoiceCalls.length = 0;
  cloudVoiceShouldSucceed = true;
  const museRes = await callReminder.fireCallReminderNow({
    title: '重要提醒',
    message: '用 Muse 自己声音叫你',
    callerName: 'Muse',
    source: 'agent',
    threadId: 'bot:m1',
    botId: 'm1',
    accountId: 'muse-acc-1',
  });
  callReminder.__dispatchCallReminderNativeEventForTests({
    event: 'ended',
    callId: museRes.item.id,
    callerName: 'Muse',
    reason: 'failed:com.apple.CallKit.error.incomingcall error 1',
    timestampMs: Date.now(),
  });
  callReminder.answerInAppCallReminder();
  await new Promise(resolve => setTimeout(resolve, 25));
  assert.ok(cloudVoiceCalls.some(args => args[0] === 'muse-acc-1' && String(args[2]).includes('用 Muse 自己声音叫你')));
  cloudVoiceShouldSucceed = false;

  // CallKit answered on non-China iPhone hands off directly into live Muse voice conversation.
  const handoffs = [];
  const clearHandoff = callReminder.setCallAnsweredVoiceHandoff(item => handoffs.push(item));
  callReminder.__dispatchCallReminderNativeEventForTests({
    event: 'answered',
    callId: museRes.item.id,
    callerName: 'Muse',
    reason: 'answered',
    timestampMs: Date.now(),
  });
  clearHandoff();
  assert.equal(handoffs.length, 1);
  assert.equal(handoffs[0].threadId, 'bot:m1');

  // Re-test fallback local speech when no cloud voice account is available.
  const localRes = await callReminder.fireCallReminderNow({
    title: '本地兜底提醒',
    message: '该出发去机场了',
    callerName: 'Hermes',
    forceInApp: true,
  });
  assert.equal(localRes.ok, true);
  callReminder.answerInAppCallReminder();
  await new Promise(resolve => setTimeout(resolve, 25));
  assert.ok(ringtoneCalls.includes('stop'), 'Answering call must stop ringtone playback');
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

test('UI wiring contracts for IncomingCallOverlay, VoiceCallModal, App, and CallReminderScreen', () => {
  const overlaySrc = fs.readFileSync(path.join(root, 'src/components/IncomingCallOverlay.tsx'), 'utf8');
  assert.match(overlaySrc, /if \(!inAppCall\) return null;/);
  assert.match(overlaySrc, /startVoiceCall\?\.\(thread\.id/);
  assert.match(overlaySrc, /prewarmOfficialVoiceCall/);
  assert.match(overlaySrc, /animated=\{false\}/);

  const voiceModalSrc = fs.readFileSync(path.join(root, 'src/components/VoiceCallModal.tsx'), 'utf8');
  assert.match(voiceModalSrc, /incomingReminder/);

  const callReminderSrc = fs.readFileSync(path.join(root, 'src/callReminder.ts'), 'utf8');
  assert.match(callReminderSrc, /speakCallReply/);

  const appSrc = fs.readFileSync(path.join(root, 'App.tsx'), 'utf8');
  assert.match(appSrc, /<IncomingCallOverlay navigation=\{navigation\} ready=\{navigationReady\} \/>/);

  const screenSrc = fs.readFileSync(path.join(root, 'src/screens/CallReminderScreen.tsx'), 'utf8');
  assert.match(screenSrc, /museCallTriggerEnabled/);
  assert.match(screenSrc, /museScheduledAutoCall/);
  assert.match(screenSrc, /forceInApp:\s*true/);
  assert.match(screenSrc, /call-reminder-teach-/);

  const swiftCallEngine = fs.readFileSync(path.join(root, 'modules/hermes-core/Sources/HermesCallReminderEngine.swift'), 'utf8');
  assert.match(swiftCallEngine, /func startInAppRingtone\(/);
  assert.match(swiftCallEngine, /func scheduleCallNotification\(/);
  assert.match(swiftCallEngine, /interruptionLevel = \.timeSensitive/);
});

test.after(() => {
  Module._load = originalLoad;
  global.fetch = originalFetch;
});
