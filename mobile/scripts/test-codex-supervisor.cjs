const assert = require('node:assert/strict');
const { test, afterEach } = require('node:test');
const React = require('react');
const { act, create } = require('react-test-renderer');
const harness = require('./helpers/native-screen-harness.cjs');
const { CodexSupervisorScreen } = require('../src/screens/CodexSupervisorScreen.tsx');
const { NativeAccountsScreen } = require('../src/screens/NativeAccountsScreen.tsx');
const { PrimaryButton } = require('../src/components/UI.tsx');
const { t, getLanguagePreference, setLanguagePreference } = require('../src/i18n');
const trees = new Set();
const textOf = tree => JSON.stringify(tree.toJSON());
const press = (tree, label) => tree.root.findAllByType('Pressable').find(node =>
  node.props.accessibilityLabel === label || node.findAllByType('Text').some(text => text.props.children === label));
const chatInput = tree => tree.root.findAllByType('TextInput').find(node => node.props.placeholder === t('输入消息，直接发送到 Codex'));
let calls;
function fixture(overrides = {}) {
  calls = [];
  harness.setStore({ connection: { status: 'connected', url: 'http://bridge' }, bots: [
    { id: 'default', name: 'Other agent' },
    { id: 'codex-supervisor', name: 'Codex reviewer', capabilities: ['codex-supervisor'] },
  ], modelPicks: {},
    loadCodexStatus: async () => ({ enabled: false, state: 'stopped', events: [] }),
    loadCodexChats: async () => [{ id: 'chat', title: 'Existing Codex task', status: { type: 'active' } }],
    loadCodexMessages: async () => ({ messages: [] }),
    sendCodexMessage: async () => ({ status: 'sent' }),
    startCodexWatch: async spec => { calls.push(spec); return { enabled: true, state: 'watching', spec }; },
    pauseCodexWatch: async () => { calls.push('pause'); return { enabled: false, state: 'paused' }; },
    ...overrides });
}
async function mount(threadId) {
  let tree;
  await act(async () => { tree = create(React.createElement(CodexSupervisorScreen, { route: { params: threadId ? { threadId } : undefined }, navigation: harness.navigation }), { createNodeMock: harness.createNodeMock }); });
  await act(async () => new Promise(resolve => setTimeout(resolve, 20)));
  trees.add(tree); return tree;
}
afterEach(async () => { await act(async () => { for (const tree of trees) tree.unmount(); }); trees.clear(); });

test('native supervisor starts the selected active chat once and pauses without extra confirmation', async () => {
  fixture(); const tree = await mount();
  assert.ok(textOf(tree).includes('Existing Codex task'), textOf(tree).slice(0, 1400));
  const choice = tree.root.findAllByType('Pressable').find(node => textOf({ toJSON: () => node.findAllByType('Text').map(n => n.props.children) }).includes('Existing Codex task'));
  await act(async () => { choice.props.onPress(); });
  await act(async () => { tree.root.findAllByType('TextInput').find(node => node.props.accessibilityLabel === t('目标与监督指令')).props.onChangeText('Finish the fix and run tests'); });
  const start = tree.root.findAllByType(PrimaryButton).find(node => node.props.label === t('开始监督'));
  assert.equal(start.props.disabled, false);
  await act(async () => { await start.props.onPress(); });
  assert.equal(calls.length, 1); assert.equal(calls[0].threadId, 'chat'); assert.equal(calls[0].profile, 'codex-supervisor');
  assert.ok(!textOf(tree).includes('Other agent'), 'the supervisor does not ask for another agent');
  assert.equal(calls[0].goal, 'Finish the fix and run tests'); assert.equal(calls[0].reviewEnabled, true);
  const pause = tree.root.findAllByType(PrimaryButton).find(node => node.props.label === t('暂停监督'));
  await act(async () => { await pause.props.onPress(); });
  assert.equal(calls[1], 'pause'); assert.ok(textOf(tree).includes(t('已暂停')));
});

test('offline and failed companion connections show usable recovery without throwing', async () => {
  fixture({ connection: { status: 'offline', url: '' } });
  const offline = await mount(); assert.ok(textOf(offline).includes(t('连接服务器')));
  fixture({ loadCodexStatus: async () => { throw new Error('Companion is offline'); } });
  const failed = await mount(); assert.ok(textOf(failed).includes('Companion is offline'));
});

