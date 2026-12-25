const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createServer } = require('../server.cjs');

test('host API authenticates, keeps configuration secrets private and accepts only fixed operations', async t => {
  let starts = 0, pauses = 0;
  const sent = [];
  const sidebar = { threads: [{ id: 'chat', title: 'Work', cwd: 'D:\\Code\\Atlas', projectId: 'p1', updatedAt: 1000, pinnedIndex: null, isUnread: false, summary: '', status: { type: 'idle' } }],
    sections: [{ id: 'threads', name: 'Projects', items: ['codex:project:p1'] }], projects: [{ id: 'p1', label: 'Atlas', path: 'D:\\Code\\Atlas' }],
    sorting: { chats: 'updated_at', projects: 'updated_at' } };
  const server = createServer({ token: 'test-only-secret', desktop: {
    sidebar: async () => sidebar,
    send: async (id, prompt, host) => { sent.push([id, prompt, host]); if (prompt === 'lost') throw Object.assign(new Error('timeout'), { ambiguous: true }); return { status: 'sent' }; },
    read: async () => ({ page: { order: 'newest_first' }, thread: { status: { type: 'idle' } }, turns: [{ status: 'completed', items: [
      { type: 'userMessage', content: [{ type: 'text', text: 'Check it [hermes-supervisor:00000000-0000-0000-0000-000000000000]' }] },
      { type: 'commandExecution', command: 'ls' },
      { type: 'agentMessage', phase: 'final_answer', text: 'Done.' },
    ] }] }) },
    supervisor: { status: () => ({ enabled: false, state: 'stopped' }), start: async spec => { starts++; return { spec }; }, pause: () => { pauses++; return { enabled: false }; } } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await fetch(`${url}/status`)).status, 401);
  const headers = { Authorization: 'Bearer test-only-secret', 'Content-Type': 'application/json' };
  const status = await fetch(`${url}/status`, { headers });
  assert.equal(status.status, 200); assert.equal((await status.text()).includes('test-only-secret'), false);
  assert.deepEqual(await (await fetch(`${url}/threads`, { headers })).json(), sidebar);
  const messages = await (await fetch(`${url}/messages`, { method: 'POST', headers, body: JSON.stringify({ threadId: 'chat' }) })).json();
  assert.deepEqual(messages, { status: 'idle', turnStatus: 'completed', messages: [
    { role: 'user', phase: 'prompt', content: 'Check it' },
    { role: 'assistant', phase: 'final', content: 'Done.' },
  ] });
  assert.equal((await fetch(`${url}/messages`, { method: 'POST', headers, body: JSON.stringify({ threadId: '../x' }) })).status, 400);
  await fetch(`${url}/watch`, { method: 'POST', headers, body: JSON.stringify({ threadId: 'chat' }) });
  await fetch(`${url}/pause`, { method: 'POST', headers, body: '{}' });
  assert.equal(starts, 1); assert.equal(pauses, 1);
  assert.equal((await fetch(`${url}/send`, { method: 'POST', headers, body: '{}' })).status, 400);
  assert.equal((await fetch(`${url}/send`, { method: 'POST', headers, body: JSON.stringify({ threadId: 'chat', prompt: '   ' }) })).status, 400);
  assert.equal((await fetch(`${url}/send`, { method: 'POST', headers, body: JSON.stringify({ threadId: 'chat', prompt: 'x', model: 'y' }) })).status, 400);
  assert.equal((await fetch(`${url}/send`, { method: 'POST', headers, body: JSON.stringify({ threadId: 'chat', prompt: 'x'.repeat(8001) }) })).status, 400);
  assert.deepEqual(await (await fetch(`${url}/send`, { method: 'POST', headers, body: JSON.stringify({ threadId: 'chat', prompt: '  继续  ' }) })).json(), { status: 'sent' });
  assert.deepEqual(await (await fetch(`${url}/send`, { method: 'POST', headers, body: JSON.stringify({ threadId: 'chat', prompt: 'lost' }) })).json(), { status: 'ambiguous' });
  assert.deepEqual(sent, [['chat', '继续', 'local'], ['chat', 'lost', 'local']]);
  assert.equal((await fetch(`${url}/delete`, { method: 'POST', headers, body: '{}' })).status, 404);
  assert.equal((await fetch(`${url}/watch`, { method: 'POST', headers, body: '{' })).status, 400);
  assert.equal((await fetch(`${url}/watch`, { method: 'POST', headers, body: JSON.stringify({ goal: 'x'.repeat(70000) }) })).status, 413);
});

