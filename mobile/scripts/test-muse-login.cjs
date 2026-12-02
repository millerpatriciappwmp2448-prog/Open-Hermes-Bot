const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, filename);
const { isMuseCheckpointUrl, isMuseLoginNavigationAllowed } = require('../src/museLogin.ts');

assert.equal(isMuseLoginNavigationAllowed('https://muse.ai/login'), true);
assert.equal(isMuseLoginNavigationAllowed('https://agent.meta.ai/oidc/start'), true);
assert.equal(isMuseLoginNavigationAllowed('https://auth.meta.com/login'), true);
assert.equal(isMuseLoginNavigationAllowed('https://www.facebook.com/login'), true);
assert.equal(isMuseLoginNavigationAllowed('https://accounts.google.com/o/oauth2/auth'), true);
assert.equal(isMuseLoginNavigationAllowed('https://appleid.apple.com/auth/authorize'), true);
assert.equal(isMuseLoginNavigationAllowed('https://captcha.vendor.example/challenge'), true);
assert.equal(isMuseLoginNavigationAllowed('https://auth.vendor.example/continue'), true);
assert.equal(isMuseLoginNavigationAllowed('https://evil.example/muse.ai'), true);
assert.equal(isMuseLoginNavigationAllowed('javascript:alert(1)'), false);
assert.equal(isMuseLoginNavigationAllowed('http://muse.ai/'), false);
assert.equal(isMuseCheckpointUrl('https://muse.ai/checkpoint'), true);
assert.equal(isMuseCheckpointUrl('https://www.facebook.com/checkpoints/12345/'), true);
assert.equal(isMuseCheckpointUrl('https://muse.ai/login?checkpoint=1'), true);
assert.equal(isMuseCheckpointUrl('https://muse.ai/chat'), false);
console.log('PASS: Muse login allows HTTPS identity and challenge pages only');
