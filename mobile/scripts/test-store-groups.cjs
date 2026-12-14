const assert = require('node:assert/strict');
const { test } = require('node:test');
const React = require('react');
const { act, create } = require('react-test-renderer');
const Module = require('node:module');
const harness = require('./helpers/native-screen-harness.cjs');
const api = require('../src/api.ts');
let latest, groups, history, runs, calls, rejectChange, rejectHistory, rejectDiscovery, responded, historyGate;
let nativeSends;
const clone = value => structuredClone(value);
const members = [{ bot: 'a', name: 'Alpha', sessionId: 'ga' }, { bot: 'b', name: 'Beta', sessionId: 'gb' }];
const fake = {
  baseUrl: 'https://groups.invalid', token: 'test',
  ensureCodexAgent: async () => ({}),
  bots: async () => members.map((m, i) => ({ id: m.bot, profile: m.bot, name: m.name, primary: i === 0 })),
  sessions: async () => [
    { bot: 'a', id: 'private', title: 'Private', lastActive: 1, messageCount: 1 },
    { bot: 'a', id: 'ga', title: 'Group · Work · Alpha', lastActive: 100, messageCount: 3 },
  ],
  createSession: async (bot, title) => {
    calls.push(['create-session', bot, title]);
    return { id: `created:${bot}:${title}` };
  },
  prefs: async () => ({ picks: { a: { model: 'model-a', provider: 'one' }, b: { model: 'model-b', provider: 'two' } } }),
  models: async () => ({ current: 'host-default', providers: [] }),
  messages: async (bot, session) => { calls.push(['private-history', session]); return []; },
  health: async () => ({ ok: true }), devices: async () => [],
  activeTurns: async () => [{ bot: 'a', sessionId: 'ga', requestId: 'group-internal', status: 'running' }],
  readTurn: async () => { throw Error('A group member must never resume as a private reply'); },
  groups: async () => { if (rejectDiscovery) throw Error('Group discovery offline'); return clone(groups); },
  groupMessages: async id => { if (rejectHistory) throw Error('Group history offline'); const rows = clone(history[id] || []); await historyGate; return rows; },
  activeGroupRounds: async () => clone(runs),
  createGroup: async input => {
    calls.push(['create', clone(input)]);
    if (rejectChange) throw Error('Group unavailable');
    const g = { id: 'g-new', name: input.name, members: members.filter(m => input.members.includes(m.bot)), lastActive: 100 };
    groups.push(g); history[g.id] = []; return clone(g);
  },
  updateGroup: async (id, input) => {
    if (rejectChange) throw Error('Group busy');
    const g = groups.find(g => g.id === id);
    const next = { ...g, id: input.name ? 'g-renamed' : id, name: input.name || g.name,
      members: input.members ? g.members.filter(m => input.members.includes(m.bot)) : g.members };
    groups = groups.map(g => g.id === id ? next : g); history[next.id] = history[id]; return clone(next);
  },
  deleteGroup: async id => { if (rejectChange) throw Error('Group busy'); groups = groups.filter(g => g.id !== id); },
  startGroupRound: async (id, requestId, message) => {
    calls.push(['start', id, requestId, message]);
    runs = [{ groupId: id, requestId, status: 'running' }];
    history[id] = [...(history[id] || []), { id: requestId, from: 'user', text: message }];
    return { ...runs[0], messages: clone(history[id]), failures: [] };
  },
  readGroupRound: async (id, requestId) => {
    calls.push(['read', id, requestId]);
    return { groupId: id, requestId, status: runs[0]?.status || 'completed', messages: clone(history[id]), responded: clone(responded), failures: [] };
  },
  stopGroupRound: async (id, requestId) => { calls.push(['stop', id, requestId]); runs = []; return { groupId: id, requestId, status: 'cancelled', messages: [] }; },
  turn: (_input, callbacks) => { calls.push(['turn']); callbacks.onDone('Hermes member reply'); },
  uploadAttachment: async () => ({ path: '/host/file.txt' }),
};
const original = Module._load;
Module._load = function(request, parent, main) {
  if (request === './cueNative' && parent?.filename.endsWith('store.tsx')) return {
    cueNative: {
      addSocketListener: () => ({ remove() {} }),
      startSocket: async () => {},
      sendMessage: async (...args) => { nativeSends.push(args); },
    },
  };
  if (request === './museNative' && parent?.filename.endsWith('store.tsx')) return {
    museNative: { startChatSubscription: async () => {}, stopChatSubscription: async () => {}, gatewayStream: async () => ({ status: 200, body: '{}' }), gatewayRequest: async () => ({ status: 200, body: '{}' }) },
    addMuseGatewayListener: () => ({ remove() {} }),
    museJson: () => ({}), museStreamAckError: () => '', museStreamAck: () => ({}), museAssistantReplyAfterAck: () => '',
  };
  if (request === './api' && parent?.filename.endsWith('store.tsx')) return { ...api, createBridgeClient: () => ({ ...fake }),
    bridgeHealth: fake.health, bridgePair: async () => ({ token: fake.token, device: { name: 'test' } }) };
  return original.call(this, request, parent, main);
};
const { StoreProvider, useStore } = require('../src/store.tsx');
function Probe() { latest = useStore(); return null; }
async function flush() { await act(async () => { await new Promise(resolve => setTimeout(resolve, 100)); }); }
async function mount() {
  harness.savedPreferences.set('hermes.bridge', JSON.stringify({ url: fake.baseUrl, token: fake.token, device: 'test' }));
  let tree; await act(async () => { tree = create(React.createElement(StoreProvider, null, React.createElement(Probe))); });
  for (let attempt = 0; attempt < 20 && !latest.messages['g-work']?.length; attempt++) await flush();
  return tree;
}
function reset() {
  harness.savedFiles.clear();
  groups = [{ id: 'g-work', name: 'Work', members: clone(members), lastActive: 100 }];
  history = { 'g-work': [{ id: 'old', from: 'b', text: 'Existing group reply' }] };
  runs = []; calls = []; rejectChange = false; rejectHistory = false; rejectDiscovery = false; responded = []; historyGate = undefined;
  nativeSends = [];
  harness.notificationCalls.presented.length = 0;
}
async function appState(value) {
  await act(async () => { harness.native.AppState.currentState = value; harness.appStateEvents.emit('change', value); }); await flush();
}

