const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, filename);
const { withNativeSessionQueue } = require('../src/nativeSessionQueue.ts');

(async () => {
  const events = [];
  let finishFirst;
  const first = withNativeSessionQueue('account-a', 'session-1', async () => {
    events.push('first-start');
    await new Promise(resolve => { finishFirst = resolve; });
    events.push('first-end');
  });
  const second = withNativeSessionQueue('account-a', 'session-1', async () => events.push('second'));
  const independent = withNativeSessionQueue('account-b', 'session-1', async () => events.push('other-account'));
  await independent;
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(events, ['first-start', 'other-account']);
  finishFirst();
  await Promise.all([first, second]);
  assert.deepEqual(events, ['first-start', 'other-account', 'first-end', 'second']);
  console.log('PASS: native sessions serialize per account without blocking other accounts');
})().catch(error => { console.error(error); process.exitCode = 1; });