const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, filename);
const { parseMuseQuota } = require('../src/museQuota.ts');

const snapshot = { success: true, subscription: { tier: { name: 'Muse Free' }, usage: { percentUsed: 3 } } };
assert.equal(parseMuseQuota(JSON.stringify(snapshot)).tier.name, 'Muse Free');
assert.equal(parseMuseQuota(`1:${JSON.stringify(snapshot)}`).usage.percentUsed, 3);
assert.equal(parseMuseQuota('0:{"success":true}\n1:{"subscription":{"tier":{"name":"Muse Plus"},"usage":{"percentUsed":72}}}').tier.name, 'Muse Plus');
assert.equal(parseMuseQuota('not an RSC payload'), null);
console.log('PASS: Muse quota Server Action response parsing');
