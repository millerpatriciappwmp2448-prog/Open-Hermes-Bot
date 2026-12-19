const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const ts = require('typescript');
require.extensions['.ts'] = (mod, filename) => mod._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText, filename);
const {
  attachReplyNotificationAvatar,
  createReplyNotifier,
  detectNewNativeAssistantReply,
  emitForegroundReplyBanner,
  formatReplyNotificationPreview,
  notificationTarget,
  subscribeForegroundReplyBanner,
} = require('../src/replyNotifications.ts');

const run = { host: 'https://host.test', botId: 'atlas', threadId: 'bot:atlas', sessionId: 's1', requestId: 'r1', name: 'Atlas' };
function fixture() {
  const sent = [];
  const unread = [];
  const state = { enabled: true, foreground: true, viewingThread: null, allowed: true };
  const notifier = createReplyNotifier({
    state: () => state,
    allowed: async () => state.allowed,
    present: async value => { sent.push(value); },
    onUnread: value => { unread.push(value); },
  });
  return { notifier, sent, unread, state };
}
test('foreground never pops system banners and marks unread; background notifies once with routing metadata', async () => {
  const { notifier, sent, unread, state } = fixture();
  assert.equal(await notifier.complete(run), 'foreground');
  assert.equal(await notifier.complete(run), 'duplicate');
  assert.equal(unread.length, 1);
  assert.equal(sent.length, 0);
  state.viewingThread = 'bot:other';
  assert.equal(await notifier.complete({ ...run, requestId: 'r2' }), 'foreground');
  assert.equal(unread.length, 2);
  assert.equal(sent.length, 0);
  state.foreground = false;
  assert.equal(await notifier.complete({ ...run, requestId: 'r3' }), 'sent');
  assert.equal(unread.length, 3);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].name, 'Atlas');
  assert.equal(notificationTarget(sent[0]).threadId, 'bot:atlas');
  assert.equal(notificationTarget(sent[0]).sessionId, 's1');
});
test('the current chat and muted agents stay quiet; muted still marks unread if eligible', async () => {
  const { notifier, sent, unread, state } = fixture();
  state.viewingThread = run.threadId;
  assert.equal(await notifier.complete(run), 'viewing');
  assert.equal(unread.length, 0);
  state.foreground = false;
  assert.equal(await notifier.complete({ ...run, requestId: 'background' }), 'sent');
  assert.equal(unread.length, 1);
  state.enabled = false;
  assert.equal(await notifier.complete({ ...run, requestId: 'muted' }), 'muted');
  assert.equal(unread.length, 1);
  state.enabled = true;
  assert.equal(await notifier.complete({ ...run, requestId: 'other', botId: 'june' }), 'sent');
  assert.equal(sent.length, 2);
});
test('permission is never requested by completion; denial and delivery failures do not break a reply', async () => {
  const { notifier, sent, state } = fixture();
  state.foreground = false;
  state.allowed = false;
  assert.equal(await notifier.complete(run), 'denied');
  assert.equal(sent.length, 0);
  const broken = createReplyNotifier({ state: () => state, allowed: async () => { throw Error('native module unavailable'); }, present() { assert.fail(); } });
  assert.equal(await broken.complete(run), 'failed');
  const refused = createReplyNotifier({ state: () => state, allowed: async () => true, present: async () => { throw Error('OS rejected notification'); } });
  assert.equal(await refused.complete(run), 'failed');
});
test('pending deliveries recheck focus/mute and share deduplication across simultaneous callbacks', async () => {
  const { state } = fixture();
  state.foreground = false;
  let release;
  const sent = [];
  const notifier = createReplyNotifier({ state: () => state, allowed: () => new Promise(r => { release = r; }), present: async value => sent.push(value) });
  const first = notifier.complete(run);
  assert.equal(await notifier.complete(run), 'duplicate');
  state.enabled = false;
  release(true);
  assert.equal(await first, 'muted');
  assert.equal(sent.length, 0);
});
test('response routing accepts only Hermes reply notifications with valid identifiers', () => {
  for (const invalid of [null, {}, [], { threadId: 'bot:x' }, { kind: 'hermes-reply', threadId: 'bot:x', botId: 'y', sessionId: 's' }]) {
    assert.equal(notificationTarget(invalid), null);
  }
});