test('an existing watch restores its goal and model selection from the host', async () => {
  fixture({ loadCodexStatus: async () => ({ enabled: true, state: 'backoff', attempts: 7,
    spec: { threadId: 'chat', goal: 'Keep working', profile: 'codex-supervisor', reviewEnabled: true, model: 'chosen', provider: 'provider' },
    outbox: { status: 'planned', dueAt: Date.now() + 10000 }, review: { status: 'ready', analysis: 'Tests still fail', recommendation: 'Fix the failing assertion' } }) });
  const tree = await mount(); assert.equal(tree.root.findAllByType('TextInput').find(node => node.props.accessibilityLabel === t('目标与监督指令')).props.value, 'Keep working');
  for (const value of ['chosen', 'Tests still fail', 'Fix the failing assertion', t('等待自动重试')]) assert.ok(textOf(tree).includes(value), value);
});

test('restores the watched conversation and sends ambiguous messages without losing the draft or duplicating', async () => {
  const sent = [];
  let reads = 0;
  fixture({
    loadCodexStatus: async () => ({ enabled: true, state: 'watching',
      spec: { threadId: 'chat', goal: 'Keep working', profile: 'codex-supervisor', reviewEnabled: true } }),
    loadCodexMessages: async () => ({ messages: [{ role: 'assistant', content: `Confirmed ${++reads}` }] }),
    sendCodexMessage: async (id, prompt) => { sent.push([id, prompt]); return { status: 'ambiguous' }; },
  });
  const tree = await mount();
  await act(async () => { press(tree, 'Existing Codex task').props.onPress(); });
  await act(async () => { press(tree, t('查看并控制这个 Codex 会话')).props.onPress(); });
  assert.match(textOf(tree), /Confirmed \d+/);
  const input = tree.root.findAllByType('TextInput').find(node => node.props.placeholder === t('输入消息，直接发送到 Codex'));
  assert.ok(input);
  await act(async () => { input.props.onChangeText('Continue this exact task'); });
  const button = tree.root.findAllByType('Pressable').find(node => node.findAllByType('Text').some(text => text.props.children === t('发送')));
  await act(async () => { await button.props.onPress(); });
  assert.deepEqual(sent, [['chat', 'Continue this exact task']]);
  assert.equal(tree.root.findAllByType('TextInput').find(node => node.props.placeholder === t('输入消息，直接发送到 Codex')).props.value, 'Continue this exact task');
  assert.ok(textOf(tree).includes(t('消息可能已经送达，请刷新确认，不要重复发送。')));
});

test('a chat-list failure preserves the active watch and its pause control', async () => {
  fixture({ loadCodexStatus: async () => ({ enabled: true, state: 'watching',
    spec: { threadId: 'chat', goal: 'Keep working', profile: 'codex-supervisor', reviewEnabled: true } }),
    loadCodexChats: async () => { throw new Error('Desktop connection unavailable'); } });
  const tree = await mount();
  assert.ok(textOf(tree).includes('Desktop connection unavailable'));
  assert.equal(tree.root.findAllByType('TextInput').find(node => node.props.accessibilityLabel === t('目标与监督指令')).props.value, 'Keep working');
  assert.ok(tree.root.findAllByType(PrimaryButton).some(n => n.props.label === t('暂停监督')));
  assert.ok(!textOf(tree).includes(t('未读取到 Codex 会话，请启动电脑上的连接服务并刷新。')));
});

test('missing supervisor never silently uses the primary agent', async () => {
  fixture({ bots: [{ id: 'default', name: 'Other agent' }] });
  const tree = await mount();
  const start = tree.root.findAllByType(PrimaryButton).find(n => n.props.label === t('开始监督'));
  assert.equal(start.props.disabled, true);
  assert.ok(!textOf(tree).includes('Other agent'));
});

