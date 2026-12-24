const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const vm = require('node:vm');
const ts = require('typescript');
const React = require('react');
const { act, create } = require('react-test-renderer');
const harness = require('./helpers/native-screen-harness.cjs');

function loadTsModule(filePath, mocks = {}) {
  const source = fs.readFileSync(filePath, 'utf8');
  const transpiled = ts.transpileModule(source, {
    fileName: filePath,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
  }).outputText;
  const mod = { exports: {} };
  const req = (spec) => {
    if (Object.prototype.hasOwnProperty.call(mocks, spec)) return mocks[spec];
    if (spec.startsWith('./') || spec.startsWith('../')) {
      const resolved = path.resolve(path.dirname(filePath), spec);
      for (const candidate of [`${resolved}.ts`, `${resolved}.tsx`, path.join(resolved, 'index.ts')]) {
        if (fs.existsSync(candidate)) return loadTsModule(candidate, mocks);
      }
    }
    throw new Error(`Unexpected require in test: ${spec}`);
  };
  const fn = vm.runInNewContext(`(function(require, module, exports){${transpiled}\n})`, {
    console, setTimeout, clearTimeout, URL, URLSearchParams, JSON, Promise, Date,
    Number, String, Array, Object, Map, Set, Error, Math, encodeURIComponent, decodeURIComponent,
  });
  fn(req, mod, mod.exports);
  return mod.exports;
}

const api = loadTsModule(path.resolve(__dirname, '../src/museConnections.ts'), {
  './i18n': { t: (key, vars) => (vars ? key.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? '')) : key) },
  './museNative': { museJson: JSON.parse, museNative: { gatewayRequest: async () => ({ status: 500, body: '{}' }) }, wakeMuseVm: async () => true },
});

const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms));

test('interconnectMuseGroupAccounts limits concurrency to 2, aggregates counts, and reports object progress', async () => {
  let activeInvites = 0;
  let maxActiveInvites = 0;
  const presets = [];
  const gw = async (accountId, reqPath, method, body) => {
    if (method === 'GET' && reqPath === '/peers/status') {
      return { status: 200, body: JSON.stringify({ muse_id: `muse-${accountId}`, invite_presets: ['restricted', 'collaborator', 'trusted'] }) };
    }
    if (method === 'GET' && reqPath.startsWith('/peers?')) {
      const alreadyWith = accountId === 'a' ? ['muse-b'] : accountId === 'b' ? ['muse-a'] : [];
      return { status: 200, body: JSON.stringify({ contacts: alreadyWith.map(museId => ({ muse_id: museId, status: 'verified' })) }) };
    }
    if (method === 'POST' && reqPath === '/peers/invites') {
      presets.push(JSON.parse(body).offered_preset);
      const pairKey = `${accountId}:${body}`;
      activeInvites += 1;
      maxActiveInvites = Math.max(maxActiveInvites, activeInvites);
      await delay(15);
      activeInvites -= 1;
      if (body.includes('"label":"E"')) return { status: 500, body: JSON.stringify({ error: 'quota exceeded' }) };
      const isPending = (accountId === 'c' && body.includes('"label":"D"')) || (accountId === 'd' && body.includes('"label":"C"'));
      return {
        status: 200,
        body: JSON.stringify({
          id: `inv-${accountId}`,
          fragment: isPending ? 'frag-pending' : `frag-${pairKey}`,
          url: `https://muse.ai/i/${accountId}#${isPending ? 'frag-pending' : `frag-${accountId}`}`,
          ...(isPending ? {} : { relationship_generation_id: `gen-${accountId}` }),
        }),
      };
    }
    if (method === 'POST' && reqPath === '/peers/invites/accept') {
      await delay(10);
      if (body.includes('frag-pending')) return { status: 200, body: JSON.stringify({ status: 'accepted' }) };
      return { status: 200, body: JSON.stringify({ status: 'accepted', relationship_generation_id: 'gen-accept' }) };
    }
    if (method === 'GET' && reqPath.endsWith('/sas')) {
      return { status: 200, body: JSON.stringify({ ceremony_id: `cer-${accountId}`, digits: '1234 5678' }) };
    }
    if (method === 'POST' && reqPath.includes('/sas/confirm')) {
      return { status: 200, body: JSON.stringify({ status: 'verified' }) };
    }
    return { status: 200, body: '{}' };
  };

  const progressEvents = [];
  const summary = await api.interconnectMuseGroupAccounts(
    [
      { accountId: 'a', name: 'A' },
      { accountId: 'b', name: 'B' },
      { accountId: 'c', name: 'C' },
      { accountId: 'd', name: 'D' },
      { accountId: 'e', name: 'E' },
      { accountId: 'a', name: 'A-dup' },
    ],
    { preset: 'collaborator', gatewayRequest: gw, onProgress: event => progressEvents.push(event) },
  );

  assert.ok(maxActiveInvites <= 2, `expected concurrency <= 2, got ${maxActiveInvites}`);
  assert.ok(maxActiveInvites === 2, `expected overlapping pairs to reach concurrency 2, got ${maxActiveInvites}`);
  assert.equal(summary.totalPairs, 10);
  assert.equal(summary.alreadyPaired, 1);
  assert.equal(summary.alreadyCount, 1);
  assert.equal(summary.paired, 4);
  assert.equal(summary.pairedCount, 4);
  assert.equal(summary.pending, 1);
  assert.equal(summary.pendingSasCount, 1);
  assert.equal(summary.errors.length, 4);
  assert.equal(summary.failedCount, 4);
  assert.ok(presets.includes('collaborator'));
  assert.ok(!presets.includes('trusted'), 'collaborator preset must not be escalated to trusted');

  assert.ok(progressEvents.length >= summary.totalPairs + 1);
  assert.ok(progressEvents.every(e => typeof e === 'object' && 'completed' in e && 'total' in e && 'currentLabel' in e && 'status' in e));
  assert.equal(progressEvents.at(-1).status, 'done');
  assert.equal(progressEvents.at(-1).completed, 10);
  assert.equal(progressEvents.at(-1).total, 10);
});