test('host groups and transcripts restore without becoming a private session', async () => {
  reset(); const tree = await mount();
  try {
    assert.equal(latest.connection.status, 'connected');
    assert.equal(latest.threadById('bot:a').sessionId, 'private');
    assert.ok(!calls.some(c => c[0] === 'private-history' && c[1] === 'ga'));
    assert.equal(latest.threadById('g-work').groupId, 'g-work');
    assert.deepEqual(latest.threadById('g-work').members, ['a', 'b']);
    assert.equal(latest.messages['g-work'][0].text, 'Existing group reply');
  } finally { await act(async () => tree.unmount()); }
});

test('stopping a native group turn prevents dispatching later agents', async () => {
  reset(); const tree = await mount();
  try {
    let groupId;
    const cueOne = { id: 'native:cue:account-1:agent-1', provider: 'cue', accountId: 'account-1', agentId: 'agent-1', sessionId: 'session-1', name: 'Cue One' };
    const cueTwo = { id: 'native:cue:account-2:agent-2', provider: 'cue', accountId: 'account-2', agentId: 'agent-2', sessionId: 'session-2', name: 'Cue Two' };
    await act(async () => { groupId = await latest.addGroup({ name: 'Native team', members: [], nativeMembers: [cueOne, cueTwo], model: '' }); });
    await act(async () => { latest.send(groupId, { text: 'Research this' }); });
    for (let attempt = 0; attempt < 10 && nativeSends.length === 0; attempt++) await flush();
    assert.equal(nativeSends.length, 1);
    await act(async () => { latest.stop(groupId); });
    await flush();
    assert.equal(nativeSends.length, 1, 'stop must not dispatch the queued next member');
    assert.equal(latest.threadById(groupId).typing, false);
  } finally { await act(async () => tree.unmount()); }
});

