const assert = require('node:assert/strict');
const { test } = require('node:test');
const React = require('react');
const { act, create } = require('react-test-renderer');
const harness = require('./helpers/native-screen-harness.cjs');
const { MarkdownMessage, parseMarkdownBlocks, tokenizeInline } = require('../src/components/MarkdownMessage.tsx');
const { normalizeViewerUrl, readComputerViewerConfig, resolveHermesViewerUrl, saveComputerViewerUrl } = require('../src/computerViewer.ts');
const { normalizePushRelayConfig, readLocalPushRelay, writeLocalPushRelay } = require('../src/pushRelay.ts');
const { ToolsScreen } = require('../src/screens/ToolsScreen.tsx');
const { AutomationsScreen } = require('../src/screens/AutomationsScreen.tsx');
const { ComputerViewerScreen } = require('../src/screens/ComputerViewerScreen.tsx');
const { MessageSheet } = require('../src/screens/MessageSheet.tsx');
const { ConversationsScreen } = require('../src/screens/ConversationsScreen.tsx');
const { ChatMediaSearchSheet } = require('../src/components/ChatMediaSearchSheet.tsx');
const { parseShareLinkUrl } = require('../src/components/ShareLinkRouter.tsx');
const { parseDisplayMathLayout, renderLatexToUnicode } = require('../src/latexMath.ts');
const { parseMuseSchedules, parseMuseTaskRuns } = require('../src/museNative.ts');
const { t } = require('../src/i18n/index.ts');
const fs = require('node:fs');
const path = require('node:path');

test('MarkdownMessage parses headings, lists, blockquotes, tables, fenced code blocks, links and mentions', async () => {
  const sample = [
    '# Weekly Report',
    '',
    '> Important summary for @Atlas',
    '',
    '- **Done**: Deployed `v2.0` via [GitHub](https://github.com/example/repo)',
    '- *Pending*: Review PR',
    '',
    '| Bot | Status |',
    '| --- | --- |',
    '| Atlas | OK |',
    '',
    '```ts',
    'const ok = true;',
    '```',
  ].join('\n');
  const blocks = parseMarkdownBlocks(sample);
  assert.deepEqual(
    blocks.map(b => b.kind),
    ['heading', 'blockquote', 'list', 'table', 'code'],
  );
  assert.equal(blocks[4].lang, 'ts');
  assert.equal(blocks[4].content, 'const ok = true;');

  const inline = tokenizeInline('Hello **Atlas** ~~old~~ check `npm test` and [docs](https://example.com) @Atlas', ['Atlas']);
  assert.deepEqual(
    inline.map(tok => tok.kind),
    ['text', 'bold', 'text', 'strike', 'text', 'code', 'text', 'link', 'text', 'mention'],
  );

  let tree;
  await act(async () => {
    tree = create(React.createElement(MarkdownMessage, {
      text: sample,
      users: [{ id: 'atlas', name: 'Atlas', shape: 'capsule', color: '#4f9d8f', role: 'Hermes', session: '1' }],
      baseStyle: { color: '#111', fontSize: 16 },
    }));
  });
  try {
    const copyBtn = tree.root.findAllByType('Pressable').find(node => node.props.accessibilityLabel === t('复制代码'));
    assert.ok(copyBtn, 'fenced code block should render a copy button');
    await act(async () => copyBtn.props.onPress());
  } finally {
    if (tree) await act(async () => tree.unmount());
  }
});

test('ComputerViewer persists global and per-bot Hermes URLs and renders Cue/Muse/Hermes modes safely', async () => {
  harness.savedPreferences.clear();
  assert.equal(normalizeViewerUrl('host.ts.net:6080/vnc.html'), 'https://host.ts.net:6080/vnc.html');
  assert.equal(normalizeViewerUrl('javascript:alert(1)'), '');

  await saveComputerViewerUrl('https://host.ts.net:6080/vnc.html');
  await saveComputerViewerUrl('https://special.ts.net/vnc.html', 'bot-special');
  const cfg = await readComputerViewerConfig();
  assert.equal(resolveHermesViewerUrl(cfg, 'bot-default'), 'https://host.ts.net:6080/vnc.html');
  assert.equal(resolveHermesViewerUrl(cfg, 'bot-special'), 'https://special.ts.net/vnc.html');

  const cueBot = {
    id: 'native:cue:a:1',
    name: 'Cue Main',
    shape: 'cercle',
    color: '#2563eb',
    role: 'Cue',
    session: 'sess-1',
    nativeBinding: { id: 'native:cue:a:1', provider: 'cue', accountId: 'a', agentId: '1', sessionId: 'sess-1', name: 'Cue Main' },
  };
  const cueThread = { id: 'bot:native:cue:a:1', kind: 'bot', botId: cueBot.id, name: cueBot.name, preview: '', time: '', threadModel: '' };
  harness.setStore({
    bots: [cueBot],
    threads: [cueThread],
    connection: { status: 'offline', url: '', device: '', model: '', provider: '' },
    threadById: id => (id === cueThread.id ? cueThread : undefined),
    botById: id => (id === cueBot.id ? cueBot : undefined),
  });
  let tree;
  await act(async () => {
    tree = create(React.createElement(ComputerViewerScreen, {
      route: { key: 'cv', name: 'ComputerViewer', params: { threadId: cueThread.id } },
      navigation: harness.navigation,
    }));
  });
  try {
    const texts = tree.root.findAllByType('Text').map(node => node.props.children).flat();
    assert.ok(texts.includes(t('Cue 云端电脑')));
  } finally {
    if (tree) await act(async () => tree.unmount());
  }
});

test('ToolsScreen lists MCP servers and skills and toggles MCP state via bridge store', async () => {
  const savedCalls = [];
  let catalog = {
    bot: 'default',
    profile: 'default',
    mcpServers: [{ name: 'fetch', enabled: true, transport: 'stdio', target: 'uvx mcp-server-fetch', managed: false, description: 'Web reader' }],
    skills: [{ id: 'research', name: 'Research', description: 'Deep research helper', scope: 'global' }],
    toolsets: [],
  };
  harness.setStore({
    bots: [{ id: 'default', name: 'Hermes', shape: 'cercle', color: '#8b5cf6', role: '默认', session: '', primary: true }],
    connection: { status: 'connected', url: 'https://host.ts.net', device: 'iPhone', model: '', provider: '' },
    loadBotTools: async () => catalog,
    saveBotMcpServer: async (botId, name, spec) => {
      savedCalls.push([botId, name, spec]);
      catalog = {
        ...catalog,
        mcpServers: catalog.mcpServers.map(item => (item.name === name ? { ...item, ...spec } : item)),
      };
      return catalog;
    },
    deleteBotMcpServer: async () => ({ ...catalog, mcpServers: [] }),
  });

  let tree;
  await act(async () => {
    tree = create(React.createElement(ToolsScreen, {
      route: { key: 'tools', name: 'Tools', params: { botId: 'default' } },
      navigation: harness.navigation,
    }));
  });
  try {
    const toggleBtn = tree.root.findAllByType('Pressable').find(
      node => node.props.accessibilityLabel === `fetch ${t('已启用')}`,
    );
    assert.ok(toggleBtn, 'MCP server toggle button should render');
    await act(async () => toggleBtn.props.onPress());
    assert.deepEqual(savedCalls.at(-1), ['default', 'fetch', { enabled: false }]);
  } finally {
    if (tree) await act(async () => tree.unmount());
  }
});

test('PushRelay normalizes URLs and AutomationsScreen loads jobs and saves push relay', async () => {
  harness.savedPreferences.clear();
  const normalized = normalizePushRelayConfig({ enabled: true, kind: 'bark', url: 'api.day.app/abc123/' });
  assert.equal(normalized.url, 'https://api.day.app/abc123/');
  assert.equal(normalized.enabled, true);

  await writeLocalPushRelay(normalized);
  assert.equal((await readLocalPushRelay()).url, 'https://api.day.app/abc123/');

  const savedRelays = [];
  harness.setStore({
    bots: [{ id: 'default', name: 'Hermes', shape: 'cercle', color: '#8b5cf6', role: '默认', session: '', primary: true }],
    connection: { status: 'connected', url: 'https://host.ts.net', device: 'iPhone', model: '', provider: '' },
    loadJobs: async () => [{ id: 'job-1', name: 'Daily digest', schedule: '0 8 * * *', state: 'active' }],
    jobAction: async () => {},
    loadRuns: async () => [],
    loadPushRelay: async () => normalized,
    savePushRelay: async value => { savedRelays.push(value); return value; },
    testPushRelay: async () => ({ ok: true, status: 200 }),
  });

  let tree;
  await act(async () => {
    tree = create(React.createElement(AutomationsScreen));
  });
  try {
    const texts = tree.root.findAllByType('Text').map(node => node.props.children).flat();
    assert.ok(texts.includes('Daily digest'), 'AutomationsScreen should render scheduled jobs across bots');
  } finally {
    if (tree) await act(async () => tree.unmount());
  }
});

test('MessageSheet renders Grok Bot 6-emoji reaction bar, quote preview, reply/resend, and isolated danger card', async () => {
  const reactions = [];
  const replies = [];
  const resends = [];
  const removed = [];
  const bot = { id: 'default', name: 'Hermes', shape: 'cercle', color: '#8b5cf6', role: 'Hermes', session: 's1' };
  const thread = { id: 'bot:default', kind: 'bot', botId: 'default', name: 'Hermes', preview: '', time: '', threadModel: '' };
  harness.setStore({
    bots: [bot],
    threads: [thread],
    chatPreferences: { default: { tapbacks: true } },
    threadById: id => (id === thread.id ? thread : undefined),
    botById: id => (id === bot.id ? bot : undefined),
    react: (tid, mid, emoji) => reactions.push([tid, mid, emoji]),
    removeMessage: (tid, mid) => removed.push([tid, mid]),
  });

  const userMsg = { id: 'm-1', from: 'user', text: 'Please summarize our roadmap', createdAt: Date.now() };
  let tree;
  await act(async () => {
    tree = create(React.createElement(MessageSheet, {
      visible: true,
      onClose: () => {},
      threadId: thread.id,
      message: userMsg,
      authorName: t('你'),
      canResend: true,
      onReply: m => replies.push(m.id),
      onResend: m => resends.push(m.id),
    }));
  });
  try {
    assert.ok(tree.root.findByProps({ testID: 'message-reaction-bar' }), '6-emoji reaction pill bar should render');
    assert.ok(tree.root.findByProps({ testID: 'message-preview-card' }), 'message preview card should render');
    assert.ok(tree.root.findByProps({ testID: 'message-action-card' }), 'primary action card should render');
    assert.ok(tree.root.findByProps({ testID: 'message-danger-card' }), 'isolated danger card should render');

    const emojiBtns = tree.root.findByProps({ testID: 'message-reaction-bar' }).findAllByType('Pressable');
    assert.equal(emojiBtns.length, 6, 'reaction pill bar should offer 6 emojis');
    await act(async () => emojiBtns[2].props.onPress());
    assert.deepEqual(reactions, [['bot:default', 'm-1', '😂']]);

    const pressables = tree.root.findAllByType('Pressable');
    const findByText = label => pressables.find(node =>
      node.findAllByType('Text').some(tx => tx.props.children === label),
    );
    await act(async () => findByText(t('引用回复')).props.onPress());
    assert.deepEqual(replies, ['m-1']);
    await act(async () => findByText(t('重新发送')).props.onPress());
    assert.deepEqual(resends, ['m-1']);
    await act(async () => findByText(t('删除消息')).props.onPress());
    assert.deepEqual(removed, [['bot:default', 'm-1']]);
  } finally {
    if (tree) await act(async () => tree.unmount());
  }
});

test('ConversationsScreen long-press menu renders native iOS preview card, popover actions, settings jump, and danger row', async () => {
  const pins = [];
  const navCalls = [];
  const origNav = harness.navigation.navigate;
  harness.navigation.navigate = (screen, params) => navCalls.push([screen, params]);
  const bot = { id: 'default', name: 'Atlas', shape: 'capsule', color: '#4f9d8f', role: 'Hermes', session: 's1', section: '研发组' };
  const thread = {
    id: 'bot:default',
    kind: 'bot',
    botId: 'default',
    name: 'Atlas',
    section: '研发组',
    preview: 'Ready',
    time: '刚刚',
    threadModel: 'gpt-5',
    pinned: false,
    unread: false,
  };
  harness.setStore({
    bots: [bot],
    threads: [thread],
    connection: { status: 'connected', url: 'https://host.ts.net', device: 'iPhone', model: 'gpt-5', provider: 'openai' },
    prefs: { defaultModel: 'gpt-5', host: 'host.ts.net', connected: true },
    modelOptions: {},
    botById: id => (id === bot.id ? bot : undefined),
    togglePin: async id => { pins.push(id); },
    markRead: () => {},
    markUnread: () => {},
    removeThread: async () => {},
    updateBot: async () => {},
  });

  let tree;
  await act(async () => {
    tree = create(React.createElement(ConversationsScreen));
  });
  try {
    const row = tree.root.findAllByType('Pressable').find(node => typeof node.props.onLongPress === 'function');
    assert.ok(row, 'home thread row should expose onLongPress');
    await act(async () => row.props.onLongPress());

    assert.ok(tree.root.findByProps({ testID: 'home-bot-menu-header' }), 'elevated preview card should render');
    assert.ok(tree.root.findByProps({ testID: 'home-bot-menu-actions' }), 'native iOS context menu popover should render');
    assert.ok(tree.root.findByProps({ testID: 'home-bot-menu-danger' }), 'destructive danger row should render');

    const settingsBtn = tree.root.findByProps({ testID: 'home-bot-action-settings' });
    await act(async () => settingsBtn.props.onPress());
    assert.deepEqual(navCalls.at(-1), ['ChatSettings', { threadId: 'bot:default' }]);
  } finally {
    harness.navigation.navigate = origNav;
    if (tree) await act(async () => tree.unmount());
  }
});

