const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const React = require('react');
const { act, create } = require('react-test-renderer');

require('./helpers/native-screen-harness.cjs');

const {
  resolveBotProviderId,
  getAgentProvider,
  getProviderForBot,
  listAgentProviders,
  registerAgentProvider,
  resolveOfficialVoiceForBot,
  createMuseVoiceTransport,
  createCueVoiceTransport,
  loadCueThreadHistory,
  loadMuseThreadHistory,
} = require('../src/providers/index.ts');

const {
  isTransientMuseGatewayError,
  nativeBindingToBot,
  groupThread,
  toBot,
  previewOf,
  slug,
  uniqueId,
} = require('../src/store/helpers.ts');

const { t } = require('../src/i18n/index.ts');

// 1. Registry & provider resolution
assert.equal(resolveBotProviderId(undefined), 'hermes');
assert.equal(resolveBotProviderId({ id: 'h1', name: 'Hermes', shape: 'cercle', color: '#000', role: '', session: '' }), 'hermes');
assert.equal(
  resolveBotProviderId({
    id: 'm1',
    name: 'Muse',
    shape: 'cercle',
    color: '#000',
    role: 'Muse',
    session: '',
    nativeBinding: { id: 'm1', provider: 'muse', accountId: 'acc-m1', name: 'Muse', createdAt: 1 },
  }),
  'muse',
);
assert.equal(
  resolveBotProviderId({
    id: 'c1',
    name: 'Cue',
    shape: 'carre',
    color: '#2563eb',
    role: 'Cue',
    session: '',
    nativeBinding: { id: 'c1', provider: 'cue', accountId: 'acc-c1', sessionId: 'sess-c1', name: 'Cue', createdAt: 1 },
  }),
  'cue',
);

const hermes = getAgentProvider('hermes');
const muse = getAgentProvider('muse');
const cue = getAgentProvider('cue');
assert.equal(hermes.capabilities.supportsOfficialVoiceCall, false);
assert.equal(muse.capabilities.supportsOfficialVoiceCall, true);
assert.equal(muse.capabilities.supportsInteractivePrompts, true);
assert.equal(cue.capabilities.supportsOfficialVoiceCall, true);
assert.equal(cue.capabilities.supportsInteractivePrompts, false);
assert.equal(getAgentProvider('unknown-provider').id, 'hermes');
assert.ok(listAgentProviders().some(item => item.id === 'hermes'));
assert.ok(listAgentProviders().some(item => item.id === 'muse'));
assert.ok(listAgentProviders().some(item => item.id === 'cue'));

const customId = 'custom-provider-test';
registerAgentProvider({
  id: customId,
  displayName: 'Custom',
  defaultAccent: '#10b981',
  capabilities: {
    supportsOfficialVoiceCall: false,
    supportsAttachments: true,
    supportsSideSessions: false,
    supportsWorkspaceSheet: false,
    supportsCloudDesktop: false,
    supportsInteractivePrompts: false,
    usePhoneCallIcon: false,
  },
});
assert.equal(
  getProviderForBot({
    id: 'x1',
    name: 'X1',
    shape: 'cercle',
    color: '#10b981',
    role: 'Custom',
    session: '',
    nativeBinding: { id: 'x1', provider: customId, accountId: 'acc-x', name: 'X1', createdAt: 1 },
  }).id,
  customId,
);