test('native binding refresh updates the bot thread session before dispatch', async () => {
  reset();
  const binding = { id: 'native:cue:account-1:agent-1', provider: 'cue', accountId: 'account-1', agentId: 'agent-1', sessionId: 'session-old', name: 'Cue One' };
  const tree = await mount();
  try {
    await act(async () => latest.addBot({ name: binding.name, shape: 'cercle', color: '#8b5cf6', model: '', nativeBinding: binding }));
    await flush();
    assert.equal(latest.threadById(`bot:${binding.id}`)?.sessionId, 'session-old');
    harness.savedPreferences.set('hermes.native.agent-bindings', JSON.stringify([{ ...binding, sessionId: 'session-new' }]));
    await act(async () => latest.reloadNativeBindings());
    assert.equal(latest.threadById(`bot:${binding.id}`)?.sessionId, 'session-new');
    await act(async () => latest.send(`bot:${binding.id}`, { text: 'Use the current native session' }));
    for (let attempt = 0; attempt < 10 && nativeSends.length === 0; attempt++) await flush();
    assert.equal(nativeSends[0]?.[1], 'session-new', 'native requests must target the refreshed session');
  } finally { await act(async () => tree.unmount()); }
});

test('native binding refresh updates a mixed group member session before dispatch', async () => {
  reset();
  const binding = { id: 'native:cue:account-1:agent-1', provider: 'cue', accountId: 'account-1', agentId: 'agent-1', sessionId: 'group-session-old', name: 'Cue One' };
  const tree = await mount();
  try {
    let groupId;
    await act(async () => { groupId = await latest.addGroup({ name: 'Refreshed team', members: [], nativeMembers: [binding, { ...binding, id: 'native:cue:account-2:agent-2', accountId: 'account-2', agentId: 'agent-2', sessionId: 'session-2', name: 'Cue Two' }], model: '' }); });
    harness.savedPreferences.set('hermes.native.agent-bindings', JSON.stringify([{ ...binding, sessionId: 'group-session-new' }]));
    await act(async () => latest.reloadNativeBindings());
    assert.equal(latest.threadById(groupId)?.nativeMembers[0].sessionId, 'group-session-new');
    await act(async () => latest.send(groupId, { text: 'Use the refreshed group session' }));
    for (let attempt = 0; attempt < 10 && nativeSends.length === 0; attempt++) await flush();
    assert.equal(nativeSends[0]?.[1], 'group-session-new', 'group dispatch must target the refreshed Cue session');
    await act(async () => latest.stop(groupId));
  } finally { await act(async () => tree.unmount()); }
});

test('a mixed group remains locally orchestrated and restorable after removing its last native member', async () => {
    reset(); let tree = await mount();
  const cue = { id: 'native:cue:account-1:agent-1', provider: 'cue', accountId: 'account-1', agentId: 'agent-1', sessionId: 'session-1', name: 'Cue One' };
  try {
    await act(async () => { await latest.addBot({ name: cue.name, shape: 'cercle', color: '#8b5cf6', model: '', nativeBinding: cue }); });
    let groupId;
    await act(async () => { groupId = await latest.addGroup({ name: 'Mixed team', members: ['a', 'b'], nativeMembers: [cue], model: '' }); });
    assert.equal(latest.threadById(groupId).localGroup, true);
    await act(async () => { await latest.updateGroup(groupId, { members: ['a', 'b'], nativeMembers: [] }); });
    assert.equal(latest.threadById(groupId).localGroup, true);
    await flush();
    const snapshotPath = [...harness.savedFiles.keys()].find(key => key.endsWith('native-groups-v1.json'));
    const snapshot = JSON.parse(harness.savedFiles.get(snapshotPath));
    assert.equal(snapshot.threads.find(thread => thread.id === groupId).localGroup, true);

    await act(async () => tree.unmount());
    assert.equal(JSON.parse(harness.savedFiles.get(snapshotPath)).threads.find(thread => thread.id === groupId).localGroup, true, 'snapshot should survive provider unmount');
    tree = await mount();
    for (let attempt = 0; attempt < 10 && !latest.threadById(groupId); attempt++) await flush();
    assert.equal(latest.threadById(groupId)?.localGroup, true, `restored threads: ${JSON.stringify(latest.threads.map(thread => ({ id: thread.id, localGroup: thread.localGroup })))}; snapshot: ${harness.savedFiles.get([...harness.savedFiles.keys()].find(key => key.endsWith('native-groups-v1.json')))}`);
    await act(async () => latest.send(groupId, { text: 'Continue locally' }));
    for (let attempt = 0; attempt < 10 && !calls.some(call => call[0] === 'turn'); attempt++) await flush();
    assert.ok(calls.some(call => call[0] === 'turn'), `restored local-only Hermes roster must use app orchestration; calls=${JSON.stringify(calls)}; group=${JSON.stringify(latest.threadById(groupId))}; bots=${JSON.stringify(latest.bots.map(bot => ({ id: bot.id, native: !!bot.nativeBinding })))}; connection=${JSON.stringify(latest.connection)}`);
    await act(async () => { await latest.leaveGroup(groupId); });
    await flush();
    const afterLeave = JSON.parse(harness.savedFiles.get(snapshotPath));
    assert.ok(!afterLeave.threads.some(thread => thread.id === groupId), 'leaving must remove the persisted local group');
  } finally { if (tree) await act(async () => tree.unmount()); }
});

