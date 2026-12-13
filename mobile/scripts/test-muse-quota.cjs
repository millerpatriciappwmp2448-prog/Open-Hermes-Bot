const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const ts = require('typescript');
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, filename);
const { parseMuseQuota } = require('../src/museQuota.ts');

const snapshot = { success: true, subscription: { tier: { name: 'Muse Free' }, usage: { percentUsed: 3 } } };
assert.equal(parseMuseQuota(JSON.stringify(snapshot)).tier.name, 'Muse Free');
assert.equal(parseMuseQuota(`1:${JSON.stringify(snapshot)}`).usage.percentUsed, 3);
assert.equal(parseMuseQuota('0:{"success":true}\n1:{"subscription":{"tier":{"name":"Muse Plus"},"usage":{"percentUsed":72}}}').tier.name, 'Muse Plus');
assert.equal(parseMuseQuota('not an RSC payload'), null);

const liveRscPayload = [
  '0:{"a":"$@1","q":"","i":false}',
  '1:{"success":true,"subscription":{"subscriptionType":"FREE","tier":{"tierId":"hatch_free","name":"Muse 免费版","tierCode":"HATCH_FREE","isPaid":false,"rank":0},"usage":{"percentUsed":11,"resetsAt":1797561791,"quotaStatus":"SUFFICIENT"},"statusSubtitle":"周限额重置时间：12月18日","usageRowLabel":"免费版","usageRowValueLabel":"已使用 11%","usageRowFooter":null,"billingSubtitle":null,"topupBalance":280000000,"topupTotal":280000000,"topupRowLabel":"额外的使用额度","topupRowValueLabel":"已使用 0%（剩余 70 亿个词元）"}}',
].join('\n');

const liveParsed = parseMuseQuota(liveRscPayload);
assert.ok(liveParsed, 'live Muse RSC Flight payload should parse cleanly');
assert.equal(liveParsed.tier.name, 'Muse 免费版');
assert.equal(liveParsed.usage.percentUsed, 11);
assert.equal(liveParsed.usedPercent, 11);
assert.equal(liveParsed.remainingPercent, 89);
assert.equal(liveParsed.label, '免费版');
assert.equal(liveParsed.valueLabel, '已使用 11%');
assert.equal(liveParsed.detail, '周限额重置时间：12月18日');
assert.equal(liveParsed.topupLabel, '已使用 0%（剩余 70 亿个词元）');
assert.equal(liveParsed.usageRowValueLabel, '已使用 11%');
assert.equal(liveParsed.topupRowValueLabel, '已使用 0%（剩余 70 亿个词元）');
assert.equal(liveParsed.statusSubtitle, '周限额重置时间：12月18日');

const hexChunkParsed = parseMuseQuota('1a:{"subscription":{"tier":{"name":"Muse Pro"},"usage":{"percentUsed":25}}}');
assert.equal(hexChunkParsed.tier.name, 'Muse Pro');
assert.equal(hexChunkParsed.remainingPercent, 75);

const prevLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'expo-secure-store') {
    return { getItemAsync: async () => null, setItemAsync: async () => {}, deleteItemAsync: async () => {} };
  }
  return prevLoad.call(this, request, parent, isMain);
};
let nativeQuotaLabel;
let nativeQuotaRemainingPercent;
try {
  ({ nativeQuotaLabel, nativeQuotaRemainingPercent } = require('../src/nativeAgents.ts'));
} finally {
  Module._load = prevLoad;
}

const parsedLabel = nativeQuotaLabel(liveParsed);
assert.ok(parsedLabel, 'nativeQuotaLabel should format parsed Muse quota');
assert.match(parsedLabel, /已使用 11%/);
assert.match(parsedLabel, /剩余 89%/);
assert.match(parsedLabel, /已使用 0%（剩余 70 亿个词元）/);
assert.doesNotMatch(parsedLabel, /已用 11%/, 'must not duplicate usage percentage when valueLabel already has it');
assert.equal(nativeQuotaRemainingPercent(liveParsed), 89);

const legacyRawMuseQuota = {
  tier: { name: 'Muse 免费版' },
  usage: { percentUsed: 11 },
  usageRowLabel: '免费版',
  usageRowValueLabel: '已使用 11%',
  statusSubtitle: '周限额重置时间：12月18日',
  topupRowValueLabel: '已使用 0%（剩余 70 亿个词元）',
};
const legacyLabel = nativeQuotaLabel(legacyRawMuseQuota);
assert.ok(legacyLabel, 'nativeQuotaLabel should also format previously cached raw Muse quota objects');
assert.match(legacyLabel, /已使用 11%/);
assert.match(legacyLabel, /剩余 89%/);
assert.match(legacyLabel, /已使用 0%（剩余 70 亿个词元）/);
assert.equal(nativeQuotaRemainingPercent(legacyRawMuseQuota), 89);

console.log('PASS: Muse quota Server Action response parsing & formatting');
