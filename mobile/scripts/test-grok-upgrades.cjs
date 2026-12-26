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
const { readSwiftModule, readSwiftFile } = require('./swift-module-reader.cjs');
const readMuseSwift = () => readSwiftModule('hermes-muse') + '\n' + readSwiftModule('hermes-core');
const readCueSwift = () => readSwiftModule('hermes-cue') + '\n' + readSwiftModule('hermes-core');
function readStoreFramework() {
  const srcRoot = path.join(__dirname, '..', 'src');
  const readDirSorted = (sub, first = []) => {
    const dir = path.join(srcRoot, sub);
    if (!fs.existsSync(dir)) return '';
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.ts') || f.endsWith('.tsx')).sort();
    const ordered = [...first.filter((f) => files.includes(f)), ...files.filter((f) => !first.includes(f))];
    return ordered.map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n');
  };
  return [
    fs.readFileSync(path.join(srcRoot, 'store.tsx'), 'utf8'),
    readDirSorted('store'),
    readDirSorted('providers', ['cueProvider.ts', 'museProvider.ts']),
  ].join('\n');
}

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

test('AutomationsScreen loads jobs without Bark/PushRelay UI and SettingsScreen exposes native notification toggle', async () => {
  harness.savedPreferences.clear();
  const normalized = normalizePushRelayConfig({ enabled: true, kind: 'bark', url: 'api.day.app/abc123/' });
  assert.equal(normalized.url, 'https://api.day.app/abc123/');
  assert.equal(normalized.enabled, true);

  await writeLocalPushRelay(normalized);
  assert.equal((await readLocalPushRelay()).url, 'https://api.day.app/abc123/');

  harness.setStore({
    bots: [{ id: 'default', name: 'Hermes', shape: 'cercle', color: '#8b5cf6', role: '默认', session: '', primary: true }],
    connection: { status: 'connected', url: 'https://host.ts.net', device: 'iPhone', model: '', provider: '' },
    prefs: { host: 'https://host.ts.net' },
    toggles: {},
    loadJobs: async () => [{ id: 'job-1', name: 'Daily digest', schedule: '0 8 * * *', state: 'active' }],
    jobAction: async () => {},
    loadRuns: async () => [],
  });

  let tree;
  await act(async () => {
    tree = create(React.createElement(AutomationsScreen));
  });
  try {
    const texts = tree.root.findAllByType('Text').map(node => node.props.children).flat();
    assert.ok(texts.includes('Daily digest'), 'AutomationsScreen should render scheduled jobs across bots');
    assert.equal(texts.some(txt => String(txt).includes('Bark')), false, 'AutomationsScreen must not show Bark push relay UI');
    assert.equal(texts.some(txt => String(txt).includes('离线推送')), false, 'AutomationsScreen must not show external push relay UI');
  } finally {
    if (tree) await act(async () => tree.unmount());
  }

  const { SettingsScreen } = require('../src/screens/SettingsScreen.tsx');
  let settingsTree;
  await act(async () => {
    settingsTree = create(React.createElement(SettingsScreen));
  });
  try {
    assert.ok(settingsTree.root.findByProps({ testID: 'settings-notifications-row' }), 'SettingsScreen should expose native system notification status row');
    assert.ok(settingsTree.root.findByProps({ testID: 'settings-clear-cache-row' }), 'SettingsScreen should expose smart clear-cache row');
    const settingsTexts = settingsTree.root.findAllByType('Text').map(node => String(node.props.children ?? ''));
    assert.ok(settingsTexts.includes(t('通知与存储')), 'SettingsScreen should organize notifications & cache cleanup under 通知与存储');
    assert.equal(settingsTexts.some(txt => txt.includes('离线推送')), false, 'SettingsScreen must not mention external offline push relay');
  } finally {
    if (settingsTree) await act(async () => settingsTree.unmount());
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
    const preview = tree.root.findByProps({ testID: 'message-preview-card' });
    assert.ok(preview, 'message preview card should render');
    const previewText = preview.findAllByType('Text').find(node => node.props.selectable);
    assert.ok(previewText, 'full message preview should allow native text selection');
    assert.equal(previewText.props.numberOfLines, undefined, 'full message preview should not truncate long replies');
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
  const museSwift = readMuseSwift();
  assert.match(museSwift, /(?:private\s+)?actor MuseSubscriptionRegistry/, 'Muse subscriptions must be coordinated by a thread-safe actor');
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
  const storeSrc = readStoreFramework();
  assert.match(storeSrc, /const stopNativeTurn = \(\) => \{[\s\S]*?'\/chat\/cancel'[\s\S]*?turnsRef\.current\[threadId\] = stopNativeTurn;/, '1-on-1 Muse/Cue turns must register turnsRef stop handler and send /chat/cancel for Muse');
  assert.match(storeSrc, /const toolInfo = museEventToolInfo\(name,/, 'Muse gateway event handler must surface live tool call updates');
  assert.match(storeSrc, /const scheduleStreamUpsert = \(\) => \{[\s\S]*?50/, 'Hermes observeRun must coalesce rapid streaming token bursts');
  assert.match(storeSrc, /if \(payload\.kind === 'attachment' && nativeBot\.provider !== 'muse' && nativeBot\.provider !== 'cue'\)[\s\S]*?native-attach-unsupported/, 'Muse and Cue upload attachments natively while other unsupported native providers reject gracefully');

  const museScreenSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'MuseAgentsScreen.tsx'), 'utf8');
  assert.match(museScreenSrc, /withSyncTimeout\(listMuseAccountSessions\(accountId\), 35_000/, 'Muse sync timeout must accommodate cold VM wake + Noise handshake');

  const composerSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'Composer.tsx'), 'utf8');
  assert.match(composerSrc, /t\('给 \{0\} 发消息', \{ '0': (?:thread\.name\.trim\(\)|shortPlaceholderName) \}\)/, 'Composer placeholder must personalize to the active bot/group name');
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
  assert.match(viewerSrc, /MuseCloudBrowserView/, 'ComputerViewerScreen must use native MuseCloudBrowserView for live Cloud Browser RFB streaming');
  assert.equal(/https:\/\/muse\.ai/i.test(viewerSrc), false, 'ComputerViewerScreen must NOT open the muse.ai webpage inside the Cloud Browser view');
  assert.match(viewerSrc, /testID="computer-viewer-muse-native"/, 'ComputerViewerScreen must render native Muse Cloud VM Console');

  const museLoginSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'MuseAgentsScreen.tsx'), 'utf8');
  assert.match(museLoginSrc, /MuseAccountWebView/, 'MuseAgentsScreen login page keeps native AccountWebView for sign-in');

  const cueSwift = readCueSwift();
  assert.match(cueSwift, /task\.maximumMessageSize = 16 \* 1024 \* 1024/, 'Cue WebSocket must lift the default 1 MiB message size limit');

  const storeSrc = readStoreFramework();
  assert.match(storeSrc, /mergeNativeHistoryMessages\(loaded\.messages, current\[threadId\] \|\| \[\], loaded\.prefix\)/, 'Native loadNativeHistory must deduplicate local messages');
  assert.match(storeSrc, /prefix:\s*'muse-history:'/, 'Muse loadNativeHistory preserves muse-history prefix for dedup');
  assert.match(storeSrc, /prefix:\s*'cue-history:'/, 'Cue loadNativeHistory preserves cue-history prefix for dedup');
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
  const museSwift = readMuseSwift();
  assert.match(museSwift, /for sessionPath in \["\/api\/session", "\/api\/session\?vm_state=live"\]/, 'Muse VM discovery must query GET /api/session first with ?vm_state=live fallback');
  assert.match(museSwift, /"endpoint_url", "endpointUrl"/, 'Muse VM discovery must parse endpoint_url from /api/session response');
  assert.match(museSwift, /let isInvalidVmType = snippetStr\.lowercased\(\)\.contains\("invalid vmtype"\)/, 'Muse lease-vm fallback must not let Invalid vmType overwrite earlier real errors');
  assert.match(museSwift, /looksLikeSubscriptionPayload/, 'Muse quotaAction must validate subscription payload before returning fast-path 200');
  assert.match(museSwift, /for pagePath in \["\/settings", "\/chat", "\/"\]/, 'Muse quotaAction must scan / in addition to /settings and /chat');
  assert.match(museSwift, /quotaDiscoveryGate\.withLock/, 'Muse quotaAction must serialize chunk discovery globally');
  assert.match(museSwift, /sourceUrls\.prefix\(24\)/, 'Muse quotaAction must bound chunk scanning to 24 Next.js chunks for iOS memory safety');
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

  // 2. Swift MuseAvatarView (AVAssetReader frame pool), binary avatar resolver, account cookie guard, quotaSession & handshake retry wiring
  const swiftSrc = readMuseSwift();
  assert.match(swiftSrc, /ViewName\("MuseAvatarView"\)/);
  assert.match(swiftSrc, /MuseSharedAvatarPlayerPool/);
  assert.match(swiftSrc, /AVAssetReader/);
  assert.match(swiftSrc, /AVAssetReaderTrackOutput/);
  assert.match(swiftSrc, /kCVPixelFormatType_32BGRA/);
  assert.match(swiftSrc, /videoLayer\.contents/);
  assert.match(swiftSrc, /AsyncFunction\("resolveAccountAvatar"\)/);
  assert.match(swiftSrc, /func unaryRequestRaw\(/);
  assert.match(swiftSrc, /func hasValidSessionCookie\(/);
  assert.match(swiftSrc, /quotaSession/);
  assert.match(swiftSrc, /museHandshakeRejected/);
  assert.match(swiftSrc, /func connectWithAutoRefresh\(/);
  assert.match(swiftSrc, /consecutiveHandshakeRejections/);

  // 2b. Store stop sweep & post-reply subscription.error preservation wiring
  const storeSrc = readStoreFramework();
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
  assert.match(composerSrc, /(?:isMuse|usePhoneIcon)\s*\?\s*<PhoneIcon\b/);
  assert.match(sheetSrc, /<PhoneIcon\b/);

  // 2. MuseWorkspaceSheet uses vector SVG icons in 4x2 grid and explicit Sheet padding & bodyHeight
  assert.match(sheetSrc, /paddingHorizontal:\s*16/);
  assert.match(sheetSrc, /height:\s*bodyHeight/);
  assert.match(sheetSrc, /GridIcon/);
  assert.match(sheetSrc, /LightbulbIcon/);
  assert.match(sheetSrc, /ShieldIcon/);
  assert.doesNotMatch(sheetSrc, /['"]📦['"]|['"]💡['"]|['"]🛡️['"]/);

  // 3. VoiceCallModal & native MuseVoiceSpeaker audio-session routing, streaming sentences, and notice error handling
  const swiftMuseSrc = readMuseSwift();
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
  const swiftSrc = readMuseSwift();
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
  const swiftSrc = readMuseSwift();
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
  const swiftSrc = readMuseSwift();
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
  assert.match(liveAvatarSrc, /backgroundColor:\s*isDark\s*\?\s*'#000000'\s*:\s*'#f1ebe0'/);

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
    getMuseBrowserTask,
    leaseMuseCloudBrowser,
    resizeMuseBrowserViewer,
    heartbeatMuseBrowserTakeover,
    closeMuseBrowserTask,
    releaseMuseBrowserTask,
    stopMuseBrowserTask,
  } = require('../src/museNative.ts');

  // 1. Swift HermesMuseModule + MuseCloudBrowserView support native bidirectional RFB websockify stream (zero webpage wrapper, zero try!)
  const swiftSrc = readMuseSwift();
  const vncSwiftSrc = readSwiftFile('hermes-muse', 'MuseCloudBrowserView.swift');
  assert.match(swiftSrc, /ViewName\("MuseCloudBrowserView"\)/);
  assert.match(swiftSrc, /openBidirectionalStream/);
  assert.match(swiftSrc, /sendStreamChunk/);
  assert.match(swiftSrc, /AsyncFunction\("gatewayBinaryBase64"\)/);
  assert.match(swiftSrc, /AsyncFunction\("sendCloudBrowserText"\)/);
  assert.match(swiftSrc, /AsyncFunction\("sendCloudBrowserKey"\)/);
  assert.match(vncSwiftSrc, /import zlib/);
  assert.match(vncSwiftSrc, /MuseRfbClient/);
  assert.match(vncSwiftSrc, /MuseZlibInflateStream/);
  assert.equal(/\btry!/.test(swiftSrc), false, 'HermesMuseModule.swift must not contain try!');
  assert.equal(/\btry!/.test(vncSwiftSrc), false, 'MuseCloudBrowserView.swift must not contain try!');

  // 2. computer.context & browser_task metadata extraction and RPCs
  const tasks = museEventBrowserTasks({
    tasks: [
      {
        browser_task_id: 'btask-1',
        activity_title: 'Browsing documentation',
        status: 'running',
        current_site: { domain: 'example.com' },
        latest_tab: { title: 'Docs', url: 'https://example.com/docs' },
        latest_action_id: 'act-1',
        latest_screenshot: { sha256: 'abc123' },
        control_owner: 'agent',
        preview_available: true,
        updated_at_ms: 1700000001000,
      },
    ],
  });
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].taskId, 'btask-1');
  assert.equal(tasks[0].url, 'https://example.com/docs');
  assert.equal(tasks[0].currentSite, 'example.com');
  assert.equal(tasks[0].latestActionId, 'act-1');
  assert.equal(tasks[0].latestScreenshotSha256, 'abc123');

  const calls = [];
  const mockGateway = async (_acc, reqPath, method = 'GET', bodyJson = null) => {
    calls.push({ reqPath, method, body: bodyJson ? JSON.parse(bodyJson) : null });
    if (reqPath === '/api/computer/context') {
      return { status: 200, body: JSON.stringify({ tasks: [{ browser_task_id: 'btask-2', status: 'running', title: 'Live Task', current_site: { domain: 'news.ycombinator.com' } }] }) };
    }
    if (reqPath === '/api/browser-task/btask-2' && method === 'GET') {
      return { status: 200, body: JSON.stringify({ task_id: 'btask-2', active_tab: { url: 'https://news.ycombinator.com', title: 'HN' }, lease: { control_owner: 'agent' } }) };
    }
    if (reqPath === '/api/browser/lease') {
      return { status: 200, body: JSON.stringify({ browser_task_id: 'btask-leased-1' }) };
    }
    if (reqPath === '/api/browser-task/btask-2/takeover') {
      return { status: 200, body: JSON.stringify({ lease: { takeover_id: 'tk-100', control_owner: 'user' } }) };
    }
    return { status: 200, body: JSON.stringify({ ok: true }) };
  };

  const listed = await listMuseBrowserTasks('acc-b', 'sess-b', mockGateway);
  assert.equal(listed.length, 1);
  assert.equal(listed[0].taskId, 'btask-2');
  assert.equal(listed[0].currentSite, 'news.ycombinator.com');

  const detail = await getMuseBrowserTask('acc-b', 'btask-2', mockGateway);
  assert.equal(detail?.activeTabUrl, 'https://news.ycombinator.com');
  const leased = await leaseMuseCloudBrowser('acc-b', mockGateway, { sessionId: 'sess-should-not-send', url: 'https://example.com' });
  assert.equal(leased.taskId, 'btask-leased-1');
  const leaseCall = calls.find(c => c.reqPath === '/api/browser/lease' && c.method === 'POST');
  assert.ok(leaseCall);
  assert.equal(leaseCall.body?.session_id, undefined, '/api/browser/lease must never send unknown field session_id');
  await presentMuseBrowserTask('acc-b', 'btask-2', mockGateway);
  await resizeMuseBrowserViewer('acc-b', 'btask-2', 1280, 800, 2, mockGateway);
  const tk = await takeoverMuseBrowserTask('acc-b', 'btask-2', mockGateway);
  assert.equal(tk.takeoverId, 'tk-100');
  await heartbeatMuseBrowserTakeover('acc-b', 'btask-2', mockGateway);
  await releaseMuseBrowserTask('acc-b', 'btask-2', 'tk-100', mockGateway);
  await closeMuseBrowserTask('acc-b', 'btask-2', mockGateway);
  await stopMuseBrowserTask('acc-b', 'btask-2', mockGateway);

  assert.ok(calls.some(c => c.reqPath === '/api/computer/context' && c.method === 'GET'));
  assert.ok(calls.some(c => c.reqPath === '/api/browser/lease' && c.method === 'POST'));
  assert.ok(calls.some(c => c.reqPath === '/api/browser-task/btask-2/viewer' && c.method === 'PATCH'));
  assert.ok(calls.some(c => c.reqPath === '/api/browser-task/btask-2/heartbeat' && c.method === 'POST'));
  assert.ok(calls.some(c => c.reqPath === '/api/browser-task/btask-2/close' && c.method === 'POST'));
  assert.ok(calls.some(c => c.reqPath === '/api/browser-task/btask-2/present' && c.method === 'POST'));
  assert.ok(calls.some(c => c.reqPath === '/api/browser-task/btask-2/takeover' && c.method === 'POST'));
  assert.ok(calls.some(c => c.reqPath === '/api/browser-task/btask-2/release' && c.body?.takeover_id === 'tk-100'));
  assert.ok(calls.some(c => c.reqPath === '/api/browser-task/btask-2/stop' && c.method === 'POST'));

  // 3. ComputerViewerScreen renders native Cloud Browser console & launch button without muse.ai webpage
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
    assert.ok(cvTree.root.findByProps({ testID: 'muse-browser-launch-btn' }));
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

test('Muse Swift fast /api/session order & timeout cleanup + MusePromptModal full-height options layout', async () => {
  const { museEventInteractivePrompts } = require('../src/museEvents.ts');
  const { MusePromptModal } = require('../src/components/MusePromptModal.tsx');

  // 1. Swift module avoids slow cold-lease-cvm pre-blocking and cleans up timed-out readyGate
  const swiftSrc = readMuseSwift();
  assert.match(swiftSrc, /for sessionPath in \["\/api\/session", "\/api\/session\?vm_state=live"\]/);
  assert.match(swiftSrc, /查询账号 VM 状态/);
  assert.match(swiftSrc, /申请网关令牌/);
  assert.match(swiftSrc, /冷启动云端 VM/);
  assert.match(swiftSrc, /disconnect\(reason: "connect-timeout"\)/);
  assert.match(swiftSrc, /task\.cancel\(\)/);
  assert.equal(/\btry!/.test(swiftSrc), false, 'HermesMuseModule.swift must not contain try!');

  // 2. museEventInteractivePrompts preserves subtitle & option descriptions
  const parsed = museEventInteractivePrompts({
    type: 'event',
    event: 'message.assistant',
    payload: {
      session_id: 'sess-opt-2',
      message_id: 'msg-opt-2',
      widgets: [
        {
          widgetId: 'w-opt-2',
          kind: 'option',
          data: {
            title: '下一步你希望我如何继续处理这个项目？',
            subtitle: '请选择一个偏好策略，后续步骤会自动按该方案执行。',
            options: [
              { label: '深度调研并输出完整报告', value: 'deep_report', description: '包含多源对比与可执行建议' },
              { label: '先给核心摘要清单', value: 'summary_only', description: '快速浏览关键结论' },
              { label: '直接开始写代码实现', value: 'start_coding' },
              { label: '暂时跳过，稍后再说', value: 'skip' },
            ],
          },
        },
      ],
    },
  }, 'acc-opt-2');
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].kind, 'options');
  assert.equal(parsed[0].subtitle, '请选择一个偏好策略，后续步骤会自动按该方案执行。');
  assert.equal(parsed[0].options.length, 4);
  assert.equal(parsed[0].options[0].description, '包含多源对比与可执行建议');

  // 3. MusePromptModal layout avoids flex-1 scrim collapse & renders full multi-line options cleanly
  const modalSrc = fs.readFileSync(
    path.join(__dirname, '..', 'src', 'components', 'MusePromptModal.tsx'),
    'utf8',
  );
  assert.equal(/scrimTap:\s*\{\s*flex:\s*1/.test(modalSrc), false, 'scrimTap must use absolute positioning instead of flex: 1');
  assert.equal(/maxHeight:\s*'85%'/.test(modalSrc), false, 'sheet maxHeight must use explicit numeric height');
  assert.match(modalSrc, /position:\s*'absolute'/);

  let sentOption = '';
  let completedId = '';
  let modalTree;
  await act(async () => {
    modalTree = create(React.createElement(MusePromptModal, {
      visible: true,
      prompt: parsed[0],
      onClose: () => {},
      onCompleted: id => { completedId = id; },
      onSendPrompt: txt => { sentOption = txt; },
    }), { createNodeMock: harness.createNodeMock });
  });
  try {
    const texts = modalTree.root.findAllByType('Text').map(n => n.props.children);
    assert.ok(texts.includes('请选择一个偏好策略，后续步骤会自动按该方案执行。'), 'Modal should display options prompt subtitle');
    assert.ok(texts.includes('深度调研并输出完整报告'), 'Modal should render option 1 label');
    assert.ok(texts.includes('包含多源对比与可执行建议'), 'Modal should render option 1 description');
    const opt3 = modalTree.root.findByProps({ testID: 'muse-prompt-option-2' });
    await act(async () => { opt3.props.onPress(); });
    assert.equal(sentOption, 'start_coding');
    assert.equal(completedId, 'widget:w-opt-2');
  } finally {
    if (modalTree) await act(async () => modalTree.unmount());
  }
});

test('Muse avatar pickers rename to Muse 形象, remove Muse 图标 option, and prevent blank white avatar', async () => {
  const { MuseLiveAvatar } = require('../src/components/MuseLiveAvatar.tsx');
  const botSheetSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'BotSheet.tsx'), 'utf8');
  const accountsSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'NativeAccountsScreen.tsx'), 'utf8');
  const workspaceSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'MuseWorkspaceSheet.tsx'), 'utf8');
  const chatSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'ChatScreen.tsx'), 'utf8');
  const liveSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'MuseLiveAvatar.tsx'), 'utf8');
  const swiftSrc = readMuseSwift();

  // 1. Copy renamed to 'Muse 形象' and Muse 'brand' option removed across UI surfaces
  assert.match(botSheetSrc, /t\('Muse 形象'\)/);
  assert.equal(botSheetSrc.includes("t('Muse 会动形象')"), false);
  assert.equal(botSheetSrc.includes("t('Muse 图标')"), false);

  assert.match(accountsSrc, /t\('Muse 形象'\)/);
  assert.equal(accountsSrc.includes("t('Muse 会动形象')"), false);
  assert.equal(accountsSrc.includes("t('Muse 默认头像')"), false);

  assert.match(workspaceSrc, /t\('Muse 形象'\)/);
  assert.equal(workspaceSrc.includes('muse-sheet-avatar-brand'), false);
  assert.equal(workspaceSrc.includes("t('Muse 图标')"), false);
  assert.equal(workspaceSrc.includes("t('会动卡通形象')"), false);

  assert.match(chatSrc, /t\('切换为 Muse 形象'\)/);
  assert.equal(chatSrc.includes("t('切换为 Muse 会动卡通形象')"), false);

  // 2. MuseLiveAvatar always renders base <Image> poster & Swift guards videoLayer & cached media bytes
  assert.match(liveSrc, /setPosterFailed/);
  assert.match(liveSrc, /effectivePosterUri/);
  assert.match(liveSrc, /#f1ebe0/);
  assert.match(liveSrc, /Platform\.OS === 'ios' && moving/);
  assert.match(swiftSrc, /videoLayer\.contents/);
  assert.match(swiftSrc, /MuseSharedAvatarPlayerPool/);
  assert.match(swiftSrc, /AVAssetReaderTrackOutput/);
  assert.match(swiftSrc, /videoLayer\.opacity = 1/);
  assert.match(swiftSrc, /frameHandlers/);
  assert.equal(swiftSrc.includes('layer.opacity = 0'), false, 'videoLayer must keep non-zero opacity (1) above posterView');
  assert.match(swiftSrc, /(?:private\s+)?static func isValidAvatarMedia/);
  assert.equal(/\btry!/.test(swiftSrc), false, 'HermesMuseModule.swift must not contain try!');

  let stillTree;
  await act(async () => {
    stillTree = create(React.createElement(MuseLiveAvatar, {
      accountId: 'acc-still',
      size: 40,
      animated: false,
    }), { createNodeMock: harness.createNodeMock });
  });
  try {
    const imgs = stillTree.root.findAllByType('Image');
    assert.ok(imgs.length >= 1, 'MuseLiveAvatar should always render base Image poster fallback');
  } finally {
    if (stillTree) await act(async () => stillTree.unmount());
  }
});