test('group completion notifies only current-round speakers in background and marks unread in foreground', async () => {
  reset(); const tree = await mount();
  try {
    await act(async () => latest.send('g-work', { text: 'Only Alpha replies this round' })); await flush();
    await appState('background');
    responded = ['a']; runs[0].status = 'completed';
    history['g-work'].push({ id: 'new-a', from: 'a', text: 'Fresh answer' });
    await appState('active');
    assert.deepEqual(harness.notificationCalls.presented, [], 'foreground app suppresses system banner');
    assert.equal(latest.threadById('g-work')?.unread, true, 'foreground off-screen group reply marks unread green dot');

    await act(async () => latest.markRead('g-work'));
    assert.equal(latest.threadById('g-work')?.unread, false);
    await act(async () => latest.send('g-work', { text: 'Notify while backgrounded' })); await flush();
    harness.native.AppState.currentState = 'background';
    responded = ['a']; runs[0].status = 'completed';
    history['g-work'].push({ id: 'new-a-bg', from: 'a', text: 'Fresh answer bg' });
    for (let attempt = 0; attempt < 25 && harness.notificationCalls.presented.length < 1; attempt++) await flush();
    assert.deepEqual(harness.notificationCalls.presented.map(n => n.content.data.botId), ['a']);
    assert.equal(harness.notificationCalls.presented[0].content.data.threadId, 'g-work');
  } finally {
    harness.native.AppState.currentState = 'active';
    await act(async () => tree.unmount());
  }
});

test('accepted group creation and rename remain successful when history is temporarily unavailable', async () => {
  reset(); const tree = await mount();
  try {
    rejectHistory = true;
    let created, renamed;
    await act(async () => { created = await latest.addGroup({ name: 'New', members: ['a', 'b'], model: '' }); });
    assert.equal(created, 'g-new'); assert.ok(latest.threadById(created));
    await act(async () => { renamed = await latest.updateGroup('g-work', { name: 'Renamed' }); });
    assert.equal(renamed, 'g-renamed'); assert.equal(latest.threadById('g-work'), undefined);
    assert.equal(latest.messages[renamed][0].text, 'Existing group reply');
    assert.equal(calls.filter(c => c[0] === 'create').length, 1);
    rejectHistory = false;
    await act(async () => latest.refresh());
    assert.ok(latest.threadById(renamed));
  } finally { await act(async () => tree.unmount()); }
});

test('a temporary discovery failure preserves same-host groups but never copies them to a different host', async () => {
  reset(); const tree = await mount();
  const originalUrl = fake.baseUrl;
  try {
    rejectDiscovery = true;
    await act(async () => latest.refresh());
    assert.ok(latest.threadById('g-work'));
    fake.baseUrl = 'https://different-host.invalid';
    await act(async () => latest.connect(fake.baseUrl, 'TEST-CODE')); await flush();
    assert.equal(latest.threadById('g-work'), undefined);
    assert.equal(latest.messages['g-work'], undefined);
  } finally { fake.baseUrl = originalUrl; await act(async () => tree.unmount()); }
});