test('group notification targets carry an explicit group ID rather than impersonating a private chat', () => {
  const group = { ...run, kind: 'hermes-reply', threadId: 'g-work', groupId: 'g-work' };
  assert.equal(notificationTarget(group)?.groupId, 'g-work');
  assert.equal(notificationTarget({ ...group, groupId: 'g-other' }), null);
  assert.equal(notificationTarget({ ...group, groupId: 'bot:atlas', threadId: 'bot:atlas' }), null);
  assert.equal(notificationTarget({ ...group, groupId: undefined }), null);
});

test('WeChat-style reply notifications format message previews cleanly and omit preview text from routing data', () => {
  const formatted = formatReplyNotificationPreview('**你好**，看看 [文档](https://example.com) 和 ```js\nconsole.log(1)\n``` 以及 ![pic](a.png)');
  assert.equal(formatted, '你好 ，看看 文档 和 [代码] 以及 [图片]');

  const longText = '这是一条非常长的回复内容'.repeat(20);
  const clipped = formatReplyNotificationPreview(longText);
  assert.ok(clipped.length <= 110 && clipped.endsWith('…'));

  const deviceSrc = fs.readFileSync(require.resolve('../src/notificationDevice.ts'), 'utf8');
  assert.equal(deviceSrc.includes("t('回复已完成')"), false, 'notificationDevice must use message preview instead of 回复已完成');
  assert.match(deviceSrc, /formatReplyNotificationPreview\(notice\.preview/);
  assert.match(deviceSrc, /const body = isGroup \? `\$\{notice\.name\}: \$\{preview\}` : preview;/);
  assert.match(deviceSrc, /data:\s*routingData/);
});

test('bot reply notifications resolve per-bot avatar specs and configure iOS communication notifications', () => {
  const path = require('node:path');
  const bots = [
    {
      id: 'muse-1',
      shape: 'cercle',
      color: '#1d4ed8',
      avatarStyle: 'muse-live',
      nativeBinding: { provider: 'muse', accountId: 'acc-muse-1' },
    },
    {
      id: 'cue-1',
      shape: 'squircle',
      color: '#2563eb',
      avatarStyle: 'brand',
      nativeBinding: { provider: 'cue', accountId: 'acc-cue-1' },
    },
    {
      id: 'hermes-1',
      shape: 'galet',
      color: '#10b981',
      avatarStyle: 'bloub',
    },
  ];
  const museCached = accountId => (accountId === 'acc-muse-1'
    ? { posterUri: 'file:///var/mobile/muse-1.png', videoUri: 'file:///var/mobile/muse-1.mp4' }
    : null);

  const museNotice = attachReplyNotificationAvatar({ ...run, botId: 'muse-1', threadId: 'bot:muse-1' }, bots, museCached);
  assert.deepEqual(museNotice.avatar, {
    style: 'muse-live',
    provider: 'muse',
    accountId: 'acc-muse-1',
    shape: 'cercle',
    color: '#1d4ed8',
    imageUri: 'file:///var/mobile/muse-1.png',
    videoUri: 'file:///var/mobile/muse-1.mp4',
  });

  const cueNotice = attachReplyNotificationAvatar({ ...run, botId: 'cue-1', threadId: 'bot:cue-1' }, bots, museCached);
  assert.deepEqual(cueNotice.avatar, {
    style: 'brand',
    provider: 'cue',
    accountId: 'acc-cue-1',
    shape: 'squircle',
    color: '#2563eb',
  });

  const bloubNotice = attachReplyNotificationAvatar({ ...run, botId: 'hermes-1', threadId: 'bot:hermes-1' }, bots, museCached);
  assert.deepEqual(bloubNotice.avatar, {
    style: 'bloub',
    shape: 'galet',
    color: '#10b981',
  });

  const appJson = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'app.json'), 'utf8'));
  assert.ok(appJson.expo.ios.infoPlist.NSUserActivityTypes.includes('INSendMessageIntent'));

  const buildScript = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'build-trollstore-ipa.sh'), 'utf8');
  assert.ok(buildScript.includes("'com.apple.developer.usernotifications.communication': True"));

  const notifierSwift = fs.readFileSync(
    path.join(__dirname, '..', 'modules', 'hermes-core', 'Sources', 'HermesCommunicationNotifier.swift'),
    'utf8',
  );
  assert.match(notifierSwift, /INSendMessageIntent\(/);
  assert.match(notifierSwift, /INImage\(imageData:/);
  assert.match(notifierSwift, /content\.updating\(from:\s*intent\)/);

  const convSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'ConversationsScreen.tsx'), 'utf8');
  assert.match(convSrc, /#22c55e/);
  assert.match(convSrc, /thread-unread-dot-/);
  assert.match(convSrc, /pinned-unread-dot-/);
  assert.match(convSrc, /workspace-filter-unread-/);

  const chatSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'ChatScreen.tsx'), 'utf8');
  assert.match(chatSrc, /chat-back-unread-dot/);
  assert.match(chatSrc, /#22c55e/);
});