test('Muse Swift knownVms/cvm_disabled/cancel guard + Home Muse timestamp fallback & latest-reply sorting', async () => {
  const { ConversationsScreen } = require('../src/screens/ConversationsScreen.tsx');
  const swiftSrc = readMuseSwift();
  const storeSrc = readStoreFramework();

  // 1. Swift reliability guards
  assert.match(swiftSrc, /(?:private\s+)?var knownVms:\s*\[String:\s*KnownMuseVm\]/);
  assert.match(swiftSrc, /markKnownVmCvmDisabled\(for:\s*accountId\)/);
  assert.match(swiftSrc, /snippetStr\.lowercased\(\)\.contains\("cvm_disabled"\)/);
  assert.match(swiftSrc, /let cancelConnect = reason == "reset"/);
  assert.match(swiftSrc, /connectStartedAt/);
  assert.match(swiftSrc, /\(!isPlannedReset \|\| retry >= 2\)/);
  assert.equal(/\btry!/.test(swiftSrc), false, 'HermesMuseModule.swift must not contain try!');

  // 2. store.tsx keeps lastActivityAt monotonic and stamps createdAt
  assert.match(storeSrc, /Math\.max\(thread\.lastActivityAt \|\| 0, cleanEpoch\)/);

  // 3. ConversationsScreen displays message-derived timestamp for Muse and sorts newest reply first
  const olderEpochSec = Math.floor((Date.now() - 3600_000) / 1000);
  const newestMs = Date.now() - 5000;
  const oldBot = { id: 'bot-old', name: 'Older Bot', shape: 'cercle', color: '#3b82f6', role: 'Helper', session: 's-old' };
  const museBot = {
    id: 'muse-recent-1',
    name: 'Muse Latest',
    shape: 'cercle',
    color: '#2563eb',
    avatarStyle: 'muse-live',
    role: 'Muse',
    session: 's-muse-latest',
    nativeBinding: {
      id: 'muse-recent-1',
      provider: 'muse',
      accountId: 'acc-latest',
      agentId: 's-muse-latest',
      sessionId: 's-muse-latest',
      name: 'Muse Latest',
    },
  };
  const oldThread = {
    id: 'bot:bot-old',
    kind: 'bot',
    botId: 'bot-old',
    name: 'Older Bot',
    preview: 'Older reply',
    lastActivityAt: olderEpochSec,
    time: '',
    threadModel: '',
  };
  const museThread = {
    id: 'bot:muse-recent-1',
    kind: 'bot',
    botId: 'muse-recent-1',
    name: 'Muse Latest',
    preview: 'Newest Muse reply',
    time: '',
    threadModel: '',
    sessionId: 's-muse-latest',
  };

  harness.setStore({
    bots: [oldBot, museBot],
    threads: [oldThread, museThread],
    messages: {
      [oldThread.id]: [{ id: 'm-old', from: 'bot-old', text: 'Older reply', createdAt: olderEpochSec * 1000 }],
      [museThread.id]: [{ id: 'm-muse', from: 'muse-recent-1', text: 'Newest Muse reply', createdAt: newestMs }],
    },
    botById: id => (id === oldBot.id ? oldBot : id === museBot.id ? museBot : undefined),
    threadById: id => (id === oldThread.id ? oldThread : id === museThread.id ? museThread : undefined),
    connection: { status: 'connected', url: 'http://127.0.0.1:8788', device: 'Mac', model: 'gpt-5', provider: '' },
    status: { defaultModel: 'gpt-5', models: [] },
    prefs: { connected: true, host: 'http://127.0.0.1:8788' },
    modelOptions: {},
    modelPicks: {},
    chatPreferences: {},
    pinnedOrder: [],
    refresh: async () => true,
  });

  let homeTree;
  await act(async () => {
    homeTree = create(React.createElement(ConversationsScreen), { createNodeMock: harness.createNodeMock });
  });
  try {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 60)); });
    const serialized = JSON.stringify(homeTree.toJSON());
    const museIdx = serialized.indexOf('Muse Latest');
    const oldIdx = serialized.indexOf('Older Bot');
    assert.ok(museIdx > -1 && oldIdx > -1, 'Home should render both Muse Latest and Older Bot');
    assert.ok(museIdx < oldIdx, 'Most recently replied Muse bot must sort above older bots on Home');
    const texts = homeTree.root.findAllByType('Text').map(n => n.props.children);
    assert.ok(texts.includes(t('刚刚')), 'Muse bot row without thread.lastActivityAt should fall back to message createdAt and render 刚刚');
  } finally {
    if (homeTree) await act(async () => homeTree.unmount());
  }
});

test('Multi-layer stability hardening: Swift HTTP/heartbeat/foreground probe, store watchdogs & retries, and UI recovery guards', async () => {
  const swiftSrc = readMuseSwift();
  // 1. Swift transport & foreground probe hardening
  assert.match(swiftSrc, /(?:private\s+)?static func isIdempotentMusePath\(/);
  assert.match(swiftSrc, /(?:private\s+)?static func isTransientHttpError\(/);
  assert.match(swiftSrc, /var consecutiveFailures = 0/);
  assert.match(swiftSrc, /func probeOnForeground\(\)/);
  assert.match(swiftSrc, /func probeAllOnForeground\(\)/);
  assert.match(swiftSrc, /UIApplication\.willEnterForegroundNotification/);
  assert.match(swiftSrc, /OnCreate \{/);
  assert.match(swiftSrc, /OnDestroy \{/);
  assert.equal(/\btry!/.test(swiftSrc), false, 'HermesMuseModule.swift must not contain try!');

  // 2. Store liveness watchdog, pre-ACK/pre-sent retries, foreground warmup, and Cue timestamps
  const storeSrc = readStoreFramework();
  assert.match(storeSrc, /function createLivenessWatchdog\(/);
  assert.match(storeSrc, /function isTransientMuseGatewayError\(/);
  assert.match(storeSrc, /sendMuseStreamWithRetry/);
  assert.match(storeSrc, /sendCueMessageWithWatchdog/);
  assert.match(storeSrc, /createdAt:\s*previous\?\.createdAt \|\| Date\.now\(\)/);

  // 3. UI error recovery & async scope guards
  const sheetSrc = fs.readFileSync(
    path.join(__dirname, '..', 'src', 'components', 'MuseWorkspaceSheet.tsx'),
    'utf8',
  );
  assert.match(sheetSrc, /renderErrorBanner/);
  assert.match(sheetSrc, /errorCard/);

  const cvSrc = fs.readFileSync(
    path.join(__dirname, '..', 'src', 'screens', 'ComputerViewerScreen.tsx'),
    'utf8',
  );
  assert.match(cvSrc, /mountedRef/);
  assert.match(cvSrc, /museConsoleScopeRef/);

  // 4. Translation key registered without duplicates
  const trSrc = fs.readFileSync(
    path.join(__dirname, '..', 'src', 'i18n', 'translations.ts'),
    'utf8',
  );
  assert.match(trSrc, /"重试":\s*"Retry"/);
});

test('Muse official voice fixes: full viewport WebView, sessionId routing, stream MP3, and zero local robotic TTS fallback', async () => {
  const swiftSrc = readMuseSwift();
  assert.match(swiftSrc, /window\?\.bounds \?\? CGRect\(x: 0, y: 0, width: 390, height: 844\)/);
  assert.match(swiftSrc, /button\[aria-label="通话"\], button\[aria-label="Call"\]/);
  assert.match(swiftSrc, /iceconnectionstatechange/);
  assert.match(swiftSrc, /https:\/\/muse\.ai\/chat\/\\\(encodedSid\)/);
  assert.match(swiftSrc, /"stream": true/);

  const voiceSrc = fs.readFileSync(
    path.join(__dirname, '..', 'src', 'components', 'VoiceCallModal.tsx'),
    'utf8',
  );
  assert.match(voiceSrc, /allowLocalFallback: !isMuse/);
  assert.equal(/setVoiceMode\(['"]local['"]\)/.test(voiceSrc), false, 'Muse official voice errors must never fall back to local robotic TTS');

  const speechSrc = fs.readFileSync(
    path.join(__dirname, '..', 'src', 'speechDevice.ts'),
    'utf8',
  );
  assert.match(speechSrc, /allowLocalFallback\?: boolean/);
  assert.match(speechSrc, /if \(!allowLocalFallback\)/);

  // Verify speakCallReply never falls back to local Apple TTS when allowLocalFallback is false
  const { speakCallReply } = require('../src/speechDevice.ts');
  const { museNative } = require('../src/museNative.ts');
  const prevSpeakCloud = museNative.speakMuseCloudVoice;
  museNative.speakMuseCloudVoice = async () => false;
  let errCaught = '';
  try {
    await new Promise(resolve => {
      speakCallReply(
        '你好 Muse',
        {
          onDone: () => resolve(),
          onStopped: () => resolve(),
          onError: err => {
            errCaught = err.message;
            resolve();
          },
        },
        { accountId: 'acc-no-local', allowLocalFallback: false },
      );
    });
  } finally {
    museNative.speakMuseCloudVoice = prevSpeakCloud;
  }
  assert.equal(errCaught, 'Muse cloud voice unavailable');
});

test('Stale error bubble pruning, redesigned HangUpIcon, VoiceCallModal minimize/expand pill, and WebRTC 10s restartIce recovery', async () => {
  const { mergeNativeHistoryMessages } = require('../src/museEvents.ts');
  // 1. Stale errors before a newer successful assistant reply must be pruned & consecutive failures collapsed
  const prunedAfterSuccess = mergeNativeHistoryMessages(
    [
      { id: 'muse-history:u1', from: 'user', text: '你好', createdAt: 2000 },
      { id: 'muse-history:a1', from: 'muse-1', text: '你好呀', createdAt: 2500 },
    ],
    [
      { id: 'native:e1:error', from: 'muse-1', text: 'Muse 连接请求已取消，请重试。', failed: true, createdAt: 1000 },
      { id: 'native:e2:error', from: 'muse-1', text: 'Muse VM lease failed (HTTP 404: cvm_disabled)', failed: true, createdAt: 1500 },
      { id: 'u-1', from: 'user', text: '你好', createdAt: 2000 },
      { id: 'native:u-1', from: 'muse-1', text: '你好呀', createdAt: 2500 },
    ],
    'muse-history:',
  );
  assert.deepEqual(
    prunedAfterSuccess.map(m => `${m.id}:${m.text}`),
    ['muse-history:u1:你好', 'muse-history:a1:你好呀'],
    'Old error bubbles must not remain stacked below a newer successful reply',
  );

  // Repeated trailing failures collapse down to the single latest error bubble
  const collapsedTrailingFailures = mergeNativeHistoryMessages(
    [{ id: 'muse-history:u1', from: 'user', text: '你好', createdAt: 1000 }],
    [
      { id: 'native:e1:error', from: 'muse-1', text: 'Muse 连接请求已取消，请重试。', failed: true, createdAt: 1200 },
      { id: 'native:e2:error', from: 'muse-1', text: 'Muse 连接请求已取消，请重试。', failed: true, createdAt: 1400 },
      { id: 'native:e3:error', from: 'muse-1', text: 'Muse VM lease unavailable', failed: true, createdAt: 1600 },
    ],
    'muse-history:',
  );
  assert.deepEqual(
    collapsedTrailingFailures.map(m => m.id),
    ['muse-history:u1', 'native:e3:error'],
    'Repeated trailing error cards should collapse to the latest single error',
  );

  // 2. Filled curved HangUpIcon + WebRTC restartIce + grace period & in-page redial
  const iconsSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'Icons.tsx'), 'utf8');
  assert.match(iconsSrc, /export function HangUpIcon[\s\S]*?fill=\{customColor \?\? C\.bg\}/);
  assert.match(iconsSrc, /export function ChevronDownIcon/);
  const swiftSrc = readMuseSwift();
  assert.match(swiftSrc, /function scheduleDisconnectHandling\(/);
  assert.match(swiftSrc, /14000\);/);

  // 3. Behavioral VoiceCallModal test: minimize to floating live bar without hanging up, then expand back
  const { VoiceCallModal } = require('../src/components/VoiceCallModal.tsx');
  const { museNative } = require('../src/museNative.ts');
  const prevStopOfficial = museNative.stopOfficialVoiceCall;
  let stopOfficialCount = 0;
  let closeCount = 0;
  museNative.stopOfficialVoiceCall = async () => { stopOfficialCount += 1; };

  let miniTree;
  await act(async () => {
    miniTree = create(React.createElement(VoiceCallModal, {
      visible: true,
      onClose: () => { closeCount += 1; },
      thread: { id: 'bot:muse-mini', kind: 'bot', botId: 'muse-mini', name: 'Muse Mini', preview: '', time: '', threadModel: '', sessionId: 'sess-mini', typing: false },
      bot: {
        id: 'muse-mini',
        name: 'Muse Mini',
        shape: 'cercle',
        color: '#2563eb',
        avatarStyle: 'muse-live',
        role: 'Muse',
        session: 's-mini',
        nativeBinding: { id: 'muse-mini', provider: 'muse', accountId: 'acc-mini', agentId: 'sess-mini', sessionId: 'sess-mini', name: 'Muse Mini' },
      },
      messages: [],
      onSend: () => {},
      onStop: () => {},
    }), { createNodeMock: harness.createNodeMock });
  });
  try {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 60)); });
    const modalBefore = miniTree.root.findByType('Modal');
    assert.equal(modalBefore.props.visible, true);

    const renderedTexts = miniTree.root.findAllByType('Text').map(node => String(node.props.children ?? ''));
    assert.equal(
      renderedTexts.some(text => text.includes('已直连 Muse')),
      false,
      'Official voice screen must not show the verbose connected hint banner',
    );
    assert.equal(
      renderedTexts.includes(t('说话中 · 点此静音')),
      false,
      'Official voice bottom dock must not duplicate a second mute button',
    );
    assert.ok(miniTree.root.findByProps({ testID: 'voice-toggle-speaker' }), 'Official voice dock should provide speaker/earpiece button');

    await act(async () => { miniTree.root.findByProps({ testID: 'voice-minimize-btn' }).props.onPress(); });
    assert.equal(closeCount, 0, 'Minimizing must not call onClose');
    assert.equal(stopOfficialCount, 0, 'Minimizing must not stop official WebRTC call');
    assert.equal(miniTree.root.findAllByType('Modal').length, 0, 'Full-screen Modal should unmount when minimized');
    assert.ok(miniTree.root.findByProps({ testID: 'voice-minimized-bar' }), 'Floating minimized call bar must appear');

    await act(async () => { miniTree.root.findByProps({ testID: 'voice-expand-btn' }).props.onPress(); });
    assert.equal(miniTree.root.findByType('Modal').props.visible, true, 'Tapping minimized bar must restore call Modal');
    assert.equal(miniTree.root.findAllByProps({ testID: 'voice-minimized-bar' }).length, 0);
  } finally {
    museNative.stopOfficialVoiceCall = prevStopOfficial;
    if (miniTree) await act(async () => miniTree.unmount());
  }
});

test('Deep native/JS stability: NWPathMonitor, AVAudioSession interruption/process recovery, VNC backoff reconnect, bridge GET retry, and voice mid-call auto-reconnect', async () => {
  const musePod = fs.readFileSync(path.join(__dirname, '..', 'modules', 'hermes-muse', 'HermesMuse.podspec'), 'utf8');
  const cuePod = fs.readFileSync(path.join(__dirname, '..', 'modules', 'hermes-cue', 'HermesCue.podspec'), 'utf8');
  assert.match(musePod, /'Network'/);
  assert.match(cuePod, /'Network'/);

  const museSwift = readMuseSwift();
  assert.match(museSwift, /NWPathMonitor\(\)/);
  assert.match(museSwift, /multipathServiceType\s*=\s*\.handover/);
  assert.match(museSwift, /AVAudioSession\.interruptionNotification/);
  assert.match(museSwift, /AVAudioSession\.mediaServicesWereResetNotification/);
  assert.match(museSwift, /terminationRecoveries\s*<\s*3/);

  const cueSwift = readCueSwift();
  assert.match(cueSwift, /NWPathMonitor\(\)/);
  assert.match(cueSwift, /willEnterForegroundNotification/);
  assert.match(cueSwift, /multipathServiceType\s*=\s*\.handover/);
  assert.match(cueSwift, /func probeActiveSockets\(\)/);

  const browserSwift = readSwiftFile('hermes-muse', 'MuseCloudBrowserView.swift');
  assert.match(browserSwift, /maxReconnectAttempts\s*=\s*(?:3|6)/);
  assert.match(browserSwift, /func scheduleReconnectOrError/);
  assert.equal(/\btry!\b/.test(browserSwift), false, 'MuseCloudBrowserView.swift must not contain try!');

  const voiceSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'VoiceCallModal.tsx'), 'utf8');
  assert.match(voiceSrc, /officialAutoReconnectRef/);

  // Behavioral check: bridge GET retries transient 503 once and succeeds; POST never retries
  const { createBridgeClient } = require('../src/api.ts');
  const prevFetch = global.fetch;
  let getCalls = 0;
  let postCalls = 0;
  global.fetch = async (url, init = {}) => {
    const method = String(init.method || 'GET').toUpperCase();
    if (String(url).includes('/v1/bots')) {
      getCalls += 1;
      if (getCalls === 1) {
        return new Response(JSON.stringify({ error: { code: 'internal', message: 'busy' } }), { status: 503 });
      }
      return new Response(JSON.stringify({ bots: [] }), { status: 200 });
    }
    postCalls += 1;
    return new Response(JSON.stringify({ error: { code: 'internal', message: 'fail' } }), { status: 503 });
  };
  try {
    const client = createBridgeClient('https://bridge.example.test', 'tok');
    const botsRes = await client.bots();
    assert.deepEqual(botsRes, []);
    assert.equal(getCalls, 2, 'Idempotent GET must retry once on 503');
    await assert.rejects(() => client.createGroup({ name: 'g', members: ['a', 'b'] }));
    assert.equal(postCalls, 1, 'POST must not automatically retry on 503');
  } finally {
    global.fetch = prevFetch;
  }

  // Behavioral check: VoiceCallModal seamlessly auto-reconnects once on transient mid-call ended event
  const NodeModule = require('node:module');
  const voiceModalPath = require.resolve('../src/components/VoiceCallModal.tsx');
  const museNativePath = require.resolve('../src/museNative.ts');
  const origVoiceCache = require.cache[voiceModalPath];
  const prevLoad = NodeModule._load;
  let starts = 0;
  let listener = null;
  const mockMuseModule = {
    museNative: {
      startOfficialVoiceCall: async () => { starts += 1; },
      stopOfficialVoiceCall: async () => {},
      setOfficialVoiceMuted: async () => {},
      setOfficialVoiceSpeaker: async () => {},
    },
    addMuseOfficialVoiceListener: cb => {
      listener = cb;
      return { remove: () => { if (listener === cb) listener = null; } };
    },
  };
  delete require.cache[voiceModalPath];
  NodeModule._load = function patchedLoad(request, parent, isMain) {
    try {
      if (parent && NodeModule._resolveFilename(request, parent) === museNativePath) {
        return mockMuseModule;
      }
    } catch {}
    return prevLoad.call(this, request, parent, isMain);
  };
  let IsolatedVoiceCallModal;
  try {
    ({ VoiceCallModal: IsolatedVoiceCallModal } = require(voiceModalPath));
  } finally {
    NodeModule._load = prevLoad;
    if (origVoiceCache) require.cache[voiceModalPath] = origVoiceCache;
    else delete require.cache[voiceModalPath];
  }

  let callTree;
  await act(async () => {
    callTree = create(React.createElement(IsolatedVoiceCallModal, {
      visible: true,
      onClose: () => {},
      thread: { id: 'bot:muse-rec', kind: 'bot', botId: 'muse-rec', name: 'Muse Rec', preview: '', time: '', threadModel: '', sessionId: 'sess-rec', typing: false },
      bot: {
        id: 'muse-rec',
        name: 'Muse Rec',
        shape: 'cercle',
        color: '#2563eb',
        avatarStyle: 'muse-live',
        role: 'Muse',
        session: 's-rec',
        nativeBinding: { id: 'muse-rec', provider: 'muse', accountId: 'acc-rec', agentId: 'sess-rec', sessionId: 'sess-rec', name: 'Muse Rec' },
      },
      messages: [],
      onSend: () => {},
      onStop: () => {},
    }), { createNodeMock: harness.createNodeMock });
  });
  try {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 60)); });
    assert.equal(starts, 1);
    assert.ok(listener);
    await act(async () => { listener({ type: 'state', state: 'connected' }); });
    const textsOnConnected = callTree.root.findAllByType('Text').map(node => String(node.props.children ?? ''));
    assert.ok(textsOnConnected.includes(t('通话已接通')), 'VoiceCallModal should flash connected confirmation alert when call connects');
    assert.equal(textsOnConnected.some(txt => txt.includes('官方原声')), false, 'VoiceCallModal must remove 官方原声 phrasing');

    await act(async () => { listener({ type: 'state', state: 'ended' }); });
    const textsDuringReconnect = callTree.root.findAllByType('Text').map(node => String(node.props.children ?? ''));
    assert.ok(textsDuringReconnect.includes(t('网络波动，正在自动重连 Muse…')));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 750)); });
    assert.equal(starts, 2, 'VoiceCallModal must automatically trigger 1 seamless reconnect after a mid-call drop');
  } finally {
    if (callTree) await act(async () => callTree.unmount());
  }
});

test('Call sound-effect gating and Muse chat history merge/idle reply sync into ChatScreen', async () => {
  const { mergeNativeHistoryMessages } = require('../src/museEvents.ts');
  const { loadMuseThreadHistory } = require('../src/providers/museProvider.ts');
  const { museNative } = require('../src/museNative.ts');

  // 1. ChatScreen suppresses UI receive/send chimes during an active call and syncs history on focus
  const chatSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'ChatScreen.tsx'), 'utf8');
  assert.match(chatSrc, /if \(prevTypingRef\.current && !typingNow && focused && !activeCall\)/);
  assert.match(chatSrc, /if \(!activeCall\) playSendFeedback\(\);/);
  assert.match(chatSrc, /if \(focused && thread\?\.kind === 'bot' && \(nativeHistoryProvider === 'muse' \|\| nativeHistoryProvider === 'cue'\)/);

  // 2a. mergeNativeHistoryMessages must NOT drop a new reply after an unsynced user turn just because an older reply had a matching prefix
  const newTurnPreserved = mergeNativeHistoryMessages(
    [
      { id: 'muse-history:u0', from: 'user', text: '第一次问题', createdAt: 1000 },
      { id: 'muse-history:a0', from: 'muse-1', text: '好的，我来帮你整理今天的工作安排', createdAt: 1200 },
    ],
    [
      { id: 'u-local-new', from: 'user', text: '第二次问题', createdAt: 2000 },
      { id: 'a-local-new', from: 'muse-1', text: '好的', createdAt: 2200 },
    ],
    'muse-history:',
  );
  assert.deepEqual(
    newTurnPreserved.map(m => `${m.id}:${m.text}`),
    [
      'muse-history:u0:第一次问题',
      'muse-history:a0:好的，我来帮你整理今天的工作安排',
      'u-local-new:第二次问题',
      'a-local-new:好的',
    ],
    'New unsynced live reply must not be swallowed by an older turn prefix in history',
  );

  // 2b. mergeNativeHistoryMessages must preserve trailing already-synced muse-history assistant replies if /chat/history lags on user turn
  const trailingSyncedPreserved = mergeNativeHistoryMessages(
    [
      { id: 'muse-history:u1', from: 'user', text: '帮我查一下', createdAt: 3000 },
    ],
    [
      { id: 'muse-history:u1', from: 'user', text: '帮我查一下', createdAt: 3000 },
      { id: 'muse-history:a1', from: 'muse-1', text: '这是查到的完整结果。', createdAt: 3500 },
    ],
    'muse-history:',
  );
  assert.deepEqual(
    trailingSyncedPreserved.map(m => `${m.id}:${m.text}`),
    [
      'muse-history:u1:帮我查一下',
      'muse-history:a1:这是查到的完整结果。',
    ],
    'Lagging cloud history snapshot must not wipe out an already-rendered trailing assistant reply',
  );

  // 3. loadMuseThreadHistory uses limit=120, tolerates role-only events, and deduplicates delta.message_done + message.assistant with same message_id
  let requestedHistoryPath = '';
  const historyBody = {
    chat_events: [
      { payload: { role: 'user', message_id: 'm-u1', content: '你好' }, ts_ms: 4000 },
      { event: 'delta.message_done', payload: { message_id: 'm-a1', content: '第一部分' }, ts_ms: 4100 },
      { event: 'message.assistant', payload: { role: 'assistant', message_id: 'm-a1', content: '第一部分补充完整回答' }, ts_ms: 4200 },
    ],
  };
  const loaded = await loadMuseThreadHistory(
    {
      museNative: {
        ...museNative,
        gatewayRequest: async (_acc, reqPath) => {
          requestedHistoryPath = reqPath;
          return { status: 200, body: JSON.stringify(historyBody) };
        },
      },
      ensureSubscription: async () => 'sub-1',
      reloadBindings: async () => {},
    },
    { id: 'bot:muse-sync', provider: 'muse', accountId: 'acc-sync', sessionId: 'sess-sync', name: 'Muse' },
  );
  assert.ok(loaded, 'history should load');
  assert.match(requestedHistoryPath, /limit=120/);
  assert.deepEqual(
    loaded.messages.map(m => `${m.id}:${m.from}:${m.text}`),
    [
      'muse-history:m-u1:user:你好',
      'muse-history:m-a1:bot:muse-sync:第一部分补充完整回答',
    ],
  );

  // 4. store.tsx immediately upserts idle Muse replies into messages, preserves thread preview in reloadNativeBindings, and avoids lazy session drop
  const storeSrc = readStoreFramework();
  assert.match(storeSrc, /const isIdleReplyEvent = name === 'delta\.message_done' \|\| name === 'message\.assistant'/);
  assert.match(storeSrc, /const generationMatches =\s*nativeHistoryGeneration\.current\[threadId\] === generation \|\|\s*\(isMuseLazySessionId\(expectedSessionId\) && currentBinding\?\.sessionId === museSessionId\)/);
  assert.match(storeSrc, /\(thread\.lastActivityAt \|\| \(messagesRef\.current\[thread\.id\]\?\.length \?\? 0\) > 0\)\s*\?\s*thread\.preview/);
});