const museBindings = [
  { id: 'native:muse:m1', provider: 'muse', accountId: 'm1', agentId: 'ag-m1', sessionId: 'sess-m1', name: 'Muse One' },
  { id: 'native:muse:m2', provider: 'muse', accountId: 'm2', agentId: 'ag-m2', sessionId: 'sess-m2', name: 'Muse Two' },
];

const buttonByText = (tree, label) => tree.root.findAllByType('Pressable').find(n =>
  n.props.accessibilityLabel === label || n.findAllByType('Text').some(text => text.props.children === label));

test('NewAgentSheet renders Muse cloud interconnect card and never blocks group creation', async () => {
  harness.savedPreferences.set('hermes.native.agent-bindings', JSON.stringify(museBindings));
  harness.savedPreferences.set('hermes.muse.accounts', JSON.stringify([
    { accountId: 'm1', displayName: 'Muse One', agents: [{ id: 'ag-m1', sessionId: 'sess-m1' }] },
    { accountId: 'm2', displayName: 'Muse Two', agents: [{ id: 'ag-m2', sessionId: 'sess-m2' }] },
  ]));
  harness.setStore({
    bots: [], prefs: {}, connection: { status: 'connected' }, modelOptions: {}, modelPicks: {},
    reloadNativeBindings: async () => {}, botById: () => undefined, threadById: () => undefined,
    addGroup: async () => 'group-1',
  });

  const { t } = require('../src/i18n');
  const museConnections = require('../src/museConnections.ts');
  const origInterconnect = museConnections.interconnectMuseGroupAccounts;
  let release;
  const received = [];
  museConnections.interconnectMuseGroupAccounts = (accounts, opts) => {
    received.push({ accounts, preset: opts.preset });
    opts.onProgress?.({ completed: 0, total: 1, currentLabel: 'Muse One ↔ Muse Two', status: 'running' });
    return new Promise(resolve => { release = () => resolve({ totalPairs: 1, paired: 1, alreadyPaired: 0, pending: 0, errors: [], pairedCount: 1, alreadyCount: 0, pendingSasCount: 0, failedCount: 0 }); });
  };

  const { NewAgentSheet } = require('../src/screens/NewAgentSheet.tsx');
  let tree;
  await act(async () => {
    tree = create(React.createElement(NewAgentSheet, { visible: true, onClose() {} }), { createNodeMock: harness.createNodeMock });
  });
  try {
    await act(async () => { buttonByText(tree, t('群组')).props.onPress(); });
    await act(async () => { await delay(30); });
    assert.equal(tree.root.findAllByProps({ testID: 'group-create-muse-interconnect-card' }).length, 0, 'hidden before 2 Muse accounts are selected');

    await act(async () => { buttonByText(tree, 'Muse One').props.onPress(); });
    assert.equal(tree.root.findAllByProps({ testID: 'group-create-muse-interconnect-card' }).length, 0, 'hidden with only 1 Muse account');
    await act(async () => { buttonByText(tree, 'Muse Two').props.onPress(); });
    assert.ok(tree.root.findByProps({ testID: 'group-create-muse-interconnect-card' }));
    const interconnectBtn = tree.root.findByProps({ testID: 'group-create-muse-interconnect-btn' });
    assert.equal(tree.root.findByProps({ testID: 'group-muse-preset-collaborator' }).props.accessibilityState.selected, true, 'defaults to collaborator');
    assert.equal(buttonByText(tree, t('创建群组')).props.disabled, false);

    await act(async () => { tree.root.findByProps({ testID: 'group-muse-preset-trusted' }).props.onPress(); });
    await act(async () => { interconnectBtn.props.onPress(); });
    assert.equal(received[0].preset, 'trusted');
    assert.deepEqual(received[0].accounts.map(a => a.accountId), ['m1', 'm2']);
    assert.equal(buttonByText(tree, t('创建群组')).props.disabled, false, 'group creation stays enabled while interconnect runs');
    const progressLabel = t('已完成 {0}/{1}', { 0: '0', 1: '1' });
    assert.ok(tree.root.findAllByType('Text').some(n => n.props.children === progressLabel));

    await act(async () => { release(); await delay(10); });
    const summaryLabel = t('成功 {0} 对、已在互联 {1} 对、待确认 SAS {2} 对、失败 {3} 对', { 0: '1', 1: '0', 2: '0', 3: '0' });
    assert.ok(tree.root.findAllByType('Text').some(n => n.props.children === summaryLabel));
  } finally {
    museConnections.interconnectMuseGroupAccounts = origInterconnect;
    await act(async () => tree.unmount());
    harness.savedPreferences.delete('hermes.native.agent-bindings');
    harness.savedPreferences.delete('hermes.muse.accounts');
  }
});

