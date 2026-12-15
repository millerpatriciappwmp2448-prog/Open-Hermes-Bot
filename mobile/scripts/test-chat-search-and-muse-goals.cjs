const assert = require('node:assert/strict');
const { test } = require('node:test');
const React = require('react');
const { act, create } = require('react-test-renderer');
const harness = require('./helpers/native-screen-harness.cjs');

const { searchThreadMessages } = require('../src/chatSearch.ts');
const {
  createMuseGoalFromPrompt,
  decideMuseGoalSuggestion,
  deleteMuseGoal,
  listMuseGoals,
  parseMuseGoalDetail,
  parseMuseGoalsList,
  updateMuseGoal,
} = require('../src/museGoals.ts');
const { museNative, museSessions, pinMuseSession } = require('../src/museNative.ts');
const { nativeAccountTargets } = require('../src/nativeAgents.ts');
const { MuseGoalsPanel } = require('../src/components/MuseGoalsPanel.tsx');
const { ChatScreen } = require('../src/screens/ChatScreen.tsx');

test('searchThreadMessages matches message text, attachments, files, and rich card items', () => {
  const messages = [
    { id: 'm1', from: 'user', text: '帮我查一下下周去丽江的航班', createdAt: 1000 },
    { id: 'm2', from: 'bot-1', text: '', kind: 'attachment', attachment: { kind: 'file', name: 'naxi_lyrics.pdf', size: '120 KB' } },
    {
      id: 'm3',
      from: 'bot-1',
      text: '这是练习卡片',
      artifacts: [
        {
          id: 'a1',
          name: '旅行英语第一周练习卡',
          kind: 'artifact',
          path: 'workspace/english/week1.md',
        },
        {
          id: 'a2',
          name: '行程推荐',
          kind: 'rich_card',
          cardType: 'generic_list',
          cardData: { items: [{ title: '东航 MU5100', subtitle: '09:30 起飞' }] },
        },
      ],
    },
    { id: 'm4', from: 'bot-1', text: '系统提示：忽略', notice: true },
  ];

  const textHits = searchThreadMessages(messages, '丽江');
  assert.equal(textHits.length, 1);
  assert.equal(textHits[0].messageId, 'm1');
  assert.equal(textHits[0].matchedIn, 'text');

  const attachHits = searchThreadMessages(messages, 'lyrics');
  assert.equal(attachHits.length, 1);
  assert.equal(attachHits[0].messageId, 'm2');
  assert.equal(attachHits[0].matchedIn, 'attachment');

  const cardHits = searchThreadMessages(messages, 'MU5100');
  assert.equal(cardHits.length, 1);
  assert.equal(cardHits[0].messageId, 'm3');
  assert.equal(cardHits[0].matchedIn, 'artifact');

  assert.equal(searchThreadMessages(messages, '系统提示').length, 0);
});