test('Voice call SFX silencer + HermesCache 50-msg hot cache and recent-preserving cache cleanup', async () => {
  const musePod = fs.readFileSync(path.join(__dirname, '..', 'modules', 'hermes-muse', 'HermesMuse.podspec'), 'utf8');
  const museSwift = readMuseSwift();
  const museVoiceSrc = readSwiftFile('hermes-muse', 'MuseOfficialVoiceEngine.swift');
  const cueVoiceSrc = readSwiftFile('hermes-cue', 'CueOfficialVoiceEngine.swift');
  const coreSwift = readSwiftModule('hermes-core');
  assert.match(musePod, /'AudioToolbox'/);
  assert.equal(coreSwift.includes('AudioServicesPlaySystemSound(1113)'), false, 'HermesAudioSessionManager must not beep with system sound 1113');
  assert.equal(museVoiceSrc.includes('playConnectedChime()'), false, 'MuseOfficialVoiceEngine must not trigger connected chime beep');
  assert.equal(cueVoiceSrc.includes('playConnectedChime()'), false, 'CueOfficialVoiceEngine must not trigger connected chime beep');
  assert.match(museSwift, /function isStreamAudio\(/);
  assert.match(museSwift, /if \(!isStreamAudio\(this\)\)/);
  assert.match(museSwift, /function silenceSfxNode\(/);
  assert.match(museSwift, /createOscillator/);
  assert.match(museSwift, /createBufferSource/);
  assert.match(museSwift, /AsyncFunction\("getMediaCacheBytes"\)/);
  assert.match(museSwift, /AsyncFunction\("clearMediaCache"\)/);

  harness.savedFiles.clear();
  const {
    KEEP_RECENT_MESSAGES_ON_CLEAN,
    KEEP_RECENT_THREADS_ON_CLEAN,
    formatCacheSize,
    pruneLocalCacheKeepingRecent,
    readHermesSnapshot,
    trimCachedMessages,
    writeHermesSnapshot,
  } = require('../src/hermesCache.ts');

  assert.equal(formatCacheSize(512), '0 KB');
  assert.equal(formatCacheSize(2048), '2 KB');
  assert.equal(formatCacheSize(3 * 1024 * 1024), '3.0 MB');

  // Hot cache retains up to 50 messages per thread
  const fiftySix = Array.from({ length: 56 }, (_, idx) => ({ id: `m-${idx}`, from: 'user', text: `msg ${idx}` }));
  assert.equal(trimCachedMessages({ 'bot:1': fiftySix })['bot:1'].length, 50);

  // Seed 10 threads with 25 messages each; 1 older thread is pinned so it MUST be protected
  const threads = Array.from({ length: 10 }, (_, idx) => ({
    id: `bot:t-${idx}`,
    kind: 'bot',
    botId: `t-${idx}`,
    name: `Bot ${idx}`,
    preview: '',
    time: '',
    threadModel: '',
    lastActivityAt: idx === 0 ? 10 : 1000 + idx * 10,
  }));
  const seedMessages = {};
  for (const row of threads) {
    seedMessages[row.id] = Array.from({ length: 25 }, (_, i) => ({ id: `${row.id}:m-${i}`, from: 'user', text: `line ${i}` }));
  }
  await writeHermesSnapshot({
    hostUrl: 'https://host.ts.net',
    bots: [{ id: 't-0', name: 'Bot 0', shape: 'cercle', color: '#8b5cf6', role: 'Hermes', session: '' }],
    threads,
    messages: seedMessages,
    pinnedOrder: ['bot:t-0'],
    localPinned: { 'bot:t-0': true },
    chatPreferences: { 't-0': { notifications: true } },
  });

  const result = await pruneLocalCacheKeepingRecent(threads, ['bot:t-0'], { 'bot:t-0': true });
  assert.equal(result.keptThreadIds.length, KEEP_RECENT_THREADS_ON_CLEAN);
  assert.equal(result.keptThreadIds[0], 'bot:t-0', 'Pinned threads must be preserved first');
  assert.ok(!result.keptThreadIds.includes('bot:t-1') && !result.keptThreadIds.includes('bot:t-2'), 'Oldest unpinned threads must be pruned');

  const after = await readHermesSnapshot();
  assert.equal(after.hostUrl, 'https://host.ts.net');
  assert.deepEqual(after.pinnedOrder, ['bot:t-0']);
  assert.deepEqual(after.chatPreferences, { 't-0': { notifications: true } });
  assert.equal(after.messages['bot:t-0'].length, KEEP_RECENT_MESSAGES_ON_CLEAN);
  assert.equal(after.messages['bot:t-1'], undefined);
  assert.equal(after.messages['bot:t-2'], undefined);
  assert.equal(after.messages['bot:t-9'].length, KEEP_RECENT_MESSAGES_ON_CLEAN);

  const chatSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'ChatScreen.tsx'), 'utf8');
  assert.match(chatSrc, /testID="chat-failed-retry-btn"/);
  const voiceSrc2 = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'VoiceCallModal.tsx'), 'utf8');
  assert.match(voiceSrc2, /statusPillSuccess/);
  const viewerSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'ComputerViewerScreen.tsx'), 'utf8');
  assert.match(viewerSrc, /网络波动，正在自动重连画面…/);
});

test('UI/UX detail polish: no duplicate create/retry buttons, full pinned names, voice expandNonce, keyboard-avoiding viewer, avatar cache clear', async () => {
  const accountsSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'NativeAccountsScreen.tsx'), 'utf8');
  assert.match(accountsSrc, /\) : !canOpenBot && canCreateBot \? \(/, 'Bound accounts must not show a duplicate create-bot button');

  const chatSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'ChatScreen.tsx'), 'utf8');
  assert.match(chatSrc, /!thread\?\.typing && index < turns\.length - 1/, 'Latest failed bubble must not duplicate retry buttons');
  assert.match(chatSrc, /右上角工作台/, 'Muse empty-state guidance should point to top-right workspace');
  assert.doesNotMatch(chatSrc, /左上角菜单/, 'Stale top-left menu wording should be removed');
  assert.match(chatSrc, /expandNonce=\{voiceExpandNonce\}/, 'ChatScreen must pass voiceExpandNonce to VoiceCallModal');

  const convSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'ConversationsScreen.tsx'), 'utf8');
  assert.doesNotMatch(convSrc, /thread\.name\.split\(' '\)\[0\]/, 'Pinned bots should keep their full distinguishable names');

  const viewerSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'ComputerViewerScreen.tsx'), 'utf8');
  assert.match(viewerSrc, /return \(\s*<KeyboardAvoidingView/, 'ComputerViewerScreen should wrap root view in KeyboardAvoidingView');

  const liveAvatarSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'MuseLiveAvatar.tsx'), 'utf8');
  assert.match(liveAvatarSrc, /export function clearMuseAvatarMemoryCache/);
  const settingsSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'SettingsScreen.tsx'), 'utf8');
  assert.match(settingsSrc, /clearMuseAvatarMemoryCache\(\)/);

  const botSheetSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'BotSheet.tsx'), 'utf8');
  assert.match(botSheetSrc, /avatarStyle === 'muse-live'[\s\S]*?<BotAvatar/);

  const voiceSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'VoiceCallModal.tsx'), 'utf8');
  assert.match(voiceSrc, /insets\.top \+ 66/, 'Minimized call bar should clear the 64px chat header');

  const { VoiceCallModal } = require('../src/components/VoiceCallModal.tsx');
  const { museNative } = require('../src/museNative.ts');
  const prevStopOfficial = museNative.stopOfficialVoiceCall;
  museNative.stopOfficialVoiceCall = async () => {};

  const baseProps = {
    visible: true,
    expandNonce: 0,
    onClose: () => {},
    thread: { id: 'bot:muse-expand', kind: 'bot', botId: 'muse-expand', name: 'Muse Expand', preview: '', time: '', threadModel: '', sessionId: 'sess-expand', typing: false },
    bot: {
      id: 'muse-expand',
      name: 'Muse Expand',
      shape: 'cercle',
      color: '#2563eb',
      avatarStyle: 'muse-live',
      role: 'Muse',
      session: 's-expand',
      nativeBinding: { id: 'muse-expand', provider: 'muse', accountId: 'acc-expand', agentId: 'sess-expand', sessionId: 'sess-expand', name: 'Muse Expand' },
    },
    messages: [],
    onSend: () => {},
    onStop: () => {},
  };

  let tree;
  await act(async () => {
    tree = create(React.createElement(VoiceCallModal, baseProps), { createNodeMock: harness.createNodeMock });
  });
  try {
    await act(async () => { tree.root.findByProps({ testID: 'voice-minimize-btn' }).props.onPress(); });
    assert.equal(tree.root.findAllByType('Modal').length, 0, 'Full-screen Modal should unmount when minimized');
    assert.ok(tree.root.findByProps({ testID: 'voice-minimized-bar' }));

    await act(async () => {
      tree.update(React.createElement(VoiceCallModal, { ...baseProps, expandNonce: 1 }));
    });
    assert.equal(tree.root.findByType('Modal').props.visible, true, 'Incrementing expandNonce must re-expand minimized VoiceCallModal');
    assert.equal(tree.root.findAllByProps({ testID: 'voice-minimized-bar' }).length, 0);
  } finally {
    museNative.stopOfficialVoiceCall = prevStopOfficial;
    if (tree) await act(async () => tree.unmount());
  }
});

test('Cue feature parity: LiveKit official voice call (zero local TTS), PhoneIcon parity, attachments, and CueWorkspaceSheet', async () => {
  // 1. Podspec, LiveKit UMD resource, and native Swift invariants
  const podspec = fs.readFileSync(path.join(__dirname, '..', 'modules', 'hermes-cue', 'HermesCue.podspec'), 'utf8');
  assert.match(podspec, /'AudioToolbox'/);
  assert.match(podspec, /'AVFoundation'/);
  assert.match(podspec, /HermesCueResources/);

  const lkResource = path.join(__dirname, '..', 'modules', 'hermes-cue', 'Resources', 'livekit-client.umd.min.js');
  assert.ok(fs.existsSync(lkResource), 'livekit-client.umd.min.js must be bundled in HermesCue/Resources');
  assert.ok(fs.readFileSync(lkResource, 'utf8').includes('LivekitClient'), 'Bundled LiveKit UMD must define LivekitClient');

  const cueEngineSwift = readCueSwift();
  const cueModuleSwift = readCueSwift();
  assert.doesNotMatch(cueEngineSwift, /try!/, 'CueOfficialVoiceEngine must not use try!');
  assert.doesNotMatch(cueEngineSwift, /URL\(string:[^\n]*\)!|URLComponents\(string:[^\n]*\)!|URLSession\.shared/);
  assert.match(cueEngineSwift, /"type":"answered"[\s\S]*?topic:\s*'cue\.call'/);
  assert.match(cueModuleSwift, /\/api\/chat\/voiceCall\/start/);
  assert.match(cueModuleSwift, /\/api\/chat\/voiceCall\/end/);
  assert.match(cueModuleSwift, /AsyncFunction\("uploadPresignedFile"\)/);
  assert.match(cueModuleSwift, /AsyncFunction\("sendMessageWithAttachments"\)/);

  // 2. cueNative.ts RPC parsers & presigned attachment upload flow
  const {
    cueNative,
    listCueSessionFiles,
    listCueSchedules,
    listCueSkills,
    listCueConnectors,
    listCueAgentVoices,
    prepareCueAttachment,
  } = require('../src/cueNative.ts');

  const mockReq = async (_acc, reqPath, method, body) => {
    if (reqPath.startsWith('/api/chat/getSessionFilesV2')) {
      return { status: 200, body: JSON.stringify({ files: [{ fileId: 'f1', filename: 'report.png', fileUrl: 'https://cdn.cue.im/report.png', contentType: 'image/png', fileSize: 2048 }] }) };
    }
    if (reqPath === '/session.v1.SessionService/ListScheduledTasks') {
      return { status: 200, body: JSON.stringify({ tasks: [{ uid: 'sch-1', title: 'Daily Cue Digest', status: 'active', scheduleDisplay: '09:00' }] }) };
    }
    if (reqPath === '/skill.v1.SkillService/ListSkills') {
      return { status: 200, body: JSON.stringify({ skills: [{ id: 'sk-1', name: 'Deep Research', enabled: true }] }) };
    }
    if (reqPath === '/connectors.v1.ConnectorsService/ListConnectors') {
      return { status: 200, body: JSON.stringify({ connectors: [{ uid: 'con-1', name: 'GitHub', isEnabled: true }] }) };
    }
    if (reqPath === '/agents.v1.AgentsService/ListAgentVoices') {
      return { status: 200, body: JSON.stringify({ voices: [{ voiceId: 'v-aria', name: 'Aria' }] }) };
    }
    if (reqPath === '/agents.v1.AgentsService/GetAgentVoiceSettings') {
      return { status: 200, body: JSON.stringify({ defaults: { voiceId: 'v-aria' } }) };
    }
    if (reqPath === '/agents.v1.AgentsService/GetAgent') {
      return { status: 200, body: JSON.stringify({ agent: { voiceId: 'v-aria' } }) };
    }
    if (reqPath === '/api/chat/getPresignedUploadUrl') {
      return { status: 200, body: JSON.stringify({ uploadUrl: 'https://upload.cue.im/put-1', id: 'att-1' }) };
    }
    if (reqPath === '/api/chat/uploadComplete') {
      const parsed = JSON.parse(body || '{}');
      return { status: 200, body: JSON.stringify({ fileUrl: `https://files.cue.im/${parsed.id}/${parsed.filename}` }) };
    }
    return { status: 404, body: '{}' };
  };

  const files = await listCueSessionFiles('acc-cue', 'sess-1', mockReq);
  assert.equal(files.length, 1);
  assert.equal(files[0].isImage, true);
  const schedules = await listCueSchedules('acc-cue', mockReq);
  assert.deepEqual([schedules[0].id, schedules[0].source, schedules[0].state], ['sch-1', 'cue', 'scheduled']);
  const skills = await listCueSkills('acc-cue', mockReq);
  assert.deepEqual([skills[0].id, skills[0].enabled], ['sk-1', true]);
  const connectors = await listCueConnectors('acc-cue', mockReq);
  assert.deepEqual([connectors[0].uid, connectors[0].enabled], ['con-1', true]);
  const voicesRes = await listCueAgentVoices('acc-cue', 'agent-1', mockReq);
  assert.deepEqual([voicesRes.voices[0].id, voicesRes.activeVoiceId], ['v-aria', 'v-aria']);

  let uploadedPut = 0;
  const uploadedAtt = await prepareCueAttachment(
    'acc-cue',
    { kind: '照片', name: 'shot.png', size: '1.0 KB', uri: 'file:///tmp/shot.png', bytes: 1024, mimeType: 'image/png' },
    {
      requestFn: mockReq,
      uploadFn: async () => { uploadedPut += 1; return { status: 200, ok: true }; },
    },
  );
  assert.equal(uploadedPut, 1);
  assert.deepEqual([uploadedAtt.id, uploadedAtt.type, uploadedAtt.url], ['att-1', 'image', 'https://files.cue.im/att-1/shot.png']);

  // 3. Composer PhoneIcon parity for Cue bots
  const composerSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'Composer.tsx'), 'utf8');
  assert.match(composerSrc, /usePhoneIcon\s*=\s*isMuseDirect\s*\|\|\s*isCueDirect/);
  assert.doesNotMatch(composerSrc, /activeBot\?\.nativeBinding\?\.provider === 'cue'[\s\S]{0,80}nativeAttachmentUnsupported/);

  // 4. ChatScreen, store, AutomationsScreen, and ComputerViewer wiring
  const chatSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'ChatScreen.tsx'), 'utf8');
  assert.match(chatSrc, /testID="cue-drawer-btn"/);
  assert.match(chatSrc, /<CueWorkspaceSheet/);
  assert.match(chatSrc, /isCue=\{isCueBot\}/);
  const storeSrc = readStoreFramework();
  assert.match(storeSrc, /prepareCueAttachment/);
  assert.match(storeSrc, /listCueSchedules/);
  const viewerSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'ComputerViewerScreen.tsx'), 'utf8');
  assert.match(viewerSrc, /cue-wake-sandbox-pill/);

  // 5. Behavioral VoiceCallModal test for Cue bot (official voice only, never local Apple TTS)
  const { VoiceCallModal } = require('../src/components/VoiceCallModal.tsx');
  const speechMod = require('../src/speechDevice.ts');
  const prevSpeakCallReply = speechMod.speakCallReply;
  const prevStartCue = cueNative.startOfficialVoiceCall;
  const prevMuteCue = cueNative.setOfficialVoiceMuted;
  const prevSpeakerCue = cueNative.setOfficialVoiceSpeaker;
  const prevStopCue = cueNative.stopOfficialVoiceCall;

  let localTtsCalls = 0;
  let cueStarted = 0;
  let cueMutedVal = null;
  let cueSpeakerVal = null;
  let cueStopped = 0;
  speechMod.speakCallReply = () => { localTtsCalls += 1; };
  cueNative.startOfficialVoiceCall = async () => { cueStarted += 1; };
  cueNative.setOfficialVoiceMuted = async m => { cueMutedVal = m; };
  cueNative.setOfficialVoiceSpeaker = async s => { cueSpeakerVal = s; };
  cueNative.stopOfficialVoiceCall = async () => { cueStopped += 1; };

  let cueCallTree;
  await act(async () => {
    cueCallTree = create(React.createElement(VoiceCallModal, {
      visible: true,
      onClose: () => {},
      thread: { id: 'bot:cue-voice', kind: 'bot', botId: 'cue-voice', name: 'Cue Voice', preview: '', time: '', threadModel: '', sessionId: 'cue-sess-1', typing: false },
      bot: {
        id: 'cue-voice',
        name: 'Cue Voice',
        shape: 'cercle',
        color: '#8b5cf6',
        role: 'Cue',
        session: 'cue-sess-1',
        nativeBinding: { id: 'cue-voice', provider: 'cue', accountId: 'acc-cue-1', agentId: 'agent-1', sessionId: 'cue-sess-1', name: 'Cue Voice' },
      },
      messages: [],
      onSend: () => {},
      onStop: () => {},
    }), { createNodeMock: harness.createNodeMock });
  });
  try {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 40)); });
    assert.equal(cueStarted, 1, 'VoiceCallModal must start Cue LiveKit call automatically');
    assert.equal(localTtsCalls, 0, 'Cue voice call must never invoke local Apple TTS');

    await act(async () => { cueCallTree.root.findByProps({ accessibilityLabel: t('静音') }).props.onPress(); });
    assert.equal(cueMutedVal, true);

    await act(async () => { cueCallTree.root.findByProps({ testID: 'voice-toggle-speaker' }).props.onPress(); });
    assert.equal(cueSpeakerVal, false);

    await act(async () => { cueCallTree.root.findByProps({ testID: 'voice-hangup-btn' }).props.onPress(); });
    assert.ok(cueStopped >= 1, 'Hanging up Cue call must invoke stopOfficialVoiceCall');
  } finally {
    speechMod.speakCallReply = prevSpeakCallReply;
    cueNative.startOfficialVoiceCall = prevStartCue;
    cueNative.setOfficialVoiceMuted = prevMuteCue;
    cueNative.setOfficialVoiceSpeaker = prevSpeakerCue;
    cueNative.stopOfficialVoiceCall = prevStopCue;
    if (cueCallTree) await act(async () => cueCallTree.unmount());
  }

  // 6. CueWorkspaceSheet mounts and switches tabs cleanly
  const { CueWorkspaceSheet } = require('../src/components/CueWorkspaceSheet.tsx');
  const prevCueReq = cueNative.request;
  cueNative.request = mockReq;
  let wsTree;
  await act(async () => {
    wsTree = create(React.createElement(CueWorkspaceSheet, {
      visible: true,
      onClose: () => {},
      thread: { id: 'bot:cue-ws', kind: 'bot', botId: 'cue-ws', name: 'Cue WS', preview: '', time: '', threadModel: '', sessionId: 'sess-1', typing: false },
      bot: {
        id: 'cue-ws',
        name: 'Cue WS',
        shape: 'cercle',
        color: '#2563eb',
        role: 'Cue',
        session: 'sess-1',
        nativeBinding: { id: 'cue-ws', provider: 'cue', accountId: 'acc-cue', agentId: 'agent-1', sessionId: 'sess-1', name: 'Cue WS', accountEmail: 'cue@example.com' },
      },
      onPreviewImage: () => {},
      onStartCall: () => {},
    }), { createNodeMock: harness.createNodeMock });
  });
  try {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 40)); });
    assert.ok(wsTree.root.findByProps({ testID: 'cue-workspace-sheet' }));
    await act(async () => { wsTree.root.findByProps({ testID: 'cue-ws-tab-more' }).props.onPress(); });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 40)); });
    assert.ok(wsTree.root.findByProps({ testID: 'cue-voice-chip-v-aria' }), 'CueWorkspaceSheet Voice tab should display official Cue voice options');
  } finally {
    cueNative.request = prevCueReq;
    if (wsTree) await act(async () => wsTree.unmount());
  }
});