test('LaTeX math renderer handles inline math, display fractions, and ignores bare currency', async () => {
  assert.equal(renderLatexToUnicode('E = mc^2'), 'E = mc²');
  assert.equal(renderLatexToUnicode('\\alpha + \\beta \\le \\gamma'), 'α + β ≤ γ');
  const layout = parseDisplayMathLayout('f(x) = \\frac{a + b}{c^2}');
  assert.equal(layout.kind, 'fraction');
  assert.equal(layout.numerator, 'a + b');
  assert.equal(layout.denominator, 'c²');

  const tokens = tokenizeInline('Price is $100 and energy is $E = mc^2$ with \\(\\alpha\\)', []);
  assert.equal(tokens.filter(tok => tok.kind === 'math').length, 2, 'should parse 2 math tokens and ignore $100');

  const blocks = parseMarkdownBlocks('$$\nf(x) = \\frac{1}{x^2}\n$$');
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].kind, 'math');

  let tree;
  await act(async () => {
    tree = create(React.createElement(MarkdownMessage, {
      text: 'Result:\n$$\nf(x) = \\frac{1}{x^2}\n$$',
      users: [],
      baseStyle: { color: '#111', fontSize: 16 },
    }));
  });
  try {
    assert.ok(tree.root.findByProps({ testID: 'markdown-math-block' }), 'display math block should render');
  } finally {
    if (tree) await act(async () => tree.unmount());
  }
});

test('ShareLinkRouter URL parser, ChatMediaSearchSheet, and App root (without Dynamic Island pill) work cleanly', async () => {
  assert.deepEqual(
    parseShareLinkUrl('hermesbot://share?text=Summarize%20this&url=https%3A%2F%2Fexample.com'),
    { text: 'Summarize this\nhttps://example.com', bot: undefined },
  );
  assert.equal(parseShareLinkUrl('https://example.com'), null);

  const appSrc = fs.readFileSync(path.join(__dirname, '..', 'App.tsx'), 'utf8');
  assert.doesNotMatch(appSrc, /LiveTaskPill/, 'App.tsx must not render the floating Dynamic Island LiveTaskPill');

  const sampleMessages = [
    { id: 'm1', from: 'user', text: 'Check https://example.com/spec', createdAt: Date.now() },
    { id: 'm2', from: 'default', text: 'Roadmap summary ready', createdAt: Date.now() },
    { id: 'm3', from: 'user', text: 'design.png', kind: 'attachment', attachment: { kind: '照片', name: 'design.png', size: '1.2 MB', uri: 'file:///design.png', mimeType: 'image/png' } },
  ];
  let mediaTree;
  await act(async () => {
    mediaTree = create(React.createElement(ChatMediaSearchSheet, {
      visible: true,
      onClose: () => {},
      threadName: 'Atlas',
      messages: sampleMessages,
    }));
  });
  try {
    assert.ok(mediaTree.root.findByProps({ testID: 'chat-media-search-sheet' }));
  } finally {
    if (mediaTree) await act(async () => mediaTree.unmount());
  }
});

test('Muse schedules parser, AutomationsScreen Muse support, and Cue schedule notice work offline from Hermes', async () => {
  const parsed = parseMuseSchedules({
    ok: true,
    result: {
      schedules: [
        { id: 'hb-1', title: 'Heartbeat', mode: 'heartbeat', is_heartbeat: true, enabled: true },
        { id: 'job-news', title: 'Morning News', schedule_key: 'daily@09:00', timezone: 'Asia/Shanghai', enabled: true, next_run_at_utc: 1796605200 },
        { id: 'job-int', title: 'Monitor', cadence: { kind: 'interval', interval_seconds: 1800 }, enabled: false },
      ],
    },
  });
  assert.equal(parsed.length, 2, 'heartbeat schedule should be filtered out');
  assert.equal(parsed[0].id, 'job-news');
  assert.equal(parsed[0].source, 'muse');
  assert.equal(parsed[0].state, 'scheduled');
  assert.equal(parsed[1].id, 'job-int');
  assert.equal(parsed[1].state, 'paused');

  const runs = parseMuseTaskRuns({
    ok: true,
    result: {
      runs: [{ id: 'r1', job_id: 'job-news', status: 'completed', title: 'Morning News', finished_at_utc: 1796518800 }],
    },
  });
  assert.equal(runs.length, 1);
  assert.match(runs[0].id, /^cron_job-news_\d{8}_\d{6}$/);

  const museBot = {
    id: 'native:muse:acc1:s1',
    name: 'Meta Muse',
    shape: 'cercle',
    color: '#2563eb',
    role: 'Muse',
    session: 's1',
    nativeBinding: { id: 'native:muse:acc1:s1', provider: 'muse', accountId: 'acc1', agentId: 's1', sessionId: 's1', name: 'Meta Muse' },
  };
  const cueBot = {
    id: 'native:cue:acc2:a1',
    name: 'Cue Main',
    shape: 'cercle',
    color: '#2563eb',
    role: 'Cue',
    session: 'cs1',
    nativeBinding: { id: 'native:cue:acc2:a1', provider: 'cue', accountId: 'acc2', agentId: 'a1', sessionId: 'cs1', name: 'Cue Main' },
  };
  const actions = [];
  harness.setStore({
    bots: [museBot, cueBot],
    connection: { status: 'offline', url: '', device: '', model: '', provider: '' },
    loadJobs: async botId => (botId === museBot.id ? parsed : []),
    loadRuns: async botId => (botId === museBot.id ? runs : []),
    jobAction: async (botId, jobId, action) => { actions.push([botId, jobId, action]); },
    loadPushRelay: async () => ({ enabled: false, kind: 'bark', url: '', token: '', group: 'Hermes Bot' }),
    savePushRelay: async value => value,
    testPushRelay: async () => ({ ok: true, status: 200 }),
  });

  let tree;
  await act(async () => {
    tree = create(React.createElement(AutomationsScreen));
  });
  try {
    const texts = tree.root.findAllByType('Text').map(node => node.props.children).flat();
    assert.ok(texts.includes('Morning News'), 'AutomationsScreen should list Muse schedules even when Hermes is offline');
    assert.ok(tree.root.findByProps({ testID: 'cue-schedules-note' }), 'AutomationsScreen should show honest Cue schedule note');
  } finally {
    if (tree) await act(async () => tree.unmount());
  }
});

test('Muse gateway Swift module coalesces subscriptions, resolves /chat/stream on first ACK, and ChatScreen avoids botById reload loops', () => {
  const museSwift = fs.readFileSync(path.join(__dirname, '..', 'modules', 'hermes-muse', 'HermesMuseModule.swift'), 'utf8');
  assert.match(museSwift, /private actor MuseSubscriptionRegistry/, 'Muse subscriptions must be coordinated by a thread-safe actor');
  assert.match(museSwift, /existingGate\(id: subscriptionId, accountId: accountId\)[\s\S]*?existingGate\.isPending\(\)/, 'Concurrent startChatSubscription calls must coalesce on in-flight gate instead of throwing CancellationError');
  assert.match(museSwift, /socket\.maximumMessageSize = 16 \* 1024 \* 1024/, 'Muse WebSocket must lift the default 1 MiB message size limit');
  assert.match(museSwift, /resolveStreamAck[\s\S]*?resolveOnFirstAck: true/, 'Muse /chat/stream must resolve immediately on the first NDJSON ACK line while keeping the stream open for events');
  assert.match(museSwift, /MuseWebSocketDelegate[\s\S]*?currentConnectStage/, 'Muse gateway must track WebSocket delegate state and diagnostic connection stage');

  const chatSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'ChatScreen.tsx'), 'utf8');
  assert.doesNotMatch(chatSrc, /loadNativeHistory\(threadId\)[\s\S]{0,160}\[botById,/, 'ChatScreen native history effect must not depend on botById and re-fire mid-turn');
});

test('Bloub and BotAvatar render safely outside NavigationContainer when useIsFocused would throw', async () => {
  const Module = require('node:module');
  const origLoad = Module._load;
  const FakeNavCtx = React.createContext(undefined);
  const paths = [
    require.resolve('../src/nav.ts'),
    require.resolve('../src/components/Bloub.tsx'),
    require.resolve('../src/components/BotAvatar.tsx'),
  ];
  const saved = new Map(paths.map(p => [p, require.cache[p]]));
  let tree;
  try {
    for (const p of paths) delete require.cache[p];
    Module._load = function (request, parent, isMain) {
      if (request === '@react-navigation/native') {
        return {
          NavigationContext: FakeNavCtx,
          useNavigation: () => { throw new Error("Couldn't find a navigation object. Is your component inside NavigationContainer?"); },
          useIsFocused: () => { throw new Error("Couldn't find a navigation object. Is your component inside NavigationContainer?"); },
        };
      }
      return origLoad.call(this, request, parent, isMain);
    };
    const { BotAvatar: IsolatedAvatar } = require('../src/components/BotAvatar.tsx');
    await act(async () => {
      tree = create(React.createElement(IsolatedAvatar, {
        shape: 'cercle',
        color: '#4f9d8f',
        size: 32,
        animated: true,
      }));
    });
    assert.ok(tree.toJSON(), 'BotAvatar/Bloub must render safely without NavigationContainer');
  } finally {
    if (tree) await act(async () => tree.unmount());
    Module._load = origLoad;
    for (const [p, mod] of saved.entries()) {
      if (mod) require.cache[p] = mod;
      else delete require.cache[p];
    }
  }
});

test('1-on-1 Muse/Cue stop cancellation, live tool updates, stream coalescing, and UX polish are wired', () => {
  const storeSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'store.tsx'), 'utf8');
  assert.match(storeSrc, /const stopNativeTurn = \(\) => \{[\s\S]*?'\/chat\/cancel'[\s\S]*?turnsRef\.current\[threadId\] = stopNativeTurn;/, '1-on-1 Muse/Cue turns must register turnsRef stop handler and send /chat/cancel for Muse');
  assert.match(storeSrc, /const toolInfo = museEventToolInfo\(name,/, 'Muse gateway event handler must surface live tool call updates');
  assert.match(storeSrc, /const scheduleStreamUpsert = \(\) => \{[\s\S]*?50/, 'Hermes observeRun must coalesce rapid streaming token bursts');
  assert.match(storeSrc, /if \(payload\.kind === 'attachment' && nativeBot\.provider !== 'muse'\)[\s\S]*?native-attach-unsupported/, '1-on-1 Cue bots must reject unsupported file attachments honestly while Muse uploads them natively');

  const museScreenSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'MuseAgentsScreen.tsx'), 'utf8');
  assert.match(museScreenSrc, /withSyncTimeout\(listMuseAccountSessions\(accountId\), 35_000/, 'Muse sync timeout must accommodate cold VM wake + Noise handshake');

  const composerSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'Composer.tsx'), 'utf8');
  assert.match(composerSrc, /t\('给 \{0\} 发消息', \{ '0': thread\.name\.trim\(\) \}\)/, 'Composer placeholder must personalize to the active bot/group name');
  assert.match(composerSrc, /nativeAttachmentUnsupported[\s\S]*?attachCardDisabled/, 'Composer attachment sheet must clearly indicate unsupported native attachments');

  const chatSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'ChatScreen.tsx'), 'utf8');
  assert.match(chatSrc, /testID="chat-inline-retry"/, 'ChatScreen must provide one-tap inline retry on failed bot messages');
  assert.match(chatSrc, /RefreshControl[\s\S]*?onPullRefresh/, 'ChatScreen must support pull-to-refresh for native history and Hermes sync');

  const convSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'ConversationsScreen.tsx'), 'utf8');
  assert.match(convSrc, /RefreshControl[\s\S]*?onPullRefresh/, 'ConversationsScreen must support pull-to-refresh');
  assert.match(convSrc, /draftBadge[\s\S]*?\[草稿\] /, 'ConversationsScreen must show [草稿] indicator for threads with unsent drafts');
});

