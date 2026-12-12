const assert = require('node:assert/strict');
const { test } = require('node:test');
const React = require('react');
const { act, create } = require('react-test-renderer');
const harness = require('./helpers/native-screen-harness.cjs');
const { NewAgentSheet } = require('../src/screens/NewAgentSheet.tsx');
const { GroupDetailsSheet } = require('../src/screens/GroupDetailsSheet.tsx');
const { NativeAccountsScreen } = require('../src/screens/NativeAccountsScreen.tsx');
const { ChatModelScreen } = require('../src/screens/ChatModelScreen.tsx');
const { ChatScreen } = require('../src/screens/ChatScreen.tsx');
const { ServerModelPicker } = require('../src/components/ServerModelPicker.tsx');
const { ConfirmBlock } = require('../src/components/UI.tsx');
const { t } = require('../src/i18n');
const bots = [{ id: 'a', name: 'Alpha', shape: 'cercle', color: '#8b5cf6' }, { id: 'b', name: 'Beta', shape: 'capsule', color: '#4f9d8f' }];
const thread = { id: 'g-work', groupId: 'g-work', kind: 'group', name: 'Work', members: ['a', 'b'], memberSessions: { a: 'ga', b: 'gb' } };
const button = (tree, label) => tree.root.findAllByType('Pressable').find(n =>
  n.props.accessibilityLabel === label || n.findAllByType('Text').some(text => text.props.children === label));
function store(extra = {}) { harness.setStore({ bots, prefs: {}, connection: { status: 'connected' }, modelOptions: {}, modelPicks: {}, reloadNativeBindings: async () => {},
  botById: id => bots.find(bot => bot.id === id), threadById: () => thread, refreshModels: async () => {}, ...extra }); }
async function mount(Component, props) { let tree; await act(async () => { tree = create(React.createElement(Component, props), { createNodeMock: harness.createNodeMock }); }); return tree; }

test('group creation uses actual agents and waits for acceptance before closing', async () => {
  let accept, closed = 0, navigated, calls = 0;
  store({ addGroup: input => { calls++; assert.deepEqual(input.members, ['a', 'b']); return new Promise(resolve => { accept = resolve; }); } });
  const tree = await mount(NewAgentSheet, { visible: true, onClose: () => closed++, onCreated: id => { navigated = id; } });
  try {
    await act(async () => button(tree, t('群组')).props.onPress());
    await act(async () => { button(tree, t('创建群组')).props.onPress(); button(tree, t('创建群组')).props.onPress(); });
    assert.equal(calls, 1); assert.equal(closed, 0);
    await act(async () => accept('host-group'));
    assert.equal(closed, 1); assert.equal(navigated, 'host-group');
  } finally { await act(async () => tree.unmount()); }
});

