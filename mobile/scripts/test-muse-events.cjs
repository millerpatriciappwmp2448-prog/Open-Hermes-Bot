const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, filename);
const { museEventName, museEventText, museEventArtifacts, museEventPayload, museEventSessionId, museEventUserMessageId, museEventMessageId, museEventTimestampMs, mergeNativeHistoryMessages, museEventSequence, museEventActivityCode, museActivityBusy, museTurnCanSettle, museEventToolInfo, museActivityLabelKey, museHistoryEvents, museStreamAck, museStreamAckError, museAssistantReplyAfterAck } = require('../src/museEvents.ts');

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
assert.equal(museEventTimestampMs({ ts_ms: 1710000000123 }), 1710000000123);
assert.equal(museEventTimestampMs({ payload: { created_at: 1710000000 } }), 1710000000000);
assert.equal(museEventTimestampMs({ payload: { created_at: '2026-01-02T03:04:05Z' } }), Date.parse('2026-01-02T03:04:05Z'));
{
  const merged = mergeNativeHistoryMessages(
    [
      { id: 'muse-history:1', from: 'user', text: 'hello' },
      { id: 'muse-history:2', from: 'native:muse:1', text: 'hi there' },
    ],
    [
      { id: 'muse-history:old', from: 'user', text: 'old' },
      { id: 'm-100', from: 'user', text: 'hello' },
      { id: 'native:m-100', from: 'native:muse:1', text: 'hi there' },
      { id: 'native:m-101:error', from: 'native:muse:1', text: 'network glitch', failed: true },
      { id: 'm-102', from: 'user', text: 'unsynced latest' },
    ],
    'muse-history:',
  );
  assert.deepEqual(
    merged.map(m => `${m.id}:${m.text}`),
    [
      'muse-history:1:hello',
      'muse-history:2:hi there',
      'native:m-101:error:network glitch',
      'm-102:unsynced latest',
    ],
    'mergeNativeHistoryMessages must deduplicate cloud-synced turns without dropping errors or unsynced drafts',
  );
}
{
  const artifacts = museEventArtifacts({
    event: 'delta.message_done',
    payload: {
      message: {
        content: [
          { type: 'image', filename: 'chart.png', url: 'https://muse.ai/files/chart.png', mime_type: 'image/png' },
          { type: 'file_ref', path: 'workspace/artifacts/report.html', size_bytes: 2048 },
        ],
      },
      display_text: 'Report ready [[hatch_widget:{"id":"w1","filename":"dashboard.html","path":"workspace/outputs/dashboard.html"}]]',
    },
  });
  assert.equal(artifacts.length, 3);
  assert.equal(artifacts[0].kind, 'image');
  assert.equal(artifacts[1].path, 'workspace/artifacts/report.html');
  assert.equal(artifacts[1].kind, 'artifact');
  assert.equal(artifacts[2].path, 'workspace/outputs/dashboard.html');
  assert.equal(artifacts[2].name, 'dashboard.html');
}
{
  // 2x2 image_options widget + voice/audio resources + Markdown sandbox media
  const widgetMedia = museEventArtifacts({
    event: 'message.assistant',
    payload: {
      message_id: 'msg-opt-1',
      widgets: [
        {
          widgetId: 'w-img-grid',
          kind: 'image_options',
          data: {
            multiSelect: false,
            images: [
              { path: '/workspace/avatars/cool_1.png', imageId: 'img-1' },
              { path: '/workspace/avatars/cool_2.png', imageId: 'img-2' },
              { path: '/workspace/avatars/cool_3.png', imageId: 'img-3' },
              { path: '/workspace/avatars/cool_4.png', imageId: 'img-4' },
            ],
          },
          state: { version: 1, data: { selectedIndices: [1] } },
        },
      ],
      resources: [
        { kind: 'citation', title: 'Ignore plain citation' },
        { kind: 'voice', media: { url: 'sandbox:///workspace/audio/reply.mp3' }, duration_secs: 14 },
        { kind: 'audio', fileName: 'Podcast.m4a', media: { url: '/api/session/fileserver-read?path=workspace/audio/Podcast.m4a' }, duration_ms: 42000 },
      ],
      display_text: '![preview](sandbox:///workspace/avatars/single.png)\n[clip](sandbox:///workspace/audio/md_clip.wav)',
    },
  });
  const imgs = widgetMedia.filter(a => a.kind === 'image');
  const auds = widgetMedia.filter(a => a.kind === 'audio');
  assert.equal(imgs.length, 5);
  assert.equal(imgs[0].widgetId, 'w-img-grid');
  assert.equal(imgs[0].optionIndex, 0);
  assert.equal(imgs[0].selected, false);
  assert.equal(imgs[1].selected, true);
  assert.equal(imgs[4].path, 'sandbox:///workspace/avatars/single.png');
  assert.equal(auds.length, 3);
  assert.equal(auds[0].isVoiceNote, true);
  assert.equal(auds[0].durationSec, 14);
  assert.equal(auds[1].name, 'Podcast.m4a');
  assert.equal(auds[1].durationSec, 42);
  assert.equal(auds[2].path, 'sandbox:///workspace/audio/md_clip.wav');
}
{
  // Timestamp extraction for occurred_at_ms / occurred_at & preventing stale welcome/original message from pinning below newer messages
  assert.equal(museEventTimestampMs({ occurred_at_ms: 1734000000123 }), 1734000000123);
  assert.equal(museEventTimestampMs({ payload: { occurred_at: '2026-12-13T10:00:00Z' } }), Date.parse('2026-12-13T10:00:00Z'));

  // Case A: Cloud history advanced past existing cache (where welcome scrolled out or sits earlier)
  const mergedAdvanced = mergeNativeHistoryMessages(
    [
      { id: 'muse-history:u2', from: 'user', text: '最新问题', createdAt: 5000 },
      { id: 'muse-history:a2', from: 'native:muse:1', text: '最新回复', createdAt: 6000 },
    ],
    [
      { id: 'muse-history:welcome', from: 'native:muse:1', text: '你好！我是 Muse，你的初始欢迎语。', createdAt: 1000 },
      { id: 'muse-history:u1', from: 'user', text: '老问题', createdAt: 2000 },
      { id: 'muse-history:a1', from: 'native:muse:1', text: '老回复', createdAt: 3000 },
    ],
    'muse-history:',
  );
  assert.deepEqual(
    mergedAdvanced.map(m => m.id),
    ['muse-history:u2', 'muse-history:a2'],
    'Cloud history ahead of local cache must not re-append old/original messages below newer turns',
  );

  // Case B: Original/old message without prefix before an already-synced cloud message must not teleport to bottom
  const noTeleportOldLive = mergeNativeHistoryMessages(
    [
      { id: 'muse-history:u1', from: 'user', text: '第二轮问题', createdAt: 4000 },
      { id: 'muse-history:a1', from: 'native:muse:1', text: '第二轮回复', createdAt: 5000 },
    ],
    [
      { id: 'm-old-live-welcome', from: 'native:muse:1', text: '初始欢迎语' },
      { id: 'muse-history:u1', from: 'user', text: '第二轮问题', createdAt: 4000 },
      { id: 'muse-history:a1', from: 'native:muse:1', text: '第二轮回复', createdAt: 5000 },
    ],
    'muse-history:',
  );
  assert.deepEqual(
    noTeleportOldLive.map(m => m.id),
    ['muse-history:u1', 'muse-history:a1'],
    'Old non-prefixed local message before synced cloud turns must not move below latest reply',
  );
}
console.log('PASS: Muse streaming event names and assistant transcript extraction');
