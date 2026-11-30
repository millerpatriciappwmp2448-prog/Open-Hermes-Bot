const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, filename);
const { buildNativeGroupPrompt, canonicalizeNativeGroupBindings, groupHasEnoughMembers, mentionedNativeGroupRecipients, nativeGroupMuseSessionId, runNativeGroupRound, selectNativeGroupRecipients, withUpdatedGroupMemberBinding, withoutGroupMember } = require('../src/nativeGroup.ts');

assert.equal(nativeGroupMuseSessionId({ 'native:muse:a': 'group-session' }, 'native:muse:a'), 'group-session');
assert.equal(nativeGroupMuseSessionId({ 'native:muse:a': '   ' }, 'native:muse:a'), undefined);
assert.equal(nativeGroupMuseSessionId({ 'native:muse:a': 'group-session' }, 'native:muse:b'), undefined);

const first = buildNativeGroupPrompt('Research', 'Cue analyst', '  Compare options  ', []);
assert.match(first, /用户消息：\nCompare options/);
assert.doesNotMatch(first, /此前智能体公开回复/);
const next = buildNativeGroupPrompt('Research', 'Muse reviewer', 'Compare options', [{ name: 'Cue analyst', text: 'Option A is cheaper.' }]);
assert.match(next, /【Cue analyst】\nOption A is cheaper\./);
assert.match(next, /不读取其他成员私聊历史/);
assert.equal(buildNativeGroupPrompt('Research', 'Muse', 'Question', [{ name: 'Empty', text: '  ' }]).includes('此前智能体公开回复'), false);
const updated = withoutGroupMember({ members: ['hermes'], nativeMembers: [{ id: 'cue' }, { id: 'muse' }], memberSessions: { cue: 'c1', muse: 'm1' } }, 'cue');
assert.deepEqual(updated.nativeMembers.map(member => member.id), ['muse']);
assert.deepEqual(updated.memberSessions, { muse: 'm1' });
assert.equal(groupHasEnoughMembers(updated), true);
assert.equal(groupHasEnoughMembers(withoutGroupMember(updated, 'muse')), false);
const roster = [{ id: 'cue', name: 'Cue 分析' }, { id: 'muse', name: 'Muse 审核' }, { id: 'hermes', name: 'Hermes Bot' }];
assert.deepEqual(selectNativeGroupRecipients('请比较方案', roster).map(row => row.id), ['cue', 'muse', 'hermes']);
assert.deepEqual(selectNativeGroupRecipients('请 @Muse 审核 看看', roster).map(row => row.id), ['muse']);
assert.deepEqual(mentionedNativeGroupRecipients('@Muse 审核 和 @Cue 分析', roster).map(row => row.id), ['cue', 'muse']);
assert.deepEqual(mentionedNativeGroupRecipients('@Muse    审核', roster).map(row => row.id), ['muse']);
assert.deepEqual(mentionedNativeGroupRecipients('`@Muse 审核`', roster), []);
assert.deepEqual(mentionedNativeGroupRecipients('https://example.test/@Muse', roster), []);
assert.deepEqual(selectNativeGroupRecipients('请 @Muse 审核 看看', roster, 'manual').map(row => row.id), ['muse']);
assert.deepEqual(selectNativeGroupRecipients('直接回复我', roster, 'manual'), []);
const handoffPrompt = buildNativeGroupPrompt('Research', 'Cue 分析', '@Writer：结论如下', [], roster.map(row => row.name), { mode: 'auto', teammates: roster.filter(row => row.id !== 'cue'), assignments: [] });
assert.match(handoffPrompt, /可交接成员：Cue 分析、Muse 审核、Hermes Bot/);
assert.match(handoffPrompt, /回复正文提及 @精确成员名会自动/);
const renamed = withUpdatedGroupMemberBinding({ nativeMembers: [{ id: 'cue', name: 'Old display' }] }, {
  id: 'cue', provider: 'cue', accountId: 'account-1', agentId: 'agent-1', name: 'New display', section: 'Research',
});
assert.deepEqual(renamed.nativeMembers.map(member => [member.name, member.section]), [['New display', 'Research']]);
const accountBot = { id: 'native:cue:account-1', provider: 'cue', accountId: 'account-1', agentId: 'agent-1', sessionId: 'session-1', name: 'Cue Bot' };
const oldAccountBot = { ...accountBot, id: 'native:cue:account-1:agent-2', agentId: 'agent-2', sessionId: 'session-2', name: 'Old Cue Bot' };
const migrated = canonicalizeNativeGroupBindings([{ nativeMembers: [oldAccountBot, accountBot] }], [oldAccountBot, accountBot]);
assert.deepEqual(migrated[0].nativeMembers.map(member => member.id), [accountBot.id], 'legacy duplicate account bots collapse to the canonical room member');
assert.equal(oldAccountBot.sessionId, 'session-2', 'migration does not mutate or erase historical binding records');

async function runRound({ brief = 'Please review this', mode = 'auto', answers = [] } = {}) {
  const prompts = [];
  const replies = [];
  const handoffs = [];
  const failures = [];
  let index = 0;
  const result = await runNativeGroupRound({
    groupName: 'Research', brief, recipients: roster, mode, cancelled: () => false,
    runTurn: async (recipient, prompt, turn) => { prompts.push({ recipient, prompt, turn }); const answer = answers[index++]; return typeof answer === 'function' ? answer(recipient, turn) : answer || '[FINAL] Done'; },
    onReply: (recipient, text, turn, final) => replies.push({ recipient: recipient.id, text, turn, final }),
    onHandoff: (source, target, text) => handoffs.push({ source: source.id, target: target.id, text }),
    onFailure: (recipient, error) => failures.push({ recipient: recipient.id, error: String(error) }),
  });
  return { result, prompts, replies, handoffs, failures };
}