test('group send survives navigation and background without restarting, with member replies intact', async () => {
  reset(); const tree = await mount();
  try {
    await act(async () => { latest.send('g-work', { text: 'Discuss this' }); }); await flush();
    assert.equal(calls.filter(c => c[0] === 'start').length, 1);
    assert.equal(latest.threadById('g-work').typing, true);
    await act(async () => latest.setViewingThread('bot:a'));
    await appState('background');
    history['g-work'].push({ id: 'answer-a', from: 'a', text: 'Alpha answer' }, { id: 'answer-b', from: 'b', text: 'Beta answer' });
    runs[0].status = 'completed';
    await appState('active');
    assert.equal(calls.filter(c => c[0] === 'start').length, 1);
    assert.equal(calls.filter(c => c[0] === 'stop').length, 0);
    assert.equal(latest.threadById('g-work').typing, false);
    assert.deepEqual(latest.messages['g-work'].slice(-2).map(m => m.from), ['a', 'b']);
  } finally { await act(async () => tree.unmount()); }
});

test('active group round resumes read-only after store restart and stop keeps its transcript', async () => {
  reset(); runs = [{ groupId: 'g-work', requestId: 'existing', status: 'running' }];
  const tree = await mount();
  try {
    assert.equal(latest.threadById('g-work').typing, true);
    assert.equal(calls.filter(c => c[0] === 'start').length, 0);
    await act(async () => latest.stop('g-work')); await flush();
    assert.equal(calls.filter(c => c[0] === 'stop').length, 1);
    assert.equal(latest.threadById('g-work').typing, false);
    assert.equal(latest.messages['g-work'][0].text, 'Existing group reply');
  } finally { await act(async () => tree.unmount()); }
});

test('group stop preserves live state and retries when the host has not confirmed cancellation', async () => {
  reset(); runs = [{ groupId: 'g-work', requestId: 'existing', status: 'running' }];
  const stop = fake.stopGroupRound;
  let attempts = 0;
  fake.stopGroupRound = async (...args) => {
    if (++attempts === 1) throw new api.BridgeError('Lost stop response', 'unreachable');
    return stop(...args);
  };
  const tree = await mount();
  try {
    await act(async () => latest.stop('g-work')); await flush();
    assert.equal(latest.threadById('g-work').typing, true, 'unconfirmed stop must not enable another round');
    assert.equal(latest.messages['g-work'][0].text, 'Existing group reply');
    await appState('background'); await appState('active');
    assert.equal(attempts, 2);
    assert.equal(latest.threadById('g-work').typing, false);
    assert.equal(latest.messages['g-work'][0].text, 'Existing group reply');
    assert.deepEqual(harness.notificationCalls.presented, []);
  } finally { fake.stopGroupRound = stop; await act(async () => tree.unmount()); }
});

test('group CRUD waits for host acceptance, preserves failed edits and migrates renamed IDs', async () => {
  reset(); const tree = await mount();
  try {
    rejectChange = true;
    await assert.rejects(async () => { await act(async () => latest.addGroup({ name: 'New', members: ['a', 'b'], model: '' })); }, /unavailable/);
    assert.equal(latest.threads.filter(t => t.kind === 'group').length, 1);
    await assert.rejects(() => latest.updateGroup('g-work', { name: 'Renamed' }), /busy/);
    await assert.rejects(() => latest.leaveGroup('g-work'), /busy/);
    assert.ok(latest.threadById('g-work'));
    rejectChange = false;
    let id; await act(async () => { id = await latest.updateGroup('g-work', { name: 'Renamed' }); });
    assert.equal(id, 'g-renamed'); assert.equal(latest.threadById('g-work'), undefined);
    assert.equal(latest.messages[id][0].text, 'Existing group reply');
    await act(async () => { await latest.leaveGroup(id); });
    assert.equal(latest.threadById(id), undefined);
    await act(async () => { id = await latest.addGroup({ name: 'New', members: ['a', 'b'], model: 'ignored' }); });
    assert.equal(id, 'g-new'); assert.equal(latest.threadById(id).groupId, id);
    assert.deepEqual(calls.find(c => c[0] === 'create')[1], { name: 'New', members: ['a', 'b'] });
    await act(async () => latest.send(id, { text: 'Read file', kind: 'attachment', attachment: { name: 'file.txt' } })); await flush();
    assert.ok(calls.find(c => c[0] === 'start')[3].includes('Attached: /host/file.txt'));
  } finally { await act(async () => tree.unmount()); }
});

