const assert = require('node:assert/strict');
const { test } = require('node:test');
const React = require('react');
const { act, create } = require('react-test-renderer');
const Module = require('node:module');
const harness = require('./helpers/native-screen-harness.cjs');
const api = require('../src/api.ts');
const {
  buildNativeRelayAgents,
  createNativeRelayLoop,
  extractCrossSpaceHermesTarget,
  formatCrossSpacePromptForNative,
} = require('../src/nativeRelay.ts');
const { ChatSettingsScreen } = require('../src/screens/ChatSettingsScreen.tsx');
const { t } = require('../src/i18n/index.ts');

test('buildNativeRelayAgents includes only opted-in bindings with usable sessions and zero secrets', () => {
  const agents = buildNativeRelayAgents([
    { id: 'native:cue:u1', provider: 'cue', accountId: 'u1', agentId: 'a1', sessionId: 'sess-1', name: 'Cue Analyst', section: '研究' },
    { id: 'native:muse:u2', provider: 'muse', accountId: 'u2', agentId: 's2', sessionId: 'sess-2', name: 'Muse Writer', crossSpace: true },
    { id: 'native:cue:u3', provider: 'cue', accountId: 'u3', agentId: 'a3', sessionId: 'sess-3', name: 'Private Cue', crossSpace: false },
    { id: 'native:muse:u4', provider: 'muse', accountId: 'u4', agentId: 'u4', sessionId: 'u4', name: 'Invalid Session' },
    { id: 'native:cue:u1', provider: 'cue', accountId: 'u1', agentId: 'a1', sessionId: 'sess-1', name: 'Duplicate' },
  ]);
  assert.equal(agents.length, 2);
  assert.deepEqual(agents.map(a => a.id), ['native:cue:u1', 'native:muse:u2']);
  assert.equal(agents[0].tag, 'Cue');
  assert.equal(agents[0].description, 'Cue · 研究');
  assert.equal(agents[1].tag, 'Muse');
  assert.equal(Object.keys(agents[0]).includes('cookie'), false);
});