test('new and existing groups only offer bound account bots with real targets', async () => {
  harness.savedPreferences.set('hermes.native.agent-bindings', JSON.stringify([]));
  harness.savedPreferences.set('hermes.cue.accounts', JSON.stringify([{ accountId: 'cue-account', displayName: 'Cue account', agents: [
    { id: 'agent-unavailable', name: 'No session' },
  ] }]));
  harness.savedPreferences.set('hermes.muse.accounts', JSON.stringify([]));
  let tree = await mount(NewAgentSheet, { visible: true, onClose() {} });
  try {
    await act(async () => button(tree, t('原生账号')).props.onPress());
    await act(async () => new Promise(resolve => setTimeout(resolve, 20)));
    const unavailable = button(tree, 'Cue account');
    assert.ok(unavailable, 'Cue account should remain visible even without an available target');
    assert.equal(unavailable.props.disabled, true, 'an account without a Cue session must not be selectable');
    await act(async () => button(tree, t('群组')).props.onPress());
    assert.equal(tree.root.findAllByType('Text').some(text => text.props.children === 'Cue'), false, 'accounts without a real native session must not be offered as group members');
    await act(async () => tree.unmount());

    harness.savedPreferences.set('hermes.cue.accounts', JSON.stringify([{ accountId: 'cue-account', displayName: 'Cue account', agents: [
      { id: 'agent-ready', name: 'Ready agent', sessionId: 'cue-session' },
    ] }]));
    tree = await mount(NewAgentSheet, { visible: true, onClose() {} });
    await act(async () => button(tree, t('原生账号')).props.onPress());
    await act(async () => new Promise(resolve => setTimeout(resolve, 20)));
    assert.equal(button(tree, 'Cue account').props.disabled, false);
    await act(async () => tree.unmount());

    const binding = { id: 'native:cue:cue-account', provider: 'cue', accountId: 'cue-account', agentId: 'agent-ready', sessionId: 'cue-session', name: 'Cue Researcher' };
    harness.savedPreferences.set('hermes.native.agent-bindings', JSON.stringify([binding]));
    let created;
    store({ bots: [...bots, { id: binding.id, name: binding.name, shape: 'cercle', color: '#8b5cf6', nativeBinding: binding }], addGroup: async input => { created = input; return 'mixed'; } });
    tree = await mount(NewAgentSheet, { visible: true, onClose() {} });
    await act(async () => button(tree, t('群组')).props.onPress());
    await act(async () => new Promise(resolve => setTimeout(resolve, 20)));
    assert.ok(button(tree, 'Cue Researcher'));
    await act(async () => button(tree, 'Cue Researcher').props.onPress());
    assert.equal(button(tree, t('创建群组')).props.disabled, false);
    await act(async () => button(tree, t('创建群组')).props.onPress());
    assert.deepEqual(created.members, ['a', 'b']);
    assert.deepEqual(created.nativeMembers.map(row => row.id), [binding.id]);

    await act(async () => tree.unmount());
    store({ threadById: () => ({ ...thread, groupId: undefined, localGroup: true }) });
    tree = await mount(GroupDetailsSheet, { visible: true, threadId: thread.id, onClose() {}, onLeave() {}, onModel() {} });
    await act(async () => button(tree, t('添加成员')).props.onPress());
    assert.ok(button(tree, 'Cue Researcher'));
    assert.equal(button(tree, 'Ready agent'), undefined);
  } finally {
    if (tree) await act(async () => tree.unmount());
    harness.savedPreferences.delete('hermes.native.agent-bindings');
    harness.savedPreferences.delete('hermes.cue.accounts');
    harness.savedPreferences.delete('hermes.muse.accounts');
  }
});

test('the NewAgentSheet account tab routes to the account center', async () => {
  const oldNavigate = harness.navigation.navigate;
  const navigated = [];
  harness.navigation.navigate = (...args) => navigated.push(args);
  let tree;
  function Host() {
    const [visible, setVisible] = React.useState(true);
    const [, render] = React.useState(0);
    harness.navigation.navigate = (...args) => {
      navigated.push(args);
      if (args[0] === 'NativeAccounts') setVisible(false);
      render(value => value + 1);
    };
    return React.createElement(NewAgentSheet, { visible, onClose: () => setVisible(false) });
  }
  await act(async () => { tree = create(React.createElement(Host), { createNodeMock: harness.createNodeMock }); });
  try {
    await act(async () => button(tree, t('原生账号')).props.onPress());
    await act(async () => tree.root.findByProps({ testID: 'open-native-account-center' }).props.onPress());
    await act(async () => new Promise(resolve => setTimeout(resolve, 20)));
    assert.deepEqual(navigated, [['NativeAccounts', undefined]]);
  } finally {
    await act(async () => tree.unmount());
    harness.navigation.navigate = oldNavigate;
  }
});

