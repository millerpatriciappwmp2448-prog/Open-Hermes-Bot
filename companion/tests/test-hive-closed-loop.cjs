'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { WorkspaceStore } = require('../workspaces.cjs');
const { HiveRoomStore, parseDelegations, detectPendingAsk } = require('../hiveRooms.cjs');

test('WorkspaceStore browses real directories, validates on add, and persists add/remove', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermes-ws-test-'));
  const projectA = path.join(tmpDir, 'ProjectA');
  fs.mkdirSync(projectA, { recursive: true });

  try {
    const store = new WorkspaceStore({ directory: tmpDir });

    // Browse tmpDir should list ProjectA
    const browsed = store.browse({ path: tmpDir });
    assert.equal(browsed.currentPath, path.resolve(tmpDir));
    assert.ok(browsed.entries.some(e => e.name === 'ProjectA' && e.path === projectA));

    // Adding a non-existent folder must throw HTTP 400
    assert.throws(
      () => store.add({ path: path.join(tmpDir, 'DoesNotExist') }),
      err => err && err.status === 400,
    );

    // Adding a real folder persists and appears in list()
    const added = store.add({ path: projectA, name: 'My Project A' }, [projectA]);
    assert.equal(added.workspace.name, 'My Project A');
    assert.ok(added.workspaces.some(w => w.path === projectA && w.custom === true && w.count === 1));

    // Reload from disk keeps custom workspace
    const reloaded = new WorkspaceStore({ directory: tmpDir });
    assert.ok(reloaded.list([]).some(w => w.path === projectA && w.name === 'My Project A'));

    // Removing deletes it cleanly
    const removed = reloaded.remove({ path: projectA }, []);
    assert.equal(removed.removed, true);
    assert.equal(reloaded.list([]).some(w => w.path === projectA), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('parseDelegations extracts @member and bracket subtasks for automatic dispatch', () => {
  const room = {
    members: [
      { seatId: 's1', agentId: 'codex', label: 'Codex' },
      { seatId: 's2', agentId: 'dsh', label: 'DSH' },
      { seatId: 's3', agentId: 'claude', label: 'Claude' },
    ],
  };
  const leaderReply = [
    '我已经梳理完主干方案，接下来按下面分工并行推进：',
    '- @DSH: 检查移动端单元测试覆盖并补充边界用例',
    '【派发给 Claude】审查 companion/server.cjs 的输入校验与异常处理',
    '@Codex: 这条是自己，应该忽略',
  ].join('\n');

  const parsed = parseDelegations(leaderReply, room, 's1');
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].member.seatId, 's2');
  assert.match(parsed[0].title, /单元测试/);
  assert.equal(parsed[1].member.seatId, 's3');
  assert.match(parsed[1].title, /server\.cjs/);
});

test('detectPendingAsk identifies explicit questions and CLI permission denials', () => {
  const q = detectPendingAsk('分析完毕。\n【等你决定】是否要覆盖旧配置文件？', false, 'ask');
  assert.equal(q.kind, 'question');
  assert.match(q.detail, /覆盖旧配置文件/);

  const p = detectPendingAsk('Error: command requires approval in interactive mode', true, 'ask');
  assert.equal(p.kind, 'permission');
});

test('HiveRoomStore supports stop, dynamic seat mode/rebind/swap/remove, and ask handling', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermes-room-test-'));
  try {
    const store = new HiveRoomStore({ directory: tmpDir });
    const room = store.create({
      title: '闭环测试群',
      mode: 'collaborate',
      members: [
        { agentId: 'codex', label: 'Codex', permissionMode: 'autoEdit' },
        { agentId: 'dsh', label: 'DSH', permissionMode: 'ask' },
      ],
    });
    assert.equal(room.members.length, 2);
    const [seatA, seatB] = room.members;

    // Dynamic permission update
    const moded = store.updateSeat(room.id, { seatId: seatB.seatId, action: 'mode', permissionMode: 'plan' });
    assert.equal(moded.members[1].permissionMode, 'plan');

    // Rebind session clears old sessionId
    const rebound = store.updateSeat(room.id, { seatId: seatA.seatId, action: 'rebind' });
    assert.equal(rebound.members[0].sessionId, '');

    // Swap agent preserves seatId
    const swapped = store.updateSeat(room.id, { seatId: seatB.seatId, action: 'swap', agentId: 'claude', label: 'Claude' });
    assert.equal(swapped.members[1].seatId, seatB.seatId);
    assert.equal(swapped.members[1].agentId, 'claude');

    // Stop marks room paused
    const stopped = store.stop(room.id);
    assert.equal(stopped.paused, true);

    // Removing seat keeps >= 1 member and rejects removing the last one
    const removed = store.updateSeat(room.id, { seatId: seatB.seatId, action: 'remove' });
    assert.equal(removed.members.length, 1);
    assert.throws(
      () => store.updateSeat(room.id, { seatId: seatA.seatId, action: 'remove' }),
      err => err && err.status === 400,
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

function makeFakeCli(tmpDir, name, jsBody) {
  const jsPath = path.join(tmpDir, `${name}.cjs`);
  fs.writeFileSync(jsPath, jsBody, 'utf8');
  return jsPath;
}

async function waitUntil(pred, timeoutMs = 6000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (pred()) return true;
    await new Promise(r => setTimeout(r, 40));
  }
  return false;
}

test('Claude room member persists created sessionId, extracts Diff, queues follow-ups without abort, and triggers 1-task final review', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermes-hive-persist-'));
  const claudeDir = path.join(tmpDir, 'claude-projects', 'projA');
  fs.mkdirSync(claudeDir, { recursive: true });
  const callLog = path.join(tmpDir, 'calls.log');

  const fakeClaude = makeFakeCli(
    tmpDir,
    'fake-claude',
    `
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
const stdin = fs.readFileSync(0, 'utf8');
fs.appendFileSync(${JSON.stringify(callLog)}, JSON.stringify({ args, stdin }) + '\\n');
const resumeIdx = args.indexOf('--resume');
const sid = resumeIdx >= 0 ? args[resumeIdx + 1] : 'claude-sess-persisted-1';
const jsonl = path.join(${JSON.stringify(claudeDir)}, sid + '.jsonl');
const lines = [
  JSON.stringify({ type: 'user', sessionId: sid, cwd: ${JSON.stringify(tmpDir)}, message: { content: 'task' } }),
  JSON.stringify({
    type: 'assistant',
    sessionId: sid,
    message: {
      content: [
        { type: 'tool_use', name: 'Edit', input: { file_path: 'src/demo.ts', old_string: 'a', new_string: 'b' } },
        { type: 'text', text: 'Done edit.' }
      ]
    }
  }),
];
fs.writeFileSync(jsonl, lines.join('\\n') + '\\n', 'utf8');
setTimeout(() => {
  if (stdin.includes('全部完成复核')) {
    console.log('全部完成 · 复核总结：无冲突，已通过。');
  } else if (stdin.includes('再补第二件')) {
    console.log('第二件也完成。');
  } else if (stdin.includes('先做第一件')) {
    console.log('第一件完成。');
  } else {
    console.log('已处理。');
  }
  process.exit(0);
}, 140);
`,
  );

  try {
    const store = new HiveRoomStore({
      directory: tmpDir,
      agentOpts: { claudeDir, claudeCli: fakeClaude },
    });
    const room = store.create({
      title: '持久化与排队测试',
      mode: 'collaborate',
      members: [
        { agentId: 'claude', label: 'ClaudeA', permissionMode: 'autoEdit' },
        { agentId: 'claude', label: 'ClaudeB', permissionMode: 'autoEdit' },
      ],
    });
    const [seatA, seatB] = room.members;

    // Dispatch 1 task to seatB, then immediately send a follow-up to seatB while busy (must queue, not abort!)
    store.addTask(room.id, { title: '先做第一件', assigneeSeatId: seatB.seatId });
    store.say(room.id, { text: '再补第二件', toSeatIds: [seatB.seatId] });

    const finished = await waitUntil(() => {
      const r = store.get(room.id);
      const hasFirst = r.messages.some(m => m.text.includes('第一件完成'));
      const hasSecond = r.messages.some(m => m.text.includes('第二件也完成'));
      const hasReview = r.messages.some(m => m.senderName.includes('复核总结'));
      return hasFirst && hasSecond && hasReview;
    }, 8000);
    assert.equal(finished, true, 'expected queued messages and 1-task auto final review to complete');

    const finalRoom = store.get(room.id);
    const updatedB = finalRoom.members.find(m => m.seatId === seatB.seatId);
    assert.equal(updatedB.sessionId, 'claude-sess-persisted-1', 'sessionId must be persisted onto seat');
    assert.equal(finalRoom.tasks[0].status, 'done');
    assert.deepEqual(finalRoom.tasks[0].madeFiles, ['src/demo.ts'], 'madeFiles must be extracted from persisted session');

    // Verify second call to seatB used --resume with the persisted sessionId
    const calls = fs.readFileSync(callLog, 'utf8').trim().split('\n').map(l => JSON.parse(l));
    const resumedCall = calls.find(c => c.stdin.includes('再补第二件'));
    assert.ok(resumedCall, 'expected follow-up call to run');
    assert.ok(resumedCall.args.includes('--resume'), 'follow-up must pass --resume');
    assert.ok(resumedCall.args.includes('claude-sess-persisted-1'), 'follow-up must reuse persisted sessionId');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Codex desktop polling timeout does NOT falsely mark task/member done or trigger final review', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermes-codex-timeout-'));
  const fakeDesktop = {
    async send() { return { ok: true }; },
    async read() { return { thread: { id: 'thread-desktop-1', title: 'Test', status: { type: 'active' } }, turns: [] }; },
  };
  try {
    const store = new HiveRoomStore({
      directory: tmpDir,
      desktop: fakeDesktop,
      agentOpts: { codexDesktopPollTimeoutMs: 120, codexDesktopPollIntervalMs: 30 },
    });
    const room = store.create({
      title: 'Codex超时测试',
      mode: 'collaborate',
      members: [
        { agentId: 'codex', label: 'Codex', sessionId: 'thread-desktop-1' },
        { agentId: 'claude', label: 'Claude' },
      ],
    });
    store.addTask(room.id, { title: '耗时编译任务', assigneeSeatId: room.members[0].seatId });

    const donePolling = await waitUntil(() => {
      const r = store.get(room.id);
      return r.messages.some(m => m.text.includes('仍在后台执行中'));
    }, 3000);
    assert.equal(donePolling, true);

    const after = store.get(room.id);
    assert.notEqual(after.members[0].status, 'done', 'timed out member must not be marked done');
    assert.equal(after.tasks[0].status, 'doing', 'timed out task must stay doing');
    assert.equal(after.finalReviewedCount, 0, 'final review must not fire on timed out task');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Each mode persists activeEachRound and creates real per-member tasks on the room board', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermes-each-persist-'));
  const slowCli = makeFakeCli(tmpDir, 'slow', 'setTimeout(() => { console.log("ok"); process.exit(0); }, 2000);');
  try {
    const store = new HiveRoomStore({
      directory: tmpDir,
      agentOpts: { claudeCli: slowCli },
    });
    const room = store.create({
      title: '各想各的持久化测试',
      mode: 'each',
      members: [
        { agentId: 'claude', label: 'Claude1' },
        { agentId: 'claude', label: 'Claude2' },
      ],
      goal: '对比两种架构方案的优缺点',
    });

    const onDisk = JSON.parse(fs.readFileSync(path.join(tmpDir, 'hive-rooms.json'), 'utf8')).find(r => r.id === room.id);
    assert.ok(onDisk.activeEachRound, 'activeEachRound must be persisted to disk');
    assert.equal(onDisk.activeEachRound.pendingSeatIds.length, 2);
    assert.equal(onDisk.tasks.length, 2, 'each mode should create per-member tasks on board');
    store.stop(room.id);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Each mode keeps individual answers on the board and posts only one unified synthesis message to room chat', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermes-each-blind-'));
  const fakeCli = makeFakeCli(
    tmpDir,
    'each-cli',
    `
const fs = require('node:fs');
const stdin = fs.readFileSync(0, 'utf8');
setTimeout(() => {
  if (stdin.includes('自动合成结论')) {
    console.log('统一最终合成结论：综合两份方案，推荐方案A。');
  } else if (stdin.includes('你是 Claude1')) {
    console.log('Claude1 独立方案：推荐方案A。');
  } else {
    console.log('Claude2 独立方案：补充风险点B。');
  }
  process.exit(0);
}, 60);
`,
  );
  try {
    const store = new HiveRoomStore({
      directory: tmpDir,
      agentOpts: { claudeCli: fakeCli },
    });
    const room = store.create({
      title: '盲评合成测试',
      mode: 'each',
      members: [
        { agentId: 'claude', label: 'Claude1' },
        { agentId: 'claude', label: 'Claude2' },
      ],
      goal: '评估方案A与方案B',
    });

    const done = await waitUntil(() => {
      const r = store.get(room.id);
      return r.messages.some(m => m.senderType === 'agent' && m.senderName.includes('合成结论'));
    }, 5000);
    assert.equal(done, true, 'expected unified synthesis message to be posted');

    const finalRoom = store.get(room.id);
    const agentMsgs = finalRoom.messages.filter(m => m.senderType === 'agent');
    assert.equal(agentMsgs.length, 1, 'only the unified synthesis should be posted as an agent message in each mode');
    assert.match(agentMsgs[0].text, /统一最终合成结论/);
    assert.equal(finalRoom.tasks.length, 2);
    assert.ok(finalRoom.tasks.every(t => t.status === 'done' && t.result.length > 0), 'each member result must be stored on board tasks');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('HiveRoomStore restart recovery clears stale working/doing/activeEachRound state', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermes-restart-rec-'));
  try {
    const staleRoom = [{
      id: 'hive-stale-1',
      title: '重启前运行中',
      mode: 'each',
      paused: false,
      leaderSeatId: 's1',
      activeEachRound: { id: 'r1', prompt: 'q', pendingSeatIds: ['s1', 's2'], replies: [] },
      members: [
        { seatId: 's1', agentId: 'claude', label: 'Claude', sessionId: '', status: 'working', doing: 'running', liveText: '...', queuedCount: 2 },
        { seatId: 's2', agentId: 'dsh', label: 'DSH', sessionId: '', status: 'idle', doing: '', liveText: '', queuedCount: 0 },
      ],
      tasks: [
        { id: 't1', title: '任务1', assigneeSeatId: 's1', assigneeLabel: 'Claude', status: 'doing', createdAt: 1, updatedAt: 1 },
      ],
      pendingAsks: [],
      messages: [],
      createdAt: 1,
      updatedAt: 1,
    }];
    fs.writeFileSync(path.join(tmpDir, 'hive-rooms.json'), JSON.stringify(staleRoom), 'utf8');

    const store = new HiveRoomStore({ directory: tmpDir });
    const recovered = store.get('hive-stale-1');
    assert.equal(recovered.paused, true);
    assert.equal(recovered.activeEachRound, null);
    assert.equal(recovered.members[0].status, 'idle');
    assert.equal(recovered.members[0].queuedCount, 0);
    assert.equal(recovered.tasks[0].status, 'open');
    assert.ok(recovered.messages.some(m => m.text.includes('已重启')));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Each mode member timeout still settles pendingSeatIds and allows remaining answer to surface', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermes-each-timeout-'));
  const fastClaude = makeFakeCli(tmpDir, 'fast-claude', 'console.log("Claude 独立结论完成");');
  const slowDesktop = {
    async send() { return { ok: true }; },
    async read() { return { thread: { id: 'codex-t1', title: 'T', status: { type: 'active' } }, turns: [] }; },
  };
  try {
    const store = new HiveRoomStore({
      directory: tmpDir,
      desktop: slowDesktop,
      agentOpts: { claudeCli: fastClaude, codexDesktopPollTimeoutMs: 120, codexDesktopPollIntervalMs: 30 },
    });
    const room = store.create({
      title: '超时不卡死测试',
      mode: 'each',
      members: [
        { agentId: 'codex', label: 'Codex', sessionId: 'codex-t1' },
        { agentId: 'claude', label: 'Claude' },
      ],
      goal: '测试一员超时',
    });

    const settled = await waitUntil(() => {
      const r = store.get(room.id);
      return r.activeEachRound === null && r.messages.some(m => m.text.includes('Claude 独立结论完成'));
    }, 4000);
    assert.equal(settled, true, 'each round must settle even if one member times out');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('listCodexDiskSessions filters out internal subagent thread_spawn rollouts', () => {
  const { listCodexDiskSessions } = require('../localAgents.cjs');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermes-codex-sub-'));
  const sessDir = path.join(tmpDir, 'sessions', '2026', '12', '19');
  fs.mkdirSync(sessDir, { recursive: true });
  try {
    fs.writeFileSync(
      path.join(sessDir, 'rollout-2026-12-19T00-00-00-11111111-1111-1111-1111-111111111111.jsonl'),
      JSON.stringify({ type: 'session_meta', payload: { id: '11111111-1111-1111-1111-111111111111', cwd: tmpDir, source: 'vscode', originator: 'Codex Desktop' } }) + '\n' +
      JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '真实主会话' }] } }) + '\n',
      'utf8',
    );
    fs.writeFileSync(
      path.join(sessDir, 'rollout-2026-12-19T00-00-01-22222222-2222-2222-2222-222222222222.jsonl'),
      JSON.stringify({ type: 'session_meta', payload: { id: '22222222-2222-2222-2222-222222222222', cwd: tmpDir, source: { subagent: { thread_spawn: { parent_thread_id: '11111111-1111-1111-1111-111111111111' } } }, agent_nickname: 'Plato' } }) + '\n',
      'utf8',
    );
    const list = listCodexDiskSessions({ codexSessionsDir: path.join(tmpDir, 'sessions') });
    assert.equal(list.length, 1);
    assert.equal(list[0].id, '11111111-1111-1111-1111-111111111111');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Antigravity transcript parsing strips ADDITIONAL_METADATA, extracts real project, and folds tool steps', () => {
  const { listAntigravitySessions, readAntigravitySession, readCodexDiskSession } = require('../localAgents.cjs');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermes-agy-clean-'));
  const projDir = path.join(tmpDir, 'MyCoolApp');
  fs.mkdirSync(path.join(projDir, '.git'), { recursive: true });
  const brainDir = path.join(tmpDir, 'brain');
  const convId = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
  const logsDir = path.join(brainDir, convId, '.system_generated', 'logs');
  fs.mkdirSync(logsDir, { recursive: true });
  const codexDir = path.join(tmpDir, 'codex-sessions', '2026', '12', '19');
  fs.mkdirSync(codexDir, { recursive: true });
  try {
    const fileInProj = path.join(projDir, 'src', 'index.ts');
    const transcript = [
      JSON.stringify({
        type: 'USER_INPUT',
        source: 'USER_EXPLICIT',
        content: '<USER_REQUEST>\n帮我修复首页样式\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nThe current local time is: 2026-12-19T12:00:00+08:00.\n</ADDITIONAL_METADATA>',
      }),
      JSON.stringify({
        type: 'PLANNER_RESPONSE',
        source: 'MODEL',
        model: 'gemini-4-neon-high',
        content: '正在查看首页文件。',
        tool_calls: [{ name: 'read_file', args: { Path: JSON.stringify(fileInProj) } }],
      }),
      JSON.stringify({
        type: 'PLANNER_RESPONSE',
        source: 'MODEL',
        model: 'gemini-4-neon-high',
        content: '首页样式已修复完成！',
      }),
    ].join('\n');
    fs.writeFileSync(path.join(logsDir, 'transcript.jsonl'), transcript, 'utf8');

    const sessions = listAntigravitySessions({ antigravityDir: brainDir });
    assert.equal(sessions.length, 1);
    assert.equal(sessions[0].title, '帮我修复首页样式');
    assert.ok(!sessions[0].title.includes('The current local time'), 'title must not leak ADDITIONAL_METADATA');
    assert.equal(sessions[0].project, 'MyCoolApp');
    assert.equal(sessions[0].cwd, projDir);

    const detail = readAntigravitySession(convId, { antigravityDir: brainDir });
    assert.equal(detail.cwd, projDir);
    assert.equal(detail.messages[0].content, '帮我修复首页样式');
    assert.equal(detail.messages[1].phase, 'progress');
    assert.equal(detail.messages[2].phase, 'final');

    // Verify readCodexDiskSession strips AGENTS.md injected user header
    const codexId = '33333333-3333-3333-3333-333333333333';
    fs.writeFileSync(
      path.join(codexDir, `rollout-2026-12-19T00-00-00-${codexId}.jsonl`),
      JSON.stringify({ type: 'session_meta', payload: { id: codexId, cwd: projDir, source: 'vscode' } }) + '\n' +
      JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '# AGENTS.md instructions for repo\n<INSTRUCTIONS>big</INSTRUCTIONS>' }] } }) + '\n' +
      JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '真实用户问题' }] } }) + '\n',
      'utf8',
    );
    const codexDetail = readCodexDiskSession(codexId, { codexSessionsDir: path.join(tmpDir, 'codex-sessions') });
    assert.equal(codexDetail.messages.length, 1);
    assert.equal(codexDetail.messages[0].content, '真实用户问题');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('HiveRoomStore seat rename keeps session uninterrupted and supports Chinese & multi-word @mentions', () => {
  const { matchMentionedMembers } = require('../hiveRooms.cjs');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermes-rename-'));
  try {
    const store = new HiveRoomStore({ directory: tmpDir });
    const room = store.create({
      title: '改名与多词提及测试',
      mode: 'collaborate',
      members: [
        { agentId: 'codex', label: 'Codex', sessionId: 'sess-keep-1' },
        { agentId: 'claude', label: 'Claude', sessionId: 'sess-keep-2' },
        { agentId: 'dsh', label: 'DSH', sessionId: 'sess-keep-3' },
      ],
    });
    const seat1 = room.members[0].seatId;
    const seat2 = room.members[1].seatId;
    const seat3 = room.members[2].seatId;

    // Assign a task to seat2 first, then rename seat2 to a multi-word Chinese/English name.
    const withTask = store.addTask(room.id, { title: '审查轮盘交互', assigneeSeatId: seat2 });
    const renamed = store.updateSeat(room.id, { seatId: seat2, action: 'rename', label: 'Claude 审查官' });
    const updatedSeat2 = renamed.members.find(m => m.seatId === seat2);
    assert.equal(updatedSeat2.label, 'Claude 审查官');
    assert.equal(updatedSeat2.sessionId, 'sess-keep-2', 'rename must keep active sessionId uninterrupted');
    assert.equal(renamed.tasks.find(t => t.id === withTask.tasks[0].id).assigneeLabel, 'Claude 审查官');

    // Rename seat1 to Chinese multi-word nickname and seat3 to plain "Claude" to verify longest-prefix match!
    store.updateSeat(room.id, { seatId: seat1, action: 'rename', label: '前端 架构师' });
    const finalRoom = store.updateSeat(room.id, { seatId: seat3, action: 'rename', label: 'Claude' });

    // Reject duplicate nickname (case-insensitive)
    assert.throws(
      () => store.updateSeat(room.id, { seatId: seat1, action: 'rename', label: 'claude' }),
      /已有成员/,
    );

    // Longest-prefix matching: "@Claude 审查官" must match ONLY seat2, NOT seat3 ("Claude")!
    const hitReview = matchMentionedMembers('请 @Claude 审查官 看看这个改动', finalRoom.members);
    assert.deepEqual(hitReview.map(m => m.seatId), [seat2]);

    // Multi-word Chinese @mention + delegation parsing
    const hitBoth = matchMentionedMembers('@前端 架构师 和 @Claude 审查官 一起核对', finalRoom.members);
    assert.deepEqual(hitBoth.map(m => m.seatId), [seat1, seat2]);

    const delegations = parseDelegations(
      '- @前端 架构师：重构单环水晶轮盘样式\n- @Claude 审查官: 检查并发状态机边界',
      finalRoom,
      seat3,
    );
    assert.equal(delegations.length, 2);
    assert.equal(delegations[0].member.seatId, seat1);
    assert.equal(delegations[0].title, '重构单环水晶轮盘样式');
    assert.equal(delegations[1].member.seatId, seat2);
    assert.equal(delegations[1].title, '检查并发状态机边界');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Antigravity CLI (agy) enables interactive mode and streams stream-json replies', async () => {
  const { discoverLocalAgents, sendAntigravityMessage, listAgentSessions } = require('../localAgents.cjs');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermes-agy-cli-'));
  try {
    const brainDir = path.join(tmpDir, 'brain');
    const existingId = '44444444-4444-4444-4444-444444444444';
    const logsDir = path.join(brainDir, existingId, '.system_generated', 'logs');
    fs.mkdirSync(logsDir, { recursive: true });
    fs.writeFileSync(
      path.join(logsDir, 'transcript.jsonl'),
      JSON.stringify({ type: 'USER_INPUT', source: 'USER_EXPLICIT', content: '已有会话' }) + '\n',
      'utf8',
    );
    const fakeAgy = path.join(tmpDir, 'fake-agy.js');
    fs.writeFileSync(
      fakeAgy,
      `const fs = require('node:fs');
const args = process.argv.slice(2);
const stdin = fs.readFileSync(0, 'utf8').trim();
const input = JSON.parse(stdin);
const convIdx = args.indexOf('--conversation');
const convId = convIdx >= 0 ? args[convIdx + 1] : '55555555-5555-5555-5555-555555555555';
console.log(JSON.stringify({ event: 'init', conversation_id: convId, init: { cwd: process.cwd() } }));
console.log(JSON.stringify({ event: 'step_update', step_update: { conversation_id: convId, state: 'ACTIVE', step_type: 'agent_response', text_delta: '收到：' } }));
console.log(JSON.stringify({ event: 'result', result: { conversation_id: convId, status: 'SUCCESS', response: '收到：' + input.message.content + ' | args=' + args.join(' ') } }));
`,
      'utf8',
    );

    const discovered = discoverLocalAgents({
      desktopAvailable: false,
      claudeDir: path.join(tmpDir, 'empty-c'),
      dshDir: path.join(tmpDir, 'empty-d'),
      antigravityDir: brainDir,
      claudeCli: null,
      dshCli: null,
      agyCli: fakeAgy,
    });
    const agyAgent = discovered.agents.find(a => a.agentId === 'antigravity');
    assert.equal(agyAgent.online, true);
    assert.equal(agyAgent.readOnly, false);

    const listed = listAgentSessions('antigravity', { antigravityDir: brainDir, agyCli: fakeAgy });
    assert.equal(listed.readOnly, false);
    assert.equal(listed.threads[0].readOnly, false);

    const progress = [];
    const resumed = await sendAntigravityMessage({
      threadId: existingId,
      prompt: '继续优化',
      model: 'gemini-4-neon-high',
      permissionMode: 'fullAuto',
      antigravityDir: brainDir,
      antigravityService: null,
      agyCli: fakeAgy,
      onProgress: info => progress.push(info),
    });
    assert.equal(resumed.status, 'sent');
    assert.equal(resumed.sessionId, existingId);
    assert.match(resumed.reply, /收到：继续优化/);
    assert.match(resumed.reply, /--conversation 44444444-4444-4444-4444-444444444444/);
    assert.match(resumed.reply, /--model gemini-4-neon-high/);
    assert.match(resumed.reply, /--dangerously-skip-permissions/);
    assert.ok(progress.length >= 1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('sendCodexCliMessage auto-continues in a fresh session when Codex Desktop locks the thread store', async () => {
  const { sendCodexCliMessage } = require('../localAgents.cjs');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermes-codex-lock-'));
  try {
    const sessionsDir = path.join(tmpDir, 'codex-sessions');
    fs.mkdirSync(sessionsDir, { recursive: true });
    const lockedId = '01a145c1-447b-73e1-bda6-ca3768725a7f';
    fs.writeFileSync(
      path.join(sessionsDir, `rollout-2026-12-20T00-00-00-${lockedId}.jsonl`),
      JSON.stringify({ type: 'session_meta', payload: { id: lockedId, cwd: tmpDir } }) + '\n' +
      JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '之前聊的 failover 问题' }] } }) + '\n',
      'utf8',
    );
    const fakeCodex = path.join(tmpDir, 'fake-codex.js');
    fs.writeFileSync(
      fakeCodex,
      `const fs = require('node:fs');
const args = process.argv.slice(2);
const stdin = fs.readFileSync(0, 'utf8');
if (args[1] === 'resume') {
  console.error('2026-12-20T02:19:34Z ERROR codex_core::session::session: failed to initialize thread persistence: thread-store conflict: thread ${lockedId} already has an active writer');
  process.exit(1);
}
const outIdx = args.indexOf('-o');
if (outIdx >= 0 && args[outIdx + 1]) {
  fs.writeFileSync(args[outIdx + 1], '已自动续接：' + stdin.slice(-40).trim(), 'utf8');
}
console.error('session id: 99999999-9999-9999-9999-999999999999');
`,
      'utf8',
    );

    const res = await sendCodexCliMessage({
      threadId: lockedId,
      prompt: '测试看看还有什么问题',
      codexCli: fakeCodex,
      codexSessionsDir: sessionsDir,
    });
    assert.equal(res.status, 'sent');
    assert.equal(res.continuedFrom, lockedId);
    assert.equal(res.sessionId, '99999999-9999-9999-9999-999999999999');
    assert.match(res.reply, /已自动续接/);
    assert.match(res.reply, /测试看看还有什么问题/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('sendClaudeMessage parses stream-json progress, session_id, final result, and API errors', async () => {
  const { sendClaudeMessage } = require('../localAgents.cjs');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermes-claude-stream-'));
  try {
    const fakeClaudeOk = path.join(tmpDir, 'fake-claude-stream.js');
    fs.writeFileSync(
      fakeClaudeOk,
      `const fs = require('node:fs');
const args = process.argv.slice(2);
const stdin = fs.readFileSync(0, 'utf8').trim();
const sid = 'claude-stream-sess-42';
console.log(JSON.stringify({ type: 'system', subtype: 'init', session_id: sid }));
console.log(JSON.stringify({ type: 'system', subtype: 'thinking_tokens', estimated_tokens: 128, session_id: sid }));
console.log(JSON.stringify({ type: 'assistant', session_id: sid, message: { content: [{ type: 'tool_use', name: 'Read', input: { file_path: 'a.ts' } }] } }));
console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, session_id: sid, result: '审查完成：' + stdin + ' | fmt=' + args.includes('stream-json') }));
`,
      'utf8',
    );
    const progressLines = [];
    const okRes = await sendClaudeMessage({
      threadId: '__new__',
      prompt: '检查项目',
      model: 'auto/deepseek-v4.1-flash[1m]',
      claudeDir: tmpDir,
      claudeCli: fakeClaudeOk,
      onProgress: info => progressLines.push(info.lastLine),
    });
    assert.equal(okRes.status, 'sent');
    assert.equal(okRes.sessionId, 'claude-stream-sess-42');
    assert.match(okRes.reply, /审查完成：检查项目 \| fmt=true/);
    assert.ok(progressLines.some(l => /深度思考/.test(l)));
    assert.ok(progressLines.some(l => /正在调用 Read/.test(l)));

    const fakeClaudeErr = path.join(tmpDir, 'fake-claude-err.js');
    fs.writeFileSync(
      fakeClaudeErr,
      `console.log(JSON.stringify({ type: 'result', subtype: 'error', is_error: true, api_error_status: 502, result: 'Upstream 502 EOF' }));\n`,
      'utf8',
    );
    await assert.rejects(
      () => sendClaudeMessage({
        threadId: '__new__',
        prompt: '检查项目',
        claudeDir: tmpDir,
        claudeCli: fakeClaudeErr,
      }),
      /Upstream 502 EOF \(HTTP 502\)/,
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('sendCodexCliMessage auto-continues in a fresh session when thread/resume fails with source changed (-32600)', async () => {
  const { sendCodexCliMessage } = require('../localAgents.cjs');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermes-codex-src-changed-'));
  try {
    const sessionsDir = path.join(tmpDir, 'codex-sessions');
    fs.mkdirSync(sessionsDir, { recursive: true });
    const oldId = '01a26940-2042-7e71-83d6-a41c2d982929';
    fs.writeFileSync(
      path.join(sessionsDir, `rollout-2026-12-20T00-00-00-${oldId}.jsonl`),
      JSON.stringify({ type: 'session_meta', payload: { id: oldId, cwd: tmpDir } }) + '\n' +
      JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '之前聊的软件评审' }] } }) + '\n',
      'utf8',
    );
    const fakeCodex = path.join(tmpDir, 'fake-codex-src.js');
    fs.writeFileSync(
      fakeCodex,
      `const fs = require('node:fs');
const args = process.argv.slice(2);
const stdin = fs.readFileSync(0, 'utf8');
if (args[1] === 'resume') {
  console.error('Error: thread/resume: thread/resume failed: thread source changed during resume; retry with the current thread ID or path (code -32600)');
  process.exit(1);
}
const outIdx = args.indexOf('-o');
if (outIdx >= 0 && args[outIdx + 1]) {
  fs.writeFileSync(args[outIdx + 1], '来源切换后已续接：' + stdin.slice(-30).trim(), 'utf8');
}
console.error('session id: 88888888-8888-8888-8888-888888888888');
`,
      'utf8',
    );

    const res = await sendCodexCliMessage({
      threadId: oldId,
      prompt: '怎么样了',
      codexCli: fakeCodex,
      codexSessionsDir: sessionsDir,
    });
    assert.equal(res.status, 'sent');
    assert.equal(res.continuedFrom, oldId);
    assert.equal(res.sessionId, '88888888-8888-8888-8888-888888888888');
    assert.match(res.reply, /来源切换后已续接/);
    assert.match(res.reply, /怎么样了/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('deleteAgentSession removes Codex, Claude, DSH, and Antigravity sessions from local disk cleanly', () => {
  const { deleteAgentSession } = require('../localAgents.cjs');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermes-del-sess-'));
  try {
    // 1. Codex rollout + session_index.jsonl
    const codexRoot = path.join(tmpDir, '.codex');
    const codexSessDir = path.join(codexRoot, 'sessions', '2026', '12');
    fs.mkdirSync(codexSessDir, { recursive: true });
    const cid = '11111111-2222-3333-4444-555555555555';
    const cFile1 = path.join(codexSessDir, `rollout-2026-12-20-${cid}.jsonl`);
    const cFile2 = path.join(codexSessDir, `rollout-2026-12-20-${cid}_sub.jsonl`);
    fs.writeFileSync(cFile1, '{}\n');
    fs.writeFileSync(cFile2, '{}\n');
    const idxFile = path.join(codexRoot, 'session_index.jsonl');
    fs.writeFileSync(idxFile, JSON.stringify({ id: cid, thread_name: 'ToDelete' }) + '\n' + JSON.stringify({ id: 'keep-id', thread_name: 'Keep' }) + '\n');
    const cRes = deleteAgentSession('codex', cid, { codexSessionsDir: path.join(codexRoot, 'sessions') });
    assert.equal(cRes.deleted, true);
    assert.equal(cRes.removedCount, 2);
    assert.equal(fs.existsSync(cFile1), false);
    assert.equal(fs.existsSync(cFile2), false);
    assert.doesNotMatch(fs.readFileSync(idxFile, 'utf8'), new RegExp(cid));
    assert.match(fs.readFileSync(idxFile, 'utf8'), /keep-id/);

    // 2. Claude jsonl + sidecar dir
    const claudeProj = path.join(tmpDir, 'claude', 'proj1');
    fs.mkdirSync(path.join(claudeProj, 'claude-del-1'), { recursive: true });
    const clFile = path.join(claudeProj, 'claude-del-1.jsonl');
    fs.writeFileSync(clFile, '{}\n');
    const clRes = deleteAgentSession('claude', 'claude-del-1', { claudeDir: path.join(tmpDir, 'claude') });
    assert.equal(clRes.deleted, true);
    assert.equal(fs.existsSync(clFile), false);
    assert.equal(fs.existsSync(path.join(claudeProj, 'claude-del-1')), false);

    // 3. DSH session dir
    const dshSessDir = path.join(tmpDir, 'dsh', 'ws1', 'dsh-del-1');
    fs.mkdirSync(dshSessDir, { recursive: true });
    fs.writeFileSync(path.join(dshSessDir, 'session.v4.jsonl.zstd'), 'fake');
    const dRes = deleteAgentSession('dsh', 'dsh-del-1', { dshDir: path.join(tmpDir, 'dsh') });
    assert.equal(dRes.deleted, true);
    assert.equal(fs.existsSync(dshSessDir), false);

    // 4. Antigravity conversation dir
    const agyDir = path.join(tmpDir, 'agy');
    const agyConv = path.join(agyDir, 'agy-del-1');
    fs.mkdirSync(agyConv, { recursive: true });
    fs.writeFileSync(path.join(agyConv, 'meta.json'), '{}');
    const aRes = deleteAgentSession('antigravity', 'agy-del-1', { antigravityDir: agyDir });
    assert.equal(aRes.deleted, true);
    assert.equal(fs.existsSync(agyConv), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('HiveRoomStore retries bare OK reply from resumed thread in a fresh session and saves fresh sessionId', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermes-bare-ok-'));
  try {
    const binDir = path.join(tmpDir, 'bin');
    fs.mkdirSync(binDir, { recursive: true });
    const fakeCodex = path.join(binDir, 'fake-codex.cjs');
    const callsLog = path.join(tmpDir, 'calls.log');
    const poisonedId = 'aaaaaaaa-1111-4111-8111-111111111111';
    const freshId = 'bbbbbbbb-2222-4222-8222-222222222222';
    fs.writeFileSync(fakeCodex, `
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(callsLog)}, JSON.stringify(args) + '\\n');
const outIdx = args.indexOf('-o');
const outFile = outIdx >= 0 ? args[outIdx + 1] : '';
const isResume = args.includes('resume');
if (isResume) {
  if (outFile) fs.writeFileSync(outFile, 'OK', 'utf8');
  console.error('session id: ${poisonedId}');
  console.log('OK');
} else {
  if (outFile) fs.writeFileSync(outFile, '结论：已完成全面项目审查，发现 2 处边界问题。', 'utf8');
  console.error('session id: ${freshId}');
  console.log('结论：已完成全面项目审查，发现 2 处边界问题。');
}
`, 'utf8');
    const wrapper = process.platform === 'win32'
      ? path.join(binDir, 'codex.cmd')
      : path.join(binDir, 'codex');
    if (process.platform === 'win32') {
      fs.writeFileSync(wrapper, `@echo off\r\n"${process.execPath}" "${fakeCodex}" %*\r\n`, 'utf8');
    } else {
      fs.writeFileSync(wrapper, `#!/bin/sh\nexec "${process.execPath}" "${fakeCodex}" "$@"\n`, 'utf8');
      fs.chmodSync(wrapper, 0o755);
    }

    const store = new HiveRoomStore({
      directory: tmpDir,
      agentOpts: { codexCli: wrapper },
    });
    const room = store.create({
      title: 'OK 自愈测试',
      mode: 'each',
      members: [
        { agentId: 'codex', label: 'Codex', sessionId: 'aaaaaaaa-1111-4111-8111-111111111111', sessionSource: 'cli', permissionMode: 'autoEdit' },
        { agentId: 'claude', label: 'Claude', permissionMode: 'autoEdit' },
      ],
    });
    const codexSeat = room.members[0];
    store._dispatchToSeat(room, codexSeat, '请全面审查项目代码并列出所有关键问题与修复建议', null, {});

    const deadline = Date.now() + 8000;
    while (Date.now() < deadline && codexSeat.status === 'working') {
      await new Promise(r => setTimeout(r, 80));
    }
    const calls = fs.readFileSync(callsLog, 'utf8').trim().split('\n').filter(Boolean);
    assert.equal(calls.length, 2, 'Expected initial resume call + 1 clean fresh-session retry');
    assert.equal(codexSeat.sessionId, 'bbbbbbbb-2222-4222-8222-222222222222');
    const lastAgentMsg = [...room.messages].reverse().find(m => m.senderType === 'agent');
    assert.match(lastAgentMsg?.text || '', /全面项目审查/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Antigravity live activity ignores ERROR/SYSTEM DONE states and resolves desktop projectId & tail cwd', async () => {
  const { listAntigravitySessions, listAntigravitySessionsAsync } = require('../localAgents.cjs');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermes-agy-running-proj-'));
  try {
    const brainDir = path.join(tmpDir, 'brain');
    const projA = path.join(tmpDir, 'AlphaProject');
    const projB = path.join(tmpDir, 'BetaRepo');
    fs.mkdirSync(path.join(projA, '.git'), { recursive: true });
    fs.mkdirSync(path.join(projB, '.git'), { recursive: true });

    // 1. Transcript ending in GENERIC ERROR must NOT be reported as running
    const errId = '11111111-2222-4333-8444-555555555551';
    fs.mkdirSync(path.join(brainDir, errId, '.system_generated', 'logs'), { recursive: true });
    fs.writeFileSync(
      path.join(brainDir, errId, '.system_generated', 'logs', 'transcript.jsonl'),
      JSON.stringify({ type: 'USER_INPUT', source: 'USER_EXPLICIT', content: '测试失败会话' }) + '\n' +
      JSON.stringify({ type: 'PLANNER_RESPONSE', tool_calls: [{ name: 'read_file', args: { Path: path.join(projA, 'src', 'a.ts') } }] }) + '\n' +
      JSON.stringify({ type: 'GENERIC', status: 'ERROR', content: 'Tool error' }) + '\n',
      'utf8',
    );

    // 2. Large transcript where workspace path only appears near the tail (>192KB) and ends with tool call
    const liveId = '11111111-2222-4333-8444-555555555552';
    fs.mkdirSync(path.join(brainDir, liveId, '.system_generated', 'logs'), { recursive: true });
    const bigPad = 'x'.repeat(210 * 1024);
    fs.writeFileSync(
      path.join(brainDir, liveId, '.system_generated', 'logs', 'transcript.jsonl'),
      JSON.stringify({ type: 'USER_INPUT', source: 'USER_EXPLICIT', content: '大文件项目定位 ' + bigPad }) + '\n' +
      JSON.stringify({ type: 'PLANNER_RESPONSE', status: 'DONE', tool_calls: [{ name: 'run_command', args: { CommandLine: `git status`, Cwd: projB } }] }) + '\n',
      'utf8',
    );

    const diskList = listAntigravitySessions({ antigravityDir: brainDir });
    const errItem = diskList.find(s => s.id === errId);
    const liveItem = diskList.find(s => s.id === liveId);
    assert.ok(errItem, 'error conversation listed');
    assert.equal(Boolean(errItem.running), false, 'errored Antigravity session must not be marked running');
    assert.equal(errItem.project, 'AlphaProject');
    assert.ok(liveItem, 'active conversation listed');
    assert.equal(liveItem.running, true);
    assert.equal(liveItem.project, 'BetaRepo');
    assert.equal(liveItem.cwd, projB);

    // 3. Desktop-only running entry with projectId resolves real project instead of generic "Antigravity"
    const http = require('node:http');
    const deskOnlyId = '11111111-2222-4333-8444-555555555553';
    const server = http.createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        conversations: [{
          id: deskOnlyId,
          annotations: { title: '桌面运行新任务' },
          metadata: { projectId: projA },
          state: { runState: 'RUN_STATE_RUNNING', updateTime: new Date().toISOString() },
        }],
      }));
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    try {
      const merged = await listAntigravitySessionsAsync({
        antigravityDir: brainDir,
        antigravityService: {
          address: `127.0.0.1:${port}`,
          csrf: 'csrf-test',
        },
      });
      const deskEntry = merged.find(s => s.id === deskOnlyId);
      assert.ok(deskEntry, 'desktop running entry surfaced');
      assert.equal(deskEntry.agentId, 'antigravity');
      assert.equal(deskEntry.running, true);
      assert.equal(deskEntry.project, 'AlphaProject');
      assert.equal(deskEntry.cwd, projA);
    } finally {
      await new Promise(resolve => server.close(resolve));
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('DSH running session detection handles active turn events, 8-min windows, projcache titles, terminal states, and subagent rollup', () => {
  const zlib = require('node:zlib');
  const { listDshSessions, readDshSession } = require('../localAgents.cjs');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermes-dsh-running-'));

  function writeZstdFrames(filePath, events, mtimeMs = Date.now()) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const frames = events.map(ev => zlib.zstdCompressSync(Buffer.from(JSON.stringify(ev) + '\n', 'utf8')));
    fs.writeFileSync(filePath, Buffer.concat(frames));
    const sec = mtimeMs / 1000;
    fs.utimesSync(filePath, sec, sec);
  }

  function writeProjCache(dshRoot, sessionId, title, cwd) {
    const cachePath = path.join(dshRoot, 'storages', 'session_projcache', 'sessions', `${sessionId}.json`);
    fs.mkdirSync(path.dirname(cachePath), { recursive: true });
    fs.writeFileSync(cachePath, JSON.stringify({
      record: {
        rows: {
          title: { val: title },
          workingDirectory: { val: cwd },
        },
      },
    }), 'utf8');
  }

  try {
    const dshRoot = path.join(tmpDir, 'dsh');
    const dshDir = path.join(dshRoot, 'sessions');
    const projAlpha = path.join(tmpDir, 'KugouVipPlugin');
    fs.mkdirSync(projAlpha, { recursive: true });
    const now = Date.now();

    // 1. Long multi-frame (.jsonl.zstd > 28 frames) session paused on job/registered 8 min ago
    const sLiveJob = '22222222-3333-4444-8555-666666666601';
    const fillerFrames = Array.from({ length: 30 }, () => ({ type: 'step/start', data: {} }));
    writeZstdFrames(
      path.join(dshDir, 'ws-a', sLiveJob, 'session.v4.jsonl.zstd'),
      [
        { type: 'session', id: sLiveJob, cwd: projAlpha },
        { type: 'user/message', data: { content: '开始构建酷狗插件' } },
        ...fillerFrames,
        { type: 'turn/start', data: {} },
        { type: 'step/start', data: {} },
        { type: 'job/registered', data: { label: 'node build.js' } },
      ],
      now - 8 * 60_000,
    );
    writeProjCache(dshRoot, sLiveJob, '酷狗VIP插件开发', projAlpha);

    // 2. Active sessions covering tool/result, step/end, turn/start, and reasoning-only assistant/message
    const sReasoning = '22222222-3333-4444-8555-666666666602';
    writeZstdFrames(
      path.join(dshDir, 'ws-a', sReasoning, 'session.v4.jsonl.zstd'),
      [
        { type: 'session', id: sReasoning, cwd: projAlpha },
        { type: 'user/message', data: { content: '分析推理过程' } },
        { type: 'assistant/message', data: { message: { role: 'assistant', content: [{ type: 'reasoning', text: '思考中' }] } } },
      ],
      now - 2_000,
    );

    const sToolResult = '22222222-3333-4444-8555-666666666603';
    writeZstdFrames(
      path.join(dshDir, 'ws-a', sToolResult, 'session.v4.jsonl.zstd'),
      [
        { type: 'session', id: sToolResult, cwd: projAlpha },
        { type: 'tool/call', data: { name: 'bash' } },
        { type: 'tool/result', data: { ok: true } },
      ],
      now - 3_000,
    );

    const sStepEnd = '22222222-3333-4444-8555-666666666604';
    writeZstdFrames(
      path.join(dshDir, 'ws-a', sStepEnd, 'session.v4.jsonl.zstd'),
      [
        { type: 'session', id: sStepEnd, cwd: projAlpha },
        { type: 'turn/start', data: {} },
        { type: 'step/end', data: {} },
      ],
      now - 4_000,
    );

    // 3. Terminal turn/end and header-only agent-preset/selected must NOT report running
    const sDone = '22222222-3333-4444-8555-666666666605';
    writeZstdFrames(
      path.join(dshDir, 'ws-a', sDone, 'session.v4.jsonl.zstd'),
      [
        { type: 'session', id: sDone, cwd: projAlpha },
        { type: 'user/message', data: { content: '已完成任务' } },
        { type: 'assistant/message', data: { message: { role: 'assistant', content: [{ type: 'text', text: '完成。' }] } } },
        { type: 'turn/end', data: {} },
      ],
      now - 1_000,
    );

    const sHeaderOnly = '22222222-3333-4444-8555-666666666606';
    writeZstdFrames(
      path.join(dshDir, 'ws-a', sHeaderOnly, 'session.v4.jsonl.zstd'),
      [
        { type: 'session', id: sHeaderOnly, cwd: projAlpha },
        { type: 'agent-preset/selected', data: { preset: 'default' } },
      ],
      now - 500,
    );

    // 4. Subagent rollup onto idle parent + hiding idle subagents
    const sParent = '22222222-3333-4444-8555-666666666607';
    writeZstdFrames(
      path.join(dshDir, 'ws-a', sParent, 'session.v4.jsonl.zstd'),
      [
        { type: 'session', id: sParent, cwd: projAlpha },
        { type: 'session/title', data: { title: '主控编排会话' } },
        { type: 'turn/end', data: {} },
      ],
      now - 30_000,
    );

    const sSubLive = '22222222-3333-4444-8555-666666666608';
    writeZstdFrames(
      path.join(dshDir, 'ws-a', sSubLive, 'session.v4.jsonl.zstd'),
      [
        { type: 'session', id: sSubLive, cwd: projAlpha, origin: 'subagent', delegationDepth: 1, parentSession: sParent },
        { type: 'subagent/descriptor', data: { label: '代码审计员' } },
        { type: 'tool/call', data: { name: 'read_file' } },
      ],
      now - 1_500,
    );

    const sSubIdle = '22222222-3333-4444-8555-666666666609';
    writeZstdFrames(
      path.join(dshDir, 'ws-a', sSubIdle, 'session.v4.jsonl.zstd'),
      [
        { type: 'session', id: sSubIdle, cwd: projAlpha, origin: 'subagent', delegationDepth: 1, parentSession: sParent },
        { type: 'subagent/descriptor', data: { label: '已完成子代理' } },
        { type: 'turn/end', data: {} },
      ],
      now - 10_000,
    );

    const listed = listDshSessions({ dshDir, dshCli: null, limit: 20 });
    const jobItem = listed.find(s => s.id === sLiveJob);
    assert.ok(jobItem, '8-min job/registered DSH session listed');
    assert.equal(jobItem.running, true);
    assert.equal(jobItem.status?.type, 'active');
    assert.equal(jobItem.title, '酷狗VIP插件开发');
    assert.equal(jobItem.project, 'KugouVipPlugin');
    assert.match(jobItem.doing, /node build\.js/);

    assert.equal(listed.find(s => s.id === sReasoning)?.running, true, 'reasoning-only assistant/message counts as running');
    assert.equal(listed.find(s => s.id === sToolResult)?.running, true, 'tool/result counts as running');
    assert.equal(listed.find(s => s.id === sStepEnd)?.running, true, 'step/end counts as running');

    assert.equal(Boolean(listed.find(s => s.id === sDone)?.running), false, 'turn/end session must be idle');
    assert.equal(Boolean(listed.find(s => s.id === sHeaderOnly)?.running), false, 'header-only session must be idle');

    const parentItem = listed.find(s => s.id === sParent);
    assert.ok(parentItem, 'parent DSH session listed');
    assert.equal(parentItem.running, true);
    assert.match(parentItem.doing, /正在协调 1 个子代理执行.*代码审计员/);
    assert.equal(listed.some(s => s.id === sSubLive), false, 'active child subagent is rolled into parent instead of listed flat');
    assert.equal(listed.some(s => s.id === sSubIdle), false, 'idle child subagent is hidden');

    const liveDetail = readDshSession(sLiveJob, { dshDir, dshCli: null });
    assert.equal(liveDetail.status, 'active');
    assert.equal(liveDetail.turnStatus, 'inProgress');
    assert.equal(liveDetail.running, true);
    assert.equal(liveDetail.title, '酷狗VIP插件开发');

    const doneDetail = readDshSession(sDone, { dshDir, dshCli: null });
    assert.equal(doneDetail.status, 'idle');
    assert.equal(doneDetail.turnStatus, 'completed');
    assert.equal(Boolean(doneDetail.running), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
