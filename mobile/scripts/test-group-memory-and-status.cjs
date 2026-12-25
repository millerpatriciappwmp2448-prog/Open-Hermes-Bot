const assert = require('node:assert/strict');
const { test } = require('node:test');
const React = require('react');
const { act, create } = require('react-test-renderer');
const harness = require('./helpers/native-screen-harness.cjs');

const {
  EMPTY_GROUP_SHARED_MEMORY,
  clearGroupSharedMemory,
  formatGroupSharedMemoryForPrompt,
  mergeReplyIntoGroupMemory,
  readGroupSharedMemory,
  writeGroupSharedMemory,
} = require('../src/groupMemory.ts');
const {
  deriveGroupMemberReceipts,
  patchMemberReceipt,
} = require('../src/groupMemberStatus.ts');
const {
  buildNativeGroupPrompt,
  collectGroupTurnArtifacts,
  runNativeGroupRound,
} = require('../src/nativeGroup.ts');
const { museEventInteractivePrompts } = require('../src/museEvents.ts');
const { GroupMemorySheet } = require('../src/components/GroupMemorySheet.tsx');
const {
  reconcileGroupThreadPreview,
  reconcileThreadAfterMessageRemoval,
} = require('../src/store/helpers.ts');
const { GroupDetailsSheet } = require('../src/screens/GroupDetailsSheet.tsx');
const { t } = require('../src/i18n/index.ts');

test('mergeReplyIntoGroupMemory extracts goal, decisions, tasks, deduplicates, and enforces cap', () => {
  const step1 = mergeReplyIntoGroupMemory(EMPTY_GROUP_SHARED_MEMORY, {
    author: 'Muse',
    userBrief: '@Muse 请梳理本周 iOS 通话稳定性方案',
    text: [
      '结论：WebRTC 重拨前先清理旧音轨',
      '[DECISION] 关闭前台静音 WAV 保活',
      '待办：补齐断网后自动重连回归测试',
      '下一步：Hermes 负责压测脚本',
    ].join('\n'),
  });
  assert.equal(step1.changed, true);
  assert.equal(step1.memory.goal, '请梳理本周 iOS 通话稳定性方案');
  assert.equal(step1.memory.decisions.length, 2);
  assert.equal(step1.memory.openTasks.length, 2);
  assert.equal(step1.memory.decisions[0].text, 'WebRTC 重拨前先清理旧音轨');
  assert.equal(step1.memory.openTasks[1].text, 'Hermes 负责压测脚本');

  // Duplicate case-insensitively & [FINAL] fallback extraction
  const step2 = mergeReplyIntoGroupMemory(step1.memory, {
    author: 'Cue',
    isFinal: true,
    text: '结论：  WebRTC 重拨前先清理旧音轨  \n已完成整体评审并可发布新版。',
  });
  assert.equal(step2.memory.decisions.length, 2, 'duplicate decision must not be added');

  const step3 = mergeReplyIntoGroupMemory(step1.memory, {
    author: 'Coordinator',
    isFinal: true,
    text: '所有模块联调已通过验收标准。',
  });
  assert.equal(step3.memory.decisions.length, 3);
  assert.equal(step3.memory.decisions[2].text, '所有模块联调已通过验收标准。');

  // Cap at 12 decisions
  let capped = step3.memory;
  for (let i = 0; i < 15; i += 1) {
    capped = mergeReplyIntoGroupMemory(capped, {
      author: 'Bot',
      text: `结论：第 ${i} 条独立决议内容`,
    }).memory;
  }
  assert.equal(capped.decisions.length, 12);
});

test('formatGroupSharedMemoryForPrompt respects enabled flag and formats structured HIVE block', () => {
  assert.equal(formatGroupSharedMemoryForPrompt(EMPTY_GROUP_SHARED_MEMORY), '');
  assert.equal(
    formatGroupSharedMemoryForPrompt({ ...EMPTY_GROUP_SHARED_MEMORY, enabled: false, goal: 'Build v68' }),
    '',
  );

  const formatted = formatGroupSharedMemoryForPrompt({
    enabled: true,
    goal: '完成多账号群聊协作',
    decisions: [{ id: 'd1', text: '采用原生 Swift 通知', author: 'Muse', createdAt: 1 }],
    openTasks: [{ id: 't1', text: '补齐自动化测试', author: 'Cue', createdAt: 1 }],
    notes: '暂不提交远端',
    updatedAt: 1,
  });
  assert.match(formatted, /^【群共享记忆（HIVE）】/);
  assert.match(formatted, /群目标：完成多账号群聊协作/);
  assert.match(formatted, /已确认结论：/);
  assert.match(formatted, /进行中分工 \/ 待办：/);
  assert.match(formatted, /补充笔记：暂不提交远端/);
});