test('rapid start presses and unchanged saved settings cannot submit duplicate watches', async () => {
  let accept;
  let host = { enabled: false, state: 'stopped', events: [] };
  fixture({ loadCodexStatus: async () => host,
    startCodexWatch: spec => { calls.push(spec); return new Promise(resolve => { accept = () => { host = { ...host, enabled: true, state: 'watching', spec }; resolve(host); }; }); } });
  const tree = await mount();
  const choice = tree.root.findAllByType('Pressable').find(node => node.props.accessibilityRole === 'radio' && node.findAllByType('Text').some(text => text.props.children === 'Existing Codex task'));
  await act(async () => { choice.props.onPress(); tree.root.findAllByType('TextInput').find(node => node.props.accessibilityLabel === t('目标与监督指令')).props.onChangeText('Finish and check'); });
  const start = tree.root.findAllByType(PrimaryButton).find(node => node.props.label === t('开始监督'));
  await act(async () => { start.props.onPress(); start.props.onPress(); });
  assert.equal(calls.length, 1);
  await act(async () => { accept(); });
  const saved = tree.root.findAllByType(PrimaryButton).find(node => node.props.label === t('保存监督设置'));
  assert.equal(saved.props.disabled, true);
  await act(async () => { saved.props.onPress(); });
  assert.equal(calls.length, 1);
  await act(async () => { tree.root.findAllByType('TextInput').find(node => node.props.accessibilityLabel === t('目标与监督指令')).props.onChangeText('Finish and run the integration checks'); });
  assert.equal(tree.root.findAllByType(PrimaryButton).find(node => node.props.label === t('保存监督设置')).props.disabled, false);
});

test('chat polling recovers after the first failure without discarding the edited watch', async context => {
  context.mock.timers.enable({ apis: ['setInterval'] });
  let reads = 0;
  fixture({
    loadCodexStatus: async () => ({ enabled: false, state: 'paused',
      spec: { threadId: 'chat', goal: 'Original goal', profile: 'codex-supervisor', reviewEnabled: true } }),
    loadCodexChats: async () => {
      if (++reads === 1) throw new Error('Temporary tunnel failure');
      return [{ id: 'chat', title: 'Recovered Codex task' }];
    },
  });
  const tree = await mount();
  assert.ok(textOf(tree).includes('Temporary tunnel failure'));
  await act(async () => { tree.root.findAllByType('TextInput').find(node => node.props.accessibilityLabel === t('目标与监督指令')).props.onChangeText('Keep my edited goal'); });
  await act(async () => { context.mock.timers.tick(10000); });
  assert.equal(reads, 2);
  assert.ok(textOf(tree).includes('Recovered Codex task'));
  assert.ok(!textOf(tree).includes('Temporary tunnel failure'));
  assert.equal(tree.root.findAllByType('TextInput').find(node => node.props.accessibilityLabel === t('目标与监督指令')).props.value, 'Keep my edited goal');
  const choice = tree.root.findAllByType('Pressable').find(node => node.props.accessibilityRole === 'radio');
  assert.equal(choice.props.accessibilityState.selected, true);
  assert.deepEqual(calls, [], 'recovering the list must not start supervision');
});

test('a slow status request does not block the chat list or its later refresh', async context => {
  context.mock.timers.enable({ apis: ['setInterval'] });
  let finishStatus;
  let reads = 0;
  fixture({
    loadCodexStatus: () => new Promise(resolve => { finishStatus = resolve; }),
    loadCodexChats: async () => [{ id: 'chat', title: `Codex task ${++reads}` }],
  });
  const tree = await mount();
  assert.ok(textOf(tree).includes('Codex task 1'));
  await act(async () => { context.mock.timers.tick(10000); });
  assert.ok(textOf(tree).includes('Codex task 2'));
  await act(async () => { finishStatus({ enabled: false, state: 'stopped' }); });
  assert.deepEqual(calls, []);
});

test('a slow chat read does not block status polling or the pause control', async context => {
  context.mock.timers.enable({ apis: ['setInterval'] });
  let finishChats;
  let statusReads = 0, chatReads = 0;
  fixture({
    loadCodexStatus: async () => ({ enabled: true, state: 'watching', attempts: ++statusReads }),
    loadCodexChats: () => { chatReads++; return new Promise(resolve => { finishChats = resolve; }); },
  });
  const tree = await mount();
  await act(async () => { context.mock.timers.tick(10000); });
  assert.equal(statusReads, 2);
  assert.equal(chatReads, 1, 'polls must not duplicate a pending list request');
  const pause = tree.root.findAllByType(PrimaryButton).find(node => node.props.label === t('暂停监督'));
  await act(async () => { await pause.props.onPress(); });
  assert.deepEqual(calls, ['pause']);
  await act(async () => { finishChats([{ id: 'stale', title: 'Old pending chat' }]); });
  assert.ok(!textOf(tree).includes('Old pending chat'), 'a read started before the action must not replace the new state');
});

