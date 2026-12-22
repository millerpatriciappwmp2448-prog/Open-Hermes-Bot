const assert = require('node:assert/strict');
const { test } = require('node:test');
const React = require('react');
const { act, create } = require('react-test-renderer');
const NodeModule = require('node:module');
const harness = require('./helpers/native-screen-harness.cjs');

const {
  addVoiceCallSummary,
  clearVoiceCallSummaries,
  getVoiceCallSummaries,
  hydrateVoiceCallSummaries,
  interleaveMessagesAndCallSummaries,
  resetVoiceCallSummariesForTests,
} = require('../src/voiceCallSummaryStore.ts');
const { museEventArtifacts } = require('../src/museEvents.ts');
const { ChatScreen } = require('../src/screens/ChatScreen.tsx');
const { VoiceCallOverlay } = require('../src/components/VoiceCallOverlay.tsx');
const { VoiceCallModal } = require('../src/components/VoiceCallModal.tsx');
const { t } = require('../src/i18n/index.ts');

function textOf(node) {
  return node.findAllByType('Text').map(n => String(n.props.children ?? '')).join(' ');
}

function makeMuseBotAndThread(idSuffix = '1') {
  const bot = {
    id: `muse-call-${idSuffix}`,
    name: 'Muse Call',
    shape: 'cercle',
    color: '#2563eb',
    avatarStyle: 'muse-live',
    role: 'Muse',
    session: `sess-${idSuffix}`,
    nativeBinding: {
      id: `muse-call-${idSuffix}`,
      provider: 'muse',
      accountId: `acc-${idSuffix}`,
      agentId: `sess-${idSuffix}`,
      sessionId: `sess-${idSuffix}`,
      name: 'Muse Call',
    },
  };
  const thread = {
    id: `bot:muse-call-${idSuffix}`,
    kind: 'bot',
    botId: bot.id,
    name: 'Muse Call',
    preview: '',
    time: '',
    threadModel: '',
    sessionId: `sess-${idSuffix}`,
    typing: false,
  };
  return { bot, thread };
}

function makeBaseStore({ bots, threads, messages, activeCall = null, startVoiceCall, endVoiceCall, loadNativeHistory }) {
  return {
    bots,
    threads,
    messages,
    toggles: { showTools: false, autoRead: false },
    prefs: {},
    chatPreferences: {},
    connection: { status: 'connected' },
    pinnedOrder: [],
    activeCall,
    startVoiceCall,
    endVoiceCall,
    botById: id => bots.find(b => b.id === id),
    threadById: id => threads.find(th => th.id === id),
    send: () => {},
    stop: () => {},
    markRead: () => {},
    updateBot: async () => {},
    loadTodos: async () => {},
    loadNativeHistory: loadNativeHistory || (async () => {}),
    refreshThreadMessages: async () => {},
    refresh: async () => {},
    clearGroupGoalPreview: () => {},
    setViewingThread: () => {},
    musePromptsForAccount: () => [],
    dismissMusePrompt: () => {},
    refreshMusePrompts: async () => {},
    react: () => {},
    removeMessage: () => {},
  };
}

function loadIsolatedOverlayAndChat() {
  const modalPath = require.resolve('../src/components/VoiceCallModal.tsx');
  const overlayPath = require.resolve('../src/components/VoiceCallOverlay.tsx');
  const museNativePath = require.resolve('../src/museNative.ts');
  const origModal = require.cache[modalPath];
  const origOverlay = require.cache[overlayPath];
  const prevLoad = NodeModule._load;
  let listener = null;

  const mockMuseModule = {
    museNative: {
      startOfficialVoiceCall: async () => {},
      stopOfficialVoiceCall: async () => {},
      setOfficialVoiceMuted: async () => {},
      setOfficialVoiceSpeaker: async () => {},
      prewarmOfficialVoiceCall: async () => {},
    },
    addMuseOfficialVoiceListener: cb => {
      listener = cb;
      return {
        remove: () => {
          if (listener === cb) listener = null;
        },
      };
    },
  };

  delete require.cache[modalPath];
  delete require.cache[overlayPath];
  NodeModule._load = function patchedLoad(request, parent, isMain) {
    try {
      if (parent && NodeModule._resolveFilename(request, parent) === museNativePath) {
        return mockMuseModule;
      }
    } catch {}
    return prevLoad.call(this, request, parent, isMain);
  };

  let IsolatedOverlay;
  try {
    ({ VoiceCallOverlay: IsolatedOverlay } = require(overlayPath));
  } finally {
    NodeModule._load = prevLoad;
    if (origModal) require.cache[modalPath] = origModal;
    else delete require.cache[modalPath];
    if (origOverlay) require.cache[overlayPath] = origOverlay;
    else delete require.cache[overlayPath];
  }

  return {
    VoiceCallOverlay: IsolatedOverlay,
    getListener: () => listener,
  };
}