test('Muse Connectors Noise RPCs & interactive UI + HAR wakeVm fix + Cue Credits/Knowledge/MCP/Triggers/Sandbox', async () => {
  const React = require('react');
  const { create, act } = require('react-test-renderer');
  const harness = require('./helpers/native-screen-harness.cjs');

  // 1. HermesMuseModule.swift HAR wakeVm fix & sentinel/authd/DELETE-body routing
  const museSwiftSrc = readMuseSwift();
  assert.match(museSwiftSrc, /guard let vmId, !vmId\.isEmpty else \{ return \}/, 'wakeVm must skip calling /api/hatch/vm/wake when vmId is nil or empty');
  assert.doesNotMatch(museSwiftSrc, /wakeVm\([^)]*vmId:\s*nil/, 'HermesMuseModule must never pass literal vmId: nil to wakeVm');
  assert.match(museSwiftSrc, /let omitBody = isBidirectional \|\| upperMethod == "GET" \|\| body\.isEmpty/, 'Noise tunnel must allow non-empty JSON body on DELETE /permissions/connectors/{id}');
  assert.match(museSwiftSrc, /hasPrefix\("\/custom_connectors"\)/, 'authd routing must cover /custom_connectors');

  // 2. Muse Connectors parsers & Noise RPC functions
  const museMod = require('../src/museNative.ts');
  const parsedHomepage = museMod.parseMuseConnectors({
    featured: [{ id: 'gmail', name: 'Gmail', state: 'connected', description: 'Google Mail' }],
    categories: [
      { id: 'prod', title: '效率提升', connectors: [
        { id: 'gmail', name: 'Gmail', state: 'connected' },
        { id: 'notion', name: 'Notion', state: 'disconnected', supports_multiple_accounts: true },
        { id: 'opentable', name: 'OpenTable', state: 'needs_reauth', needs_reauth: true, management_kind: 'policy_only' },
      ] },
    ],
  });
  assert.equal(parsedHomepage.length, 3);
  assert.equal(parsedHomepage[0].connected, true);
  assert.equal(parsedHomepage[0].category, '效率提升');
  assert.equal(parsedHomepage[1].connected, false);
  assert.equal(parsedHomepage[1].supportsMultipleAccounts, true);
  assert.equal(parsedHomepage[2].needsReauth, true);
  assert.equal(parsedHomepage[2].managementKind, 'policy_only');

  const parsedPerms = museMod.parseMuseConnectorPermissions({
    permissions: {
      sections: [{
        label: 'Actions',
        groups: [{ label: 'Read', methods: [{ key: 'restaurants.search', label: 'Search restaurants', mode: 'allow', mode_options: ['allow', 'ask', 'deny'] }] }],
      }],
    },
  });
  assert.equal(parsedPerms.sections[0].groups[0].methods[0].key, 'restaurants.search');
  assert.equal(parsedPerms.sections[0].groups[0].methods[0].mode, 'allow');

  const museCalls = [];
  const prevMuseGw = museMod.museNative.gatewayRequest;
  const prevMuseSvcGw = museMod.museNative.gatewayServiceRequest;
  const fakeMuseSvc = async (accountId, service, reqPath, method, body) => {
    museCalls.push({ accountId, service, reqPath, method, body });
    if (reqPath.startsWith('/connectors?')) {
      return { status: 200, body: JSON.stringify({ connectors: [
        { id: 'gmail', name: 'Gmail', state: 'connected', description: 'Read and send mail' },
        { id: 'github', name: 'GitHub', state: 'disconnected', description: 'Repositories & PRs' },
      ] }) };
    }
    if (reqPath.startsWith('/connectors/github/connect/info')) {
      return { status: 200, body: JSON.stringify({ action: { type: 'oauth', url: 'https://github.com/login/oauth/authorize' } }) };
    }
    if (reqPath === '/connectors/gmail/permissions') {
      return { status: 200, body: JSON.stringify({ permissions: { sections: [{ label: 'Gmail', groups: [{ label: 'Mail', methods: [{ key: 'mail.read', label: '读取邮件', mode: 'allow' }] }] }] } }) };
    }
    if (reqPath === '/permissions/connectors/gmail' && method === 'PATCH') {
      return { status: 200, body: JSON.stringify({ permissions: { sections: [{ label: 'Gmail', groups: [{ label: 'Mail', methods: [{ key: 'mail.read', label: '读取邮件', mode: 'ask' }] }] }] } }) };
    }
    if (reqPath === '/permissions/connectors/gmail' && method === 'DELETE') {
      return { status: 200, body: JSON.stringify({ permissions: { sections: [] } }) };
    }
    if (reqPath === '/api_key_auth/callback' || reqPath === '/connectors/gmail/disconnect' || reqPath === '/consent_auth/callback') {
      return { status: 200, body: JSON.stringify({ ok: true, status: 'connected' }) };
    }
    if (reqPath === '/v1/credentials') {
      return { status: 200, body: JSON.stringify({ credentials: [{ name: 'Stripe Secret', domains: ['api.stripe.com'] }] }) };
    }
    return { status: 200, body: '{}' };
  };
  museMod.museNative.gatewayServiceRequest = fakeMuseSvc;
  museMod.museNative.gatewayRequest = async (acc, p, m, b) => fakeMuseSvc(acc, 'daemon', p, m, b);
  harness.setStore({ listNativeBotTargets: async () => [] });

  let museWsTree;
  try {
    const { MuseWorkspaceSheet } = require('../src/components/MuseWorkspaceSheet.tsx');
    await act(async () => {
      museWsTree = create(React.createElement(MuseWorkspaceSheet, {
        visible: true,
        onClose: () => {},
        initialTab: 'permissions',
        bot: {
          id: 'muse-conn-bot',
          name: 'Muse',
          shape: 'cercle',
          color: '#2563eb',
          role: 'Muse',
          session: 's1',
          nativeBinding: { id: 'muse-conn-bot', provider: 'muse', accountId: 'acc-muse-1', sessionId: 's1', name: 'Muse' },
        },
        messages: [],
        onOpenCloudComputer: () => {},
        onOpenCall: () => {},
        onOpenAutomations: () => {},
        onOpenFileSearch: () => {},
        onPreviewImage: () => {},
        onSendPrompt: () => {},
      }), { createNodeMock: harness.createNodeMock });
    });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
    assert.ok(museWsTree.root.findByProps({ testID: 'muse-connectors-panel' }));
    assert.ok(museWsTree.root.findByProps({ testID: 'muse-connector-search' }));
    assert.ok(museWsTree.root.findByProps({ testID: 'muse-connector-perms-gmail' }));
    assert.ok(museWsTree.root.findByProps({ testID: 'muse-connector-connect-github' }));

    await act(async () => {
      await museWsTree.root.findByProps({ testID: 'muse-connector-perms-gmail' }).props.onPress();
    });
    assert.ok(museCalls.some(c => c.reqPath === '/connectors/gmail/permissions' && c.service === 'daemon'));

    const updatedPerm = await museMod.updateMuseConnectorPermission('acc-muse-1', 'gmail', 'mail.read', 'ask');
    assert.equal(updatedPerm.sections[0].groups[0].methods[0].mode, 'ask');
    assert.ok(museCalls.some(c => c.service === 'sentinel' && c.method === 'PATCH' && c.reqPath === '/permissions/connectors/gmail'));

    await museMod.resetMuseConnectorPermissions('acc-muse-1', 'gmail');
    assert.ok(museCalls.some(c => c.service === 'sentinel' && c.method === 'DELETE' && c.reqPath === '/permissions/connectors/gmail'));

    await museMod.connectMuseConnectorApiKey('acc-muse-1', 'notion', 'secret-token');
    assert.ok(museCalls.some(c => c.service === 'authd' && c.reqPath === '/api_key_auth/callback'));
  } finally {
    delete museMod.museNative.gatewayRequest;
    delete museMod.museNative.gatewayServiceRequest;
    if (museWsTree) await act(async () => museWsTree.unmount());
  }

  // 3. Cue desktop parity: Credits, Knowledge, Remote MCP, Triggers, Sandbox Status & Hard Restart
  const {
    cueNative,
    fetchCueCredits,
    getCueSandboxStatus,
    hardRestartCueSandbox,
    listCueKnowledge,
    createCueKnowledge,
    toggleCueKnowledge,
    deleteCueKnowledge,
    createCueRemoteMcpConnector,
    deleteCueConnector,
    listCueTriggers,
    toggleCueTrigger,
    deleteCueTrigger,
  } = require('../src/cueNative.ts');
  const cueCalls = [];
  const mockCueReq = async (accountId, reqPath, method, body) => {
    cueCalls.push({ accountId, reqPath, method, body });
    if (reqPath === '/user.v1.SubscriptionService/GetAgentsAvailableCredits') {
      return { status: 200, body: JSON.stringify({ limitCredits: 2000, usedCredits: 400, remainingCredits: 1600, canStartUsage: true }) };
    }
    if (reqPath.startsWith('/api/chat/getSandboxStatus')) {
      return { status: 200, body: JSON.stringify({ status: 'running', sandboxId: 'sb-123', running: true }) };
    }
    if (reqPath === '/knowledge.v1.KnowledgeService/ListKnowledge') {
      return { status: 200, body: JSON.stringify({ knowledge: [{ uid: 'k1', name: 'Style', content: 'Prefer concise TS', trigger: 'ts', enabled: true }] }) };
    }
    if (reqPath === '/knowledge.v1.KnowledgeService/CreateKnowledge') {
      return { status: 200, body: JSON.stringify({ knowledge: { uid: 'k2', name: 'Deploy', content: 'Check tests', enabled: true } }) };
    }
    if (reqPath === '/connectors.v1.ConnectorsService/CreateRemoteMCPConnector') {
      return { status: 200, body: JSON.stringify({ uid: 'mcp-1' }) };
    }
    if (reqPath === '/connectors.v1.ConnectorsService/ListConnectors') {
      return { status: 200, body: JSON.stringify({ connectors: [{ uid: 'mcp-1', name: 'GitHub MCP', isEnabled: true }] }) };
    }
    if (reqPath === '/triggers.v1.TriggersService/ListTriggers') {
      return { status: 200, body: JSON.stringify({ triggers: [{ uid: 'tr-1', configuration: { title: 'Daily Digest', mode: 'webhook' }, enabled: true, revision: 3 }] }) };
    }
    if (reqPath === '/api/chat/listScheduledTasks') {
      return { status: 200, body: '{}' };
    }
    if (reqPath.includes('ListScheduledTasks')) return { status: 200, body: '{"tasks":[]}' };
    if (reqPath.includes('ListSkills')) return { status: 200, body: '{"skills":[]}' };
    if (reqPath.includes('ListAgentVoices')) return { status: 200, body: '{"voices":[]}' };
    if (reqPath.startsWith('/api/chat/getSessionFilesV2')) return { status: 200, body: '{"files":[]}' };
    return { status: 200, body: '{}' };
  };

  const credits = await fetchCueCredits('acc-c1', mockCueReq);
  assert.equal(credits.remainingCredits, 1600);
  const sb = await getCueSandboxStatus('acc-c1', 'sess-1', mockCueReq);
  assert.equal(sb.running, true);
  assert.equal(sb.sandboxId, 'sb-123');
  await hardRestartCueSandbox('acc-c1', 'sb-123', mockCueReq);
  assert.ok(cueCalls.some(c => c.reqPath === '/api/chat/hardRestartUserLongSandbox' && JSON.parse(c.body).expectedSandboxId === 'sb-123'));

  const kList = await listCueKnowledge('acc-c1', 'sess-1', mockCueReq);
  assert.equal(kList[0].uid, 'k1');
  const kCreated = await createCueKnowledge('acc-c1', { name: 'Deploy', content: 'Check tests' }, mockCueReq);
  assert.equal(kCreated.uid, 'k2');
  await toggleCueKnowledge('acc-c1', 'k1', false, mockCueReq);
  await deleteCueKnowledge('acc-c1', 'k1', mockCueReq);

  const createdMcp = await createCueRemoteMcpConnector('acc-c1', { name: 'GitHub MCP', serverUrl: 'https://mcp.example.com', transport: 'sse' }, mockCueReq);
  assert.equal(createdMcp.uid, 'mcp-1');
  assert.ok(cueCalls.some(c => c.reqPath === '/connectors.v1.ConnectorsService/CreateRemoteMCPConnector' && JSON.parse(c.body).transportType === 3));
  await deleteCueConnector('acc-c1', 'mcp-1', false, mockCueReq);
  await deleteCueConnector('acc-c1', 'builtin-1', true, mockCueReq);
  assert.ok(cueCalls.some(c => c.reqPath === '/connectors.v1.ConnectorsService/DeleteConnector'));
  assert.ok(cueCalls.some(c => c.reqPath === '/connectors.v1.ConnectorsService/UninstallConnector'));

  const trList = await listCueTriggers('acc-c1', mockCueReq);
  assert.equal(trList[0].title, 'Daily Digest');
  await toggleCueTrigger('acc-c1', 'tr-1', 3, false, mockCueReq);
  await deleteCueTrigger('acc-c1', 'tr-1', 4, mockCueReq);
  assert.ok(cueCalls.some(c => c.reqPath === '/triggers.v1.TriggersService/SetTriggerEnabled'));
  assert.ok(cueCalls.some(c => c.reqPath === '/triggers.v1.TriggersService/DeleteTrigger'));

  const { CueWorkspaceSheet } = require('../src/components/CueWorkspaceSheet.tsx');
  const prevCueRequest = cueNative.request;
  cueNative.request = mockCueReq;
  let cueWsTree;
  await act(async () => {
    cueWsTree = create(React.createElement(CueWorkspaceSheet, {
      visible: true,
      onClose: () => {},
      initialTab: 'memory',
      thread: { id: 'bot:cue-ws2', kind: 'bot', botId: 'cue-ws2', name: 'Cue WS', preview: '', time: '', threadModel: '', sessionId: 'sess-1', typing: false },
      bot: {
        id: 'cue-ws2',
        name: 'Cue WS',
        shape: 'cercle',
        color: '#2563eb',
        role: 'Cue',
        session: 'sess-1',
        nativeBinding: { id: 'cue-ws2', provider: 'cue', accountId: 'acc-c1', agentId: 'agent-1', sessionId: 'sess-1', name: 'Cue WS', accountEmail: 'cue@example.com' },
      },
      onPreviewImage: () => {},
      onStartCall: () => {},
    }), { createNodeMock: harness.createNodeMock });
  });
  try {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
    assert.ok(cueWsTree.root.findByProps({ testID: 'cue-ws-tab-memory' }));
    assert.ok(cueWsTree.root.findByProps({ testID: 'cue-knowledge-add-toggle' }));
    await act(async () => { cueWsTree.root.findByProps({ testID: 'cue-ws-tab-connectors' }).props.onPress(); });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 40)); });
    assert.ok(cueWsTree.root.findByProps({ testID: 'cue-mcp-add-toggle' }));
    await act(async () => { cueWsTree.root.findByProps({ testID: 'cue-ws-tab-tasks' }).props.onPress(); });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 40)); });
    assert.ok(cueWsTree.root.findByProps({ testID: 'cue-triggers-section' }));
    await act(async () => { cueWsTree.root.findByProps({ testID: 'cue-ws-tab-more' }).props.onPress(); });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 40)); });
    assert.ok(cueWsTree.root.findByProps({ testID: 'cue-ws-restart-sandbox-btn' }));
  } finally {
    cueNative.request = prevCueRequest;
    if (cueWsTree) await act(async () => cueWsTree.unmount());
  }
});

test('Voice call downlink audio route fix, didMoveToWindow avatar playback, global cross-screen persistence, and call UI polish', async () => {
  const museSwift = readMuseSwift();
  const cueSwift = readCueSwift();

  // 1. AVAudioSession must never pass .allowBluetoothA2DP with .voiceChat (-50 error); must use .mixWithOthers + deferred route re-assert
  assert.doesNotMatch(museSwift, /mode:\s*\.voiceChat[^;\n]*\.allowBluetoothA2DP/);
  assert.doesNotMatch(cueSwift, /mode:\s*\.voiceChat[^;\n]*\.allowBluetoothA2DP/);
  assert.match(museSwift, /func applyCategoryAndRoute/);
  assert.match(cueSwift, /func applyCategoryAndRoute/);
  assert.match(museSwift, /nanoseconds:\s*250_000_000/);
  assert.match(cueSwift, /nanoseconds:\s*250_000_000/);

  // 2. Muse WebRTC downlink <audio> / AudioContext / track playback resilience
  assert.match(museSwift, /pc\.addEventListener\('track'/);
  assert.match(museSwift, /ensureFallbackElForTrack/);
  assert.match(museSwift, /resumeAudioContexts/);
  assert.match(museSwift, /el\.playsInline\s*=\s*true/);
  assert.match(museSwift, /override func didMoveToWindow\(\)/);

  // 3. Global call persistence across screens via Store + VoiceCallOverlay + App.tsx
  const appSrc = fs.readFileSync(path.join(__dirname, '..', 'App.tsx'), 'utf8');
  const storeSrc = readStoreFramework();
  const chatSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'ChatScreen.tsx'), 'utf8');
  assert.match(appSrc, /<VoiceCallOverlay\s+navigation=\{navigation\}\s+ready=\{navigationReady\}/);
  assert.match(storeSrc, /const startVoiceCall = useCallback/);
  assert.match(storeSrc, /const endVoiceCall = useCallback/);
  assert.match(chatSrc, /if\s*\(startVoiceCall\)\s*\{\s*startVoiceCall\(threadId\)/);

  // Behavioral check: leaving ChatScreen while call is active does NOT hang up when VoiceCallOverlay owns VoiceCallModal
  const { VoiceCallOverlay } = require('../src/components/VoiceCallOverlay.tsx');
  const { museNative } = require('../src/museNative.ts');
  const prevStopOfficial = museNative.stopOfficialVoiceCall;
  let stopOfficialCount = 0;
  museNative.stopOfficialVoiceCall = async () => { stopOfficialCount += 1; };

  let activeCallState = { threadId: 'bot:muse-persist', expandNonce: 0 };
  const navCalls = [];
  const overlayNav = {
    isReady: () => true,
    navigate: (name, params) => navCalls.push({ name, params }),
  };
  const sharedBot = {
    id: 'muse-persist',
    name: 'Muse Persist',
    shape: 'cercle',
    color: '#2563eb',
    avatarStyle: 'muse-live',
    role: 'Muse',
    session: 's-persist',
    nativeBinding: { id: 'muse-persist', provider: 'muse', accountId: 'acc-p', agentId: 'sess-p', sessionId: 'sess-p', name: 'Muse Persist' },
  };
  const sharedThread = {
    id: 'bot:muse-persist',
    kind: 'bot',
    botId: 'muse-persist',
    name: 'Muse Persist',
    preview: '',
    time: '',
    threadModel: '',
    sessionId: 'sess-p',
    typing: false,
  };
  harness.setStore({
    activeCall: activeCallState,
    startVoiceCall: id => {
      activeCallState = activeCallState?.threadId === id
        ? { threadId: id, expandNonce: activeCallState.expandNonce + 1 }
        : { threadId: id, expandNonce: 0 };
    },
    endVoiceCall: () => {
      activeCallState = null;
    },
    bots: [sharedBot],
    threads: [sharedThread],
    messages: { 'bot:muse-persist': [] },
    botById: id => (id === 'muse-persist' ? sharedBot : undefined),
    threadById: id => (id === 'bot:muse-persist' ? sharedThread : undefined),
    loadNativeHistory: async () => {},
    send: () => {},
    stop: () => {},
  });

  let overlayTree;
  await act(async () => {
    overlayTree = create(React.createElement(VoiceCallOverlay, { navigation: overlayNav, ready: true }), { createNodeMock: harness.createNodeMock });
  });
  try {
    assert.ok(overlayTree.root.findByProps({ testID: 'voice-call-modal' }), 'Global VoiceCallOverlay should mount active call');
    // Tapping voice-open-chat-btn minimizes call and navigates to Chat without hanging up
    await act(async () => {
      overlayTree.root.findByProps({ testID: 'voice-open-chat-btn' }).props.onPress();
    });
    assert.equal(stopOfficialCount, 0, 'Navigating back to chat from call must keep call alive');
    assert.deepEqual(navCalls, [{ name: 'Chat', params: { threadId: 'bot:muse-persist' } }]);
    assert.ok(overlayTree.root.findByProps({ testID: 'voice-minimized-bar' }));
  } finally {
    museNative.stopOfficialVoiceCall = prevStopOfficial;
    if (overlayTree) await act(async () => overlayTree.unmount());
  }

  // 4. Unclipped avatar reaction & polished Call UI
  const voiceSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'VoiceCallModal.tsx'), 'utf8');
  assert.match(voiceSrc, /reactionKey=\{avatarReactionKey\}/);
  assert.match(voiceSrc, /const WAVE_HEIGHTS = \[10, 18, 25, 30, 25, 18, 10\]/);
  assert.match(voiceSrc, /styles\.captionCard/);
  assert.match(voiceSrc, /backgroundColor:\s*'#ef3340'/);
  assert.match(voiceSrc, /<HangUpIcon\s+size=\{28\}\s+color="#ffffff"/);
});