test('accepted group deletion ignores a late round snapshot without orphan messages or notifications', async () => {
  reset();
  const start = fake.startGroupRound;
  let finishOld;
  fake.startGroupRound = (groupId, requestId) => new Promise(resolve => { finishOld = () => resolve({
    groupId, requestId, status: 'completed', responded: ['a'], messages: [{ id: 'late', from: 'a', text: 'Deleted group reply' }],
  }); });
  const tree = await mount();
  try {
    await act(async () => latest.send('g-work', { text: 'Old group question' })); await flush();
    await act(async () => latest.leaveGroup('g-work'));
    await act(async () => finishOld()); await flush();
    assert.equal(latest.threadById('g-work'), undefined);
    assert.equal(latest.messages['g-work'], undefined);
    assert.deepEqual(harness.notificationCalls.presented, []);
  } finally { fake.startGroupRound = start; await act(async () => tree.unmount()); }
});

test('rejected group deletion keeps the round observer and accepts its final answer', async () => {
  reset();
  const start = fake.startGroupRound;
  let finishOld;
  fake.startGroupRound = (groupId, requestId) => new Promise(resolve => { finishOld = () => resolve({
    groupId, requestId, status: 'completed', responded: [], messages: [{ id: 'kept', from: 'a', text: 'Kept group reply' }],
  }); });
  const tree = await mount();
  try {
    await act(async () => latest.send('g-work', { text: 'Keep this' })); await flush();
    rejectChange = true;
    await assert.rejects(() => latest.leaveGroup('g-work'), /busy/);
    await act(async () => finishOld()); await flush();
    assert.equal(latest.messages['g-work'][0].text, 'Kept group reply');
    assert.equal(latest.threadById('g-work').typing, false);
  } finally { fake.startGroupRound = start; await act(async () => tree.unmount()); }
});

test('renaming a group detaches the old observer and ignores its late completion', async () => {
  reset();
  const start = fake.startGroupRound;
  let finishOld;
  fake.startGroupRound = (groupId, requestId) => new Promise(resolve => { finishOld = () => resolve({
    groupId, requestId, status: 'completed', responded: ['a'], messages: [{ id: 'late', from: 'a', text: 'Stale group snapshot' }],
  }); });
  const tree = await mount();
  try {
    await act(async () => latest.send('g-work', { text: 'Rename after the host finishes' })); await flush();
    let renamed;
    await act(async () => { renamed = await latest.updateGroup('g-work', { name: 'Renamed' }); });
    await act(async () => finishOld()); await flush();
    assert.equal(renamed, 'g-renamed');
    assert.equal(latest.threadById('g-work'), undefined);
    assert.equal(latest.messages['g-work'], undefined);
    assert.ok(latest.threadById(renamed));
    assert.ok(!latest.messages[renamed].some(row => row.text === 'Stale group snapshot'));
    assert.deepEqual(harness.notificationCalls.presented, []);
  } finally { fake.startGroupRound = start; await act(async () => tree.unmount()); }
});

test('a refresh begun before group deletion cannot restore the removed group', async () => {
  reset(); const tree = await mount();
  let releaseHistory;
  try {
    historyGate = new Promise(resolve => { releaseHistory = resolve; });
    let refreshing;
    await act(async () => { refreshing = latest.refresh(); }); await flush();
    await act(async () => latest.leaveGroup('g-work'));
    await act(async () => { releaseHistory(); await refreshing; }); await flush();
    assert.equal(latest.threadById('g-work'), undefined);
    assert.equal(latest.messages['g-work'], undefined);
  } finally { releaseHistory?.(); historyGate = undefined; await act(async () => tree.unmount()); }
});