test('History dedup, ComputerViewer Muse hosts, Cue 16MiB socket, drafts store, Muse attachments & schedule creator work cleanly', async () => {
  const viewerSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'ComputerViewerScreen.tsx'), 'utf8');
  assert.match(viewerSrc, /MuseAccountWebView[\s\S]*?browserMode/, 'ComputerViewerScreen wires MuseAccountWebView with browserMode for live Cloud Browser streaming');
  assert.match(viewerSrc, /testID="computer-viewer-muse-native"/, 'ComputerViewerScreen must render native Muse Cloud VM Console');

  const museLoginSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'MuseAgentsScreen.tsx'), 'utf8');
  assert.match(museLoginSrc, /MuseAccountWebView/, 'MuseAgentsScreen login page keeps native AccountWebView for sign-in');

  const cueSwift = fs.readFileSync(path.join(__dirname, '..', 'modules', 'hermes-cue', 'HermesCueModule.swift'), 'utf8');
  assert.match(cueSwift, /task\.maximumMessageSize = 16 \* 1024 \* 1024/, 'Cue WebSocket must lift the default 1 MiB message size limit');

  const storeSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'store.tsx'), 'utf8');
  assert.match(storeSrc, /mergeNativeHistoryMessages\(history, current\[threadId\] \|\| \[\], 'muse-history:'\)/, 'Muse loadNativeHistory must deduplicate local messages');
  assert.match(storeSrc, /mergeNativeHistoryMessages\(history, current\[threadId\] \|\| \[\], 'cue-history:'\)/, 'Cue loadNativeHistory must deduplicate local messages');
  assert.match(storeSrc, /prepareMuseAttachmentItem\(nativeBot\.accountId, payload\.attachment/, 'Muse 1-on-1 send must upload/attach images and files natively');

  const { getDraft, setDraftText, clearDraft, getAllDrafts, subscribeDrafts, _resetDraftsForTest } = require('../src/drafts.ts');
  _resetDraftsForTest();
  let notifications = 0;
  const unsub = subscribeDrafts(() => { notifications += 1; });
  setDraftText('bot:alpha', 'draft message');
  assert.equal(getDraft('bot:alpha'), 'draft message');
  assert.equal(getAllDrafts()['bot:alpha'], 'draft message');
  assert.ok(notifications >= 1);
  clearDraft('bot:alpha');
  assert.equal(getDraft('bot:alpha'), '');
  unsub();
  _resetDraftsForTest();

  const { buildMuseWorkspaceUploadPath, uploadMuseWorkspaceFile, prepareMuseAttachmentItem } = require('../src/museNative.ts');
  assert.match(buildMuseWorkspaceUploadPath('quarterly report (1).pdf'), /^workspace\/user\/files\/quarterly_report__1__[a-z0-9_]+\.pdf$/);

  const calls = [];
  const fakeGateway = async (accountId, reqPath, method, body) => {
    calls.push({ accountId, reqPath, method, body: JSON.parse(body) });
    return { status: 200, body: '{"ok":true}' };
  };
  // Multi-chunk base64 test (> 699,048 chars -> 2 chunks + /fs/rename)
  const rawBytes = Buffer.alloc(600_000, 0x61);
  const b64 = rawBytes.toString('base64');
  const uploadedPath = await uploadMuseWorkspaceFile('acc-1', 'big.txt', b64, fakeGateway);
  assert.match(uploadedPath, /^workspace\/user\/files\/big_.*\.txt$/);
  assert.equal(calls.length, 3, 'Multi-chunk upload should issue 2 /fs/write calls + 1 /fs/rename');
  assert.equal(calls[0].reqPath, '/fs/write');
  assert.equal(calls[0].body.overwrite, true);
  assert.equal(calls[0].body.append, false);
  assert.equal(calls[1].reqPath, '/fs/write');
  assert.equal(calls[1].body.overwrite, false);
  assert.equal(calls[1].body.append, true);
  assert.equal(calls[2].reqPath, '/fs/rename');
  const reconstructed = Buffer.concat([
    Buffer.from(calls[0].body.data_base64, 'base64'),
    Buffer.from(calls[1].body.data_base64, 'base64'),
  ]);
  assert.equal(reconstructed.equals(rawBytes), true, 'Chunked base64 upload must reconstruct exact byte-for-byte original payload');

  // Small image -> inline image item
  const imgItem = await prepareMuseAttachmentItem('acc-1', {
    kind: '照片',
    name: 'photo.png',
    size: '4 B',
    mimeType: 'image/png',
    file: { size: 4, arrayBuffer: async () => Uint8Array.from([0x89, 0x50, 0x4e, 0x47]).buffer },
  }, fakeGateway);
  assert.equal(imgItem.type, 'image');
  assert.equal(imgItem.mime_type, 'image/png');
  assert.equal(imgItem.data_base64, 'iVBORw==');

  const botAutoSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'BotAutomation.tsx'), 'utf8');
  assert.match(botAutoSrc, /testID="muse-schedule-creator"/, 'BotAutomation must offer Muse natural-language schedule creator');
  const autoScreenSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'AutomationsScreen.tsx'), 'utf8');
  assert.match(autoScreenSrc, /testID="automations-muse-creator"/, 'AutomationsScreen must offer Muse natural-language schedule creator');
});

test('Muse live /api/session VM discovery, quota rediscovery, side-chat create/delete, and quota parser work cleanly', async () => {
  const museSwift = fs.readFileSync(path.join(__dirname, '..', 'modules', 'hermes-muse', 'HermesMuseModule.swift'), 'utf8');
  assert.match(museSwift, /for sessionPath in \["\/api\/session\?vm_state=live", "\/api\/session"\]/, 'Muse VM discovery must query GET /api/session?vm_state=live first');
  assert.match(museSwift, /"endpoint_url", "endpointUrl"/, 'Muse VM discovery must parse endpoint_url from /api/session response');
  assert.match(museSwift, /let isInvalidVmType = snippetStr\.lowercased\(\)\.contains\("invalid vmtype"\)/, 'Muse lease-vm fallback must not let Invalid vmType overwrite earlier real errors');
  assert.match(museSwift, /looksLikeSubscriptionPayload/, 'Muse quotaAction must validate subscription payload before returning fast-path 200');
  assert.match(museSwift, /for pagePath in \["\/settings", "\/chat", "\/"\]/, 'Muse quotaAction must scan / in addition to /settings and /chat');
  assert.match(museSwift, /sourceUrls\.prefix\(96\)/, 'Muse quotaAction must scan up to 96 Next.js chunks to locate fetchSubscriptionAction');
  assert.match(museSwift, /tryRestQuotaEndpoints/, 'Muse quotaAction must include REST subscription fallback endpoints');

  const { deleteMuseAccountSession, museSessions } = require('../src/museNative.ts');
  const parsedList = museSessions({ ok: true, result: { sessions: [{ session_id: 's-1', title: 'Main', is_thread: false }, { session_id: 's-2', title: 'Side chat', is_thread: true }] } });
  assert.equal(parsedList.length, 2);
  assert.equal(parsedList[1].isThread, true);

  const deleteCalls = [];
  await deleteMuseAccountSession('acc-1', 's-2', async (accountId, reqPath, method, body) => {
    deleteCalls.push({ accountId, reqPath, method, body: JSON.parse(body) });
    return { status: 200, body: '{"ok":true}' };
  });
  assert.equal(deleteCalls.length, 1);
  assert.equal(deleteCalls[0].reqPath, '/api/session/delete');
  assert.deepEqual(deleteCalls[0].body, { method: '/api/session/delete', session_id: 's-2' });

  const { parseMuseQuota } = require('../src/museQuota.ts');
  const rscQuota = parseMuseQuota('0:["$@1"]\n1:{"success":true,"subscription":{"tier":{"name":"Muse Plus"},"usage":{"percentUsed":28},"usageRowLabel":"Weekly usage","usageRowValueLabel":"28% used","statusSubtitle":"Resets Mon"}}');
  assert.ok(rscQuota);
  assert.equal(rscQuota.tier.name, 'Muse Plus');
  assert.equal(rscQuota.usage.percentUsed, 28);
  assert.equal(rscQuota.usageRowValueLabel, '28% used');

  const snakeQuota = parseMuseQuota('{"result":{"subscription":{"usage":{"percent_used":42},"usage_row_label":"Main","usage_row_value_label":"42%","status_subtitle":"Resets soon"}}}');
  assert.ok(snakeQuota);
  assert.equal(snakeQuota.usage.percentUsed, 42);
  assert.equal(snakeQuota.usageRowValueLabel, '42%');
  assert.equal(snakeQuota.statusSubtitle, 'Resets soon');
  assert.equal(parseMuseQuota('<!DOCTYPE html><html><body>not quota</body></html>'), null);

  const chatSettingsSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'ChatSettingsScreen.tsx'), 'utf8');
  assert.match(chatSettingsSrc, /testID="chat-settings-new-muse-session"/, 'ChatSettingsScreen must offer creating a new Muse side session');
  assert.match(chatSettingsSrc, /confirmDeleteMuseSideSession/, 'ChatSettingsScreen must support deleting Muse side sessions');
  assert.match(chatSettingsSrc, /刷新会话与额度/, 'ChatSettingsScreen must refresh both sessions and quota');

  const botSheetSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'BotSheet.tsx'), 'utf8');
  assert.match(botSheetSrc, /confirmDeleteTarget/, 'BotSheet must support deleting Muse side sessions');
  assert.match(botSheetSrc, /新建 Muse 分会话/, 'BotSheet must offer creating a new Muse side session');
});

test('Home long-press department row avoids column flex:1 overlap and Codex bot chat controls desktop sessions inline', async () => {
  const convSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'ConversationsScreen.tsx'), 'utf8');
  assert.match(convSrc, /styles\.contextLabelCol[\s\S]*?styles\.contextRowTitle[\s\S]*?styles\.contextRowSub/, 'Department row inside vertical contextLabelCol must use contextRowTitle instead of flex:1 contextRowLabel');
  const titleStyleMatch = convSrc.match(/contextRowTitle:\s*\{([\s\S]*?)\}/);
  assert.ok(titleStyleMatch, 'contextRowTitle style must exist');
  assert.doesNotMatch(titleStyleMatch[1], /\bflex\s*:/, 'contextRowTitle inside a vertical column must not set flex:1');

  const { ChatScreen } = require('../src/screens/ChatScreen.tsx');
  const bot = { id: 'codex-sup', name: 'Codex 监督员', shape: 'cercle', color: '#10b981', role: 'Codex', session: 's1', capabilities: ['codex-supervisor'] };
  const thread = { id: 'bot:codex-sup', kind: 'bot', botId: bot.id, name: bot.name, preview: '', time: '', threadModel: '' };
  const sentToDesktop = [];
  const sentToPhoneBot = [];
  const watchStarts = [];
  harness.setStore({
    bots: [bot],
    threads: [thread],
    messages: { [thread.id]: [] },
    chatPreferences: {},
    connection: { status: 'connected', url: 'https://bridge.local', device: 'iPhone', model: '', provider: '' },
    botById: id => (id === bot.id ? bot : undefined),
    threadById: id => (id === thread.id ? thread : undefined),
    markRead: () => {},
    setViewingThread: () => {},
    loadTodos: async () => {},
    send: (tid, payload) => { sentToPhoneBot.push([tid, payload]); },
    loadCodexStatus: async () => ({
      enabled: false,
      state: 'stopped',
    }),
    loadCodexChats: async () => ({
      projects: [{ id: 'p-app', label: 'Hermes-iOS', path: 'D:/AI Projects/Open-Hermes-Bot' }],
      sections: [{ id: 'threads', name: 'Projects', items: ['codex:project:p-app'] }],
      threads: [{ id: 'desk-1', projectId: 'p-app', title: 'Fix Muse gateway', cwd: 'D:/AI Projects/Open-Hermes-Bot', status: { type: 'active' } }],
    }),
    loadCodexMessages: async id => ({
      messages: [
        { role: 'user', content: 'Audit lease-vm' },
        { role: 'assistant', content: 'Switched to /api/session?vm_state=live' },
      ],
      status: 'active',
      turnStatus: null,
    }),
    sendCodexMessage: async (id, prompt) => {
      sentToDesktop.push([id, prompt]);
      return { status: 'sent' };
    },
    startCodexWatch: async spec => {
      watchStarts.push(spec);
      return { enabled: true, state: 'watching', spec, observed: { title: 'Fix Muse gateway' } };
    },
    pauseCodexWatch: async () => ({ enabled: false, state: 'paused' }),
  });

  let tree;
  await act(async () => {
    tree = create(React.createElement(ChatScreen, {
      route: { key: 'chat', name: 'Chat', params: { threadId: thread.id } },
      navigation: harness.navigation,
    }), { createNodeMock: harness.createNodeMock });
  });
  try {
    const bar = tree.root.findByProps({ testID: 'codex-desktop-bar' });
    assert.ok(bar, 'Codex bot chat must display sticky desktop projects & sessions bar');
    await act(async () => { bar.props.onPress(); });
    assert.ok(tree.root.findByProps({ testID: 'codex-desktop-sheet' }), 'CodexDesktopSheet must open');

    // Expand project group & pick session
    await act(async () => { tree.root.findByProps({ testID: 'codex-group:project:p-app' }).props.onPress(); });
    await act(async () => { tree.root.findByProps({ testID: 'codex-choice:desk-1' }).props.onPress(); });
    assert.ok(tree.root.findByProps({ testID: 'codex-sheet-detail' }), 'Selecting a desktop session opens transcript & control view');
    assert.ok(JSON.stringify(tree.toJSON()).includes('Switched to /api/session?vm_state=live'), 'Desktop transcript messages should render');

    // One-tap continue task
    await act(async () => { await tree.root.findByProps({ testID: 'codex-sheet-continue' }).props.onPress(); });
    assert.equal(sentToDesktop.length, 1);
    assert.equal(sentToDesktop[0][0], 'desk-1');

    // Custom message send
    await act(async () => { tree.root.findByProps({ testID: 'codex-sheet-input' }).props.onChangeText('请继续跑完集成测试'); });
    await act(async () => { await tree.root.findByProps({ testID: 'codex-sheet-send' }).props.onPress(); });
    assert.deepEqual(sentToDesktop[1], ['desk-1', '请继续跑完集成测试']);

    // Inline watch editor must stay open without resetting selected session
    await act(async () => { tree.root.findByProps({ testID: 'codex-sheet-set-watch' }).props.onPress(); });
    assert.ok(tree.root.findByProps({ testID: 'codex-sheet-watch-form' }), 'Watch editor form must remain open for selected desktop session');
    await act(async () => { await tree.root.findByProps({ testID: 'codex-sheet-watch-save' }).props.onPress(); });
    assert.equal(watchStarts.length, 1);
    assert.equal(watchStarts[0].threadId, 'desk-1');

    // Handoff to phone Codex bot
    await act(async () => { tree.root.findByProps({ testID: 'codex-sheet-handoff' }).props.onPress(); });
    assert.equal(sentToPhoneBot.length, 1);
    assert.equal(sentToPhoneBot[0][0], thread.id);
    assert.match(sentToPhoneBot[0][1].text, /desk-1/);
  } finally {
    if (tree) await act(async () => tree.unmount());
  }
});

