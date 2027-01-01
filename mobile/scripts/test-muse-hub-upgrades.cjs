const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const React = require('react');
const { act, create } = require('react-test-renderer');
const { readSwiftFile } = require('./swift-module-reader.cjs');
const harness = require('./helpers/native-screen-harness.cjs');

const { cancelMuseChat } = require('../src/museNative.ts');
const { isMuseCommentaryEvent, museEventArtifacts } = require('../src/museEvents.ts');
const { loadMuseThreadHistory } = require('../src/providers/museProvider.ts');
const {
  MAX_MUSE_PERSONA_CHARS,
  buildPersonaBackupPath,
  saveMusePersonaFile,
  syncMusePersonaAcrossAccounts,
} = require('../src/musePersona.ts');
const {
  clearMuseYoloAudit,
  getMuseApprovalPolicy,
  getMuseYoloAuditLog,
  recordMuseYoloAudit,
  resetMuseApprovalPolicyForTests,
  setMuseApprovalPolicy,
  shouldAutoApproveMusePrompt,
} = require('../src/museApprovalPolicy.ts');
const { fetchMuseInvite, parseMuseInvite } = require('../src/museInvite.ts');
const {
  EPHEMERAL_SECRET_MARKER,
  buildEphemeralSecretPayload,
  maskSecretAccount,
  redactEphemeralSecretText,
} = require('../src/ephemeralSecret.ts');
const { MuseDocumentPreviewCard, MuseYoloAuditCapsule } = require('../src/components/MuseInlineCards.tsx');
const { MuseDocumentViewerModal } = require('../src/components/MuseRichCards.tsx');
const { NativeAccountsScreen } = require('../src/screens/NativeAccountsScreen.tsx');

test('cancelMuseChat calls /chat/cancel, falls back to /api/chat/cancel on 404, and skips lazy sessions', async () => {
  const calls = [];
  const mockGateway = async (accountId, reqPath, method, body) => {
    calls.push({ accountId, reqPath, method, body: body ? JSON.parse(body) : null });
    if (reqPath === '/chat/cancel') return { status: 404, body: '{}' };
    return { status: 200, body: '{"ok":true}' };
  };

  await cancelMuseChat('acc-1', 'muse:auto', mockGateway);
  assert.equal(calls.length, 0);

  await cancelMuseChat('acc-1', 'sess-live-1', mockGateway);
  assert.deepEqual(
    calls.map(c => `${c.method} ${c.reqPath}`),
    ['POST /chat/cancel', 'POST /api/chat/cancel'],
  );
  assert.deepEqual(calls[0].body, { session_id: 'sess-live-1' });
});

test('isMuseCommentaryEvent identifies pre-tool commentary without misclassifying final replies', () => {
  assert.equal(isMuseCommentaryEvent({ payload: { metadata: { public_commentary: true } } }), true);
  assert.equal(isMuseCommentaryEvent({ payload: { metadata: { message_kind: 'commentary' } } }), true);
  assert.equal(isMuseCommentaryEvent({ message: { metadata: { recipient: 'commentary' } } }), true);
  assert.equal(isMuseCommentaryEvent({ payload: { metadata: { message_kind: 'final' }, display_text: '完成' } }), false);

  const storeSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'store.tsx'), 'utf8');
  assert.match(storeSrc, /const commentary = isMuseCommentaryEvent\(event\);[\s\S]*?if \(commentary\) \{[\s\S]*?continue;\s*\}/);
  assert.match(storeSrc, /cancelMuseChat\(/);
});

test('musePersona validates whitelist & 50k limit, writes auto-backup, and syncs USER.md across accounts', async () => {
  const writes = [];
  const mockWriter = async (acc, filePath, text) => {
    writes.push({ acc, filePath, text });
  };
  const mockReader = async (_acc, filePath) => ({ text: `old:${filePath}` });

  const backupPath = buildPersonaBackupPath('SOUL.md', new Date(Date.UTC(2026, 11, 14, 10, 20, 30)));
  assert.equal(backupPath, 'your_files/backups/SOUL.md.20261214-102030.bak.md');

  const saveRes = await saveMusePersonaFile('acc-muse-1', 'SOUL.md', 'new soul content', {
    reader: mockReader,
    writer: mockWriter,
    now: new Date(Date.UTC(2026, 11, 14, 10, 20, 30)),
  });
  assert.equal(saveRes.backupPath, 'your_files/backups/SOUL.md.20261214-102030.bak.md');
  assert.equal(writes.length, 2);
  assert.equal(writes[0].filePath, 'your_files/backups/SOUL.md.20261214-102030.bak.md');
  assert.equal(writes[0].text, 'old:SOUL.md');
  assert.equal(writes[1].filePath, 'SOUL.md');
  assert.equal(writes[1].text, 'new soul content');

  await assert.rejects(
    () => saveMusePersonaFile('acc-muse-1', '.ssh/id_rsa', 'bad'),
    /不支持该灵魂文件类型|Unsupported persona file name/,
  );
  await assert.rejects(
    () => saveMusePersonaFile('acc-muse-1', 'SOUL.md', 'x'.repeat(MAX_MUSE_PERSONA_CHARS + 1)),
    /50,?000/,
  );
  await assert.rejects(
    () => syncMusePersonaAcrossAccounts(['acc-1'], 'SOUL.md', 'hi'),
    /USER\.md|AGENTS\.md/,
  );

  const syncRes = await syncMusePersonaAcrossAccounts(
    ['acc-1', 'acc-2', 'acc-1'],
    'USER.md',
    'User likes concise replies.',
    { reader: mockReader, writer: mockWriter },
  );
  assert.deepEqual(syncRes.syncedAccountIds.sort(), ['acc-1', 'acc-2']);
  assert.equal(syncRes.failedAccountIds.length, 0);
  assert.equal(syncRes.backups.length, 2);
});

test('museApprovalPolicy enforces manual default, YOLO eligibility guards, and renders MuseYoloAuditCapsule', async () => {
  resetMuseApprovalPolicyForTests();
  assert.equal(getMuseApprovalPolicy('acc-muse-yolo'), 'manual');

  await setMuseApprovalPolicy('acc-muse-yolo', 'yolo');
  assert.equal(getMuseApprovalPolicy('acc-muse-yolo'), 'yolo');
  assert.equal(
    shouldAutoApproveMusePrompt('acc-muse-yolo', { approvalId: 'apr-1' }),
    true,
  );
  assert.equal(
    shouldAutoApproveMusePrompt('acc-muse-yolo', { approvalId: 'apr-2', credentialSelectionRequired: true }),
    false,
  );
  assert.equal(
    shouldAutoApproveMusePrompt('acc-muse-yolo', { approvalId: 'apr-3', editableMessage: { body: 'hi' } }),
    false,
  );

  recordMuseYoloAudit({
    accountId: 'acc-muse-yolo',
    approvalId: 'apr-1',
    title: '允许分享网页数据',
    host: 'example.com',
    summary: 'GET /api/data',
  });
  assert.equal(getMuseYoloAuditLog('acc-muse-yolo').length, 1);

  let tree;
  await act(async () => {
    tree = create(
      React.createElement(MuseYoloAuditCapsule, {
        entries: getMuseYoloAuditLog('acc-muse-yolo'),
        onClear: () => clearMuseYoloAudit('acc-muse-yolo'),
      }),
      { createNodeMock: harness.createNodeMock },
    );
  });
  try {
    const toggle = tree.root.findByProps({ testID: 'muse-yolo-audit-toggle' });
    await act(async () => toggle.props.onPress());
    const text = JSON.stringify(tree.toJSON());
    assert.ok(text.includes('允许分享网页数据'), 'expanded YOLO capsule shows approved title');
    assert.ok(text.includes('example.com'), 'expanded YOLO capsule shows target host');
  } finally {
    await act(async () => tree.unmount());
    resetMuseApprovalPolicyForTests();
  }
});

