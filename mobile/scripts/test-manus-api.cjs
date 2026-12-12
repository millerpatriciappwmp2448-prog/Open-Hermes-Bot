const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const ts = require('typescript');

const source = fs.readFileSync(path.join(__dirname, '../src/manus.ts'), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const loadedModule = { exports: {} };
vm.runInNewContext(compiled, { module: loadedModule, exports: loadedModule.exports, URLSearchParams, fetch: (...args) => global.fetch(...args), Error });
const { createManusClient, manusEventText, ManusApiError, runManusCollaboration } = loadedModule.exports;

test('uses the official Manus API directly with the provided account key', async () => {
  const calls = [];
  const client = createManusClient(' key ', async (url, init) => {
    calls.push([String(url), init]);
    if (String(url).endsWith('/user.me')) return { ok: true, json: async () => ({ ok: true, user_id: 'user-1', name: 'Owner' }) };
    if (String(url).endsWith('/agent.list')) return { ok: true, json: async () => ({ ok: true, data: [{ id: 'agent-1', task_id: 'task-1', nickname: 'CueBot' }] }) };
    if (String(url).endsWith('/usage.availableCredits')) return { ok: true, json: async () => ({ ok: true, data: { total_credits: 1250, free_credits: 100, next_refresh_time: 1735776000 } }) };
    if (String(url).includes('/task.listMessages?')) return { ok: true, json: async () => ({ ok: true, messages: [{ id: 'event-1', type: 'assistant_message', timestamp: 12, assistant_message: { content: 'answer' } }] }) };
    return { ok: true, json: async () => ({ ok: true, request_id: 'request-1', task_id: 'task-1' }) };
  });
  assert.equal((await client.user()).user_id, 'user-1');
  assert.equal((await client.agents())[0].nickname, 'CueBot');
  assert.equal((await client.availableCredits()).total_credits, 1250);
  const page = await client.messages('task-1');
  assert.equal(manusEventText(page.messages[0]), 'answer');
  await client.send('task-1', 'hello');
  assert.equal(calls[0][1].headers['x-manus-api-key'], 'key');
  assert.equal(calls.find(([url]) => url.endsWith('/task.sendMessage'))[1].body, JSON.stringify({ task_id: 'task-1', message: { content: 'hello' } }));
  assert.ok(calls.every(([url]) => url.startsWith('https://api.manus.ai/v2/')));
  assert.ok(calls.some(([url]) => url === 'https://api.manus.ai/v2/usage.availableCredits'));
});

test('surfaces API errors without accepting invalid key input', async () => {
  assert.throws(() => createManusClient('  '), ManusApiError);
  const client = createManusClient('bad', async () => ({ ok: false, status: 401, json: async () => ({ ok: false, error: { code: 'unauthenticated', message: 'Invalid API key' } }) }));
  await assert.rejects(client.user(), error => error instanceof ManusApiError && error.status === 401 && error.code === 'unauthenticated');
});

test('collects only new replies from the selected native Cue task', async () => {
  const calls = [];
  const originalFetch = global.fetch;
  let messageReads = 0;
  let sentText = '';
  global.fetch = async (url, init) => {
    calls.push([String(url), init]);
    if (String(url).includes('/task.listMessages?')) {
      messageReads += 1;
      if (messageReads === 1) return { ok: true, json: async () => ({ ok: true, messages: [
        { id: 'stale-answer', type: 'assistant_message', timestamp: 10, assistant_message: { content: 'Old answer' } },
      ] }) };
      const marker = sentText.match(/任务编号：(hermes-cue-[^\n]+)/)?.[1] || '';
      return { ok: true, json: async () => ({ ok: true, messages: [
        { id: 'current-user', type: 'user_message', timestamp: 20, user_message: { content: `task ${marker}` } },
        { id: 'new-answer', type: 'assistant_message', timestamp: 21, assistant_message: { content: 'Native answer' } },
        { id: 'stale-answer', type: 'assistant_message', timestamp: 10, assistant_message: { content: 'Old answer' } },
      ] }) };
    }
    if (String(url).endsWith('/task.sendMessage')) sentText = JSON.parse(init.body).message.content;
    return { ok: true, json: async () => ({ ok: true, request_id: 'request-1', task_id: 'task-1' }) };
  };
  try {
    const result = await runManusCollaboration('account-key', [{ id: 'agent-1', task_id: 'task-1', nickname: 'Cue One' }], 'Review', 'Do the task', { timeoutMs: 1000, pollMs: 1000, synthesize: false });
    assert.equal(result.replies.length, 1);
    assert.equal(result.replies[0].text, 'Native answer');
    assert.deepEqual(Array.from(result.missing), []);
  } finally { global.fetch = originalFetch; }
});