test('ConversationsScreen renders dynamic relative times, coordinator badge, and pinned reorder controls', async () => {
  const React = require('react');
  const { create, act } = require('react-test-renderer');
  const { t } = require('../src/i18n');
  const harness = require('./helpers/native-screen-harness.cjs');
  const { ConversationsScreen } = require('../src/screens/ConversationsScreen.tsx');
  const { ChatSettingsScreen } = require('../src/screens/ChatSettingsScreen.tsx');

  const oldEpoch = Math.floor(Date.now() / 1000) - 3600 * 3;
  const bots = [
    { id: 'chief', name: '总控', shape: 'cercle', color: '#f59e0b', role: 'Chief', session: 's1', permissions: { crossSpace: true, manageCreated: true, coordinator: true } },
    { id: 'dev', name: '开发', shape: 'square', color: '#3b82f6', role: 'Dev', session: 's2' },
  ];
  const threads = [
    { id: 'bot:p1', kind: 'bot', botId: 'dev', name: '开发A', preview: '等待指令', time: '刚刚', lastActivityAt: oldEpoch, threadModel: '', pinned: true },
    { id: 'bot:p2', kind: 'bot', botId: 'dev', name: '开发B', preview: '准备就绪', time: '刚刚', lastActivityAt: oldEpoch, threadModel: '', pinned: true },
    { id: 'bot:chief', kind: 'bot', botId: 'chief', name: '总控', preview: '已完成汇总', time: '刚刚', lastActivityAt: oldEpoch, threadModel: '', pinned: false },
  ];
  let order = ['bot:p1', 'bot:p2'];
  const permCalls = [];
  harness.setStore({
    bots,
    threads,
    messages: { 'bot:p1': [], 'bot:p2': [], 'bot:chief': [] },
    pinnedOrder: order,
    reorderPinned: async next => { order = next; },
    botById: id => bots.find(b => b.id === id),
    threadById: id => threads.find(t => t.id === id),
    setBotPermissions: async (botId, values) => { permCalls.push([botId, values]); },
    chatPreferences: {},
    modelOptions: {},
    modelPicks: {},
    connection: { status: 'connected', url: 'https://bridge.local', device: 'iPhone', model: '', provider: '' },
    prefs: { connected: true, host: 'https://bridge.local' },
  });

  let tree;
  await act(async () => {
    tree = create(React.createElement(ConversationsScreen), { createNodeMock: harness.createNodeMock });
  });
  try {
    const json = JSON.stringify(tree.toJSON());
    assert.ok(json.includes(t('{0}小时前', { '0': 3 })), 'Row time should dynamically compute 3h ago instead of stale 刚刚');
    assert.ok(json.includes(t('总协调')), 'Chief coordinator badge should render');

    const toggle = tree.root.findByProps({ testID: 'pinned-reorder-toggle' });
    await act(async () => { toggle.props.onPress(); });
    const moveRight = tree.root.findByProps({ testID: 'pin-move-right-bot:p1' });
    await act(async () => { moveRight.props.onPress(); });
    assert.deepEqual(order, ['bot:p2', 'bot:p1']);
  } finally {
    if (tree) await act(async () => tree.unmount());
  }

  let settingsTree;
  await act(async () => {
    settingsTree = create(React.createElement(ChatSettingsScreen, {
      route: { key: 'settings', name: 'ChatSettings', params: { threadId: 'bot:p1' } },
      navigation: harness.navigation,
    }), { createNodeMock: harness.createNodeMock });
  });
  try {
    const advancedToggle = settingsTree.root.findByProps({ testID: 'chat-settings-advanced-toggle' });
    await act(async () => { advancedToggle.props.onPress(); });
    const coordSwitch = settingsTree.root.findByProps({ testID: 'coordinator-permission-switch' });
    await act(async () => { await coordSwitch.props.onValueChange(true); });
    assert.deepEqual(permCalls, [['dev', { coordinator: true }]]);
  } finally {
    if (settingsTree) await act(async () => settingsTree.unmount());
  }
});

test('Muse native voice call & native Cloud VM console work without WebView outside login', async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const React = require('react');
  const { create, act } = require('react-test-renderer');
  const harness = require('./helpers/native-screen-harness.cjs');
  const { ChatScreen } = require('../src/screens/ChatScreen.tsx');
  const { ComputerViewerScreen } = require('../src/screens/ComputerViewerScreen.tsx');
  const {
    parseMuseWorkspaceEntries,
    listMuseWorkspaceFiles,
    listMuseArtifacts,
    readMuseWorkspaceFile,
    fetchMuseWorkspaceOverview,
  } = require('../src/museNative.ts');

  assert.equal(
    fs.existsSync(path.join(__dirname, '..', 'src', 'components', 'MuseVoiceCallModal.tsx')),
    false,
    'MuseVoiceCallModal WebView wrapper must be removed',
  );

  // Verify Muse workspace/artifacts/overview API helpers
  const entries = parseMuseWorkspaceEntries({
    entries: [
      { path: 'workspace/outputs', type: 'dir' },
      { path: 'workspace/report.html', size: 1200 },
    ],
  });
  assert.equal(entries[0].isDir, true);
  assert.equal(entries[1].kind, 'artifact');

  const listedFiles = await listMuseWorkspaceFiles('acc-1', 'workspace', async () => ({
    status: 200,
    body: JSON.stringify({ entries: [{ name: 'notes.md', type: 'file', size_bytes: 42 }] }),
  }));
  assert.equal(listedFiles[0].path, 'workspace/notes.md');
  assert.equal(listedFiles[0].kind, 'artifact');

  const listedArtifacts = await listMuseArtifacts('acc-1', async (_acc, reqPath) => {
    if (reqPath === '/artifacts') {
      return { status: 200, body: JSON.stringify({ artifacts: [{ path: 'workspace/artifacts/deck.html', name: 'deck.html' }] }) };
    }
    return { status: 404, body: '{}' };
  });
  assert.equal(listedArtifacts[0].name, 'deck.html');

  const readRes = await readMuseWorkspaceFile('acc-1', 'workspace/notes.md', async () => ({
    status: 200,
    body: JSON.stringify({ data_base64: Buffer.from('# Hello Muse\n', 'utf8').toString('base64') }),
  }));
  assert.equal(readRes.text, '# Hello Muse\n');

  const overview = await fetchMuseWorkspaceOverview('acc-1', {
    request: async () => ({ status: 200, body: JSON.stringify({ status: 'assigned', vm_id: 'vm-1', vm_type: 'hatch_cvm', endpoint_url: 'wss://vm1.metaaivm.com/' }) }),
    quotaAction: async () => ({ status: 200, body: '0:{"subscription":{"usage":{"percentUsed":20},"tier":{"name":"Plus"}}}' }),
    gatewayRequest: async (_acc, reqPath) => {
      if (reqPath === '/skills') return { status: 200, body: JSON.stringify({ skills: [{ id: 's1', name: 'Browser' }] }) };
      if (reqPath === '/feed') return { status: 200, body: JSON.stringify({ items: [{ id: 'f1', title: 'Daily digest' }] }) };
      if (reqPath === '/spaces') return { status: 200, body: JSON.stringify({ spaces: [{ id: 'sp1', name: 'Research' }] }) };
      return { status: 404, body: '{}' };
    },
  });
  assert.equal(overview.vmType, 'hatch_cvm');
  assert.equal(overview.endpointHost, 'vm1.metaaivm.com');
  assert.equal(overview.skills[0].name, 'Browser');
  assert.equal(overview.feed[0].title, 'Daily digest');
  assert.equal(overview.spaces[0].name, 'Research');

  const museBot = {
    id: 'muse-1',
    name: 'Meta Muse',
    shape: 'cercle',
    color: '#2563eb',
    role: 'Muse',
    session: 's1',
    nativeBinding: {
      id: 'muse-1',
      provider: 'muse',
      accountId: 'acc-1',
      agentId: 'sess-123',
      sessionId: 'sess-123',
      name: 'Meta Muse',
    },
  };
  const museThread = {
    id: 'bot:muse-1',
    kind: 'bot',
    botId: 'muse-1',
    name: 'Meta Muse',
    preview: '',
    time: '',
    threadModel: '',
    sessionId: 'sess-123',
  };
  harness.setStore({
    bots: [museBot],
    threads: [museThread],
    messages: {
      'bot:muse-1': [
        {
          id: 'm-art-1',
          from: 'muse-1',
          text: '已生成报告与预览图',
          artifacts: [
            { id: 'a1', name: 'summary.html', path: 'workspace/artifacts/summary.html', kind: 'artifact' },
          ],
        },
      ],
    },
    chatPreferences: {},
    modelOptions: {},
    modelPicks: {},
    connection: { status: 'connected', url: 'https://bridge.local', device: 'iPhone', model: '', provider: '' },
    botById: id => (id === 'muse-1' ? museBot : undefined),
    threadById: id => (id === 'bot:muse-1' ? museThread : undefined),
    markRead: () => {},
    setViewingThread: () => {},
    loadTodos: async () => {},
    loadNativeHistory: async () => {},
    refreshThreadMessages: async () => {},
    listNativeBotTargets: async () => [{ id: 'sess-123', name: 'Main Thread', sessionId: 'sess-123', isPrimary: true }],
    refreshNativeBotTargets: async () => {},
    setNativeBotTarget: async () => {},
    createNativeBotSession: async () => ({ id: 'sess-2', sessionId: 'sess-2', title: 'Side Chat' }),
    deleteNativeBotSession: async () => {},
    send: () => {},
    stop: () => {},
  });

  let tree;
  await act(async () => {
    tree = create(React.createElement(ChatScreen, {
      route: { key: 'chat', name: 'Chat', params: { threadId: 'bot:muse-1' } },
      navigation: harness.navigation,
    }), { createNodeMock: harness.createNodeMock });
  });
  try {
    // 1. Native VoiceCallModal opens cleanly from composer-call-btn (top-right header phone removed in favor of Workspace button)
    assert.equal(tree.root.findAllByProps({ testID: 'chat-muse-call' }).length, 0, 'Top-right phone button must be replaced by Workspace button');
    const callBtn = tree.root.findByProps({ testID: 'composer-call-btn' });
    await act(async () => { callBtn.props.onPress(); });
    const nativeCallModal = tree.root.findByProps({ testID: 'voice-call-modal' });
    assert.ok(nativeCallModal, 'Native VoiceCallModal should open from composer-call-btn');
    assert.equal(tree.root.findAllByProps({ testID: 'voice-switch-muse-live' }).length, 0, 'WebView voice switch must be removed');
    const speakerBtn = tree.root.findByProps({ testID: 'voice-toggle-speaker' });
    assert.ok(speakerBtn, 'VoiceCallModal should provide speaker toggle button');
    await act(async () => { speakerBtn.props.onPress(); });

    // Close native voice modal
    const closeCallBtn = tree.root.findAllByType('Pressable').find(n => n.props.accessibilityLabel === t('挂断'));
    assert.ok(closeCallBtn);
    await act(async () => { closeCallBtn.props.onPress(); });

    // 2. Clean Muse web-style header drawer button, inline artifact chip, and redesigned 4x2 MuseWorkspaceSheet
    assert.equal(tree.root.findAllByProps({ testID: 'muse-workspace-bar' }).length, 0, 'Bulky muse-workspace-bar must be removed from ChatScreen');
    assert.ok(tree.root.findByProps({ testID: 'message-artifact-row' }), 'ChatScreen should render inline artifact chips under message');
    const drawerBtn = tree.root.findByProps({ testID: 'muse-drawer-btn' });
    await act(async () => { drawerBtn.props.onPress(); });
    assert.ok(tree.root.findByProps({ testID: 'muse-workspace-sheet' }), 'MuseWorkspaceSheet should open from muse-drawer-btn');
    assert.ok(tree.root.findByProps({ testID: 'muse-nav-grid' }), 'MuseWorkspaceSheet should render 4x2 nav grid');
    assert.ok(tree.root.findByProps({ testID: 'muse-tab-artifacts' }));
    assert.ok(tree.root.findByProps({ testID: 'muse-tab-files' }));
    assert.ok(tree.root.findByProps({ testID: 'muse-tab-sessions' }));
    assert.ok(tree.root.findByProps({ testID: 'muse-tab-tasks' }));
    assert.ok(tree.root.findByProps({ testID: 'muse-tab-more' }));
  } finally {
    if (tree) await act(async () => tree.unmount());
  }

  // 3. ComputerViewerScreen renders native Muse console instead of WebView
  let cvTree;
  await act(async () => {
    cvTree = create(React.createElement(ComputerViewerScreen, {
      route: { key: 'cv-muse', name: 'ComputerViewer', params: { threadId: museThread.id } },
      navigation: harness.navigation,
    }), { createNodeMock: harness.createNodeMock });
  });
  try {
    assert.ok(cvTree.root.findByProps({ testID: 'computer-viewer-muse-native' }), 'Muse ComputerViewer must render native console');
    assert.equal(cvTree.root.findAllByProps({ testID: 'computer-viewer-muse' }).length, 0, 'Muse ComputerViewer must not render WebView');
    assert.ok(cvTree.root.findByProps({ testID: 'muse-console-tab-artifacts' }));
    assert.ok(cvTree.root.findByProps({ testID: 'muse-console-tab-files' }));
    assert.ok(cvTree.root.findByProps({ testID: 'muse-console-tab-permissions' }));
  } finally {
    if (cvTree) await act(async () => cvTree.unmount());
  }
});

test('NativeAccountsScreen provides explicit Add Account buttons for both Cue and Muse', async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const React = require('react');
  const { create, act } = require('react-test-renderer');
  const harness = require('./helpers/native-screen-harness.cjs');
  const { NativeAccountsScreen } = require('../src/screens/NativeAccountsScreen.tsx');

  const navCalls = [];
  const origNav = harness.navigation.navigate;
  harness.navigation.navigate = (screen, params) => navCalls.push([screen, params]);
  harness.setStore({
    bots: [],
    threads: [],
    messages: {},
    connection: { status: 'connected', url: 'https://bridge.local', device: 'iPhone', model: '', provider: '' },
    prefs: { connected: true, host: 'https://bridge.local' },
    loadCodexStatus: async () => ({ enabled: false, state: 'stopped' }),
    loadCodexChats: async () => ({ projects: [], sections: [], threads: [] }),
    reloadNativeBindings: async () => {},
  });

  let tree;
  await act(async () => {
    tree = create(React.createElement(NativeAccountsScreen, {
      navigation: harness.navigation,
      route: { key: 'na', name: 'NativeAccounts', params: {} },
    }), { createNodeMock: harness.createNodeMock });
  });
  try {
    const addCue = tree.root.findByProps({ testID: 'add-account-cue' });
    const addMuse = tree.root.findByProps({ testID: 'add-account-muse' });
    await act(async () => { addCue.props.onPress(); });
    await act(async () => { addMuse.props.onPress(); });
    assert.deepEqual(navCalls[0], ['CueAgents', { accountId: undefined, storeId: undefined, addAccount: true, loginMethod: 'web' }]);
    assert.deepEqual(navCalls[1], ['MuseAgents', { accountId: undefined, storeId: undefined, addAccount: true, loginMethod: 'web' }]);

    const cueSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'CueAgentsScreen.tsx'), 'utf8');
    const museSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'MuseAgentsScreen.tsx'), 'utf8');
    assert.match(cueSrc, /testID="cue-add-account"/);
    assert.match(museSrc, /testID="muse-add-account"/);
  } finally {
    harness.navigation.navigate = origNav;
    if (tree) await act(async () => tree.unmount());
  }
});