test('ChatScreen inline search bar filters messages, cycles prev/next hits, and scrolls to matched message', async () => {
  const scrollCalls = [];
  harness.setStore({
    bots: [{ id: 'bot-muse', name: 'Muse', shape: 'cercle', color: '#2563eb', role: 'Assistant', session: 'muse' }],
    threads: [{ id: 'th-1', kind: 'bot', botId: 'bot-muse', name: 'Muse', sessionId: 'sess-1', typing: false }],
    messages: {
      'th-1': [
        { id: 'msg-1', from: 'user', text: '第一次提到预算方案', createdAt: 1000 },
        { id: 'msg-2', from: 'bot-muse', text: '无关消息', createdAt: 2000 },
        { id: 'msg-3', from: 'bot-muse', text: '第二次确认预算方案细节', createdAt: 3000 },
      ],
    },
    chatPreferences: {},
    connection: { status: 'online', url: '', device: 'iPhone', model: 'Muse', provider: 'muse' },
    send: () => {},
    stop: () => {},
    markRead: () => {},
    updateBot: () => {},
    threadById: id => (id === 'th-1' ? { id: 'th-1', kind: 'bot', botId: 'bot-muse', name: 'Muse', sessionId: 'sess-1', typing: false } : undefined),
    botById: id => (id === 'bot-muse' ? { id: 'bot-muse', name: 'Muse', shape: 'cercle', color: '#2563eb', role: 'Assistant', session: 'muse' } : undefined),
    loadTodos: async () => {},
    loadNativeHistory: async () => {},
    refreshThreadMessages: async () => {},
    refresh: async () => {},
    setViewingThread: () => {},
    musePromptsForAccount: () => [],
  });

  let tree;
  await act(async () => {
    tree = create(
      React.createElement(ChatScreen, {
        navigation: harness.navigation,
        route: { key: 'chat-search', name: 'Chat', params: { threadId: 'th-1' } },
      }),
      {
        createNodeMock: element => {
          if (element?.type === 'ScrollView') {
            return {
              scrollToEnd: () => {},
              scrollTo: opts => scrollCalls.push(opts),
            };
          }
          return harness.createNodeMock(element);
        },
      },
    );
  });

  try {
    const layoutViews = tree.root.findAll(node => node.type === 'View' && typeof node.props.onLayout === 'function');
    assert.equal(layoutViews.length, 3);
    layoutViews.forEach((node, idx) => {
      node.props.onLayout({ nativeEvent: { layout: { y: idx * 140 } } });
    });

    const toggle = tree.root.findByProps({ testID: 'chat-search-toggle' });
    await act(async () => toggle.props.onPress());

    const input = tree.root.findByProps({ testID: 'chat-inline-search-input' });
    await act(async () => input.props.onChangeText('预算方案'));
    await act(async () => new Promise(r => setTimeout(r, 15)));

    const counter = tree.root.findByProps({ testID: 'chat-search-counter' });
    assert.equal(counter.props.children, '2 / 2');

    const prevBtn = tree.root.findByProps({ testID: 'chat-search-prev' });
    await act(async () => prevBtn.props.onPress());
    assert.equal(tree.root.findByProps({ testID: 'chat-search-counter' }).props.children, '1 / 2');
    assert.ok(scrollCalls.length >= 2);
    assert.equal(scrollCalls[0].y, Math.max(0, 280 - 56));
    assert.equal(scrollCalls[scrollCalls.length - 1].y, 0);
  } finally {
    await act(async () => tree.unmount());
  }
});

test('museGoals client parses live schemas and executes list, prompt create, patch, delete, and suggestion decisions', async () => {
  const calls = [];
  const mockGateway = async (_acc, reqPath, method, body) => {
    calls.push({ reqPath, method, body: body ? JSON.parse(body) : null });
    if (reqPath.startsWith('/goals?') || reqPath === '/goals') {
      return {
        status: 200,
        body: JSON.stringify({
          goals: [
            {
              goal_id: 'g1',
              title: '每周练口语',
              summary: '每天 15 分钟旅行英语',
              status: 'active',
              momentum_status: 'on_track',
              emoji: '🗣️',
              sub_goals: [{ goal_id: 'g1-1', title: '完成机场情景对话', status: 'completed' }],
            },
          ],
        }),
      };
    }
    if (reqPath === '/goal_prompt') {
      return {
        status: 200,
        body: JSON.stringify({
          goal: { goal_id: 'g2', title: '早睡早起', status: 'active' },
          updates: [],
          suggestions: [],
        }),
      };
    }
    if (reqPath === '/goals/g1' && method === 'PATCH') {
      return {
        status: 200,
        body: JSON.stringify({
          goal: { goal_id: 'g1', title: '每周练口语', status: 'completed' },
          updates: [],
          suggestions: [],
        }),
      };
    }
    return { status: 200, body: '{}' };
  };

  const goals = await listMuseGoals('acc-1', { status: 'active' }, mockGateway);
  assert.equal(goals.length, 1);
  assert.equal(goals[0].id, 'g1');
  assert.equal(goals[0].subGoals.length, 1);

  const created = await createMuseGoalFromPrompt('acc-1', '每天 11 点前睡', mockGateway);
  assert.equal(created?.goal.id, 'g2');

  const updated = await updateMuseGoal('acc-1', 'g1', { status: 'completed' }, mockGateway);
  assert.equal(updated?.goal.status, 'completed');

  await decideMuseGoalSuggestion('acc-1', 'g1', 'sug-1', 'accepted', mockGateway);
  await deleteMuseGoal('acc-1', 'g1', mockGateway);

  assert.equal(calls.some(c => c.reqPath === '/goals?status=active' && c.method === 'GET'), true);
  assert.equal(calls.some(c => c.reqPath === '/goal_prompt' && c.body?.prompt === '每天 11 点前睡'), true);
  assert.equal(calls.some(c => c.reqPath === '/goals/g1/suggestions/sug-1/decision' && c.body?.decision === 'accepted'), true);
  assert.equal(calls.some(c => c.reqPath === '/goals/g1' && c.method === 'DELETE'), true);

  const detail = parseMuseGoalDetail({
    result: {
      goal: { id: 'g9', title: '阅读计划', status: 'paused' },
      updates: [{ update_id: 'u1', title: '已读完第 3 章' }],
      suggestions: [{ suggestion_id: 's1', status: 'suggested', idea: { title: '设置每日提醒' } }],
    },
  });
  assert.equal(detail?.goal.status, 'paused');
  assert.equal(detail?.suggestions[0].title, '设置每日提醒');
  assert.equal(parseMuseGoalsList({ result: { goals: [{ id: 'x', title: 'T' }] } }).length, 1);
});