test('switching servers loads immediately and ignores replies from the old connection', async () => {
  let finishOldStatus, finishOldChats;
  fixture({
    loadCodexStatus: () => new Promise(resolve => { finishOldStatus = resolve; }),
    loadCodexChats: () => new Promise(resolve => { finishOldChats = resolve; }),
  });
  const tree = await mount();
  fixture({ connection: { status: 'connected', url: 'http://new-bridge' },
    loadCodexChats: async () => [{ id: 'new', title: 'New server task' }],
  });
  await act(async () => { tree.update(React.createElement(CodexSupervisorScreen, { route: { params: undefined }, navigation: harness.navigation })); });
  assert.ok(textOf(tree).includes('New server task'));
  await act(async () => {
    finishOldStatus({ enabled: true, state: 'watching', spec: {
      threadId: 'old', goal: 'Old server goal', profile: 'codex-supervisor', reviewEnabled: true,
    } });
    finishOldChats([{ id: 'old', title: 'Old server task' }]);
  });
  assert.ok(textOf(tree).includes('New server task'));
  assert.ok(!textOf(tree).includes('Old server task'));
  assert.equal(tree.root.findAllByType('TextInput').find(node => node.props.accessibilityLabel === t('目标与监督指令')).props.value, '');
});

test('a late saved status cannot overwrite a chat and goal the user already edited', async () => {
  let finishStatus;
  fixture({ loadCodexStatus: () => new Promise(resolve => { finishStatus = resolve; }) });
  const tree = await mount();
  await act(async () => {
    tree.root.findAllByType('Pressable').find(node => node.props.accessibilityRole === 'radio').props.onPress();
    tree.root.findAllByType('TextInput').find(node => node.props.accessibilityLabel === t('目标与监督指令')).props.onChangeText('New goal');
  });
  await act(async () => { finishStatus({ enabled: false, state: 'paused', spec: {
    threadId: 'old', goal: 'Saved old goal', profile: 'codex-supervisor', reviewEnabled: false,
  } }); });
  assert.equal(tree.root.findAllByType('TextInput').find(node => node.props.accessibilityLabel === t('目标与监督指令')).props.value, 'New goal');
  assert.equal(tree.root.findAllByType('Pressable').find(node => node.props.accessibilityRole === 'radio').props.accessibilityState.selected, true);
  assert.deepEqual(calls, []);
});

test('polling pauses offscreen and in background, and refreshes on return', async context => {
  context.mock.timers.enable({ apis: ['setInterval'] });
  let reads = 0;
  fixture({ loadCodexChats: async () => { reads++; return []; } });
  const tree = await mount();
  assert.equal(reads, 1);
  await act(async () => {
    harness.setFocused(false); tree.update(React.createElement(CodexSupervisorScreen, { route: { params: undefined }, navigation: harness.navigation }));
  });
  await act(async () => { context.mock.timers.tick(20000); });
  assert.equal(reads, 1);
  await act(async () => {
    harness.setFocused(true); tree.update(React.createElement(CodexSupervisorScreen, { route: { params: undefined }, navigation: harness.navigation }));
  });
  assert.equal(reads, 2);
  await act(async () => { harness.appStateEvents.emit('change', 'background'); });
  await act(async () => { context.mock.timers.tick(20000); });
  assert.equal(reads, 2);
  await act(async () => { harness.appStateEvents.emit('change', 'active'); });
  assert.equal(reads, 3);
  assert.deepEqual(calls, []);
});

