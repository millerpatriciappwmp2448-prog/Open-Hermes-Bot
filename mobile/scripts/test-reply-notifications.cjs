const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const ts = require('typescript');
require.extensions['.ts'] = (mod, filename) => mod._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText, filename);
const { attachReplyNotificationAvatar, createReplyNotifier, formatReplyNotificationPreview, notificationTarget } = require('../src/replyNotifications.ts');

const run = { host: 'https://host.test', botId: 'atlas', threadId: 'bot:atlas', sessionId: 's1', requestId: 'r1', name: 'Atlas' };
function fixture() {
  const sent = [];
  const state = { enabled: true, foreground: true, viewingThread: null, allowed: true };
  const notifier = createReplyNotifier({
    state: () => state,
    allowed: async () => state.allowed,
    present: async value => { sent.push(value); },
  });
  return { notifier, sent, state };
}
test('a completed reply notifies once when viewing the list or another chat', async () => {
  const { notifier, sent, state } = fixture();
  assert.equal(await notifier.complete(run), 'sent');
  assert.equal(await notifier.complete(run), 'duplicate');
  state.viewingThread = 'bot:other';
  assert.equal(await notifier.complete({ ...run, requestId: 'r2' }), 'sent');
  assert.equal(sent.length, 2);
  assert.equal(sent[0].name, 'Atlas');
  assert.equal(notificationTarget(sent[0]).threadId, 'bot:atlas');
  assert.equal(notificationTarget(sent[0]).sessionId, 's1');
});
test('the current chat and muted agents stay quiet; other agents keep their own defaults', async () => {
  const { notifier, sent, state } = fixture();
  state.viewingThread = run.threadId;
  assert.equal(await notifier.complete(run), 'viewing');
  state.foreground = false;
  assert.equal(await notifier.complete({ ...run, requestId: 'background' }), 'sent');
  state.enabled = false;
  assert.equal(await notifier.complete({ ...run, requestId: 'muted' }), 'muted');
  state.enabled = true;
  assert.equal(await notifier.complete({ ...run, requestId: 'other', botId: 'june' }), 'sent');
  assert.equal(sent.length, 2);
});
test('permission is never requested by completion; denial and delivery failures do not break a reply', async () => {
  const { notifier, sent, state } = fixture();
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
});
