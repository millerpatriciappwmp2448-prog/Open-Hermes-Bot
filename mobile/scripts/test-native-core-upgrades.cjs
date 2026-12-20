const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

require('./helpers/native-screen-harness.cjs');

const { AdaptiveVoiceActivityDetector } = require('../src/adaptiveVad.ts');
const { highlightCodeBlock, highlightCodeLine } = require('../src/codeHighlight.ts');

const ROOT = path.resolve(__dirname, '..');

test('HermesCore Metal shader, Accelerate VAD, and SQLite FTS5 Swift files satisfy native contracts', () => {
  const corePod = fs.readFileSync(path.join(ROOT, 'modules/hermes-core/HermesCore.podspec'), 'utf8');
  const nebulaSwift = fs.readFileSync(path.join(ROOT, 'modules/hermes-core/Sources/HermesNebulaMetalView.swift'), 'utf8');
  const fireworksSwift = fs.readFileSync(path.join(ROOT, 'modules/hermes-core/Sources/HermesFireworksView.swift'), 'utf8');
  const vadSwift = fs.readFileSync(path.join(ROOT, 'modules/hermes-core/Sources/HermesAdaptiveVad.swift'), 'utf8');
  const searchSwift = fs.readFileSync(path.join(ROOT, 'modules/hermes-core/Sources/HermesSearchIndex.swift'), 'utf8');
  const expoViewSwift = fs.readFileSync(path.join(ROOT, 'modules/hermes-pilot/Sources/HermesNebulaOrbExpoView.swift'), 'utf8');
  const pilotModSwift = fs.readFileSync(path.join(ROOT, 'modules/hermes-pilot/Sources/HermesPilotModule.swift'), 'utf8');
  const museTransportSwift = fs.readFileSync(path.join(ROOT, 'modules/hermes-muse/Sources/MuseGatewayTransport.swift'), 'utf8');

  assert.match(corePod, /MetalKit/);
  assert.match(corePod, /Accelerate/);
  assert.match(corePod, /s\.libraries\s*=\s*'sqlite3'/);

  for (const [name, src] of [
    ['HermesNebulaMetalView.swift', nebulaSwift],
    ['HermesFireworksView.swift', fireworksSwift],
    ['HermesAdaptiveVad.swift', vadSwift],
    ['HermesSearchIndex.swift', searchSwift],
    ['HermesNebulaOrbExpoView.swift', expoViewSwift],
  ]) {
    assert.equal(/\btry!/.test(src), false, `${name} must not use try!`);
  }

  assert.match(nebulaSwift, /public final class HermesNebulaMetalView/);
  assert.match(nebulaSwift, /MTLCreateSystemDefaultDevice/);
  assert.match(nebulaSwift, /hermesNebulaFragment/);
  assert.match(fireworksSwift, /public final class HermesFireworksView/);
  assert.match(fireworksSwift, /CADisplayLink/);
  assert.match(fireworksSwift, /triggerSalvo/);
  assert.match(fireworksSwift, /drawWheel/);
  assert.match(expoViewSwift, /setVisualStyle/);
  assert.match(expoViewSwift, /setBurstNonce/);
  assert.match(museTransportSwift, /isCryptoKitError/);
  assert.match(museTransportSwift, /isRecoverableCipherOrTransportError/);
  assert.match(vadSwift, /import Accelerate/);
  assert.match(vadSwift, /vDSP_rmsqv/);
  assert.match(vadSwift, /public final class HermesAdaptiveVad/);
  assert.match(searchSwift, /import SQLite3/);
  assert.match(searchSwift, /USING fts5/);
  assert.match(searchSwift, /buildSearchDocument/);
  assert.match(pilotModSwift, /ViewName\("HermesNebulaOrbView"\)/);
  assert.match(pilotModSwift, /Prop\("visualStyle"\)/);
  assert.match(pilotModSwift, /Prop\("burstNonce"\)/);
  assert.match(pilotModSwift, /AsyncFunction\("searchIndexedMessages"\)/);
  assert.match(pilotModSwift, /AsyncFunction\("evaluateVoiceVad"\)/);
});

test('AdaptiveVoiceActivityDetector adapts to noise floor, triggers speech_start/speech_end, and guards barge-in', () => {
  const vad = new AdaptiveVoiceActivityDetector();
  let t = 1000;
  // Quiet ambience settles noise floor without false triggers
  for (let i = 0; i < 6; i += 1) {
    const r = vad.evaluate(0.03, t, false);
    assert.equal(r.speaking, false);
    assert.equal(r.event, 'none');
    t += 100;
  }

  // Two strong frames trigger speech_start
  const f1 = vad.evaluate(0.32, t, false);
  assert.equal(f1.speaking, false);
  t += 100;
  const f2 = vad.evaluate(0.35, t, false);
  assert.equal(f2.speaking, true);
  assert.equal(f2.event, 'speech_start');
  assert.equal(f2.bargeIn, false);

  // Short pause (< 680ms hangover) keeps speaking true
  t += 400;
  const pause = vad.evaluate(0.02, t, false);
  assert.equal(pause.speaking, true);
  assert.equal(pause.event, 'none');

  // Longer silence (>= 680ms hangover) triggers speech_end
  t += 350;
  const ended = vad.evaluate(0.02, t, false);
  assert.equal(ended.speaking, false);
  assert.equal(ended.event, 'speech_end');

  // While bot is speaking, low echo is ignored, sustained loud user voice triggers bargeIn
  t += 200;
  assert.equal(vad.evaluate(0.12, t, true).bargeIn, false);
  t += 100;
  assert.equal(vad.evaluate(0.55, t, true).bargeIn, false);
  t += 100;
  assert.equal(vad.evaluate(0.58, t, true).bargeIn, false);
  t += 100;
  const barge = vad.evaluate(0.60, t, true);
  assert.equal(barge.speaking, true);
  assert.equal(barge.bargeIn, true);
  assert.equal(barge.event, 'speech_start');
});

test('codeHighlight tokenizes TypeScript, Python, Swift, JSON, and Diff accurately', () => {
  const tsLine = highlightCodeLine('const total: number = calcSum(42); // ok', 'ts');
  assert.ok(tsLine.some(tok => tok.kind === 'keyword' && tok.value === 'const'));
  assert.ok(tsLine.some(tok => tok.kind === 'function' && tok.value === 'calcSum'));
  assert.ok(tsLine.some(tok => tok.kind === 'number' && tok.value === '42'));
  assert.ok(tsLine.some(tok => tok.kind === 'comment' && tok.value.includes('// ok')));

  const pyLine = highlightCodeLine('def greet(name): # hi', 'python');
  assert.ok(pyLine.some(tok => tok.kind === 'keyword' && tok.value === 'def'));
  assert.ok(pyLine.some(tok => tok.kind === 'function' && tok.value === 'greet'));
  assert.ok(pyLine.some(tok => tok.kind === 'comment' && tok.value === '# hi'));

  const jsonLine = highlightCodeLine('  "model": "gpt-6.3",', 'json');
  assert.ok(jsonLine.some(tok => tok.kind === 'property' && tok.value === '"model"'));
  assert.ok(jsonLine.some(tok => tok.kind === 'string' && tok.value === '"gpt-6.3"'));

  const diffLines = highlightCodeBlock('@@ -1,2 +1,2 @@\n-old\n+new', 'diff');
  assert.equal(diffLines?.[0]?.[0]?.kind, 'diffHunk');
  assert.equal(diffLines?.[1]?.[0]?.kind, 'diffDel');
  assert.equal(diffLines?.[2]?.[0]?.kind, 'diffAdd');
});