test('runNativeGroupRound injects HIVE shared memory into prompts and emits fine-grained member status receipts', async () => {
  const withoutMemory = buildNativeGroupPrompt('研发群', 'Muse', '检查问题', [], ['Cue']);
  assert.equal(withoutMemory.includes('【群共享记忆'), false);

  const promptsSeen = [];
  const statusesSeen = [];
  const outcome = await runNativeGroupRound({
    groupName: '研发群',
    brief: '@Muse 请先排查当前报错根因',
    recipients: [
      { id: 'm1', name: 'Muse' },
      { id: 'c1', name: 'Cue' },
    ],
    mode: 'auto',
    sharedMemory: '【群共享记忆（HIVE）】\n- 群目标：联调多 Bot 协作',
    onStatus: (recipient, state, detail) => {
      statusesSeen.push([recipient.id, state, detail || '']);
    },
    runTurn: async (recipient, prompt) => {
      promptsSeen.push(prompt);
      if (recipient.id === 'm1') return '已检查日志，交接给 @Cue 继续验证。';
      throw new Error('Cue timeout');
    },
    onReply: () => {},
    onHandoff: () => {},
    onFailure: () => {},
  });

  assert.equal(outcome, 'complete');
  assert.equal(promptsSeen.length, 2);
  assert.ok(promptsSeen[0].includes('【群共享记忆（HIVE）】\n- 群目标：联调多 Bot 协作\n\n用户消息：'));
  assert.deepEqual(statusesSeen, [
    ['m1', 'queued', ''],
    ['m1', 'working', ''],
    ['m1', 'replied', ''],
    ['c1', 'queued', ''],
    ['c1', 'working', ''],
    ['c1', 'failed', 'Cue timeout'],
  ]);
});

test('deriveGroupMemberReceipts merges runtime states with live Muse approval prompts', () => {
  let receipts = patchMemberReceipt(undefined, 'hermes', 'Hermes', 'replied');
  receipts = patchMemberReceipt(receipts, 'muse', 'Muse', 'working');

  const derived = deriveGroupMemberReceipts({
    statuses: receipts,
    members: [
      { id: 'hermes', name: 'Hermes', shape: 'cercle', color: '#8b5cf6', role: 'Host', session: 's0' },
      {
        id: 'muse',
        name: 'Muse',
        shape: 'cercle',
        color: '#2563eb',
        role: 'Muse',
        session: 's1',
        nativeBinding: {
          id: 'muse',
          name: 'Muse',
          provider: 'muse',
          accountId: 'acc-m1',
          sessionId: 'sess-main',
        },
      },
    ],
    groupMuseSessions: { muse: 'sess-group-1' },
    musePromptsByAccount: accId => (accId === 'acc-m1' ? [{
      id: 'ap-1',
      kind: 'approval',
      accountId: 'acc-m1',
      sessionId: 'sess-group-1',
      approvalId: 'ap-1',
      title: 'Authorize Gmail access',
      decisions: ['allow_once', 'deny'],
      createdAtMs: 1,
    }] : []),
  });

  assert.equal(derived.length, 2);
  assert.equal(derived[0].memberId, 'muse');
  assert.equal(derived[0].state, 'needs_action');
  assert.equal(derived[0].detail, t('待批准权限'));
  assert.equal(derived[0].prompt.id, 'ap-1');
  assert.equal(derived[1].memberId, 'hermes');
  assert.equal(derived[1].state, 'replied');
});