test('the account center opens a customizable creation form and reopens the same bot', async () => {
  const bindingKey = 'hermes.native.agent-bindings';
  const accountKey = 'hermes.cue.accounts';
  harness.savedPreferences.set(bindingKey, JSON.stringify([]));
  harness.savedPreferences.set(accountKey, JSON.stringify([{ accountId: 'cue-center', displayName: 'Cue Work', agents: [{ id: 'agent', sessionId: 'session' }] }]));
  let registered, registrations = 0;
  const navigated = [];
  const oldNavigate = harness.navigation.navigate;
  harness.navigation.navigate = (...args) => navigated.push(args);
  store({ addBot: async input => {
    registrations++;
    registered = await require('../src/nativeAgents.ts').persistNativeBinding(input.nativeBinding);
    return `bot:${registered.id}`;
  } });
  const tree = await mount(NativeAccountsScreen, { route: { params: {} } });
  try {
    await act(async () => new Promise(resolve => setTimeout(resolve, 20)));
    await act(async () => button(tree, t('为 {0} 创建 Bot', { '0': 'Cue Work' })).props.onPress());
    const [name, section] = tree.root.findAllByType('TextInput');
    await act(async () => { name.props.onChangeText('Company Cue'); section.props.onChangeText('Research'); });
    await act(async () => button(tree, t('创建 Bot')).props.onPress());
    assert.equal(registrations, 1);
    assert.deepEqual([registered.name, registered.section, registered.accountId], ['Company Cue', 'Research', 'cue-center']);
    assert.deepEqual(navigated.pop(), ['Chat', { threadId: `bot:${registered.id}` }]);
    await act(async () => tree.root.findByProps({ testID: 'native-account-cue-cue-center' }).props.onPress());
    const openBot = button(tree, t('打开 Bot'));
    assert.ok(openBot);
    await act(async () => openBot.props.onPress());
    assert.deepEqual(navigated.pop(), ['Chat', { threadId: `bot:${registered.id}` }]);
    assert.equal(registrations, 1, 'opening the existing bot must not modify its binding');
  } finally {
    await act(async () => tree.unmount());
    harness.navigation.navigate = oldNavigate;
    harness.savedPreferences.delete(bindingKey);
    harness.savedPreferences.delete(accountKey);
  }
});

test('account center shows emails, lists every Cue agent as its own bot, supports Muse bot creation, and saves per-app proxy', async () => {
  const bindingKey = 'hermes.native.agent-bindings';
  const cueKey = 'hermes.cue.accounts';
  const museKey = 'hermes.muse.accounts';
  const proxyKey = 'hermes.native.proxy.v1';
  const existingCueBot = {
    id: 'native:cue:cue-multi:agent-1',
    provider: 'cue',
    accountId: 'cue-multi',
    agentId: 'agent-1',
    sessionId: 'sess-1',
    name: 'Cue Researcher',
    accountEmail: 'alice@example.com',
  };
  harness.savedPreferences.set(bindingKey, JSON.stringify([existingCueBot]));
  harness.savedPreferences.set(cueKey, JSON.stringify([{
    accountId: 'cue-multi',
    displayName: 'Alice Cue',
    email: 'alice@example.com',
    sessionStoreId: 'store-cue',
    agents: [
      { id: 'agent-1', name: 'Cue Researcher', sessionId: 'sess-1', isPrimary: true },
      { id: 'agent-2', name: 'Cue Coder', sessionId: 'sess-2', isPrimary: false },
    ],
  }]));
  harness.savedPreferences.set(museKey, JSON.stringify([{
    accountId: 'muse-1',
    displayName: 'Muse Studio',
    email: 'muse@example.com',
    sessions: [{ id: 'muse-sess-1', title: 'Studio Chat' }],
  }]));
  const createdBindings = [];
  const oldNavigate = harness.navigation.navigate;
  harness.navigation.navigate = () => {};
  store({
    bots: [...bots, { id: existingCueBot.id, name: existingCueBot.name, shape: 'cercle', color: '#2563eb', nativeBinding: existingCueBot }],
    addBot: async input => {
      const saved = await require('../src/nativeAgents.ts').persistNativeBinding(input.nativeBinding);
      createdBindings.push(saved);
      return `bot:${saved.id}`;
    },
  });
  const tree = await mount(NativeAccountsScreen, { route: { params: {} } });
  try {
    await act(async () => new Promise(resolve => setTimeout(resolve, 25)));
    const serialized = JSON.stringify(tree.toJSON());
    assert.ok(serialized.includes('alice@example.com'), 'Cue account email is displayed');
    assert.ok(serialized.includes('muse@example.com'), 'Muse account email is displayed');
    const cueSubList = tree.root.findByProps({ testID: 'cue-account-bots-cue-multi' });
    assert.ok(cueSubList);
    assert.ok(tree.root.findByProps({ testID: 'cue-primary-badge-agent-1' }), 'primary Cue bot carries a Primary badge');
    assert.ok(serialized.includes('Cue Researcher') && serialized.includes('Cue Coder'), 'both Cue agents are visible under one Cue account');

    // Bind the second Cue Agent as a separate Bot and pick the Cue default brand avatar
    await act(async () => button(tree, t('添加 {0} 到对话', { '0': 'Cue Coder' })).props.onPress());
    await act(async () => tree.root.findByProps({ testID: 'bot-avatar-style-brand' }).props.onPress());
    await act(async () => button(tree, t('创建 Bot')).props.onPress());
    assert.equal(createdBindings.length, 1);
    assert.deepEqual([createdBindings[0].id, createdBindings[0].agentId, createdBindings[0].sessionId, createdBindings[0].avatarStyle], ['native:cue:cue-multi:agent-2', 'agent-2', 'sess-2', 'brand']);

    // Create Muse Bot even without sessionStoreId (session already available)
    await act(async () => button(tree, t('为 {0} 创建 Bot', { '0': 'Muse Studio' })).props.onPress());
    await act(async () => button(tree, t('创建 Bot')).props.onPress());
    assert.equal(createdBindings.length, 2);
    assert.deepEqual([createdBindings[1].provider, createdBindings[1].accountId, createdBindings[1].sessionId], ['muse', 'muse-1', 'muse-sess-1']);

    // Expand per-app proxy card and save a local proxy address
    await act(async () => tree.root.findByProps({ testID: 'native-proxy-toggle' }).props.onPress());
    const proxyField = tree.root.findByProps({ testID: 'native-proxy-input' });
    await act(async () => proxyField.props.onChangeText('127.0.0.1:7890'));
    await act(async () => button(tree, t('保存并生效')).props.onPress());
    const savedProxy = JSON.parse(harness.savedPreferences.get(proxyKey));
    assert.deepEqual([savedProxy.enabled, savedProxy.scheme, savedProxy.host, savedProxy.port], [true, 'http', '127.0.0.1', 7890]);
  } finally {
    await act(async () => tree.unmount());
    harness.navigation.navigate = oldNavigate;
    harness.savedPreferences.delete(bindingKey);
    harness.savedPreferences.delete(cueKey);
    harness.savedPreferences.delete(museKey);
    harness.savedPreferences.delete(proxyKey);
  }
});