test('VoiceCallOverlay persists call summary into ChatScreen even when startVoiceCall is enabled, and survives remount/reload', async () => {
  harness.savedFiles.clear();
  resetVoiceCallSummariesForTests();
  const { VoiceCallOverlay: IsolatedOverlay, getListener } = loadIsolatedOverlayAndChat();
  const { bot, thread } = makeMuseBotAndThread('overlay');
  const initialMessages = [
    { id: 'm-1', from: 'user', text: '通话前的消息', createdAt: Date.now() - 60_000 },
  ];

  let activeCall = { threadId: thread.id, expandNonce: 0 };
  let historyCalls = 0;
  const updateStore = () => {
    harness.setStore(makeBaseStore({
      bots: [bot],
      threads: [thread],
      messages: { [thread.id]: initialMessages },
      activeCall,
      startVoiceCall: tid => { activeCall = { threadId: tid, expandNonce: 0 }; },
      endVoiceCall: () => { activeCall = null; },
      loadNativeHistory: async () => { historyCalls += 1; },
    }));
  };
  updateStore();

  const navRef = { isReady: () => true, navigate: () => {} };
  const route = { key: 'Chat-1', name: 'Chat', params: { threadId: thread.id } };

  let overlayTree;
  let chatTree;
  await act(async () => {
    overlayTree = create(
      React.createElement(IsolatedOverlay, { navigation: navRef, ready: true }),
      { createNodeMock: harness.createNodeMock },
    );
    chatTree = create(
      React.createElement(ChatScreen, { route, navigation: harness.navigation }),
      { createNodeMock: harness.createNodeMock },
    );
  });

  try {
    await act(async () => {
      await new Promise(r => setTimeout(r, 40));
    });
    const listener = getListener();
    assert.ok(listener, 'Official voice listener must register under VoiceCallOverlay');

    // Before hanging up, no call summary card yet
    assert.equal(chatTree.root.findAllByProps({ testID: 'voice-call-summary-card' }).length, 0);

    await act(async () => {
      listener({ type: 'state', state: 'connected' });
      listener({ type: 'transcript', role: 'user', text: '帮我看下明天的日程', isFinal: true });
      listener({ type: 'transcript', role: 'assistant', text: '明天上午 10 点有产品评审。', isFinal: true });
    });

    // Hang up via the global VoiceCallOverlay
    const historyCallsBeforeHangup = historyCalls;
    await act(async () => {
      overlayTree.root.findByProps({ testID: 'voice-hangup-btn' }).props.onPress();
    });
    updateStore();
    await act(async () => {
      overlayTree.update(React.createElement(IsolatedOverlay, { navigation: navRef, ready: true }));
      chatTree.update(React.createElement(ChatScreen, { route, navigation: harness.navigation }));
      await new Promise(r => setTimeout(r, 80));
    });

    assert.ok(historyCalls > historyCallsBeforeHangup, 'VoiceCallOverlay should still refresh native history on hangup');

    const cards = chatTree.root.findAllByProps({ testID: 'voice-call-summary-card' });
    assert.equal(cards.length, 1, 'ChatScreen must display VoiceCallSummaryCard immediately after VoiceCallOverlay hangup');
    const cardText = textOf(cards[0]);
    assert.ok(cardText.includes(t('语音通话')), `Expected voice call title in card, got: ${cardText}`);

    // Tap the call card to inspect the recorded transcript sheet
    await act(async () => {
      cards[0].props.onPress();
    });
    const modalJson = JSON.stringify(chatTree.toJSON());
    assert.ok(modalJson.includes('帮我看下明天的日程'), 'Summary sheet must display user voice turn');
    assert.ok(modalJson.includes('明天上午 10 点有产品评审。'), 'Summary sheet must display assistant voice turn');

    // Simulate app restart / leaving & re-entering ChatScreen: clear in-memory store, keep disk snapshot
    await act(async () => {
      chatTree.unmount();
      chatTree = null;
    });
    resetVoiceCallSummariesForTests();
    assert.equal(getVoiceCallSummaries(thread.id).length, 0);
    await hydrateVoiceCallSummaries();
    assert.equal(getVoiceCallSummaries(thread.id).length, 1, 'Call summary must survive disk hydration');

    await act(async () => {
      chatTree = create(
        React.createElement(ChatScreen, { route, navigation: harness.navigation }),
        { createNodeMock: harness.createNodeMock },
      );
    });
    assert.equal(
      chatTree.root.findAllByProps({ testID: 'voice-call-summary-card' }).length,
      1,
      'Remounted ChatScreen must still render persisted VoiceCallSummaryCard',
    );
  } finally {
    if (overlayTree) await act(async () => overlayTree.unmount());
    if (chatTree) await act(async () => chatTree.unmount());
    resetVoiceCallSummariesForTests();
  }
});