test('Muse full-feature RPC parsers, animated Muse character assets, BotAvatar/BotSheet muse-live option, and distinct Muse Workspace UI', async () => {
  const {
    parseMuseIdentity,
    parseMuseIdeas,
    parseMuseFeed,
    parseMusePermissions,
    parseMuseConnectors,
    parseMuseSharedAgents,
    parseMusePodcasts,
  } = require('../src/museNative.ts');
  const { BotAvatar } = require('../src/components/BotAvatar.tsx');
  const { BotSheet } = require('../src/screens/BotSheet.tsx');
  const { ChatScreen } = require('../src/screens/ChatScreen.tsx');

  // 1. Podspec & official Muse animated cartoon assets on disk
  const podspecSrc = fs.readFileSync(path.join(__dirname, '..', 'modules', 'hermes-muse', 'HermesMuse.podspec'), 'utf8');
  assert.match(podspecSrc, /AVFoundation/);
  assert.match(podspecSrc, /HermesMuseResources/);
  const mp4Path = path.join(__dirname, '..', 'modules', 'hermes-muse', 'Resources', 'default-avatar.mp4');
  const jpgPath = path.join(__dirname, '..', 'modules', 'hermes-muse', 'Resources', 'default-avatar.jpg');
  assert.ok(fs.existsSync(mp4Path) && fs.statSync(mp4Path).size > 1024, 'default-avatar.mp4 resource must exist');
  assert.ok(fs.existsSync(jpgPath) && fs.statSync(jpgPath).size > 1024, 'default-avatar.jpg resource must exist');

  // 2. Swift MuseAvatarView, binary avatar resolver, account cookie guard, quotaSession & handshake retry wiring
  const swiftSrc = fs.readFileSync(path.join(__dirname, '..', 'modules', 'hermes-muse', 'HermesMuseModule.swift'), 'utf8');
  assert.match(swiftSrc, /ViewName\("MuseAvatarView"\)/);
  assert.match(swiftSrc, /AVPlayerLooper/);
  assert.match(swiftSrc, /player\.isMuted = true/);
  assert.match(swiftSrc, /AsyncFunction\("resolveAccountAvatar"\)/);
  assert.match(swiftSrc, /func unaryRequestRaw\(/);
  assert.match(swiftSrc, /func hasValidSessionCookie\(/);
  assert.match(swiftSrc, /quotaSession/);
  assert.match(swiftSrc, /museHandshakeRejected/);
  assert.match(swiftSrc, /func connectWithAutoRefresh\(/);
  assert.match(swiftSrc, /consecutiveHandshakeRejections/);

  // 2b. Store stop sweep & post-reply subscription.error preservation wiring
  const storeSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'store.tsx'), 'utf8');
  assert.match(storeSrc, /queueAbort\.abort\(\)/);
  assert.match(storeSrc, /name === 'subscription\.error'/);

  // 3. Tolerant RPC parsers
  const identity = parseMuseIdentity({ result: { name: 'Luna Muse', emoji: '✨', bio: 'Research copilot', avatar: { chat_theme_color: '#2563eb', canonical_path: 'luna' } } });
  assert.equal(identity.name, 'Luna Muse');
  assert.equal(identity.emoji, '✨');
  assert.equal(identity.accentColor, '#2563eb');
  assert.equal(identity.hasCustomAvatar, true);

  const ideas = parseMuseIdeas({ result: { cards: [{ id: 'c1', title: 'Daily AI Brief', prompt: 'Summarize today AI news', category: 'News' }] } });
  assert.equal(ideas.length, 1);
  assert.equal(ideas[0].prompt, 'Summarize today AI news');
  assert.equal(ideas[0].category, 'News');

  const feed = parseMuseFeed({ entries: [{ id: 'f1', title: 'Market Digest', summary: 'Top movers', created_at: 1796605200 }] });
  assert.equal(feed[0].title, 'Market Digest');
  assert.equal(feed[0].createdAtMs, 1796605200000);

  const perms = parseMusePermissions({ permissions: [{ id: 'p1', name: 'github.com', scope: 'network', status: 'approved' }] });
  assert.equal(perms[0].name, 'github.com');
  assert.equal(perms[0].status, 'approved');

  const conns = parseMuseConnectors({ custom_connectors: [{ id: 'cn1', name: 'Notion', kind: 'mcp', connected: true }] });
  assert.equal(conns[0].name, 'Notion');
  assert.equal(conns[0].connected, true);

  const shared = parseMuseSharedAgents({ shared_agents: [{ id: 'sa1', name: 'Code Reviewer', owner: 'Alice' }] });
  assert.equal(shared[0].name, 'Code Reviewer');
  assert.equal(shared[0].owner, 'Alice');

  const podcasts = parseMusePodcasts({ episodes: [{ id: 'ep1', title: 'Weekly Tech Pod', feed_title: 'Muse Radio', duration_sec: 420 }] });
  assert.equal(podcasts[0].title, 'Weekly Tech Pod');
  assert.equal(podcasts[0].feedName, 'Muse Radio');

  // 4. BotAvatar renders MuseLiveAvatar when avatarStyle === 'muse-live' and provider === 'muse'
  let avatarTree;
  await act(async () => {
    avatarTree = create(React.createElement(BotAvatar, {
      provider: 'muse',
      accountId: 'acc-live',
      avatarStyle: 'muse-live',
      size: 48,
      animated: true,
    }));
  });
  try {
    assert.ok(avatarTree.root.findByProps({ testID: 'muse-live-avatar-still' }), 'BotAvatar must render MuseLiveAvatar for muse-live style');
  } finally {
    if (avatarTree) await act(async () => avatarTree.unmount());
  }

  // 5. BotSheet offers botsheet-avatar-muse-live for Muse bots and saves 'muse-live'
  const savedUpdates = [];
  const museBot = {
    id: 'muse-live-bot',
    name: 'Meta Muse',
    shape: 'cercle',
    color: '#2563eb',
    avatarStyle: 'bloub',
    role: 'Muse',
    session: 's1',
    nativeBinding: {
      id: 'muse-live-bot',
      provider: 'muse',
      accountId: 'acc-live',
      agentId: 'sess-live',
      sessionId: 'sess-live',
      name: 'Meta Muse',
      accountEmail: 'muse@example.com',
    },
  };
  const museThread = {
    id: 'bot:muse-live-bot',
    kind: 'bot',
    botId: 'muse-live-bot',
    name: 'Meta Muse',
    preview: '',
    time: '',
    threadModel: '',
    sessionId: 'sess-live',
  };
  harness.setStore({
    bots: [museBot],
    threads: [museThread],
    messages: { 'bot:muse-live-bot': [] },
    chatPreferences: {},
    modelOptions: {},
    modelPicks: {},
    connection: { status: 'connected', url: 'https://bridge.local', device: 'iPhone', model: '', provider: '' },
    botById: id => (id === museBot.id ? museBot : undefined),
    threadById: id => (id === museThread.id ? museThread : undefined),
    updateBot: async (id, patch) => { savedUpdates.push([id, patch]); },
    listNativeBotTargets: async () => [{ id: 'sess-live', name: 'Main Thread', sessionId: 'sess-live', isPrimary: true }],
    refreshNativeBotTargets: async () => {},
    setNativeBotTarget: async () => {},
    createNativeBotSession: async () => ({ id: 'sess-2', sessionId: 'sess-2', title: 'Side' }),
    deleteNativeBotSession: async () => {},
    markRead: () => {},
    setViewingThread: () => {},
    loadTodos: async () => {},
    loadNativeHistory: async () => {},
    refreshThreadMessages: async () => {},
    send: () => {},
    stop: () => {},
  });

  let sheetTree;
  await act(async () => {
    sheetTree = create(React.createElement(BotSheet, {
      visible: true,
      botId: museBot.id,
      onClose: () => {},
      onOpen: () => {},
      onDeleted: () => {},
    }), { createNodeMock: harness.createNodeMock });
  });
  try {
    const liveOption = sheetTree.root.findByProps({ testID: 'botsheet-avatar-muse-live' });
    await act(async () => { liveOption.props.onPress(); });
    assert.equal(sheetTree.root.findByProps({ testID: 'botsheet-avatar-muse-live' }).props.accessibilityState.selected, true);
    const saveBtn = sheetTree.root.findAllByType('Pressable').find(n =>
      n.findAllByType('Text').some(tx => tx.props.children === t('保存更改')),
    );
    assert.ok(saveBtn, 'BotSheet should expose save button');
    await act(async () => { await saveBtn.props.onPress(); });
    assert.equal(savedUpdates[0][1].avatarStyle, 'muse-live', 'BotSheet must persist muse-live avatarStyle');
  } finally {
    if (sheetTree) await act(async () => sheetTree.unmount());
  }

  // 6. ChatScreen renders Muse-web header drawer button, clean hero hub pill, 1-tap enable-live-avatar pill, and redesigned MuseWorkspaceSheet 4x2 nav grid
  let chatTree;
  await act(async () => {
    chatTree = create(React.createElement(ChatScreen, {
      route: { key: 'chat', name: 'Chat', params: { threadId: museThread.id } },
      navigation: harness.navigation,
    }), { createNodeMock: harness.createNodeMock });
  });
  try {
    assert.equal(chatTree.root.findAllByProps({ testID: 'muse-workspace-bar' }).length, 0);
    assert.ok(chatTree.root.findByProps({ testID: 'muse-drawer-btn' }));
    assert.ok(chatTree.root.findByProps({ testID: 'muse-open-hub-pill' }));

    const enableLiveBtn = chatTree.root.findByProps({ testID: 'muse-enable-live-avatar' });
    await act(async () => { enableLiveBtn.props.onPress(); });
    assert.equal(savedUpdates.at(-1)[1].avatarStyle, 'muse-live');

    // Open MuseWorkspaceSheet from header drawer button and navigate 4x2 grid
    await act(async () => { chatTree.root.findByProps({ testID: 'muse-drawer-btn' }).props.onPress(); });
    assert.ok(chatTree.root.findByProps({ testID: 'muse-workspace-sheet' }));
    assert.ok(chatTree.root.findByProps({ testID: 'muse-nav-grid' }));
    assert.ok(chatTree.root.findByProps({ testID: 'muse-tab-ideas' }));
    assert.ok(chatTree.root.findByProps({ testID: 'muse-tab-feed' }));
    assert.ok(chatTree.root.findByProps({ testID: 'muse-tab-permissions' }));

    // Switch to Ideas tab -> verify ideas pane
    await act(async () => { chatTree.root.findByProps({ testID: 'muse-tab-ideas' }).props.onPress(); });
    assert.ok(chatTree.root.findByProps({ testID: 'muse-pane-ideas' }));

    // Switch to Files tab -> verify upload button
    await act(async () => { chatTree.root.findByProps({ testID: 'muse-tab-files' }).props.onPress(); });
    assert.ok(chatTree.root.findByProps({ testID: 'muse-upload-file' }));

    // Switch to More tab -> verify avatar style switcher card
    await act(async () => { chatTree.root.findByProps({ testID: 'muse-tab-more' }).props.onPress(); });
    assert.ok(chatTree.root.findByProps({ testID: 'muse-avatar-style-card' }));
    assert.ok(chatTree.root.findByProps({ testID: 'muse-sheet-avatar-live' }));
  } finally {
    if (chatTree) await act(async () => chatTree.unmount());
  }
});

test('Muse PhoneIcon parity, MuseWorkspaceSheet vector icons & layout, and VoiceCallModal audio-session/error recovery', async () => {
  const { VoiceCallModal } = require('../src/components/VoiceCallModal.tsx');

  const chatSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'ChatScreen.tsx'), 'utf8');
  const composerSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'Composer.tsx'), 'utf8');
  const sheetSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'MuseWorkspaceSheet.tsx'), 'utf8');
  const voiceSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'VoiceCallModal.tsx'), 'utf8');

  // 1. ChatScreen places GridIcon Workspace button in top-right capsule; Composer & MuseWorkspaceSheet use PhoneIcon
  assert.match(chatSrc, /testID="muse-drawer-btn"[\s\S]*?<GridIcon\b/);
  assert.doesNotMatch(chatSrc, /testID="chat-muse-call"/);
  assert.match(composerSrc, /isMuse\s*\?\s*<PhoneIcon\b/);
  assert.match(sheetSrc, /<PhoneIcon\b/);

  // 2. MuseWorkspaceSheet uses vector SVG icons in 4x2 grid and explicit Sheet padding & bodyHeight
  assert.match(sheetSrc, /paddingHorizontal:\s*16/);
  assert.match(sheetSrc, /height:\s*bodyHeight/);
  assert.match(sheetSrc, /GridIcon/);
  assert.match(sheetSrc, /LightbulbIcon/);
  assert.match(sheetSrc, /ShieldIcon/);
  assert.doesNotMatch(sheetSrc, /['"]📦['"]|['"]💡['"]|['"]🛡️['"]/);

  // 3. VoiceCallModal & native MuseVoiceSpeaker audio-session routing, streaming sentences, and notice error handling
  const swiftMuseSrc = fs.readFileSync(path.join(__dirname, '..', 'modules', 'hermes-muse', 'HermesMuseModule.swift'), 'utf8');
  assert.match(swiftMuseSrc, /final class MuseVoiceSpeaker/);
  assert.match(swiftMuseSrc, /overrideOutputAudioPort\(\.speaker\)/);
  assert.match(swiftMuseSrc, /mode:\s*\.spokenAudio/);
  assert.match(swiftMuseSrc, /usesApplicationAudioSession = true/);
  assert.match(swiftMuseSrc, /onMuseVoiceSpeech/);
  assert.match(swiftMuseSrc, /AsyncFunction\("prepareVoiceAudio"\)/);
  assert.match(swiftMuseSrc, /AsyncFunction\("speakVoice"\)/);
  assert.match(swiftMuseSrc, /AsyncFunction\("stopVoice"\)/);
  assert.match(swiftMuseSrc, /voice\.quality == \.premium/);
  assert.match(swiftMuseSrc, /voice\.quality == \.enhanced/);
  assert.match(swiftMuseSrc, /final class MuseOfficialVoiceEngine/);
  assert.match(swiftMuseSrc, /onMuseOfficialVoiceEvent/);
  assert.match(swiftMuseSrc, /AsyncFunction\("startOfficialVoiceCall"\)/);
  assert.match(swiftMuseSrc, /AsyncFunction\("setOfficialVoiceMuted"\)/);
  assert.match(swiftMuseSrc, /AsyncFunction\("setOfficialVoiceSpeaker"\)/);
  assert.match(swiftMuseSrc, /AsyncFunction\("stopOfficialVoiceCall"\)/);
  assert.match(swiftMuseSrc, /genai_state_delivery/);
  assert.match(swiftMuseSrc, /UllcConnectionTerminated/);
  assert.match(swiftMuseSrc, /hermesMuseVoice/);
  assert.match(swiftMuseSrc, /alpha = 0\.01/);

  const museNativeSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'museNative.ts'), 'utf8');
  assert.match(museNativeSrc, /export const addMuseOfficialVoiceListener/);
  assert.match(museNativeSrc, /startOfficialVoiceCall\?:/);
  assert.match(museNativeSrc, /stopOfficialVoiceCall\?:/);

  assert.match(voiceSrc, /category:\s*'playAndRecord'/);
  assert.match(voiceSrc, /defaultToSpeaker/);
  assert.match(voiceSrc, /mixWithOthers/);
  assert.match(voiceSrc, /speakCallReply/);
  assert.match(voiceSrc, /prepareCallVoiceAudio/);
  assert.match(voiceSrc, /extractSpeakableSentences/);
  assert.match(voiceSrc, /requiresOnDeviceRecognition:\s*true/);
  assert.match(voiceSrc, /testID="voice-mode-toggle"/);
  assert.match(voiceSrc, /addMuseOfficialVoiceListener/);

  const { extractSpeakableSentences } = require('../src/speechDevice.ts');
  const firstPass = extractSpeakableSentences('你好，今天天气真不错。我们一起来看看', 0, false);
  assert.deepEqual(firstPass.sentences, ['你好，今天天气真不错。']);
  assert.ok(firstPass.nextConsumed > 0);
  const flushed = extractSpeakableSentences('你好，今天天气真不错。我们一起来看看新闻。', firstPass.nextConsumed, true);
  assert.deepEqual(flushed.sentences, ['我们一起来看看新闻。']);

  // 4. Behavioral VoiceCallModal test: typing fallback + exiting thinking on Muse notice error
  const museBot = {
    id: 'muse-call-bot',
    name: 'Meta Muse',
    shape: 'cercle',
    color: '#2563eb',
    avatarStyle: 'muse-live',
    role: 'Muse',
    session: 's-call',
    nativeBinding: {
      id: 'muse-call-bot',
      provider: 'muse',
      accountId: 'acc-call',
      agentId: 'sess-call',
      sessionId: 'sess-call',
      name: 'Meta Muse',
    },
  };
  const museThread = {
    id: 'bot:muse-call-bot',
    kind: 'bot',
    botId: 'muse-call-bot',
    name: 'Meta Muse',
    preview: '',
    time: '',
    threadModel: '',
    sessionId: 'sess-call',
    typing: false,
  };
  const sentVoice = [];
  let voiceTree;
  await act(async () => {
    voiceTree = create(React.createElement(VoiceCallModal, {
      visible: true,
      onClose: () => {},
      thread: museThread,
      bot: museBot,
      messages: [],
      onSend: text => sentVoice.push(text),
      onStop: () => {},
    }), { createNodeMock: harness.createNodeMock });
  });
  try {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 120)); });
    assert.ok(voiceTree.root.findByProps({ testID: 'voice-mode-toggle' }), 'Muse calls should expose official/local voice mode toggle');
    await act(async () => { voiceTree.root.findByProps({ testID: 'voice-toggle-keyboard' }).props.onPress(); });
    const input = voiceTree.root.findByProps({ testID: 'voice-text-input' });
    await act(async () => { input.props.onChangeText('帮我查今天新闻'); });
    await act(async () => { voiceTree.root.findByProps({ testID: 'voice-text-send' }).props.onPress(); });
    assert.deepEqual(sentVoice, ['帮我查今天新闻']);

    // Simulate Muse returning a gateway/account error notice instead of staying stuck thinking
    await act(async () => {
      voiceTree.update(React.createElement(VoiceCallModal, {
        visible: true,
        onClose: () => {},
        thread: museThread,
        bot: museBot,
        messages: [{ id: 'notice-err-1', from: museBot.id, notice: true, text: 'Muse 网关握手被拒绝，请重试', time: '03:50' }],
        onSend: text => sentVoice.push(text),
        onStop: () => {},
      }));
    });
    const renderedTexts = voiceTree.root.findAllByType('Text').map(node => node.props.children);
    assert.ok(renderedTexts.includes('Muse 网关握手被拒绝，请重试'), 'VoiceCallModal should surface Muse notice errors');
    assert.ok(renderedTexts.includes(t('通话需要处理')), 'VoiceCallModal must exit thinking state on error notice');
    assert.ok(voiceTree.root.findByProps({ testID: 'voice-retry-btn' }), 'VoiceCallModal should offer a 1-tap retry button');
  } finally {
    if (voiceTree) await act(async () => voiceTree.unmount());
  }
});

