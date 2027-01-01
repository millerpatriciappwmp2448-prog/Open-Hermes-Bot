'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const { buildCodexExecArgs } = require('../localAgents.cjs');
const {
  listWorkspaceDirectory,
  readWorkspaceTextFile,
  revertWorkspaceGitFile,
} = require('../workspaces.cjs');
const { HiveRoomStore } = require('../hiveRooms.cjs');

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function initTempGitRepo(dir) {
  execFileSync('git', ['init'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: dir, stdio: 'ignore' });
  fs.writeFileSync(path.join(dir, 'hello.txt'), 'line 1\nline 2\n', 'utf8');
  execFileSync('git', ['add', 'hello.txt'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: dir, stdio: 'ignore' });
}

test('buildCodexExecArgs includes reasoningEffort for fresh and resume runs and ignores invalid values', () => {
  const fresh = buildCodexExecArgs({
    existingSessionId: '',
    outFile: '/tmp/out.txt',
    resolvedCwd: '/tmp/repo',
    model: 'gpt-5.4',
    permissionMode: 'autoEdit',
    reasoningEffort: 'high',
  });
  assert.ok(fresh.includes('-c'));
  assert.ok(fresh.includes('model_reasoning_effort="high"'));

  const resume = buildCodexExecArgs({
    existingSessionId: '01234567-89ab-cdef-0123-456789abcdef',
    outFile: '/tmp/out.txt',
    resolvedCwd: '',
    model: 'default',
    permissionMode: 'plan',
    reasoningEffort: 'xhigh',
  });
  assert.ok(resume.includes('model_reasoning_effort="xhigh"'));

  const invalid = buildCodexExecArgs({
    existingSessionId: '',
    outFile: '/tmp/out.txt',
    resolvedCwd: '',
    model: '',
    permissionMode: 'default',
    reasoningEffort: 'bogus;rm -rf /',
  });
  assert.ok(!invalid.some(arg => arg.includes('model_reasoning_effort')));
});

