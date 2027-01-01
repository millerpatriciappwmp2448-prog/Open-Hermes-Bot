const assert = require('node:assert/strict');
const { test } = require('node:test');
const React = require('react');
const { act, create } = require('react-test-renderer');
require('./helpers/native-screen-harness.cjs');

const {
  HiveHttpError,
  MAX_HIVE_GOAL,
  classifySendError,
  reconcileHiveRoom,
  markedAnswer,
  normalizeHiveEndpoint,
} = require('../src/hive.ts');
const { cleanCodexDisplayText, chatProject, runningSessionProject, shortFilePath } = require('../src/codexSupervisor.ts');
const { FileChangesCard } = require('../src/components/hive/FileChangesCard.tsx');

test('normalizeHiveEndpoint accepts custom HTTPS domains like dshgo.oxneu.com and rejects insecure or loopback URLs', () => {
  assert.equal(normalizeHiveEndpoint('dshgo.oxneu.com'), 'https://dshgo.oxneu.com');
  assert.equal(normalizeHiveEndpoint('https://dshgo.oxneu.com/'), 'https://dshgo.oxneu.com');
  assert.equal(normalizeHiveEndpoint('https://dshgo.oxneu.com/hive/'), 'https://dshgo.oxneu.com/hive');
  assert.equal(normalizeHiveEndpoint('https://laptop.tailnet.ts.net'), 'https://laptop.tailnet.ts.net');

  assert.throws(() => normalizeHiveEndpoint('http://dshgo.oxneu.com'));
  assert.throws(() => normalizeHiveEndpoint('https://127.0.0.1:8770'));
  assert.throws(() => normalizeHiveEndpoint('https://localhost:8770'));
  assert.throws(() => normalizeHiveEndpoint('https://user:pass@dshgo.oxneu.com'));
  assert.throws(() => normalizeHiveEndpoint('https://dshgo.oxneu.com?token=1'));
});

test('classifySendError separates HTTP 4xx rejections from uncertain transport failures', () => {
  const rejected = classifySendError(new HiveHttpError('Prompt too long', 400));
  assert.equal(rejected.delivery, 'rejected');
  assert.equal(rejected.status, 'failed');
  assert.equal(rejected.deliveryUnknown, false);

  const authFail = classifySendError(new HiveHttpError('Unauthorized', 401));
  assert.equal(authFail.delivery, 'rejected');
  assert.equal(authFail.deliveryUnknown, false);

  const timeout = classifySendError(new Error('Companion 响应超时'));
  assert.equal(timeout.delivery, 'unknown');
  assert.equal(timeout.status, 'delivery_unknown');
  assert.equal(timeout.deliveryUnknown, true);

  const serverErr = classifySendError(new HiveHttpError('Bad gateway', 502));
  assert.equal(serverErr.delivery, 'unknown');
  assert.equal(serverErr.deliveryUnknown, true);

  assert.ok(MAX_HIVE_GOAL < 8000 && MAX_HIVE_GOAL >= 7900);
});

