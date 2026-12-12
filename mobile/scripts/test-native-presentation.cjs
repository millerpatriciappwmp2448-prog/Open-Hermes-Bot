const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const ts = require('typescript');

const storage = new Map();
let cueQuotaStatus = 200;
let museQuotaStatus = 200;
let cueQuotaRequests = 0;
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'expo-secure-store') return {
    getItemAsync: async key => storage.get(key) ?? null,
    setItemAsync: async (key, value) => { storage.set(key, value); },
  };
  if (request === './cueNative' && parent?.filename.endsWith('nativeAgents.ts')) return { cueNative: { request: async (_accountId, path) => { cueQuotaRequests++; await new Promise(resolve => setTimeout(resolve, 5)); return { status: cueQuotaStatus, body: JSON.stringify(path.includes('Membership') ? { membership: { usedCredits: 4, limitCredits: 20 } } : { credits: { remainingCredits: 16 } }) }; } } };
  if (request === './museNative' && parent?.filename.endsWith('nativeAgents.ts')) return { museNative: { quotaAction: async () => ({ status: museQuotaStatus, body: JSON.stringify({ subscription: { tier: { name: 'Muse Plus' }, usage: { percentUsed: 12 } } }) }) } };
  return originalLoad.call(this, request, parent, isMain);
};
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, filename);

const { persistNativeBinding, preserveMuseSessionPresentation, readNativeBindings, readNativePickerAgents, readNativeAccountTargets, refreshNativeAccountQuota, updateNativeAgentPresentation, updateNativeBotPresentation, updateNativeBindingsForAccount, updateNativeBindingTarget } = require('../src/nativeAgents.ts');