test('deriveGroupMemberReceipts blocks cross-session prompt leakage and preserves group options context', () => {
  const museMember = {
    id: 'muse',
    name: 'Muse',
    shape: 'cercle',
    color: '#2563eb',
    role: 'Muse',
    session: 's1',
    nativeBinding: {
      id: 'muse',
      name: 'Muse',
      provider: 'muse',
      accountId: 'acc-m1',
      sessionId: 'sess-private',
    },
  };
  const privateOptions = {
    id: 'widget:opt-private',
    kind: 'options',
    accountId: 'acc-m1',
    sessionId: 'sess-private',
    title: '选择主题',
    options: [{ label: '深色', value: '深色' }],
  };
  const unscopedApproval = {
    id: 'approval:unscoped-1',
    kind: 'approval',
    accountId: 'acc-m1',
    approvalId: 'unscoped-1',
    title: 'Allow example.com',
    decisionOptions: ['allow_once', 'deny'],
  };
  const groupApproval = {
    id: 'approval:grp-1',
    kind: 'approval',
    accountId: 'acc-m1',
    sessionId: 'sess-grp-1',
    approvalId: 'grp-1',
    title: 'Allow api.github.com',
    decisionOptions: ['allow_once', 'deny'],
  };

  // Idle group member with NO group session must NOT show private options or unscoped approval
  const idleLeaks = deriveGroupMemberReceipts({
    statuses: patchMemberReceipt(undefined, 'muse', 'Muse', 'replied'),
    members: [museMember],
    groupMuseSessions: {},
    musePromptsByAccount: () => [privateOptions, unscopedApproval],
  });
  assert.equal(idleLeaks[0].state, 'replied');
  assert.equal(idleLeaks[0].prompt, undefined);

  // Active working member gets unscoped approval when no session ID is present
  const activeScoped = deriveGroupMemberReceipts({
    statuses: patchMemberReceipt(undefined, 'muse', 'Muse', 'working'),
    members: [museMember],
    groupMuseSessions: { muse: 'sess-grp-1' },
    musePromptsByAccount: () => [privateOptions, unscopedApproval, groupApproval],
  });
  assert.equal(activeScoped[0].state, 'needs_action');
  assert.equal(activeScoped[0].prompts.length, 2);
  assert.deepEqual(activeScoped[0].prompts.map(p => p.id), ['approval:unscoped-1', 'approval:grp-1']);

  // museEventInteractivePrompts attaches host message contextText
  const extracted = museEventInteractivePrompts(
    {
      type: 'event',
      event: 'message.assistant',
      payload: {
        message_id: 'msg-grp-opt-1',
        session_id: 'sess-grp-1',
        text: '我已整理好两种部署方案，你希望采用哪种？',
        widgets: [{
          widget_id: 'w-grp-opt-1',
          kind: 'option',
          data: { title: '选择部署方案', options: ['方案 A', '方案 B'] },
        }],
      },
    },
    'acc-grp-1',
    'sess-grp-1',
  );
  assert.equal(extracted.length, 1);
  assert.equal(extracted[0].contextText, '我已整理好两种部署方案，你希望采用哪种？');

  // collectGroupTurnArtifacts keeps option_group widgets across final reply updates
  const preserved = collectGroupTurnArtifacts(
    [
      {
        id: 'r1:0:muse:msg1',
        from: 'muse',
        text: '请选择',
        artifacts: [{ id: 'a1', name: '选项', kind: 'option_group', widgetId: 'w-1', options: [{ label: 'A', value: 'A' }] }],
      },
      {
        id: 'r1:0:other',
        from: 'other',
        text: '无关消息',
        artifacts: [{ id: 'a2', name: 'other', kind: 'file' }],
      },
    ],
    'r1:0:muse',
  );
  assert.equal(preserved?.length, 1);
  assert.equal(preserved?.[0].widgetId, 'w-1');
});

test('GroupMemorySheet loads, edits, adds decisions/tasks, and persists HIVE memory', async () => {
  const key = 'g-hive-test';
  await clearGroupSharedMemory(key);
  await writeGroupSharedMemory(key, {
    enabled: true,
    goal: '初始目标',
    decisions: [{ id: 'd1', text: '先跑单元测试', author: 'Hermes', createdAt: 10 }],
    openTasks: [],
    notes: '',
    updatedAt: 10,
  });

  let tree;
  await act(async () => {
    tree = create(React.createElement(GroupMemorySheet, {
      visible: true,
      onClose: () => {},
      groupKey: key,
      groupName: '测试协作群',
    }));
  });
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, 20));
  });

  try {
    const goalInput = tree.root.findByProps({ testID: 'group-memory-goal-input' });
    assert.equal(goalInput.props.value, '初始目标');
    await act(async () => {
      goalInput.props.onChangeText('升级群共享黑板');
    });

    const decInput = tree.root.findByProps({ testID: 'group-memory-add-decision-input' });
    await act(async () => {
      decInput.props.onChangeText('采用增量回写');
    });
    await act(async () => {
      tree.root.findByProps({ testID: 'group-memory-add-decision-btn' }).props.onPress();
    });

    const taskInput = tree.root.findByProps({ testID: 'group-memory-add-task-input' });
    await act(async () => {
      taskInput.props.onChangeText('验证状态胶囊点击弹窗');
    });
    await act(async () => {
      tree.root.findByProps({ testID: 'group-memory-add-task-btn' }).props.onPress();
    });

    await act(async () => {
      await tree.root.findByProps({ testID: 'group-memory-save-btn' }).props.onPress();
    });

    const saved = await readGroupSharedMemory(key);
    assert.equal(saved.goal, '升级群共享黑板');
    assert.equal(saved.decisions.length, 2);
    assert.equal(saved.openTasks.length, 1);
    assert.equal(saved.openTasks[0].text, '验证状态胶囊点击弹窗');
  } finally {
    if (tree) await act(async () => tree.unmount());
  }
});

