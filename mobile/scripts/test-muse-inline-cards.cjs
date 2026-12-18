const assert = require('node:assert/strict');
const { test } = require('node:test');
const React = require('react');
const { act, create } = require('react-test-renderer');
require('./helpers/native-screen-harness.cjs');

const {
  museEventArtifacts,
  museEventInteractivePrompts,
  parseMuseApprovalObject,
} = require('../src/museEvents.ts');
const {
  decideMuseApproval,
  parseMuseApprovals,
  setMuseWidgetState,
} = require('../src/museNative.ts');
const { loadMuseThreadHistory } = require('../src/providers/museProvider.ts');
const { MuseInlineApprovalCard, MuseInlineOptionsCard } = require('../src/components/MuseInlineCards.tsx');

test('parseMuseApprovalObject and parseMuseApprovals extract snapshot_v1 domain approval fields and decision options', () => {
  const snapshotApproval = {
    approval_id: 'apr_axonhub_1',
    status: 'pending',
    always_scope: 'destination_domain',
    display: {
      permission_question: {
        kind: 'network_access',
        text: '允许Muse与axonhub.cc.cd分享信息？',
        subject: 'axonhub.cc.cd',
      },
      short_explanation: '你的助手想要将你提供的 AxonHub 中的配置发送至 axonhub.cc.cd。',
      serverPresentation: {
        permissionCaption: '“始终允许”将覆盖 axonhub.cc.cd 及其所有子域，而不仅限于此页面。',
      },
      request_preview_document: {
        version: 1,
        blocks: [
          { fields: [{ label: '目标域名', value: 'axonhub.cc.cd' }, { label: '方法', value: 'GET /v1/models' }] },
        ],
      },
    },
    scope: { session_scope_id: 'sess-axon-1' },
    payload: {
      type: 'network',
      network_payload: {
        host: 'axonhub.cc.cd',
        method: 'GET',
        path: '/v1/models',
      },
    },
    decision_options: [
      { kind: 'allow_once', label: { kind: 'allow_once' } },
      { kind: 'allow_always', label: { kind: 'allow_always_scoped', scope: 'destination_domain' } },
      { kind: 'deny', label: { kind: 'deny' } },
    ],
  };

  const parsedPrompt = parseMuseApprovalObject(snapshotApproval, 'acc-muse-1');
  assert.ok(parsedPrompt);
  assert.equal(parsedPrompt.approvalId, 'apr_axonhub_1');
  assert.equal(parsedPrompt.sessionId, 'sess-axon-1');
  assert.equal(parsedPrompt.host, 'axonhub.cc.cd');
  assert.equal(parsedPrompt.title, '允许Muse与axonhub.cc.cd分享信息？');
  assert.match(parsedPrompt.permissionCaption || '', /始终允许.*axonhub\.cc\.cd.*子域/);
  assert.deepEqual(parsedPrompt.decisionOptions, ['allow_once', 'allow_always', 'deny']);
  assert.equal(parsedPrompt.alwaysScope, 'destination_domain');
  assert.equal(parsedPrompt.detailRows?.length, 2);

  const items = parseMuseApprovals(JSON.stringify({ pending_approvals: [snapshotApproval] }));
  assert.equal(items.length, 1);
  assert.equal(items[0].host, 'axonhub.cc.cd');
  assert.deepEqual(items[0].decisionOptions, ['allow_once', 'allow_always', 'deny']);
  assert.equal(items[0].alwaysScope, 'destination_domain');
  assert.match(items[0].permissionCaption || '', /axonhub\.cc\.cd/);

  const eventPrompts = museEventInteractivePrompts(
    { type: 'event', event: 'approval.created', payload: { approval: snapshotApproval } },
    'acc-muse-1',
  );
  assert.equal(eventPrompts.length, 1);
  assert.equal(eventPrompts[0].kind, 'approval');
});

