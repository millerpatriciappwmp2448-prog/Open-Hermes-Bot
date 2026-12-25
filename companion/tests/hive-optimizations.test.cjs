const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createServer, saveUploadedHiveFile } = require('../server.cjs');
const { runSecondLook } = require('../localAgents.cjs');
const { HiveRoomStore } = require('../hiveRooms.cjs');

test('POST /agent/stop aborts an in-flight 1-on-1 agent job and reports aborted status', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermes-stop-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const stubBin = path.join(dir, 'slow-claude.cjs');
  fs.writeFileSync(
    stubBin,
    `setTimeout(() => { console.log(JSON.stringify({ type: 'result', result: 'too late' })); }, 15000);\n`,
    'utf8',
  );
  const server = createServer({
    token: 'stop-secret',
    claudeDir: dir,
    claudeCli: stubBin,
    hiveDirectory: dir,
    desktop: null,
    supervisor: { status: () => ({ enabled: false }), start: async () => ({}), pause: () => ({}) },
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());

  const url = `http://127.0.0.1:${server.address().port}`;
  const headers = { Authorization: 'Bearer stop-secret', 'Content-Type': 'application/json' };

  // Validation rejects invalid payloads
  assert.equal((await fetch(`${url}/agent/stop`, { method: 'POST', headers, body: '{}' })).status, 400);

  const sendRes = await (
    await fetch(`${url}/agent/send`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ agent: 'claude', threadId: '__new__', prompt: 'Run a slow job' }),
    })
  ).json();
  assert.equal(sendRes.status, 'pending');
  assert.ok(sendRes.jobId);

  const stopRes = await (
    await fetch(`${url}/agent/stop`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ jobId: sendRes.jobId }),
    })
  ).json();
  assert.equal(stopRes.ok, true);
  assert.equal(stopRes.stopped, true);
  assert.equal(stopRes.status, 'aborted');

  const jobRes = await (
    await fetch(`${url}/agent/job`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ jobId: sendRes.jobId }),
    })
  ).json();
  assert.equal(jobRes.status, 'aborted');
});

test('runSecondLook accepts antigravity as an independent reviewer', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermes-second-look-agy-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const agyStub = path.join(dir, 'agy-stub.cjs');
  fs.writeFileSync(
    agyStub,
    `process.stdout.write(JSON.stringify({ conversationId: 'conv-agy-1', response: '结论：无严重问题。' }));\n`,
    'utf8',
  );
  const res = await runSecondLook(
    {
      selfAgent: 'codex',
      reviewers: ['antigravity'],
      contextSummary: 'Edited voice caption logic',
      focus: 'Check speaker separation',
    },
    { agyCli: agyStub, antigravityDir: dir },
  );
  assert.equal(res.reviews.length, 1);
  assert.equal(res.reviews[0].agentId, 'antigravity');
  assert.equal(res.reviews[0].displayName, 'Antigravity');
  assert.equal(res.reviews[0].ok, true);
  assert.match(res.reviews[0].opinion, /结论/);
});

test('HiveRoomStore accumulates multi-step progressLog into member.liveText while filtering raw JSON', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermes-room-progress-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const stub = path.join(dir, 'progress-claude.cjs');
  fs.writeFileSync(
    stub,
    [
      `console.log('{"type":"system","raw":true}');`,
      `console.log('Step 1: Inspecting voice bridge');`,
      `setTimeout(() => console.log('Step 2: Patching caption filter'), 180);`,
      `setTimeout(() => console.log('Step 3: ' + 'x'.repeat(500)), 360);`,
      `setTimeout(() => console.log('Done!'), 900);`,
    ].join('\n'),
    'utf8',
  );
  const store = new HiveRoomStore({
    directory: dir,
    desktop: null,
    agentOpts: { claudeCli: stub, claudeDir: dir },
  });
  const room = store.create({
    title: 'Progress Test',
    mode: 'collaborate',
    members: [
      { agentId: 'claude', label: 'Claude', permissionMode: 'ask' },
      { agentId: 'dsh', label: 'DSH', permissionMode: 'ask' },
    ],
    goal: 'Inspect progress accumulation',
  });

  let sawRichLiveText = false;
  for (let i = 0; i < 20; i += 1) {
    await new Promise(r => setTimeout(r, 80));
    const snap = store.get(room.id);
    const live = snap.members[0]?.liveText || '';
    if (live.includes('Step 1') && live.includes('Step 2') && !live.includes('{"type":"system"')) {
      sawRichLiveText = true;
      break;
    }
  }
  store.stop(room.id);
  assert.equal(sawRichLiveText, true, 'expected accumulated non-JSON progress steps in member.liveText');
});

test('saveUploadedHiveFile prunes expired upload attachments older than 7 days', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermes-upload-prune-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const stalePath = path.join(dir, '20200101-stale.txt');
  const freshPath = path.join(dir, 'recent.txt');
  fs.writeFileSync(stalePath, 'old');
  fs.writeFileSync(freshPath, 'fresh');
  const tenDaysAgo = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000);
  fs.utimesSync(stalePath, tenDaysAgo, tenDaysAgo);

  const saved = saveUploadedHiveFile({
    name: 'new.txt',
    mimeType: 'text/plain',
    base64: Buffer.from('hello', 'utf8').toString('base64'),
  }, dir);

  assert.equal(fs.existsSync(stalePath), false, 'expired attachment must be pruned');
  assert.equal(fs.existsSync(freshPath), true, 'recent attachment must be kept');
  assert.equal(fs.existsSync(saved.path), true, 'new attachment must be written');
});