test('Group preview reconciliation clears stale goal/message previews and GroupMemorySheet notifies onGoalCleared', async () => {
  const emptyGroup = {
    id: 'g-stale',
    kind: 'group',
    botId: 'b1',
    name: '协作群',
    preview: '总结最近的工作进展',
    time: '刚刚',
    lastActivityAt: 1700000000,
    threadModel: '',
    localGroup: true,
  };
  const reconciledEmpty = reconcileGroupThreadPreview(emptyGroup, []);
  assert.equal(reconciledEmpty.preview, t('暂无会话'));
  assert.equal(reconciledEmpty.lastActivityAt, undefined);
  assert.equal(reconciledEmpty.time, '');

  const freshCreated = { ...emptyGroup, preview: t('已创建原生账号群组。') };
  assert.equal(reconcileGroupThreadPreview(freshCreated, []).preview, t('已创建原生账号群组。'));

  const deletedTrailing = reconcileGroupThreadPreview(
    { ...emptyGroup, preview: '总结最近的工作进展' },
    [{ id: 'm1', from: 'b1', text: '上一条有效消息', createdAt: 1700000100000 }],
  );
  assert.equal(deletedTrailing.preview, '上一条有效消息');

  // Even when an earlier message still contains the old prompt/goal text, preview must follow the newest message.
  const staleEarlierPreview = reconcileGroupThreadPreview(
    { ...emptyGroup, preview: '总结最近的工作进展' },
    [
      { id: 'm0', from: 'user', text: '总结最近的工作进展', createdAt: 1700000000000 },
      { id: 'm1', from: 'b1', text: '这是今天最新的协作进展汇报', createdAt: 1700000200000 },
    ],
  );
  assert.equal(staleEarlierPreview.preview, '这是今天最新的协作进展汇报');
  assert.equal(staleEarlierPreview.lastActivityAt, 1700000200);

  const afterRemoveAll = reconcileThreadAfterMessageRemoval(emptyGroup, [], t('暂无会话'));
  assert.equal(afterRemoveAll.preview, t('暂无会话'));
  assert.equal(afterRemoveAll.lastActivityAt, undefined);

  const key = 'g-clear-goal-callback';
  await clearGroupSharedMemory(key);
  await writeGroupSharedMemory(key, {
    enabled: true,
    goal: '总结最近的工作进展',
    decisions: [],
    openTasks: [],
    notes: '',
    updatedAt: 20,
  });

  const clearedGoals = [];
  let tree;
  await act(async () => {
    tree = create(React.createElement(GroupMemorySheet, {
      visible: true,
      onClose: () => {},
      groupKey: key,
      groupName: '协作群',
      onGoalCleared: goal => clearedGoals.push(goal),
    }));
  });
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, 20));
  });

  try {
    const goalInput = tree.root.findByProps({ testID: 'group-memory-goal-input' });
    await act(async () => {
      goalInput.props.onChangeText('');
    });
    await act(async () => {
      await tree.root.findByProps({ testID: 'group-memory-save-btn' }).props.onPress();
    });
    assert.deepEqual(clearedGoals, ['总结最近的工作进展']);
  } finally {
    if (tree) await act(async () => tree.unmount());
  }

  // GroupDetailsSheet exposes clear-messages button when store provides clearGroupMessages
  const clearedGroupIds = [];
  harness.setStore({
    bots: [],
    threads: [{ id: 'g-1', kind: 'group', botId: 'b1', name: '协作群', preview: '总结最近的工作进展', time: '', threadModel: '', localGroup: true, nativeMembers: [] }],
    threadById: id => (id === 'g-1' ? { id: 'g-1', kind: 'group', botId: 'b1', name: '协作群', preview: '总结最近的工作进展', time: '', threadModel: '', localGroup: true, nativeMembers: [] } : undefined),
    botById: () => undefined,
    updateGroup: async id => id,
    leaveGroup: async () => {},
    clearGroupMessages: async id => { clearedGroupIds.push(id); },
    reloadNativeBindings: async () => {},
  });
  let detailsTree;
  await act(async () => {
    detailsTree = create(React.createElement(GroupDetailsSheet, {
      visible: true,
      onClose: () => {},
      threadId: 'g-1',
      onLeave: () => {},
      onModel: () => {},
    }));
  });
  try {
    const clearBtn = detailsTree.root.findByProps({ testID: 'group-clear-messages-btn' });
    assert.ok(clearBtn, 'group-clear-messages-btn should be rendered');
    await act(async () => {
      clearBtn.props.onPress();
    });
    const confirmBtn = detailsTree.root.findAll(el => el.props?.label === t('清空') && typeof el.props?.onPress === 'function')[0];
    assert.ok(confirmBtn, 'confirm clear button should appear');
    await act(async () => {
      confirmBtn.props.onPress();
    });
    assert.deepEqual(clearedGroupIds, ['g-1']);
  } finally {
    if (detailsTree) await act(async () => detailsTree.unmount());
  }
});
