const assert = require('node:assert/strict');
const { test, afterEach } = require('node:test');
const React = require('react');
const { act, create } = require('react-test-renderer');
const harness = require('./helpers/native-screen-harness.cjs');
const { ReplyNotificationRouter } = require('../src/components/ReplyNotificationRouter.tsx');
const run = { kind: 'hermes-reply', host: 'https://host.test', botId: 'atlas', threadId: 'bot:atlas', sessionId: 's1', requestId: 'r1', name: 'Atlas' };
const trees = new Set();
afterEach(async () => { for (const tree of trees) await act(async () => tree.unmount()); trees.clear(); });
test('notification tap waits for connection restore and opens the matching session exactly once', async () => {
  const calls = [];
  const navigation = { isReady: () => true, navigate: (...args) => calls.push(args) };
  const store = { connection: { status: 'connecting', url: run.host }, threads: [] };
  harness.setStore(store);
  const element = () => React.createElement(ReplyNotificationRouter, { navigation, ready: true });
  let tree;
  await act(async () => { tree = create(element()); }); trees.add(tree);
  const tap = async notice => { await act(async () => harness.notificationCalls.listener({
    actionIdentifier: 'default', notification: { request: { content: { data: notice } } },
  })); };
  await tap(run);
  assert.equal(calls.length, 0);
  store.connection = { status: 'connected', url: run.host };
  store.threads = [{ id: run.threadId, botId: run.botId, sessionId: run.sessionId, name: 'Atlas' }];
  await act(async () => tree.update(element()));
  assert.deepEqual(calls, [['Chat', { threadId: run.threadId }]]);
  await tap(run);
  assert.equal(calls.length, 1);
  await tap({ ...run, requestId: 'r2', sessionId: 'old-session' });
  assert.deepEqual(calls.at(-1), ['SessionTranscript', { botId: 'atlas', sessionId: 'old-session', title: 'Atlas' }]);
  await tap({ ...run, host: 'https://other.test', requestId: 'wrong-host' });
  assert.equal(calls.length, 2, 'a notification for another paired host cannot open this host');
  await tap({ ...run, threadId: 'bot:deleted', botId: 'deleted', requestId: 'gone' });
  assert.equal(calls.length, 2, 'removed agents do not crash or navigate');
  await act(async () => tree.unmount()); trees.delete(tree);
  assert.equal(harness.notificationCalls.listener, undefined, 'listener released on unmount');
});

test('group reply taps open only the matching host-owned member session', async () => {
  const calls = [];
  const group = { ...run, threadId: 'g-work', groupId: 'g-work' };
  const store = { connection: { status: 'connected', url: run.host }, threads: [
    { id: 'g-work', groupId: 'g-work', kind: 'group', botId: 'another', members: ['atlas', 'another'], memberSessions: { atlas: 's1', another: 's2' }, name: 'Work' },
  ] };
  harness.setStore(store);
  let tree;
  await act(async () => { tree = create(React.createElement(ReplyNotificationRouter, { navigation: { isReady: () => true, navigate: (...args) => calls.push(args) }, ready: true })); }); trees.add(tree);
  const tap = async notice => { await act(async () => harness.notificationCalls.listener({ actionIdentifier: 'default', notification: { request: { content: { data: notice } } } })); };
  await tap(group);
  assert.deepEqual(calls, [['Chat', { threadId: 'g-work' }]]);
  await tap({ ...group, sessionId: 'wrong-session', requestId: 'wrong' });
  await tap({ ...group, botId: 'removed', requestId: 'removed' });
  assert.equal(calls.length, 1);
});

test('native Muse and Cue reply notifications navigate to chat even while Hermes bridge is offline', async () => {
  const calls = [];
  const museNotice = {
    kind: 'hermes-reply',
    host: 'native:muse',
    botId: 'native:muse:acc1',
    threadId: 'bot:native:muse:acc1',
    sessionId: 'muse-sess-1',
    requestId: 'req-muse-1',
    name: 'Muse',
  };
  harness.setStore({
    connection: { status: 'offline', url: '' },
    threads: [{ id: 'bot:native:muse:acc1', kind: 'bot', botId: 'native:muse:acc1', sessionId: 'muse-sess-1', name: 'Muse' }],
  });
  let tree;
  await act(async () => {
    tree = create(React.createElement(ReplyNotificationRouter, {
      navigation: { isReady: () => true, navigate: (...args) => calls.push(args) },
      ready: true,
    }));
  });
  trees.add(tree);
  await act(async () => harness.notificationCalls.listener({
    actionIdentifier: 'default',
    notification: { request: { content: { data: museNotice } } },
  }));
  assert.deepEqual(calls, [['Chat', { threadId: 'bot:native:muse:acc1' }]]);
});