test('museInvite parses /api/hatch/invite payload, maps 401 errors, and matches Swift inviteAction bridge', async () => {
  const info = await fetchMuseInvite('acc-muse-1', false, async (_id, generate) => ({
    status: 200,
    body: JSON.stringify({
      invite_state: 'active',
      code: 'MUSE-8899',
      invite_link: 'https://muse.ai/invite/MUSE-8899',
      max_uses: 5,
      use_count: 2,
      share_text: 'Use my code MUSE-8899',
      reward: { title: 'Bonus Tokens', body: '+5000 words' },
    }),
  }));
  assert.equal(info.code, 'MUSE-8899');
  assert.equal(info.usesRemaining, 3);
  assert.equal(info.reward?.title, 'Bonus Tokens');

  await assert.rejects(
    () => fetchMuseInvite('acc-muse-1', false, async () => ({ status: 401, body: '{}' })),
    /重新授权/,
  );

  assert.throws(() => parseMuseInvite('{bad json'), /异常/);

  const swiftOps = readSwiftFile('hermes-muse', 'MuseModuleOperations.swift');
  const swiftMod = readSwiftFile('hermes-muse', 'HermesMuseModule.swift');
  assert.match(swiftOps, /func inviteAction\(accountId: String, generate: Bool = false\)[\s\S]*?muse\.ai\/api\/hatch\/invite/);
  assert.match(swiftMod, /AsyncFunction\("inviteAction"\)/);
});

test('ephemeralSecret builds masked receipts and redacts synced cloud history messages', async () => {
  assert.equal(maskSecretAccount('alice@example.com'), 'al***@example.com');
  assert.equal(maskSecretAccount('13812345678'), '138****5678');

  const payload = buildEphemeralSecretPayload({
    label: '登录密码',
    account: 'alice@example.com',
    secret: 'SuperSecretPass!987',
    note: 'Only for GitHub login',
  });
  assert.equal(payload.receiptText.includes('SuperSecretPass!987'), false);
  assert.equal(payload.receiptText.includes('al***@example.com'), true);
  assert.equal(payload.wireText.startsWith(EPHEMERAL_SECRET_MARKER), true);
  assert.equal(payload.wireText.includes('SuperSecretPass!987'), true);

  const redacted = redactEphemeralSecretText(payload.wireText);
  assert.equal(redacted.includes('SuperSecretPass!987'), false);
  assert.equal(redacted.includes('al***@example.com'), true);

  const historyRes = await loadMuseThreadHistory(
    {
      museNative: {
        gatewayRequest: async () => ({
          status: 200,
          body: JSON.stringify({
            chat_events: [
              { event: 'message.user', seq: 1, payload: { message_id: 'u1', text: payload.wireText } },
              { event: 'message.assistant', seq: 2, payload: { message_id: 'a1', display_text: '已收到，请稍候' } },
            ],
          }),
        }),
      },
      ensureSubscription: async () => 'muse-sub:acc-1',
      reloadBindings: async () => undefined,
    },
    {
      id: 'muse:acc-1',
      provider: 'muse',
      accountId: 'acc-1',
      agentId: 'sess-1',
      sessionId: 'sess-1',
      name: 'Muse',
    },
  );
  assert.ok(historyRes);
  assert.equal(historyRes.messages.length, 2);
  assert.equal(historyRes.messages[0].text.includes('SuperSecretPass!987'), false);
  assert.equal(historyRes.messages[0].text.includes('al***@example.com'), true);
});

test('NativeAccountsScreen exposes redesigned Muse invite, YOLO toggle, and connection policy card without breaking required testIDs', async () => {
  const accountsSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'NativeAccountsScreen.tsx'), 'utf8');
  assert.match(accountsSrc, /testID=\{`native-account-invite-muse-\$\{account\.accountId\}`\}/);
  assert.match(accountsSrc, /testID=\{`native-account-invite-panel-muse-\$\{account\.accountId\}`\}/);
  assert.match(accountsSrc, /testID=\{`native-account-yolo-muse-\$\{account\.accountId\}`\}/);
  assert.match(accountsSrc, /testID="muse-connection-policy-card"/);
  assert.match(accountsSrc, /testID=\{`muse-warm-limit-\$\{limitOption\}`\}/);
  assert.match(accountsSrc, /testID="muse-voice-prefer-tcp-toggle"/);

  harness.setStore({
    bots: [],
    threads: [],
    messages: {},
    connection: { status: 'offline', url: '', device: 'iPhone', model: '', provider: '' },
    prefs: { connected: false, host: '' },
    loadCodexStatus: async () => ({ enabled: false, state: 'stopped' }),
    loadCodexChats: async () => ({ projects: [], sections: [], threads: [] }),
    reloadNativeBindings: async () => {},
  });

  let tree;
  await act(async () => {
    tree = create(
      React.createElement(NativeAccountsScreen, {
        navigation: harness.navigation,
        route: { key: 'na-hub', name: 'NativeAccounts', params: {} },
      }),
      { createNodeMock: harness.createNodeMock },
    );
  });
  try {
    await act(async () => new Promise(resolve => setTimeout(resolve, 25)));
    assert.ok(tree.root.findByProps({ testID: 'botark-account-summary' }));
    assert.ok(tree.root.findByProps({ testID: 'muse-connection-policy-card' }));
    assert.ok(tree.root.findByProps({ testID: 'muse-warm-limit-2' }));
    assert.ok(tree.root.findByProps({ testID: 'muse-voice-prefer-tcp-toggle' }));
    assert.ok(tree.root.findByProps({ testID: 'native-proxy-card' }));
  } finally {
    await act(async () => tree.unmount());
  }
});

test('museEventArtifacts and MuseDocumentPreviewCard support Muse file/slides/letter inline preview cards', async () => {
  const artifacts = museEventArtifacts({
    event_name: 'delta.presentation',
    payload: {
      presentation: {
        presentation_id: 'pres-doc-1',
        host_message_id: 'msg-doc-1',
        kind: 'file',
        data: {
          file: {
            path: 'sandbox://workspace/english/week1_practice.md',
            label: '旅行英语第一周练习卡',
            mime: 'text/markdown',
            byte_len: 2048,
          },
        },
      },
    },
  });
  assert.equal(artifacts.length, 1);
  assert.equal(artifacts[0].kind, 'artifact');
  assert.equal(artifacts[0].name, '旅行英语第一周练习卡');
  assert.equal(artifacts[0].path, 'workspace/english/week1_practice.md');
  assert.equal(artifacts[0].sizeBytes, 2048);

  const slidesAndLetter = museEventArtifacts({
    presentations: [
      { id: 's-1', kind: 'slides', data: { deck: { path: 'sandbox://workspace/deck.html', label: '季度汇报' } } },
      { id: 'l-1', kind: 'letter', data: { title: '每日简报', body_preview: '今日重点摘要', content: { data: { path: 'sandbox://workspace/brief.md' } } } },
    ],
  });
  assert.equal(slidesAndLetter.length, 2);
  assert.equal(slidesAndLetter[0].path, 'workspace/deck.html');
  assert.equal(slidesAndLetter[1].subtitle, '今日重点摘要');

  const history = await loadMuseThreadHistory(
    {
      museNative: {
        gatewayRequest: async () => ({
          status: 200,
          body: JSON.stringify({
            chat_events: [
              {
                event: 'delta.presentation',
                seq: 1,
                payload: {
                  presentation: {
                    presentation_id: 'pres-hist-1',
                    kind: 'file',
                    data: {
                      file: {
                        path: 'sandbox://workspace/english/week1_practice.md',
                        label: '旅行英语第一周练习卡',
                      },
                    },
                  },
                },
              },
            ],
          }),
        }),
      },
      ensureSubscription: async () => 'muse-sub:acc-1',
      reloadBindings: async () => undefined,
    },
    { id: 'muse:acc-1', provider: 'muse', accountId: 'acc-1', agentId: 'sess-1', sessionId: 'sess-1', name: 'Muse' },
  );
  assert.equal(history?.messages.length, 1);
  assert.equal(history?.messages[0].text, '');
  assert.equal(history?.messages[0].artifacts?.[0].name, '旅行英语第一周练习卡');

  let opened = null;
  let tree;
  await act(async () => {
    tree = create(
      React.createElement(MuseDocumentPreviewCard, {
        accountId: 'acc-1',
        artifact: artifacts[0],
        onOpen: art => { opened = art; },
        fetchPreview: async () => '# 旅行英语第一周练习卡\n\n## 第一课：机场三句\n- **Excuse me**, where is the check-in counter?',
      }),
      { createNodeMock: harness.createNodeMock },
    );
  });
  try {
    await act(async () => new Promise(resolve => setTimeout(resolve, 15)));
    const serialized = JSON.stringify(tree.toJSON());
    assert.ok(serialized.includes('旅行英语第一周练习卡'), 'card renders bold document title');
    assert.ok(serialized.includes('MD'), 'card renders uppercase extension badge');
    assert.ok(serialized.includes('第一课：机场三句'), 'card renders loaded Markdown preview content');
    assert.equal(serialized.includes('**Excuse me**'), false, 'card strips raw markdown bold markers');
    const cardBtn = tree.root.findByProps({ testID: `muse-doc-card-${artifacts[0].id}` });
    await act(async () => cardBtn.props.onPress());
    assert.equal(opened?.path, 'workspace/english/week1_practice.md');
  } finally {
    await act(async () => tree.unmount());
  }
});