test('decideMuseApproval sends always_scope/allow_always_scope for allow_always and setMuseWidgetState calls /widgets/state', async () => {
  const calls = [];
  const mockGateway = async (_acc, reqPath, method, body) => {
    calls.push({ reqPath, method, body: body ? JSON.parse(body) : null });
    return { status: 200, body: '{"ok":true}' };
  };

  await decideMuseApproval('acc-1', 'apr_1', 'allow_always', { alwaysScope: 'destination_domain' }, mockGateway);
  assert.equal(calls[0].reqPath, '/approvals/apr_1/decide');
  assert.equal(calls[0].body.decision, 'allow_always');
  assert.equal(calls[0].body.always_scope, 'destination_domain');
  assert.equal(calls[0].body.allow_always_scope, 'destination_domain');
  assert.equal(calls[0].body.notification_channel, 'ui');

  await setMuseWidgetState('acc-1', 'wid_opt_1', { selectedText: '我也觉得地方债务最难' }, 0, mockGateway);
  assert.equal(calls[1].reqPath, '/widgets/state');
  assert.equal(calls[1].body.widget_id, 'wid_opt_1');
  assert.equal(calls[1].body.base_version, 0);
  assert.deepEqual(calls[1].body.state, { selectedText: '我也觉得地方债务最难' });
  assert.ok(String(calls[1].body.mutation_id || '').length > 4);
});

test('museEventArtifacts and loadMuseThreadHistory extract option_group widgets and apply widget.state_updated selection', async () => {
  const optEvent = {
    type: 'event',
    event: 'message.assistant',
    payload: {
      message_id: 'msg-opt-1',
      role: 'assistant',
      text: '你觉得它这个判断对吗，还是你认为最难的是另一件？',
      widgets: [
        {
          widget_id: 'w-opt-99',
          kind: 'option',
          data: {
            options: [
              '我也觉得地方债务最难',
              '我觉得消费接上去最难',
              '我觉得投资退下来最难',
            ],
            button_style: 'dotted_lines',
          },
        },
      ],
    },
  };

  const artifacts = museEventArtifacts(optEvent);
  const optGroup = artifacts.find(a => a.kind === 'option_group');
  assert.ok(optGroup);
  assert.equal(optGroup.widgetId, 'w-opt-99');
  assert.equal(optGroup.buttonStyle, 'dotted_lines');
  assert.equal(optGroup.options.length, 3);
  assert.equal(optGroup.options[0].label, '我也觉得地方债务最难');

  const historyOut = await loadMuseThreadHistory(
    {
      ensureSubscription: async () => 'sub-1',
      reloadBindings: async () => undefined,
      museNative: {
        gatewayRequest: async () => ({
          status: 200,
          body: JSON.stringify({
            events: [
              optEvent,
              {
                type: 'event',
                event: 'widget.state_updated',
                payload: {
                  widget_id: 'w-opt-99',
                  state: { version: 1, data: { selectedText: '我觉得消费接上去最难' } },
                },
              },
            ],
          }),
        }),
      },
    },
    { id: 'bot-muse', provider: 'muse', accountId: 'acc-1', sessionId: 'sess-1', name: 'Muse' },
  );
  assert.equal(historyOut.messages.length, 1);
  const loadedGroup = historyOut.messages[0].artifacts.find(a => a.kind === 'option_group');
  assert.ok(loadedGroup);
  assert.equal(loadedGroup.selectedText, '我觉得消费接上去最难');
  assert.equal(loadedGroup.completed, true);
  assert.equal(loadedGroup.stateVersion, 1);
});