// 2. Voice transport delegation & overrides (Muse & Cue)
async function testVoiceTransports() {
  const museEmitter = new EventEmitter();
  const museCalls = [];
  const museBot = {
    id: 'muse-bot',
    name: 'Muse',
    shape: 'cercle',
    color: '#2563eb',
    role: 'Muse',
    session: 's1',
    nativeBinding: { id: 'muse-bot', provider: 'muse', accountId: 'muse-acc', sessionId: 'muse-s1', name: 'Muse', createdAt: 1 },
  };
  const fakeMuseNative = {
    startOfficialVoiceCall: async (accountId, sessionId) => { museCalls.push(['start', accountId, sessionId]); },
    stopOfficialVoiceCall: async () => { museCalls.push(['stop']); },
    setOfficialVoiceMuted: async (muted) => { museCalls.push(['mute', muted]); },
    setOfficialVoiceSpeaker: async (enabled) => { museCalls.push(['speaker', enabled]); },
  };
  const fakeAddMuseListener = (fn) => {
    museEmitter.on('ev', fn);
    return { remove: () => museEmitter.off('ev', fn) };
  };

  const museTransport = resolveOfficialVoiceForBot(museBot, {
    museNative: fakeMuseNative,
    addMuseOfficialVoiceListener: fakeAddMuseListener,
  });
  assert.ok(museTransport);
  assert.equal(museTransport.isAvailable({ accountId: 'muse-acc', sessionId: 'muse-s1' }), true);
  assert.equal(museTransport.isAvailable({ accountId: '' }), false);

  const receivedMuseEvents = [];
  const unsubMuse = museTransport.subscribe(ev => receivedMuseEvents.push(ev));
  museEmitter.emit('ev', { type: 'state', state: 'connected', phase: 'speaking' });
  await museTransport.start({ accountId: 'muse-acc', sessionId: 'muse-s1' });
  await museTransport.setMuted(true);
  await museTransport.setSpeaker(false);
  await museTransport.stop();
  unsubMuse();
  museEmitter.emit('ev', { type: 'state', state: 'disconnected' });

  assert.equal(receivedMuseEvents.length, 1);
  assert.equal(receivedMuseEvents[0].state, 'connected');
  assert.deepEqual(museCalls, [
    ['start', 'muse-acc', 'muse-s1'],
    ['mute', true],
    ['speaker', false],
    ['stop'],
  ]);

  // Cue transport requires sessionId both in isAvailable and start
  const cueEmitter = new EventEmitter();
  const cueCalls = [];
  const cueBot = {
    id: 'cue-bot',
    name: 'Cue',
    shape: 'carre',
    color: '#2563eb',
    role: 'Cue',
    session: 'cs1',
    nativeBinding: { id: 'cue-bot', provider: 'cue', accountId: 'cue-acc', sessionId: 'cue-s1', name: 'Cue', createdAt: 1 },
  };
  const fakeCueNative = {
    startOfficialVoiceCall: async (accountId, sessionId, displayName, languageTag) => {
      cueCalls.push(['start', accountId, sessionId, displayName, languageTag]);
    },
    stopOfficialVoiceCall: async () => { cueCalls.push(['stop']); },
    setOfficialVoiceMuted: async (muted) => { cueCalls.push(['mute', muted]); },
    setOfficialVoiceSpeaker: async (enabled) => { cueCalls.push(['speaker', enabled]); },
  };
  const fakeAddCueListener = (fn) => {
    cueEmitter.on('ev', fn);
    return { remove: () => cueEmitter.off('ev', fn) };
  };
  const cueTransport = resolveOfficialVoiceForBot(cueBot, {
    cueNative: fakeCueNative,
    addCueOfficialVoiceListener: fakeAddCueListener,
  });
  assert.ok(cueTransport);
  assert.equal(cueTransport.isAvailable({ accountId: 'cue-acc' }), false);
  assert.equal(cueTransport.isAvailable({ accountId: 'cue-acc', sessionId: 'cue-s1' }), true);
  await assert.rejects(() => cueTransport.start({ accountId: 'cue-acc' }));
  await cueTransport.start({ accountId: 'cue-acc', sessionId: 'cue-s1', displayName: 'Cue Alpha', languageTag: 'zh-CN' });
  await cueTransport.setMuted(false);
  await cueTransport.setSpeaker(true);
  await cueTransport.stop();
  assert.deepEqual(cueCalls, [
    ['start', 'cue-acc', 'cue-s1', 'Cue Alpha', 'zh-CN'],
    ['mute', false],
    ['speaker', true],
    ['stop'],
  ]);
  assert.ok(createMuseVoiceTransport());
  assert.ok(createCueVoiceTransport());
}