test('Muse cloud MP3 playback, voice catalog, global search, approvals, file CRUD, and workspace controls', async () => {
  const {
    parseMuseVoices,
    parseMuseApprovals,
    searchMuseWorkspace,
    pauseMuseSchedule,
    resumeMuseSchedule,
    decideMuseApproval,
    revokeMusePermission,
    createMuseWorkspaceFolder,
    writeMuseWorkspaceTextFile,
    renameMuseWorkspaceEntry,
    deleteMuseWorkspaceEntry,
    renameMuseSession,
    toggleMuseSkill,
    consolidateMuseMemory,
  } = require('../src/museNative.ts');
  const { MuseWorkspaceSheet } = require('../src/components/MuseWorkspaceSheet.tsx');

  // 1. Swift Cloud MP3 playback verification
  const swiftSrc = fs.readFileSync(
    path.join(__dirname, '..', 'modules', 'hermes-muse', 'HermesMuseModule.swift'),
    'utf8',
  );
  assert.match(swiftSrc, /AVAudioPlayerDelegate/);
  assert.match(swiftSrc, /func playAudioData\(/);
  assert.match(swiftSrc, /AsyncFunction\("speakMuseCloudVoice"\)/);
  assert.match(swiftSrc, /\/api\/voice\/speak/);
  assert.match(swiftSrc, /activeVoiceCache/);
  assert.equal(/\btry!/.test(swiftSrc), false, 'HermesMuseModule.swift must not contain try!');

  // 2. Parsers & RPC methods against mock gatewayRequest
  const parsedVoices = parseMuseVoices({
    sample_line: 'Hello',
    voices: [
      { voice_id: 'muse_aria', name: 'Aria' },
      { id: 'muse_nova', label: 'Nova', description: 'Crisp studio voice' },
    ],
  });
  assert.equal(parsedVoices.voices.length, 2);
  assert.equal(parsedVoices.voices[0].id, 'muse_aria');
  assert.equal(parsedVoices.voices[0].name, 'Aria');
  assert.equal(parsedVoices.voices[1].id, 'muse_nova');
  assert.equal(parsedVoices.sampleLine, 'Hello');

  const approvals = parseMuseApprovals({
    approvals: [
      { id: 'apr-1', tool: 'bash', description: 'List files', status: 'pending' },
    ],
  });
  assert.equal(approvals.length, 1);
  assert.equal(approvals[0].id, 'apr-1');
  assert.equal(approvals[0].title, 'bash');
  assert.equal(approvals[0].summary, 'List files');

  const rpcCalls = [];
  const mockGatewayRequest = async (_acc, reqPath, method = 'GET', bodyJson = null) => {
    rpcCalls.push({ reqPath, method, body: bodyJson ? JSON.parse(bodyJson) : null });
    if (reqPath.startsWith('/chat/search')) {
      return {
        status: 200,
        body: JSON.stringify({
          hits: [
            {
              chat_event: { message_id: 'm1', session_id: 'sess-9', role: 'assistant', display_text: 'Roadmap summary' },
              session: { session_id: 'sess-9', title: 'Alpha Plan' },
            },
          ],
        }),
      };
    }
    if (reqPath === '/fs/search') {
      return {
        status: 200,
        body: JSON.stringify({
          entries: [{ path: 'workspace/notes/alpha.md', name: 'alpha.md', is_dir: false }],
        }),
      };
    }
    if (reqPath === '/memory/search') {
      return {
        status: 200,
        body: JSON.stringify({
          hits: [{ id: 'mem-1', summary: 'User prefers concise Chinese replies' }],
        }),
      };
    }
    return { status: 200, body: JSON.stringify({ ok: true }) };
  };

  const searchRes = await searchMuseWorkspace('acc-muse', 'alpha', mockGatewayRequest);
  assert.equal(searchRes.chats.length, 1);
  assert.equal(searchRes.files.length, 1);
  assert.equal(searchRes.memories.length, 1);
  assert.ok(rpcCalls.some(c => c.reqPath.includes('query=alpha')));

  await pauseMuseSchedule('acc-muse', 'job-1', mockGatewayRequest);
  await resumeMuseSchedule('acc-muse', 'job-1', mockGatewayRequest);
  await decideMuseApproval('acc-muse', 'apr-1', 'approve', mockGatewayRequest);
  await revokeMusePermission('acc-muse', 'perm-1', 'tool', mockGatewayRequest);
  await createMuseWorkspaceFolder('acc-muse', 'workspace/new-folder', mockGatewayRequest);
  await writeMuseWorkspaceTextFile('acc-muse', 'workspace/a.txt', 'hello', mockGatewayRequest);
  await renameMuseWorkspaceEntry('acc-muse', 'workspace/a.txt', 'workspace/b.txt', mockGatewayRequest);
  await deleteMuseWorkspaceEntry('acc-muse', 'workspace/old.txt', false, mockGatewayRequest);
  await renameMuseSession('acc-muse', 'sess-9', 'Renamed Session', mockGatewayRequest);
  await toggleMuseSkill('acc-muse', 'skill-web', true, mockGatewayRequest);
  await consolidateMuseMemory('acc-muse', mockGatewayRequest);

  assert.ok(rpcCalls.some(c => c.reqPath === '/api/tasks/job-1/pause' && c.method === 'POST'));
  assert.ok(rpcCalls.some(c => c.reqPath === '/api/tasks/job-1/resume' && c.method === 'POST'));
  assert.ok(rpcCalls.some(c => c.reqPath === '/approvals/apr-1/decide' && c.method === 'POST' && c.body?.decision === 'allow_once'));
  assert.ok(rpcCalls.some(c => c.reqPath === '/permissions/revoke' && c.method === 'POST' && c.body?.permission_id === 'perm-1'));
  assert.ok(rpcCalls.some(c => c.reqPath === '/fs/mkdir' && c.method === 'POST' && c.body?.path === 'workspace/new-folder'));
  assert.ok(rpcCalls.some(c => c.reqPath === '/fs/write' && c.method === 'POST' && c.body?.text === 'hello'));
  assert.ok(rpcCalls.some(c => c.reqPath === '/fs/rename' && c.method === 'POST' && c.body?.destination === 'workspace/b.txt'));
  assert.ok(rpcCalls.some(c => c.reqPath === '/fs/delete' && c.method === 'POST' && c.body?.path === 'workspace/old.txt'));
  assert.ok(rpcCalls.some(c => c.reqPath === '/session/rename' && c.method === 'POST' && c.body?.title === 'Renamed Session'));
  assert.ok(rpcCalls.some(c => c.reqPath === '/skills/set-disabled' && c.method === 'POST' && c.body?.disabled === true));
  assert.ok(rpcCalls.some(c => c.reqPath === '/memory/consolidate' && c.method === 'POST'));

  // 3. MuseWorkspaceSheet UI controls verification
  const museBot = {
    id: 'muse-ws-bot',
    name: 'Meta Muse',
    shape: 'cercle',
    color: '#2563eb',
    role: 'Muse',
    session: 'sess-ws',
    nativeBinding: {
      id: 'muse-ws-bot',
      provider: 'muse',
      accountId: 'acc-ws',
      agentId: 'sess-ws',
      sessionId: 'sess-ws',
      name: 'Meta Muse',
    },
  };
  let sheetTree;
  await act(async () => {
    sheetTree = create(React.createElement(MuseWorkspaceSheet, {
      visible: true,
      initialTab: 'files',
      onClose: () => {},
      bot: museBot,
      messages: [],
      onSendPrompt: () => {},
      onPreviewImage: () => {},
      onStartCall: () => {},
    }), { createNodeMock: harness.createNodeMock });
  });
  try {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 60)); });
    assert.ok(sheetTree.root.findByProps({ testID: 'muse-global-search-input' }), 'MuseWorkspaceSheet should render global search input');
    assert.ok(sheetTree.root.findByProps({ testID: 'muse-mkdir-btn' }), 'MuseWorkspaceSheet files tab should render mkdir button');

    const moreTab = sheetTree.root.findByProps({ testID: 'muse-tab-more' });
    await act(async () => { moreTab.props.onPress(); });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 60)); });

    assert.ok(sheetTree.root.findByProps({ testID: 'muse-voice-picker-card' }), 'MuseWorkspaceSheet more tab should render official voice picker');
    assert.ok(sheetTree.root.findByProps({ testID: 'muse-voice-preview-btn' }), 'MuseWorkspaceSheet more tab should render voice preview button');
    assert.ok(sheetTree.root.findByProps({ testID: 'muse-brain-files-card' }), 'MuseWorkspaceSheet more tab should render brain/persona files card');
  } finally {
    if (sheetTree) await act(async () => sheetTree.unmount());
  }
});