(async () => {
  const binding = {
    id: 'native:cue:account-1:agent-1', provider: 'cue', accountId: 'account-1', agentId: 'agent-1',
    name: 'Original', section: 'Old team', sessionId: 'session-1',
  };
  storage.set('hermes.native.agent-bindings', JSON.stringify([binding]));
  storage.set('hermes.cue.accounts', JSON.stringify([{ accountId: 'account-1', displayName: 'Cue account', agents: [{ id: 'agent-1', name: 'Original', sessionId: 'session-1' }] }]));

  await updateNativeAgentPresentation('cue', 'account-1', 'agent-1', {
    name: 'Research Bot', section: 'Research', avatarColor: '#22c55e', avatarShape: 'star',
  });

  const [picker] = (await readNativePickerAgents()).filter(row => row.provider === 'cue');
  assert.deepEqual(
    [picker.name, picker.section, picker.avatarColor, picker.avatarShape],
    ['Research Bot', 'Research', '#22c55e', 'star'],
  );
  const account = JSON.parse(storage.get('hermes.cue.accounts'))[0];
  assert.deepEqual(
    [account.agents[0].displayName, account.agents[0].section, account.agents[0].avatarColor, account.agents[0].avatarShape],
    ['Research Bot', 'Research', '#22c55e', 'star'],
  );
  storage.set('hermes.native.agent-bindings', JSON.stringify([]));
  storage.set('hermes.cue.accounts', JSON.stringify([{ accountId: 'account-1', displayName: 'Cue account', agents: [{ id: 'agent-1', name: 'Original', sessionId: 'session-1' }] }]));
  const persistedCueBinding = {
    ...binding, name: 'Cue Bot', section: 'Research', avatarColor: '#22c55e', avatarShape: 'star',
  };
  await persistNativeBinding(persistedCueBinding);
  assert.deepEqual((await readNativeBindings()).map(row => [row.id, row.accountId, row.agentId]), [
    [persistedCueBinding.id, persistedCueBinding.accountId, persistedCueBinding.agentId],
  ]);
  const persistedCueAgent = JSON.parse(storage.get('hermes.cue.accounts'))[0].agents[0];
  assert.deepEqual([persistedCueAgent.displayName, persistedCueAgent.section, persistedCueAgent.avatarColor, persistedCueAgent.avatarShape], [
    'Cue Bot', 'Research', '#22c55e', 'star',
  ]);
  const cueWithoutAgent = {
    id: 'native:cue:account-no-agent', provider: 'cue', accountId: 'account-no-agent', agentId: '', name: 'Cue without session',
  };
  storage.set('hermes.native.agent-bindings', JSON.stringify([]));
  storage.set('hermes.cue.accounts', JSON.stringify([{ accountId: cueWithoutAgent.accountId, displayName: 'Cue', agents: [] }]));
  await assert.rejects(persistNativeBinding(cueWithoutAgent), /尚无可用的原生会话/);
  assert.deepEqual(JSON.parse(storage.get('hermes.native.agent-bindings')), [], 'a Cue account without a real target cannot create a bot');
  const persistedMuseBinding = {
    id: 'native:muse:account-2:session-2', provider: 'muse', accountId: 'account-2', agentId: 'session-2',
    name: 'Muse Bot', section: 'Creative', avatarColor: '#f97316', avatarShape: 'star', sessionId: 'session-2',
  };
  storage.set('hermes.native.agent-bindings', JSON.stringify([]));
  storage.set('hermes.muse.accounts', JSON.stringify([{ accountId: 'account-2', displayName: 'Muse account', sessions: [{ id: 'session-2', title: 'Original title' }] }]));
  await persistNativeBinding(persistedMuseBinding);
  assert.deepEqual((await readNativeBindings()).map(row => [row.id, row.accountId, row.agentId]), [
    [persistedMuseBinding.id, persistedMuseBinding.accountId, persistedMuseBinding.agentId],
  ]);
  const persistedMuseSession = JSON.parse(storage.get('hermes.muse.accounts'))[0].sessions[0];
  assert.deepEqual([persistedMuseSession.displayName, persistedMuseSession.section, persistedMuseSession.avatarColor, persistedMuseSession.avatarShape], [
    'Muse Bot', 'Creative', '#f97316', 'star',
  ]);
  const preservedCueBinding = {
    id: 'native:cue:account-presentation', provider: 'cue', accountId: 'account-presentation', agentId: 'agent-1',
    sessionId: 'session-1', name: 'Named Cue Bot', section: 'Research', avatarColor: '#22c55e', avatarShape: 'star',
  };
  storage.set('hermes.native.agent-bindings', JSON.stringify([preservedCueBinding]));
  storage.set('hermes.cue.accounts', JSON.stringify([{ accountId: 'account-presentation', displayName: 'Cue', agents: [{ id: 'agent-1', sessionId: 'session-1' }] }]));
  storage.set('hermes.cue.account.v1', JSON.stringify({ accountId: 'account-presentation', displayName: 'Cue', agents: [{ id: 'agent-1', sessionId: 'session-1' }] }));
  await updateNativeBotPresentation(preservedCueBinding.id, { name: 'Edited Bot', section: 'Mobile', avatarColor: '#ef4444', avatarShape: 'heart' });
  assert.deepEqual(
    [(await readNativeBindings())[0].name, JSON.parse(storage.get('hermes.cue.accounts'))[0].agents[0].displayName, JSON.parse(storage.get('hermes.cue.account.v1')).agents[0].displayName],
    ['Edited Bot', 'Edited Bot', 'Edited Bot'],
    'editing one account bot must update its agent presentation, not another account bot',
  );
  storage.set('hermes.native.agent-bindings', JSON.stringify([binding, {
    id: 'native:muse:account-2:session-2', provider: 'muse', accountId: 'account-2', agentId: 'session-2',
    name: 'Old title', sessionId: 'session-2',
  }]));
  storage.set('hermes.muse.accounts', JSON.stringify([{ accountId: 'account-2', displayName: 'Muse account', sessions: [{ id: 'session-2', title: 'Old title' }] }]));
  await updateNativeAgentPresentation('muse', 'account-2', 'session-2', {
    name: 'Muse Analyst', section: 'Creative', avatarColor: '#f97316', avatarShape: 'star',
  });
  const museRows = await readNativePickerAgents();
  const museBinding = museRows.find(row => row.provider === 'muse');
  assert.deepEqual(
    [museBinding.name, museBinding.section, museBinding.avatarColor, museBinding.avatarShape],
    ['Muse Analyst', 'Creative', '#f97316', 'star'],
  );
  const museAccount = JSON.parse(storage.get('hermes.muse.accounts'))[0];
  assert.deepEqual(
    [museAccount.sessions[0].displayName, museAccount.sessions[0].section, museAccount.sessions[0].avatarColor, museAccount.sessions[0].avatarShape],
    ['Muse Analyst', 'Creative', '#f97316', 'star'],
  );
  const syncedSessions = preserveMuseSessionPresentation(
    [{ id: 'session-2', title: 'Server title changed', preview: 'Latest message' }, { id: 'session-3', title: 'New session' }],
    museAccount.sessions,
  );
  assert.deepEqual(
    [syncedSessions[0].title, syncedSessions[0].displayName, syncedSessions[0].section, syncedSessions[0].avatarColor, syncedSessions[0].avatarShape],
    ['Server title changed', 'Muse Analyst', 'Creative', '#f97316', 'star'],
  );
  await updateNativeBindingsForAccount('muse', 'account-2', { sessions: syncedSessions });
  const refreshedMuseBinding = (await readNativePickerAgents()).find(row => row.provider === 'muse');
  assert.deepEqual(
    [refreshedMuseBinding.name, refreshedMuseBinding.section, refreshedMuseBinding.avatarColor, refreshedMuseBinding.avatarShape],
    ['Muse Analyst', 'Creative', '#f97316', 'star'],
  );
  await updateNativeBindingsForAccount('cue', 'account-1', { agents: [{ id: 'agent-1', sessionId: 'session-rotated' }] });
  assert.equal((await readNativeBindings()).find(row => row.provider === 'cue').sessionId, 'session-rotated', 'Cue binding follows a server-issued replacement session id');
  await updateNativeBindingsForAccount('muse', 'account-2', { quota: {
    tier: { name: 'Muse Plus' }, usage: { percentUsed: 3 }, statusSubtitle: 'Renews Dec 1',
    usageRowValueLabel: '3% used · 97% remaining', topupRowValueLabel: '120 credits',
  } });
  const summary = require('../src/nativeAgents.ts').nativeQuotaLabel({
    label: 'Muse Plus', detail: 'Renews Dec 1', valueLabel: '3% used · 97% remaining', topupLabel: '120 credits',
  });
  assert.match(summary, /3% used · 97% remaining/);
  assert.match(summary, /120 credits/);
  const percentSummary = require('../src/nativeAgents.ts').nativeQuotaLabel({ usedPercent: 3, remainingPercent: 97 });
  assert.match(percentSummary, /已用 3%/);
  assert.match(percentSummary, /剩余 97%/);
  await updateNativeBindingsForAccount('muse', 'account-2', { quota: { usage: {} } });
  const quotaAfterPartialRefresh = (await readNativePickerAgents()).find(row => row.provider === 'muse').quota;
  assert.equal(quotaAfterPartialRefresh.valueLabel, '3% used · 97% remaining');
  assert.equal(quotaAfterPartialRefresh.topupLabel, '120 credits');
  storage.set('hermes.native.agent-bindings', JSON.stringify([{ ...binding, name: 'Concurrent bot' }]));
  storage.set('hermes.cue.accounts', JSON.stringify([{ accountId: 'account-1', displayName: 'Cue account', agents: [{ id: 'agent-1', name: 'Original', sessionId: 'session-1' }] }]));
  await Promise.all([
    updateNativeBindingsForAccount('cue', 'account-1', { quota: { used: 6, remaining: 14 } }),
    updateNativeAgentPresentation('cue', 'account-1', 'agent-1', { name: 'Concurrent renamed bot', section: 'Agents' }),
  ]);
  const concurrentResult = (await readNativePickerAgents()).find(row => row.provider === 'cue');
  assert.equal(concurrentResult.name, 'Concurrent renamed bot');
  assert.equal(concurrentResult.quota.remaining, 14);
  storage.set('hermes.native.agent-bindings', JSON.stringify([{ ...binding, id: 'native:cue:account-1', name: 'Account Bot' }, { ...binding, id: 'native:cue:account-1:legacy', name: 'Legacy Bot' }]));
  assert.deepEqual((await readNativePickerAgents()).filter(row => row.accountId === 'account-1' && row.provider === 'cue').map(row => row.id), ['native:cue:account-1']);
  assert.equal((await readNativePickerAgents()).find(row => row.accountId === 'account-1' && row.provider === 'cue').name, 'Account Bot');
  storage.set('hermes.cue.accounts', JSON.stringify([{ accountId: 'cue-quota', displayName: 'Cue', quota: { remainingCredits: 10 }, agents: [] }]));
  storage.set('hermes.cue.account.v1', JSON.stringify({ accountId: 'cue-quota', displayName: 'Cue', quota: { remainingCredits: 10 } }));
  const cueCallsBeforeRefresh = cueQuotaRequests;
  const parallelCueRefreshes = await Promise.all([
    refreshNativeAccountQuota('cue', 'cue-quota'),
    refreshNativeAccountQuota('cue', 'cue-quota'),
    refreshNativeAccountQuota('cue', 'cue-quota'),
  ]);
  assert.deepEqual(parallelCueRefreshes, [true, true, true]);
  assert.equal(cueQuotaRequests - cueCallsBeforeRefresh, 2, 'same-account concurrent refreshes share one API fetch');
  const refreshedCue = JSON.parse(storage.get('hermes.cue.accounts'))[0];
  assert.deepEqual([refreshedCue.quota.usedCredits, refreshedCue.quota.remainingCredits, refreshedCue.quota.limitCredits], [4, 16, 20]);
  assert.equal(JSON.parse(storage.get('hermes.cue.account.v1')).quota.remainingCredits, 16);
  assert.equal(await refreshNativeAccountQuota('cue', 'cue-quota'), false, 'quota refresh is throttled per account');
  storage.set('hermes.cue.accounts', JSON.stringify([{ accountId: 'cue-failure', displayName: 'Cue', quota: { remainingCredits: 9 }, agents: [] }]));
  cueQuotaStatus = 503;
  assert.equal(await refreshNativeAccountQuota('cue', 'cue-failure'), false);
  assert.equal(JSON.parse(storage.get('hermes.cue.accounts'))[0].quota.remainingCredits, 9, 'failed quota refresh preserves last known value');
  cueQuotaStatus = 200;
  storage.set('hermes.muse.accounts', JSON.stringify([{ accountId: 'muse-quota', displayName: 'Muse', sessions: [] }]));
  assert.equal(await refreshNativeAccountQuota('muse', 'muse-quota'), true);
  assert.equal(JSON.parse(storage.get('hermes.muse.accounts'))[0].quota.tier.name, 'Muse Plus');
  storage.set('hermes.muse.accounts', JSON.stringify([{ accountId: 'muse-failure', displayName: 'Muse', quota: { tier: { name: 'Previously known' } }, sessions: [] }]));
  museQuotaStatus = 503;
  assert.equal(await refreshNativeAccountQuota('muse', 'muse-failure'), false);
  assert.equal(JSON.parse(storage.get('hermes.muse.accounts'))[0].quota.tier.name, 'Previously known', 'failed Muse refresh preserves last known value');

  const secondAgent = { ...binding, id: 'native:cue:account-1:agent-2', agentId: 'agent-2', sessionId: 'session-2', name: 'Writing bot' };
  storage.set('hermes.native.agent-bindings', JSON.stringify([binding, secondAgent]));
  storage.set('hermes.cue.accounts', JSON.stringify([{ accountId: 'account-1', displayName: 'Cue account', email: 'cue@example.com', agents: [
    { id: 'agent-1', name: 'Research', sessionId: 'session-1' },
    { id: 'agent-2', name: 'Writing', sessionId: 'session-2' },
  ] }]));
  assert.deepEqual((await readNativeBindings()).map(row => row.id), [binding.id, secondAgent.id]);
  assert.deepEqual(
    (await readNativePickerAgents()).filter(row => row.accountId === 'account-1').map(row => row.id),
    [binding.id, secondAgent.id],
    'all Cue agents created under one Cue account are surfaced as distinct bots',
  );
  const targets = await readNativeAccountTargets('cue', 'account-1');
  assert.deepEqual(targets.map(row => row.id), ['agent-1', 'agent-2']);
  assert.equal(await updateNativeBindingTarget(binding.id, 'not-from-this-account'), null);
  const directory = await require('../src/nativeAgents.ts').readNativeAccountDirectory();
  const cueDirEntry = directory.find(row => row.accountId === 'account-1' && row.provider === 'cue');
  assert.equal(cueDirEntry.botId, binding.id);
  assert.equal(cueDirEntry.botCount, 2, 'multiple Cue agents in one account expose every linked Cue bot');
  assert.deepEqual(cueDirEntry.linkedBots.map(row => row.agentId), ['agent-1', 'agent-2']);

  // Auto-ensuring a Cue account with 3 agents creates a distinct Bot for every agent
  storage.set('hermes.native.agent-bindings', JSON.stringify([]));
  const ensuredCue = await require('../src/nativeAgents.ts').ensureNativeBindingsForAccount('cue', {
    accountId: 'multi-cue',
    displayName: 'Multi Cue',
    email: 'multi@example.com',
    agents: [
      { id: 'a1', name: 'Analyst', sessionId: 's1' },
      { id: 'a2', name: 'Coder', sessionId: 's2' },
      { id: 'a3', name: 'Writer', sessionId: 's3' },
    ],
  }, { force: true });
  assert.equal(ensuredCue.length, 3);
  assert.deepEqual(ensuredCue.map(row => [row.agentId, row.name, row.accountEmail]), [
    ['a1', 'Analyst', 'multi@example.com'],
    ['a2', 'Coder', 'multi@example.com'],
    ['a3', 'Writer', 'multi@example.com'],
  ]);

  // Changing target on a single binding updates it cleanly while preserving existing binding ID
  storage.set('hermes.native.agent-bindings', JSON.stringify([binding]));
  const changed = await updateNativeBindingTarget(binding.id, 'agent-2');
  assert.deepEqual([changed.id, changed.name, changed.agentId, changed.sessionId], [binding.id, binding.name, 'agent-2', 'session-2']);
  const reused = await persistNativeBinding({ ...changed, id: 'native:cue:account-1', name: 'New account name', avatarStyle: 'brand' });
  assert.equal(reused.id, binding.id, 'updating an existing agent binding reuses its canonical bot ID');
  assert.equal(reused.avatarStyle, 'brand', 'brand avatarStyle persists on binding');
  await updateNativeBotPresentation(reused.id, { avatarStyle: 'bloub' });
  assert.equal((await readNativeBindings()).find(row => row.id === reused.id).avatarStyle, 'bloub');

  // Primary Cue agent is sorted first by nativeAccountTargets
  const sortedCueTargets = require('../src/nativeAgents.ts').nativeAccountTargets('cue', {
    accountId: 'cue-order',
    displayName: 'Cue Order',
    agents: [
      { id: 'sub-1', name: 'Sub Bot', sessionId: 's-sub', isPrimary: false },
      { id: 'main-1', name: 'Main Bot', sessionId: 's-main', isPrimary: true },
    ],
  });
  assert.deepEqual(sortedCueTargets.map(item => [item.id, item.isPrimary]), [['main-1', true], ['sub-1', false]]);

  // Connected Muse account with 0 sessions still ensures a lazy Muse Bot and upgrades cleanly once a real session arrives
  storage.set('hermes.native.agent-bindings', JSON.stringify([]));
  storage.set('hermes.muse.accounts', JSON.stringify([{ accountId: 'muse-lazy', displayName: 'Muse Lazy', sessionStoreId: 'store-muse', sessions: [] }]));
  const ensuredMuse = await require('../src/nativeAgents.ts').ensureNativeBindingsForAccount('muse', {
    accountId: 'muse-lazy', displayName: 'Muse Lazy', sessionStoreId: 'store-muse', sessions: [],
  }, { force: true });
  assert.equal(ensuredMuse.length, 1);
  assert.equal(ensuredMuse[0].sessionId, 'muse:auto');
  const upgraded = await require('../src/nativeAgents.ts').attachMuseBindingSession(ensuredMuse[0].id, 'real-muse-sess-99', 'First chat');
  assert.equal(upgraded.sessionId, 'real-muse-sess-99');
  assert.equal((await readNativeBindings()).find(row => row.id === ensuredMuse[0].id).sessionId, 'real-muse-sess-99');
  assert.equal(JSON.parse(storage.get('hermes.muse.accounts'))[0].sessions[0].id, 'real-muse-sess-99');

  // Switching into or renaming a Muse Bot must preserve each Muse side-session's own title
  storage.set('hermes.native.agent-bindings', JSON.stringify([{
    id: 'native:muse:acc-side',
    provider: 'muse',
    accountId: 'acc-side',
    agentId: 's-default',
    sessionId: 's-default',
    name: 'Muse (moon)',
  }]));
  storage.set('hermes.muse.accounts', JSON.stringify([{
    accountId: 'acc-side',
    displayName: 'Muse (moon)',
    sessions: [
      { id: 's-default', title: '默认会话' },
      { id: 's-report', title: '周报整理' },
    ],
  }]));
  await updateNativeBindingTarget('native:muse:acc-side', 's-report');
  await updateNativeBotPresentation('native:muse:acc-side', { name: 'Muse Renamed' });
  const sideTargets = await readNativeAccountTargets('muse', 'acc-side');
  assert.deepEqual(
    sideTargets.map(row => [row.id, row.name]),
    [['s-default', '默认会话'], ['s-report', '周报整理']],
    'Entering or renaming a Muse Bot must never overwrite side-session titles',
  );
  const preferTitleTargets = require('../src/nativeAgents.ts').nativeAccountTargets('muse', {
    accountId: 'acc-side',
    displayName: 'Muse (moon)',
    sessions: [{ id: 's-old', title: '项目排期', displayName: 'Muse (moon)' }],
  });
  assert.equal(preferTitleTargets[0].name, '项目排期', 'nativeAccountTargets must prefer session title over previously polluted displayName');

  console.log('PASS: native agent presentation persists to group picker and account registry');
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => { Module._load = originalLoad; });