test('VoiceCallModal captures local keyboard/dictation prompts and assistant replies into onCallEnded summary', async () => {
  const bot = {
    id: 'hermes-local',
    name: 'Hermes Local',
    shape: 'capsule',
    color: '#0f766e',
    role: 'Hermes',
    session: 's-local',
  };
  const thread = {
    id: 'bot:hermes-local',
    kind: 'bot',
    botId: bot.id,
    name: 'Hermes Local',
    preview: '',
    time: '',
    threadModel: '',
    typing: false,
  };

  let capturedSummary = null;
  let sentPrompts = [];
  const makeEl = (msgs, typing = false) =>
    React.createElement(VoiceCallModal, {
      visible: true,
      onClose: () => {},
      onCallEnded: summary => { capturedSummary = summary; },
      thread: { ...thread, typing },
      bot,
      messages: msgs,
      onSend: txt => { sentPrompts.push(txt); },
      onStop: () => {},
    });

  let tree;
  await act(async () => {
    tree = create(makeEl([]), { createNodeMock: harness.createNodeMock });
  });

  try {
    // Open keyboard input inside local voice call and submit a prompt
    await act(async () => {
      tree.root.findByProps({ testID: 'voice-toggle-keyboard' }).props.onPress();
    });
    await act(async () => {
      const input = tree.root.findByType('TextInput');
      input.props.onChangeText('帮我检查一下构建状态');
    });
    await act(async () => {
      const input = tree.root.findByType('TextInput');
      input.props.onSubmitEditing();
    });
    assert.deepEqual(sentPrompts, ['帮我检查一下构建状态']);

    // Simulate assistant reply completing
    await act(async () => {
      tree.update(makeEl([
        { id: 'u1', from: 'user', text: '帮我检查一下构建状态' },
        { id: 'a1', from: bot.id, text: '构建全部通过，没有报错。' },
      ], false));
    });

    await act(async () => {
      tree.root.findByProps({ testID: 'voice-hangup-btn' }).props.onPress();
    });

    assert.ok(capturedSummary, 'Local voice call must emit summary on hangup');
    assert.ok(capturedSummary.durationSec >= 1, 'Duration must be >= 1s when turns occurred');
    assert.deepEqual(capturedSummary.turns, [
      { role: 'user', text: '帮我检查一下构建状态' },
      { role: 'assistant', text: '构建全部通过，没有报错。' },
    ]);
  } finally {
    if (tree) await act(async () => tree.unmount());
  }
});

