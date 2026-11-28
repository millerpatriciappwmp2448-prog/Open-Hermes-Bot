const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, filename);
const { buildNativeGroupPrompt, groupHasEnoughMembers, withUpdatedGroupMemberBinding, withoutGroupMember } = require('../src/nativeGroup.ts');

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
const renamed = withUpdatedGroupMemberBinding({ nativeMembers: [{ id: 'cue', name: 'Old display' }] }, {
  id: 'cue', provider: 'cue', accountId: 'account-1', agentId: 'agent-1', name: 'New display', section: 'Research',
});
assert.deepEqual(renamed.nativeMembers.map(member => [member.name, member.section]), [['New display', 'Research']]);
console.log('PASS: bounded sequential group prompts carry only public replies');