test('Muse account email prefix, live avatar force-refresh & redesign sync, and Swift opacity/resumption guards', async () => {
  const { nativeAccountHeadingInfo } = require('../src/nativeAccountIdentity.ts');
  const {
    MuseLiveAvatar,
    refreshMuseLiveAvatarAsset,
    looksLikeMuseAvatarRedesign,
    clearMuseAvatarMemoryCache,
  } = require('../src/components/MuseLiveAvatar.tsx');
  const { BotAvatar } = require('../src/components/BotAvatar.tsx');
  const { NativeAccountsScreen } = require('../src/screens/NativeAccountsScreen.tsx');
  const { MuseWorkspaceSheet } = require('../src/components/MuseWorkspaceSheet.tsx');
  const { museNative } = require('../src/museNative.ts');

  // 1. nativeAccountHeadingInfo extracts email prefix and fallback botName tag
  const withEmail = nativeAccountHeadingInfo({
    provider: 'muse',
    email: 'moon@gmail.com',
    displayName: 'Meta Muse',
    botName: 'Muse (moon)',
    domain: 'muse.ai',
  });
  assert.equal(withEmail.prefix, 'moon');
  assert.equal(withEmail.heading, 'moon');
  assert.equal(withEmail.subtitleEmail, 'moon@gmail.com');

  const withoutEmailButTagged = nativeAccountHeadingInfo({
    provider: 'muse',
    email: '',
    displayName: 'Meta Muse',
    botName: 'Muse (96)',
    domain: 'muse.ai',
  });
  assert.equal(withoutEmailButTagged.prefix, '96');
  assert.equal(withoutEmailButTagged.heading, '96');
  assert.equal(withoutEmailButTagged.subtitleEmail, 'muse.ai');

  const genericOnly = nativeAccountHeadingInfo({
    provider: 'muse',
    email: '',
    displayName: 'Meta Muse',
    botName: 'Meta Muse',
    domain: 'muse.ai',
  });
  assert.equal(genericOnly.prefix, '');
  assert.equal(genericOnly.heading, 'muse.ai');

  // 2. NativeAccountsScreen displays Muse email prefix heading & animated Muse bot row avatar
  harness.setStore({
    bots: [
      {
        id: 'muse-bot-moon',
        name: 'Muse (moon)',
        shape: 'cercle',
        color: '#2563eb',
        avatarStyle: 'muse-live',
        role: 'Muse',
        session: 'sess-moon',
        nativeBinding: {
          id: 'muse-bot-moon',
          provider: 'muse',
          accountId: 'acc-moon',
          agentId: 'sess-moon',
          sessionId: 'sess-moon',
          name: 'Muse (moon)',
          accountEmail: 'moon@gmail.com',
        },
      },
    ],
    threads: [{ id: 'bot:muse-bot-moon', kind: 'bot', botId: 'muse-bot-moon', name: 'Muse (moon)', preview: '', time: '', threadModel: '', sessionId: 'sess-moon' }],
    messages: { 'bot:muse-bot-moon': [] },
    connection: { status: 'connected', url: 'https://bridge.local', device: 'iPhone', model: '', provider: '' },
    prefs: { connected: true, host: 'https://bridge.local' },
    loadCodexStatus: async () => ({ enabled: false, state: 'stopped' }),
    loadCodexChats: async () => ({ projects: [], sections: [], threads: [] }),
    reloadNativeBindings: async () => {},
  });
  harness.savedPreferences.set('hermes.muse.accounts', JSON.stringify([
    {
      accountId: 'acc-moon',
      displayName: 'Meta Muse',
      email: 'moon@gmail.com',
      signedInAt: Date.now(),
      sessions: [{ id: 'sess-moon', title: 'Moon' }],
    },
  ]));
  harness.savedPreferences.set('hermes.cue.accounts', JSON.stringify([]));

  let accountsTree;
  await act(async () => {
    accountsTree = create(React.createElement(NativeAccountsScreen, {
      navigation: { navigate: () => {}, goBack: () => {}, setOptions: () => {}, addListener: () => () => {} },
      route: { key: 'na', name: 'NativeAccounts', params: undefined },
    }), { createNodeMock: harness.createNodeMock });
  });
  try {
    await act(async () => { await new Promise(r => setTimeout(r, 40)); });
    const headingNode = accountsTree.root.findByProps({ testID: 'native-account-heading-muse-acc-moon' });
    assert.equal(headingNode.props.children, 'moon', 'Account heading must prominently show Muse email prefix');
  } finally {
    harness.savedPreferences.delete('hermes.muse.accounts');
    harness.savedPreferences.delete('hermes.cue.accounts');
    if (accountsTree) await act(async () => accountsTree.unmount());
  }

  // 3. Reactive refreshMuseLiveAvatarAsset updates mounted MuseLiveAvatar immediately & forceRefresh=true bypasses cache
  clearMuseAvatarMemoryCache();
  const origResolve = museNative.resolveAccountAvatar;
  const resolveCalls = [];
  let version = 1;
  museNative.resolveAccountAvatar = async (accountId, forceRefresh) => {
    resolveCalls.push({ accountId, forceRefresh: Boolean(forceRefresh) });
    return {
      name: 'Muse',
      hasCustomAvatar: true,
      imageUri: `file:///tmp/muse-avatar-v${version}.webp`,
      videoUri: `file:///tmp/muse-avatar-v${version}.mp4`,
      updatedAt: version * 1000,
    };
  };

  let liveTree;
  try {
    await act(async () => {
      liveTree = create(React.createElement(MuseLiveAvatar, {
        accountId: 'acc-sync-test',
        size: 48,
        animated: true,
      }), { createNodeMock: harness.createNodeMock });
    });
    await act(async () => { await new Promise(r => setTimeout(r, 30)); });
    const imgBefore = liveTree.root.findByType('Image');
    assert.equal(imgBefore.props.source.uri, 'file:///tmp/muse-avatar-v1.webp');

    version = 2;
    await act(async () => {
      await refreshMuseLiveAvatarAsset('acc-sync-test');
    });
    const imgAfter = liveTree.root.findByType('Image');
    assert.equal(imgAfter.props.source.uri, 'file:///tmp/muse-avatar-v2.webp', 'Mounted MuseLiveAvatar must update immediately after refreshMuseLiveAvatarAsset');
    assert.equal(resolveCalls.at(-1).forceRefresh, true, 'refreshMuseLiveAvatarAsset must pass forceRefresh=true to native resolver');

    // Also verify size=24 Muse BotAvatar animates while size=24 Bloub stays still
    const { AvatarMotionProvider } = require('../src/components/AvatarMotion.tsx');
    const prevReduceMotion = harness.native.AccessibilityInfo.isReduceMotionEnabled;
    harness.native.AccessibilityInfo.isReduceMotionEnabled = async () => false;
    let smallMuse;
    let smallBloub;
    try {
      await act(async () => {
        smallMuse = create(
          React.createElement(AvatarMotionProvider, null, React.createElement(BotAvatar, {
            provider: 'muse',
            accountId: 'acc-sync-test',
            avatarStyle: 'muse-live',
            size: 24,
          })),
          { createNodeMock: harness.createNodeMock },
        );
        smallBloub = create(
          React.createElement(AvatarMotionProvider, null, React.createElement(BotAvatar, {
            shape: 'cercle',
            color: '#2563eb',
            size: 24,
          })),
          { createNodeMock: harness.createNodeMock },
        );
      });
      await act(async () => { await new Promise(r => setTimeout(r, 15)); });
      assert.ok(smallMuse.root.findByProps({ testID: 'muse-live-avatar-idle' }), '24pt Muse live avatar should animate by default');
      assert.ok(smallBloub.root.findByProps({ testID: 'avatar-still' }), '24pt Bloub avatar should remain still by default');
    } finally {
      harness.native.AccessibilityInfo.isReduceMotionEnabled = prevReduceMotion;
      if (smallMuse) await act(async () => smallMuse.unmount());
      if (smallBloub) await act(async () => smallBloub.unmount());
    }
  } finally {
    museNative.resolveAccountAvatar = origResolve;
    if (liveTree) await act(async () => liveTree.unmount());
  }

  // 4. looksLikeMuseAvatarRedesign detection & MuseWorkspaceSheet sync/redesign actions
  assert.equal(looksLikeMuseAvatarRedesign('请帮我重新设计一个新的 Muse 卡通形象'), true);
  assert.equal(looksLikeMuseAvatarRedesign('已更新 workspace/avatars/custom.webp'), true);
  assert.equal(looksLikeMuseAvatarRedesign('Please redesign your character avatar'), true);
  assert.equal(looksLikeMuseAvatarRedesign('今天天气怎么样？'), false);

  const promptsSent = [];
  let closedCount = 0;
  let sheetTree;
  await act(async () => {
    sheetTree = create(React.createElement(MuseWorkspaceSheet, {
      visible: true,
      initialTab: 'more',
      onClose: () => { closedCount += 1; },
      bot: {
        id: 'muse-ws-sync',
        name: 'Meta Muse',
        shape: 'cercle',
        color: '#2563eb',
        avatarStyle: 'muse-live',
        role: 'Muse',
        session: 's-ws',
        nativeBinding: { id: 'muse-ws-sync', provider: 'muse', accountId: 'acc-ws', agentId: 's-ws', sessionId: 's-ws', name: 'Meta Muse' },
      },
      messages: [],
      onSendPrompt: p => { promptsSent.push(p); },
      onPreviewImage: () => {},
      onStartCall: () => {},
    }), { createNodeMock: harness.createNodeMock });
  });
  try {
    await act(async () => { await new Promise(r => setTimeout(r, 30)); });
    assert.ok(sheetTree.root.findByProps({ testID: 'muse-sync-avatar-btn' }));
    const redesignBtn = sheetTree.root.findByProps({ testID: 'muse-redesign-avatar-btn' });
    await act(async () => {
      redesignBtn.props.onPress();
    });
    assert.equal(closedCount, 1);
    assert.equal(promptsSent.length, 1);
    assert.equal(looksLikeMuseAvatarRedesign(promptsSent[0]), true);
  } finally {
    if (sheetTree) await act(async () => sheetTree.unmount());
  }

  // 5. Swift MuseAvatarVideoView (AVAssetReader CGImage frame pool) & MuseModuleOperations cache-busting guards
  const swiftSrc = readMuseSwift();
  assert.match(swiftSrc, /MuseSharedAvatarPlayerPool/);
  assert.match(swiftSrc, /AVAssetReader/);
  assert.match(swiftSrc, /videoLayer\.opacity = 1/);
  assert.match(swiftSrc, /frameHandlers/);
  assert.equal(swiftSrc.includes('layer.opacity = 0'), false, 'videoLayer must keep opacity=1 so CoreAnimation never culls it');
  assert.equal(swiftSrc.includes('layer.isHidden = true'), false, 'videoLayer must use non-zero opacity rather than layer.isHidden = true');
  assert.match(swiftSrc, /didBecomeActiveNotification/);
  assert.match(swiftSrc, /loadTracks\(withMediaType:\s*\.video\)/);
  assert.match(swiftSrc, /autoreleasepool/);
  assert.match(swiftSrc, /var allowDefaultVideo: Bool = true/);
  assert.match(swiftSrc, /Prop\("allowDefaultVideo"\)/);
  assert.match(swiftSrc, /forceRefresh: Bool\?/);
  assert.equal(/\btry!/.test(swiftSrc), false, 'Swift must not contain try!');
});

test('Multi-account Muse avatar isolation across live updates, prop switches, mismatched payloads, and sign-out', async () => {
  const {
    MuseLiveAvatar,
    refreshMuseLiveAvatarAsset,
    clearMuseAvatarMemoryCache,
  } = require('../src/components/MuseLiveAvatar.tsx');
  const { MUSE_DEFAULT_AVATAR_POSTER_DATA_URI } = require('../src/museAvatarAsset.ts');
  const { museNative } = require('../src/museNative.ts');

  clearMuseAvatarMemoryCache();
  const origResolve = museNative.resolveAccountAvatar;
  let versionA = 1;
  let returnMismatchedForB = false;
  const resolveHistory = [];
  museNative.resolveAccountAvatar = async (accountId, forceRefresh) => {
    resolveHistory.push({ accountId, forceRefresh: Boolean(forceRefresh) });
    if (accountId === 'acc-A') {
      return {
        accountId: 'acc-A',
        resolved: true,
        hasCustomAvatar: true,
        imageUri: `file:///tmp/acc-A-v${versionA}.webp`,
        videoUri: `file:///tmp/acc-A-v${versionA}.mp4`,
        updatedAt: versionA * 1000,
      };
    }
    if (accountId === 'acc-B') {
      if (returnMismatchedForB) {
        return {
          accountId: 'acc-A',
          resolved: true,
          hasCustomAvatar: true,
          imageUri: 'file:///tmp/acc-A-contaminated.webp',
        };
      }
      return {
        accountId: 'acc-B',
        resolved: true,
        hasCustomAvatar: true,
        imageUri: 'file:///tmp/acc-B-v1.webp',
        videoUri: 'file:///tmp/acc-B-v1.mp4',
        updatedAt: 1000,
      };
    }
    return { accountId, resolved: true, hasCustomAvatar: false };
  };

  let treeA;
  let treeB;
  try {
    await act(async () => {
      treeA = create(React.createElement(MuseLiveAvatar, { accountId: 'acc-A', size: 42, animated: false }), { createNodeMock: harness.createNodeMock });
      treeB = create(React.createElement(MuseLiveAvatar, { accountId: 'acc-B', size: 42, animated: false }), { createNodeMock: harness.createNodeMock });
    });
    await act(async () => { await new Promise(r => setTimeout(r, 30)); });
    assert.equal(treeA.root.findByType('Image').props.source.uri, 'file:///tmp/acc-A-v1.webp');
    assert.equal(treeB.root.findByType('Image').props.source.uri, 'file:///tmp/acc-B-v1.webp');

    // 1. Refreshing acc-A updates ONLY acc-A without touching acc-B
    resolveHistory.length = 0;
    versionA = 2;
    await act(async () => {
      await refreshMuseLiveAvatarAsset('acc-A');
    });
    assert.equal(treeA.root.findByType('Image').props.source.uri, 'file:///tmp/acc-A-v2.webp');
    assert.equal(treeB.root.findByType('Image').props.source.uri, 'file:///tmp/acc-B-v1.webp', 'Updating acc-A must never change acc-B');
    assert.deepEqual(resolveHistory, [{ accountId: 'acc-A', forceRefresh: true }]);

    // 2. Clearing cache for acc-A resets ONLY acc-A; acc-B stays intact
    await act(async () => {
      clearMuseAvatarMemoryCache('acc-A');
    });
    assert.equal(treeA.root.findByType('Image').props.source.uri, MUSE_DEFAULT_AVATAR_POSTER_DATA_URI);
    assert.equal(treeB.root.findByType('Image').props.source.uri, 'file:///tmp/acc-B-v1.webp', 'Clearing acc-A must not clear acc-B');

    // 3. Re-rendering same MuseLiveAvatar component from acc-B (custom) to acc-C (default) never leaks acc-B's image onto acc-C
    await act(async () => {
      treeB.update(React.createElement(MuseLiveAvatar, { accountId: 'acc-C', size: 42, animated: false }));
    });
    assert.equal(treeB.root.findByType('Image').props.source.uri, MUSE_DEFAULT_AVATAR_POSTER_DATA_URI, 'Switching accountId must not show previous account custom avatar');
    await act(async () => { await new Promise(r => setTimeout(r, 20)); });
    assert.equal(treeB.root.findByType('Image').props.source.uri, MUSE_DEFAULT_AVATAR_POSTER_DATA_URI);

    // 4. Mismatched native response accountId is rejected instead of overwriting acc-B
    clearMuseAvatarMemoryCache();
    returnMismatchedForB = true;
    const mismatched = await refreshMuseLiveAvatarAsset('acc-B');
    assert.equal(mismatched.posterUri, MUSE_DEFAULT_AVATAR_POSTER_DATA_URI);
  } finally {
    museNative.resolveAccountAvatar = origResolve;
    clearMuseAvatarMemoryCache();
    if (treeA) await act(async () => treeA.unmount());
    if (treeB) await act(async () => treeB.unmount());
  }

  // 5. Swift per-account disk cache subdirectories, accountId binding, & signOut cleanup
  const swiftSrc = readMuseSwift();
  assert.match(swiftSrc, /static func accountAvatarCacheDirectory\(accountId: String\) -> URL\?/);
  assert.match(swiftSrc, /static func clearAccountAvatarCache\(accountId: String\)/);
  assert.match(swiftSrc, /"accountId": cleanId/);
  assert.match(swiftSrc, /"resolved": true/);
  assert.match(swiftSrc, /Self\.clearAccountAvatarCache\(accountId: accountId\)/);
  assert.equal(/\btry!/.test(swiftSrc), false, 'Swift must not contain try!');
});

test('Muse main session is sorted first and badged with 主 across MuseWorkspaceSheet and BotSheet', async () => {
  const { museSessions } = require('../src/museNative.ts');
  const { nativeAccountTargets } = require('../src/nativeAgents.ts');
  const { MuseWorkspaceSheet } = require('../src/components/MuseWorkspaceSheet.tsx');
  const { BotSheet } = require('../src/screens/BotSheet.tsx');

  // 1. museSessions & nativeAccountTargets mark main session isPrimary=true and sort it first
  const parsed = museSessions({
    ok: true,
    result: {
      sessions: [
        { session_id: 's-side', title: 'Side Topic', is_thread: true },
        { session_id: 's-main', title: 'Muse Main', is_thread: false },
      ],
    },
  });
  const sideParsed = parsed.find(item => item.id === 's-side');
  const mainParsed = parsed.find(item => item.id === 's-main');
  assert.equal(mainParsed.isPrimary, true);
  assert.notEqual(sideParsed.isPrimary, true);

  const targets = nativeAccountTargets('muse', {
    accountId: 'acc-main-badge',
    displayName: 'Meta Muse',
    sessions: parsed,
  });
  assert.equal(targets.length, 2);
  assert.equal(targets[0].id, 's-main', 'Primary Muse session must sort first');
  assert.equal(targets[0].isPrimary, true);
  assert.equal(targets[1].id, 's-side');
  assert.equal(targets[1].isPrimary, false);

  const museBot = {
    id: 'muse-main-badge-bot',
    name: 'Meta Muse',
    shape: 'cercle',
    color: '#2563eb',
    avatarStyle: 'muse-live',
    role: 'Muse',
    session: 's-main',
    nativeBinding: {
      id: 'muse-main-badge-bot',
      provider: 'muse',
      accountId: 'acc-main-badge',
      agentId: 's-main',
      sessionId: 's-main',
      name: 'Meta Muse',
    },
  };
  const museThread = {
    id: 'bot:muse-main-badge-bot',
    kind: 'bot',
    botId: 'muse-main-badge-bot',
    name: 'Meta Muse',
    preview: '',
    time: '',
    threadModel: '',
    sessionId: 's-main',
  };
  harness.setStore({
    bots: [museBot],
    threads: [museThread],
    messages: { 'bot:muse-main-badge-bot': [] },
    chatPreferences: {},
    modelOptions: {},
    modelPicks: {},
    connection: { status: 'connected', url: 'https://bridge.local', device: 'iPhone', model: '', provider: '' },
    botById: id => (id === museBot.id ? museBot : undefined),
    threadById: id => (id === museThread.id ? museThread : undefined),
    listNativeBotTargets: async () => [targets[1], targets[0]],
    refreshNativeBotTargets: async () => {},
    setNativeBotTarget: async () => {},
    createNativeBotSession: async () => ({ id: 's-new', sessionId: 's-new', title: 'New' }),
    deleteNativeBotSession: async () => {},
    updateBot: async () => {},
    removeBot: async () => {},
  });

  // 2. MuseWorkspaceSheet sessions tab renders 主 badge and pins main session first even if input list is unsorted
  let wsTree;
  await act(async () => {
    wsTree = create(React.createElement(MuseWorkspaceSheet, {
      visible: true,
      initialTab: 'sessions',
      onClose: () => {},
      bot: museBot,
      thread: museThread,
      messages: [],
      onSendPrompt: () => {},
      onPreviewImage: () => {},
      onStartCall: () => {},
    }), { createNodeMock: harness.createNodeMock });
  });
  try {
    await act(async () => { await new Promise(r => setTimeout(r, 40)); });
    const mainBadge = wsTree.root.findByProps({ testID: 'muse-session-primary-s-main' });
    assert.equal(mainBadge.findByType('Text').props.children, t('主'));
    assert.equal(wsTree.root.findAllByProps({ testID: 'muse-session-primary-s-side' }).length, 0);
    const wsSessionIds = wsTree.root
      .findAll(n => typeof n.props?.testID === 'string' && n.props.testID.startsWith('muse-session-row-'))
      .map(n => n.props.testID);
    assert.deepEqual(wsSessionIds, ['muse-session-row-s-main', 'muse-session-row-s-side'], 'MuseWorkspaceSheet must pin main session first');
  } finally {
    if (wsTree) await act(async () => wsTree.unmount());
  }

  // 3. BotSheet renders 主 badge and pins main session first in 账号会话 even if input list is unsorted
  let botSheetTree;
  await act(async () => {
    botSheetTree = create(React.createElement(BotSheet, {
      visible: true,
      onClose: () => {},
      botId: museBot.id,
      onOpen: () => {},
      onDeleted: () => {},
    }), { createNodeMock: harness.createNodeMock });
  });
  try {
    await act(async () => { await new Promise(r => setTimeout(r, 40)); });
    const botSheetBadge = botSheetTree.root.findByProps({ testID: 'botsheet-muse-primary-s-main' });
    assert.equal(botSheetBadge.findByType('Text').props.children, t('主'));
    assert.equal(botSheetTree.root.findAllByProps({ testID: 'botsheet-muse-primary-s-side' }).length, 0);
    const botSheetIds = botSheetTree.root
      .findAll(n => typeof n.props?.testID === 'string' && n.props.testID.startsWith('botsheet-target-'))
      .map(n => n.props.testID);
    assert.deepEqual(botSheetIds, ['botsheet-target-s-main', 'botsheet-target-s-side'], 'BotSheet 账号会话 must pin main session first');
  } finally {
    if (botSheetTree) await act(async () => botSheetTree.unmount());
  }

  // 4. Creating a new side session keeps primary session pinned at index 0 in storage
  const { createMuseBindingSession, readNativeAccountTargets } = require('../src/nativeAgents.ts');
  const { museNative } = require('../src/museNative.ts');
  const origGw = museNative.gatewayRequest;
  museNative.gatewayRequest = async () => ({ status: 200, body: JSON.stringify({ ok: true, result: { session_id: 's-new-side' } }) });
  harness.savedPreferences.set('hermes.native.agent-bindings', JSON.stringify([museBot.nativeBinding]));
  harness.savedPreferences.set('hermes.muse.accounts', JSON.stringify([
    {
      accountId: 'acc-main-badge',
      displayName: 'Meta Muse',
      sessions: parsed,
    },
  ]));
  try {
    await createMuseBindingSession(museBot.id);
    const updatedTargets = await readNativeAccountTargets('muse', 'acc-main-badge');
    assert.equal(updatedTargets[0].id, 's-main', 'Main session must stay pinned first after creating a new side session');
    assert.equal(updatedTargets[0].isPrimary, true);
    assert.ok(updatedTargets.some(item => item.id === 's-new-side' && !item.isPrimary));
  } finally {
    museNative.gatewayRequest = origGw;
    harness.savedPreferences.delete('hermes.native.agent-bindings');
    harness.savedPreferences.delete('hermes.muse.accounts');
  }
});

test('Muse VM discovery/lease guard, official voice recovery, shared animated player, and per-account avatar gallery/override', async () => {
  const swiftSrc = readMuseSwift();
  const chatSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'ChatScreen.tsx'), 'utf8');

  // 1. VM discovery & strict lease-vm guard
  assert.match(swiftSrc, /fetchSsrTrustedCookieBootstrap/);
  assert.match(swiftSrc, /deleteStaleVmCookies/);
  assert.match(swiftSrc, /sessionStatusNone/);
  assert.match(swiftSrc, /hatch_vm_auth_no_match/);
  assert.match(swiftSrc, /app_version=2/);
  assert.match(swiftSrc, /hermes\.muse\.known-vm\./);
  assert.match(swiftSrc, /consecutiveHandshakeRejections >= 2/);

  // 2. Official voice call cookie preservation, fetch hook, Blob handling & error button matching
  assert.match(swiftSrc, /detectVoiceErrorBanner/);
  assert.match(swiftSrc, /stale_vm_cookie/);
  assert.match(swiftSrc, /Blob/);
  assert.match(swiftSrc, /window\.fetch/);
  assert.match(swiftSrc, /onClearStaleVmCookies/);
  assert.match(swiftSrc, /Skipping stale Keychain VM cookie overwrite|hasLiveSession/);

  // 3. Shared AVAssetReader animated avatar frame pool + ChatScreen muse-live defaults
  assert.match(swiftSrc, /MuseSharedAvatarPlayerPool/);
  assert.match(swiftSrc, /frameHandlers/);
  assert.match(swiftSrc, /videoLayer\.opacity = 1/);
  assert.match(swiftSrc, /AVAssetReaderTrackOutput/);
  assert.match(swiftSrc, /kCVPixelFormatType_32BGRA/);
  assert.match(chatSrc, /isMuseBot \? 'muse-live' : undefined/);

  // 4. Avatar redesign detection + per-account gallery & override isolation
  assert.match(swiftSrc, /listAccountAvatars/);
  assert.match(swiftSrc, /setAccountAvatarOverride/);
  assert.match(swiftSrc, /startIdentitySubscriptionIfNeeded/);
  assert.match(swiftSrc, /parseAvatarAssetsManifest/);

  const {
    looksLikeMuseAvatarRedesign,
    selectMuseLiveAvatarStem,
    resolveMuseLiveAvatarAsset,
    clearMuseAvatarMemoryCache,
  } = require('../src/components/MuseLiveAvatar.tsx');
  const { museNative } = require('../src/museNative.ts');
  const { MuseWorkspaceSheet } = require('../src/components/MuseWorkspaceSheet.tsx');

  assert.equal(looksLikeMuseAvatarRedesign('帮我增加设计一个新头像'), true);

  clearMuseAvatarMemoryCache();
  const origResolve = museNative.resolveAccountAvatar;
  const origList = museNative.listAccountAvatars;
  const origOverride = museNative.setAccountAvatarOverride;
  const overrideCalls = [];

  museNative.resolveAccountAvatar = async (accountId) => ({
    accountId,
    resolved: true,
    hasCustomAvatar: true,
    activeAvatarId: accountId === 'acc-A' ? 'stem-a-default' : 'stem-b-default',
    imageUri: `file:///tmp/${accountId}-default.webp`,
    videoUri: `file:///tmp/${accountId}-default.mp4`,
  });
  museNative.listAccountAvatars = async (accountId) => ({
    accountId,
    activeAvatarId: 'stem-a-default',
    selectedAvatarStem: overrideCalls.findLast?.(c => c.accountId === accountId)?.stem || '',
    items: [
      { stem: 'stem-a-default', label: 'Default', imageUri: `file:///tmp/${accountId}-default.webp`, hasVideo: true, isActive: true, isSelected: true },
      { stem: 'stem-a-cyber', label: 'Cyber', imageUri: `file:///tmp/${accountId}-cyber.webp`, hasVideo: true, isActive: false, isSelected: false },
    ],
  });
  museNative.setAccountAvatarOverride = async (accountId, stem) => {
    overrideCalls.push({ accountId, stem });
    return {
      accountId,
      resolved: true,
      hasCustomAvatar: true,
      activeAvatarId: 'stem-a-default',
      selectedAvatarStem: stem,
      imageUri: `file:///tmp/${accountId}-${stem || 'default'}.webp`,
      videoUri: `file:///tmp/${accountId}-${stem || 'default'}.mp4`,
    };
  };

  try {
    const bBefore = await resolveMuseLiveAvatarAsset('acc-B');
    const aUpdated = await selectMuseLiveAvatarStem('acc-A', 'stem-a-cyber');
    const bAfter = await resolveMuseLiveAvatarAsset('acc-B');
    assert.equal(aUpdated.selectedAvatarStem, 'stem-a-cyber');
    assert.equal(aUpdated.videoUri, 'file:///tmp/acc-A-stem-a-cyber.mp4');
    assert.equal(bAfter.videoUri, bBefore.videoUri, 'Updating acc-A avatar override must not mutate acc-B');

    let sheetTree;
    await act(async () => {
      sheetTree = create(React.createElement(MuseWorkspaceSheet, {
        visible: true,
        onClose: () => {},
        initialTab: 'more',
        thread: { id: 't-muse-avatar', kind: 'bot', botId: 'b-muse-avatar', name: 'Muse', status: '', unread: 0 },
        bot: {
          id: 'b-muse-avatar',
          name: 'Muse',
          shape: 'cercle',
          color: '#2563eb',
          role: 'Muse',
          session: 's1',
          avatarStyle: 'muse-live',
          nativeBinding: { provider: 'muse', accountId: 'acc-A', agentId: 's1', sessionId: 's1' },
        },
        messages: [],
        onOpenViewer: () => {},
        onSelectThread: () => {},
        onSendPrompt: () => {},
      }), { createNodeMock: harness.createNodeMock });
    });
    try {
      await act(async () => { await new Promise(r => setTimeout(r, 40)); });
      assert.ok(sheetTree.root.findByProps({ testID: 'muse-avatar-gallery' }), 'MuseWorkspaceSheet More tab should render avatar gallery');
      const cyberBtn = sheetTree.root.findByProps({ testID: 'muse-avatar-option-stem-a-cyber' });
      await act(async () => { cyberBtn.props.onPress(); });
      await act(async () => { await new Promise(r => setTimeout(r, 20)); });
      assert.ok(overrideCalls.some(c => c.accountId === 'acc-A' && c.stem === 'stem-a-cyber'));
    } finally {
      if (sheetTree) await act(async () => sheetTree.unmount());
    }
  } finally {
    museNative.resolveAccountAvatar = origResolve;
    museNative.listAccountAvatars = origList;
    museNative.setAccountAvatarOverride = origOverride;
    clearMuseAvatarMemoryCache();
  }
});