test('older sessions stay in their project and keep the cursor through automatic refresh', async context => {
  context.mock.timers.enable({ apis: ['setInterval'] });
  const requests = [];
  let finishOlder;
  let recent = 0;
  const page = (threads, nextCursor) => ({ threads, nextCursor, sections: [], projects: [{ id: 'repo', label: 'Project A', path: '/repo' }] });
  fixture({ loadCodexChats: cursor => {
    requests.push(cursor);
    if (cursor === 'older') return new Promise(resolve => { finishOlder = resolve; });
    if (cursor === 'last') return Promise.resolve(page([{ id: 'last', title: 'Oldest session', projectId: 'repo' }], null));
    return Promise.resolve(page([{ id: 'recent', title: `Recent session ${++recent}`, projectId: 'repo' }], 'older'));
  } });
  const tree = await mount();
  assert.ok(textOf(tree).includes('Project A'));
  const load = press(tree, t('加载更多会话'));
  await act(async () => { load.props.onPress(); load.props.onPress(); context.mock.timers.tick(10000); });
  assert.deepEqual(requests, [undefined, 'older']);
  await act(async () => { finishOlder(page([
    { id: 'old', title: 'Historical session', projectId: 'repo' },
    { id: 'recent', title: 'Stale title', projectId: 'repo' },
  ], 'last')); });
  await act(async () => { press(tree, 'Historical session').props.onPress(); });
  await act(async () => { context.mock.timers.tick(10000); });
  assert.ok(textOf(tree).includes('Recent session 2'));
  assert.ok(textOf(tree).includes('Historical session'));
  assert.ok(!textOf(tree).includes('Stale title'));
  assert.equal(press(tree, 'Historical session').props.accessibilityState.selected, true);
  await act(async () => { press(tree, t('加载更多会话')).props.onPress(); });
  assert.deepEqual(requests, [undefined, 'older', undefined, 'last']);
  assert.ok(textOf(tree).includes('Oldest session'));
  assert.equal(press(tree, t('加载更多会话')), undefined);
});

test('conversation reads and delivery results follow the exact selected thread', async context => {
  context.mock.timers.enable({ apis: ['setInterval'] });
  const sent = [];
  const reads = [];
  let finishOldSend;
  let nextContent = [];
  fixture({
    loadCodexChats: async () => [{ id: 'one', title: 'First chat' }, { id: 'two', title: 'Second chat' }],
    loadCodexMessages: async id => {
      reads.push(id);
      return { messages: id === 'one' ? [{ role: 'assistant', content: 'First thread contents' }] : nextContent };
    },
    sendCodexMessage: (id, prompt) => {
      sent.push([id, prompt]);
      if (id === 'one') return new Promise(resolve => { finishOldSend = resolve; });
      return Promise.resolve({ status: 'sent' });
    },
  });
  const tree = await mount();
  const selectAndOpen = async title => {
    await act(async () => { press(tree, title).props.onPress(); });
    await act(async () => { press(tree, t('查看并控制这个 Codex 会话')).props.onPress(); });
  };
  await selectAndOpen('First chat');
  assert.ok(textOf(tree).includes('First thread contents'));
  await act(async () => { chatInput(tree).props.onChangeText('Please continue task one'); });
  const send = tree.root.findAllByType('Pressable').find(node => node.findAllByType('Text').some(text => text.props.children === t('发送')));
  await act(async () => { send.props.onPress(); send.props.onPress(); });
  assert.deepEqual(sent, [['one', 'Please continue task one']]);
  await selectAndOpen('Second chat');
  nextContent = [{ role: 'assistant', content: 'Second thread contents' }];
  await act(async () => { context.mock.timers.tick(10000); });
  assert.ok(textOf(tree).includes('Second thread contents'));
  await act(async () => { finishOldSend({ status: 'ambiguous' }); });
  assert.ok(textOf(tree).includes('Second thread contents'));
  assert.ok(!textOf(tree).includes('First thread contents'));
  assert.ok(!textOf(tree).includes('消息可能已经送达'));
  assert.ok(!textOf(tree).includes('发送中'));
  assert.ok(reads.every(id => id === 'one' || id === 'two'));
  assert.deepEqual(sent, [['one', 'Please continue task one']]);
});