test('connected Muse account with 0 sessions still creates a Muse bot with Muse 形象 avatar', async () => {
  const bindingKey = 'hermes.native.agent-bindings';
  const museKey = 'hermes.muse.accounts';
  harness.savedPreferences.set(bindingKey, JSON.stringify([]));
  harness.savedPreferences.set(museKey, JSON.stringify([{
    accountId: 'muse-empty-1',
    displayName: 'Muse Fresh',
    email: 'fresh@example.com',
    sessionStoreId: 'store-muse-fresh',
    sessions: [],
  }]));
  const createdBindings = [];
  const oldNavigate = harness.navigation.navigate;
  harness.navigation.navigate = () => {};
  store({
    bots: [...bots],
    addBot: async input => {
      const saved = await require('../src/nativeAgents.ts').persistNativeBinding(input.nativeBinding);
      createdBindings.push(saved);
      return `bot:${saved.id}`;
    },
  });
  const tree = await mount(NativeAccountsScreen, { route: { params: {} } });
  try {
    await act(async () => new Promise(resolve => setTimeout(resolve, 25)));
    await act(async () => button(tree, t('为 {0} 创建 Bot', { '0': 'Muse Fresh' })).props.onPress());
    assert.equal(tree.root.findAllByProps({ testID: 'bot-avatar-style-brand' }).length, 0, 'Muse bots must not offer brand icon avatar option');
    await act(async () => tree.root.findByProps({ testID: 'bot-avatar-style-muse-live' }).props.onPress());
    await act(async () => button(tree, t('创建 Bot')).props.onPress());
    assert.equal(createdBindings.length, 1);
    assert.deepEqual(
      [createdBindings[0].provider, createdBindings[0].accountId, createdBindings[0].sessionId, createdBindings[0].avatarStyle],
      ['muse', 'muse-empty-1', 'muse:auto', 'muse-live'],
    );
  } finally {
    await act(async () => tree.unmount());
    harness.navigation.navigate = oldNavigate;
    harness.savedPreferences.delete(bindingKey);
    harness.savedPreferences.delete(museKey);
  }
});

test('a failed member removal stays visible and keeps the group sheet open', async () => {
  let closed = 0, attempts = 0;
  store({ updateGroup: async () => { attempts++; throw Error('Member is busy'); } });
  const tree = await mount(GroupDetailsSheet, { visible: true, threadId: thread.id, onClose: () => closed++, onLeave() {}, onModel() {} });
  try {
    await act(async () => button(tree, 'Beta').props.onPress());
    await act(async () => tree.root.findByType(ConfirmBlock).props.onConfirm());
    assert.equal(attempts, 1); assert.equal(closed, 0);
    assert.ok(JSON.stringify(tree.toJSON()).includes('Member is busy'));
  } finally { await act(async () => tree.unmount()); }
});