test('accepted rename retires old observers before history returns and deletion wins over late history', async () => {
  reset();
  const start = fake.startGroupRound;
  let finishOld, releaseHistory, renaming;
  fake.startGroupRound = (groupId, requestId) => new Promise(resolve => { finishOld = () => resolve({
    groupId, requestId, status: 'completed', responded: ['a'], messages: [{ id: 'late', from: 'a', text: 'Obsolete round' }],
  }); });
  const tree = await mount();
  try {
    await act(async () => latest.send('g-work', { text: 'Rename after host acceptance' })); await flush();
    historyGate = new Promise(resolve => { releaseHistory = resolve; });
    await act(async () => { renaming = latest.updateGroup('g-work', { name: 'Renamed' }); }); await flush();
    assert.equal(latest.threadById('g-work'), undefined, 'accepted rename is visible before its history read completes');
    assert.ok(latest.threadById('g-renamed'));
    await act(async () => finishOld()); await flush();
    assert.equal(latest.messages['g-work'], undefined);
    assert.deepEqual(harness.notificationCalls.presented, []);
    await act(async () => latest.leaveGroup('g-renamed'));
    await act(async () => { releaseHistory(); await renaming; });
    assert.equal(latest.threadById('g-renamed'), undefined);
    assert.equal(latest.messages['g-renamed'], undefined, 'late rename history cannot undo accepted deletion');
    assert.equal(calls.filter(call => call[0] === 'stop').length, 0, 'retiring an accepted mutation must not stop a deleted host session');
  } finally {
    releaseHistory?.(); await renaming; historyGate = undefined; fake.startGroupRound = start;
    await act(async () => tree.unmount());
  }
});

test('accepted creation invalidates a refresh captured before the new group existed', async () => {
  reset(); const tree = await mount();
  let releaseHistory, refreshing;
  try {
    historyGate = new Promise(resolve => { releaseHistory = resolve; });
    await act(async () => { refreshing = latest.refresh(); }); await flush();
    historyGate = undefined;
    let created;
    await act(async () => { created = await latest.addGroup({ name: 'New', members: ['a', 'b'], model: '' }); });
    assert.equal(created, 'g-new');
    await act(async () => { releaseHistory(); await refreshing; });
    assert.ok(latest.threadById(created), 'the old refresh cannot erase an accepted creation');
    assert.deepEqual(latest.messages[created], []);
  } finally { releaseHistory?.(); await refreshing; historyGate = undefined; await act(async () => tree.unmount()); }
});

test('coordinator leads unmentioned local group round and relativeTime formats dynamic ages', async () => {
  const { t } = require('../src/i18n');
  const { runNativeGroupRound } = require('../src/nativeGroup.ts');
  const { relativeTime } = require('../src/store.tsx');
  assert.equal(relativeTime(1000, 1020), t('刚刚'));
  assert.equal(relativeTime(1000, 1300), t('{0}分钟前', { '0': 5 }));
  assert.equal(relativeTime(1000, 8200), t('{0}小时前', { '0': 2 }));

  const prompts = [];
  const replies = [];
  const recipients = [
    { id: 'worker', name: 'Worker' },
    { id: 'chief', name: 'Chief' },
  ];
  const outcome = await runNativeGroupRound({
    groupName: 'Ops Group',
    brief: '请帮我核查服务健康状态',
    recipients,
    mode: 'auto',
    coordinatorId: 'chief',
    cancelled: () => false,
    runTurn: async (recipient, prompt, turn) => {
      prompts.push([recipient.id, turn, prompt]);
      if (recipient.id === 'chief' && turn === 1) return '[HANDOFF] ["worker"]\n请 Worker 核查接口。';
      if (recipient.id === 'worker') return '接口返回 200 OK，延迟 42ms。';
      return '[FINAL]\n汇总：服务健康，接口正常。';
    },
    onReply: (recipient, text, turn, final) => replies.push([recipient.id, turn, final, text]),
    onHandoff: () => {},
    onFailure: () => {},
  });
  assert.equal(outcome, 'complete');
  assert.equal(prompts[0][0], 'chief', 'coordinator must speak first when no member is @mentioned');
  assert.equal(prompts[1][0], 'worker', 'delegated worker runs in Wave 1');
  assert.equal(prompts[2][0], 'chief', 'coordinator delivers final summary after delegates complete');
  assert.equal(replies[replies.length - 1][2], true);

  reset();
  const prevPinBot = fake.pinBot;
  fake.pinBot = async () => ({});
  const tree = await mount();
  try {
    await act(async () => { await latest.togglePin('bot:a'); });
    await act(async () => { await latest.togglePin('g-work'); });
    assert.deepEqual(latest.pinnedOrder, ['bot:a', 'g-work']);
    await act(async () => { await latest.reorderPinned(['g-work', 'bot:a']); });
    assert.deepEqual(latest.pinnedOrder, ['g-work', 'bot:a']);
  } finally {
    fake.pinBot = prevPinBot;
    await act(async () => tree.unmount());
  }
});