test('Muse VM lease fallback fix, sync truncation dedup, interactive password/OTP prompts, and Noise service routing', async () => {
  const {
    museNative,
    mergeNativeHistoryMessages,
    museEventInteractivePrompts,
    museWidgetCompletedId,
    submitMuseCredentialCapture,
    decideMuseApproval,
  } = require('../src/museNative.ts');
  const { MusePromptModal } = require('../src/components/MusePromptModal.tsx');

  // 1. Swift module fixes: Noise ServiceType routing, cold-lease-cvm, vm_resolution_issue, confidential lease type, zero try!
  const swiftSrc = fs.readFileSync(
    path.join(__dirname, '..', 'modules', 'hermes-muse', 'HermesMuseModule.swift'),
    'utf8',
  );
  assert.match(swiftSrc, /func serviceTypeCode\(/);
  assert.match(swiftSrc, /case "authd": return 3/);
  assert.match(swiftSrc, /case "sentinel": return 1/);
  assert.match(swiftSrc, /AsyncFunction\("gatewayServiceRequest"\)/);
  assert.match(swiftSrc, /\/api\/hatch\/cold-lease-cvm\?vmId=/);
  assert.match(swiftSrc, /vm_resolution_issue/);
  assert.match(swiftSrc, /"confidential"/);
  assert.equal(swiftSrc.includes('"{\\"vmType\\":\\"hatch_vm\\"}"'), false, 'leaseBodies must not use invalid hatch_vm');
  assert.equal(swiftSrc.includes('"{\\"vmType\\":\\"hatch_cvm\\"}"'), false, 'leaseBodies must not use invalid hatch_cvm');
  assert.equal(/\btry!/.test(swiftSrc), false, 'HermesMuseModule.swift must not contain try!');

  // 2. mergeNativeHistoryMessages replaces truncated local assistant bubble with authoritative longer cloud reply
  const merged = mergeNativeHistoryMessages(
    [
      { id: 'muse-history:u1', from: 'user', text: '帮我写个完整方案' },
      { id: 'muse-history:a1', from: 'muse-bot', text: '好的，这里是完整的详细说明……包含三个阶段与具体实施步骤。' },
    ],
    [
      { id: 'u-local-1', from: 'user', text: '帮我写个完整方案' },
      { id: 'a-local-1', from: 'muse-bot', text: '好的，这里' },
    ],
    'muse-history:',
  );
  assert.equal(merged.length, 2, 'truncated local bubble must be superseded by longer authoritative cloud reply');
  assert.equal(merged[1].text, '好的，这里是完整的详细说明……包含三个阶段与具体实施步骤。');

  // 3. Extract interactive prompts from widgets & approvals.snapshot + completion detection
  const credEvent = {
    type: 'event',
    event: 'delta.presentation',
    payload: {
      session_id: 'sess-p1',
      message_id: 'msg-p1',
      widgets: [
        {
          widgetId: 'w-cred-1',
          kind: 'internal_link_action_card',
          data: {
            title: 'Sign in to GitHub',
            subtitle: 'Enter credentials',
            action: {
              type: 'credentials_vault',
              capture: 'sign_in',
              auth_method: 'login',
              page_url: 'https://github.com/login',
              capture_authorization: 'auth-tok-1',
            },
          },
        },
        {
          widgetId: 'w-otp-1',
          kind: 'internal_link_action_card',
          data: {
            title: '2FA Verification',
            action: {
              type: 'credentials_vault',
              capture: 'verification_code',
              page_url: 'https://github.com/sessions/two-factor',
            },
          },
        },
        {
          widgetId: 'w-opt-1',
          kind: 'option',
          data: {
            title: 'Choose branch',
            options: [{ label: 'main', value: 'Use main' }],
          },
        },
      ],
    },
  };
  const extracted = museEventInteractivePrompts(credEvent, 'acc-p1');
  assert.equal(extracted.length, 3);
  assert.equal(extracted[0].kind, 'credentials');
  assert.equal(extracted[0].capture, 'sign_in');
  assert.equal(extracted[1].kind, 'credentials');
  assert.equal(extracted[1].capture, 'verification_code');
  assert.equal(extracted[2].kind, 'options');

  const approvalEvent = {
    type: 'event',
    event: 'approvals.snapshot',
    payload: {
      pending_approvals: [
        {
          approval_id: 'apr-cred-1',
          display_name: 'Approve login autofill',
          host: 'example.com',
          status: 'pending',
          decision_options: ['allow_once', 'deny'],
          browser_credential_selection: {
            origin: 'https://example.com',
            candidates: [{ credential_id: 'cred-saved-1', label: 'alice@example.com' }],
          },
        },
      ],
    },
  };
  const extractedApprovals = museEventInteractivePrompts(approvalEvent, 'acc-p1');
  assert.equal(extractedApprovals.length, 1);
  assert.equal(extractedApprovals[0].kind, 'approval');
  assert.equal(extractedApprovals[0].candidates[0].credentialId, 'cred-saved-1');

  assert.equal(
    museWidgetCompletedId({
      type: 'event',
      event: 'widget.state_updated',
      payload: { widget_id: 'w-cred-1', state: { data: { credential_capture_completed: true } } },
    }),
    'w-cred-1',
  );

  // 4. Direct RPC tests for submitMuseCredentialCapture & decideMuseApproval
  const sentRequests = [];
  const mockGateway = async (_acc, reqPath, method = 'GET', bodyJson = null) => {
    sentRequests.push({ reqPath, method, body: bodyJson ? JSON.parse(bodyJson) : null });
    return { status: 200, body: JSON.stringify({ credential_id: 'cred-new-99', ok: true }) };
  };
  const capLogin = await submitMuseCredentialCapture(
    'acc-p1',
    {
      pageUrl: 'https://github.com/login',
      capture: 'sign_in',
      authMethod: 'login',
      username: 'alice',
      password: 's3cret-password',
      sessionId: 'sess-p1',
    },
    mockGateway,
  );
  assert.equal(capLogin.credentialId, 'cred-new-99');
  assert.equal(sentRequests[0].reqPath, '/v1/credentials/capture');
  assert.equal(sentRequests[0].body.lifetime, 'persist');
  assert.deepEqual(sentRequests[0].body.fields, [
    { name: 'username', value: 'alice', protected: true },
    { name: 'password', value: 's3cret-password', protected: true },
  ]);

  await submitMuseCredentialCapture(
    'acc-p1',
    {
      pageUrl: 'https://github.com/sessions/two-factor',
      capture: 'verification_code',
      verificationCode: '123456',
    },
    mockGateway,
  );
  assert.equal(sentRequests[1].body.lifetime, 'on_read');
  assert.deepEqual(sentRequests[1].body.fields, [
    { name: 'verification_code', value: '123456', protected: true },
  ]);

  await decideMuseApproval('acc-p1', 'apr-cred-1', 'allow_once', { credentialId: 'cred-new-99' }, mockGateway);
  assert.equal(sentRequests[2].reqPath, '/approvals/apr-cred-1/decide');
  assert.equal(sentRequests[2].body.decision, 'allow_once');
  assert.equal(sentRequests[2].body.credential_id, 'cred-new-99');

  // 5. Render <MusePromptModal> for password & OTP prompts
  const modalGatewayCalls = [];
  const modalMockGateway = async (_acc, reqPath, method, bodyJson) => {
    modalGatewayCalls.push({ reqPath, method, body: bodyJson ? JSON.parse(bodyJson) : null });
    return { status: 200, body: JSON.stringify({ credential_id: 'cred-ui-1', ok: true }) };
  };

  let promptTree;
  try {
    const completedIds = [];
    await act(async () => {
      promptTree = create(React.createElement(MusePromptModal, {
        visible: true,
        prompt: extracted[0],
        onClose: () => {},
        onCompleted: id => completedIds.push(id),
        gatewayRequest: modalMockGateway,
      }), { createNodeMock: harness.createNodeMock });
    });

    const userInput = promptTree.root.findByProps({ testID: 'muse-prompt-username-input' });
    const passInput = promptTree.root.findByProps({ testID: 'muse-prompt-password-input' });
    assert.equal(passInput.props.secureTextEntry, true, 'password input must mask characters by default');
    await act(async () => {
      userInput.props.onChangeText('bob@example.com');
      passInput.props.onChangeText('my-pass-123');
    });
    const submitBtn = promptTree.root.findByProps({ testID: 'muse-prompt-submit' });
    await act(async () => {
      submitBtn.props.onPress();
      await new Promise(resolve => setTimeout(resolve, 50));
    });
    assert.deepEqual(completedIds, ['widget:w-cred-1']);
    assert.ok(modalGatewayCalls.some(c => c.reqPath === '/v1/credentials/capture' && c.body?.fields?.some(f => f.name === 'password' && f.protected === true)));
    assert.ok(modalGatewayCalls.some(c => c.reqPath === '/widgets/credential-capture-completed' && c.body?.credential_id === 'cred-ui-1'));

    // Re-render with OTP prompt
    await act(async () => {
      promptTree.update(React.createElement(MusePromptModal, {
        visible: true,
        prompt: extracted[1],
        onClose: () => {},
        onCompleted: id => completedIds.push(id),
        gatewayRequest: modalMockGateway,
      }));
    });
    const otpInput = promptTree.root.findByProps({ testID: 'muse-prompt-otp-input' });
    assert.ok(otpInput, 'verification_code prompt must render OTP input');
  } finally {
    if (promptTree) await act(async () => promptTree.unmount());
  }
});

test('Muse live mascot supports /identity darkmode & working variants and Account Management muse-live picker', async () => {
  const swiftSrc = fs.readFileSync(
    path.join(__dirname, '..', 'modules', 'hermes-muse', 'HermesMuseModule.swift'),
    'utf8',
  );
  const liveAvatarSrc = fs.readFileSync(
    path.join(__dirname, '..', 'src', 'components', 'MuseLiveAvatar.tsx'),
    'utf8',
  );
  const accountsSrc = fs.readFileSync(
    path.join(__dirname, '..', 'src', 'screens', 'NativeAccountsScreen.tsx'),
    'utf8',
  );

  // 1. Swift resolveAccountAvatar extracts darkmode and working variants without try!
  assert.match(swiftSrc, /darkmode_image_path/);
  assert.match(swiftSrc, /darkmode_video_variants/);
  assert.match(swiftSrc, /variants\?\["working"\]/);
  assert.match(swiftSrc, /out\["darkVideoUri"\]/);
  assert.match(swiftSrc, /out\["workingVideoUri"\]/);
  assert.equal(/\btry!/.test(swiftSrc), false, 'HermesMuseModule.swift must not contain try!');

  // 2. MuseLiveAvatar picks dark & active/working videos and uses black surface in dark mode
  assert.match(liveAvatarSrc, /useTheme/);
  assert.match(liveAvatarSrc, /darkWorkingVideoUri/);
  assert.match(liveAvatarSrc, /workingVideoUri/);
  assert.match(liveAvatarSrc, /backgroundColor:\s*isDark\s*\?\s*'#000000'\s*:\s*'#f8fafc'/);

  // 3. NativeAccountsScreen exposes muse-live picker and passes accountId to BotAvatar
  assert.match(accountsSrc, /testID="bot-avatar-style-muse-live"/);
  assert.match(accountsSrc, /avatarStyle:\s*'muse-live'/);
  assert.match(accountsSrc, /accountId=\{currentDraft\.accountId\}/);
  assert.match(accountsSrc, /accountId=\{account\.accountId\}/);
  assert.match(accountsSrc, /currentDraft\.avatarStyle === 'bloub' \?/);
});

test('Compact NativeAccountsScreen email header (keeping bot rows) and enlarged Muse Composer ergonomics', async () => {
  const { Composer } = require('../src/components/Composer.tsx');
  const accountsSrc = fs.readFileSync(
    path.join(__dirname, '..', 'src', 'screens', 'NativeAccountsScreen.tsx'),
    'utf8',
  );
  const composerSrc = fs.readFileSync(
    path.join(__dirname, '..', 'src', 'components', 'Composer.tsx'),
    'utf8',
  );

  // 1. Account Management uses compact email-first header, removes 手机独立直连 clutter, keeps bot rows
  assert.equal(accountsSrc.includes("t('手机独立直连')"), false, 'Account rows must remove redundant direct-connection subtitle');
  assert.match(accountsSrc, /ellipsizeMode="middle"/);
  assert.match(accountsSrc, /cue-account-bots-\$\{account\.accountId\}/);
  assert.match(accountsSrc, /muse-account-bot-\$\{account\.accountId\}/);
  assert.match(accountsSrc, /canOpenBot && !hasBotRow/);

  // 2. Composer uses larger controls (50 / 38 / INPUT_MIN = 40)
  assert.match(composerSrc, /const INPUT_MIN = 40;/);
  assert.match(composerSrc, /minHeight:\s*50/);
  assert.match(composerSrc, /width:\s*50,\s*height:\s*50/);
  assert.match(composerSrc, /width:\s*38,\s*height:\s*38/);

  // 3. Render Composer for Muse bot idle (shows composer-call-btn PhoneIcon) vs typing (shows Stop button)
  const museThread = {
    id: 'bot:muse-comp-1',
    kind: 'bot',
    botId: 'muse-comp-1',
    name: 'Meta Muse',
    preview: '',
    time: '',
    threadModel: '',
    typing: false,
  };
  const museBot = {
    id: 'muse-comp-1',
    name: 'Meta Muse',
    shape: 'cercle',
    color: '#2563eb',
    role: 'Muse',
    session: 's-comp',
    nativeBinding: { id: 'muse-comp-1', provider: 'muse', accountId: 'acc-comp', agentId: 's-comp', sessionId: 's-comp', name: 'Meta Muse' },
  };
  let compTree;
  await act(async () => {
    compTree = create(React.createElement(Composer, {
      thread: museThread,
      bots: [museBot],
      onSend: () => {},
      bottomInset: 0,
      onStartVoiceCall: () => {},
      isMuse: true,
    }), { createNodeMock: harness.createNodeMock });
  });
  try {
    assert.ok(compTree.root.findByProps({ testID: 'composer-call-btn' }), 'Muse Composer should show phone call button when idle and draft is empty');

    await act(async () => {
      compTree.update(React.createElement(Composer, {
        thread: { ...museThread, typing: true },
        bots: [museBot],
        onSend: () => {},
        bottomInset: 0,
        onStartVoiceCall: () => {},
        isMuse: true,
      }));
    });
    assert.equal(compTree.root.findAllByProps({ testID: 'composer-call-btn' }).length, 0, 'Call button hides while Muse is replying');
    const stopBtn = compTree.root.findAllByType('Pressable').find(n => n.props.accessibilityLabel === t('停止'));
    assert.ok(stopBtn, 'Stop button replaces call/send button while Muse is replying');
  } finally {
    if (compTree) await act(async () => compTree.unmount());
  }
});

test('Muse live cloud browser streaming, browser_task takeover RPCs, and top-right Workspace header button', async () => {
  const {
    museEventBrowserTasks,
    listMuseBrowserTasks,
    presentMuseBrowserTask,
    takeoverMuseBrowserTask,
    releaseMuseBrowserTask,
    stopMuseBrowserTask,
  } = require('../src/museNative.ts');

  // 1. Swift MuseAccountWebView supports isolated browserMode, focusViewport, and museBrowserBridge
  const swiftSrc = fs.readFileSync(
    path.join(__dirname, '..', 'modules', 'hermes-muse', 'HermesMuseModule.swift'),
    'utf8',
  );
  assert.match(swiftSrc, /Prop\("browserMode"\)/);
  assert.match(swiftSrc, /Prop\("browserTaskId"\)/);
  assert.match(swiftSrc, /Prop\("focusViewport"\)/);
  assert.match(swiftSrc, /"onBrowserState"/);
  assert.match(swiftSrc, /museBrowserBridge/);
  assert.equal(/\btry!/.test(swiftSrc), false, 'HermesMuseModule.swift must not contain try!');

  // 2. browser_task widget extraction and RPCs
  const tasks = museEventBrowserTasks({
    widgets: [
      {
        widgetId: 'bw-1',
        kind: 'browser_task',
        data: {
          browser_task_id: 'btask-1',
          title: 'Browsing documentation',
          status: 'running',
          url: 'https://example.com/docs',
          preview_available: true,
        },
      },
    ],
  });
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].taskId, 'btask-1');
  assert.equal(tasks[0].url, 'https://example.com/docs');

  const calls = [];
  const mockGateway = async (_acc, reqPath, method = 'GET', bodyJson = null) => {
    calls.push({ reqPath, method, body: bodyJson ? JSON.parse(bodyJson) : null });
    if (reqPath === '/api/browser-task') {
      return { status: 200, body: JSON.stringify({ browser_tasks: [{ browser_task_id: 'btask-2', status: 'running', title: 'Live Task' }] }) };
    }
    if (reqPath === '/api/browser-task/btask-2/takeover') {
      return { status: 200, body: JSON.stringify({ takeover_id: 'tk-100' }) };
    }
    return { status: 200, body: JSON.stringify({ ok: true }) };
  };

  const listed = await listMuseBrowserTasks('acc-b', 'sess-b', mockGateway);
  assert.equal(listed.length, 1);
  assert.equal(listed[0].taskId, 'btask-2');

  await presentMuseBrowserTask('acc-b', 'btask-2', mockGateway);
  const tk = await takeoverMuseBrowserTask('acc-b', 'btask-2', mockGateway);
  assert.equal(tk.takeoverId, 'tk-100');
  await releaseMuseBrowserTask('acc-b', 'btask-2', 'tk-100', mockGateway);
  await stopMuseBrowserTask('acc-b', 'btask-2', mockGateway);

  assert.ok(calls.some(c => c.reqPath === '/api/browser-task/btask-2/present' && c.method === 'POST'));
  assert.ok(calls.some(c => c.reqPath === '/api/browser-task/btask-2/takeover' && c.method === 'POST'));
  assert.ok(calls.some(c => c.reqPath === '/api/browser-task/btask-2/release' && c.body?.takeover_id === 'tk-100'));
  assert.ok(calls.some(c => c.reqPath === '/api/browser-task/btask-2/stop' && c.method === 'POST'));

  // 3. ComputerViewerScreen renders Browser tab & stage by default for Muse bots
  const museBot = {
    id: 'muse-cv-1',
    name: 'Meta Muse',
    shape: 'cercle',
    color: '#2563eb',
    role: 'Muse',
    session: 'sess-cv',
    nativeBinding: { id: 'muse-cv-1', provider: 'muse', accountId: 'acc-cv', agentId: 'sess-cv', sessionId: 'sess-cv', name: 'Meta Muse' },
  };
  const museThread = { id: 'bot:muse-cv-1', kind: 'bot', botId: 'muse-cv-1', name: 'Meta Muse', preview: '', time: '', threadModel: '', sessionId: 'sess-cv' };
  harness.setStore({
    bots: [museBot],
    threads: [museThread],
    connection: { status: 'offline', url: '', device: '', model: '', provider: '' },
    threadById: id => (id === museThread.id ? museThread : undefined),
    botById: id => (id === museBot.id ? museBot : undefined),
  });
  let cvTree;
  await act(async () => {
    cvTree = create(React.createElement(ComputerViewerScreen, {
      route: { key: 'cv-muse-live', name: 'ComputerViewer', params: { threadId: museThread.id } },
      navigation: harness.navigation,
    }), { createNodeMock: harness.createNodeMock });
  });
  try {
    assert.ok(cvTree.root.findByProps({ testID: 'computer-viewer-muse-native' }));
    assert.ok(cvTree.root.findByProps({ testID: 'muse-console-tab-browser' }));
    assert.ok(cvTree.root.findByProps({ testID: 'muse-live-browser-stage' }));
    assert.ok(cvTree.root.findByProps({ testID: 'muse-browser-focus-toggle' }));
  } finally {
    if (cvTree) await act(async () => cvTree.unmount());
  }
});