test('MuseInlineApprovalCard and MuseInlineOptionsCard render natively and dispatch actions', async () => {
  const rpcLog = [];
  const resolvedIds = [];
  const mockPrompt = {
    kind: 'approval',
    id: 'approval:apr-ui-1',
    accountId: 'acc-1',
    approvalId: 'apr-ui-1',
    title: '允许Muse与axonhub.cc.cd分享信息？',
    host: 'axonhub.cc.cd',
    permissionCaption: '“始终允许”将覆盖 axonhub.cc.cd 及其所有子域，而不仅限于此页面。',
    detailSummary: '你的助手想要将你提供的 AxonHub 中的配置发送至 axonhub.cc.cd',
    detailRows: [{ label: '目标域名', value: 'axonhub.cc.cd' }],
    decisionOptions: ['allow_once', 'allow_always', 'deny'],
    alwaysScope: 'destination_domain',
  };

  let tree;
  await act(async () => {
    tree = create(React.createElement(MuseInlineApprovalCard, {
      prompt: mockPrompt,
      onResolved: (id) => resolvedIds.push(id),
      gatewayRequest: async (_acc, reqPath, method, body) => {
        rpcLog.push({ reqPath, method, body: JSON.parse(body) });
        return { status: 200, body: '{"ok":true}' };
      },
    }));
  });

  const allText = tree.root.findAllByType(require('react-native').Text).map(n => n.props.children).flat().join(' ');
  assert.match(allText, /Review required|需要审核/);
  assert.match(allText, /axonhub\.cc\.cd/);

  // Expand request details
  await act(async () => {
    tree.root.findByProps({ testID: 'muse-approval-detail-toggle-apr-ui-1' }).props.onPress();
  });

  // Open split dropdown -> click allow_always
  await act(async () => {
    tree.root.findByProps({ testID: 'muse-approval-more-apr-ui-1' }).props.onPress();
  });
  await act(async () => {
    await tree.root.findByProps({ testID: 'muse-approval-option-allow_always-apr-ui-1' }).props.onPress();
  });

  assert.equal(rpcLog.length, 1);
  assert.equal(rpcLog[0].reqPath, '/approvals/apr-ui-1/decide');
  assert.equal(rpcLog[0].body.decision, 'allow_always');
  assert.equal(rpcLog[0].body.always_scope, 'destination_domain');
  assert.deepEqual(resolvedIds, ['approval:apr-ui-1']);

  const picked = [];
  let optTree;
  await act(async () => {
    optTree = create(React.createElement(MuseInlineOptionsCard, {
      artifact: {
        id: 'opt-1',
        name: '快捷选项',
        kind: 'option_group',
        widgetId: 'w-inline-1',
        buttonStyle: 'dotted_lines',
        options: [
          { label: '我也觉得地方债务最难', value: '我也觉得地方债务最难' },
          { label: '我觉得消费接上去最难', value: '我觉得消费接上去最难' },
        ],
      },
      onSelectOption: (choice) => picked.push(choice),
    }));
  });

  await act(async () => {
    optTree.root.findByProps({ testID: 'muse-inline-option-0' }).props.onPress();
  });
  assert.deepEqual(picked, ['我也觉得地方债务最难']);
  tree.unmount();
  optTree.unmount();
});

test('Sentinel ApprovalLegacy parsing, thread_id scope matching, error-safe refresh, and ChatScreen polling contracts', async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const { matchMusePromptsForThread } = require('../src/museEvents.ts');
  const { listMuseApprovals } = require('../src/museNative.ts');
  const { useMusePrompts } = require('../src/store/useMusePrompts.ts');

  // 1. ApprovalLegacy flat top-level fields + thread_id prioritized over session_scope_id
  const legacyItem = {
    approval_id: 'apr_google_1',
    status: 'pending',
    display_name: 'Share info with google.com',
    short_explanation: 'Camoucat 正在访问 google.com 获取截图',
    host: 'google.com',
    method: 'POST',
    path: '/v1/search',
    decision_options: ['allow_once', 'allow_always', 'deny'],
    scope: {
      thread_id: 'thread-main',
      session_scope_id: 'bg-camoucat-subscope',
      scope_type: 'space',
    },
  };
  const parsedLegacy = parseMuseApprovalObject(legacyItem, 'acc-sentinel');
  assert.ok(parsedLegacy);
  assert.equal(parsedLegacy.title, 'Share info with google.com');
  assert.equal(parsedLegacy.detailSummary, 'Camoucat 正在访问 google.com 获取截图');
  assert.equal(parsedLegacy.threadId, 'thread-main');
  assert.equal(parsedLegacy.sessionScopeId, 'bg-camoucat-subscope');
  assert.equal(parsedLegacy.sessionId, 'thread-main');
  assert.ok(parsedLegacy.detailRows?.some(r => r.label === '目标域名' && r.value === 'google.com'));
  assert.ok(parsedLegacy.detailRows?.some(r => r.label === '请求路径' && r.value === 'POST /v1/search'));

  // 2. matchMusePromptsForThread: thread_id match, primary-thread background capture, and side-session banner fallback
  const prompts = [
    parsedLegacy,
    parseMuseApprovalObject({
      approval_id: 'apr_bg_main',
      title: 'Background subagent web access',
      scope: { session_scope_id: 'camoucat-ephemeral-task-9' },
    }, 'acc-sentinel'),
    parseMuseApprovalObject({
      approval_id: 'apr_side_other',
      title: 'Side thread confirmation',
      scope: { thread_id: 'thread-side-2' },
    }, 'acc-sentinel'),
  ].filter(Boolean);

  const mainRes = matchMusePromptsForThread(prompts, {
    sessionId: 'thread-main',
    isPrimaryThread: true,
    otherSessionIds: ['thread-side-2'],
  });
  assert.deepEqual(
    mainRes.matched.map(p => p.approvalId),
    ['apr_google_1', 'apr_bg_main'],
    'Primary thread must match exact thread_id AND background approvals not owned by another side-session bot',
  );
  assert.deepEqual(
    mainRes.otherSessionApprovals.map(p => p.approvalId),
    ['apr_side_other'],
    'Other side-session approvals must remain surfaced via otherSessionApprovals fallback',
  );

  // Strict non-throw vs strict throw behavior on listMuseApprovals
  const failGw = async () => ({ status: 502, body: '{}' });
  assert.deepEqual(await listMuseApprovals('acc-sentinel', failGw), []);
  await assert.rejects(() => listMuseApprovals('acc-sentinel', failGw, { throwOnError: true }), /HTTP 502/);

  // 3. useMusePrompts.refreshMusePrompts must NOT wipe live cards on transient error
  let failMode = false;
  let nextRows = [
    { id: 'apr_live_1', title: 'Share info with google.com', status: 'pending', host: 'google.com' },
  ];
  let hookApi;
  function Harness() {
    hookApi = useMusePrompts(async () => {
      if (failMode) throw new Error('HTTP 502');
      return nextRows;
    });
    return null;
  }
  let hTree;
  await act(async () => { hTree = create(React.createElement(Harness)); });
  try {
    await act(async () => { await hookApi.refreshMusePrompts('acc-sentinel'); });
    assert.equal(hookApi.musePromptsForAccount('acc-sentinel').length, 1);

    failMode = true;
    await act(async () => { await hookApi.refreshMusePrompts('acc-sentinel'); });
    assert.equal(hookApi.musePromptsForAccount('acc-sentinel').length, 1, 'Transient GET /approvals error must preserve existing approval cards');

    failMode = false;
    nextRows = [];
    await act(async () => { await hookApi.refreshMusePrompts('acc-sentinel'); });
    assert.equal(hookApi.musePromptsForAccount('acc-sentinel').length, 0, 'Empty 200 response should clear resolved approvals');
  } finally {
    if (hTree) await act(async () => hTree.unmount());
  }

  // 4. store.tsx & ChatScreen.tsx event/polling/banner contracts
  const storeSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'store.tsx'), 'utf8');
  assert.match(storeSrc, /name === 'activity\.updated' \|\| name === 'agent\.status' \|\| name === 'task\.status'/);
  assert.match(storeSrc, /scheduleRefreshMusePrompts\(eventAcc,\s*200\)/);

  const chatSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'ChatScreen.tsx'), 'utf8');
  assert.match(chatSrc, /matchMusePromptsForThread\(/);
  assert.match(chatSrc, /testID="muse-other-session-approvals-banner"/);
  assert.match(chatSrc, /setInterval\(triggerRefresh,\s*3500\)/);
});