test('an account-center link opens an older thread directly, not the saved watch', async () => {
  const reads = [], sent = [];
  fixture({
    loadCodexStatus: async () => ({ enabled: true, state: 'watching',
      spec: { threadId: 'chat', goal: 'Watch a different task', profile: 'codex-supervisor', reviewEnabled: false } }),
    loadCodexMessages: async id => { reads.push(id); return { messages: [{ role: 'assistant', content: 'Older thread transcript' }] }; },
    sendCodexMessage: async (id, prompt) => { sent.push([id, prompt]); return { status: 'sent' }; },
  });
  const tree = await mount('older');
  assert.match(textOf(tree), /Older thread transcript/);
  assert.deepEqual(reads, ['older']);
  await act(async () => chatInput(tree).props.onChangeText('Change the older task'));
  await act(async () => press(tree, t('发送')).props.onPress());
  assert.deepEqual(sent, [['older', 'Change the older task']]);
  assert.equal(chatInput(tree).props.value, '');
  assert.ok(reads.every(id => id === 'older'));

  fixture({ connection: { status: 'connected', url: 'http://other-bridge' },
    loadCodexMessages: async id => { reads.push(`other:${id}`); return { messages: [] }; } });
  await act(async () => tree.update(React.createElement(CodexSupervisorScreen, { route: { params: undefined }, navigation: harness.navigation })));
  await act(async () => new Promise(resolve => setTimeout(resolve, 20)));
  assert.ok(!chatInput(tree));
  assert.ok(!reads.some(id => id.startsWith('other:')));
});

test('an account-center link opens a Codex chat inside its known project', async () => {
  const reads = [], sent = [];
  fixture({
    loadCodexChats: async () => ({
      threads: [{ id: 'repo-chat', title: 'Repository chat', projectId: 'repo' }],
      sections: [], projects: [{ id: 'repo', label: 'Repository', path: 'D:/work/repo' }],
    }),
    loadCodexMessages: async id => { reads.push(id); return { messages: [{ role: 'assistant', content: 'Repository transcript' }] }; },
    sendCodexMessage: async (id, prompt) => { sent.push([id, prompt]); return { status: 'sent' }; },
  });
  const tree = await mount('repo-chat');
  assert.match(textOf(tree), /Repository transcript/);
  assert.equal(press(tree, 'Repository').props.accessibilityState.expanded, true);
  assert.deepEqual(reads, ['repo-chat']);
  await act(async () => chatInput(tree).props.onChangeText('Continue this project task'));
  await act(async () => press(tree, t('发送')).props.onPress());
  assert.deepEqual(sent, [['repo-chat', 'Continue this project task']]);
});

test('a Codex deep link and unsent draft do not migrate to a new bridge', async () => {
  const reads = [], sent = [];
  fixture({ loadCodexMessages: async id => { reads.push(id); return { messages: [] }; } });
  const params = { threadId: 'chat', connectionUrl: 'http://bridge' };
  const screen = () => React.createElement(CodexSupervisorScreen, { route: { params }, navigation: harness.navigation });
  let tree;
  await act(async () => { tree = create(screen(), { createNodeMock: harness.createNodeMock }); });
  trees.add(tree);
  await act(async () => chatInput(tree).props.onChangeText('Unsent draft on the first bridge'));
  const oldSend = press(tree, t('发送')).props.onPress;
  fixture({ connection: { status: 'connected', url: 'http://new-bridge' },
    loadCodexMessages: async id => { reads.push(`new:${id}`); return { messages: [] }; },
    sendCodexMessage: async (...args) => { sent.push(args); return { status: 'sent' }; } });
  await act(async () => tree.update(screen()));
  await act(async () => oldSend());
  assert.deepEqual(reads, ['chat']);
  assert.deepEqual(sent, []);
  assert.equal(chatInput(tree), undefined);
  assert.doesNotMatch(textOf(tree), /Unsent draft/);
});