test('formatCrossSpacePromptForNative labels sender and trims message', () => {
  const prompt = formatCrossSpacePromptForNative('Nova', '  summarize PR #42  ');
  assert.match(prompt, /Nova/);
  assert.match(prompt, /summarize PR #42$/);
  assert.match(prompt, /跨空间消息/);
});

test('extractCrossSpaceHermesTarget matches longest Hermes name with fullwidth or ASCII @', () => {
  const bots = [
    { id: 'alpha', name: 'Alpha' },
    { id: 'alpha-pro', name: 'Alpha Pro' },
    { id: 'ops', name: '运维助手' },
  ];
  assert.deepEqual(extractCrossSpaceHermesTarget('@Alpha Pro 检查部署', bots), {
    bot: bots[1],
    message: '检查部署',
  });
  assert.deepEqual(extractCrossSpaceHermesTarget('＠alpha：看看日志', bots), {
    bot: bots[0],
    message: '看看日志',
  });
  assert.deepEqual(extractCrossSpaceHermesTarget('@运维助手, 重启服务', bots), {
    bot: bots[2],
    message: '重启服务',
  });
  assert.equal(extractCrossSpaceHermesTarget('@Alpha没有分隔符', bots), null);
  assert.equal(extractCrossSpaceHermesTarget('@Alpha   ', bots), null);
  assert.equal(extractCrossSpaceHermesTarget('普通消息', bots), null);
});

test('createNativeRelayLoop registers, polls, replies, reports errors, and stops on 404 or abort', async () => {
  const registers = [];
  const replies = [];
  let pollCount = 0;
  let loop;
  loop = createNativeRelayLoop({
    deviceId: 'iphone-test',
    agents: [{ id: 'native:cue:u1', provider: 'cue', name: 'Cue One' }],
    waitSec: 1,
    sleep: async () => {},
    transport: {
      register: async (deviceId, agents) => { registers.push({ deviceId, count: agents.length }); },
      poll: async () => {
        pollCount += 1;
        if (pollCount === 1) {
          return {
            requests: [
              { requestId: 'r-ok', agentId: 'native:cue:u1', sender: 'Nova', message: 'ping' },
              { requestId: 'r-fail', agentId: 'native:cue:u1', sender: 'Nova', message: 'boom' },
            ],
          };
        }
        loop.stop(true);
        return { requests: [] };
      },
      reply: async (deviceId, requestId, payload) => { replies.push({ deviceId, requestId, payload }); },
    },
    execute: async req => {
      if (req.requestId === 'r-fail') throw new Error('session expired');
      return `pong:${req.message}`;
    },
  });
  await loop.done;
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(registers[0].count, 1);
  assert.equal(registers[registers.length - 1].count, 0, 'stop(true) must unregister agents');
  assert.deepEqual(
    replies.sort((a, b) => a.requestId.localeCompare(b.requestId)),
    [
      { deviceId: 'iphone-test', requestId: 'r-fail', payload: { error: 'session expired' } },
      { deviceId: 'iphone-test', requestId: 'r-ok', payload: { reply: 'pong:ping' } },
    ],
  );

  // Older bridge returning 404 stops the loop cleanly without spinning.
  let attempts = 0;
  const unsupported = createNativeRelayLoop({
    deviceId: 'iphone-old',
    agents: [{ id: 'native:cue:u1', provider: 'cue', name: 'Cue One' }],
    sleep: async () => {},
    transport: {
      register: async () => {
        attempts += 1;
        const err = new Error('not found');
        err.status = 404;
        throw err;
      },
      poll: async () => ({ requests: [] }),
      reply: async () => {},
    },
    execute: async () => '',
  });
  await unsupported.done;
  assert.equal(attempts, 1);
});

test('StoreProvider registers native Cue bot, preserves it on refresh, toggles local crossSpace, and routes @Hermes calls', async () => {
  const relayCalls = { register: [], poll: 0, reply: [], messageHermes: [], setPermissions: 0, cueSends: 0 };
  let latest;
  const fake = {
    baseUrl: 'https://relay.invalid',
    token: 'tok-relay-1',
    ensureCodexAgent: async () => ({}),
    bots: async () => [{ id: 'alpha', profile: 'alpha', name: 'Alpha', primary: true, permissions: { crossSpace: true, manageCreated: false } }],
    sessions: async () => [{ bot: 'alpha', id: 's-alpha', lastActive: 1, messageCount: 0 }],
    prefs: async () => ({}),
    models: async () => ({ current: 'gpt-5', providers: [] }),
    messages: async () => [],
    health: async () => ({ ok: true }),
    devices: async () => [],
    activeTurns: async () => [],
    groups: async () => [],
    groupMessages: async () => [],
    activeGroupRounds: async () => [],
    setPermissions: async () => { relayCalls.setPermissions += 1; return {}; },
    nativeRelay: {
      register: async (deviceId, agents) => { relayCalls.register.push({ deviceId, agents }); return { ok: true, count: agents.length }; },
      poll: async () => {
        relayCalls.poll += 1;
        await new Promise(resolve => setTimeout(resolve, 40));
        return { requests: [] };
      },
      reply: async (deviceId, requestId, payload) => { relayCalls.reply.push({ deviceId, requestId, payload }); return { ok: true }; },
      messageHermes: async (senderId, senderName, agent, message) => {
        relayCalls.messageHermes.push({ senderId, senderName, agent, message });
        return { agent, agentName: 'Alpha', session: 'cs-1', reply: '部署全部正常' };
      },
    },
  };

  const originalLoad = Module._load;
  Module._load = function(request, parent, main) {
    if (request === './cueNative' && parent?.filename.endsWith('store.tsx')) {
      return {
        cueNative: {
          addSocketListener: () => ({ remove() {} }),
          startSocket: async () => {},
          sendMessage: async () => { relayCalls.cueSends += 1; },
        },
      };
    }
    if (request === './museNative' && parent?.filename.endsWith('store.tsx')) {
      return {
        museNative: { startChatSubscription: async () => {}, stopChatSubscription: async () => {}, gatewayStream: async () => ({ status: 200, body: '{}' }), gatewayRequest: async () => ({ status: 200, body: '{}' }) },
        addMuseGatewayListener: () => ({ remove() {} }),
        museJson: () => ({}), museStreamAckError: () => '', museStreamAck: () => ({}), museAssistantReplyAfterAck: () => '',
      };
    }
    if (request === './api' && parent?.filename.endsWith('store.tsx')) {
      return { ...api, createBridgeClient: () => fake, bridgeHealth: fake.health };
    }
    if (request === './nativeGroupStorage' && parent?.filename.endsWith('store.tsx')) {
      return { readNativeGroupSnapshot: async () => ({ threads: [], messages: {} }), writeNativeGroupSnapshot: async () => {} };
    }
    return originalLoad.call(this, request, parent, main);
  };

  delete require.cache[require.resolve('../src/store.tsx')];
  const { StoreProvider, useStore } = require('../src/store.tsx');
  function Probe() { latest = useStore(); return null; }

  const binding = {
    id: 'native:cue:acc-1',
    provider: 'cue',
    accountId: 'acc-1',
    agentId: 'ag-1',
    sessionId: 'sess-cue-1',
    name: 'Cue One',
  };
  harness.savedPreferences.set('hermes.bridge', JSON.stringify({ url: fake.baseUrl, token: fake.token, device: 'iPhone' }));
  harness.savedPreferences.set('hermes.native.agent-bindings', JSON.stringify([binding]));
  harness.native.AppState.currentState = 'active';

  let tree;
  try {
    await act(async () => { tree = create(React.createElement(StoreProvider, null, React.createElement(Probe))); });
    for (let i = 0; i < 20 && relayCalls.register.length === 0; i++) {
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 25)); });
    }
    assert.ok(relayCalls.register.length >= 1, 'StoreProvider must register online native bot with bridge');
    assert.equal(relayCalls.register[0].agents[0].id, 'native:cue:acc-1');
    assert.equal(latest.botById('native:cue:acc-1')?.permissions?.crossSpace, true);

    // Refresh (adopt) must preserve native bot and thread!
    await act(async () => { await latest.refresh(); });
    assert.ok(latest.botById('native:cue:acc-1'), 'refresh must preserve native bot');
    assert.ok(latest.threadById('bot:native:cue:acc-1'), 'refresh must preserve native thread');

    // Sending @Alpha <msg> inside the Cue chat routes cross-space to Hermes, not Cue socket!
    await act(async () => { latest.send('bot:native:cue:acc-1', { text: '@Alpha 检查部署' }); });
    for (let i = 0; i < 20 && relayCalls.messageHermes.length === 0; i++) {
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    }
    assert.equal(relayCalls.cueSends, 0);
    assert.deepEqual(relayCalls.messageHermes, [{
      senderId: 'native:cue:acc-1',
      senderName: 'Cue One',
      agent: 'alpha',
      message: '检查部署',
    }]);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });
    assert.ok(
      (latest.messages['bot:native:cue:acc-1'] || []).some(m => m.text.includes('部署全部正常')),
      'Hermes cross-space reply must appear in the Cue thread',
    );

    // Disabling crossSpace persists locally without hitting Hermes /v1/bots/.../permissions and unregisters!
    await act(async () => { await latest.setBotPermissions('native:cue:acc-1', { crossSpace: false }); });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });
    assert.equal(relayCalls.setPermissions, 0, 'native crossSpace must not call server setPermissions');
    assert.equal(latest.botById('native:cue:acc-1')?.permissions?.crossSpace, false);
    assert.equal(relayCalls.register[relayCalls.register.length - 1].agents.length, 0, 'disabling crossSpace unregisters native bot');
  } finally {
    if (tree) await act(async () => { tree.unmount(); });
    Module._load = originalLoad;
  }
});

