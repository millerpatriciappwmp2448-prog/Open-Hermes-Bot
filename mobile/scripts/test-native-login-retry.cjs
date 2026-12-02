const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(
  fs.readFileSync(filename, 'utf8'),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
).outputText, filename);

const { classifyNativeLoginAuth, createNativeLoginCheckpoint, nativeLoginFailureDisposition, nativeLoginRetryDelayMs, parseNativeLoginCheckpoint, retryNativeLoginCheck } = require('../src/nativeLogin.ts');

(async () => {
  assert.deepEqual(parseNativeLoginCheckpoint(createNativeLoginCheckpoint('verify cookies', 1234)), { stage: 'verify cookies', timestamp: 1234 });
  assert.equal(parseNativeLoginCheckpoint('not-json'), null);
  assert.equal(parseNativeLoginCheckpoint(JSON.stringify({ stage: '', timestamp: 1234 })), null);
  assert.equal(parseNativeLoginCheckpoint(JSON.stringify({ stage: 'verify', timestamp: Number.NaN })), null);
  assert.equal(classifyNativeLoginAuth([503], false), 'inconclusive');
  assert.equal(classifyNativeLoginAuth([401, 503], false), 'inconclusive');
  assert.equal(classifyNativeLoginAuth([401, 401], false), 'rejected');
  assert.equal(classifyNativeLoginAuth([200], false), 'inconclusive');
  assert.equal(classifyNativeLoginAuth([200], true), 'authorized');
  assert.equal(classifyNativeLoginAuth([401, 200], true), 'authorized', 'a verified account identity wins over a transient earlier auth rejection');
  assert.equal(classifyNativeLoginAuth([200], false, true), 'rejected', 'a verified different account must not be accepted');
  assert.equal(nativeLoginFailureDisposition([401, 401]), 'reauthorize');
  assert.equal(nativeLoginFailureDisposition([401, 503]), 'retry');
  assert.equal(nativeLoginFailureDisposition([503]), 'retry');
  assert.equal(nativeLoginFailureDisposition([200], true), 'reauthorize');
  assert.equal(nativeLoginFailureDisposition([]), 'retry');
  assert.equal(nativeLoginRetryDelayMs(1), 2500);
  assert.equal(nativeLoginRetryDelayMs(3), 10000);
  assert.equal(nativeLoginRetryDelayMs(100), 30000);
  let attempts = 0;
  const waits = [];
  const ready = await retryNativeLoginCheck(async () => {
    attempts++;
    if (attempts < 3) return null;
    return { accountId: 'cue-account' };
  }, value => Boolean(value.accountId), {
    delaysMs: [0, 250, 500, 1000],
    wait: async milliseconds => { waits.push(milliseconds); },
  });
  assert.deepEqual(ready, { accountId: 'cue-account' });
  assert.equal(attempts, 3);

  assert.deepEqual(waits, [250, 500]);

  attempts = 0;
  const recovered = await retryNativeLoginCheck(async () => {
    attempts++;
    if (attempts === 1) throw new Error('WebView cookies are still settling');
    return { ok: true };
  }, value => value.ok, { delaysMs: [0, 100], wait: async () => {} });
  assert.deepEqual(recovered, { ok: true });

  attempts = 0;
  const unavailable = await retryNativeLoginCheck(async () => {
    attempts++;
    return null;
  }, Boolean, { delaysMs: [0, 10, 20], wait: async () => {} });
  assert.equal(unavailable, null);
  assert.equal(attempts, 3);
  console.log('PASS: login checks tolerate delayed cookies, transient errors, and bounded retries');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