test('Muse account email discovery, fullwidth/ASCII prefix fallback, WebView login email capture, and backfill in NativeAccountsScreen', async () => {
  const {
    nativeAccountHeadingInfo,
    nativeAccountEmail,
    pickPreferredAccountEmail,
  } = require('../src/nativeAccountIdentity.ts');
  const { discoverMuseAccountEmail, backfillMuseAccountEmail } = require('../src/nativeAgents.ts');
  const { museNative } = require('../src/museNative.ts');
  const { NativeAccountsScreen } = require('../src/screens/NativeAccountsScreen.tsx');
  const swiftSrc = readMuseSwift();

  // 1. nativeAccountHeadingInfo & email preference
  assert.equal(nativeAccountHeadingInfo({
    provider: 'muse',
    email: 'moon96@gmail.com',
    displayName: 'Meta Muse',
    domain: 'muse.ai',
  }).heading, 'moon96');
  assert.equal(nativeAccountHeadingInfo({
    provider: 'muse',
    email: '',
    displayName: 'Meta Muse',
    botName: 'Muse（moon）',
    domain: 'muse.ai',
  }).heading, 'moon');
  assert.equal(nativeAccountHeadingInfo({
    provider: 'muse',
    email: 'old@gmail.com',
    note: '主力号',
    displayName: 'Meta Muse',
    domain: 'muse.ai',
  }).heading, '主力号');
  assert.equal(nativeAccountHeadingInfo({
    provider: 'muse',
    note: 'vip@gmail.com',
    displayName: 'Meta Muse',
    domain: 'muse.ai',
  }).heading, 'vip');
  assert.equal(nativeAccountHeadingInfo({
    provider: 'muse',
    note: 'vip@gmail.com',
    displayName: 'Meta Muse',
    domain: 'muse.ai',
  }).subtitleEmail, 'vip@gmail.com');
  assert.equal(nativeAccountHeadingInfo({
    provider: 'muse',
    email: '',
    displayName: 'muse.ai',
    botName: 'Muse (96)',
    domain: 'muse.ai',
  }).heading, '96');
  assert.equal(
    pickPreferredAccountEmail(['agent-mailbox@muse.ai', 'owner.real@gmail.com']),
    'owner.real@gmail.com',
    'Personal email must take priority over @muse.ai agent mailbox',
  );
  assert.equal(
    nativeAccountEmail({ owners: [{ email: 'alice@gmail.com' }] }),
    'alice@gmail.com',
  );

  // 2. Swift WebView login_email capture never touches password inputs
  assert.match(swiftSrc, /login_email/);
  assert.match(swiftSrc, /t === 'password'/);

  // 3. discoverMuseAccountEmail queries real Muse email/foa endpoints and backfill persists + updates bindings
  const origReq = museNative.request;
  const origGwReq = museNative.gatewayRequest;
  const origSvcReq = museNative.gatewayServiceRequest;
  const calledPaths = [];
  museNative.gatewayServiceRequest = async (_acc, _svc, reqPath) => {
    calledPaths.push(reqPath);
    if (reqPath === '/api/email/owners') {
      return { status: 200, body: JSON.stringify({ owners: [{ owner_email: 'alice@gmail.com', owner_name: 'Alice' }] }) };
    }
    if (reqPath === '/api/email/mailbox') {
      return { status: 200, body: JSON.stringify({ address: 'muse-agent@muse.ai' }) };
    }
    return { status: 404, body: '{}' };
  };
  museNative.gatewayRequest = async (_acc, reqPath) => {
    calledPaths.push(reqPath);
    return { status: 404, body: '{}' };
  };
  museNative.request = async (_acc, reqPath) => {
    calledPaths.push(reqPath);
    return { status: 404, body: '{}' };
  };

  try {
    const discovered = await discoverMuseAccountEmail('muse-acc-discover');
    assert.equal(discovered.email, 'alice@gmail.com');
    assert.equal(discovered.displayName, 'Alice');
    assert.ok(calledPaths.includes('/api/email/owners'));
    assert.ok(calledPaths.includes('/api/email/owner-candidates'));
    assert.ok(calledPaths.includes('/api/foa/accounts'));

    harness.savedPreferences.set('hermes.muse.accounts', JSON.stringify([
      {
        accountId: 'muse-backfill-1',
        displayName: 'Muse',
        signedOut: false,
        sessions: [{ id: 's-1', title: 'Main', isPrimary: true }],
      },
      {
        accountId: 'muse-fw-2',
        displayName: 'Meta Muse',
        signedOut: false,
        sessions: [{ id: 's-2', title: 'Main', isPrimary: true }],
      },
    ]));
    harness.savedPreferences.set('hermes.native.agent-bindings', JSON.stringify([
      {
        id: 'native:muse:muse-backfill-1',
        provider: 'muse',
        accountId: 'muse-backfill-1',
        agentId: 's-1',
        sessionId: 's-1',
        name: 'Muse',
      },
      {
        id: 'native:muse:muse-fw-2',
        provider: 'muse',
        accountId: 'muse-fw-2',
        agentId: 's-2',
        sessionId: 's-2',
        name: 'Muse（moon）',
      },
    ]));

    // Disable owner resolution for muse-fw-2 to exercise fullwidth fallback simultaneously
    const origSvcImpl = museNative.gatewayServiceRequest;
    museNative.gatewayServiceRequest = async (acc, svc, reqPath) => {
      if (acc === 'muse-fw-2') return { status: 404, body: '{}' };
      return origSvcImpl(acc, svc, reqPath);
    };

    const backfilled = await backfillMuseAccountEmail('muse-backfill-1');
    assert.equal(backfilled, 'alice@gmail.com');

    harness.setStore({
      bots: [
        { id: 'native:muse:muse-backfill-1', name: 'Muse', shape: 'cercle', color: '#2563eb', role: 'Muse', session: 's-1', nativeBinding: { id: 'native:muse:muse-backfill-1', provider: 'muse', accountId: 'muse-backfill-1', agentId: 's-1', sessionId: 's-1', name: 'Muse', accountEmail: 'alice@gmail.com' } },
        { id: 'native:muse:muse-fw-2', name: 'Muse（moon）', shape: 'cercle', color: '#2563eb', role: 'Muse', session: 's-2', nativeBinding: { id: 'native:muse:muse-fw-2', provider: 'muse', accountId: 'muse-fw-2', agentId: 's-2', sessionId: 's-2', name: 'Muse（moon）' } },
      ],
      threads: [],
      messages: {},
      connection: { status: 'disconnected', url: '', device: 'iPhone', model: '', provider: '' },
      prefs: {},
      loadCodexStatus: async () => ({ enabled: false, state: 'stopped' }),
      loadCodexChats: async () => ({ projects: [], sections: [], threads: [] }),
      reloadNativeBindings: async () => {},
    });
    let tree;
    await act(async () => {
      tree = create(React.createElement(NativeAccountsScreen, {
        navigation: harness.navigation,
        route: { key: 'NativeAccounts', name: 'NativeAccounts' },
      }), { createNodeMock: harness.createNodeMock });
    });
    try {
      await act(async () => { await new Promise(r => setTimeout(r, 40)); });
      const h1 = tree.root.findByProps({ testID: 'native-account-heading-muse-muse-backfill-1' });
      const h2 = tree.root.findByProps({ testID: 'native-account-heading-muse-muse-fw-2' });
      assert.equal(h1.props.children, 'alice');
      assert.equal(h2.props.children, 'moon');

      const noteBtn = tree.root.findByProps({ testID: 'native-account-note-btn-muse-muse-fw-2' });
      await act(async () => { noteBtn.props.onPress(); });
      assert.ok(tree.root.findByProps({ testID: 'native-account-note-editor-muse-muse-fw-2' }));
      const noteInput = tree.root.findByProps({ testID: 'native-account-note-input-muse-muse-fw-2' });
      await act(async () => { noteInput.props.onChangeText('myboss@gmail.com'); });
      const noteSave = tree.root.findByProps({ testID: 'native-account-note-save-muse-muse-fw-2' });
      await act(async () => { noteSave.props.onPress(); });
      await act(async () => { await new Promise(r => setTimeout(r, 40)); });
      const h2After = tree.root.findByProps({ testID: 'native-account-heading-muse-muse-fw-2' });
      assert.equal(h2After.props.children, 'myboss');
      const storedMuseAccounts = JSON.parse(harness.savedPreferences.get('hermes.muse.accounts') || '[]');
      const updatedFw = storedMuseAccounts.find(row => row.accountId === 'muse-fw-2');
      assert.equal(updatedFw?.note, 'myboss@gmail.com');
      assert.equal(updatedFw?.email, 'myboss@gmail.com');
    } finally {
      if (tree) await act(async () => tree.unmount());
    }
  } finally {
    museNative.request = origReq;
    museNative.gatewayRequest = origGwReq;
    museNative.gatewayServiceRequest = origSvcReq;
      harness.savedPreferences.delete('hermes.muse.accounts');
    harness.savedPreferences.delete('hermes.native.agent-bindings');
  }
});

test('Responsiveness optimizations: native cookie/Keychain caches, store O(1) maps/prewarm, memoized MarkdownMessage, focus-gated drafts, and hermesCache', async () => {
  const museSwift = readMuseSwift();
  const cueSwift = readCueSwift();
  const storeSrc = readStoreFramework();
  const chatSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'ChatScreen.tsx'), 'utf8');
  const convSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'ConversationsScreen.tsx'), 'utf8');
  const mdSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'MarkdownMessage.tsx'), 'utf8');
  const nativeAgentsSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'nativeAgents.ts'), 'utf8');
  const accountsSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'NativeAccountsScreen.tsx'), 'utf8');

  // 1. Swift cookie & Keychain write deduplication caches in both Muse & Cue
  for (const [name, src] of [['hermes-muse', museSwift], ['hermes-cue', cueSwift]]) {
    assert.match(src, /var cookieCache:\s*\[String:\s*\(cookies:\s*\[HTTPCookie\],\s*fetchedAt:\s*Date\)\]/, `${name} must cache cookies briefly`);
    assert.match(src, /cookieSnapshotSignature\(/, `${name} must hash/signature cookie snapshots`);
    assert.match(src, /func invalidateCookieCache\(/, `${name} must invalidate cache on mutations`);
  }

  // 2. Store O(1) lookups, native channel pre-warming, and streaming snapshot debounce
  assert.match(storeSrc, /botsByIdMap\s*=\s*useMemo/);
  assert.match(storeSrc, /threadsByIdMap\s*=\s*useMemo/);
  assert.match(storeSrc, /if \(binding\?\.provider === 'muse' && binding\.accountId\)\s*\{\s*void ensureMuseSubscription\(binding\.accountId\)/);
  assert.match(storeSrc, /streamingNow \? 1800 : 450/);

  // 3. MarkdownMessage memoization, ChatScreen Prop/RAF stabilization, focus-gated drafts, and NativeAccountsScreen focus refresh
  assert.match(mdSrc, /export const MarkdownMessage = memo\(/);
  assert.match(mdSrc, /sameMarkdownUsers/);
  assert.match(chatSrc, /mentionUsers = useMemo/);
  assert.match(chatSrc, /groupMemberMap = useMemo/);
  assert.match(chatSrc, /threadByBotIdMap = useMemo/);
  assert.match(chatSrc, /handlePreviewImage = useCallback/);
  assert.match(chatSrc, /scrollRafRef/);
  assert.match(convSrc, /subscribeDrafts\(\(\) => setDraftsByThread\(getAllDrafts\(\)\)\);[\s\S]{0,200}return \(\) => \{\s*active = false;\s*unsubDrafts\(\);\s*\};\s*\}, \[focused\]\)/);
  assert.match(nativeAgentsSrc, /inFlightJsonReads = new Map/);
  assert.match(accountsSrc, /hasLoadedOnceRef/);

  // 4. hermesCache fast write path still preserves accurate disk reads across clear/overwrite
  const { readHermesSnapshot, writeHermesSnapshot, clearHermesHostSnapshot } = require('../src/hermesCache.ts');
  await clearHermesHostSnapshot();
  await writeHermesSnapshot({ hostUrl: 'https://fast.ts.net', pinnedOrder: ['bot:fast'] });
  const snap1 = await readHermesSnapshot();
  assert.equal(snap1.hostUrl, 'https://fast.ts.net');
  assert.deepEqual(snap1.pinnedOrder, ['bot:fast']);
  await clearHermesHostSnapshot();
  const snap2 = await readHermesSnapshot();
  assert.equal(snap2.hostUrl, '');
});

test('Muse option prompts clear permanently after send, VoiceCallModal UI uses silky SVG glow/ripples/staggered wave, and AVAssetReader animates Muse avatar', async () => {
  const { loadMuseThreadHistory } = require('../src/providers/museProvider.ts');
  const { useMusePrompts } = require('../src/store/useMusePrompts.ts');
  const { museWidgetCompletedId, museEventInteractivePrompts } = require('../src/museEvents.ts');
  const { VoiceCallModal } = require('../src/components/VoiceCallModal.tsx');
  const { museNative } = require('../src/museNative.ts');

  // 1. museEvents detects completed/selected option widgets across status & field variants
  assert.equal(
    museWidgetCompletedId({
      type: 'event',
      event: 'widget.state_updated',
      payload: { widget_id: 'w-done-1', state: { selectedValue: 'choose_a', completed: true } },
    }),
    'w-done-1',
  );
  assert.equal(
    museEventInteractivePrompts(
      {
        type: 'event',
        event: 'delta.presentation',
        payload: {
          session_id: 'sess-opt',
          widgets: [
            {
              widgetId: 'w-done-2',
              kind: 'option',
              state: { status: 'completed' },
              data: { title: 'Pick one', options: [{ label: 'A', value: 'A' }] },
            },
          ],
        },
      },
      'acc-opt',
    ).length,
    0,
  );

  // 2. loadMuseThreadHistory ignores options before message.user and completed widgets, keeping only trailing unanswered options
  const fakeHistory = {
    chat_events: [
      {
        event: 'delta.presentation',
        payload: {
          session_id: 'sess-opt',
          widgets: [{ widgetId: 'w-old', kind: 'option', data: { title: 'Old step', options: [{ label: 'Old', value: 'old' }] } }],
        },
      },
      { event: 'message.user', payload: { session_id: 'sess-opt', message_id: 'u1', content: 'old' } },
      {
        event: 'delta.presentation',
        payload: {
          session_id: 'sess-opt',
          widgets: [
            { widgetId: 'w-closed', kind: 'option', data: { title: 'Closed step', options: [{ label: 'Done', value: 'done' }] } },
            { widgetId: 'w-fresh', kind: 'option', data: { title: 'Next step', options: [{ label: 'Go', value: 'go' }] } },
          ],
        },
      },
      { event: 'widget.state_updated', payload: { widget_id: 'w-closed', state: { selectedValue: 'done' } } },
    ],
  };
  const loaded = await loadMuseThreadHistory(
    {
      museNative: {
        ...museNative,
        gatewayRequest: async () => ({ status: 200, body: JSON.stringify(fakeHistory) }),
      },
      ensureSubscription: async () => 'sub-1',
      reloadBindings: async () => {},
    },
    { id: 'bot:muse-opt', provider: 'muse', accountId: 'acc-opt', sessionId: 'sess-opt', name: 'Muse' },
  );
  assert.ok(loaded, 'history should load');
  assert.deepEqual(
    loaded.extractedPrompts.map(p => p.id),
    ['widget:w-fresh'],
    'only unanswered options widgets after the latest user turn should remain active',
  );

  // 3. useMusePrompts records dismissed IDs (preventing upsert resurrection) & dismissMuseOptionsForSession clears active session options
  let hookApi;
  function PromptHarness() {
    hookApi = useMusePrompts(async () => []);
    return null;
  }
  let hookTree;
  await act(async () => {
    hookTree = create(React.createElement(PromptHarness));
  });
  try {
    await act(async () => {
      hookApi.upsertMusePrompts('acc-opt', [
        { kind: 'options', id: 'widget:w-s1', accountId: 'acc-opt', sessionId: 'sess-1', title: 'S1', options: [{ label: '1', value: '1' }] },
        { kind: 'options', id: 'widget:w-s2', accountId: 'acc-opt', sessionId: 'sess-2', title: 'S2', options: [{ label: '2', value: '2' }] },
        { kind: 'approval', id: 'approval:a1', accountId: 'acc-opt', approvalId: 'a1', title: 'Approve', decisionOptions: ['allow_once', 'deny'] },
      ]);
    });
    assert.equal(hookApi.musePromptsForAccount('acc-opt').length, 3);
    await act(async () => {
      hookApi.dismissMuseOptionsForSession('acc-opt', 'sess-1');
    });
    assert.deepEqual(
      hookApi.musePromptsForAccount('acc-opt').map(p => p.id),
      ['widget:w-s2', 'approval:a1'],
      'dismissMuseOptionsForSession must remove options for sess-1 while keeping other sessions and approvals',
    );
    await act(async () => {
      hookApi.upsertMusePrompts('acc-opt', [
        { kind: 'options', id: 'widget:w-s1', accountId: 'acc-opt', sessionId: 'sess-1', title: 'S1', options: [{ label: '1', value: '1' }] },
      ]);
    });
    assert.equal(
      hookApi.musePromptsForAccount('acc-opt').some(p => p.id === 'widget:w-s1'),
      false,
      'dismissed widget ID must not resurrect on subsequent upserts',
    );
  } finally {
    if (hookTree) await act(async () => hookTree.unmount());
  }

  // 4. ChatScreen & MusePromptModal guard against option prompt resurrection
  const chatSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'ChatScreen.tsx'), 'utf8');
  const modalSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'MusePromptModal.tsx'), 'utf8');
  assert.match(chatSrc, /const isOptionsPrompt = openMusePrompt\?\.id === promptId && openMusePrompt\.kind === 'options'/);
  assert.match(chatSrc, /if \(!isOptionsPrompt\)/);
  assert.match(modalSrc, /onCompleted\(prompt\.id\);\s*onSendPrompt\?\.\(clean\);/);

  // 5. VoiceCallModal renders silky SVG RadialGradient backdrop, centered iOS header, ripple rings, surface="dark" Muse avatar & renders cleanly
  const voiceSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'VoiceCallModal.tsx'), 'utf8');
  assert.match(voiceSrc, /RadialGradient/);
  assert.match(voiceSrc, /surface="dark"/);
  assert.match(voiceSrc, /waveBands/);
  assert.match(voiceSrc, /ripple1Anim/);

  let callTree;
  try {
    await act(async () => {
      callTree = create(
        React.createElement(VoiceCallModal, {
          visible: true,
          onClose: () => {},
          onOpenChat: () => {},
          thread: { id: 'bot:muse-beauty', kind: 'bot', botId: 'muse-beauty', name: 'Muse (moon)', preview: '', time: '', threadModel: '', sessionId: 'sess-b1', typing: false },
          bot: { id: 'muse-beauty', name: 'Muse (moon)', shape: 'cercle', color: '#2563eb', role: 'Muse', session: 'sess-b1', avatarStyle: 'muse-live', nativeBinding: { id: 'muse-beauty', provider: 'muse', accountId: 'acc-b1', sessionId: 'sess-b1', name: 'Muse (moon)' } },
          messages: [],
          onSend: () => {},
          onStop: () => {},
        }),
        { createNodeMock: harness.createNodeMock },
      );
    });
    assert.ok(callTree.root.findByProps({ testID: 'voice-call-modal' }));
    assert.ok(callTree.root.findAllByType('RadialGradient').length >= 2, 'VoiceCallModal should render layered SVG radial glows');
    assert.ok(callTree.root.findByProps({ testID: 'voice-hangup-btn' }));
  } finally {
    if (callTree) await act(async () => callTree.unmount());
  }
});

test('Call sound-effect gating and Muse chat history merge/idle reply sync into ChatScreen', async () => {
  const { mergeNativeHistoryMessages } = require('../src/museEvents.ts');
  const { loadMuseThreadHistory } = require('../src/providers/museProvider.ts');
  const { museNative } = require('../src/museNative.ts');

  // 1. ChatScreen suppresses UI receive/send chimes during an active call and syncs history on focus
  const chatSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'ChatScreen.tsx'), 'utf8');
  assert.match(chatSrc, /if \(prevTypingRef\.current && !typingNow && focused && !activeCall\)/);
  assert.match(chatSrc, /if \(!activeCall\) playSendFeedback\(\);/);
  assert.match(chatSrc, /if \(focused && thread\?\.kind === 'bot' && \(nativeHistoryProvider === 'muse' \|\| nativeHistoryProvider === 'cue'\)/);

  // 2a. mergeNativeHistoryMessages must NOT drop a new reply after an unsynced user turn just because an older reply had a matching prefix
  const newTurnPreserved = mergeNativeHistoryMessages(
    [
      { id: 'muse-history:u0', from: 'user', text: '第一次问题', createdAt: 1000 },
      { id: 'muse-history:a0', from: 'muse-1', text: '好的，我来帮你整理今天的工作安排', createdAt: 1200 },
    ],
    [
      { id: 'u-local-new', from: 'user', text: '第二次问题', createdAt: 2000 },
      { id: 'a-local-new', from: 'muse-1', text: '好的', createdAt: 2200 },
    ],
    'muse-history:',
  );
  assert.deepEqual(
    newTurnPreserved.map(m => `${m.id}:${m.text}`),
    [
      'muse-history:u0:第一次问题',
      'muse-history:a0:好的，我来帮你整理今天的工作安排',
      'u-local-new:第二次问题',
      'a-local-new:好的',
    ],
    'New unsynced live reply must not be swallowed by an older turn prefix in history',
  );

  // 2b. mergeNativeHistoryMessages must preserve trailing already-synced muse-history assistant replies if /chat/history lags on user turn
  const trailingSyncedPreserved = mergeNativeHistoryMessages(
    [
      { id: 'muse-history:u1', from: 'user', text: '帮我查一下', createdAt: 3000 },
    ],
    [
      { id: 'muse-history:u1', from: 'user', text: '帮我查一下', createdAt: 3000 },
      { id: 'muse-history:a1', from: 'muse-1', text: '这是查到的完整结果。', createdAt: 3500 },
    ],
    'muse-history:',
  );
  assert.deepEqual(
    trailingSyncedPreserved.map(m => `${m.id}:${m.text}`),
    [
      'muse-history:u1:帮我查一下',
      'muse-history:a1:这是查到的完整结果。',
    ],
    'Lagging cloud history snapshot must not wipe out an already-rendered trailing assistant reply',
  );

  // 3. loadMuseThreadHistory uses limit=120, tolerates role-only events, and deduplicates delta.message_done + message.assistant with same message_id
  let requestedHistoryPath = '';
  const historyBody = {
    chat_events: [
      { payload: { role: 'user', message_id: 'm-u1', content: '你好' }, ts_ms: 4000 },
      { event: 'delta.message_done', payload: { message_id: 'm-a1', content: '第一部分' }, ts_ms: 4100 },
      { event: 'message.assistant', payload: { role: 'assistant', message_id: 'm-a1', content: '第一部分补充完整回答' }, ts_ms: 4200 },
    ],
  };
  const loaded = await loadMuseThreadHistory(
    {
      museNative: {
        ...museNative,
        gatewayRequest: async (_acc, reqPath) => {
          requestedHistoryPath = reqPath;
          return { status: 200, body: JSON.stringify(historyBody) };
        },
      },
      ensureSubscription: async () => 'sub-1',
      reloadBindings: async () => {},
    },
    { id: 'bot:muse-sync', provider: 'muse', accountId: 'acc-sync', sessionId: 'sess-sync', name: 'Muse' },
  );
  assert.ok(loaded, 'history should load');
  assert.match(requestedHistoryPath, /limit=120/);
  assert.deepEqual(
    loaded.messages.map(m => `${m.id}:${m.from}:${m.text}`),
    [
      'muse-history:m-u1:user:你好',
      'muse-history:m-a1:bot:muse-sync:第一部分补充完整回答',
    ],
  );

  // 4. store.tsx immediately upserts idle Muse replies into messages, preserves thread preview in reloadNativeBindings, and avoids lazy session drop
  const storeSrc = readStoreFramework();
  assert.match(storeSrc, /const isIdleReplyEvent = name === 'delta\.message_done' \|\| name === 'message\.assistant'/);
  assert.match(storeSrc, /const generationMatches =\s*nativeHistoryGeneration\.current\[threadId\] === generation \|\|\s*\(isMuseLazySessionId\(expectedSessionId\) && currentBinding\?\.sessionId === museSessionId\)/);
  assert.match(storeSrc, /\(thread\.lastActivityAt \|\| \(messagesRef\.current\[thread\.id\]\?\.length \?\? 0\) > 0\)\s*\?\s*thread\.preview/);
});

