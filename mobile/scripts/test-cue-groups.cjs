const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(require('node:fs').readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, filename);
const { dispatchCueGroupMessage } = require('../src/cueGroups.ts');

const cueGroupsScreen = fs.readFileSync(path.join(__dirname, '../src/screens/CueGroupsScreen.tsx'), 'utf8');
assert.match(cueGroupsScreen, /cueNative\.sendMessage\(accountId, sessionId, message\)/);
assert.doesNotMatch(cueGroupsScreen, /cueNative\.queueMessage\(/);

(async () => {
  const sent = [];
  const result = await dispatchCueGroupMessage({
    id: 'group-1', name: 'Review', createdAt: 1,
    members: [
      { id: 'a', name: 'Writer', sessionId: 'session-a' },
      { id: 'b', name: 'Reviewer', sessionId: 'session-b' },
    ],
  }, '  Review this  ', async (sessionId, message) => {
    sent.push({ sessionId, message });
    if (sessionId === 'session-b') throw new Error('offline');
  });
  assert.equal(result.message.text, 'Review this');
  assert.deepEqual(sent.map(row => row.sessionId).sort(), ['session-a', 'session-b']);
  assert.match(sent[0].message, /协作群「Review」/);
  assert.deepEqual(result.failures, ['Reviewer: offline']);
  console.log('PASS: Cue native group fan-out and per-member failures');
})().catch(error => { console.error(error); process.exitCode = 1; });