test('detectNewNativeAssistantReply alerts on newly arrived Muse scheduled messages without spamming cold hydration', () => {
  const existing = [
    { id: 'muse-history:m1', from: 'user', text: '每天早上9点发早报', createdAt: 1700000000000 },
    { id: 'muse-history:m2', from: 'native:muse:acc1', text: '好的，已设置定时任务。', createdAt: 1700000010000 },
  ];
  // Cold start (empty existingRows) must never notify on historical rows.
  assert.equal(
    detectNewNativeAssistantReply({ existingRows: [], mergedRows: existing, botId: 'native:muse:acc1' }),
    null,
  );
  // Older backfilled rows must never notify.
  assert.equal(
    detectNewNativeAssistantReply({
      existingRows: existing,
      mergedRows: [{ id: 'muse-history:m0', from: 'native:muse:acc1', text: '更早的历史消息', createdAt: 1699999000000 }, ...existing],
      botId: 'native:muse:acc1',
    }),
    null,
  );
  // Newly arrived scheduled task reply from Muse cloud MUST be detected.
  const scheduled = {
    id: 'muse-history:m3',
    from: 'native:muse:acc1',
    text: '早安！今日 AI 要闻整理完毕。',
    createdAt: 1700086400000,
  };
  const detected = detectNewNativeAssistantReply({
    existingRows: existing,
    mergedRows: [...existing, scheduled],
    botId: 'native:muse:acc1',
  });
  assert.ok(detected);
  assert.equal(detected.id, 'muse-history:m3');
  assert.equal(detected.preview, '早安！今日 AI 要闻整理完毕。');

  // Foreground banner pub/sub deduplicates identical reply notices.
  const seen = [];
  const unsub = subscribeForegroundReplyBanner(item => seen.push(item));
  try {
    const notice = {
      host: 'native:muse',
      botId: 'native:muse:acc1',
      threadId: 'bot:native:muse:acc1',
      sessionId: 'sess-1',
      requestId: 'history:muse-history:m3',
      name: 'Muse',
      preview: detected.preview,
    };
    emitForegroundReplyBanner(notice);
    emitForegroundReplyBanner(notice);
    assert.equal(seen.length, 1);
    assert.equal(seen[0].preview, '早安！今日 AI 要闻整理完毕。');
  } finally {
    unsub();
  }
});