test('Cue & Muse official voice call reliability + earpiece routing + Muse reply latency fast-path', () => {
  const cueModuleSrc = readSwiftFile('hermes-cue', 'HermesCueModule.swift');
  const cueVoiceSrc = readSwiftFile('hermes-cue', 'CueOfficialVoiceEngine.swift');
  const coreAudioSrc = readSwiftFile('hermes-core', 'HermesAudioSessionManager.swift');
  const museModuleSrc = readSwiftFile('hermes-muse', 'HermesMuseModule.swift');
  const museOpsSrc = readSwiftFile('hermes-muse', 'MuseModuleOperations.swift');
  const museVoiceSrc = readSwiftFile('hermes-muse', 'MuseOfficialVoiceEngine.swift');
  const storeSrc = readStoreFramework();

  // 1. HermesCueModule resilient LiveKit credential extraction (nested data/result + snake_case)
  assert.match(cueModuleSrc, /pickString\(\["livekitUrl", "livekit_url", "wsUrl", "ws_url", "url"\]\)/);
  assert.match(cueModuleSrc, /pickString\(\["participantToken", "participant_token", "token", "accessToken", "access_token", "roomToken", "room_token"\]\)/);
  assert.match(cueModuleSrc, /pickString\(\["callId", "call_id", "id"\]\)/);

  // 2. CueOfficialVoiceEngine deadlock-free connect, multi-track lifecycle, grace period, and permission grant
  assert.match(cueVoiceSrc, /room\.startAudio/);
  assert.match(cueVoiceSrc, /enableMicWithRetry/);
  assert.match(cueVoiceSrc, /var attachedTracks = \{\}/);
  assert.match(cueVoiceSrc, /RoomEvent\.TrackUnsubscribed \|\| 'trackUnsubscribed'/);
  assert.match(cueVoiceSrc, /var disconnectGraceTimer = null/);
  assert.match(cueVoiceSrc, /window\.addEventListener\('error'/);
  assert.match(cueVoiceSrc, /window\.addEventListener\('unhandledrejection'/);
  assert.match(cueVoiceSrc, /host\.isEmpty \|\| host == "cue\.im"/);
  assert.match(cueVoiceSrc, /attachRemoteTrack\(pub\.track\)[\s\S]{0,200}completeAnswer\(\);/);

  // 3. Shared audio route earpiece toggle omits .defaultToSpeaker when loudspeaker is false
  assert.match(coreAudioSrc, /let options: AVAudioSession\.CategoryOptions = loudspeaker\s*\?\s*\[\.defaultToSpeaker, \.allowBluetooth, \.mixWithOthers\]\s*:\s*\[\.allowBluetooth, \.mixWithOthers\]/);

  // 4. Muse voice call non-blocking launch + srcObject hook + multi-PC guard + faster scanner
  assert.equal(museModuleSrc.includes('6_000_000_000'), false, 'Muse startOfficialVoiceCall must not sleep-block up to 6s before starting WKWebView');
  assert.match(museVoiceSrc, /getOwnPropertyDescriptor\(HTMLMediaElement\.prototype, 'srcObject'\)/);
  assert.match(museVoiceSrc, /function hasOtherLivePeer\(excludePc\)/);
  assert.match(museVoiceSrc, /bootTries >= 135/);

  // 5. Muse reply latency fast-path: cachedKnownVm token lookup before /api/session, 240s TTL, parallel subscription & tighter settle/backfill
  const fastPathIdx = museOpsSrc.search(/if !forceRefresh,\s+let cachedVm = cachedKnownVm\(for: accountId\)/);
  const step1Idx = museOpsSrc.indexOf('// Step 1 (Official live muse.ai control plane)');
  assert.ok(fastPathIdx > 0 && step1Idx > fastPathIdx, 'MuseModuleOperations must try cachedKnownVm fast-path before /api/session discovery');
  assert.match(museOpsSrc, /expiresAt: Date\(\)\.addingTimeInterval\(240\)/);
  assert.match(storeSrc, /else if \(nativeBot\.provider === 'muse' && nativeBot\.sessionId\)\s*\{\s*void ensureMuseSubscription\(nativeBot\.accountId\)\.catch\(\(\) => undefined\);/);
  assert.match(storeSrc, /const settleDelay = name === 'agent\.status' \? 180 : 650;/);

  // 6. MuseAvatarVideoView uses CGBitmapInfo for CGImage and UInt32 bitmapInfoRaw for CGContext
  const avatarViewSrc = readSwiftFile('hermes-muse', 'MuseAvatarVideoView.swift');
  assert.match(avatarViewSrc, /let cgBitmapInfo = CGBitmapInfo\(rawValue: bitmapInfoRaw\)/);
  assert.match(avatarViewSrc, /bitmapInfo: cgBitmapInfo,/);
  assert.match(avatarViewSrc, /bitmapInfo: bitmapInfoRaw/);
  assert.match(avatarViewSrc, /kCVPixelBufferPixelFormatTypeKey/);
  assert.equal(avatarViewSrc.includes('kCVPixelFormatTypeKey'), false, 'MuseAvatarVideoView must use kCVPixelBufferPixelFormatTypeKey');

  // 7. Build 66 audio route safety + Muse voice mic/caption enhancements + lagging timestamp-less history protection
  assert.match(coreAudioSrc, /public func reassertOutputRouteOnly\(/);
  assert.match(coreAudioSrc, /schedulePostConnectRouteReassert[\s\S]*?self\.reassertOutputRouteOnly\(\)/);
  assert.match(museVoiceSrc, /pc\.addTrack = function/);
  assert.match(museVoiceSrc, /function ensureWebMicUnmuted\(/);
  assert.match(museVoiceSrc, /function handleTextChannelMessage\(/);
  assert.match(museVoiceSrc, /function extractFirstUtf8String\(/);
  assert.match(museVoiceSrc, /captionObserverTimer = setInterval/);
  assert.match(museVoiceSrc, /Date\.now\(\) - lastCallClickAt > 1600/);

  const { mergeNativeHistoryMessages } = require('../src/museEvents.ts');
  const preservedTimestampLess = mergeNativeHistoryMessages(
    [
      { id: 'muse-history:u1', from: 'user', text: '旧问题' },
      { id: 'muse-history:a1', from: 'muse-1', text: '旧回复' },
    ],
    [
      { id: 'muse-history:u1', from: 'user', text: '旧问题' },
      { id: 'muse-history:a1', from: 'muse-1', text: '旧回复' },
      { id: 'muse-history:u2', from: 'user', text: '新问题' },
      { id: 'muse-history:a2', from: 'muse-1', text: '新问题的完整回复' },
    ],
    'muse-history:',
  );
  assert.deepEqual(
    preservedTimestampLess.map(m => `${m.id}:${m.text}`),
    [
      'muse-history:u1:旧问题',
      'muse-history:a1:旧回复',
      'muse-history:a2:新问题的完整回复',
    ],
    'Lagging cloud history without createdAt timestamps must preserve newer synced assistant replies',
  );

  // 8. Muse voice call pre-warming, background invalidation, in-page jitter redial, and multi-attempt fallback
  assert.match(museModuleSrc, /AsyncFunction\("prewarmOfficialVoiceCall"\)/);
  assert.match(museModuleSrc, /setProxyConfig[\s\S]*?invalidateWarmView\(\)/);
  assert.match(museModuleSrc, /commitStagedAccount[\s\S]*?invalidateWarmView\(accountId: accountId\)/);
  assert.match(museModuleSrc, /signOut[\s\S]*?invalidateWarmView\(accountId: accountId\)/);
  assert.match(museVoiceSrc, /func prewarm\(/);
  assert.match(museVoiceSrc, /func invalidateWarmView\(/);
  assert.match(museVoiceSrc, /__hermesMuseVoiceAutoStart/);
  assert.match(museVoiceSrc, /startDial:\s*function\(\)/);
  assert.match(museVoiceSrc, /function triggerInPageRedial\(reason\)/);
  assert.match(museVoiceSrc, /inPageRedialTimer/);
  assert.match(museVoiceSrc, /healthyStreakTimer/);
  assert.match(museVoiceSrc, /didEnterBackgroundNotification/);
  const prewarmStartIdx = museVoiceSrc.indexOf('func prewarm(');
  const prewarmEndIdx = museVoiceSrc.indexOf('func start(', prewarmStartIdx);
  assert.ok(prewarmStartIdx !== -1 && prewarmEndIdx > prewarmStartIdx);
  const prewarmBody = museVoiceSrc.slice(prewarmStartIdx, prewarmEndIdx);
  assert.equal(prewarmBody.includes('requestMicrophonePermission'), false, 'Muse voice prewarm must not prompt for microphone permission before user starts a call');
  assert.equal(prewarmBody.includes('audioController.activate'), false, 'Muse voice prewarm must not activate AVAudioSession before user starts a call');
  const museNativeSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'museNative.ts'), 'utf8');
  assert.match(museNativeSrc, /prewarmOfficialVoiceCall\?:/);
  const chatScreenSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'ChatScreen.tsx'), 'utf8');
  assert.doesNotMatch(chatScreenSrc, /prewarmOfficialVoiceCall/, 'ChatScreen must not auto-prewarm a hidden voice WKWebView on chat entry');
  assert.match(museVoiceSrc, /didReceiveMemoryWarningNotification/);
  const voiceModalSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'VoiceCallModal.tsx'), 'utf8');
  assert.match(voiceModalSrc, /case 'reconnecting':/);
  assert.match(voiceModalSrc, /officialAutoReconnectRef\.current >= 3/);
});

test('Muse persistent avatar snapshot survives cold restart and refreshes post-connect', async () => {
  const museModuleSrc = readSwiftFile('hermes-muse', 'HermesMuseModule.swift');
  const museOpsSrc = readSwiftFile('hermes-muse', 'MuseModuleOperations.swift');
  const storeSrc = readStoreFramework();

  assert.match(museModuleSrc, /AsyncFunction\("getCachedAccountAvatar"\)/);
  assert.match(museOpsSrc, /\.applicationSupportDirectory/);
  assert.match(museOpsSrc, /"resolved-avatar\.json"/);
  assert.match(museOpsSrc, /func saveAvatarSnapshot\(/);
  assert.match(museOpsSrc, /func loadCachedAvatarSnapshot\(/);
  assert.match(museOpsSrc, /private static func relativeAvatarFilename\(/);
  assert.match(museOpsSrc, /let expectedCustomMedia =/);
  assert.match(storeSrc, /museSubscriptionsRef\.current\.add\(subscriptionId\);\s*void resolveMuseLiveAvatarAsset\(accountId\)\.catch\(\(\) => undefined\);/);

  const {
    MuseLiveAvatar,
    resolveMuseLiveAvatarAsset,
    clearMuseAvatarMemoryCache,
  } = require('../src/components/MuseLiveAvatar.tsx');
  const { museNative } = require('../src/museNative.ts');

  const origGetCached = museNative.getCachedAccountAvatar;
  const origResolve = museNative.resolveAccountAvatar;
  clearMuseAvatarMemoryCache();

  let cloudOnline = false;
  museNative.getCachedAccountAvatar = async (accountId) => ({
    accountId,
    hasCustomAvatar: true,
    resolved: false,
    fromCache: true,
    imageUri: 'file:///tmp/muse-v1-disk.webp',
    videoUri: 'file:///tmp/muse-v1-disk.mp4',
    updatedAt: 1000,
  });
  museNative.resolveAccountAvatar = async (accountId) => {
    if (!cloudOnline) {
      return { accountId, hasCustomAvatar: false, resolved: false };
    }
    return {
      accountId,
      hasCustomAvatar: true,
      resolved: true,
      imageUri: 'file:///tmp/muse-v2-cloud.webp',
      videoUri: 'file:///tmp/muse-v2-cloud.mp4',
      updatedAt: 2000,
    };
  };

  let tree;
  try {
    await act(async () => {
      tree = create(React.createElement(MuseLiveAvatar, {
        accountId: 'acc-cold-reopen',
        size: 48,
        animated: true,
      }), { createNodeMock: harness.createNodeMock });
    });
    await act(async () => { await new Promise(r => setTimeout(r, 40)); });
    const imgCold = tree.root.findByType('Image');
    assert.equal(imgCold.props.source.uri, 'file:///tmp/muse-v1-disk.webp', 'Mounted MuseLiveAvatar must display cached latest avatar even when cold VM resolve fails');

    cloudOnline = true;
    await act(async () => {
      await resolveMuseLiveAvatarAsset('acc-cold-reopen');
    });
    const imgSynced = tree.root.findByType('Image');
    assert.equal(imgSynced.props.source.uri, 'file:///tmp/muse-v2-cloud.webp', 'MuseLiveAvatar must retry cloud resolution after VM wakes and update to the newest avatar');
  } finally {
    museNative.getCachedAccountAvatar = origGetCached;
    museNative.resolveAccountAvatar = origResolve;
    clearMuseAvatarMemoryCache();
    if (tree) await act(async () => tree.unmount());
  }
});

test('VoiceCallModal supports draggable side-docked pill, beautified user captions, and iOS background call keepalive', async () => {
  const appJson = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'app.json'), 'utf8'));
  const bgModes = appJson?.expo?.ios?.infoPlist?.UIBackgroundModes || [];
  assert.ok(bgModes.includes('audio'), 'UIBackgroundModes must include audio');
  assert.ok(bgModes.includes('voip'), 'UIBackgroundModes must include voip');

  const coreAudioSrc = readSwiftFile('hermes-core', 'HermesAudioSessionManager.swift');
  const museVoiceSrc = readSwiftFile('hermes-muse', 'MuseOfficialVoiceEngine.swift');
  const cueVoiceSrc = readSwiftFile('hermes-cue', 'CueOfficialVoiceEngine.swift');
  assert.match(coreAudioSrc, /private var backgroundKeepAlivePlayer: AVAudioPlayer\?/);
  assert.match(coreAudioSrc, /private static func makeSilentWavData\(\) -> Data/);
  assert.match(coreAudioSrc, /private func startBackgroundKeepAlive\(\)/);
  assert.match(coreAudioSrc, /private func stopBackgroundKeepAlive\(\)/);
  assert.match(coreAudioSrc, /didEnterBackgroundNotification/);
  assert.match(coreAudioSrc, /beginBackgroundTask\(withName: "HermesVoiceCallBackground"\)/);
  assert.match(museVoiceSrc, /onEnterBackground:/);
  assert.match(museVoiceSrc, /visibilitychange/);
  assert.match(cueVoiceSrc, /onEnterBackground:/);
  assert.match(cueVoiceSrc, /visibilitychange/);

  const NodeModule = require('node:module');
  const voiceModalPath = require.resolve('../src/components/VoiceCallModal.tsx');
  const museNativePath = require.resolve('../src/museNative.ts');
  const origVoiceCache = require.cache[voiceModalPath];
  const prevLoad = NodeModule._load;
  let listener = null;
  const mockMuseModule = {
    museNative: {
      startOfficialVoiceCall: async () => {},
      stopOfficialVoiceCall: async () => {},
      setOfficialVoiceMuted: async () => {},
      setOfficialVoiceSpeaker: async () => {},
    },
    addMuseOfficialVoiceListener: cb => {
      listener = cb;
      return { remove: () => { if (listener === cb) listener = null; } };
    },
  };
  delete require.cache[voiceModalPath];
  NodeModule._load = function patchedLoad(request, parent, isMain) {
    try {
      if (parent && NodeModule._resolveFilename(request, parent) === museNativePath) {
        return mockMuseModule;
      }
    } catch {}
    return prevLoad.call(this, request, parent, isMain);
  };
  let IsolatedVoiceCallModal;
  try {
    ({ VoiceCallModal: IsolatedVoiceCallModal } = require(voiceModalPath));
  } finally {
    NodeModule._load = prevLoad;
    if (origVoiceCache) require.cache[voiceModalPath] = origVoiceCache;
    else delete require.cache[voiceModalPath];
  }

  let callTree;
  await act(async () => {
    callTree = create(React.createElement(IsolatedVoiceCallModal, {
      visible: true,
      onClose: () => {},
      thread: { id: 'bot:muse-dock', kind: 'bot', botId: 'muse-dock', name: 'Muse Dock', preview: '', time: '', threadModel: '', sessionId: 'sess-dock', typing: false },
      bot: {
        id: 'muse-dock',
        name: 'Muse Dock',
        shape: 'cercle',
        color: '#2563eb',
        avatarStyle: 'muse-live',
        role: 'Muse',
        session: 's-dock',
        nativeBinding: { id: 'muse-dock', provider: 'muse', accountId: 'acc-dock', agentId: 'sess-dock', sessionId: 'sess-dock', name: 'Muse Dock' },
      },
      messages: [],
      onSend: () => {},
      onStop: () => {},
    }), { createNodeMock: harness.createNodeMock });
  });

  try {
    await act(async () => { await new Promise(r => setTimeout(r, 40)); });
    assert.ok(listener);

    // 1. User live transcript card + retained quote chip on assistant reply
    await act(async () => {
      listener({ type: 'transcript', role: 'user', text: '帮我总结一下今天的日程', isFinal: false });
    });
    const userCard = callTree.root.findByProps({ testID: 'voice-user-caption' });
    const userTexts = userCard.findAllByType('Text').map(n => String(n.props.children ?? ''));
    assert.ok(userTexts.includes('帮我总结一下今天的日程'), 'User transcript card should display user speech cleanly');
    assert.ok((userTexts.includes('我') || userTexts.includes('Me')) && !userTexts.includes('我说') && !userTexts.includes('You'), 'Voice call user speaker capsule should display 我 / Me instead of 我说');
    const voiceSrcCode = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'VoiceCallModal.tsx'), 'utf8');
    assert.match(voiceSrcCode, /styles\.userSpeakerLabel\}[^>]*>\{t\('我'\)\}/, 'VoiceCallModal must pass t(\'我\') for user speaker pill');
    assert.doesNotMatch(voiceSrcCode, /t\('我说'\)/, 'VoiceCallModal must no longer use t(\'我说\')');

    await act(async () => {
      listener({ type: 'transcript', role: 'assistant', text: '今天有两场会议。', isFinal: true });
    });
    assert.equal(callTree.root.findAllByProps({ testID: 'voice-user-quote' }).length, 0, 'Assistant reply view should not mix user quote chip onto assistant caption');
    const assistantCard = callTree.root.findByProps({ testID: 'voice-assistant-caption' });
    const assistantTexts = assistantCard.findAllByType('Text').map(n => String(n.props.children ?? ''));
    assert.ok(assistantTexts.includes('今天有两场会议。'));

    // 2. Minimize -> tuck to side -> undock -> expand back to full screen
    await act(async () => { callTree.root.findByProps({ testID: 'voice-minimize-btn' }).props.onPress(); });
    assert.ok(callTree.root.findByProps({ testID: 'voice-minimized-bar' }));
    await act(async () => { callTree.root.findByProps({ testID: 'voice-dock-side-btn' }).props.onPress(); });
    assert.ok(callTree.root.findByProps({ testID: 'voice-docked-tab' }), 'Docking should collapse floating bar to side edge tab');
    await act(async () => { callTree.root.findByProps({ testID: 'voice-undock-btn' }).props.onPress(); });
    assert.ok(callTree.root.findByProps({ testID: 'voice-expand-btn' }), 'Tapping docked tab should restore full floating pill');
    await act(async () => { callTree.root.findByProps({ testID: 'voice-expand-btn' }).props.onPress(); });
    assert.equal(callTree.root.findAllByProps({ testID: 'voice-minimized-bar' }).length, 0);
  } finally {
    if (callTree) await act(async () => callTree.unmount());
  }
});

test('Muse quota live action hash, two-hop lazy chunk discovery, raw-to-label normalization, and Account Management auto-refresh', async () => {
  const museSwift = readMuseSwift();
  assert.match(museSwift, /40b8543b16fd341fb0eabb78dda06647b09e0e8472/, 'Muse quotaAction must include current fetchSubscriptionAction hash');
  assert.match(museSwift, /Next-Router-State-Tree/, 'Muse invokeQuotaAction must include Next-Router-State-Tree header');
  assert.match(museSwift, /hermes\.muse\.quota-action-id\.v1/, 'Muse quotaAction must persist discovered action ID across launches');
  assert.match(museSwift, /extractMuseChunkUrls/, 'Muse quotaAction must extract Next.js/Turbopack chunk URLs across HTML and first-hop scripts');
  assert.match(museSwift, /rawPath\.hasPrefix\("_next\/"\)[\s\S]{0,60}\/_next\//, 'Muse lazy chunk URLs starting with static/ must normalize under /_next/');

  const accountsSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'NativeAccountsScreen.tsx'), 'utf8');
  assert.match(accountsSrc, /refreshNativeAccountQuota/, 'NativeAccountsScreen must auto-refresh account quota on focus');
  assert.match(accountsSrc, /native-quota-label-/, 'NativeAccountsScreen must render dedicated quota label row without truncation');

  const workspaceSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'MuseWorkspaceSheet.tsx'), 'utf8');
  assert.match(workspaceSrc, /persistNativeAccountQuota/, 'MuseWorkspaceSheet must persist overview quota back to account storage');
});