test('reconcileHiveRoom preserves confirmed/completed tasks that scrolled past the 20-turn window', () => {
  const completedRoom = {
    id: 'r-1',
    name: 'Audit',
    agent: 'codex',
    threadId: 'chat-1',
    threadTitle: 'Work',
    goal: 'Check diff',
    status: 'completed',
    delivery: 'sent',
    createdAt: 100,
    updatedAt: 200,
    latest: 'All checks passed.',
  };

  const outOfWindow = reconcileHiveRoom(
    completedRoom,
    { threadId: 'chat-1', turnStatus: 'completed', items: [{ type: 'userMessage', text: 'Unrelated later turn' }] },
    '[hive-task:r-1]',
    500,
  );
  assert.equal(outOfWindow.room.status, 'completed');
  assert.equal(outOfWindow.room.delivery, 'sent');
  assert.equal(outOfWindow.room.latest, 'All checks passed.');
  assert.equal(outOfWindow.room.outOfWindow, true);

  const pendingRoom = {
    ...completedRoom,
    id: 'r-2',
    status: 'running',
    delivery: 'pending',
    latest: null,
  };
  const missing = reconcileHiveRoom(
    pendingRoom,
    { threadId: 'chat-1', turnStatus: 'completed', items: [] },
    '[hive-task:r-2]',
    600,
  );
  assert.equal(missing.room.status, 'delivery_unknown');
  assert.equal(missing.room.delivery, 'unknown');

  const matched = reconcileHiveRoom(
    pendingRoom,
    {
      threadId: 'chat-1',
      turnStatus: 'completed',
      items: [
        { type: 'userMessage', text: '[hive-task:r-2]\nRun tests' },
        { type: 'agentMessage', phase: 'final_answer', text: 'Tests green.' },
      ],
    },
    '[hive-task:r-2]',
    700,
  );
  assert.equal(matched.room.status, 'completed');
  assert.equal(matched.room.delivery, 'sent');
  assert.equal(matched.room.latest, 'Tests green.');
  assert.equal(matched.room.outOfWindow, false);

  const extracted = markedAnswer(
    [
      { type: 'userMessage', text: '[hive-task:r-2]\nRun tests' },
      { type: 'agentMessage', phase: 'final_answer', text: 'Done.' },
      { type: 'userMessage', text: 'Later prompt' },
      { type: 'agentMessage', phase: 'final_answer', text: 'Later answer.' },
    ],
    '[hive-task:r-2]',
  );
  assert.deepEqual(extracted, { delivered: true, latest: 'Done.' });
});

test('cleanCodexDisplayText strips annotations and shortFilePath compacts long Windows paths', () => {
  assert.equal(
    cleanCodexDisplayText('已完成修改。 :codex-annotation{index="1" id="abc-123"}'),
    '已完成修改。',
  );
  assert.equal(
    shortFilePath('D:\\AI Projects\\Open-Hermes-Bot\\mobile\\src\\screens\\HiveScreen.tsx'),
    '…/src/screens/HiveScreen.tsx',
  );
});

test('FileChangesCard summarizes diff counts and opens selected file diff', async () => {
  const opened = [];
  const changes = [
    { path: 'D:\\AI Projects\\Open-Hermes-Bot\\mobile\\src\\App.tsx', kind: 'update', added: 5, removed: 2, diff: '+a\n-b' },
    { path: 'D:\\AI Projects\\Open-Hermes-Bot\\mobile\\src\\theme.ts', kind: 'update', added: 3, removed: 1, diff: '+c' },
  ];
  let tree;
  await act(async () => {
    tree = create(
      React.createElement(FileChangesCard, {
        changes,
        onOpenDiff: idx => opened.push(idx),
      }),
    );
  });
  try {
    const texts = tree.root.findAllByType('Text').map(node => node.props.children).flat();
    assert.ok(texts.some(str => typeof str === 'string' && str.includes('2')));
    const pressables = tree.root.findAll(node => typeof node.props?.onPress === 'function');
    assert.ok(pressables.length >= 3);
    await act(async () => pressables[1].props.onPress());
    await act(async () => pressables[pressables.length - 1].props.onPress());
    assert.deepEqual(opened, [1, 0]);
  } finally {
    await act(async () => tree.unmount());
  }
});

