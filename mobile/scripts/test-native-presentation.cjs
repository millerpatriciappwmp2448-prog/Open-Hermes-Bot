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

const { persistNativeBinding, preserveMuseSessionPresentation, readNativeBindings, readNativePickerAgents, refreshNativeAccountQuota, updateNativeAgentPresentation, updateNativeBindingsForAccount } = require('../src/nativeAgents.ts');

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
  await Promise.all([
    updateNativeBindingsForAccount('cue', 'account-1', { quota: { used: 6, remaining: 14 } }),
    updateNativeAgentPresentation('cue', 'account-1', 'agent-1', { name: 'Concurrent renamed bot', section: 'Agents' }),
  ]);
  const concurrentResult = (await readNativePickerAgents()).find(row => row.provider === 'cue');
  assert.equal(concurrentResult.name, 'Concurrent renamed bot');
  assert.equal(concurrentResult.quota.remaining, 14);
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
  console.log('PASS: native agent presentation persists to group picker and account registry');
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => { Module._load = originalLoad; });