test('non-coordinator worker emitting [FINAL] does not drop queued teammates or trigger duplicate replies', async () => {
  const { runNativeGroupRound } = require('../src/nativeGroup.ts');
  const spoke = [];
  const replies = [];
  const recipients = [
    { id: 'chief', name: 'Hermes' },
    { id: 'w1', name: 'WorkerOne' },
    { id: 'w2', name: 'WorkerTwo' },
    { id: 'w3', name: 'MuseMember' },
  ];
  const outcome = await runNativeGroupRound({
    groupName: 'Atlas',
    brief: '请各位依次回复确认通道正常',
    recipients,
    mode: 'auto',
    coordinatorId: 'chief',
    cancelled: () => false,
    runTurn: async (recipient, _prompt, turn) => {
      spoke.push([recipient.id, turn]);
      if (recipient.id === 'chief' && turn === 1) {
        return '[HANDOFF] ["w1", "w2", "w3"]\n请 w1 w2 w3 回复确认。';
      }
      if (recipient.id === 'w1') {
        return '[FINAL]\n已收到 WorkerOne，通道正常。';
      }
      if (recipient.id === 'w2') {
        return '@WorkerOne 也好，已收到 WorkerTwo，通道正常。';
      }
      if (recipient.id === 'w3') {
        return '[FINAL]\n已收到 MuseMember，通道正常。';
      }
      return '[FINAL]\n汇总：全部 3 位成员均已完成确认。';
    },
    onReply: (recipient, text, turn, final) => replies.push([recipient.id, turn, final, text]),
    onHandoff: () => {},
    onFailure: () => {},
  });
  assert.equal(outcome, 'complete');
  assert.deepEqual(spoke.map(item => item[0]), ['chief', 'w1', 'w2', 'w3', 'chief']);
  assert.equal(replies.find(r => r[0] === 'w1')[2], false, 'First worker [FINAL] must not end round or mark final while teammates wait');
  assert.equal(replies.find(r => r[0] === 'w3')[2], false, 'Non-coordinator worker must not steal final badge before coordinator summary');
  assert.equal(replies[replies.length - 1][0], 'chief');
  assert.equal(replies[replies.length - 1][2], true);
});

test('setBotPermissions falls back to crossSpace + manageCreated + mobileCoordinatorBotId on older bridge servers', async () => {
  const { BridgeError } = require('../src/api.ts');
  reset();
  const prevSetPerm = fake.setPermissions;
  const prevPrefs = fake.prefs;
  const prevSavePrefs = fake.savePrefs;
  let savedPrefsDoc = { picks: {} };
  const permCalls = [];
  fake.prefs = async () => clone(savedPrefsDoc);
  fake.savePrefs = async next => { savedPrefsDoc = clone(next); return { ok: true }; };
  fake.setPermissions = async (botId, values) => {
    permCalls.push([botId, values]);
    if ('coordinator' in values) {
      throw new BridgeError('Send crossSpace or manageCreated as true or false.', 'bad_permissions');
    }
    return {
      id: botId,
      profile: botId,
      name: 'Alpha',
      primary: true,
      permissions: { crossSpace: Boolean(values.crossSpace), manageCreated: Boolean(values.manageCreated) },
    };
  };
  const tree = await mount();
  try {
    await act(async () => {
      await latest.setBotPermissions('a', { coordinator: true });
    });
    assert.equal(permCalls.length, 2);
    assert.deepEqual(permCalls[1], ['a', { crossSpace: true, manageCreated: true }]);
    assert.equal(savedPrefsDoc.mobileCoordinatorBotId, 'a');
    assert.equal(latest.botById('a').permissions.coordinator, true);
    assert.equal(latest.botById('a').permissions.crossSpace, true);
    assert.equal(latest.botById('a').permissions.manageCreated, true);
  } finally {
    fake.setPermissions = prevSetPerm;
    fake.prefs = prevPrefs;
    fake.savePrefs = prevSavePrefs;
    await act(async () => tree.unmount());
  }
});