test('interleaveMessagesAndCallSummaries preserves chronological order with and without message timestamps', () => {
  const base = 1_770_000_000_000;
  const msgsWithTs = [
    { id: 'm1', from: 'user', text: 'before', createdAt: base },
    { id: 'm2', from: 'bot', text: 'during', createdAt: base + 10_000 },
    { id: 'm3', from: 'user', text: 'after', createdAt: base + 60_000 },
  ];
  const summary = {
    id: 'cs-1',
    threadId: 't1',
    durationSec: 21,
    turns: [{ role: 'user', text: 'hi' }],
    startedAt: base + 5_000,
    endedAt: base + 26_000,
    afterMessageId: 'm1',
  };
  const orderedWithTs = interleaveMessagesAndCallSummaries(msgsWithTs, [summary]);
  assert.deepEqual(
    orderedWithTs.map(item => (item.kind === 'message' ? item.message.id : item.summary.id)),
    ['m1', 'm2', 'cs-1', 'm3'],
  );

  const msgsNoTs = [
    { id: 'a', from: 'user', text: 'first' },
    { id: 'b', from: 'bot', text: 'second' },
    { id: 'c', from: 'user', text: 'third' },
  ];
  const orderedFallback = interleaveMessagesAndCallSummaries(msgsNoTs, [{
    ...summary,
    afterMessageId: 'b',
  }]);
  assert.deepEqual(
    orderedFallback.map(item => (item.kind === 'message' ? item.message.id : item.summary.id)),
    ['a', 'b', 'cs-1', 'c'],
  );
});

test('Muse server end_call renders as VoiceCallSummaryCard when historical, suppresses bare call_in, and deduplicates when local summary matches', async () => {
  harness.savedFiles.clear();
  resetVoiceCallSummariesForTests();
  const { bot, thread } = makeMuseBotAndThread('history');
  const now = Date.now();

  const callInArts = museEventArtifacts({
    event_name: 'delta.presentation',
    payload: { presentation: { presentation_id: 'p-in', kind: 'call_in', data: { markdown: 'call_in' } } },
  });
  const endCallArts = museEventArtifacts({
    event_name: 'delta.presentation',
    payload: {
      presentation: {
        presentation_id: 'p-end',
        kind: 'end_call',
        data: { markdown: '语音通话已结束', duration_sec: 42 },
      },
    },
  });
  assert.equal(endCallArts[0].cardData.durationSec, 42);

  const historyMessages = [
    { id: 'muse-history:1', from: 'user', text: '先打个电话', createdAt: now - 120_000 },
    { id: 'muse-history:2', from: bot.id, text: '', artifacts: callInArts, createdAt: now - 100_000 },
    { id: 'muse-history:3', from: bot.id, text: '', artifacts: endCallArts, createdAt: now - 58_000 },
  ];

  harness.setStore(makeBaseStore({
    bots: [bot],
    threads: [thread],
    messages: { [thread.id]: historyMessages },
    startVoiceCall: () => {},
    endVoiceCall: () => {},
  }));
  const route = { key: 'Chat-h', name: 'Chat', params: { threadId: thread.id } };

  let tree;
  await act(async () => {
    tree = create(
      React.createElement(ChatScreen, { route, navigation: harness.navigation }),
      { createNodeMock: harness.createNodeMock },
    );
  });

  try {
    // 1. Historical call (no local summary yet): end_call renders a sleek VoiceCallSummaryCard (0:42), call_in stays hidden
    let cards = tree.root.findAllByProps({ testID: 'voice-call-summary-card' });
    assert.equal(cards.length, 1, 'Historical Muse end_call should render as a single VoiceCallSummaryCard');
    assert.ok(textOf(cards[0]).includes('0:42'), `Expected duration 0:42 in historical call card, got: ${textOf(cards[0])}`);
    assert.equal(tree.root.findAllByProps({ testID: 'muse-call-status-call_status:p-in' }).length, 0);

    // 2. Once a richer local VoiceCallSummary exists around the same time, server end_call deduplicates cleanly
    await act(async () => {
      addVoiceCallSummary(thread.id, {
        durationSec: 42,
        turns: [{ role: 'user', text: '本地完整转写' }],
        startedAt: now - 100_000,
        endedAt: now - 58_000,
      });
    });

    cards = tree.root.findAllByProps({ testID: 'voice-call-summary-card' });
    assert.equal(cards.length, 1, 'Matching local VoiceCallSummary must deduplicate server end_call card');

    // 3. Clearing call summaries removes local card cleanly
    await act(async () => {
      clearVoiceCallSummaries(thread.id);
    });
    assert.equal(getVoiceCallSummaries(thread.id).length, 0);
  } finally {
    if (tree) await act(async () => tree.unmount());
    resetVoiceCallSummariesForTests();
  }
});
