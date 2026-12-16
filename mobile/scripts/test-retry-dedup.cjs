const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const React = require('react');
const { act, create } = require('react-test-renderer');
const harness = require('./helpers/native-screen-harness.cjs');

const { appendOutgoingMessage } = require('../src/store/helpers.ts');
const { StoreProvider, useStore } = require('../src/store.tsx');

test('appendOutgoingMessage collapses failed attempts into a single user bubble while preserving legitimate sends', () => {
  const mkUser = (id, text, extra = {}) => ({ id, from: 'user', text, createdAt: 1000, ...extra });
  const mkErr = (id, text = '发送失败') => ({ id, from: 'bot-1', text, failed: true, createdAt: 1100 });
  const mkBot = (id, text = '收到') => ({ id, from: 'bot-1', text, createdAt: 1200 });

  // 1. Trailing failed turn + explicit retry (retryMessageId + retryFailedMessageId)
  const s1 = appendOutgoingMessage(
    [mkUser('u1', '帮我查一下'), mkErr('e1')],
    mkUser('u2', '帮我查一下'),
    { retryMessageId: 'u1', retryFailedMessageId: 'e1' },
  );
  assert.deepEqual(s1.map(m => `${m.id}:${m.text}`), ['u2:帮我查一下']);

  // 2. Repeated consecutive failed retries never stack duplicate user bubbles
  const s2a = [mkUser('u1', '第一条'), mkErr('e1')];
  const s2b = appendOutgoingMessage(s2a, mkUser('u2', '第一条'), { retryMessageId: 'u1', retryFailedMessageId: 'e1' });
  const s2c = [...s2b, mkErr('e2')];
  const s2d = appendOutgoingMessage(s2c, mkUser('u3', '第一条'), { retryMessageId: 'u2', retryFailedMessageId: 'e2' });
  assert.deepEqual(s2d.map(m => `${m.id}:${m.text}`), ['u3:第一条']);

  // 3. Manual re-send of the exact same text or attachment after a trailing failure (no explicit IDs)
  const att = { name: 'report.pdf', size: '12 KB', uri: 'file:///tmp/report.pdf', mimeType: 'application/pdf' };
  const s3Text = appendOutgoingMessage(
    [mkUser('u1', '相同   文案'), mkErr('e1')],
    mkUser('u2', '相同 文案'),
  );
  assert.deepEqual(s3Text.map(m => m.id), ['u2']);

  const s3Att = appendOutgoingMessage(
    [mkUser('ua1', 'report.pdf', { kind: 'attachment', attachment: att }), mkErr('ea1')],
    mkUser('ua2', 'report.pdf', { kind: 'attachment', attachment: att }),
  );
  assert.deepEqual(s3Att.map(m => m.id), ['ua2']);

  // 4. Already-stacked legacy duplicates [U1, U2, E2(failed)] collapse down to 1 user bubble
  const s4 = appendOutgoingMessage(
    [mkBot('a0', '你好'), mkUser('u1', '重复消息'), mkUser('u2', '重复消息'), mkErr('e2')],
    mkUser('u3', '重复消息'),
    { retryMessageId: 'u2', retryFailedMessageId: 'e2' },
  );
  assert.deepEqual(s4.map(m => m.id), ['a0', 'u3']);

  // 5. Intentional resend of an ALREADY ANSWERED user message preserves history
  const s5 = appendOutgoingMessage(
    [mkUser('u1', '早安'), mkBot('a1', '早安！'), mkUser('u2', '今天天气？'), mkBot('a2', '晴朗')],
    mkUser('u3', '早安'),
    { retryMessageId: 'u1' },
  );
  assert.deepEqual(s5.map(m => m.id), ['u1', 'a1', 'u2', 'a2', 'u3']);

  // 6. Sending a DIFFERENT text right after a failed message keeps the earlier failed turn
  const s6 = appendOutgoingMessage(
    [mkUser('u1', '旧问题'), mkErr('e1')],
    mkUser('u2', '换一个新问题'),
  );
  assert.deepEqual(s6.map(m => m.id), ['u1', 'e1', 'u2']);

  // 7. Retrying an older failed turn in the middle [U1, E1(failed), U2, A2] removes U1+E1 and moves U1 to bottom
  const s7 = appendOutgoingMessage(
    [mkUser('u1', '早先失败的消息'), mkErr('e1'), mkUser('u2', '后面的问题'), mkBot('a2', '后面的回答')],
    mkUser('u3', '早先失败的消息'),
    { retryMessageId: 'u1', retryFailedMessageId: 'e1' },
  );
  assert.deepEqual(s7.map(m => m.id), ['u2', 'a2', 'u3']);
});