test('the account center can expand a project, page through chats, and open the exact session', async () => {
  const previousLanguage = getLanguagePreference();
  setLanguagePreference('zh');
  const calls = [], navigated = [];
  const previousNavigate = harness.navigation.navigate;
  const previousStore = harness.getStore();
  harness.savedPreferences.set('hermes.cue.accounts', '[]');
  harness.savedPreferences.set('hermes.muse.accounts', '[]');
  harness.navigation.navigate = (...args) => navigated.push(args);
  const initialStore = { connection: { status: 'offline', url: '' }, bots: [], modelPicks: {} };
  harness.setStore(initialStore);
  const activeStore = { connection: { status: 'connected', url: 'http://bridge' }, bots: [
    { id: 'codex-supervisor', name: 'Codex reviewer', capabilities: ['codex-supervisor'] },
  ], modelPicks: {}, loadCodexStatus: async () => ({ enabled: false, state: 'stopped', events: [] }), loadCodexChats: async cursor => {
    calls.push(cursor);
    return cursor ? { threads: [{ id: 'older', title: 'Older session', projectId: 'repo' }], sections: [], projects: [], nextCursor: null }
      : { threads: Array.from({ length: 7 }, (_, index) => ({ id: `chat-${index}`, title: `Project chat ${index + 1}`, projectId: 'repo' })),
        sections: [], projects: [{ id: 'repo', label: 'Repository', path: '/repo' }], nextCursor: 'page-2' };
  } };
  let tree;
  try {
    await act(async () => { tree = create(React.createElement(NativeAccountsScreen, { route: { params: undefined } }), { createNodeMock: harness.createNodeMock }); });
    harness.setStore(activeStore);
    await act(async () => tree.update(React.createElement(NativeAccountsScreen, { route: { params: undefined } })));
    await act(async () => new Promise(resolve => setTimeout(resolve, 20)));
    const project = () => tree.root.findAllByType('Pressable').find(node => node.props.testID === 'codex-account-project:project:repo');
    assert.deepEqual(calls, [undefined]);
    assert.ok(project(), 'account project control missing');
    assert.equal(project().props.accessibilityState.expanded, false);
    assert.doesNotMatch(textOf(tree), /Project chat 7/);
    await act(async () => project().props.onPress());
    assert.match(textOf(tree), /Project chat 7/);
    await act(async () => press(tree, t('加载更多 Codex 会话')).props.onPress());
    assert.deepEqual(calls, [undefined, 'page-2']);
    await act(async () => press(tree, t('打开 Codex 会话：{0}', { '0': 'Older session' })).props.onPress());
    assert.deepEqual(navigated, [['CodexSupervisor', { threadId: 'older', connectionUrl: 'http://bridge' }]]);
  } finally {
    if (tree) await act(async () => tree.unmount());
    harness.navigation.navigate = previousNavigate;
    harness.setStore(previousStore);
    harness.savedPreferences.delete('hermes.cue.accounts');
    harness.savedPreferences.delete('hermes.muse.accounts');
    setLanguagePreference(previousLanguage);
  }
});

test('the account center loads chats independently and discards old server results and links', async () => {
  const previousStore = harness.getStore();
  const previousNavigate = harness.navigation.navigate;
  const navigated = [];
  harness.navigation.navigate = (...args) => navigated.push(args);
  const page = (title, nextCursor = null) => ({ threads: [{ id: 'chat', title, projectId: 'repo' }], sections: [],
    projects: [{ id: 'repo', label: title, path: '/repo' }], nextCursor });
  let finishStatus, finishOldPage, finishNewChats;
  fixture({
    loadCodexStatus: () => new Promise(resolve => { finishStatus = resolve; }),
    loadCodexChats: cursor => cursor ? new Promise(resolve => { finishOldPage = resolve; }) : Promise.resolve(page('First server', 'older')),
  });
  const screen = () => React.createElement(NativeAccountsScreen, { route: { params: undefined } });
  let tree;
  try {
    await act(async () => { tree = create(screen(), { createNodeMock: harness.createNodeMock }); });
    const project = () => tree.root.findAllByType('Pressable').find(node => node.props.testID === 'codex-account-project:project:repo');
    assert.match(textOf(tree), /First server/);
    await act(async () => project().props.onPress());
    const openOldChat = press(tree, t('打开 Codex 会话：{0}', { '0': 'First server' })).props.onPress;
    await act(async () => { press(tree, t('加载更多 Codex 会话')).props.onPress(); });
    fixture({ connection: { status: 'connected', url: 'http://another-bridge' },
      loadCodexChats: () => new Promise(resolve => { finishNewChats = resolve; }) });
    await act(async () => tree.update(screen()));
    assert.doesNotMatch(textOf(tree), /First server/);
    await act(async () => {
      openOldChat();
      finishOldPage(page('Stale history'));
      finishStatus({ enabled: true, state: 'watching' });
      finishNewChats(page('Second server'));
    });
    assert.deepEqual(navigated, []);
    assert.doesNotMatch(textOf(tree), /First server|Stale history/);
    assert.match(textOf(tree), /Second server/);
    assert.equal(project().props.accessibilityState.expanded, false);
  } finally {
    if (tree) await act(async () => tree.unmount());
    harness.navigation.navigate = previousNavigate;
    harness.setStore(previousStore);
  }
});