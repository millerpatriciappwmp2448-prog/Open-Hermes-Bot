const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const ts = require('typescript');

const source = fs.readFileSync(path.join(__dirname, '../src/botark.ts'), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const loadedModule = { exports: {} };
vm.runInNewContext(compiled, { module: loadedModule, exports: loadedModule.exports, require, URL, fetch: (...args) => global.fetch(...args), Math, Date, Error, setTimeout, clearTimeout });
const botark = loadedModule.exports;

test('parses BotArk pairing links and rejects missing credentials', () => {
  const parsed = botark.parseBotArkPairingUri('botark://pair?v=1&hosts=192.168.1.10&port=4488&token=once&key=secret&name=Desk&fp=abcd');
  assert.deepEqual(Array.from(parsed.hosts), ['192.168.1.10']);
  assert.equal(parsed.port, 4488);
  assert.throws(() => botark.parseBotArkPairingUri('botark://pair?hosts=localhost'), /缺少/);
});

test('pairs with the desktop native account snapshot and verifies its fingerprint', async () => {
  const previous = global.fetch;
  global.fetch = async (url, init) => {
    assert.equal(url, 'http://192.168.1.10:4488/api/mobile/v1/pair');
    const body = JSON.parse(init.body);
    assert.equal(body.pairToken, 'once');
    assert.equal(body.deviceName, 'Hermes Bot');
    return { ok: true, status: 200, json: async () => ({ ok: true, deviceId: 'ios_abc', deviceToken: 'device-token', hostName: 'Desk', fp: 'abcd', snapshot: { version: 1, bots: [], groups: [], accounts: {}, messages: {}, approvals: {} } }) };
  };
  try {
    const result = await botark.pairBotArk('botark://pair?hosts=192.168.1.10&port=4488&token=once&key=secret&name=Desk&fp=abcd');
    assert.equal(result.pair.deviceToken, 'device-token');
    assert.equal(result.snapshot.version, 1);
  } finally { global.fetch = previous; }
});

test('rejects a desktop fingerprint that differs from the pairing URI', async () => {
  const previous = global.fetch;
  global.fetch = async () => ({ ok: true, status: 200, json: async () => ({ ok: true, deviceId: 'ios_abc', deviceToken: 'device-token', fp: 'wrong', snapshot: { version: 1 } }) });
  try {
    await assert.rejects(botark.pairBotArk('botark://pair?hosts=localhost&port=4488&token=once&key=secret&fp=abcd'), /指纹/);
  } finally { global.fetch = previous; }
});

test('runs a collaboration round from fresh native replies and dispatches synthesis to the moderator', async () => {
  const previous = global.fetch;
  const sent = [];
  let snapshotReads = 0;
  const baseSnapshot = {
    version: 1, updatedAtMs: 1, hostName: 'Desk', selectedBotId: null,
    groups: [],
    bots: [
      { id: 'muse-bot', platformId: 'meta-muse', name: 'Muse', groupId: 'g', activeAccountId: 'a1', lastActivityAt: 1 },
      { id: 'cue-bot', platformId: 'cue', name: 'Cue', groupId: 'g', activeAccountId: 'a2', lastActivityAt: 1 },
    ],
    accounts: {},
    messages: { 'muse-bot': [{ id: 'old', botId: 'muse-bot', accountId: 'a1', role: 'bot', text: 'old reply', createdAt: 1 }] },
    approvals: {},
  };
  global.fetch = async (url, init = {}) => {
    if (url.endsWith('/snapshot')) {
      snapshotReads += 1;
      const messages = snapshotReads < 2 ? { ...baseSnapshot.messages } : {
        'muse-bot': [...baseSnapshot.messages['muse-bot'], { id: 'task-muse', botId: 'muse-bot', accountId: 'a1', role: 'user', text: sent[0].body.text, createdAt: Date.now() - 1 }, { id: 'new-muse', botId: 'muse-bot', accountId: 'a1', role: 'bot', text: 'Muse conclusion', createdAt: Date.now() }],
        'cue-bot': [{ id: 'task-cue', botId: 'cue-bot', accountId: 'a2', role: 'user', text: sent[1].body.text, createdAt: Date.now() - 1 }, { id: 'new-cue', botId: 'cue-bot', accountId: 'a2', role: 'bot', text: 'Cue conclusion', createdAt: Date.now() }],
      };
      if (sent[2]) messages['muse-bot'].push({ id: 'summary-task', botId: 'muse-bot', accountId: 'a1', role: 'user', text: sent[2].body.text, createdAt: Date.now() - 2 }, { id: 'summary-reply', botId: 'muse-bot', accountId: 'a1', role: 'bot', text: 'Consensus summary', createdAt: Date.now() });
      return { ok: true, status: 200, json: async () => ({ ok: true, snapshot: { ...baseSnapshot, messages } }) };
    }
    sent.push({ url, body: JSON.parse(init.body) });
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  };
  try {
    const result = await botark.runBotArkCollaboration(
      { baseUrl: 'http://desktop:4488', deviceToken: 'token', deviceId: 'ios-1', hostName: 'Desk', fingerprint: 'fp' },
      { id: 'cg-1', name: 'Review', members: ['muse-bot', 'cue-bot'], moderatorBotId: 'muse-bot' },
      'Review the proposal', { timeoutMs: 1000, pollMs: 250 },
    );
    assert.equal(result.replies.length, 2);
    assert.equal(result.missing.length, 0);
    assert.match(sent[0].body.text, /独立完成/);
    assert.match(sent[1].body.text, /独立完成/);
    assert.match(sent[2].body.text, /Muse conclusion/);
    assert.match(sent[2].body.text, /Cue conclusion/);
    assert.match(sent[2].body.text, /主持人/);
    assert.equal(sent[2].url.endsWith('/bots/muse-bot/send'), true);
    assert.equal(result.synthesisReply, 'Consensus summary');
  } finally { global.fetch = previous; }
});

test('does not ask the moderator to invent replies from members who timed out', async () => {
  const previous = global.fetch;
  const sent = [];
  let snapshotReads = 0;
  global.fetch = async (url, init = {}) => {
    if (url.endsWith('/snapshot')) {
      snapshotReads += 1;
      return { ok: true, status: 200, json: async () => ({ ok: true, snapshot: {
        version: 1, updatedAtMs: 1, hostName: 'Desk', selectedBotId: null, groups: [],
        bots: [{ id: 'a', platformId: 'meta-muse', name: 'A', groupId: 'g', activeAccountId: '1', lastActivityAt: 1 }, { id: 'b', platformId: 'cue', name: 'B', groupId: 'g', activeAccountId: '2', lastActivityAt: 1 }],
        accounts: {}, messages: snapshotReads === 1 ? {} : { a: [{ id: 'task-a', botId: 'a', accountId: '1', role: 'user', text: sent[0], createdAt: Date.now() - 1 }, { id: 'reply', botId: 'a', accountId: '1', role: 'bot', text: 'A reply', createdAt: Date.now() }] }, approvals: {},
      } }) };
    }
    sent.push(JSON.parse(init.body).text);
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  };
  try {
    const result = await botark.runBotArkCollaboration(
      { baseUrl: 'http://desktop:4488', deviceToken: 'token', deviceId: 'ios-1', hostName: 'Desk', fingerprint: 'fp' },
      { id: 'cg-1', name: 'Review', members: ['a', 'b'], moderatorBotId: 'a' },
      'Review', { timeoutMs: 1000, pollMs: 250 },
    );
    assert.equal(result.replies.length, 1);
    assert.deepEqual(Array.from(result.missing), ['b']);
    assert.match(sent[2], /未在时限内收到回复的成员：B/);
    assert.match(sent[2], /不得编造缺失成员的意见/);
  } finally { global.fetch = previous; }
});

test('ignores unrelated concurrent replies until the collaboration task appears in the native transcript', async () => {
  const previous = global.fetch;
  const sent = [];
  let snapshotReads = 0;
  const bots = [
    { id: 'a', platformId: 'meta-muse', name: 'A', groupId: 'g', activeAccountId: '1', lastActivityAt: 1 },
    { id: 'b', platformId: 'cue', name: 'B', groupId: 'g', activeAccountId: '2', lastActivityAt: 1 },
  ];
  global.fetch = async (url, init = {}) => {
    if (url.endsWith('/snapshot')) {
      snapshotReads += 1;
      const messages = snapshotReads < 3 ? {
        a: [{ id: 'unrelated', botId: 'a', accountId: '1', role: 'bot', text: 'An unrelated concurrent answer', createdAt: Date.now() }],
      } : {
        a: [
          { id: 'task-a', botId: 'a', accountId: '1', role: 'user', text: sent[0]?.text || '', createdAt: Date.now() - 1 },
          { id: 'reply-a', botId: 'a', accountId: '1', role: 'bot', text: 'Correct A answer', createdAt: Date.now() },
        ],
        b: [
          { id: 'task-b', botId: 'b', accountId: '2', role: 'user', text: sent[1]?.text || '', createdAt: Date.now() - 1 },
          { id: 'reply-b', botId: 'b', accountId: '2', role: 'bot', text: 'Correct B answer', createdAt: Date.now() },
        ],
      };
      return { ok: true, status: 200, json: async () => ({ ok: true, snapshot: {
        version: 1, updatedAtMs: Date.now(), hostName: 'Desk', selectedBotId: null, groups: [], bots, accounts: {}, messages, approvals: {},
      } }) };
    }
    sent.push(JSON.parse(init.body));
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  };
  try {
    const result = await botark.runBotArkCollaboration(
      { baseUrl: 'http://desktop:4488', deviceToken: 'token', deviceId: 'ios-1', hostName: 'Desk', fingerprint: 'fp' },
      { id: 'cg-1', name: 'Review', members: ['a', 'b'], moderatorBotId: 'a' },
      'Review', { timeoutMs: 2000, pollMs: 250 },
    );
    assert.equal(result.replies.length, 2);
    assert.match(result.replies.find(reply => reply.botId === 'a').text, /Correct A answer/);
    assert.doesNotMatch(result.replies.find(reply => reply.botId === 'a').text, /unrelated/);
    assert.ok(sent[0].text.includes('任务编号：hermes-collab-'));
  } finally { global.fetch = previous; }
});