test('bounded chat reads observe an active target without sending or starting work', async t => {
  const reads = [];
  const server = createServer({ token: 'private', desktop: { read: async (id, host) => {
    reads.push([id, host]);
    return { thread: { id, title: 'Current work', status: { type: 'active' } }, turns: [{ id: 'turn', status: 'inProgress', items: [] }] };
  } }, supervisor: {} });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}/read`;
  const headers = { Authorization: 'Bearer private', 'Content-Type': 'application/json' };
  const response = await fetch(url, { method: 'POST', headers, body: JSON.stringify({ threadId: 'work' }) });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.observed.turnStatus, 'inProgress');
  assert.deepEqual(reads, [['work', 'local']]);
  assert.equal((await fetch(url, { method: 'POST', headers, body: JSON.stringify({ threadId: '../invalid' }) })).status, 400);
});

test('marked chat reads select the matching Codex turn after later activity', async t => {
  const server = createServer({ token: 'private', desktop: { read: async (_id, _host, limit) => {
    assert.equal(limit, 20);
    return { thread: { id: 'work', status: { type: 'idle' } }, turns: [
      { id: 'later', status: 'completed', items: [{ type: 'userMessage', content: [{ type: 'text', text: 'Later question' }] }, { type: 'agentMessage', phase: 'final_answer', text: 'Later answer' }] },
      { id: 'target', status: 'completed', items: [{ type: 'userMessage', content: [{ type: 'text', text: '[hive-task:room-1]\nOriginal task' }] }, { type: 'agentMessage', phase: 'final_answer', text: 'Original answer' }] },
    ] };
  } }, supervisor: {} });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const headers = { Authorization: 'Bearer private', 'Content-Type': 'application/json' };
  const response = await fetch(`http://127.0.0.1:${server.address().port}/read`, { method: 'POST', headers,
    body: JSON.stringify({ threadId: 'work', marker: '[hive-task:room-1]' }) });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.observed.turnId, 'target');
  assert.equal(result.observed.items.at(-1).text, 'Original answer');
});