test('MuseGoalsPanel renders goals, creates via /goal_prompt, and completes a goal', async () => {
  const origGateway = museNative.gatewayRequest;
  const requests = [];
  museNative.gatewayRequest = async (_acc, reqPath, method, body) => {
    requests.push({ reqPath, method, body });
    if (reqPath === '/goals' && method === 'GET') {
      return {
        status: 200,
        body: JSON.stringify({
          goals: [{ goal_id: 'g-live-1', title: '练口语 30 天', status: 'active', momentum_status: 'on_track' }],
        }),
      };
    }
    if (reqPath === '/goal_prompt') {
      return {
        status: 200,
        body: JSON.stringify({ goal: { goal_id: 'g-live-2', title: '每周跑步 3 次', status: 'active' }, updates: [], suggestions: [] }),
      };
    }
    if (reqPath === '/goals/g-live-1' && method === 'PATCH') {
      return {
        status: 200,
        body: JSON.stringify({ goal: { goal_id: 'g-live-1', title: '练口语 30 天', status: 'completed' }, updates: [], suggestions: [] }),
      };
    }
    return { status: 200, body: '{}' };
  };

  let tree;
  await act(async () => {
    tree = create(
      React.createElement(MuseGoalsPanel, {
        accountId: 'acc-1',
        onSendPrompt: () => {},
      }),
      { createNodeMock: harness.createNodeMock },
    );
  });

  try {
    await act(async () => new Promise(r => setTimeout(r, 20)));
    assert.ok(tree.root.findByProps({ testID: 'muse-goal-card-g-live-1' }));

    const input = tree.root.findByProps({ testID: 'muse-goal-create-input' });
    await act(async () => input.props.onChangeText('每周跑步 3 次'));
    await act(async () => tree.root.findByProps({ testID: 'muse-goal-create-submit' }).props.onPress());
    await act(async () => new Promise(r => setTimeout(r, 15)));
    assert.ok(tree.root.findByProps({ testID: 'muse-goal-card-g-live-2' }));

    await act(async () => tree.root.findByProps({ testID: 'muse-goal-complete-g-live-1' }).props.onPress());
    assert.equal(requests.some(r => r.reqPath === '/goals/g-live-1' && r.method === 'PATCH'), true);
  } finally {
    museNative.gatewayRequest = origGateway;
    await act(async () => tree.unmount());
  }
});

test('museSessions & nativeAccountTargets prioritize primary then pinned sessions and pinMuseSession hits /session/pin with fallback', async () => {
  const parsed = museSessions({
    sessions: [
      { session_id: 's-regular', title: '普通分会话', is_thread: true, pinned: false },
      { session_id: 's-pinned', title: '置顶分会话', is_thread: true, pinned: true },
      { session_id: 's-main', title: '主会话', is_primary: true, is_thread: false },
    ],
  });
  assert.equal(parsed.find(s => s.id === 's-pinned')?.pinned, true);

  const ordered = nativeAccountTargets('muse', {
    accountId: 'acc-1',
    displayName: 'Muse',
    sessions: parsed,
  });
  assert.deepEqual(ordered.map(o => o.id), ['s-main', 's-pinned', 's-regular']);

  const calls = [];
  await pinMuseSession('acc-1', 's-regular', true, async (_acc, reqPath, method, body) => {
    calls.push({ reqPath, method, body: JSON.parse(body) });
    if (reqPath === '/session/pin') return { status: 404, body: '{}' };
    return { status: 200, body: '{}' };
  });
  assert.deepEqual(calls.map(c => c.reqPath), ['/session/pin', '/api/session/pin']);
  assert.equal(calls[0].body.session_id, 's-regular');

  const unpinCalls = [];
  await pinMuseSession('acc-1', 's-pinned', false, async (_acc, reqPath, method, body) => {
    unpinCalls.push({ reqPath, method, body: JSON.parse(body) });
    return { status: 200, body: '{}' };
  });
  assert.equal(unpinCalls[0].reqPath, '/session/unpin');
  assert.equal(unpinCalls[0].body.method, '/api/session/unpin');
});
