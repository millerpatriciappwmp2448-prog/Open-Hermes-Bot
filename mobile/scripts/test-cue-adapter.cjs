const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, filename);
const { markPrimaryCueAgents, parseCueAgents, parseCueHistory, parseCueOrchestratorAgent, parseCueQuota, parseCueSocketEvent, preserveCueAgentPresentation } = require('../src/cueAdapter.ts');

assert.deepEqual(parseCueAgents({ agents: [{ agentId: 'agent-1', name: 'Writer', session_uid: 'session-1' }, { name: 'missing id' }] }), [
  { id: 'agent-1', name: 'Writer', description: '', sessionId: 'session-1' },
]);
assert.deepEqual(parseCueAgents([{ id: 'agent-2', name: 'Direct array', session_id: 'session-2' }]), [
  { id: 'agent-2', name: 'Direct array', description: '', sessionId: 'session-2' },
]);
assert.deepEqual(parseCueAgents({ data: [{ id: 'agent-3', title: 'Data array', conversation_id: 'session-3' }] }), [
  { id: 'agent-3', name: 'Data array', description: '', sessionId: 'session-3' },
]);
const orch = parseCueOrchestratorAgent({ sessionUid: 'orch-1', personality: { nickname: 'Cue Main', about: 'Primary assistant' } });
assert.deepEqual(orch, {
  id: 'orchestrator:orch-1', name: 'Cue Main', description: 'Primary assistant', sessionId: 'orch-1', isPrimary: true,
});
const markedByOrch = markPrimaryCueAgents([
  { id: 'a-secondary', name: 'Side Bot', sessionId: 'sess-side' },
  { id: 'a-main', name: 'Cue Main', sessionId: 'orch-1' },
], orch);
assert.deepEqual(markedByOrch.map(a => [a.id, a.isPrimary]), [['a-main', true], ['a-secondary', false]], 'orchestrator session identifies and sorts primary Cue bot first');
const markedFallback = markPrimaryCueAgents([
  { id: 'first', name: 'First', sessionId: 's1' },
  { id: 'second', name: 'Second', sessionId: 's2' },
], null);
assert.deepEqual(markedFallback.map(a => [a.id, a.isPrimary]), [['first', true], ['second', false]]);
const freshCueAgent = [{ id: 'reused-agent-id', name: 'Server name', sessionId: 'new-session' }];
const priorCueAgent = [{ id: 'reused-agent-id', displayName: 'My Bot', section: 'Work', avatarColor: '#123456', avatarShape: 'star' }];
assert.deepEqual(preserveCueAgentPresentation(freshCueAgent, 'account-1', 'account-1', priorCueAgent), [
  { ...freshCueAgent[0], ...priorCueAgent[0] },
]);
assert.equal(
  preserveCueAgentPresentation(freshCueAgent, 'account-1', 'account-1', [{ ...priorCueAgent[0], avatarStyle: 'brand' }])[0].avatarStyle,
  'brand',
  'Cue default brand avatar choice is preserved across syncs',
);
assert.deepEqual(preserveCueAgentPresentation(freshCueAgent, 'account-2', 'account-1', priorCueAgent), freshCueAgent, 'presentation settings must not cross account boundaries');
assert.deepEqual(parseCueQuota({ membership: { limit_credits: 100 } }, { credits: { used_credits: 30, available_credits: 70 } }), {
  usedCredits: 30, remainingCredits: 70, weeklyRemainingCredits: null, purchasedRemainingCredits: null, limitCredits: 100,
});
assert.deepEqual(parseCueHistory({ events: [
  { id: 'a', sender: 'assistant', content: 'answer', timestamp: 2 },
  { id: 'u', sender: 'user', content: 'question', timestamp: 1 },
  { id: 'x', sender: 'tool', content: 'hidden' },
] }), [
  { id: 'u', role: 'user', text: 'question', createdAtMs: 1 },
  { id: 'a', role: 'bot', text: 'answer', createdAtMs: 2 },
]);
assert.deepEqual(parseCueSocketEvent('42["message",{"sessionId":"session-1","event":{"type":"chatDelta","sender":"assistant","targetEventId":"reply-1","delta":{"content":"hello"}}}]', 'session-1'), {
  kind: 'delta', sessionId: 'session-1', messageId: 'reply-1', text: 'hello',
});
assert.deepEqual(parseCueSocketEvent('42["message",{"sessionId":"session-1","event":{"type":"chat","sender":"assistant","id":"reply-1","content":"hello world","timestamp":42}}]', 'session-1'), {
  kind: 'message', sessionId: 'session-1', messageId: 'reply-1', text: 'hello world', timestamp: 42,
});
assert.deepEqual(parseCueSocketEvent('42["message",{"sessionId":"session-1","event":{"type":"chat","sender":"user","id":"question-1","content":"question"}}]', 'session-1'), {
  kind: 'user-message', sessionId: 'session-1', messageId: 'question-1', text: 'question',
});
assert.deepEqual(parseCueSocketEvent('42["message",{"sessionId":"session-1","event":{"type":"statusUpdate","agentStatus":"completed","targetEventId":"reply-1"}}]', 'session-1'), {
  kind: 'status', sessionId: 'session-1', status: 'completed', messageId: 'reply-1',
});
assert.deepEqual(parseCueSocketEvent('42["message",{"sessionId":"session-2","event":{"type":"chatDelta","sender":"assistant","delta":{"content":"no"}}}]', 'session-1'), null);
console.log('PASS: Cue agent, quota, history, and live event normalization');
