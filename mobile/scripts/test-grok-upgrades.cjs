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
  assert.match(viewerSrc, /MUSE_VIEWER_HOSTS[\s\S]*?'meta\.ai'[\s\S]*?'metaaivm\.com'/, 'ComputerViewer MUSE_VIEWER_HOSTS must include meta.ai and metaaivm.com');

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

test('Muse live voice call & Chrome-extension panel modal wires into Muse ChatScreen and HermesMuseModule.swift', async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const React = require('react');
  const { create, act } = require('react-test-renderer');
  const harness = require('./helpers/native-screen-harness.cjs');
  const { ChatScreen } = require('../src/screens/ChatScreen.tsx');
  const {
    buildMuseCallUrl,
    parseMuseWorkspaceEntries,
    listMuseWorkspaceFiles,
    listMuseArtifacts,
    readMuseWorkspaceFile,
    fetchMuseWorkspaceOverview,
  } = require('../src/museNative.ts');

  const swiftSrc = fs.readFileSync(
    path.join(__dirname, '..', 'modules', 'hermes-muse', 'HermesMuseModule.swift'),
    'utf8',
  );
  assert.match(swiftSrc, /import AVFoundation/);
  assert.match(swiftSrc, /requestMediaCapturePermissionFor/);
  assert.match(swiftSrc, /mediaTypesRequiringUserActionForPlayback = \[\]/);
  assert.match(swiftSrc, /AsyncFunction\("prepareAccountStore"\)/);
  assert.match(swiftSrc, /Prop\("voiceMode"\)/);
  assert.match(swiftSrc, /Prop\("autoClickVoice"\)/);
  assert.match(swiftSrc, /voicePermissionPending/);
  assert.match(swiftSrc, /通话\|语音通话\|实时通话/);

  assert.equal(buildMuseCallUrl('muse:auto'), 'https://muse.ai/');
  assert.equal(buildMuseCallUrl('sess-123'), 'https://muse.ai/chat/sess-123');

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
    // 1. Native VoiceCallModal opens first from chat-muse-call, and switches cleanly to MuseVoiceCallModal
    const callBtn = tree.root.findByProps({ testID: 'chat-muse-call' });
    await act(async () => { callBtn.props.onPress(); });
    const nativeCallModal = tree.root.findByProps({ testID: 'voice-call-modal' });
    assert.ok(nativeCallModal, 'Native VoiceCallModal should open first from chat-muse-call button');

    const switchOfficialBtn = tree.root.findByProps({ testID: 'voice-switch-muse-live' });
    await act(async () => { switchOfficialBtn.props.onPress(); });
    await act(async () => { await new Promise(r => setTimeout(r, 180)); });
    const officialModal = tree.root.findByProps({ testID: 'muse-voice-call-modal' });
    assert.ok(officialModal, 'MuseVoiceCallModal should open after tapping voice-switch-muse-live');
    assert.equal(tree.root.findAllByProps({ testID: 'muse-mode-panel' }).length, 0, 'Chrome side panel toggle must be removed');

    const closeBtn = tree.root.findByProps({ testID: 'muse-call-close' });
    await act(async () => { closeBtn.props.onPress(); });

    // 2. Muse Workspace & Artifacts bar, inline artifact chip, and native sheet
    assert.ok(tree.root.findByProps({ testID: 'muse-workspace-bar' }), 'ChatScreen should render muse-workspace-bar');
    assert.ok(tree.root.findByProps({ testID: 'message-artifact-row' }), 'ChatScreen should render inline artifact chips under message');

    const filesBtn = tree.root.findByProps({ testID: 'muse-bar-files' });
    await act(async () => { filesBtn.props.onPress(); });
    assert.ok(tree.root.findByProps({ testID: 'muse-workspace-sheet' }), 'MuseWorkspaceSheet should open');
    assert.ok(tree.root.findByProps({ testID: 'muse-tab-artifacts' }));
    assert.ok(tree.root.findByProps({ testID: 'muse-tab-files' }));
    assert.ok(tree.root.findByProps({ testID: 'muse-tab-sessions' }));
    assert.ok(tree.root.findByProps({ testID: 'muse-tab-tasks' }));
    assert.ok(tree.root.findByProps({ testID: 'muse-tab-more' }));
  } finally {
    if (tree) await act(async () => tree.unmount());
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