test('HiveHttpError preserves session_fork_required metadata and HiveScreen supports multi-job, running strip, queue-vs-new, and manual fork', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const forkErr = new HiveHttpError('busy', 409, {
    code: 'session_fork_required',
    reason: 'desktop_busy',
    canFork: true,
  });
  assert.equal(forkErr.status, 409);
  assert.equal(forkErr.code, 'session_fork_required');
  assert.equal(forkErr.reason, 'desktop_busy');
  assert.equal(forkErr.canFork, true);

  const hiveScreenSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'HiveScreen.tsx'), 'utf8');
  const hiveDrawerSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'hive', 'HiveDrawer.tsx'), 'utf8');
  assert.match(hiveScreenSrc, /const \[activeJobs, setActiveJobs\] = useState<Record<string, ActiveHiveJob>>\(\{\}\)/);
  assert.match(hiveScreenSrc, /testID="hive-running-strip"/);
  assert.match(hiveScreenSrc, /testID="hive-fork-prompt-banner"/);
  assert.match(hiveScreenSrc, /testID="hive-manual-fork-btn"/);
  assert.match(hiveScreenSrc, /当前会话正在运行[\s\S]*?加入排队[\s\S]*?新开会话/);
  assert.match(hiveDrawerSrc, /crossAgentRunning/);
  assert.match(hiveDrawerSrc, /onSelectRunningSession/);

  // Cross-agent running section must sit ABOVE Codex/active-agent history header and show both agent & project!
  const listScrollIdx = hiveDrawerSrc.indexOf('style={styles.listScroll}');
  const runningIdx = hiveDrawerSrc.indexOf('testID="hive-drawer-running-section"');
  const historyIdx = hiveDrawerSrc.indexOf('style={styles.sectionHeader}');
  const wsFilterIdx = hiveDrawerSrc.indexOf('testID="hive-drawer-workspace-filter"');
  assert.ok(listScrollIdx > 0 && listScrollIdx < runningIdx, 'drawer body must scroll together so history is not squeezed');
  assert.ok(runningIdx > 0 && historyIdx > runningIdx, 'cross-agent running section must appear outside/before active-agent history header');
  assert.ok(wsFilterIdx > historyIdx, 'workspace filter (全部对话) must stay unified under history header');
  assert.match(hiveDrawerSrc, /function RunningTitleMarquee/);
  assert.match(hiveDrawerSrc, /<RunningTitleMarquee/);
  assert.match(hiveDrawerSrc, /styles\.runningAgentChip/);
  assert.match(hiveDrawerSrc, /runningSessionProject\(item\)/);
  assert.match(hiveDrawerSrc, /const crossCount = crossAgentRunning\.filter\(r => r\.agentId === agent\.agentId\)\.length;/);
  assert.match(hiveDrawerSrc, /Math\.max\(\s*Number\(agent\.runningCount\)\s*\|\|\s*0,\s*crossCount,/);
  assert.match(hiveScreenSrc, /runningSessionProject\(item\)/);

  assert.equal(runningSessionProject({ cwd: 'D:\\work\\Open-Hermes-Bot', project: '' }), 'Open-Hermes-Bot');
  assert.equal(runningSessionProject({ cwd: '', project: 'Antigravity' }), '');
  assert.equal(runningSessionProject({ cwd: '', project: 'CustomWorkspace' }), 'CustomWorkspace');
  assert.equal(chatProject({ id: '1', title: 't', cwd: '', project: 'Antigravity' }), '');
  assert.equal(chatProject({ id: '1', title: 't', cwd: 'D:\\work\\PLA OpsDesk', project: 'PLA OpsDesk' }), 'PLA OpsDesk');

  // Artifacts Inbox & Auto-Cleanup integration checks
  const hermesCacheSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'hermesCache.ts'), 'utf8');
  const artifactsUtilSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'hiveArtifacts.ts'), 'utf8');
  const settingsSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'SettingsScreen.tsx'), 'utf8');
  assert.match(artifactsUtilSrc, /apple-magnifier:\/\/install\?url=\$\{encodeURIComponent\(downloadUrl\)\}/);
  assert.match(artifactsUtilSrc, /autoDeleteAfterExport/);
  assert.match(artifactsUtilSrc, /previewCachedHiveArtifact/);
  assert.match(artifactsUtilSrc, /isBinaryDeliverableFileName/);
  assert.match(artifactsUtilSrc, /workspacePreviewCacheId/);
  assert.match(artifactsUtilSrc, /findCachedHiveArtifact/);
  assert.match(artifactsUtilSrc, /onProgress/);
  assert.match(hiveScreenSrc, /issueDirectWorkspaceFileTicket/);
  assert.match(hiveScreenSrc, /testID="hive-inline-file-chip"/);
  assert.match(hiveScreenSrc, /transport === 'direct' \? \(\s*<Pressable\s+testID="hive-composer-artifacts-pill"/);
  const wsFilesSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'hive', 'WorkspaceFilesModal.tsx'), 'utf8');
  assert.match(wsFilesSrc, /transferStatus/);

  const { extractHiveMessageFileRefs } = require('../src/hiveArtifacts.ts');
  const refs = extractHiveMessageFileRefs(
    [
      '已生成 `D:\\work\\Demo\\build\\App.ipa` 和 ./docs/汇报.pptx',
      '详情见 [report](file:///D:/work/Demo/reports/summary.pdf) 与 https://example.com/fake.pdf',
      '跳过越界 ../secret.pdf 以及重复 ./docs/汇报.pptx',
      '额外文件 `D:\\other\\clip.mp4`、`out/one.png`、`out/two.png`',
    ].join('\n'),
    'D:\\work\\Demo',
  );
  assert.equal(refs.length, 4, 'capped at 4 inline file chips');
  assert.equal(refs[0].name, 'App.ipa');
  assert.equal(refs[0].relPath, 'build/App.ipa');
  assert.equal(refs[0].kind, 'ipa');
  assert.equal(refs[1].name, '汇报.pptx');
  assert.equal(refs[1].relPath, 'docs/汇报.pptx');
  assert.equal(refs[1].kind, 'preview');
  assert.equal(refs[2].name, 'summary.pdf');
  assert.equal(refs[2].relPath, 'reports/summary.pdf');
  assert.equal(refs[2].kind, 'preview');
  assert.equal(refs[3].name, 'clip.mp4');
  assert.equal(refs[3].kind, 'preview');
  assert.ok(refs.every(r => !r.name.includes('secret.pdf') && !r.name.includes('fake.pdf')));
  const exporterSwift = fs.readFileSync(path.join(__dirname, '..', 'modules', 'hermes-core', 'Sources', 'HermesFileExporter.swift'), 'utf8');
  const pilotSwift = fs.readFileSync(path.join(__dirname, '..', 'modules', 'hermes-pilot', 'Sources', 'HermesPilotModule.swift'), 'utf8');
  const corePodspec = fs.readFileSync(path.join(__dirname, '..', 'modules', 'hermes-core', 'HermesCore.podspec'), 'utf8');
  assert.match(exporterSwift, /func previewLocalFile/);
  assert.match(pilotSwift, /AsyncFunction\("previewLocalFile"\)/);
  assert.match(corePodspec, /'QuickLook'/);
  assert.match(hermesCacheSrc, /getHiveArtifactCacheBytes/);
  assert.match(hermesCacheSrc, /clearHiveArtifactCache/);
  assert.match(settingsSrc, /已下载的蜂巢产物/);
  assert.match(hiveScreenSrc, /HiveArtifactsModal/);
  assert.match(hiveScreenSrc, /testID="hive-composer-artifacts-pill"/);
  assert.match(hiveDrawerSrc, /testID="hive-drawer-artifacts-btn"/);

  // Detail audit regression checks (subpath URL, CJK filename, spaces/#L anchors, UI busyAction/cache/refresh)
  const { joinHiveEndpoint } = require('../src/hive.ts');
  assert.equal(
    joinHiveEndpoint('https://dshgo.oxneu.com/hive/', '/hive/artifacts/dl/abc/App.ipa'),
    'https://dshgo.oxneu.com/hive/hive/artifacts/dl/abc/App.ipa',
  );
  assert.equal(
    joinHiveEndpoint('https://dshgo.oxneu.com', '/hive/artifacts/dl/abc/App.ipa'),
    'https://dshgo.oxneu.com/hive/artifacts/dl/abc/App.ipa',
  );

  const { sanitizeFileNamePreservingExt } = require('../src/hiveArtifacts.ts');
  assert.equal(sanitizeFileNamePreservingExt('项目架构方案.pdf'), '项目架构方案.pdf');
  assert.equal(sanitizeFileNamePreservingExt('季度 汇报.PPTX'), '季度_汇报.pptx');
  assert.equal(sanitizeFileNamePreservingExt('../secret/../../方案?.pdf'), '方案.pdf');

  const spacedRefs = extractHiveMessageFileRefs(
    [
      '构建输出 D:\\AI Projects\\Open-Hermes-Bot\\mobile\\artifacts\\App.ipa 已完成',
      '另见 "D:\\My Docs\\季度 汇报.pptx"',
      '代码文档 [notes.md](file:///D:/AI%20Projects/Demo/notes.md#L10-L20)',
    ].join('\n'),
    'D:\\AI Projects\\Open-Hermes-Bot',
  );
  assert.equal(spacedRefs.length, 3);
  assert.equal(spacedRefs[0].name, 'App.ipa');
  assert.equal(spacedRefs[0].relPath, 'mobile/artifacts/App.ipa');
  assert.equal(spacedRefs[0].kind, 'ipa');
  assert.equal(spacedRefs[1].name, '季度 汇报.pptx');
  assert.equal(spacedRefs[1].kind, 'preview');
  assert.equal(spacedRefs[2].name, 'notes.md');
  assert.equal(spacedRefs[2].kind, 'preview');

  const artifactsModalSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'hive', 'HiveArtifactsModal.tsx'), 'utf8');
  assert.match(artifactsModalSrc, /busyAction/);
  assert.match(artifactsModalSrc, /inferArtifactKindFromName/);
  assert.match(artifactsModalSrc, /RefreshControl/);
  assert.match(artifactsModalSrc, /180_000/);
  assert.match(artifactsModalSrc, /presentationStyle="fullScreen"/);
  assert.doesNotMatch(artifactsModalSrc, /pageSheet/);
  assert.match(artifactsModalSrc, /testID="hive-artifacts-back-btn"/);
  assert.match(artifactsModalSrc, /<BackIcon/);
  assert.match(artifactsModalSrc, /<ThemeBackdrop/);
  for (const modalFile of ['WorkspaceFilesModal.tsx', 'HiveConnectionModal.tsx', 'DiffViewerModal.tsx']) {
    const modalSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'hive', modalFile), 'utf8');
    assert.match(modalSrc, /presentationStyle="fullScreen"/, `${modalFile} must use fullScreen`);
    assert.doesNotMatch(modalSrc, /pageSheet/, `${modalFile} must not use pageSheet`);
    assert.match(modalSrc, /<BackIcon/, `${modalFile} must use top-left BackIcon`);
    assert.match(modalSrc, /<ThemeBackdrop/, `${modalFile} must render ThemeBackdrop`);
  }
  assert.match(wsFilesSrc, /activeEntryMeta/);
  assert.match(wsFilesSrc, /RefreshControl/);
  assert.match(hiveDrawerSrc, /ellipsizeMode="tail"/);
  assert.match(hiveDrawerSrc, /全部会话均在上方运行中/);
  assert.match(hiveScreenSrc, /refreshArtifactCount\('direct'\)/);
  const refreshLiveIdx = hiveScreenSrc.indexOf('const refreshDrawerLive =');
  const refreshLiveBlock = hiveScreenSrc.slice(refreshLiveIdx, refreshLiveIdx + 500);
  assert.match(refreshLiveBlock, /refreshArtifactCount\('direct'\)/);
});