test('StoreProvider.send collapses failed offline resends into a single user message and ChatScreen wires retryPayloadFor', async () => {
  let latest;
  function Probe() {
    latest = useStore();
    return null;
  }
  const tree = create(
    React.createElement(StoreProvider, null, React.createElement(Probe)),
    { createNodeMock: harness.createNodeMock },
  );
  try {
    await act(async () => {
      await new Promise(r => setTimeout(r, 40));
    });
    const thread = latest.threads.find(t => t.kind === 'bot');
    assert.ok(thread, 'Expected at least one bot thread in store');
    const baseLen = (latest.messages[thread.id] || []).length;

    // 1. Offline send produces 1 user message + 1 failed notice
    await act(async () => {
      latest.send(thread.id, { text: '测试失败重发只保留一条' });
    });
    const afterFail = latest.messages[thread.id] || [];
    assert.equal(afterFail.length, baseLen + 2);
    const failedUser = afterFail[afterFail.length - 2];
    const failedErr = afterFail[afterFail.length - 1];
    assert.equal(failedUser.from, 'user');
    assert.equal(failedErr.failed, true);

    // 2. Explicit retry replaces previous failed user+error rather than stacking
    await act(async () => {
      latest.send(thread.id, {
        text: '测试失败重发只保留一条',
        retryMessageId: failedUser.id,
        retryFailedMessageId: failedErr.id,
      });
    });
    const afterExplicitRetry = latest.messages[thread.id] || [];
    assert.equal(afterExplicitRetry.length, baseLen + 2);
    assert.equal(
      afterExplicitRetry.filter(m => m.from === 'user' && m.text === '测试失败重发只保留一条').length,
      1,
      'Explicit retry must keep strictly 1 user bubble',
    );

    // 3. Manual identical resend right after failure also replaces rather than stacking
    await act(async () => {
      latest.send(thread.id, { text: '测试失败重发只保留一条' });
    });
    const afterManualResend = latest.messages[thread.id] || [];
    assert.equal(afterManualResend.length, baseLen + 2);
    assert.equal(
      afterManualResend.filter(m => m.from === 'user' && m.text === '测试失败重发只保留一条').length,
      1,
      'Manual identical resend after failure must keep strictly 1 user bubble',
    );
  } finally {
    await act(async () => tree.unmount());
  }

  // 4. ChatScreen wires retryPayloadFor across all 4 retry/resend entry points while preserving existing test invariants
  const chatSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'ChatScreen.tsx'), 'utf8');
  assert.match(chatSrc, /const retryPayloadFor = \(/);
  assert.match(chatSrc, /testID="chat-failed-retry-btn"[\s\S]*?delivery\(retryPayload\)/);
  assert.match(chatSrc, /testID="chat-inline-retry"[\s\S]*?retryPayloadFor\(lastUserMessage, message\)/);
  assert.match(chatSrc, /retryPayloadFor\(lastUserMessage, lastTurn\)/);
  assert.match(chatSrc, /onResend=\{msg => \{[\s\S]*?retryPayloadFor\(msg\)[\s\S]*?retryPayloadFor\(precedingUser \|\| lastUserMessage, msg\)/);
});