test('NativeAccountsScreen supports 2-tap account deletion for signed-out and connected accounts, cleaning storage and linked bots', async () => {
  const React = require('react');
  const { create, act } = require('react-test-renderer');
  const harness = require('./helpers/native-screen-harness.cjs');
  const { deleteNativeAccountDirectoryItem, readNativeAccountDirectory, readNativeBindings } = require('../src/nativeAgents.ts');
  const { NativeAccountsScreen } = require('../src/screens/NativeAccountsScreen.tsx');

  const snapshotKeys = [
    'hermes.cue.accounts',
    'hermes.cue.account.v1',
    'hermes.muse.accounts',
    'hermes.muse.account.v1',
    'hermes.native.agent-bindings',
    'hermes.native.dismissed-auto-bindings',
    'hermes.native.cross-space-muse-sessions',
  ];
  const savedBackup = new Map(snapshotKeys.map(k => [k, harness.savedPreferences.get(k)]));
  const removedBots = [];
  try {
    harness.savedPreferences.set('hermes.muse.accounts', JSON.stringify([
      {
        accountId: 'muse-del-1',
        displayName: 'Old SignedOut Muse',
        email: 'old@example.com',
        signedOut: true,
        sessions: [{ id: 'sess-old', title: 'Old' }],
      },
      {
        accountId: 'muse-keep-2',
        displayName: 'Active Keep Muse',
        email: 'keep@example.com',
        sessionStoreId: 'store-keep-2',
        signedOut: false,
        sessions: [{ id: 'sess-keep', title: 'Keep' }],
      },
    ]));
    harness.savedPreferences.set('hermes.muse.account.v1', JSON.stringify({
      accountId: 'muse-del-1',
      displayName: 'Old SignedOut Muse',
      signedOut: true,
    }));
    harness.savedPreferences.set('hermes.native.agent-bindings', JSON.stringify([
      {
        id: 'native:muse:muse-del-1',
        provider: 'muse',
        accountId: 'muse-del-1',
        agentId: 'sess-old',
        sessionId: 'sess-old',
        name: 'Old Muse Bot',
      },
      {
        id: 'native:muse:muse-keep-2',
        provider: 'muse',
        accountId: 'muse-keep-2',
        agentId: 'sess-keep',
        sessionId: 'sess-keep',
        name: 'Keep Muse Bot',
      },
    ]));
    harness.savedPreferences.set('hermes.native.dismissed-auto-bindings', JSON.stringify(['muse:muse-del-1', 'muse:muse-keep-2']));
    harness.savedPreferences.set('hermes.native.cross-space-muse-sessions', JSON.stringify({ 'muse-del-1': 'cs-1', 'muse-keep-2': 'cs-2' }));

    // 1. Direct helper test: deleteNativeAccountDirectoryItem removes target account, binding, dismissed key, cross-space session, and promotes remaining account
    const helperRes = await deleteNativeAccountDirectoryItem('muse', 'muse-del-1');
    assert.deepEqual(helperRes.removedBindingIds, ['native:muse:muse-del-1']);
    const remainingAccounts = JSON.parse(harness.savedPreferences.get('hermes.muse.accounts'));
    assert.deepEqual(remainingAccounts.map(a => a.accountId), ['muse-keep-2']);
    assert.equal(JSON.parse(harness.savedPreferences.get('hermes.muse.account.v1')).accountId, 'muse-keep-2');
    assert.deepEqual((await readNativeBindings()).map(b => b.id), ['native:muse:muse-keep-2']);
    assert.deepEqual(JSON.parse(harness.savedPreferences.get('hermes.native.dismissed-auto-bindings')), ['muse:muse-keep-2']);
    assert.deepEqual(JSON.parse(harness.savedPreferences.get('hermes.native.cross-space-muse-sessions')), { 'muse-keep-2': 'cs-2' });

    // 2. UI 2-tap deletion for BOTH signed-out Cue account and connected Muse account in NativeAccountsScreen
    harness.savedPreferences.set('hermes.cue.accounts', JSON.stringify([
      {
        accountId: 'cue-signedout-1',
        displayName: 'SignedOut Cue',
        signedOut: true,
        agents: [],
      },
    ]));
    harness.savedPreferences.set('hermes.native.agent-bindings', JSON.stringify([
      {
        id: 'native:cue:cue-signedout-1',
        provider: 'cue',
        accountId: 'cue-signedout-1',
        agentId: 'agent-so',
        sessionId: 'sess-so',
        name: 'Old Cue Bot',
      },
      {
        id: 'native:muse:muse-keep-2',
        provider: 'muse',
        accountId: 'muse-keep-2',
        agentId: 'sess-keep',
        sessionId: 'sess-keep',
        name: 'Keep Muse Bot',
      },
    ]));

    harness.setStore({
      bots: [
        {
          id: 'native:cue:cue-signedout-1',
          name: 'Old Cue Bot',
          shape: 'cercle',
          color: '#2563eb',
          role: 'Cue',
          session: 'sess-so',
          nativeBinding: { id: 'native:cue:cue-signedout-1', provider: 'cue', accountId: 'cue-signedout-1', agentId: 'agent-so', sessionId: 'sess-so', name: 'Old Cue Bot' },
        },
        {
          id: 'native:muse:muse-keep-2',
          name: 'Keep Muse Bot',
          shape: 'cercle',
          color: '#1d4ed8',
          role: 'Muse',
          session: 'sess-keep',
          nativeBinding: { id: 'native:muse:muse-keep-2', provider: 'muse', accountId: 'muse-keep-2', agentId: 'sess-keep', sessionId: 'sess-keep', name: 'Keep Muse Bot' },
        },
      ],
      threads: [],
      messages: {},
      connection: { status: 'connected', url: 'https://bridge.local', device: 'iPhone', model: '', provider: '' },
      prefs: { connected: true, host: 'https://bridge.local' },
      loadCodexStatus: async () => ({ enabled: false, state: 'stopped' }),
      loadCodexChats: async () => ({ projects: [], sections: [], threads: [] }),
      reloadNativeBindings: async () => {},
      removeBot: async (id) => { removedBots.push(id); },
    });

    let tree;
    await act(async () => {
      tree = create(React.createElement(NativeAccountsScreen, {
        navigation: harness.navigation,
        route: { key: 'na-del', name: 'NativeAccounts', params: {} },
      }), { createNodeMock: harness.createNodeMock });
    });
    try {
      await act(async () => { await new Promise(r => setTimeout(r, 40)); });
      const cueDelBtn = tree.root.findByProps({ testID: 'native-account-delete-cue-cue-signedout-1' });
      const museDelBtn = tree.root.findByProps({ testID: 'native-account-delete-muse-muse-keep-2' });

      // First tap enters confirmation, does not delete yet
      await act(async () => { cueDelBtn.props.onPress(); });
      assert.equal((await readNativeAccountDirectory()).some(a => a.accountId === 'cue-signedout-1'), true);
      // Second tap deletes signed-out Cue account & its bot
      await act(async () => {
        tree.root.findByProps({ testID: 'native-account-delete-cue-cue-signedout-1' }).props.onPress();
      });
      assert.equal((await readNativeAccountDirectory()).some(a => a.accountId === 'cue-signedout-1'), false);
      assert.ok(removedBots.includes('native:cue:cue-signedout-1'));

      // First & second tap delete connected Muse account too
      await act(async () => { museDelBtn.props.onPress(); });
      await act(async () => {
        tree.root.findByProps({ testID: 'native-account-delete-muse-muse-keep-2' }).props.onPress();
      });
      assert.equal((await readNativeAccountDirectory()).some(a => a.accountId === 'muse-keep-2'), false);
      assert.ok(removedBots.includes('native:muse:muse-keep-2'));
    } finally {
      if (tree) await act(async () => tree.unmount());
    }
  } finally {
    for (const [k, v] of savedBackup.entries()) {
      if (v === undefined) harness.savedPreferences.delete(k);
      else harness.savedPreferences.set(k, v);
    }
  }
});

test('Muse rich chat 2x2 image_options grid, playable in-bubble voice/audio clip, delta.presentation merge, and local media cache cleanup', async () => {
  const museSwift = readMuseSwift();
  const speakerSwift = fs.readFileSync(path.join(__dirname, '..', 'modules', 'hermes-muse', 'Sources', 'MuseVoiceSpeaker.swift'), 'utf8');
  assert.match(museSwift, /chatMediaCacheDirectory/, 'MuseModuleOperations must define chatMediaCacheDirectory');
  assert.match(museSwift, /for dir in \[avatarCacheDirectory\(\), legacyAvatarCacheDirectory\(\), chatMediaCacheDirectory\(\)\]/, 'mediaCacheBytes and clearMediaCache must include chatMediaCacheDirectory');
  assert.match(museSwift, /AsyncFunction\("fetchChatMedia"\)/, 'HermesMuseModule must expose fetchChatMedia');
  assert.match(museSwift, /AsyncFunction\("togglePlayAudioFile"\)/, 'HermesMuseModule must expose togglePlayAudioFile');
  assert.match(museSwift, /onMuseAudioPlayback/, 'HermesMuseModule must declare onMuseAudioPlayback event');
  assert.match(speakerSwift, /func togglePlayAudioFile/, 'MuseVoiceSpeaker must implement native audio file play/pause');

  // 1. loadMuseThreadHistory merges delta.presentation 2x2 image_options + voice resource onto assistant turn
  const { loadMuseThreadHistory } = require('../src/providers/museProvider.ts');
  const { museNative } = require('../src/museNative.ts');
  const fakeHistory = {
    chat_events: [
      { event: 'message.user', payload: { message_id: 'u-1', content: '再换一个更酷的' } },
      {
        event: 'message.assistant',
        payload: {
          message_id: 'a-1',
          content: '这次直接拉满了。看看哪一个最对你的味，选好我就换上。',
          resources: [{ kind: 'voice', media: { url: 'sandbox:///workspace/audio/muse_reply.mp3' }, duration_secs: 9 }],
        },
      },
      {
        event: 'delta.presentation',
        payload: {
          host_message_id: 'a-1',
          kind: 'image_options',
          widget_id: 'w-cool-grid',
          data: {
            images: [
              { path: '/workspace/avatars/cool_1.png', imageId: 'c1' },
              { path: '/workspace/avatars/cool_2.png', imageId: 'c2' },
              { path: '/workspace/avatars/cool_3.png', imageId: 'c3' },
              { path: '/workspace/avatars/cool_4.png', imageId: 'c4' },
            ],
          },
        },
      },
      {
        event: 'widget.state_updated',
        payload: { widget_id: 'w-cool-grid', state: { data: { selectedIndices: [2] } } },
      },
    ],
  };
  const loaded = await loadMuseThreadHistory(
    {
      museNative: { ...museNative, gatewayRequest: async () => ({ status: 200, body: JSON.stringify(fakeHistory) }) },
      ensureSubscription: async () => 'sub-1',
      reloadBindings: async () => {},
    },
    { id: 'native:muse:acc-media', provider: 'muse', accountId: 'acc-media', sessionId: 'sess-media', name: 'Muse' },
  );
  const assistantMsg = loaded.messages.find(m => m.from !== 'user');
  assert.ok(assistantMsg, 'assistant message should exist');
  const gridImages = assistantMsg.artifacts.filter(a => a.kind === 'image');
  const voiceClips = assistantMsg.artifacts.filter(a => a.kind === 'audio');
  assert.equal(gridImages.length, 4, 'all 4 delta.presentation image_options should merge onto assistant message');
  assert.equal(gridImages[2].selected, true, 'widget.state_updated selectedIndices should mark selected image');
  assert.equal(voiceClips.length, 1, 'voice resource should attach as playable audio artifact');
  assert.equal(voiceClips[0].durationSec, 9);

  // 2. ChatScreen renders 2x2 image grid + audio bubble, plays audio natively, sends option selection, and SettingsScreen clears chat media memory cache
  const React = require('react');
  const { create, act } = require('react-test-renderer');
  const harness = require('./helpers/native-screen-harness.cjs');
  const museMod = require('../src/museNative.ts');
  const origFetchChatMedia = museMod.museNative.fetchChatMedia;
  const origTogglePlay = museMod.museNative.togglePlayAudioFile;
  const origGatewayReq = museMod.museNative.gatewayRequest;
  const playedClips = [];
  const sentPrompts = [];
  museMod.museNative.fetchChatMedia = async (_acc, rawPath) => ({
    localUri: `file:///cache/${String(rawPath).split('/').pop()}`,
    mimeType: String(rawPath).endsWith('.mp3') ? 'audio/mpeg' : 'image/png',
    sizeBytes: 1024,
    cached: true,
  });
  museMod.museNative.togglePlayAudioFile = async (clipId, uri, speaker) => {
    playedClips.push({ clipId, uri, speaker });
    return { ok: true, status: 'playing', positionMs: 0, durationMs: 9000 };
  };
  museMod.museNative.gatewayRequest = async () => ({ status: 200, body: '{"ok":true}' });

  const { ChatScreen } = require('../src/screens/ChatScreen.tsx');
  const { SettingsScreen } = require('../src/screens/SettingsScreen.tsx');
  const mediaBot = {
    id: 'muse-media-bot',
    name: 'Muse',
    shape: 'cercle',
    color: '#2563eb',
    role: 'Muse',
    session: 'sess-media',
    nativeBinding: { id: 'muse-media-bot', provider: 'muse', accountId: 'acc-media', agentId: 'sess-media', sessionId: 'sess-media', name: 'Muse' },
  };
  const mediaThread = { id: 'bot:muse-media-bot', kind: 'bot', botId: 'muse-media-bot', name: 'Muse', preview: '', time: '', threadModel: '', sessionId: 'sess-media' };
  harness.setStore({
    bots: [mediaBot],
    threads: [mediaThread],
    messages: { 'bot:muse-media-bot': [assistantMsg] },
    chatPreferences: {},
    modelOptions: {},
    modelPicks: {},
    connection: { status: 'connected', url: 'https://bridge.local', device: 'iPhone', model: '', provider: '' },
    toggles: {},
    prefs: {},
    botById: id => (id === 'muse-media-bot' ? mediaBot : undefined),
    threadById: id => (id === 'bot:muse-media-bot' ? mediaThread : undefined),
    markRead: () => {},
    setViewingThread: () => {},
    loadTodos: async () => {},
    loadNativeHistory: async () => {},
    refreshThreadMessages: async () => {},
    listNativeBotTargets: async () => [{ id: 'sess-media', name: 'Main', sessionId: 'sess-media', isPrimary: true }],
    refreshNativeBotTargets: async () => {},
    send: (_tid, msg) => { sentPrompts.push(msg.text); },
    stop: () => {},
  });

  let chatTree;
  let settingsTree;
  try {
    await act(async () => {
      chatTree = create(React.createElement(ChatScreen, {
        route: { key: 'chat-media', name: 'Chat', params: { threadId: 'bot:muse-media-bot' } },
        navigation: harness.navigation,
      }), { createNodeMock: harness.createNodeMock });
    });
    await act(async () => { await new Promise(r => setTimeout(r, 40)); });
    assert.ok(chatTree.root.findByProps({ testID: 'muse-chat-image-grid' }), 'ChatScreen should render 2x2 image grid');
    assert.ok(chatTree.root.findByProps({ testID: 'muse-chat-image-tile-0' }));
    assert.ok(chatTree.root.findByProps({ testID: 'muse-chat-image-tile-3' }));
    const audioId = voiceClips[0].id;
    const audioBubble = chatTree.root.findByProps({ testID: `muse-audio-bubble-${audioId}` });
    await act(async () => { audioBubble.props.onPress(); });
    assert.equal(playedClips.length, 1, 'Tapping audio bubble should trigger native play/pause');
    assert.equal(playedClips[0].uri, 'file:///cache/muse_reply.mp3');

    const selectBtn = chatTree.root.findByProps({ testID: 'muse-image-option-select-1' });
    await act(async () => { selectBtn.props.onPress(); });
    assert.equal(sentPrompts.length, 1, 'Tapping image option select pill should send selection choice');

    await museMod.resolveMuseChatMedia('acc-media', '/workspace/avatars/cool_1.png', 'image');
    assert.ok(museMod.getCachedMuseChatMediaUri('acc-media', '/workspace/avatars/cool_1.png'));
    museMod.clearMuseChatMediaMemoryCache();
    assert.equal(museMod.getCachedMuseChatMediaUri('acc-media', '/workspace/avatars/cool_1.png'), null);
    const settingsSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'SettingsScreen.tsx'), 'utf8');
    assert.match(settingsSrc, /clearMuseChatMediaMemoryCache/, 'SettingsScreen must clear in-memory chat media cache on cleanup');
  } finally {
    museMod.museNative.fetchChatMedia = origFetchChatMedia;
    museMod.museNative.togglePlayAudioFile = origTogglePlay;
    museMod.museNative.gatewayRequest = origGatewayReq;
    if (chatTree) await act(async () => chatTree.unmount());
    if (settingsTree) await act(async () => settingsTree.unmount());
  }
});

test('Muse chronological history sort fixes out-of-order original greeting and idle replay guard rejects stale events', async () => {
  const { loadMuseThreadHistory } = require('../src/providers/museProvider.ts');
  const { museNative } = require('../src/museNative.ts');

  const outOfOrderHistory = {
    chat_events: [
      { event: 'message.user', occurred_at_ms: 2000, payload: { message_id: 'u-latest', content: '最新提问' } },
      { event: 'message.assistant', occurred_at_ms: 3000, payload: { message_id: 'a-latest', content: '最新回答' } },
      { event: 'message.assistant', occurred_at_ms: 1000, payload: { message_id: 'a-welcome', content: '初始欢迎消息' } },
    ],
  };
  const loaded = await loadMuseThreadHistory(
    {
      museNative: { ...museNative, gatewayRequest: async () => ({ status: 200, body: JSON.stringify(outOfOrderHistory) }) },
      ensureSubscription: async () => 'sub-order',
      reloadBindings: async () => {},
    },
    { id: 'native:muse:acc-order', provider: 'muse', accountId: 'acc-order', sessionId: 'sess-order', name: 'Muse' },
  );
  assert.deepEqual(
    loaded.messages.map(m => m.id),
    ['muse-history:a-welcome', 'muse-history:u-latest', 'muse-history:a-latest'],
    'Out-of-order original message with earlier occurred_at_ms must sort chronologically above newer turns',
  );

  const storeSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'store.tsx'), 'utf8');
  assert.match(storeSrc, /if \(eventTsMs && latestRowTs > 0 && eventTsMs < latestRowTs - 5000\)/, 'store.tsx idle listener must ignore stale replayed historical events');
});

test('WeChat-style reply preview, hardened Muse/Cue voice stability, separated account cards, and refined VoiceCallModal UI', async () => {
  const notifDeviceSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'notificationDevice.ts'), 'utf8');
  assert.equal(notifDeviceSrc.includes("t('回复已完成')"), false);
  assert.match(notifDeviceSrc, /formatReplyNotificationPreview/);

  const coreAudioSrc = readSwiftFile('hermes-core', 'HermesAudioSessionManager.swift');
  assert.match(coreAudioSrc, /sampleRate:\s*UInt32\s*=\s*48000/);
  assert.match(coreAudioSrc, /willEnterForegroundNotification/);
  assert.equal(coreAudioSrc.includes('try!'), false);

  const museVoiceSrc = readSwiftFile('hermes-muse', 'MuseOfficialVoiceEngine.swift');
  assert.equal(museVoiceSrc.includes('restartIce('), false, 'MuseOfficialVoiceEngine must not call unilateral pc.restartIce()');
  assert.match(museVoiceSrc, /var reconnectBannerTimer = null/);
  assert.match(museVoiceSrc, /14000/);
  assert.equal(museVoiceSrc.includes('try!'), false);

  const cueVoiceSrc = readSwiftFile('hermes-cue', 'CueOfficialVoiceEngine.swift');
  assert.match(cueVoiceSrc, /var reconnectingTimer = null/);
  assert.match(cueVoiceSrc, /10000/);
  assert.equal(cueVoiceSrc.includes('try!'), false);

  const voiceSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'VoiceCallModal.tsx'), 'utf8');
  assert.equal(voiceSrc.includes('实时转写'), false, 'VoiceCallModal must completely remove 实时转写');
  assert.equal(voiceSrc.includes('已识别'), false, 'VoiceCallModal must not render 已识别 badge');
  assert.match(voiceSrc, /styles\.userSpeakerLabel\}[^>]*>\{t\('我'\)\}/);
  assert.doesNotMatch(
    voiceSrc,
    /\[visible,\s*voiceMode,\s*isOfficialCloudBot,\s*officialAccountId,\s*officialSessionId/,
    'VoiceCallModal official lifecycle effect must not restart call on background officialSessionId updates',
  );

  const accountsSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'NativeAccountsScreen.tsx'), 'utf8');
  assert.match(accountsSrc, /testID=\{`native-account-card-\$\{provider\}-\$\{account\.accountId\}`\}/);
  assert.match(accountsSrc, /testID=\{`native-account-index-\$\{provider\}-\$\{account\.accountId\}`\}/);
});

test('Muse gateway timeout socket teardown, proxy pool purge, SSL retry, cookie overwrite, and dead-mic recovery', async () => {
  const gwSrc = readSwiftFile('hermes-muse', 'MuseGatewayTransport.swift');
  assert.match(gwSrc, /run\(timeoutSeconds:\s*18\)/);
  assert.match(gwSrc, /15_000_000_000/);
  assert.match(gwSrc, /func cancelTimedOutStream[\s\S]*?if stalledSocket[\s\S]*?failConnection\(/);
  assert.equal(gwSrc.includes('try!'), false);

  const moduleSrc = readSwiftFile('hermes-muse', 'HermesMuseModule.swift');
  assert.match(moduleSrc, /func resetAllAccountSessions\(\)/);
  assert.match(moduleSrc, /networkWatcher\.start[\s\S]*?self\.resetAllAccountSessions\(\)/);
  assert.match(moduleSrc, /subscription\.reconnected/);
  assert.equal(moduleSrc.includes('try!'), false);

  const opsSrc = readSwiftFile('hermes-muse', 'MuseModuleOperations.swift');
  assert.match(opsSrc, /resetAccountSessions\(for:\s*accountId\)/);
  assert.equal(opsSrc.includes('try!'), false);

  const museVoiceSrc = readSwiftFile('hermes-muse', 'MuseOfficialVoiceEngine.swift');
  assert.match(museVoiceSrc, /var existingValuesByKey:\s*\[String:\s*String\]/);
  assert.match(museVoiceSrc, /navigationRetryCount < 3/);
  assert.match(museVoiceSrc, /type == "mic_stalled"/);
  assert.match(museVoiceSrc, /function startOutboundAudioWatchdog\(pc\)/);
  assert.match(museVoiceSrc, /localAudioTracks = \[\];/);
  assert.match(museVoiceSrc, /audioController\.reassertOutputRouteOnly\(\)/);
  assert.doesNotMatch(museVoiceSrc, /if !wasConnected \{\s*setMuted\(isMuted\)\s*setSpeaker\(audioController\.loudspeaker\)/);
  assert.equal(museVoiceSrc.includes('try!'), false);

  const voiceSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'VoiceCallModal.tsx'), 'utf8');
  assert.match(voiceSrc, /initialConnectRetryRef/);
});

test('Muse global search fallbacks, workspace multi-account reset, cloud-only voice preview, and UI polish', async () => {
  const { searchMuseWorkspace } = require('../src/museNative.ts');
  const { MuseWorkspaceSheet } = require('../src/components/MuseWorkspaceSheet.tsx');
  const { t } = require('../src/i18n');

  const fallbackCalls = [];
  const fallbackOk = await searchMuseWorkspace('acc-fb', 'orbit', async (_acc, reqPath) => {
    fallbackCalls.push(reqPath);
    if (reqPath.startsWith('/chat/search')) return { status: 404, body: '{}' };
    if (reqPath.startsWith('/api/chat/search')) {
      return { status: 200, body: JSON.stringify({ hits: [{ message_id: 'm1', display_text: 'Orbit reply' }] }) };
    }
    return { status: 404, body: '{}' };
  });
  assert.equal(fallbackOk.chats.length, 1);
  assert.ok(fallbackCalls.some(p => p.startsWith('/api/chat/search')));

  await assert.rejects(
    () => searchMuseWorkspace('acc-fail', 'orbit', async () => ({ status: 503, body: '{}' })),
    /搜索 Muse 工作区失败|Failed to search Muse workspace/,
  );

  const wsSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'MuseWorkspaceSheet.tsx'), 'utf8');
  assert.match(wsSrc, /allowLocalFallback:\s*false/);
  assert.match(wsSrc, /<Sheet[\s\S]*?visible=\{visible\}[\s\S]*?onClose=\{onClose\}[\s\S]*?height="90%"[\s\S]*?avoidKeyboard/);
  assert.match(wsSrc, /setOverview\(null\);[\s\S]*?\}, \[accountId\]\);/);
  assert.match(wsSrc, /if \(initialTab !== 'permissions'\)[\s\S]*?listMuseApprovals\(accountId\)/);
  assert.equal(wsSrc.includes('>✕<'), false, 'MuseWorkspaceSheet connector search clear button must use CloseIcon instead of raw ✕');

  let tree;
  await act(async () => {
    tree = create(React.createElement(MuseWorkspaceSheet, {
      visible: true,
      onClose: () => {},
      initialTab: 'more',
      bot: {
        id: 'muse-ws-polish',
        name: 'Muse',
        shape: 'cercle',
        color: '#2563eb',
        avatarStyle: 'muse-live',
        nativeBinding: { provider: 'muse', accountId: 'acc-ws-polish', sessionId: 's-1' },
      },
      thread: { id: 'bot:muse-ws-polish', kind: 'bot', botId: 'muse-ws-polish', name: 'Muse', sessionId: 's-1' },
      messages: [],
      onSendPrompt: () => {},
      onPreviewImage: () => {},
      onStartCall: () => {},
      onOpenComputer: () => {},
      onOpenAutomations: () => {},
    }));
  });
  try {
    const renderedText = JSON.stringify(tree.toJSON());
    assert.ok(renderedText.includes(t('官方原声')));
    assert.ok(renderedText.includes(t('实时画面')));
    assert.ok(tree.root.findByProps({ testID: 'muse-voice-preview-btn' }));
  } finally {
    if (tree) await act(async () => tree.unmount());
  }
});