test('Sentinel HTTP 500 regression: message_revision null stays undefined, object scope safe, decideMuseApproval minimal retry & stale self-heal', async () => {
  const { parseMuseApprovalObject } = require('../src/museEvents.ts');
  const { decideMuseApproval } = require('../src/museNative.ts');

  // 1. message_revision: null must NOT become messageRevision: 0; object scope must NOT stringify as "[object Object]"
  const parsedNullRev = parseMuseApprovalObject({
    approval_id: 'apr_null_rev',
    title: 'Allow action',
    message_revision: null,
    decision_options: [
      { kind: 'allow_once', label: 'Allow once' },
      { kind: 'allow_always', label: { kind: 'allow_always_scoped', scope: { type: 'destination_domain' } } },
    ],
  }, 'acc-sentinel-500');
  assert.ok(parsedNullRev);
  assert.equal(parsedNullRev.messageRevision, undefined, 'null message_revision must not coerce to 0');
  assert.equal(parsedNullRev.alwaysScope, 'destination_domain');
  assert.equal(String(parsedNullRev.alwaysScope).includes('[object Object]'), false);

  // 2. HTTP 500 on extra optional fields retries with minimal clean payload and succeeds
  const retryLog = [];
  await decideMuseApproval(
    'acc-sentinel-500',
    'apr_retry_500',
    'allow_once',
    { expectedMessageRevision: 0, alwaysScope: 'destination_domain' },
    async (_acc, reqPath, method, body) => {
      const parsed = body ? JSON.parse(body) : null;
      retryLog.push({ reqPath, method, body: parsed });
      if (retryLog.length === 1) {
        return { status: 500, body: '{"error":"invalid expected_message_revision"}' };
      }
      return { status: 200, body: '{"ok":true}' };
    },
  );
  assert.equal(retryLog.length, 2);
  assert.equal(retryLog[0].body.expected_message_revision, 0);
  assert.deepEqual(retryLog[1].body, {
    approval_id: 'apr_retry_500',
    decision: 'allow_once',
    notification_channel: 'ui',
  });

  // 3. Stale approval (404/500 on decide, absent in GET /approvals) self-heals instead of surfacing HTTP 500
  const staleLog = [];
  await decideMuseApproval(
    'acc-sentinel-500',
    'apr_already_gone',
    'allow_once',
    async (_acc, reqPath, method) => {
      staleLog.push(`${method} ${reqPath}`);
      if (reqPath.endsWith('/decide')) return { status: 500, body: '{"error":"approval not found"}' };
      if (reqPath === '/approvals') return { status: 200, body: JSON.stringify({ pending_approvals: [] }) };
      return { status: 404, body: '{}' };
    },
  );
  assert.ok(staleLog.some(entry => entry.includes('/approvals/apr_already_gone/decide')));
  assert.ok(staleLog.some(entry => entry === 'GET /approvals'));

  // 4. Genuine 500 while approval is still pending surfaces server detail clearly
  await assert.rejects(
    () => decideMuseApproval(
      'acc-sentinel-500',
      'apr_still_pending',
      'allow_once',
      async (_acc, reqPath) => {
        if (reqPath.endsWith('/decide')) return { status: 500, body: '{"error":"sentinel internal boom"}' };
        if (reqPath === '/approvals') {
          return { status: 200, body: JSON.stringify({ pending_approvals: [{ approval_id: 'apr_still_pending', status: 'pending' }] }) };
        }
        return { status: 500, body: '{}' };
      },
    ),
    /HTTP 500.*sentinel internal boom/,
  );
});

