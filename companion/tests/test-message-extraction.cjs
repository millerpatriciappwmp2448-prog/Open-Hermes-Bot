const { strict: assert } = require('node:assert');
const {
  extractMessages,
  extractFileChanges,
  extractRichMessages,
  parseApplyPatch,
  projectName,
} = require('../messages.cjs');

// Shape returned by Codex read_thread: newest turn first, items chronological.
const thread = {
  schemaVersion: 1,
  page: { order: 'newest_first' },
  turns: [
    { items: [
      { type: 'userMessage', text: '第二个问题' },
      { type: 'reasoning', text: '' },
      { type: 'commandExecution', command: 'npm test', output: 'ok' },
      { type: 'agentMessage', phase: 'commentary', text: '正在运行测试。' },
      { type: 'fileChange', changes: [{ path: 'a.ts' }] },
      { type: 'agentMessage', phase: 'final_answer', text: '测试已通过。' },
    ] },
    { items: [
      { type: 'userMessage', text: '第一个问题' },
      { type: 'agentMessage', phase: '', text: '  ' },
      { type: 'mcpToolCall', tool: 'x' },
      { type: 'agentMessage', phase: 'final_answer', text: '第一轮回答。' },
    ] },
  ],
};

assert.deepEqual(extractMessages(thread), [
  { role: 'assistant', phase: 'final', content: '第一轮回答。' },
  { role: 'assistant', phase: 'progress', content: '正在运行测试。' },
  { role: 'assistant', phase: 'final', content: '测试已通过。' },
]);

assert.deepEqual(extractMessages(null), []);
assert.deepEqual(extractMessages({ turns: [{ response: { items: [{ type: 'text', text: 'old' }] } }] }), []);

const many = { page: { order: 'newest_first' }, turns: Array.from({ length: 12 }, (_, i) => ({
  items: [{ type: 'agentMessage', phase: 'final_answer', text: `回答 ${12 - i}` }],
})) };
const limited = extractMessages(many);
assert.equal(limited.length, 8);
assert.equal(limited[0].content, '回答 5');
assert.equal(limited[7].content, '回答 12');

const long = extractMessages({ turns: [{ items: [{ type: 'agentMessage', text: 'x'.repeat(50) }] }] }, { maxChars: 10 });
assert.equal(long[0].content, `${'x'.repeat(10)}…`);

assert.equal(projectName('D:\\AI Projects\\Open-Hermes-Bot\\'), 'Open-Hermes-Bot');
assert.equal(projectName('/home/ubuntu/hermes'), 'hermes');
assert.equal(projectName(''), '');

// File change & rich turn extraction
const diffThread = {
  page: { order: 'newest_first' },
  turns: [
    {
      items: [
        { type: 'userMessage', text: '[hive-task:room-9]\n修复样式并运行测试' },
        { type: 'commandExecution', command: 'npm test', status: 'completed', exitCode: 0 },
        {
          type: 'fileChange',
          changes: [
            { path: 'mobile/src/App.tsx', kind: 'update', diff: '@@ -1,2 +1,3 @@\n-old\n+new1\n+new2' },
            { path: 'mobile/src/theme.ts', kind: 'add', content: 'export const x = 1;\nexport const y = 2;' },
          ],
        },
        { type: 'agentMessage', phase: 'final_answer', text: '已完成修改。' },
      ],
    },
  ],
};

const changes = extractFileChanges(diffThread);
assert.equal(changes.length, 2);
assert.equal(changes[0].path, 'mobile/src/App.tsx');
assert.equal(changes[0].added, 2);
assert.equal(changes[0].removed, 1);
assert.equal(changes[1].path, 'mobile/src/theme.ts');
assert.equal(changes[1].added, 2);
assert.equal(changes[1].removed, 0);

const rich = extractRichMessages(diffThread, { limit: 20, includeUser: true });
assert.equal(rich.messages.length, 2);
assert.equal(rich.messages[0].content, '修复样式并运行测试');
assert.equal(rich.messages[1].fileChanges.length, 2);
assert.equal(rich.messages[1].tools.length, 1);
assert.equal(rich.fileChanges.length, 2);

const parsedPatch = parseApplyPatch(
  '*** Begin Patch\n*** Update File: a/b.ts\n@@\n-foo\n+bar\n+baz\n*** End Patch',
);
assert.equal(parsedPatch.length, 1);
assert.equal(parsedPatch[0].path, 'a/b.ts');
assert.equal(parsedPatch[0].added, 2);
assert.equal(parsedPatch[0].removed, 1);

console.log('message extraction: all checks passed');