// 3. Thread history loaders (Cue 404 fallback + Muse lazy session attachment & prompt extraction)
async function testHistoryLoaders() {
  const cueRequests = [];
  let cueSocketStarted = false;
  const cueResult = await loadCueThreadHistory(
    {
      cueNative: {
        startSocket: async () => { cueSocketStarted = true; },
        request: async (_acc, pathStr) => {
          cueRequests.push(pathStr);
          if (pathStr.includes('getSessionView')) return { status: 404, body: '{}' };
          return {
            status: 200,
            body: JSON.stringify({
              events: [
                { id: 'u1', sender: 'user', content: 'hi cue', createdAt: 1796605000000 },
                { id: 'a1', sender: 'assistant', content: 'hello back', createdAt: 1796605005000 },
              ],
            }),
          };
        },
      },
    },
    { id: 'cue-1', provider: 'cue', accountId: 'cue-acc', sessionId: 'sess-cue-1', name: 'Cue', createdAt: 1 },
  );
  assert.equal(cueSocketStarted, true);
  assert.equal(cueRequests.length, 2);
  assert.match(cueRequests[0], /getSessionView/);
  assert.match(cueRequests[1], /getSessionV2/);
  assert.ok(cueResult);
  assert.equal(cueResult.prefix, 'cue-history:');
  assert.equal(cueResult.resolvedSessionId, 'sess-cue-1');
  assert.equal(cueResult.messages.length, 2);
  assert.equal(cueResult.messages[0].from, 'user');
  assert.equal(cueResult.messages[0].text, 'hi cue');
  assert.equal(cueResult.messages[1].from, 'cue-1');
  assert.equal(cueResult.messages[1].text, 'hello back');

  let warmedAccount = '';
  let attachedTo = '';
  let reloaded = false;
  const museResult = await loadMuseThreadHistory(
    {
      museNative: {
        gatewayRequest: async (_acc, pathStr) => {
          assert.match(pathStr, /session_id=real-muse-session/);
          return {
            status: 200,
            body: JSON.stringify({
              events: [
                { event: 'message.user', message_id: 'mu1', content: 'check inbox', timestamp_ms: 1796605100000 },
                {
                  event: 'message.assistant',
                  message_id: 'ma1',
                  content: 'Done!',
                  timestamp_ms: 1796605105000,
                },
              ],
            }),
          };
        },
      },
      ensureSubscription: async (accountId) => { warmedAccount = accountId; return 'sub-1'; },
      listSessions: async () => [{ id: 'real-muse-session', title: 'Main Chat' }],
      attachSession: async (_bid, sid) => { attachedTo = sid; },
      reloadBindings: async () => { reloaded = true; },
    },
    { id: 'muse-1', provider: 'muse', accountId: 'muse-acc', sessionId: 'muse:auto', name: 'Muse', createdAt: 1 },
  );
  assert.equal(warmedAccount, 'muse-acc');
  assert.equal(attachedTo, 'real-muse-session');
  assert.equal(reloaded, true);
  assert.ok(museResult);
  assert.equal(museResult.resolvedSessionId, 'real-muse-session');
  assert.equal(museResult.messages.length, 2);
  assert.equal(museResult.messages[0].id, 'muse-history:mu1');
  assert.equal(museResult.messages[1].text, 'Done!');
}

