const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, filename);
const { withNativeSessionQueue, createNativeQueueAbortSignal } = require('../src/nativeSessionQueue.ts');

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

  // Aborting a hung operation via createNativeQueueAbortSignal immediately releases the slot
  const abortEvents = [];
  const abortController = createNativeQueueAbortSignal();
  const hung = withNativeSessionQueue(
    'account-abort',
    'session-abort',
    () => new Promise(() => {}),
    { signal: abortController.signal },
  );
  const queuedNext = withNativeSessionQueue('account-abort', 'session-abort', async () => {
    abortEvents.push('next-ran');
    return 'ok';
  });
  await new Promise(resolve => setImmediate(resolve));
  abortController.abort();
  const hungResult = await hung;
  assert.equal(hungResult, undefined);
  const nextResult = await queuedNext;
  assert.equal(nextResult, 'ok');
  assert.deepEqual(abortEvents, ['next-ran']);

  console.log('PASS: native sessions serialize per account and release immediately on abort');
})().catch(error => { console.error(error); process.exitCode = 1; });
