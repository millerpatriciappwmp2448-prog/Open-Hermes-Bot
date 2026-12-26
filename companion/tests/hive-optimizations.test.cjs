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