test('chat pagination only accepts an authenticated cursor and cannot inject another desktop operation', async t => {
  const cursors = [];
  const server = createServer({ token: 'private', desktop: { sidebar: async cursor => {
    cursors.push(cursor); return { threads: [{ id: 'old-chat' }], nextCursor: null };
  } }, supervisor: {} });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}/threads`;
  const headers = { Authorization: 'Bearer private', 'Content-Type': 'application/json' };
  assert.equal((await fetch(url, { method: 'POST', body: '{}' })).status, 401);
  for (const body of [{}, { cursor: 1 }, { cursor: '' }, { cursor: 'x'.repeat(16001) }, { cursor: 'next', tool: 'delete_thread' }]) {
    assert.equal((await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) })).status, 400);
  }
  assert.deepEqual(cursors, []);
  const response = await fetch(url, { method: 'POST', headers, body: JSON.stringify({ cursor: 'opaque-next' }) });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).threads[0].id, 'old-chat');
  assert.deepEqual(cursors, ['opaque-next']);
});

test('enriched messages return file changes and local Claude sessions are read-only with diffs', async t => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermes-claude-test-'));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
  const projDir = path.join(tmpDir, 'proj-a');
  fs.mkdirSync(projDir, { recursive: true });
  const sessionId = 'claude-session-1';
  fs.writeFileSync(path.join(projDir, `${sessionId}.jsonl`), [
    JSON.stringify({ type: 'custom-title', customTitle: '修复样式', sessionId, cwd: 'D:\\Code\\Demo' }),
    JSON.stringify({ type: 'user', sessionId, cwd: 'D:\\Code\\Demo', message: { role: 'user', content: '帮我修改按钮样式' } }),
    JSON.stringify({
      type: 'assistant',
      sessionId,
      cwd: 'D:\\Code\\Demo',
      message: {
        role: 'assistant',
        content: [
          { type: 'text', text: '已经更新了按钮样式。' },
          { type: 'tool_use', name: 'Edit', input: { file_path: 'src/Button.tsx', old_string: 'padding: 8', new_string: 'padding: 12\nborderRadius: 10' } },
        ],
      },
    }),
  ].join('\n'));

  const server = createServer({
    token: 'private',
    claudeDir: tmpDir,
    claudeCli: null,
    dshCli: null,
    dshDir: path.join(tmpDir, 'empty-dsh'),
    antigravityDir: path.join(tmpDir, 'empty-agy'),
    hiveDirectory: tmpDir,
    desktop: {
      read: async () => ({
        page: { order: 'newest_first' },
        thread: { id: 'chat', title: 'Codex Chat', cwd: 'D:\\Code\\Demo', status: { type: 'idle' } },
        turns: [{
          status: 'completed',
          items: [
            { type: 'userMessage', content: [{ type: 'text', text: '改一下主题色' }] },
            { type: 'fileChange', changes: [{ path: 'src/theme.ts', kind: 'update', diff: '@@\n-red\n+blue\n+green' }] },
            { type: 'agentMessage', phase: 'final_answer', text: '已改好。' },
          ],
        }],
      }),
    },
    supervisor: {},
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const headers = { Authorization: 'Bearer private', 'Content-Type': 'application/json' };

  const detailed = await (await fetch(`${base}/messages`, {
    method: 'POST', headers, body: JSON.stringify({ threadId: 'chat', includeDetails: true }),
  })).json();
  assert.equal(detailed.fileChanges.length, 1);
  assert.equal(detailed.fileChanges[0].path, 'src/theme.ts');
  assert.equal(detailed.fileChanges[0].added, 2);
  assert.equal(detailed.fileChanges[0].removed, 1);
  assert.equal(typeof detailed.hostName, 'string');
  assert.equal(detailed.messages[1].fileChanges.length, 1);

  const agents = await (await fetch(`${base}/agents`, { headers })).json();
  assert.equal(agents.agents.some(a => a.agentId === 'codex' && a.readOnly === false), true);
  assert.equal(agents.agents.some(a => a.agentId === 'claude' && a.readOnly === true && a.online === true), true);

  const claudeList = await (await fetch(`${base}/agent/threads`, {
    method: 'POST', headers, body: JSON.stringify({ agent: 'claude' }),
  })).json();
  assert.equal(claudeList.readOnly, true);
  assert.equal(claudeList.threads.length, 1);
  assert.equal(claudeList.threads[0].title, '修复样式');

  const claudeMsg = await (await fetch(`${base}/agent/messages`, {
    method: 'POST', headers, body: JSON.stringify({ agent: 'claude', threadId: sessionId }),
  })).json();
  assert.equal(claudeMsg.readOnly, true);
  assert.equal(claudeMsg.fileChanges.length, 1);
  assert.equal(claudeMsg.fileChanges[0].path, 'src/Button.tsx');
  assert.equal(claudeMsg.fileChanges[0].added, 2);
  assert.equal(claudeMsg.fileChanges[0].removed, 1);

  assert.equal((await fetch(`${base}/agent/messages`, {
    method: 'POST', headers, body: JSON.stringify({ agent: 'claude', threadId: '../etc/passwd' }),
  })).status, 400);
  assert.equal((await fetch(`${base}/agent/threads`, {
    method: 'POST', headers, body: JSON.stringify({ agent: 'shell' }),
  })).status, 400);

  // Computer-agent Hive Room creation, listing, messaging, tasking, and deletion
  const created = await (await fetch(`${base}/hive/rooms`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      title: '代码评审蜂巢',
      mode: 'collaborate',
      members: [
        { agentId: 'codex', sessionId: 'chat', sessionTitle: 'Codex Chat' },
        { agentId: 'claude', sessionId: sessionId, sessionTitle: '修复样式' },
      ],
    }),
  })).json();
  assert.equal(created.room.title, '代码评审蜂巢');
  assert.equal(created.room.members.length, 2);

  const list = await (await fetch(`${base}/hive/rooms`, { headers })).json();
  assert.equal(list.rooms.length, 1);
  assert.equal(list.rooms[0].id, created.room.id);

  const got = await (await fetch(`${base}/hive/room/get`, {
    method: 'POST', headers, body: JSON.stringify({ roomId: created.room.id }),
  })).json();
  assert.equal(got.room.id, created.room.id);

  const del = await (await fetch(`${base}/hive/room/delete`, {
    method: 'POST', headers, body: JSON.stringify({ roomId: created.room.id }),
  })).json();
  assert.equal(del.deleted, true);
});

test('hive upload stores sanitized attachments and injects local paths into agent and room messages', async t => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermes-hive-upload-'));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
  const sentPrompts = [];
  const server = createServer({
    token: 'private',
    hiveDirectory: tmpDir,
    claudeDir: path.join(tmpDir, 'empty-claude'),
    claudeCli: null,
    dshCli: null,
    dshDir: path.join(tmpDir, 'empty-dsh'),
    antigravityDir: path.join(tmpDir, 'empty-agy'),
    desktop: {
      send: async (id, prompt) => {
        sentPrompts.push({ id, prompt });
        return { status: 'sent' };
      },
    },
    supervisor: {},
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const headers = { Authorization: 'Bearer private', 'Content-Type': 'application/json' };

  const sampleText = 'hello hive attachment';
  const uploadRes = await fetch(`${base}/hive/upload`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      name: '../report 2026.txt',
      mimeType: 'text/plain',
      base64: Buffer.from(sampleText, 'utf8').toString('base64'),
    }),
  });
  assert.equal(uploadRes.status, 200);
  const uploaded = await uploadRes.json();
  assert.equal(uploaded.ok, true);
  assert.equal(uploaded.mime, 'text/plain');
  assert.equal(uploaded.size, Buffer.byteLength(sampleText));
  assert.equal(fs.existsSync(uploaded.path), true);
  assert.equal(fs.readFileSync(uploaded.path, 'utf8'), sampleText);
  assert.equal(uploaded.path.startsWith(path.join(tmpDir, 'uploads')), true);

  // Send attachment-only message to Codex via /agent/send
  const agentSend = await fetch(`${base}/agent/send`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      agent: 'codex',
      threadId: 'chat-1',
      prompt: '',
      attachments: [{ name: uploaded.name, mime: uploaded.mime, path: uploaded.path }],
    }),
  });
  assert.equal(agentSend.status, 200);
  assert.equal(sentPrompts.length, 1);
  assert.equal(sentPrompts[0].id, 'chat-1');
  assert.match(sentPrompts[0].prompt, /请查看附件/);
  assert.equal(sentPrompts[0].prompt.includes(uploaded.path), true);

  // Create a room and post attachment-only message
  const roomCreated = await (await fetch(`${base}/hive/rooms`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      title: '附件群测试',
      mode: 'each',
      members: [
        { agentId: 'codex', sessionId: 'chat-1', sessionTitle: 'Codex Chat' },
        { agentId: 'claude', label: 'Claude' },
      ],
    }),
  })).json();
  const roomSay = await fetch(`${base}/hive/room/say`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      roomId: roomCreated.room.id,
      text: '',
      attachments: [{ name: uploaded.name, mime: uploaded.mime, path: uploaded.path }],
    }),
  });
  assert.equal(roomSay.status, 200);
  const said = await roomSay.json();
  const lastMsg = said.room.messages.at(-1);
  assert.equal(lastMsg.attachments.length, 1);
  assert.equal(lastMsg.attachments[0].path, uploaded.path);
  assert.equal(lastMsg.text, '请查看附件');

  // Stop the room so background desktop polling exits cleanly when the test finishes.
  await fetch(`${base}/hive/room/stop`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ roomId: roomCreated.room.id }),
  });
});