// 4. Extracted store helpers
assert.equal(isTransientMuseGatewayError(new Error('HTTP 502 bad gateway')), true);
assert.equal(isTransientMuseGatewayError(new Error('cvm_disabled')), false);
assert.equal(slug('Meta Muse (Moon)!'), 'meta-muse-moon');
assert.equal(uniqueId('bot', ['bot', 'bot-2']), 'bot-3');
assert.equal(previewOf([{ id: '1', from: 'user', text: '   ' }, { id: '2', from: 'bot', text: 'hello   world' }], 'fallback'), 'hello world');
const botFromBinding = nativeBindingToBot({
  id: 'cue-9',
  provider: 'cue',
  accountId: 'acc-9',
  sessionId: 'abcdef123456',
  name: 'Cue 9',
  createdAt: 100,
});
assert.equal(botFromBinding.role, 'Cue');
assert.equal(botFromBinding.session, 'abcdef12');
const mappedBot = toBot({
  id: 'h-main',
  name: 'Hermes',
  profile: 'default',
  primary: true,
  shape: 'cercle',
  color: '#000',
});
assert.equal(mappedBot.role, t('默认'));
const mappedGroup = groupThread(
  {
    id: 'grp-1',
    name: 'Council',
    lastActive: 1796605100,
    members: [{ bot: 'h-main', sessionId: 's1' }, { bot: 'muse-1', sessionId: 's2' }],
  },
  [{ id: 'm1', from: 'h-main', text: 'Latest note' }],
  true,
);
assert.equal(mappedGroup.pinned, true);
assert.equal(mappedGroup.preview, 'Latest note');

// 5. Architectural boundaries: store decomposition & UI provider consumption
const srcRoot = path.join(__dirname, '..', 'src');
const storeSrc = fs.readFileSync(path.join(srcRoot, 'store.tsx'), 'utf8');
const storeLines = storeSrc.split(/\r?\n/).length;
assert.ok(storeLines < 4200, `store.tsx should stay under 4200 lines after domain extraction (got ${storeLines})`);
for (const file of [
  'types.ts',
  'helpers.ts',
  'useVoiceCallStore.ts',
  'useMusePrompts.ts',
  'useCodexBridge.ts',
  'useBotAdmin.ts',
  'useNativeTargets.ts',
]) {
  assert.ok(fs.existsSync(path.join(srcRoot, 'store', file)), `Missing src/store/${file}`);
}
for (const file of ['types.ts', 'hermesProvider.ts', 'museProvider.ts', 'cueProvider.ts', 'registry.ts', 'index.ts']) {
  assert.ok(fs.existsSync(path.join(srcRoot, 'providers', file)), `Missing src/providers/${file}`);
}
const modalSrc = fs.readFileSync(path.join(srcRoot, 'components', 'VoiceCallModal.tsx'), 'utf8');
const overlaySrc = fs.readFileSync(path.join(srcRoot, 'components', 'VoiceCallOverlay.tsx'), 'utf8');
assert.match(modalSrc, /resolveOfficialVoiceForBot/);
assert.match(modalSrc, /getProviderForBot/);
assert.match(overlaySrc, /getProviderForBot/);
assert.match(storeSrc, /from '\.\/store\/useVoiceCallStore'/);
assert.match(storeSrc, /from '\.\/providers'/);