test('real group models pick a member then reuse the existing server picker', async () => {
  store({ modelPicks: { a: { model: 'model-a' }, b: { model: 'model-b' } } });
  const tree = await mount(ChatModelScreen, { route: { params: { threadId: thread.id } }, navigation: { goBack() {} } });
  try {
    assert.ok(JSON.stringify(tree.toJSON()).includes('model-b'));
    await act(async () => button(tree, 'Beta').props.onPress());
    assert.equal(tree.root.findByType(ServerModelPicker).props.botId, 'b');
  } finally { await act(async () => tree.unmount()); }
});

test('group rename waits for the host and hands the new group ID back to the chat route', async () => {
  let accept, updated, calls = 0;
  store({ updateGroup: (id, patch) => {
    calls++; assert.equal(id, thread.id); assert.deepEqual(patch, { name: 'Release team' });
    return new Promise(resolve => { accept = resolve; });
  } });
  const tree = await mount(GroupDetailsSheet, { visible: true, threadId: thread.id, onClose() {}, onLeave() {}, onModel() {}, onUpdated: id => { updated = id; } });
  try {
    await act(async () => button(tree, t('群组名称')).props.onPress());
    await act(async () => tree.root.findByType('TextInput').props.onChangeText('Release team'));
    await act(async () => { button(tree, t('保存更改')).props.onPress(); button(tree, t('保存更改')).props.onPress(); });
    assert.equal(calls, 1); assert.equal(updated, undefined);
    await act(async () => accept('g-renamed'));
    assert.equal(updated, 'g-renamed');
  } finally { await act(async () => tree.unmount()); }
});

test('group membership editor preserves selected agents after rejection and saves the accepted roster', async () => {
  const gamma = { id: 'c', name: 'Gamma', shape: 'cercle', color: '#ff9900' };
  let reject = true, received;
  store({ bots: [...bots, gamma], updateGroup: async (id, patch) => {
    received = patch; if (reject) throw Error('Host refused roster'); return id;
  } });
  const tree = await mount(GroupDetailsSheet, { visible: true, threadId: thread.id, onClose() {}, onLeave() {}, onModel() {} });
  try {
    await act(async () => button(tree, t('添加成员')).props.onPress());
    const choice = () => tree.root.findAllByType('Pressable').find(n => n.props.accessibilityRole === 'checkbox' && n.props.accessibilityLabel === 'Gamma');
    await act(async () => choice().props.onPress());
    await act(async () => button(tree, t('保存更改')).props.onPress());
    assert.deepEqual(received, { members: ['a', 'b', 'c'], nativeMembers: [] });
    assert.equal(choice().props.accessibilityState.checked, true);
    assert.ok(JSON.stringify(tree.toJSON()).includes('Host refused roster'));
    reject = false;
    await act(async () => button(tree, t('保存更改')).props.onPress());
    assert.equal(tree.root.findAllByType('Pressable').filter(n => n.props.accessibilityRole === 'checkbox').length, 0);
  } finally { await act(async () => tree.unmount()); }
});

test('group protocol notices are localized neutral rows without avatar or message actions', async () => {
  store({ messages: { [thread.id]: [{ id: 'notice', from: 'b', text: 'Beta stayed silent.', notice: true, noticeKind: 'silent' }] },
    chatPreferences: {}, setViewingThread() {}, markRead() {}, loadTodos: async () => {} });
  const tree = await mount(ChatScreen, { route: { params: { threadId: thread.id } }, navigation: { goBack() {}, navigate() {}, setParams() {} } });
  try {
    const row = tree.root.findByProps({ testID: 'group-notice' });
    assert.equal(row.findAllByType('Pressable').length, 0);
    assert.ok(row.findAllByType('Text').some(text => text.props.children === t('{0} 未发言', { 0: 'Beta' })));
    const details = tree.root.findByType(GroupDetailsSheet);
    assert.equal(typeof details.props.onUpdated, 'function', 'renaming must update the current route');
  } finally { await act(async () => tree.unmount()); }
});
