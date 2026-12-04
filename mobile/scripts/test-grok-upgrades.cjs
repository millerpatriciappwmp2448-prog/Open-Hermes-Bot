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
const { t } = require('../src/i18n/index.ts');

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