test('workspace file listing, text reading, binary rejection, and traversal guard', () => {
  const dir = makeTempDir('hermes-ws-');
  try {
    fs.mkdirSync(path.join(dir, 'src'));
    fs.mkdirSync(path.join(dir, 'node_modules'));
    fs.writeFileSync(path.join(dir, 'README.md'), '# Hello\nWorld\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'src', 'app.ts'), 'export const x = 1;\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'binary.bin'), Buffer.from([0x89, 0x50, 0x00, 0x47]));

    const rootList = listWorkspaceDirectory({ cwd: dir });
    const names = rootList.entries.map(e => e.name);
    assert.ok(names.includes('src'));
    assert.ok(names.includes('README.md'));
    assert.ok(!names.includes('node_modules'));

    const subList = listWorkspaceDirectory({ cwd: dir, relPath: 'src' });
    assert.equal(subList.entries[0].relPath, 'src/app.ts');

    const textFile = readWorkspaceTextFile({ cwd: dir, relPath: 'README.md' });
    assert.equal(textFile.content, '# Hello\nWorld\n');
    assert.equal(textFile.truncated, false);

    assert.throws(
      () => readWorkspaceTextFile({ cwd: dir, relPath: 'binary.bin' }),
      /二进制/,
    );
    assert.throws(
      () => listWorkspaceDirectory({ cwd: dir, relPath: '../' }),
      /之外/,
    );
    assert.throws(
      () => readWorkspaceTextFile({ cwd: dir, relPath: '../../etc/passwd' }),
      /之外/,
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('revertWorkspaceGitFile restores tracked modifications in git repo', () => {
  const dir = makeTempDir('hermes-git-revert-');
  try {
    initTempGitRepo(dir);
    const filePath = path.join(dir, 'hello.txt');
    fs.writeFileSync(filePath, 'mutated\n', 'utf8');
    assert.equal(fs.readFileSync(filePath, 'utf8'), 'mutated\n');

    const res = revertWorkspaceGitFile({ cwd: dir, relPath: 'hello.txt' });
    assert.equal(res.ok, true);
    assert.equal(fs.readFileSync(filePath, 'utf8').replace(/\r\n/g, '\n'), 'line 1\nline 2\n');

    fs.writeFileSync(path.join(dir, 'untracked.txt'), 'temp', 'utf8');
    assert.throws(
      () => revertWorkspaceGitFile({ cwd: dir, relPath: 'untracked.txt' }),
      /未被 Git 跟踪/,
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('HiveRoomStore updateSeat supports effort and isolated git worktree with cleanup on delete', () => {
  const repoDir = makeTempDir('hermes-hive-wt-');
  const storeDir = makeTempDir('hermes-hive-store-');
  try {
    initTempGitRepo(repoDir);
    const store = new HiveRoomStore({
      stateFile: path.join(storeDir, 'hive-rooms.json'),
      desktop: null,
      agentOpts: {},
    });
    const room = store.create({
      title: 'Worktree Test',
      mode: 'collaborate',
      cwd: repoDir,
      members: [
        { agentId: 'codex', label: 'Codex' },
        { agentId: 'claude', label: 'Claude' },
      ],
    });
    const seatId = room.members[0].seatId;

    const afterEffort = store.updateSeat(room.id, {
      seatId,
      action: 'effort',
      reasoningEffort: 'high',
    });
    assert.equal(afterEffort.members[0].reasoningEffort, 'high');

    const afterWt = store.updateSeat(room.id, {
      seatId,
      action: 'workspace',
      useWorktree: true,
    });
    const wtPath = afterWt.members[0].workspaceCwd;
    assert.ok(wtPath && wtPath !== repoDir);
    assert.ok(fs.existsSync(wtPath));
    assert.ok(fs.existsSync(path.join(wtPath, 'hello.txt')));

    // Delete room cleans up its worktree.
    store.delete(room.id);
    assert.equal(fs.existsSync(wtPath), false);
  } finally {
    fs.rmSync(repoDir, { recursive: true, force: true });
    fs.rmSync(storeDir, { recursive: true, force: true });
  }
});

test('GET /hive/running aggregates multi-agent concurrent runs and GET /agents avoids short-circuiting', async t => {
  const http = require('node:http');
  const { createServer } = require('../server.cjs');
  const tmpDir = makeTempDir('hermes-hive-running-');
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const claudeDir = path.join(tmpDir, 'claude');
  const claudeProj = path.join(claudeDir, 'proj-1');
  fs.mkdirSync(claudeProj, { recursive: true });
  fs.writeFileSync(
    path.join(claudeProj, 'claude-live-1.jsonl'),
    [
      JSON.stringify({ type: 'custom-title', customTitle: 'Claude Live Task', sessionId: 'claude-live-1', cwd: tmpDir }),
      JSON.stringify({ type: 'user', sessionId: 'claude-live-1', cwd: tmpDir, message: { role: 'user', content: 'working' } }),
    ].join('\n'),
  );

  const agyDir = path.join(tmpDir, 'agy');
  const agyConvDir = path.join(agyDir, 'agy-live-1', '.system_generated', 'logs');
  fs.mkdirSync(agyConvDir, { recursive: true });
  fs.writeFileSync(
    path.join(agyConvDir, 'transcript.jsonl'),
    JSON.stringify({ type: 'USER_INPUT', source: 'USER_EXPLICIT', content: '<USER_REQUEST>Agy Live Task</USER_REQUEST>' }) + '\n',
  );

  // Mock Antigravity ConversationService reporting RUN_STATE_RUNNING + CreateConversation
  const agyCreatedBodies = [];
  const agyMock = http.createServer(async (req, res) => {
    let raw = '';
    for await (const ch of req) raw += ch;
    const body = raw ? JSON.parse(raw) : {};
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/product.v1.ConversationService/ListConversations') {
      res.end(JSON.stringify({
        conversations: [{
          id: 'agy-live-1',
          metadata: { projectId: 'proj-agy-1' },
          annotations: { title: 'Agy Desktop Running' },
          state: { runState: 'RUN_STATE_RUNNING', updateTime: new Date().toISOString() },
        }],
      }));
      return;
    }
    if (req.url === '/product.v1.ConversationService/GetConversation') {
      res.end(JSON.stringify({
        conversation: {
          id: body.conversationId,
          metadata: { projectId: 'proj-agy-1' },
          state: { runState: 'RUN_STATE_IDLE' },
        },
      }));
      return;
    }
    if (req.url === '/product.v1.ConversationService/CreateConversation') {
      agyCreatedBodies.push(body);
      const newId = 'agy-created-desktop-1';
      const newLogDir = path.join(agyDir, newId, '.system_generated', 'logs');
      fs.mkdirSync(newLogDir, { recursive: true });
      fs.writeFileSync(
        path.join(newLogDir, 'transcript.jsonl'),
        [
          JSON.stringify({ type: 'USER_INPUT', source: 'USER_EXPLICIT', content: '<USER_REQUEST>Hi</USER_REQUEST>' }),
          JSON.stringify({ type: 'PLANNER_RESPONSE', source: 'MODEL', content: 'Created on Antigravity Desktop!' }),
        ].join('\n') + '\n',
      );
      res.end(JSON.stringify({ conversation: { id: newId } }));
      return;
    }
    res.statusCode = 404;
    res.end('{}');
  });
  await new Promise(resolve => agyMock.listen(0, '127.0.0.1', resolve));
  t.after(() => agyMock.close());
  const agyService = { address: `127.0.0.1:${agyMock.address().port}`, csrf: 'test-csrf', projectId: 'proj-agy-1' };

  const zlib = require('node:zlib');
  const dshRoot = path.join(tmpDir, 'dsh');
  const dshDir = path.join(dshRoot, 'sessions');
  const dshProj = path.join(tmpDir, 'DshProj');
  const dshId = '33333333-4444-4555-8666-777777777701';
  fs.mkdirSync(path.join(dshDir, 'ws-live', dshId), { recursive: true });
  fs.mkdirSync(dshProj, { recursive: true });
  const dshFrames = [
    { type: 'session', id: dshId, cwd: dshProj },
    { type: 'turn/start', data: {} },
    { type: 'job/registered', data: { label: 'npm test' } },
  ].map(ev => zlib.zstdCompressSync(Buffer.from(JSON.stringify(ev) + '\n', 'utf8')));
  fs.writeFileSync(path.join(dshDir, 'ws-live', dshId, 'session.v4.jsonl.zstd'), Buffer.concat(dshFrames));
  fs.mkdirSync(path.join(dshRoot, 'storages', 'session_projcache', 'sessions'), { recursive: true });
  fs.writeFileSync(
    path.join(dshRoot, 'storages', 'session_projcache', 'sessions', `${dshId}.json`),
    JSON.stringify({ record: { rows: { title: { val: 'DSH 实时调度任务' }, workingDirectory: { val: dshProj } } } }),
    'utf8',
  );

  const server = createServer({
    token: 'test-running-secret',
    hiveDirectory: tmpDir,
    codexSessionsDir: path.join(tmpDir, 'empty-codex'),
    claudeDir,
    claudeCli: null,
    dshDir,
    dshCli: null,
    antigravityDir: agyDir,
    antigravityService: agyService,
    agyCli: null,
    desktop: {
      sidebar: async () => ({
        threads: [
          { id: 'codex-live-1', title: 'Codex Live A', status: { type: 'active' }, updatedAt: Date.now() },
          { id: 'codex-live-2', title: 'Codex Live B', status: { type: 'active' }, updatedAt: Date.now() - 1000 },
        ],
      }),
    },
    supervisor: {},
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const headers = { Authorization: 'Bearer test-running-secret', 'Content-Type': 'application/json' };

  const runningRes = await (await fetch(`${base}/hive/running`, { headers })).json();
  assert.equal(runningRes.counts.codex, 2);
  assert.equal(runningRes.counts.claude, 1);
  assert.equal(runningRes.counts.dsh, 1);
  assert.equal(runningRes.counts.antigravity, 1);
  assert.equal(runningRes.desktop.codexPipe, true);
  assert.equal(runningRes.desktop.antigravityService, true);
  assert.ok(runningRes.running.some(r => r.agentId === 'antigravity' && r.id === 'agy-live-1' && r.title === 'Agy Desktop Running'));
  assert.ok(runningRes.running.some(r => r.agentId === 'dsh' && r.id === dshId && r.project === 'DshProj' && r.title === 'DSH 实时调度任务'));

  const agentsRes = await (await fetch(`${base}/agents`, { headers })).json();
  const codexAg = agentsRes.agents.find(a => a.agentId === 'codex');
  const agyAg = agentsRes.agents.find(a => a.agentId === 'antigravity');
  assert.equal(codexAg.runningCount, 2);
  assert.equal(codexAg.desktopConnected, true);
  assert.equal(agyAg.runningCount, 1);
  assert.equal(agyAg.desktopConnected, true);

  // Sending to existing Antigravity Desktop session without allowFork returns 409 session_fork_required
  const blockedRes = await fetch(`${base}/agent/send`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ agent: 'antigravity', threadId: 'agy-live-1', prompt: '继续' }),
  });
  assert.equal(blockedRes.status, 409);
  const blockedBody = await blockedRes.json();
  assert.equal(blockedBody.error.code, 'session_fork_required');
  assert.equal(blockedBody.error.canFork, true);

  // Explicit allowFork: true creates a visible Desktop conversation in the same project
  const forkedRes = await fetch(`${base}/agent/send`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ agent: 'antigravity', threadId: 'agy-live-1', prompt: '继续', allowFork: true }),
  });
  assert.equal(forkedRes.status, 200);
  const forkedBody = await forkedRes.json();
  assert.equal(forkedBody.sessionId, 'agy-created-desktop-1');
  assert.equal(agyCreatedBodies.length, 1);
  assert.equal(agyCreatedBodies[0].projectId, 'proj-agy-1');
});

test('POST /agent/send returns HTTP 409 session_fork_required when Codex thread is locked and allowFork is false', async t => {
  const { createServer } = require('../server.cjs');
  const tmpDir = makeTempDir('hermes-codex-nofork-');
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
  const fakeCodex = path.join(tmpDir, 'fake-codex.js');
  const callsFile = path.join(tmpDir, 'calls.json');
  fs.writeFileSync(callsFile, '[]', 'utf8');
  fs.writeFileSync(
    fakeCodex,
    [
      "const fs = require('node:fs');",
      `const callsFile = ${JSON.stringify(callsFile)};`,
      'const calls = JSON.parse(fs.readFileSync(callsFile, "utf8"));',
      'calls.push(process.argv.slice(2));',
      'fs.writeFileSync(callsFile, JSON.stringify(calls));',
      'if (process.argv.includes("resume")) {',
      '  console.error("thread-store conflict: already has an active writer");',
      '  process.exit(1);',
      '}',
      'const oIdx = process.argv.indexOf("-o");',
      'if (oIdx > 0) fs.writeFileSync(process.argv[oIdx + 1], "fresh reply");',
      'console.log("fresh reply");',
    ].join('\n'),
  );

  const server = createServer({
    token: 'test-fork-secret',
    hiveDirectory: tmpDir,
    codexCli: fakeCodex,
    claudeDir: path.join(tmpDir, 'empty-c'),
    dshDir: path.join(tmpDir, 'empty-d'),
    antigravityDir: path.join(tmpDir, 'empty-a'),
    desktop: null,
    supervisor: {},
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const headers = { Authorization: 'Bearer test-fork-secret', 'Content-Type': 'application/json' };

  const blocked = await fetch(`${base}/agent/send`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ agent: 'codex', threadId: '01900000-0000-7000-8000-000000000001', prompt: '你好' }),
  });
  assert.equal(blocked.status, 409);
  const blockedBody = await blocked.json();
  assert.equal(blockedBody.error.code, 'session_fork_required');
  assert.equal(blockedBody.error.reason, 'desktop_busy');
  assert.equal(blockedBody.error.canFork, true);

  const callsBeforeFork = JSON.parse(fs.readFileSync(callsFile, 'utf8'));
  assert.ok(callsBeforeFork.every(args => args.includes('resume')), 'must not silently start a fresh session');

  const allowed = await fetch(`${base}/agent/send`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ agent: 'codex', threadId: '01900000-0000-7000-8000-000000000001', prompt: '你好', allowFork: true }),
  });
  assert.equal(allowed.status, 200);
  const allowedBody = await allowed.json();
  assert.equal(allowedBody.reply, 'fresh reply');
  assert.equal(allowedBody.continuedFrom, '01900000-0000-7000-8000-000000000001');
});