// 6. Mid-call rename persistence: updating bot/thread display name must NOT restart or hang up active call
async function testMidCallRenamePersistence() {
  const { museNative } = require('../src/museNative.ts');
  const { cueNative } = require('../src/cueNative.ts');
  const { VoiceCallModal } = require('../src/components/VoiceCallModal.tsx');

  const prevMuseStart = museNative.startOfficialVoiceCall;
  const prevMuseStop = museNative.stopOfficialVoiceCall;
  const prevCueStart = cueNative.startOfficialVoiceCall;
  const prevCueStop = cueNative.stopOfficialVoiceCall;

  let museStarts = 0;
  let museStops = 0;
  museNative.startOfficialVoiceCall = async () => { museStarts += 1; };
  museNative.stopOfficialVoiceCall = async () => { museStops += 1; };

  let cueStarts = 0;
  let cueStops = 0;
  cueNative.startOfficialVoiceCall = async () => { cueStarts += 1; };
  cueNative.stopOfficialVoiceCall = async () => { cueStops += 1; };

  let tree;
  try {
    const baseBot = {
      id: 'muse-rename-bot',
      name: 'Muse Initial',
      shape: 'cercle',
      color: '#2563eb',
      role: 'Muse',
      session: 'sess-rename',
      nativeBinding: {
        id: 'muse-rename-bot',
        provider: 'muse',
        accountId: 'acc-rename',
        sessionId: 'sess-rename',
        name: 'Muse Initial',
        createdAt: 1,
      },
    };
    const baseThread = {
      id: 'bot:muse-rename-bot',
      kind: 'bot',
      botId: 'muse-rename-bot',
      name: 'Muse Initial',
      preview: '',
      time: '',
      threadModel: '',
      sessionId: 'sess-rename',
      typing: false,
    };

    await act(async () => {
      tree = create(React.createElement(VoiceCallModal, {
        visible: true,
        onClose: () => {},
        thread: baseThread,
        bot: baseBot,
        messages: [],
        onSend: async () => {},
        onStop: async () => {},
      }));
    });
    assert.equal(museStarts, 1, 'Muse call starts once on mount');
    assert.equal(museStops, 0, 'Muse call must not stop on mount');

    await act(async () => {
      tree.update(React.createElement(VoiceCallModal, {
        visible: true,
        onClose: () => {},
        thread: { ...baseThread, name: 'Muse Auto-Renamed Thread' },
        bot: { ...baseBot, name: 'Muse Auto-Renamed Thread' },
        messages: [],
        onSend: async () => {},
        onStop: async () => {},
      }));
    });
    assert.equal(museStarts, 1, 'Muse call must not restart when thread/bot name changes mid-call');
    assert.equal(museStops, 0, 'Muse call must not stop when thread/bot name changes mid-call');

    await act(async () => {
      tree.unmount();
      tree = null;
    });
    assert.equal(museStops, 1, 'Muse call stops cleanly on unmount');

    const cueBot = {
      id: 'cue-rename-bot',
      name: 'Cue Initial',
      shape: 'carre',
      color: '#2563eb',
      role: 'Cue',
      session: 'cue-sess-1',
      nativeBinding: {
        id: 'cue-rename-bot',
        provider: 'cue',
        accountId: 'cue-acc-rename',
        sessionId: 'cue-sess-1',
        name: 'Cue Initial',
        createdAt: 1,
      },
    };
    const cueThread = {
      id: 'bot:cue-rename-bot',
      kind: 'bot',
      botId: 'cue-rename-bot',
      name: 'Cue Initial',
      preview: '',
      time: '',
      threadModel: '',
      sessionId: 'cue-sess-1',
      typing: false,
    };

    await act(async () => {
      tree = create(React.createElement(VoiceCallModal, {
        visible: true,
        onClose: () => {},
        thread: cueThread,
        bot: cueBot,
        messages: [],
        onSend: async () => {},
        onStop: async () => {},
      }));
    });
    assert.equal(cueStarts, 1, 'Cue call starts once on mount');
    assert.equal(cueStops, 0, 'Cue call must not stop on mount');

    await act(async () => {
      tree.update(React.createElement(VoiceCallModal, {
        visible: true,
        onClose: () => {},
        thread: { ...cueThread, name: 'Cue Renamed' },
        bot: { ...cueBot, name: 'Cue Renamed' },
        messages: [],
        onSend: async () => {},
        onStop: async () => {},
      }));
    });
    assert.equal(cueStarts, 1, 'Cue call must not restart when thread/bot name changes mid-call');
    assert.equal(cueStops, 0, 'Cue call must not stop when thread/bot name changes mid-call');
  } finally {
    if (tree) {
      await act(async () => tree.unmount());
    }
    museNative.startOfficialVoiceCall = prevMuseStart;
    museNative.stopOfficialVoiceCall = prevMuseStop;
    cueNative.startOfficialVoiceCall = prevCueStart;
    cueNative.stopOfficialVoiceCall = prevCueStop;
  }
}

Promise.all([testVoiceTransports(), testHistoryLoaders(), testMidCallRenamePersistence()])
  .then(() => {
    console.log('test-agent-provider-framework: ok');
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