test('hiveSessionStore isolates per-session drafts, aliases, offline snapshots, branching, and reconnect dedup', async () => {
  const store = require('../src/hiveSessionStore.ts');
  const hive = require('../src/hive.ts');
  const fs = require('node:fs');
  const path = require('node:path');

  store.resetHiveSessionStoreForTests();
  await store.hydrateHiveSessionStore();

  const k1 = store.hiveSessionKey('codex', 'sess-1');
  const k2 = store.hiveSessionKey('codex', 'sess-2');
  const k3 = store.hiveSessionKey('claude', 'sess-1');
  assert.equal(k1, 'codex:sess-1');
  assert.notEqual(k1, k3);

  store.setHiveDraft(k1, 'draft in sess 1');
  store.setHiveDraft(k2, 'draft in sess 2');
  store.setHiveDraftAttachments(k1, [{ id: 'a1', name: 'spec.png', mimeType: 'image/png', sizeBytes: 128 }]);
  assert.equal(store.getHiveDraft(k1), 'draft in sess 1');
  assert.equal(store.getHiveDraft(k2), 'draft in sess 2');
  assert.equal(store.getHiveDraftAttachments(k1).length, 1);
  assert.equal(store.getHiveDraftAttachments(k2).length, 0);

  store.setHiveSessionAlias('codex', 'sess-1', '自定义别名 A');
  assert.equal(store.getHiveSessionAlias('codex', 'sess-1'), '自定义别名 A');
  assert.equal(store.resolveHiveSessionTitle('codex', 'sess-1', '原标题'), '自定义别名 A');
  store.setHiveSessionAlias('codex', 'sess-1', '');
  assert.equal(store.resolveHiveSessionTitle('codex', 'sess-1', '原标题'), '原标题');

  const merged = store.mergeAndDedupeHiveMessages(
    [
      { id: 'u1', role: 'user', content: '检查报错', createdAt: 1000 },
      { id: 'a1', role: 'assistant', content: '已修复', createdAt: 1010 },
      { id: 'a1-dup', role: 'assistant', content: '已修复', createdAt: 1015, tools: [{ name: 'read', status: 'done' }] },
    ],
    [{ id: 'u-opt', role: 'user', content: '追问一句', createdAt: 1020 }],
    { preserveOptimisticPending: true },
  );
  assert.equal(merged.length, 3);
  assert.equal(merged[0].content, '检查报错');
  assert.equal(merged[1].tools?.length, 1);
  assert.equal(merged[2].content, '追问一句');

  const branchPrompt = store.buildHiveBranchPrompt(
    [
      { role: 'user', text: '第一问' },
      { role: 'assistant', text: '第一答' },
      { role: 'user', text: '第二问' },
    ],
    '基于第一答继续优化',
    { sourceTitle: '原神脚本', limitTurns: 6 },
  );
  assert.match(branchPrompt, /第一答/);
  assert.match(branchPrompt, /基于第一答继续优化/);

  const snap = await store.saveHiveOfflineSnapshot({
    agentId: 'codex',
    agentName: 'Codex',
    sessionId: 'sess-1',
    title: '离线标题',
    cwd: 'D:\\AI Projects\\App',
    messages: [
      { role: 'user', text: '帮我看下日志' },
      { role: 'assistant', text: '日志已核对完成' },
    ],
  });
  assert.ok(snap.id);
  const snaps = await store.listHiveOfflineSnapshots();
  assert.equal(snaps.length, 1);
  assert.match(snaps[0].markdown, /离线标题/);
  assert.match(snaps[0].markdown, /日志已核对完成/);
  await store.deleteHiveOfflineSnapshot(snap.id);
  assert.equal((await store.listHiveOfflineSnapshots()).length, 0);

  const calls = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async url => {
    const u = String(url);
    calls.push(u);
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify(u.endsWith('/status') ? { state: 'connected' } : { agents: [] }),
    };
  };
  try {
    await hive.connectHive({ endpoint: 'https://example.ts.net', token: 'secret-token-1234567890-abcdef123456' });
    await hive.listDirectHiveAgents(true);
  } finally {
    globalThis.fetch = origFetch;
  }
  assert.ok(calls.some(u => u.includes('/agents?refresh=1')), 'forceRefresh must append ?refresh=1');

  const hiveScreenSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'HiveScreen.tsx'), 'utf8');
  const hiveDrawerSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'hive', 'HiveDrawer.tsx'), 'utf8');
  const overviewSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'hive', 'SessionOverviewModal.tsx'), 'utf8');
  const connSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'hive', 'HiveConnectionModal.tsx'), 'utf8');

  assert.match(hiveScreenSrc, /hiveSessionKey/);
  assert.match(hiveScreenSrc, /hive-composer-jump-pill/);
  assert.match(hiveScreenSrc, /hive-fold-toggle-/);
  assert.match(hiveScreenSrc, /hive-branch-btn-/);
  assert.match(hiveScreenSrc, /hive-branch-context-banner/);
  assert.match(hiveScreenSrc, /mergeAndDedupeHiveMessages/);
  assert.match(hiveScreenSrc, /directFailStreakRef/);
  assert.match(hiveDrawerSrc, /resolveHiveSessionTitle/);
  assert.match(hiveDrawerSrc, /handleLongPressSession/);
  assert.match(overviewSrc, /hive-overview-rename-btn/);
  assert.match(overviewSrc, /hive-overview-alias-input/);
  assert.match(overviewSrc, /hive-overview-snapshot-btn/);
  assert.match(overviewSrc, /hive-overview-question-jump/);
  assert.match(overviewSrc, /hive-overview-snapshots/);
  assert.match(connSrc, /hive-connection-refresh-agents/);
});