test('MuseAgentsScreen exposes quick credential import button and fills from clipboard', async () => {
  const origLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === 'expo-clipboard') return { getStringAsync: async () => 'hatch_sess=clip-token-123', setStringAsync: async () => {} };
    return origLoad.call(this, request, parent, isMain);
  };
  let tree;
  try {
    delete require.cache[require.resolve('../src/screens/MuseAgentsScreen.tsx')];
    const { MuseAgentsScreen } = require('../src/screens/MuseAgentsScreen.tsx');
    harness.setStore({ reloadNativeBindings: async () => {}, bots: [], prefs: {}, connection: { status: 'connected' } });
    await act(async () => {
      tree = create(React.createElement(MuseAgentsScreen, {
        route: { key: 'muse', name: 'MuseAgents', params: { addAccount: true } },
        navigation: { ...harness.navigation, popTo() {} },
      }), { createNodeMock: harness.createNodeMock });
    });
    await act(async () => { await delay(20); });
    const quickBtn = tree.root.findByProps({ testID: 'muse-quick-import-credential-btn' });
    assert.ok(quickBtn);
    assert.equal(tree.root.findAllByProps({ testID: 'muse-credential-import' }).length, 0);
    await act(async () => { quickBtn.props.onPress(); await delay(10); });
    assert.equal(tree.root.findAllByProps({ testID: 'muse-credential-import' }).length, 1, 'quick button expands import panel');
    const input = tree.root.findAllByType('TextInput').find(n => n.props.value === 'hatch_sess=clip-token-123');
    assert.ok(input, 'clipboard text auto-fills credential input');
  } finally {
    Module._load = origLoad;
    if (tree) await act(async () => tree.unmount());
  }
});