test('Swift modules compile cleanly (no for-where await, qualified static defaults key, valid bridgeScript escapes & JS)', () => {
  const modulesDir = path.join(__dirname, '..', 'modules');
  const modNames = fs.readdirSync(modulesDir).filter(name => {
    const srcDir = path.join(modulesDir, name, 'Sources');
    return fs.existsSync(srcDir) && fs.statSync(srcDir).isDirectory();
  });
  assert.ok(modNames.length >= 2);
  for (const modName of modNames) {
    const srcDir = path.join(modulesDir, modName, 'Sources');
    const files = fs.readdirSync(srcDir).filter(f => f.endsWith('.swift'));
    for (const file of files) {
      const content = fs.readFileSync(path.join(srcDir, file), 'utf8');
      assert.equal(
        /for\s+.+\s+where\s+[^\n]*\bawait\b/.test(content),
        false,
        `${modName}/${file} must not use await inside a for-where clause`,
      );
    }
  }

  const voiceSrc = readSwiftFile('hermes-muse', 'MuseOfficialVoiceEngine.swift');
  assert.equal(
    /forKey:\s*preferTcpDefaultsKey\b/.test(voiceSrc),
    false,
    'preferTcpDefaultsKey must be qualified with MuseOfficialVoiceEngine. in property initializer',
  );
  assert.match(voiceSrc, /forKey:\s*MuseOfficialVoiceEngine\.preferTcpDefaultsKey/);

  const startMarker = 'private static let bridgeScript: String = """';
  const startIdx = voiceSrc.indexOf(startMarker);
  assert.ok(startIdx >= 0, 'bridgeScript start marker found');
  const bodyStart = startIdx + startMarker.length;
  const endMatch = /\r?\n  """/.exec(voiceSrc.slice(bodyStart));
  assert.ok(endMatch, 'bridgeScript closing triple-quotes found');
  const rawBridge = voiceSrc.slice(bodyStart, bodyStart + endMatch.index);

  // Verify every backslash inside Swift multiline string literal forms a valid Swift escape
  const invalidEscapes = [];
  for (let i = 0; i < rawBridge.length; i += 1) {
    if (rawBridge[i] === '\\') {
      const next = rawBridge[i + 1];
      if (!next || !['\\', '"', "'", 'n', 'r', 't', '0', '('].includes(next) && !(next === 'u' && rawBridge[i + 2] === '{')) {
        invalidEscapes.push(rawBridge.slice(Math.max(0, i - 16), i + 20));
      } else {
        i += 1;
      }
    }
  }
  assert.deepEqual(invalidEscapes, [], `Invalid Swift escape sequence(s) in bridgeScript: ${invalidEscapes.join(' | ')}`);

  // Decode Swift string escapes and verify the resulting JS parses cleanly
  const decodedJs = rawBridge.replace(/\\([\\'"nrt0])/g, (_m, ch) => {
    if (ch === '\\') return '\\';
    if (ch === '"') return '"';
    if (ch === "'") return "'";
    if (ch === 'n') return '\n';
    if (ch === 'r') return '\r';
    if (ch === 't') return '\t';
    if (ch === '0') return '\0';
    return ch;
  });
  assert.doesNotThrow(() => new Function(decodedJs), 'Decoded bridgeScript JS must parse cleanly');
});

test('In-chat document viewing: extracts txt/pdf/pptx markdown & widget files, renders MuseDocumentViewerModal, and exposes Swift QuickLook', async () => {
  const mdArtifacts = museEventArtifacts({
    text: [
      '报告已生成：',
      '- [会议纪要.txt](sandbox:///workspace/notes/summary.txt)',
      '- [项目汇报.pptx](/workspace/slides/deck.pptx)',
      '- [年度账单.pdf](/api/session/fileserver-read?path=workspace/docs/report.pdf)',
    ].join('\n'),
  });
  assert.equal(mdArtifacts.length, 3);
  assert.deepEqual(
    mdArtifacts.map(item => item.name),
    ['会议纪要.txt', '项目汇报.pptx', '年度账单.pdf'],
  );
  assert.equal(mdArtifacts[0].path, 'workspace/notes/summary.txt');
  assert.equal(mdArtifacts[1].kind, 'artifact');
  assert.equal(mdArtifacts[2].path, 'workspace/docs/report.pdf');

  let quickLookTapped = false;
  let summarized = false;
  let closed = false;
  let tree;
  await act(async () => {
    tree = create(
      React.createElement(MuseDocumentViewerModal, {
        visible: true,
        title: '会议纪要.txt',
        extBadge: 'TXT',
        text: '第一行内容\n第二行关键决策',
        localUri: 'file:///tmp/summary.txt',
        onOpenQuickLook: () => { quickLookTapped = true; },
        onSummarize: () => { summarized = true; },
        onClose: () => { closed = true; },
      }),
      { createNodeMock: harness.createNodeMock },
    );
  });
  try {
    const serialized = JSON.stringify(tree.toJSON());
    assert.ok(serialized.includes('会议纪要.txt'));
    assert.ok(serialized.includes('TXT'));
    assert.ok(serialized.includes('第一行内容'));
    await act(async () => tree.root.findByProps({ testID: 'muse-doc-modal-quicklook-footer' }).props.onPress());
    await act(async () => tree.root.findByProps({ testID: 'muse-doc-modal-summarize' }).props.onPress());
    await act(async () => tree.root.findByProps({ testID: 'muse-doc-modal-close' }).props.onPress());
    assert.equal(quickLookTapped, true);
    assert.equal(summarized, true);
    assert.equal(closed, true);
  } finally {
    await act(async () => tree.unmount());
  }

  const opsSrc = readSwiftFile('hermes-muse', 'MuseModuleOperations.swift');
  const modSrc = readSwiftFile('hermes-muse', 'HermesMuseModule.swift');
  const podspecSrc = fs.readFileSync(path.join(__dirname, '..', 'modules', 'hermes-muse', 'HermesMuse.podspec'), 'utf8');
  assert.match(podspecSrc, /'QuickLook'/);
  assert.match(opsSrc, /import QuickLook/);
  assert.match(opsSrc, /import Compression/);
  assert.match(opsSrc, /func previewController\(_ controller: QLPreviewController, previewItemAt index: Int\) -> any QLPreviewItem/);
  assert.match(opsSrc, /case "pdf": return "application\/pdf"/);
  assert.match(opsSrc, /case "pptx": return "application\/vnd\.openxmlformats-officedocument\.presentationml\.presentation"/);
  assert.match(opsSrc, /func fetchChatMediaThumbnail\(/);
  assert.match(opsSrc, /func extractPptxSlides\(/);
  assert.match(modSrc, /AsyncFunction\("presentFilePreview"\)/);
  assert.match(modSrc, /AsyncFunction\("fetchChatDocument"\)/);
  assert.match(modSrc, /AsyncFunction\("fetchChatThumbnail"\)/);
  assert.match(modSrc, /AsyncFunction\("extractPptxSlides"\)/);
  assert.match(modSrc, /AsyncFunction\("cacheChatDocument"\)/);
  assert.equal(opsSrc.includes('try!'), false);

  const pptxWidgetArtifacts = museEventArtifacts({
    widgets: [
      {
        widget_id: 'w-ppt-1',
        kind: 'file',
        data: {
          file: {
            path: 'sandbox://workspace/artifacts/built-in.pptx',
            label: '内置版 PPT',
            mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
          },
        },
      },
      {
        widget_id: 'w-ppt-2',
        kind: 'slides',
        data: {
          deck: {
            path: 'sandbox://workspace/artifacts/skill.pptx',
            label: '技能版 PPT',
          },
          slug: 'skill-deck',
        },
      },
    ],
  });
  assert.equal(pptxWidgetArtifacts.length, 2);
  assert.deepEqual(
    pptxWidgetArtifacts.map(item => item.name),
    ['内置版 PPT', '技能版 PPT'],
  );
  assert.equal(
    pptxWidgetArtifacts[1].mimeType,
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  );
  assert.match(opsSrc, /ppt\/media\//);
  assert.doesNotMatch(opsSrc, /resolveChatMediaRequest/);
  assert.match(opsSrc, /Self\.normalizeMuseChatMediaSource\(trimmed\)/);

  const wireCardArtifacts = museEventArtifacts({
    widgets: [
      {
        widget_id: 'w-conn-axonhub',
        kind: 'internal_link_action_card',
        data: {
          title: 'Axonhub',
          subtitle: 'Connector',
          type: 'connector',
          data: {
            url: 'https://muse.ai/settings/connectors?connector=axonhub',
            connector_id: 'axonhub',
          },
        },
      },
      {
        widget_id: 'w-conn-apikey',
        kind: 'internal_link_action_card',
        data: {
          title: 'Axonhub API Key',
          subtitle: 'Connector',
          type: 'connector',
          data: {
            url: 'https://muse.ai/connect/api-key/axonhub',
            connector_id: 'axonhub',
          },
        },
      },
      {
        widget_id: 'w-unknown-card',
        kind: 'custom_summary_card',
        data: {
          title: '待办提醒卡',
          summary: '明天上午 10 点提交周报',
        },
      },
    ],
  });
  assert.equal(wireCardArtifacts.length, 3);
  assert.equal(wireCardArtifacts[0].kind, 'action_card');
  assert.equal(wireCardArtifacts[0].name, 'Axonhub');
  assert.equal(wireCardArtifacts[0].connectorId, 'axonhub');
  assert.equal(wireCardArtifacts[0].actionType, 'connector');
  assert.equal(wireCardArtifacts[1].kind, 'action_card');
  assert.equal(wireCardArtifacts[1].actionType, 'api_key');
  assert.equal(wireCardArtifacts[2].kind, 'rich_card');
  assert.equal(wireCardArtifacts[2].name, '待办提醒卡');
});

test('GroupAvatar and Sheet keyboard avoidance keep group bot avatars consistent and rename cards above keyboard', async () => {
  const { resolveGroupAvatarMembers } = require('../src/utils/groupAvatar.ts');
  const { GroupAvatar } = require('../src/components/BotAvatar.tsx');
  const liveBots = [
    {
      id: 'hermes-1',
      name: 'Research',
      shape: 'hexagone',
      color: '#3f6fd1',
      role: 'Research',
    },
    {
      id: 'native:muse:acc-m1',
      name: 'Muse Moon',
      shape: 'cercle',
      color: '#111315',
      avatarStyle: 'muse-live',
      role: 'Muse',
      nativeBinding: {
        id: 'native:muse:acc-m1',
        provider: 'muse',
        accountId: 'acc-m1',
        agentId: 'sess-1',
        sessionId: 'sess-1',
        name: 'Muse Moon',
        avatarStyle: 'muse-live',
      },
    },
  ];
  const botById = id => liveBots.find(b => b.id === id);
  const resolved = resolveGroupAvatarMembers(
    {
      members: ['hermes-1'],
      nativeMembers: [
        {
          id: 'native:muse:acc-m1',
          provider: 'muse',
          accountId: 'acc-m1',
          agentId: 'sess-1',
          sessionId: 'sess-1',
          name: 'Stale Name',
          avatarShape: 'galet',
          avatarColor: '#ef4444',
        },
      ],
    },
    liveBots,
    botById,
  );
  assert.equal(resolved.length, 2);
  assert.equal(resolved[0].shape, 'hexagone');
  assert.equal(resolved[1].provider, 'muse');
  assert.equal(resolved[1].accountId, 'acc-m1');
  assert.equal(resolved[1].avatarStyle, 'muse-live');
  assert.equal(resolved[1].color, '#111315');

  let tree;
  await act(async () => {
    tree = create(
      React.createElement(GroupAvatar, { members: resolved, size: 42, ringColor: '#ffffff' }),
      { createNodeMock: harness.createNodeMock },
    );
  });
  try {
    assert.ok(tree.toJSON());
  } finally {
    await act(async () => tree.unmount());
  }

  for (const rel of ['GroupDetailsSheet.tsx', 'BotSheet.tsx', 'NewAgentSheet.tsx']) {
    const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', rel), 'utf8');
    assert.match(src, /<Sheet[\s\S]*?avoidKeyboard/);
  }
  const groupSheetSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'GroupDetailsSheet.tsx'), 'utf8');
  assert.match(groupSheetSrc, /<ImeTextInput[\s\S]*?t\('群组名称'\)/);
  assert.match(groupSheetSrc, /accountId=\{bot\.accountId\}/);
  assert.match(groupSheetSrc, /<GroupAvatar/);

  const { parseMuseCredentialLinkUrl } = require('../src/museEvents.ts');
  const credSpec = parseMuseCredentialLinkUrl(
    'https://agent.meta.ai/connect/browser-credentials#page_url=https%3A%2F%2Fexample.com%2Flogin&username_label=Username&password_label=Password&capture_authorization=auth-123',
  );
  assert.equal(credSpec?.pageUrl, 'https://example.com/login');
  assert.equal(credSpec?.usernameLabel, 'Username');
  assert.equal(credSpec?.passwordLabel, 'Password');
  assert.equal(credSpec?.captureAuthorization, 'auth-123');

  const noBareWidgetChips = museEventArtifacts({
    event: 'message.assistant',
    payload: {
      message_id: 'msg-bare-widget',
      display_text: '2. HTML 卡：\n[[hatch_widget:widget-0ff605c1-033c-44fc-b111]]',
      markdown: '2. HTML 卡：\n[[hatch_widget:widget-0ff605c1-033c-44fc-b111]]',
      text: '2. HTML 卡：\n[[hatch_widget:widget-0ff605c1-033c-44fc-b111]]',
      widgets: [
        { widget_id: 'widget-0ff605c1-033c-44fc-b111', kind: 'html', data: { name: 'HTML卡片測試', html: '<p>Hello</p>' } },
      ],
    },
  });
  assert.equal(noBareWidgetChips.length, 1);
  assert.equal(noBareWidgetChips[0].kind, 'html');

  const richCardsSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'MuseRichCards.tsx'), 'utf8');
  assert.match(richCardsSrc, /card:\s*\{[^}]*width:\s*'100%'[^}]*alignSelf:\s*'stretch'/s);
  const chatLayoutSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'ChatScreen.tsx'), 'utf8');
  assert.match(chatLayoutSrc, /bubbleWrapGroupStretch:\s*\{\s*flex:\s*1\s*\}/);
  assert.match(chatLayoutSrc, /art\.kind\s*!==\s*'widget'/);
  const mediaGridSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'MuseChatMedia.tsx'), 'utf8');
  assert.match(mediaGridSrc, /gridCard:\s*\{\s*width:\s*316/);
  assert.match(mediaGridSrc, /gridImageTile:\s*\{\s*width:\s*'48\.2%',\s*aspectRatio:\s*1/);

  const credQuerySpec = parseMuseCredentialLinkUrl(
    'https://muse.ai/connect/browser-credentials?page_url=https%3A%2F%2Fexample.com%2Fsignin&capture=sign_in',
  );
  assert.equal(credQuerySpec?.pageUrl, 'https://example.com/signin');
  assert.match(richCardsSrc, /presentationStyle="fullScreen"/);
  assert.match(richCardsSrc, /docModalFooterRow/);
  assert.match(chatLayoutSrc, /<MuseConnectorAuthOverlay/);
  assert.match(groupSheetSrc, /compactHead/);
  const sheetSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'Sheet.tsx'), 'utf8');
  assert.match(sheetSrc, /paddingBottom:\s*keyboardHeight\s*>\s*0\s*\?\s*keyboardHeight\s*\+\s*6/);

  const { parseMuseApiKeyLinkUrl } = require('../src/museEvents.ts');
  const metaApiSpec = parseMuseApiKeyLinkUrl(
    'https://agent.meta.ai/connect/api-key?spec=' + encodeURIComponent(JSON.stringify({
      version: 2,
      connector: { name: 'custom.axonhub', mode: 'api_key', hosts: ['axonhub.cc.cd'] },
    })),
  );
  assert.equal(metaApiSpec?.serviceName, 'custom.axonhub');
  assert.equal(metaApiSpec?.specVersion, 2);

  const customCardActs = museEventArtifacts({
    widgets: [
      {
        presentationId: 'pres-axon-2',
        kind: 'internal_link_action_card',
        data: {
          title: 'Axonhub',
          subtitle: 'Connector',
          action: { type: 'connector', connectorId: 'custom.axonhub' },
        },
      },
    ],
  });
  assert.equal(customCardActs[0].kind, 'action_card');
  assert.equal(customCardActs[0].actionType, 'api_key');

  const relaySrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'nativeRelay.ts'), 'utf8');
  assert.match(relaySrc, /Phone-native relay stopped\./);
  const apiSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'api.ts'), 'utf8');
  assert.match(apiSrc, /if\s*\(retryable\s*&&\s*!init\.signal\?\.aborted/);

  const { buildPptxViewerHtml } = require('../src/utils/pptxViewerHtml.ts');
  const pptxHtml = buildPptxViewerHtml('UEsDBBQAAAAIA', 'Deck <Demo>');
  assert.match(pptxHtml, /<title>Deck &lt;Demo&gt;<\/title>/);
  assert.match(pptxHtml, /new window\.PPTXjs\.PptxViewer\('#slides'/);
  assert.match(pptxHtml, /mode:\s*'list'/);
  assert.match(pptxHtml, /UEsDBBQAAAAIA/);
  assert.match(richCardsSrc, /readMuseChatDocumentBase64/);
  assert.match(richCardsSrc, /buildPptxViewerHtml/);

  const swiftOps = fs.readFileSync(
    path.join(__dirname, '..', 'modules', 'hermes-muse', 'Sources', 'MuseModuleOperations.swift'),
    'utf8',
  );
  assert.match(swiftOps, /clean\.hasPrefix\("\/v1\/api-key-auth\/"\)/);
  assert.match(swiftOps, /clean\.hasPrefix\("\/v1\/username-password-auth\/"\)/);
  assert.match(swiftOps, /clean\.hasPrefix\("\/v1\/oauth\/"\)/);
  assert.match(swiftOps, /clean\.hasPrefix\("\/api\/hatch\/oauth\/"\)/);
  assert.match(swiftOps, /func readCachedDocumentBase64/);
  assert.match(swiftOps, /\/connection\/ping/);

  const swiftMod = fs.readFileSync(
    path.join(__dirname, '..', 'modules', 'hermes-muse', 'Sources', 'HermesMuseModule.swift'),
    'utf8',
  );
  assert.match(swiftMod, /AsyncFunction\("readChatDocumentBase64"\)/);
  assert.match(swiftMod, /\/chats\/warmup/);

  const museNativeMod = require('../src/museNative.ts');
  const calls = [];
  const fallbackGw = async (_acc, p, _m, _b) => {
    calls.push(p);
    if (p === '/api_key_auth/callback' || p === '/username_password_auth/callback' || p === '/v1/credentials/capture' || p === '/widgets/state' || p === '/widgets/state/set' || p === '/session/archive' || p === '/chat/delete-turn' || p === '/connection/ping' || p === '/chats/warmup') {
      return { status: 404, body: '{}' };
    }
    if (p === '/chat/unread-count') {
      return { status: 200, body: JSON.stringify({ unread_count: 3 }) };
    }
    if (p === '/session/has-unread-threads') {
      return { status: 200, body: JSON.stringify({ has_unread_threads: true }) };
    }
    return { status: 200, body: JSON.stringify({ ok: true }) };
  };

  await museNativeMod.submitMuseApiKeyAuth('acc-1', { provider: 'axonhub', key: 'sk-test-123' }, fallbackGw);
  assert.ok(calls.includes('/v1/api-key-auth/callback'));

  await museNativeMod.connectMuseConnectorUsernamePassword('acc-1', 'jira', { username: 'u', password: 'p' }, undefined, fallbackGw);
  assert.ok(calls.includes('/v1/username-password-auth/callback'));

  await museNativeMod.setMuseWidgetState('acc-1', 'w-1', { done: true }, 0, fallbackGw);
  await museNativeMod.selectMuseImageOption('acc-1', 'w-2', 'm-1', 'img.png', undefined, 1, fallbackGw);
  assert.ok(calls.filter(p => p === '/widgets/state-patch').length >= 2);

  await museNativeMod.archiveMuseAccountSession('acc-1', 'sess-1', true, fallbackGw);
  assert.ok(calls.includes('/api/session/archive'));

  assert.equal(await museNativeMod.pingMuseConnection('acc-1', 'visible', fallbackGw), true);
  assert.ok(calls.includes('/api/ping'));

  assert.equal(await museNativeMod.warmupMuseChat('acc-1', 'sess-1', fallbackGw), true);
  assert.ok(calls.includes('/api/chats/warmup'));

  assert.equal(await museNativeMod.deleteMuseChatTurn('acc-1', 'sess-1', 'msg-1', fallbackGw), true);
  assert.ok(calls.includes('/api/chat/delete-turn'));

  const unread = await museNativeMod.fetchMuseUnreadCount('acc-1', fallbackGw);
  assert.deepEqual(unread, { unreadCount: 3, hasUnreadThreads: true });

  await museNativeMod.syncMuseVoiceStatus('acc-1', { sessionId: 'sess-1', micMuted: true, playbackState: 'playing', userSpeechStarted: true }, fallbackGw);
  assert.ok(calls.includes('/voice/mic-status'));
  assert.ok(calls.includes('/voice/playback-status'));
  assert.ok(calls.includes('/voice/user-speech-started'));

  const schedCreated = await museNativeMod.createMuseSchedule(
    'acc-1',
    { name: 'Morning', prompt: 'Summarize', cron: '0 9 * * *' },
    async (_acc, p) => {
      if (p === '/tasks') return { status: 404, body: '{}' };
      if (p === '/api/tasks') return { status: 200, body: JSON.stringify({ id: 'sched-99' }) };
      return { status: 200, body: '{}' };
    },
  );
  assert.equal(schedCreated.ok, true);
  assert.equal(schedCreated.id, 'sched-99');

  const credDelCalls = [];
  await museNativeMod.deleteMuseCredential('acc-1', 'OpenAI Key', async (_acc, p, m) => {
    credDelCalls.push({ p, m });
    if (p === '/v1/credentials/delete') return { status: 404, body: '{}' };
    return { status: 200, body: '{}' };
  });
  assert.equal(credDelCalls[1].p, '/v1/credentials/OpenAI%20Key');
  assert.equal(credDelCalls[1].m, 'DELETE');

  const wsSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'MuseWorkspaceSheet.tsx'), 'utf8');
  assert.match(wsSrc, /testID="muse-doc-inline-preview-btn"/);
  assert.match(wsSrc, /testID="muse-newfile-btn"/);
  assert.match(wsSrc, /testID="muse-task-create-form"/);
  assert.match(wsSrc, /testID="muse-custom-connector-apikey"/);
  assert.match(wsSrc, /testID=\{`muse-session-archive-\$\{target\.id\}`\}/);
  assert.match(wsSrc, /\/AGENTS\.md/);
  assert.match(wsSrc, /\/USER\.md/);
  assert.match(wsSrc, /pingMuseConnection/);

  const { unwrapMuseOutboundUrl } = require('../src/museEvents.ts');
  assert.equal(unwrapMuseOutboundUrl('https://l.meta.ai/?u=https%3A%2F%2Fexample.com%2Ftest&h=abc'), 'https://example.com/test');

  const webListArts = museEventArtifacts({
    presentations: [
      {
        presentation_id: 'pres-list-web',
        kind: 'list',
        data: {
          title: '列表卡測試',
          subtitle: '點行可跳轉或回覆',
          items: [
            { title: '連結行測試', subtitle: '點開 example.com', url: 'https://l.meta.ai/?u=https%3A%2F%2Fexample.com&h=xyz' },
            { kind: 'send_message', title: '回覆行測試', subtitle: '點了會發一條消息', sendText: '你好，這是列表卡回覆測試' },
          ],
          moreItems: [{ title: '更多項目', sendText: '查看下一頁' }],
        },
      },
      {
        presentation_id: 'pres-map-web',
        kind: 'local_map',
        data: {
          title: '石龍鎮政務服務中心',
          maps: {
            trip: {
              destination: {
                placeId: 'place-sl',
                title: '石龍鎮政務服務中心',
                subtitle: '東莞市石龍鎮',
                latitude: 23.106,
                longitude: 113.854,
              },
            },
          },
        },
      },
      {
        presentation_id: 'pres-meeting-web',
        kind: 'meeting_card',
        data: { title: '週會紀要', status: '已完成', summary: ['結論一', '結論二'] },
      },
    ],
  });
  assert.equal(webListArts.length, 3);
  assert.equal(webListArts[0].cardType, 'generic_list');
  assert.equal(webListArts[0].cardData.items[0].url, 'https://example.com');
  assert.equal(webListArts[0].cardData.items[1].sendText, '你好，這是列表卡回覆測試');
  assert.equal(webListArts[0].cardData.items.length, 3);
  assert.equal(webListArts[1].cardType, 'local_map');
  assert.equal(webListArts[1].cardData.places[0].name, '石龍鎮政務服務中心');
  assert.match(webListArts[1].cardData.places[0].url, /maps\.apple\.com\/\?ll=23\.106,113\.854/);
  assert.equal(webListArts[2].cardType, 'meeting');

  assert.match(richCardsSrc, /html-preview-resize/);
  assert.match(richCardsSrc, /setFrameHeight/);
  assert.match(richCardsSrc, /export const MuseHtmlWidgetCard = memo\(/);
  assert.match(chatLayoutSrc, /unwrapMuseOutboundUrl/);

  assert.equal(await museNativeMod.resumeMuseChat('acc-1', 'sess-1', 'm-1', async (_acc, p) => (
    p === '/chat/resume' ? { status: 404, body: '{}' } : { status: 200, body: '{}' }
  )), true);
  const profilesRes = await museNativeMod.fetchMuseVoicePipelineProfiles('acc-1', async (_acc, p) => {
    if (p === '/voice/pipeline-profiles') {
      return { status: 200, body: JSON.stringify({ profiles: [{ id: 'fast', label: '低延迟' }, { id: 'hq', label: '高音质' }] }) };
    }
    if (p === '/voice/pipeline-profile') return { status: 200, body: JSON.stringify({ profile: 'hq' }) };
    return { status: 404, body: '{}' };
  });
  assert.equal(profilesRes.activeProfile, 'hq');
  assert.equal(profilesRes.profiles.length, 2);

  const devicesList = await museNativeMod.listMusePairedDevices('acc-1', async (_acc, p) => (
    p === '/v1/devices/list' ? { status: 200, body: JSON.stringify({ devices: [{ id: 'd1', name: 'iPhone 16' }] }) } : { status: 404, body: '{}' }
  ));
  assert.equal(devicesList[0].name, 'iPhone 16');

  const coreAudio = fs.readFileSync(
    path.join(__dirname, '..', 'modules', 'hermes-core', 'Sources', 'HermesAudioSessionManager.swift'),
    'utf8',
  );
  assert.match(coreAudio, /setPreferredSampleRate\(48000\)/);
  assert.match(coreAudio, /setPreferredIOBufferDuration\(0\.02\)/);

  const mapSwift = fs.readFileSync(
    path.join(__dirname, '..', 'modules', 'hermes-muse', 'Sources', 'MuseMapNavigator.swift'),
    'utf8',
  );
  assert.equal(/\btry!/.test(mapSwift), false, 'MuseMapNavigator.swift must not contain try!');
  assert.match(mapSwift, /class MuseLiveMapView: ExpoView/);
  assert.match(mapSwift, /MKMapSnapshotter/);
  assert.match(mapSwift, /CLLocationManager/);
  const podspecSrc = fs.readFileSync(
    path.join(__dirname, '..', 'modules', 'hermes-muse', 'HermesMuse.podspec'),
    'utf8',
  );
  assert.match(podspecSrc, /'CoreLocation'/);
  assert.match(podspecSrc, /'MapKit'/);
  const appJson = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'app.json'), 'utf8'));
  assert.ok(appJson.expo.ios.infoPlist.NSLocationWhenInUseUsageDescription);
  assert.match(richCardsSrc, /tap_card/);
  assert.match(richCardsSrc, /open_url/);
  assert.match(richCardsSrc, /renderMuseChatMapSnapshot/);
  assert.match(richCardsSrc, /muse-inline-map-preview-/);
  assert.match(chatLayoutSrc, /<MuseLiveMapModal/);
  const composerSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'Composer.tsx'), 'utf8');
  assert.match(composerSrc, /testID="composer-location-btn"/);
  const { formatDistanceLabel } = require('../src/components/MuseMapModal.tsx');
  assert.equal(formatDistanceLabel(620), '620 m');
  assert.equal(formatDistanceLabel(2450), '2.5 km');
});

test('Workspace artifact preview unwraps paths, decodes base64/plain text, and falls back to raw downloads on binary /fs/read failure', async () => {
  const museNativeMod = require('../src/museNative.ts');
  assert.equal(museNativeMod.unwrapMuseWorkspaceFilePath('sandbox://workspace/artifacts/deck.pptx'), 'workspace/artifacts/deck.pptx');
  assert.equal(museNativeMod.unwrapMuseWorkspaceFilePath('https://muse.ai/fs/raw/artifacts/report.pdf'), 'artifacts/report.pdf');
  assert.equal(
    museNativeMod.unwrapMuseWorkspaceFilePath('/api/session/fileserver-read?path=workspace%2Foutputs%2Fchart.html'),
    'workspace/outputs/chart.html',
  );

  const b64Bin = await museNativeMod.readMuseWorkspaceFile('acc-1', '/fs/raw/artifacts/slide.pptx', async () => ({
    status: 200,
    body: JSON.stringify({ encoding: 'base64', content: 'UEsDBBQ=' }),
  }));
  assert.equal(b64Bin.dataBase64, 'UEsDBBQ=');
  assert.equal(b64Bin.text, undefined, 'base64 binary encoding must not leak into raw text');

  const rawText = await museNativeMod.readMuseWorkspaceFile('acc-1', 'workspace/artifacts/index.html', async () => ({
    status: 200,
    body: '<h1>Report</h1>',
  }));
  assert.equal(rawText.text, '<h1>Report</h1>');

  const wsSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'MuseWorkspaceSheet.tsx'), 'utf8');
  assert.match(wsSrc, /fetchMuseChatDocumentFile\(accountId, sourceCandidate, item\.name, mime\)/);
  assert.match(wsSrc, /cacheChatDocument\(accountId, item\.name \|\| loaded\.name, loaded\.dataBase64, null\)/);
  assert.match(wsSrc, /fetchChatMedia\(accountId, sourceCandidate, 'image'\)/);
  assert.match(wsSrc, /fetchChatMedia\(accountId, sourceCandidate, 'video'\)/);

  const swiftOps = fs.readFileSync(
    path.join(__dirname, '..', 'modules', 'hermes-muse', 'Sources', 'MuseModuleOperations.swift'),
    'utf8',
  );
  assert.match(swiftOps, /\/fs\/raw\/workspace\\?\//);
  assert.match(swiftOps, /working\.hasPrefix\("\/api\/"\)/);
});

test('HatchApp parity: real feed/ideas/ping routes, graceful 404 gating, and iOS 17 cloud browser zoom + CJK paste', async () => {
  const museNativeMod = require('../src/museNative.ts');

  const ideaCalls = [];
  const ideas = await museNativeMod.listMuseIdeas('acc-1', async (_acc, reqPath) => {
    ideaCalls.push(reqPath);
    if (reqPath === '/api/idea-cards') {
      return { status: 200, body: JSON.stringify({ items: [{ id: 'idea-1', title: '旅行计划' }] }) };
    }
    return { status: 404, body: '{}' };
  });
  assert.equal(ideaCalls[0], '/api/idea-cards');
  assert.equal(ideas.length, 1);

  const nestedFeed = museNativeMod.parseMuseFeed({
    prompt_id: 'p-1',
    days: [
      {
        local_date: '2026-12-22',
        editions: [
          {
            kind: 'morning',
            generated_at_ms: 1797950000000,
            units: [
              {
                unit_id: 'u-1',
                title: 'Cognition brings Devin to iPhone',
                kicker: 'AI Coding',
                body_md: 'Devin [runs in the cloud](https://techcrunch.com/devin) and keeps working.',
                emoji: '🚀',
                origin: 'idea',
                reaction: 'love',
                created_at_ms: 1797950100000,
              },
            ],
          },
        ],
      },
    ],
  });
  assert.equal(nestedFeed.length, 1);
  assert.equal(nestedFeed[0].id, 'u-1');
  assert.equal(nestedFeed[0].sourceUrl, 'https://techcrunch.com/devin');
  assert.equal(nestedFeed[0].isIdea, true);
  assert.equal(nestedFeed[0].reaction, 'love');
  assert.match(nestedFeed[0].summary, /runs in the cloud/);

  const feedItems = await museNativeMod.listMuseFeed('acc-1', async (_acc, reqPath) => {
    if (reqPath === '/api/podcasts/feed') {
      return { status: 200, body: JSON.stringify({ items: [{ id: 'pod-1', title: '晨间播客' }] }) };
    }
    if (reqPath === '/api/peers/activity') {
      return { status: 200, body: JSON.stringify({ activity: [{ id: 'peer-1', actor_name: 'Muse', action: 'Updated doc' }] }) };
    }
    if (reqPath === '/api/email/threads') {
      return { status: 200, body: JSON.stringify({ threads: [{ id: 'mail-1', subject: 'Weekly Summary', from: 'muse@muse.ai' }] }) };
    }
    return { status: 404, body: '{}' };
  });
  assert.equal(feedItems.length, 3);
  assert.ok(feedItems.some(f => f.id === 'pod-1') && feedItems.some(f => f.id === 'mail-1'));

  assert.equal(
    await museNativeMod.pingMuseConnection('acc-1', 'visible', async (_acc, reqPath) => ({
      status: reqPath === '/identity' ? 200 : 404,
      body: '{}',
    })),
    true,
  );

  const swiftOps = fs.readFileSync(
    path.join(__dirname, '..', 'modules', 'hermes-muse', 'Sources', 'MuseModuleOperations.swift'),
    'utf8',
  );
  assert.match(swiftOps, /clean\.hasPrefix\("\/api\/approvals"\)/);
  assert.match(swiftOps, /clean\.hasPrefix\("\/v1\/ssh\/"\)/);
  assert.match(swiftOps, /return "ssh_access"/);

  const vncSwift = fs.readFileSync(
    path.join(__dirname, '..', 'modules', 'hermes-muse', 'Sources', 'MuseCloudBrowserView.swift'),
    'utf8',
  );
  assert.equal(/\btry!/.test(vncSwift), false, 'MuseCloudBrowserView.swift must not contain try!');
  assert.match(vncSwift, /UIPinchGestureRecognizer/);
  assert.match(vncSwift, /handleTwoFingerTap/);
  assert.match(vncSwift, /zoomOffset/);

  const cvSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'ComputerViewerScreen.tsx'), 'utf8');
  assert.match(cvSrc, /pasteMuseBrowserClipboard/);
  assert.match(cvSrc, /testID="muse-browser-paste-btn"/);

  const goalsSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'MuseGoalsPanel.tsx'), 'utf8');
  assert.match(goalsSrc, /unsupported/);
  const wsSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'MuseWorkspaceSheet.tsx'), 'utf8');
  assert.match(wsSrc, /tasksUnsupported/);
  assert.match(wsSrc, /memoryUnsupported/);
});

test('All six Muse subsystems: media/doc fallback, multi-place live maps, scroll/drag VNC, AVPlayer audio fallback, connector & space paths', async () => {
  const museNativeMod = require('../src/museNative.ts');

  const connCalls = [];
  const connDetail = await museNativeMod.getMuseConnectorDetail('acc-1', 'notion', 'sess-1', async (_acc, p) => {
    connCalls.push(p);
    if (p.startsWith('/connectors/')) return { status: 404, body: '{}' };
    return { status: 200, body: JSON.stringify({ connector: { id: 'notion', name: 'Notion', connected: true } }) };
  });
  assert.equal(connDetail?.connected, true);
  assert.ok(connCalls.some(p => p.startsWith('/api/connectors/notion')));

  const connInfo = await museNativeMod.getMuseConnectorConnectInfo('acc-1', 'notion', 'sess-1', async (_acc, p) => {
    if (p.startsWith('/connectors/')) return { status: 404, body: '{}' };
    if (p.startsWith('/api/connectors/notion/connect/info')) {
      return { status: 200, body: JSON.stringify({ type: 'oauth', url: 'https://muse.ai/oauth/notion' }) };
    }
    return { status: 404, body: '{}' };
  });
  assert.equal(connInfo.type, 'oauth');
  assert.equal(connInfo.url, 'https://muse.ai/oauth/notion');

  const ov = await museNativeMod.fetchMuseWorkspaceOverview('acc-1', {
    request: async () => ({ status: 200, body: '{}' }),
    quotaAction: async () => ({ status: 200, body: '{}' }),
    gatewayRequest: async (_acc, p) => {
      if (p === '/api/peer-spaces') {
        return {
          status: 200,
          body: JSON.stringify({ peer_spaces: [{ id: 'sp-1', name: 'Research Space', session_id: 'sess-sp-1' }] }),
        };
      }
      return { status: 404, body: '{}' };
    },
  });
  assert.equal(ov.spaces.length, 1);
  assert.equal(ov.spaces[0].sessionId, 'sess-sp-1');

  const swiftOps = fs.readFileSync(path.join(__dirname, '..', 'modules', 'hermes-muse', 'Sources', 'MuseModuleOperations.swift'), 'utf8');
  assert.match(swiftOps, /func gatewayRaw\([^)]*service:\s*String\? = nil/);
  assert.match(swiftOps, /serviceType:\s*serviceType/);
  assert.match(swiftOps, /host\.hasSuffix\("\.metaaivm\.com"\)/);

  const hermesModule = fs.readFileSync(path.join(__dirname, '..', 'modules', 'hermes-muse', 'Sources', 'HermesMuseModule.swift'), 'utf8');
  assert.match(hermesModule, /Prop\("interactionMode"\)/);
  assert.match(hermesModule, /service:\s*service/);

  const vncSwift = fs.readFileSync(path.join(__dirname, '..', 'modules', 'hermes-muse', 'Sources', 'MuseCloudBrowserView.swift'), 'utf8');
  assert.match(vncSwift, /var interactionMode = "scroll"/);
  assert.match(vncSwift, /UILongPressGestureRecognizer/);
  assert.match(vncSwift, /sendWheelDelta/);
  assert.equal(/\btry!/.test(vncSwift), false);

  const speakerSwift = fs.readFileSync(path.join(__dirname, '..', 'modules', 'hermes-muse', 'Sources', 'MuseVoiceSpeaker.swift'), 'utf8');
  assert.match(speakerSwift, /AVPlayerItem\(url:\s*url\)/);
  assert.equal(/\btry!/.test(speakerSwift), false);

  const mapSwift = fs.readFileSync(path.join(__dirname, '..', 'modules', 'hermes-muse', 'Sources', 'MuseMapNavigator.swift'), 'utf8');
  assert.match(mapSwift, /geocodeAddressString/);
  assert.equal(/\btry!/.test(mapSwift), false);

  const richCards = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'MuseRichCards.tsx'), 'utf8');
  assert.match(richCards, /row\.mapTarget && onOpenLiveMap/);
  assert.match(richCards, /pptxJsFailed && viewMode === 'visual'/);

  const cvSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'ComputerViewerScreen.tsx'), 'utf8');
  assert.match(cvSrc, /<MuseDocumentViewerModal/);
  assert.match(cvSrc, /testID="muse-browser-mode-toggle"/);
  assert.match(cvSrc, /fetchMuseDocWithHints/);
});

test('Muse System Files normalizes paths, retries HTTP 403, reads chunked/empty MD files, and keeps Noise socket alive', async () => {
  const museNativeMod = require('../src/museNative.ts');

  // 1. listMuseWorkspaceFiles('/') sends { path: '' } first and continues past HTTP 403
  const listCalls = [];
  const listed = await museNativeMod.listMuseWorkspaceFiles('acc-fs', '/', async (_acc, reqPath, method, body) => {
    listCalls.push({ reqPath, method, body: body ? JSON.parse(body) : null });
    if (reqPath === '/fs/list' && method === 'POST') {
      const parsed = JSON.parse(body || '{}');
      if (parsed.path === '') return { status: 403, body: JSON.stringify({ error: 'forbidden' }) };
      if (parsed.path === '.') {
        return {
          status: 200,
          body: JSON.stringify({
            entries: [
              { name: 'AGENTS.md', path: '/AGENTS.md', type: 'file', size: 120 },
              { name: 'workspace', path: '/workspace', type: 'directory' },
            ],
          }),
        };
      }
    }
    return { status: 404, body: '{}' };
  });
  assert.equal(listCalls[0].reqPath, '/fs/list');
  assert.deepEqual(listCalls[0].body, { path: '' });
  assert.equal(listCalls[1].reqPath, '/fs/list');
  assert.deepEqual(listCalls[1].body, { path: '.' });
  assert.equal(listed.length, 2);
  assert.equal(listed.some(item => item.name === 'AGENTS.md'), true);

  // 2. readMuseWorkspaceFile('/SOUL.md') sends relative path with offset/len, falls back past 403, and stitches multi-chunk UTF-8
  const readCalls = [];
  const fullMd = '# 人格配置\n你好世界，这是完整 Markdown 内容。\n';
  const fullBytes = Buffer.from(fullMd, 'utf8');
  const splitAt = 16; // intentionally split inside multi-byte sequence to verify UTF-8 stitching
  const chunk1 = fullBytes.subarray(0, splitAt).toString('base64');
  const chunk2 = fullBytes.subarray(splitAt).toString('base64');
  const mdRes = await museNativeMod.readMuseWorkspaceFile('acc-fs', '/SOUL.md', async (_acc, reqPath, method, body) => {
    const parsed = body ? JSON.parse(body) : null;
    readCalls.push({ reqPath, method, body: parsed });
    if (reqPath === '/fs/read' && method === 'POST' && parsed?.path === 'SOUL.md') {
      return { status: 403, body: JSON.stringify({ error: 'path denied' }) };
    }
    if (reqPath === '/fs/read' && method === 'POST' && parsed?.path === 'workspace/SOUL.md') {
      if (parsed.offset === 0) {
        return { status: 200, body: JSON.stringify({ data_base64: chunk1, len: splitAt, eof: false }) };
      }
      if (parsed.offset === splitAt) {
        return { status: 200, body: JSON.stringify({ data_base64: chunk2, len: fullBytes.length - splitAt, eof: true }) };
      }
    }
    return { status: 404, body: '{}' };
  });
  assert.equal(readCalls[0].reqPath, '/fs/read');
  assert.deepEqual(readCalls[0].body, { path: 'SOUL.md', offset: 0, len: 1048576 });
  assert.equal(mdRes.path, 'workspace/SOUL.md');
  assert.equal(mdRes.text, fullMd);

  // 3. Empty 0-byte .md file returns text: '' instead of throwing
  const emptyRes = await museNativeMod.readMuseWorkspaceFile('acc-fs', 'workspace/empty.md', async (_acc, reqPath, method) => {
    if (reqPath === '/fs/read' && method === 'POST') {
      return { status: 200, body: JSON.stringify({ data_base64: '', len: 0, eof: true }) };
    }
    return { status: 404, body: '{}' };
  });
  assert.equal(emptyRes.text, '');
  assert.equal(emptyRes.dataBase64, '');

  // 4. Swift gateway does not disconnect Noise socket on /fs/* HTTP 403
  const swiftOps = fs.readFileSync(
    path.join(__dirname, '..', 'modules', 'hermes-muse', 'Sources', 'MuseModuleOperations.swift'),
    'utf8',
  );
  const fsGuardMatches = swiftOps.match(/let isNonAuthForbiddenPath = path\.hasPrefix\("\/fs\/"\) \|\| path\.hasPrefix\("\/api\/fs\/"\) \|\| path\.hasPrefix\("\/spaces\/"\) \|\| path\.hasPrefix\("\/peer-spaces\/"\)/g) || [];
  assert.equal(fsGuardMatches.length, 2, 'Both gatewayRaw and gateway must skip disconnect/retry on /fs/* and /spaces/* 403');
  assert.match(swiftOps, /result\.status == 401 \|\| \(result\.status == 403 && !isNonAuthForbiddenPath\)/);

  // 5. MuseLibraryScreen defaults dirPath to '/' with 'workspace' fallback and raw-download MD fallback
  const libSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'MuseLibraryScreen.tsx'), 'utf8');
  assert.match(libSrc, /const \[dirPath, setDirPath\] = useState\('\/'\)/);
  assert.match(libSrc, /listMuseWorkspaceFiles\(accountId, 'workspace'\)/);
  assert.match(libSrc, /fetchMuseChatDocumentFile\(accountId, file\.url \|\| file\.path, file\.name, file\.mimeType\)/);
  assert.match(libSrc, /decodeBase64ToUtf8/);
});