test('Historical Muse credential/API-key cards never auto-popup on chat reopen', async () => {
  const { loadMuseThreadHistory } = require('../src/providers/museProvider.ts');
  const makeCardEvent = (widgetId, actionType, title, state = {}) => ({
    type: 'presentation.created',
    payload: {
      presentation: {
        widget_id: widgetId,
        kind: 'internal_link_action_card',
        data: {
          title,
          action: { type: actionType, capture: 'sign_in', page_url: 'https://example.com/login' },
        },
        state,
      },
    },
  });

  const binding = { id: 'bot-muse', provider: 'muse', accountId: 'acc-cred', sessionId: 'sess-cred', name: 'Muse' };

  // Case 1: Example card #6 from an earlier turn (followed by a later user message) is tagged fromHistory=true so ChatScreen never auto-pops it
  const staleRes = await loadMuseThreadHistory(
    {
      ensureSubscription: async () => 'sub-1',
      reloadBindings: async () => undefined,
      museNative: {
        gatewayRequest: async () => ({
          status: 200,
          body: JSON.stringify({
            events: [
              { type: 'event', event: 'message.user', payload: { text: '发几个示例卡片' } },
              makeCardEvent('w-card-6', 'credentials_vault', '示例卡片 6 安全输入账号密码'),
              { type: 'event', event: 'message.user', payload: { text: '好的，继续聊别的' } },
              { type: 'event', event: 'message.assistant', payload: { text: '没问题！' } },
            ],
          }),
        }),
      },
    },
    binding,
  );
  assert.ok(staleRes.extractedPrompts.every(p => p.fromHistory === true), 'Historical credential cards must be tagged fromHistory=true so they never auto-popup');
  const fs = require('node:fs');
  const path = require('node:path');
  const chatSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'ChatScreen.tsx'), 'utf8');
  assert.match(chatSrc, /if \(item\.fromHistory\) return false;/);

  // Case 2: Credential card on the very last turn during history replay is marked fromHistory=true so ChatScreen will not auto-popup
  const trailingRes = await loadMuseThreadHistory(
    {
      ensureSubscription: async () => 'sub-1',
      reloadBindings: async () => undefined,
      museNative: {
        gatewayRequest: async () => ({
          status: 200,
          body: JSON.stringify({
            events: [
              { type: 'event', event: 'message.user', payload: { text: '发示例卡片 6' } },
              makeCardEvent('w-card-6-last', 'credentials_vault', '示例卡片 6 安全输入账号密码'),
            ],
          }),
        }),
      },
    },
    binding,
  );
  assert.equal(trailingRes.extractedPrompts.length, 1);
  assert.equal(trailingRes.extractedPrompts[0].fromHistory, true);
});