test('localAgents dynamic CLI cache invalidation and /agents refresh endpoints', async t => {
  const { resolveCliBinary, invalidateToolDiscoveryCache } = require('../localAgents.cjs');
  const { createServer } = require('../server.cjs');

  const tmpDir = makeTempDir('hermes-cli-refresh-');
  const binDir = path.join(tmpDir, 'bin');
  fs.mkdirSync(binDir, { recursive: true });
  const cliName = 'hermes-probe-dummy';
  const ext = process.platform === 'win32' ? '.cmd' : '';
  const cliFile = path.join(binDir, `${cliName}${ext}`);

  const prevPath = process.env.PATH || '';
  process.env.PATH = `${binDir}${path.delimiter}${prevPath}`;
  t.after(() => {
    process.env.PATH = prevPath;
    invalidateToolDiscoveryCache();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  invalidateToolDiscoveryCache();
  assert.equal(resolveCliBinary(cliName, { forceRefresh: true }), null);

  fs.writeFileSync(cliFile, process.platform === 'win32' ? '@echo off\r\n' : '#!/bin/sh\n', 'utf8');
  if (process.platform !== 'win32') fs.chmodSync(cliFile, 0o755);

  // Cached miss stays null until cache is invalidated or forceRefresh is true.
  assert.equal(resolveCliBinary(cliName), null);
  assert.equal(resolveCliBinary(cliName, { forceRefresh: true }), cliFile);

  // Missing cached binary auto-invalidates.
  fs.unlinkSync(cliFile);
  assert.equal(resolveCliBinary(cliName), null);

  const server = createServer({
    token: 'refresh-secret',
    hiveDirectory: tmpDir,
    codexSessionsDir: path.join(tmpDir, 'empty-codex'),
    claudeDir: path.join(tmpDir, 'empty-claude'),
    claudeCli: null,
    dshDir: path.join(tmpDir, 'empty-dsh'),
    dshCli: null,
    antigravityDir: path.join(tmpDir, 'empty-agy'),
    agyCli: null,
    supervisor: {},
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const headers = { Authorization: 'Bearer refresh-secret', 'Content-Type': 'application/json' };

  const getRes = await fetch(`${base}/agents?refresh=1`, { headers });
  assert.equal(getRes.status, 200);
  const getBody = await getRes.json();
  assert.ok(Array.isArray(getBody.agents));
  assert.ok(typeof getBody.refreshedAt === 'number' && getBody.refreshedAt > 0);

  const postRes = await fetch(`${base}/agents/refresh`, { method: 'POST', headers });
  assert.equal(postRes.status, 200);
  const postBody = await postRes.json();
  assert.ok(Array.isArray(postBody.agents));
  assert.ok(typeof postBody.refreshedAt === 'number' && postBody.refreshedAt > 0);
});
