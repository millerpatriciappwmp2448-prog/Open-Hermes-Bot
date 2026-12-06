const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, filename);
const { museEventName, museEventText, museEventPayload, museEventSessionId, museEventUserMessageId, museEventMessageId, museEventSequence, museEventActivityCode, museActivityBusy, museTurnCanSettle, museEventToolInfo, museActivityLabelKey, museHistoryEvents, museStreamAck, museStreamAckError, museAssistantReplyAfterAck } = require('../src/museEvents.ts');

assert.equal(museEventName({ type: 'event', event: 'delta.text_append' }), 'delta.text_append');
assert.equal(museEventName({ type: 'event', event_name: 'message.assistant' }), 'message.assistant');
assert.equal(museEventSessionId({ event: 'message.assistant', payload: { chat_context: { session_id: 'session-nested' } } }), 'session-nested');
assert.equal(museEventUserMessageId({ event: 'delta.text_append', payload: { parent_message_id: 'user-nested' } }), 'user-nested');
assert.equal(museEventMessageId({ event: 'message.assistant', message: { message_id: 'assistant-nested' } }), 'assistant-nested');
assert.equal(museEventUserMessageId({ event: 'delta.text_append', payload: { chat_context: { parentMessageId: 'user-context' } } }), 'user-context');
assert.equal(museEventMessageId({ event: 'message.assistant', payload: { chat_context: { messageId: 'assistant-context' } } }), 'assistant-context');
assert.equal(museEventSequence({ event: 'agent.status', seq: '17' }), 17);
assert.equal(museEventActivityCode({ event: 'agent.status', payload: { activity_code: 'online' } }), 'online');
assert.equal(museActivityBusy('working'), true);
assert.equal(museActivityBusy('waiting_for_subagents'), true);
assert.equal(museActivityBusy('guided_onboarding'), true);
assert.equal(museActivityBusy('online'), false);
assert.equal(museActivityBusy('idle'), false);
assert.equal(museActivityBusy('completed'), false);
assert.equal(museActivityBusy('unknown_vendor_activity'), true);
assert.equal(museActivityBusy('working', false), false);
assert.equal(museActivityBusy('idle', true), true);
assert.equal(museTurnCanSettle('online', 0, false), false);
assert.equal(museTurnCanSettle('online', 1, true), false);
assert.equal(museTurnCanSettle('working', 1, false), false);
assert.equal(museTurnCanSettle('unknown_vendor_activity', 1, false), false);
assert.equal(museTurnCanSettle('online', 1, false), true);
assert.deepEqual(museHistoryEvents({ data: { result: { history: { messages: [{ id: 'history-1' }] } } } }), [{ id: 'history-1' }]);
assert.equal(museEventPayload({ payload: { session_id: 'session-1' } }).session_id, 'session-1');
assert.equal(museEventText('delta.text_append', { text: 'partial ' }), 'partial ');
assert.equal(museEventText('delta.message_done', { transcript: { messages: [
  { role: 'user', content: [{ type: 'text', text: 'prompt' }] },
  { role: 'assistant', content: [{ type: 'text', text: 'final' }, { type: 'markdown', text: 'answer' }] },
] } }), 'final\n\nanswer');
assert.equal(museEventText('message.assistant', { message: { content: [{ type: 'text', text: 'nested' }] } }), 'nested');
assert.equal(museEventText('agent.status', { text: 'not a chat message' }), '');
assert.deepEqual(museStreamAck('{"type":"event","event":"delta.message_start"}\n{"ok":true,"session_id":"session-1","user_message_id":"message-1"}'), { ok: true, session_id: 'session-1', user_message_id: 'message-1' });
assert.equal(museStreamAckError('{"ok":false,"error":"session unavailable"}'), 'session unavailable');
assert.equal(museStreamAckError('{"ok":true}'), 'Muse 返回的发送确认缺少会话或消息 ID。');
assert.equal(museStreamAckError('{"type":"event","event":"delta.message_start"}'), 'Muse 未确认本次消息发送。');
assert.equal(museAssistantReplyAfterAck(JSON.stringify({ result: { events: [
  { event: 'message.user', message_id: 'old-user', content: 'old' },
  { event: 'message.assistant', message_id: 'old-reply', content: 'old reply' },
  { event: 'message.user', message_id: 'new-user', content: 'new' },
  { event: 'delta.message_done', message_id: 'new-reply', display_text: 'new reply' },
  { event: 'message.assistant', message_id: 'new-reply-2', content: 'second reply' },
] } }), 'new-user'), 'new reply\n\nsecond reply');
assert.equal(museAssistantReplyAfterAck(JSON.stringify({ result: { events: [
  { event: 'message.user', payload: { message_id: 'nested-user', role: 'user', content: 'prompt' } },
  { event: 'delta.message_done', payload: { user_message_id: 'nested-user', message_id: 'nested-reply', display_text: 'nested reply' } },
] } }), 'nested-user'), 'nested reply');
assert.deepEqual(museEventToolInfo('delta.tool_start', { payload: { tool_name: 'web_search' } }), { name: 'web_search', status: 'running' });
assert.deepEqual(museEventToolInfo('delta.tool_done', { payload: { tool: { name: 'web_search' } } }), { name: 'web_search', status: 'done' });
assert.deepEqual(museEventToolInfo('tool.call', { payload: { tool_call: { name: 'bash', status: 'completed' } } }), { name: 'bash', status: 'done' });
assert.equal(museEventToolInfo('delta.text_append', { payload: { text: 'hello' } }), null);
assert.equal(museActivityLabelKey('searching'), '正在联网搜索');
assert.equal(museActivityLabelKey('browsing_web'), '正在浏览网页与电脑');
assert.equal(museActivityLabelKey('running_code'), '正在运行代码与命令');
assert.equal(museActivityLabelKey('waiting_for_subagents'), '正在等待子智能体协作');
assert.equal(museActivityLabelKey('online'), '');
console.log('PASS: Muse streaming event names and assistant transcript extraction');