test('MuseWorkspaceSheet polished multi-tab layout, breadcrumbs, key-value host card, and quick actions', async () => {
  const { MuseWorkspaceSheet } = require('../src/components/MuseWorkspaceSheet.tsx');
  const sheetSrc = fs.readFileSync(
    path.join(__dirname, '..', 'src', 'components', 'MuseWorkspaceSheet.tsx'),
    'utf8',
  );

  // Structural assertions on polished workspace sheet
  assert.match(sheetSrc, /const TAB_ACCENTS:/);
  assert.match(sheetSrc, /styles\.headerCard/);
  assert.match(sheetSrc, /styles\.quotaRow/);
  assert.match(sheetSrc, /styles\.kvList/);
  assert.match(sheetSrc, /styles\.avatarSegmentedTrack/);
  assert.match(sheetSrc, /styles\.emptyCard/);

  const museBot = {
    id: 'muse-polish-bot',
    name: 'Meta Muse',
    shape: 'cercle',
    color: '#2563eb',
    avatarStyle: 'muse-live',
    role: 'Muse',
    session: 'sess-polish',
    nativeBinding: {
      id: 'muse-polish-bot',
      provider: 'muse',
      accountId: 'acc-polish',
      accountEmail: 'polish@muse.ai',
      agentId: 'sess-polish',
      sessionId: 'sess-polish',
      name: 'Meta Muse',
      quota: { remaining: 82, limit: 100, label: '82 / 100' },
    },
  };
  const museThread = {
    id: 'bot:muse-polish-bot',
    kind: 'bot',
    botId: 'muse-polish-bot',
    name: 'Meta Muse',
    preview: '',
    time: '',
    threadModel: '',
    sessionId: 'sess-polish',
  };

  let openedComputer = false;
  let tree;
  await act(async () => {
    tree = create(React.createElement(MuseWorkspaceSheet, {
      visible: true,
      initialTab: 'artifacts',
      onClose: () => {},
      bot: museBot,
      thread: museThread,
      messages: [
        {
          id: 'm-art-1',
          from: museBot.id,
          text: 'Report generated',
          artifacts: [
            { id: 'art-1', name: 'report.md', path: 'workspace/artifacts/report.md', kind: 'artifact', mimeType: 'text/markdown', sizeBytes: 2048 },
          ],
        },
      ],
      onSendPrompt: () => {},
      onPreviewImage: () => {},
      onStartCall: () => {},
      onOpenComputer: () => { openedComputer = true; },
      onOpenAutomations: () => {},
    }), { createNodeMock: harness.createNodeMock });
  });
  try {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 60)); });
    const headerTexts = tree.root.findAllByType('Text').map(n => {
      const c = n.props.children;
      return Array.isArray(c) ? c.join('') : String(c ?? '');
    });
    assert.ok(headerTexts.some(txt => txt.includes('82%')), 'Header should display remaining quota percentage pill');
    assert.ok(headerTexts.includes('report.md'), 'Artifacts tab should display merged chat artifact');

    // Switch across tabs cleanly
    for (const tabId of ['files', 'sessions', 'ideas', 'feed', 'tasks', 'permissions', 'more']) {
      const tabBtn = tree.root.findByProps({ testID: `muse-tab-${tabId}` });
      await act(async () => { tabBtn.props.onPress(); });
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });
    }

    assert.ok(tree.root.findByProps({ testID: 'muse-avatar-style-card' }));
    assert.ok(tree.root.findByProps({ testID: 'muse-sheet-avatar-live' }));
    assert.ok(tree.root.findByProps({ testID: 'muse-voice-picker-card' }));
    assert.ok(tree.root.findByProps({ testID: 'muse-brain-files-card' }));

    const cloudBrowserBtn = tree.root.findAllByType('Pressable').find(p =>
      p.findAllByType('Text').some(tNode => tNode.props.children === t('云端浏览器')),
    );
    assert.ok(cloudBrowserBtn, 'More tab should show Cloud browser quick action');
    await act(async () => { cloudBrowserBtn.props.onPress(); });
    assert.equal(openedComputer, true, 'Tapping Cloud browser quick action triggers onOpenComputer');
  } finally {
    if (tree) await act(async () => tree.unmount());
  }
});

test('Muse gateway /api dual-path fallbacks, resolved workspace read path, and default muse-live highlight', async () => {
  const {
    renameMuseSession,
    pauseMuseSchedule,
    presentMuseBrowserTask,
    readMuseWorkspaceFile,
  } = require('../src/museNative.ts');
  const { MuseWorkspaceSheet } = require('../src/components/MuseWorkspaceSheet.tsx');

  // 1. Dual-path /api <-> bare path fallback on 404
  const fallbackCalls = [];
  const fallbackGw = async (_acc, reqPath, method = 'GET', body = null) => {
    fallbackCalls.push({ reqPath, method, body });
    if (reqPath === '/session/rename') return { status: 404, body: '{}' };
    if (reqPath === '/api/session/rename') return { status: 200, body: '{"ok":true}' };
    if (reqPath === '/api/tasks/job-9/pause') return { status: 404, body: '{}' };
    if (reqPath === '/tasks/job-9/pause') return { status: 200, body: '{"ok":true}' };
    if (reqPath === '/api/browser-task/bt-9/present') return { status: 404, body: '{}' };
    if (reqPath === '/browser-task/bt-9/present') return { status: 200, body: '{"ok":true}' };
    return { status: 404, body: '{}' };
  };

  await renameMuseSession('acc-fb', 'sess-9', 'Renamed Title', fallbackGw);
  await pauseMuseSchedule('acc-fb', 'job-9', fallbackGw);
  await presentMuseBrowserTask('acc-fb', 'bt-9', fallbackGw);

  assert.deepEqual(
    fallbackCalls.map(c => c.reqPath),
    [
      '/session/rename',
      '/api/session/rename',
      '/api/tasks/job-9/pause',
      '/tasks/job-9/pause',
      '/api/browser-task/bt-9/present',
      '/browser-task/bt-9/present',
    ],
  );

  // 2. readMuseWorkspaceFile returns the resolved path variant that actually succeeded
  const readGw = async (_acc, reqPath, method = 'GET', body = null) => {
    if (reqPath === '/fs/read' && method === 'POST') {
      const parsed = JSON.parse(body || '{}');
      if (parsed.path === 'workspace/MEMORY.md') {
        return { status: 200, body: JSON.stringify({ text: '# Memory\n- Hello' }) };
      }
    }
    return { status: 404, body: '{}' };
  };
  const loadedFile = await readMuseWorkspaceFile('acc-fb', '/MEMORY.md', readGw);
  assert.equal(loadedFile.path, 'workspace/MEMORY.md', 'Resolved path should match the writable variant returned by gateway');
  assert.equal(loadedFile.text, '# Memory\n- Hello');

  // 3. Default avatar segmented control highlights muse-live when avatarStyle is unset
  const defaultBot = {
    id: 'muse-default-av',
    name: 'Meta Muse',
    shape: 'cercle',
    color: '#2563eb',
    role: 'Muse',
    session: 'sess-av',
    nativeBinding: {
      id: 'muse-default-av',
      provider: 'muse',
      accountId: 'acc-av',
      agentId: 'sess-av',
      sessionId: 'sess-av',
      name: 'Meta Muse',
    },
  };
  let sheetTree;
  await act(async () => {
    sheetTree = create(React.createElement(MuseWorkspaceSheet, {
      visible: true,
      initialTab: 'more',
      onClose: () => {},
      bot: defaultBot,
      messages: [],
      onSendPrompt: () => {},
      onPreviewImage: () => {},
      onStartCall: () => {},
    }), { createNodeMock: harness.createNodeMock });
  });
  try {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 40)); });
    const liveBtn = sheetTree.root.findByProps({ testID: 'muse-sheet-avatar-live' });
    const bloubBtn = sheetTree.root.findByProps({ testID: 'muse-sheet-avatar-bloub' });
    const liveStyles = Array.isArray(liveBtn.props.style) ? liveBtn.props.style : [liveBtn.props.style];
    const bloubStyles = Array.isArray(bloubBtn.props.style) ? bloubBtn.props.style : [bloubBtn.props.style];
    assert.ok(
      liveStyles.some(s => s && s.borderColor === '#2563eb55'),
      'muse-sheet-avatar-live should be highlighted by default when avatarStyle is unset',
    );
    assert.equal(
      bloubStyles.some(s => s && s.borderColor === '#2563eb55'),
      false,
      'muse-sheet-avatar-bloub must not be highlighted when avatarStyle is unset',
    );
  } finally {
    if (sheetTree) await act(async () => sheetTree.unmount());
  }
});