(async () => {
  const handoff = await runRound({ answers: ['[HANDOFF]["muse"]\nCheck this claim.', '[FINAL] Verified.'] });
  assert.equal(handoff.result, 'complete');
  assert.deepEqual(handoff.prompts.map(row => row.recipient.id), ['cue', 'muse']);
  assert.match(handoff.prompts[1].prompt, /分配给你的任务：\n【Cue 分析】\nCheck this claim\./);
  assert.deepEqual(handoff.handoffs.map(row => row.target), ['muse']);
  assert.equal(handoff.replies[1].final, true);

  const mentioned = await runRound({ brief: '请 @Muse 审核 检查这个', answers: ['[FINAL] 已检查。'] });
  assert.equal(mentioned.result, 'complete');
  assert.deepEqual(mentioned.prompts.map(row => row.recipient.id), ['muse']);

  const manual = await runRound({ brief: '仅 @Muse 审核 看看', mode: 'manual', answers: ['收到。'] });
  assert.equal(manual.result, 'waiting');
  assert.deepEqual(manual.prompts.map(row => row.recipient.id), ['muse']);
  assert.deepEqual(manual.handoffs, []);

  const autoMentionHandoff = await runRound({ brief: '请 @Cue 分析 比较方案', answers: ['请 @Muse 审核核对风险。', '[FINAL] 风险已核对。'] });
  assert.equal(autoMentionHandoff.result, 'complete');
  assert.deepEqual(autoMentionHandoff.prompts.map(row => row.recipient.id), ['cue', 'muse']);
  assert.match(autoMentionHandoff.prompts[1].prompt, /分配给你的任务：\n【Cue 分析】\n请 @Muse 审核核对风险。/);
  assert.deepEqual(autoMentionHandoff.handoffs.map(row => row.target), ['muse']);

  const whitespaceMentionHandoff = await runRound({ brief: '@Cue 分析 比较方案', answers: ['下一步交给 @Muse    审核 复核细节。', '[FINAL] 已复核。'] });
  assert.equal(whitespaceMentionHandoff.result, 'complete');
  assert.deepEqual(whitespaceMentionHandoff.prompts.map(row => row.recipient.id), ['cue', 'muse']);

  const codeMentionDoesNotHandoff = await runRound({ brief: '@Cue 分析 比较方案', answers: ['示例代码：`@Muse 审核` 不代表交接。', '[FINAL] 不应到达。'] });
  assert.equal(codeMentionDoesNotHandoff.result, 'complete');
  assert.deepEqual(codeMentionDoesNotHandoff.prompts.map(row => row.recipient.id), ['cue']);

  const urlMentionDoesNotHandoff = await runRound({ brief: '@Cue 分析 比较方案', answers: ['请参考 https://example.com/@Muse 审核。'] });
  assert.equal(urlMentionDoesNotHandoff.result, 'complete');
  assert.deepEqual(urlMentionDoesNotHandoff.prompts.map(row => row.recipient.id), ['cue']);

  const autoMentionFinal = await runRound({ brief: '请 @Cue 分析 比较方案', answers: ['[FINAL] 已完成，并 @Muse 审核留意。'] });
  assert.equal(autoMentionFinal.result, 'complete');
  assert.deepEqual(autoMentionFinal.prompts.map(row => row.recipient.id), ['cue']);

  const invalid = await runRound({ answers: ['[HANDOFF]["not-in-roster"]\nDo this.'] });
  assert.equal(invalid.result, 'complete');
  assert.equal(invalid.failures.length, 1);
  assert.match(invalid.failures[0].error, /交接目标不在当前群组内/);

  const final = await runRound({ answers: ['[FINAL] Finished.'] });
  assert.equal(final.result, 'complete');
  assert.deepEqual(final.prompts.map(row => row.recipient.id), ['cue']);

  let cancelled = false;
  let calls = 0;
  const stopped = await runNativeGroupRound({ groupName: 'Research', brief: 'Do work', recipients: roster, mode: 'auto',
    cancelled: () => cancelled, runTurn: async () => { calls++; cancelled = true; return 'too late'; },
    onReply() { assert.fail('cancelled turn must not publish a reply'); }, onHandoff() {}, onFailure() {},
  });
  assert.equal(stopped, 'cancelled');
  assert.equal(calls, 1);

  const limit = await runRound({ brief: '@Cue 分析 Do work', answers: Array.from({ length: 21 }, (_, position) => recipient => {
    const target = recipient.id === 'cue' ? 'muse' : recipient.id === 'muse' ? 'hermes' : 'cue';
    return `[HANDOFF]["${target}"]\nTask ${position}`;
  }) });
  assert.equal(limit.result, 'limit');
  assert.equal(limit.prompts.length, 20);
  assert.equal(limit.failures.length, 0);
  console.log('PASS: bounded cross-provider group orchestration and handoff regressions');
})().catch(error => { console.error(error); process.exitCode = 1; });