test('ChatSettingsScreen lets native Cue bots toggle cross-space offline and hides server-only controls', async () => {
  const changes = [];
  const nativeBot = {
    id: 'native:cue:acc-1',
    name: 'Cue One',
    shape: 'cercle',
    color: '#8b5cf6',
    permissions: { crossSpace: true, manageCreated: false },
    nativeBinding: { id: 'native:cue:acc-1', provider: 'cue', accountId: 'acc-1', agentId: 'a1', sessionId: 's1', name: 'Cue One' },
  };
  const thread = { id: 'bot:native:cue:acc-1', botId: nativeBot.id, kind: 'bot', name: 'Cue One' };
  harness.setStore({
    threadById: () => thread,
    threads: [thread],
    botById: () => nativeBot,
    messages: {},
    connection: { status: 'offline', url: '', device: '' },
    chatPreferences: {},
    setBotPermissions: async (...args) => changes.push(args),
  });
  let tree;
  try {
    await act(async () => {
      tree = create(React.createElement(ChatSettingsScreen, { route: { params: { threadId: thread.id } }, navigation: harness.navigation }));
    });
    const rendered = JSON.stringify(tree.toJSON());
    assert.ok(rendered.includes(t('Cue 原生账号')));
    const advanced = tree.root.findAll(node => node.props.accessibilityLabel === t('高级') && typeof node.props.onPress === 'function')[0];
    await act(async () => { advanced.props.onPress(); });
    const crossSwitch = tree.root.findAllByType('Switch').find(node => node.props.accessibilityLabel === t('允许跨空间智能体通信'));
    assert.ok(crossSwitch, 'native bot must expose cross-space switch');
    assert.equal(crossSwitch.props.disabled, false, 'native bot cross-space switch must stay enabled offline');
    assert.equal(crossSwitch.props.value, true);
    const manageSwitch = tree.root.findAllByType('Switch').find(node => node.props.accessibilityLabel === t('管理它创建的智能体'));
    assert.equal(manageSwitch, undefined, 'server-only manageCreated switch must be hidden for native bots');
    await act(async () => { await crossSwitch.props.onValueChange(false); });
    assert.deepEqual(changes, [['native:cue:acc-1', { crossSpace: false }]]);
  } finally {
    if (tree) await act(async () => { tree.unmount(); });
  }
});
