const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const React = require('react');
const { act, create } = require('react-test-renderer');
const harness = require('./helpers/native-screen-harness.cjs');
const { readSwiftFile } = require('./swift-module-reader.cjs');

const { museEventArtifacts } = require('../src/museEvents.ts');
const { clearMuseChatMediaMemoryCache, museNative } = require('../src/museNative.ts');
const { loadMuseThreadHistory } = require('../src/providers/museProvider.ts');
const { MuseChatMedia } = require('../src/components/MuseChatMedia.tsx');
const { MuseHtmlWidgetCard, MuseRichCard } = require('../src/components/MuseRichCards.tsx');
const { MuseInlineOptionsCard, MuseDocumentPreviewCard } = require('../src/components/MuseInlineCards.tsx');
const { computeChatScrollBottomState } = require('../src/chatScrollState.ts');

test('museEventArtifacts parses video presentations, markdown video links, and variants.original images', () => {
  const videoArts = museEventArtifacts({
    event_name: 'delta.presentation',
    payload: {
      presentation: {
        presentation_id: 'pres-vid-1',
        message_id: 'msg-vid-1',
        kind: 'video',
        data: {
          videos: [
            {
              path: 'sandbox://workspace/videos/naxi_singing.mp4',
              label: '纳西语歌唱短视频',
              mime: 'video/mp4',
              byte_len: 4210000,
              width: 1280,
              height: 720,
              duration_ms: 10000,
              variants: { original: 'https://cdn.muse.ai/v/naxi_singing.mp4' },
            },
          ],
        },
      },
    },
  });
  assert.equal(videoArts.length, 1);
  assert.equal(videoArts[0].kind, 'video');
  assert.equal(videoArts[0].path, 'workspace/videos/naxi_singing.mp4');
  assert.equal(videoArts[0].durationSec, 10);
  assert.equal(videoArts[0].width, 1280);
  assert.equal(videoArts[0].height, 720);

  const mdVideo = museEventArtifacts({
    event_name: 'message.assistant',
    payload: {
      text: '视频片段：[naxi.mp4](sandbox://workspace/naxi.mp4)',
    },
  });
  assert.equal(mdVideo.some(a => a.kind === 'video' && a.path === 'sandbox://workspace/naxi.mp4'), true);

  const imgVariant = museEventArtifacts({
    event_name: 'delta.presentation',
    payload: {
      presentation: {
        presentation_id: 'pres-img-v1',
        kind: 'image',
        data: {
          images: [
            { label: 'photo.png', variants: { original: 'https://cdn.muse.ai/i/photo.png' } },
          ],
        },
      },
    },
  });
  assert.equal(imgVariant.length, 1);
  assert.equal(imgVariant[0].kind, 'image');
  assert.equal(imgVariant[0].url, 'https://cdn.muse.ai/i/photo.png');
});

test('MuseChatMedia renders MuseChatVideoTile with 0:10 badge and invokes presentVideoPlayer on tap', async () => {
  clearMuseChatMediaMemoryCache();
  const origFetch = museNative.fetchChatMedia;
  const origPresent = museNative.presentVideoPlayer;
  const presented = [];
  museNative.fetchChatMedia = async () => ({
    localUri: 'file:///var/mobile/naxi.mp4',
    posterUri: 'file:///var/mobile/naxi.poster.jpg',
    mimeType: 'video/mp4',
    sizeBytes: 2048000,
    durationSec: 10,
    width: 1280,
    height: 720,
    cached: false,
  });
  museNative.presentVideoPlayer = async (uri) => {
    presented.push(uri);
    return true;
  };

  const artifacts = museEventArtifacts({
    event_name: 'delta.presentation',
    payload: {
      presentation: {
        presentation_id: 'pres-vid-tile',
        kind: 'video',
        data: {
          videos: [{ path: 'sandbox://workspace/naxi.mp4', label: '纳西语短片', duration_ms: 10000 }],
        },
      },
    },
  });

  let tree;
  await act(async () => {
    tree = create(
      React.createElement(MuseChatMedia, {
        accountId: 'acc-vid-1',
        messageId: 'msg-vid-tile',
        artifacts,
        onPreviewImage: () => {},
      }),
      { createNodeMock: harness.createNodeMock },
    );
  });
  try {
    await act(async () => new Promise(r => setTimeout(r, 20)));
    const serialized = JSON.stringify(tree.toJSON());
    assert.ok(serialized.includes('0:10'), 'video tile renders formatted 0:10 duration badge');
    const cardBtn = tree.root.findByProps({ testID: `muse-video-card-${artifacts[0].id}` });
    await act(async () => cardBtn.props.onPress());
    assert.deepEqual(presented, ['file:///var/mobile/naxi.mp4']);
  } finally {
    museNative.fetchChatMedia = origFetch;
    museNative.presentVideoPlayer = origPresent;
    clearMuseChatMediaMemoryCache();
    await act(async () => tree.unmount());
  }
});

test('museEventArtifacts parses HTML, letter Image preview, and all Muse rich presentation types without [object Object]', () => {
  const htmlArts = museEventArtifacts({
    event_name: 'delta.presentation',
    payload: {
      presentation: {
        presentation_id: 'w-html-1',
        kind: 'html',
        data: { name: '交互图表', html: '<div>Chart</div>', fallback_text: '季度数据摘要' },
      },
    },
  });
  assert.equal(htmlArts.length, 1);
  assert.equal(htmlArts[0].kind, 'html');
  assert.equal(htmlArts[0].htmlContent, '<div>Chart</div>');

  const letterArts = museEventArtifacts({
    event_name: 'delta.presentation',
    payload: {
      presentation: {
        presentation_id: 'w-letter-1',
        kind: 'letter',
        data: {
          title: '晨间简报',
          emoji: '☀️',
          body_preview: { type: 'Image', data: { path: 'sandbox://workspace/cover.png' } },
          content: { type: 'briefing', data: { path: 'sandbox://workspace/brief.md' } },
        },
      },
    },
  });
  assert.equal(letterArts.length, 1);
  assert.equal(letterArts[0].posterUrl, 'workspace/cover.png');
  assert.equal(letterArts[0].subtitle, undefined);
  assert.equal(JSON.stringify(letterArts[0]).includes('[object Object]'), false);

  const cases = [
    {
      kind: 'text_with_button',
      data: { header: { title: '需要确认' }, text: '点击下方完成授权', button: { label: '继续', url: 'https://muse.ai/settings' }, secondary_buttons: [{ label: '跳过', value: '跳过' }] },
      expectedCardType: 'text_with_button',
    },
    {
      kind: 'generic_list',
      data: {
        title: '行程建议',
        provider: 'SkySearch',
        items: [
          { type: 'flight', title: 'MU5100', data: { flight_data: { airline: '东航', duration: '2h15m', price: '¥980', flight_link: 'https://example.com/f1' } } },
          { type: 'link', title: '官网', data: { url: 'https://example.com' } },
          { type: 'send_message', title: '选这个', data: { text: '就选 MU5100' } },
          { type: 'generic', title: '租车', data: { car_rental_data: { supplier: 'Avis', car: 'SUV', total_amount: 320, total_currency: 'USD' } } },
          { type: 'generic', title: '理发预约', data: { appointment_data: { category: '美发', location: '市中心', rating: 4.9 } } },
        ],
      },
      expectedCardType: 'generic_list',
    },
    {
      kind: 'local_map',
      data: {
        title: '丽江古城美食',
        typed_data: {
          schema_version: 1,
          elements: [{ kind: 'rich_place', id: 'p1', name: '忠义市场', category: '美食', coordinate: { latitude: 26.868, longitude: 100.233 } }],
        },
      },
      expectedCardType: 'local_map',
    },
    {
      kind: 'maps_app_navigation_link',
      data: {
        typed_data: {
          schema_version: 2,
          kind: 'maps',
          trip: { kind: 'point_to_point', source: { name: '酒店' }, destination: { name: '玉龙雪山', coordinate: { latitude: 27.11, longitude: 100.18 } } },
          maps_app_navigation_link: { title: '前往玉龙雪山', travel_modes: ['driving'] },
        },
      },
      expectedCardType: 'maps_navigation',
    },
    {
      kind: 'shopping_results_v2',
      data: { products: [{ name: '降噪耳机', brand: 'Sony', price: '$299', url: 'https://shop.example/1' }] },
      expectedCardType: 'shopping_results',
    },
    {
      kind: 'shopping_cart',
      data: { retailer_name: 'Whole Foods', subtotal: '$42.50', items: [{ id: 'i1', name: '牛奶', quantity: 2, line_price: '$7.00' }] },
      expectedCardType: 'shopping_cart',
    },
    {
      kind: 'hotel_results',
      data: { title: '丽江酒店', hotels: [{ name: '大研安缦', location: '狮子山', price: '¥3200', rating: 4.9 }] },
      expectedCardType: 'hotel_results',
    },
    {
      kind: 'idea',
      data: { title: '每日新闻播报', summary: '每天早上 8 点推送科技要闻', show_do_it_button: true },
      expectedCardType: 'idea',
    },
    {
      kind: 'navigation',
      data: { title: '定时任务已创建', summary: '每天早上 9:00 执行', cta: { label: '查看任务' }, ui_control: { action: 'open', target: 'scheduled.tasks', params: {} } },
      expectedCardType: 'navigation',
    },
    {
      kind: 'meeting',
      data: { status: 'ended', notes: { summary: ['确认了发布排期'], follow_ups: [] } },
      expectedCardType: 'meeting',
    },
    {
      kind: 'pairing_launcher',
      data: { title: 'Tom 邀请你加入协作空间', button_label: '接受邀请', invitation_url: 'https://muse.ai/invite/abc' },
      expectedCardType: 'pairing_launcher',
    },
    {
      kind: 'space_proposal',
      data: { proposal: { slug: 'lab', name: 'AI 实验室', description: '共享知识库', features: ['每日周报', '文件同步'] } },
      expectedCardType: 'space_proposal',
    },
    {
      kind: 'fallback',
      data: { originWidgetKind: 'custom_widget', markdown: '备用内容摘要' },
      expectedCardType: 'fallback',
    },
    {
      kind: 'fallback',
      data: { originWidgetKind: 'end_call', markdown: '语音通话已结束' },
      expectedCardType: 'call_status',
    },
    {
      kind: 'end_call',
      data: { markdown: '语音通话已结束' },
      expectedCardType: 'call_status',
    },
  ];

  for (let idx = 0; idx < cases.length; idx += 1) {
    const c = cases[idx];
    const arts = museEventArtifacts({
      event_name: 'delta.presentation',
      payload: {
        presentation: {
          presentation_id: `w-case-${idx}`,
          kind: c.kind,
          data: c.data,
        },
      },
    });
    assert.equal(arts.length, 1, `Expected 1 artifact for kind=${c.kind}`);
    assert.equal(arts[0].kind, 'rich_card');
    assert.equal(arts[0].cardType, c.expectedCardType);
  }

  const voiceArts = museEventArtifacts({
    event_name: 'delta.presentation',
    payload: {
      presentation: {
        presentation_id: 'w-voice-1',
        kind: 'voice_options',
        data: { options: [{ voice_id: 'v_warm', name: 'Warm Studio' }] },
      },
    },
  });
  assert.equal(voiceArts.length, 1);
  assert.equal(voiceArts[0].kind, 'option_group');
});

test('MuseHtmlWidgetCard and MuseRichCard render and dispatch interactive callbacks', async () => {
  const htmlArt = museEventArtifacts({
    event_name: 'delta.presentation',
    payload: { presentation: { presentation_id: 'hc-1', kind: 'html', data: { name: '数据看板', html: '<h1>Hi</h1>' } } },
  })[0];
  const mapArt = museEventArtifacts({
    event_name: 'delta.presentation',
    payload: {
      presentation: {
        presentation_id: 'mc-1',
        kind: 'maps_app_navigation_link',
        data: {
          typed_data: {
            schema_version: 2,
            kind: 'maps',
            trip: { kind: 'point_to_point', destination: { name: '天安门', coordinate: { latitude: 39.9087, longitude: 116.3975 } } },
            maps_app_navigation_link: { title: '导航到天安门' },
          },
        },
      },
    },
  })[0];

  const openedHtml = [];
  const openedUrls = [];
  let tree;
  await act(async () => {
    tree = create(
      React.createElement(
        React.Fragment,
        null,
        React.createElement(MuseHtmlWidgetCard, {
          artifact: htmlArt,
          onOpenHtml: (title, html) => openedHtml.push({ title, html }),
        }),
        React.createElement(MuseRichCard, {
          artifact: mapArt,
          onOpenUrl: url => openedUrls.push(url),
          onSendMessage: () => {},
          onOpenHtml: () => {},
        }),
      ),
      { createNodeMock: harness.createNodeMock },
    );
  });
  try {
    await act(async () => tree.root.findByProps({ testID: 'muse-html-card-hc-1' }).props.onPress());
    assert.deepEqual(openedHtml, [{ title: '数据看板', html: '<h1>Hi</h1>' }]);
    await act(async () => tree.root.findByProps({ testID: `muse-rich-action-${mapArt.id}` }).props.onPress());
    assert.ok(openedUrls[0].startsWith('https://maps.apple.com/?daddr=39.9087,116.3975'));
  } finally {
    await act(async () => tree.unmount());
  }
});

test('loadMuseThreadHistory preserves standalone Muse video messages without empty placeholder text', async () => {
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
                    presentation_id: 'pres-vid-hist',
                    kind: 'video',
                    data: {
                      videos: [{ path: 'sandbox://workspace/clip.mp4', label: '纳西语短片', duration_ms: 10000 }],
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
  assert.equal(history?.messages[0].artifacts?.[0].kind, 'video');
});

test('Swift module exposes AVKit video playback and 60MB video fetch limits cleanly', () => {
  const podspec = fs.readFileSync(path.join(__dirname, '..', 'modules', 'hermes-muse', 'HermesMuse.podspec'), 'utf8');
  assert.match(podspec, /'AVKit'/);

  const modSwift = readSwiftFile('hermes-muse', 'HermesMuseModule.swift');
  assert.match(modSwift, /AsyncFunction\("presentVideoPlayer"\)/);

  const opsSwift = readSwiftFile('hermes-muse', 'MuseModuleOperations.swift');
  assert.match(opsSwift, /import AVKit/);
  assert.match(opsSwift, /func presentVideoPlayer\(fileUri: String\) -> Bool/);
  assert.match(opsSwift, /AVAssetImageGenerator/);
  assert.match(opsSwift, /60 \* 1024 \* 1024/);
  assert.equal(/for\s+.+\s+where\s+[^\n]*\bawait\b/.test(opsSwift), false);
});

test('computeChatScrollBottomState prevents false-positive scroll arrow on latest messages and preserves hysteresis', () => {
  const fitViewport = computeChatScrollBottomState(
    { offsetY: 0, contentHeight: 620, layoutHeight: 600 },
    { prevShowScrollDown: true, isProgrammaticScroll: false, isUserDragging: false },
  );
  assert.deepEqual(fitViewport, { nearBottom: true, showScrollDown: false, distanceFromBottom: 0 });

  const duringProgrammaticGrowth = computeChatScrollBottomState(
    { offsetY: 500, contentHeight: 1400, layoutHeight: 600 },
    { prevShowScrollDown: false, isProgrammaticScroll: true, isUserDragging: false },
  );
  assert.equal(duringProgrammaticGrowth.showScrollDown, false);
  assert.equal(duringProgrammaticGrowth.nearBottom, true);

  const userDraggedFarUp = computeChatScrollBottomState(
    { offsetY: 400, contentHeight: 1400, layoutHeight: 600 },
    { prevShowScrollDown: false, isProgrammaticScroll: false, isUserDragging: true },
  );
  assert.equal(userDraggedFarUp.showScrollDown, true);
  assert.equal(userDraggedFarUp.nearBottom, false);

  const hysteresisStayVisible = computeChatScrollBottomState(
    { offsetY: 620, contentHeight: 1400, layoutHeight: 600 },
    { prevShowScrollDown: true, isProgrammaticScroll: false, isUserDragging: false },
  );
  assert.equal(hysteresisStayVisible.showScrollDown, true);
  assert.equal(hysteresisStayVisible.nearBottom, false);

  const settledAtBottom = computeChatScrollBottomState(
    { offsetY: 740, contentHeight: 1400, layoutHeight: 600 },
    { prevShowScrollDown: true, isProgrammaticScroll: false, isUserDragging: false },
  );
  assert.equal(settledAtBottom.showScrollDown, false);
  assert.equal(settledAtBottom.nearBottom, true);

  const chatSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'ChatScreen.tsx'), 'utf8');
  assert.match(chatSrc, /scrollEventThrottle=\{16\}/);
  assert.match(chatSrc, /onScrollBeginDrag=/);
  assert.match(chatSrc, /onScrollEndDrag=/);
  assert.match(chatSrc, /onMomentumScrollEnd=/);
  assert.match(chatSrc, /onLayout=/);
});

test('museEventArtifacts and MuseRichCard/MuseInlineOptionsCard support web parity card families', async () => {
  // 1. Flights card
  const flightArts = museEventArtifacts({
    event_name: 'message.widget',
    payload: {
      widget_id: 'w-flight-1',
      kind: 'flights',
      data: {
        title: '机票方案',
        date: '11月7日',
        travelers: '4位旅客',
        flights: [{
          airline: 'Delta',
          departure_time: '06:00',
          arrival_time: '08:45',
          origin: 'SFO',
          destination: 'JFK',
          duration: '5h45m',
          direct: true,
          total_price: '$320',
          flight_link: 'https://delta.com/book/123',
        }],
      },
    },
  });
  assert.equal(flightArts.length, 1);
  assert.equal(flightArts[0].cardType, 'flights');
  assert.equal(flightArts[0].cardData.flights[0].flightInfo.price, '$320');

  // 2. Link preview card
  const ogArts = museEventArtifacts({
    event_name: 'message.widget',
    payload: {
      widget_id: 'w-og-1',
      kind: 'link_preview',
      data: {
        title: 'Download Muse for Chrome',
        url: 'https://muse.ai/extension',
        domain: 'muse.ai',
        description: 'Official browser extension',
      },
    },
  });
  assert.equal(ogArts.length, 1);
  assert.equal(ogArts[0].cardType, 'link_preview');

  // 3. Schedule card
  const schedArts = museEventArtifacts({
    event_name: 'message.widget',
    payload: {
      widget_id: 'w-sched-1',
      kind: 'schedule',
      data: {
        title: '今日日程',
        range_label: '周二',
        events: [{ title: '团队站会', time: '09:30', location: 'Zoom' }],
      },
    },
  });
  assert.equal(schedArts.length, 1);
  assert.equal(schedArts[0].cardType, 'schedule');

  // 4. Voice options -> circular audition UI
  const voiceArts = museEventArtifacts({
    event_name: 'message.widget',
    payload: {
      widget_id: 'w-voice-1',
      kind: 'voice_options',
      data: {
        options: [
          { label: 'Breeze', value: 'Breeze', voice_id: 'v1' },
          { label: 'Ember', value: 'Ember', voice_id: 'v2' },
          { label: 'Cove', value: 'Cove', voice_id: 'v3' },
        ],
      },
    },
  });
  assert.equal(voiceArts.length, 1);
  assert.equal(voiceArts[0].buttonStyle, 'voice_circles');
  assert.equal(voiceArts[0].options?.[0].voiceId, 'v1');

  // 5. Traveler profile secure action card
  const travArts = museEventArtifacts({
    event_name: 'message.widget',
    payload: {
      widget_id: 'w-trav-1',
      kind: 'internal_link_action_card',
      data: {
        url: 'https://muse.ai/traveler-profile#abc',
        title: '旅客详情',
      },
    },
  });
  assert.equal(travArts.length, 1);
  assert.equal(travArts[0].kind, 'action_card');
  assert.equal(travArts[0].actionType, 'traveler_profile');
  assert.equal(travArts[0].actionLabel, '添加');

  // 6. Render flights, link_preview, schedule, voice_circles, and MD preview card without throwing
  const noop = () => undefined;
  let tree;
  await act(async () => {
    tree = create(
      React.createElement(
        React.Fragment,
        null,
        React.createElement(MuseRichCard, {
          artifact: flightArts[0],
          onOpenUrl: noop,
          onOpenHtml: noop,
          onSendMessage: noop,
        }),
        React.createElement(MuseRichCard, {
          artifact: ogArts[0],
          onOpenUrl: noop,
          onOpenHtml: noop,
          onSendMessage: noop,
        }),
        React.createElement(MuseRichCard, {
          artifact: schedArts[0],
          onOpenUrl: noop,
          onOpenHtml: noop,
          onSendMessage: noop,
        }),
        React.createElement(MuseInlineOptionsCard, {
          artifact: voiceArts[0],
          onSelectOption: noop,
        }),
        React.createElement(MuseDocumentPreviewCard, {
          accountId: '',
          artifact: {
            id: 'doc-md-1',
            name: 'plan.md',
            kind: 'file',
            mime: 'text/markdown',
            previewText: '# 计划\n- [x] 已完成\n| A | B |\n| 1 | 2 |',
          },
          onOpen: noop,
        }),
      ),
    );
  });
  try {
    const renderedTexts = tree.root.findAllByType('Text').flatMap(n => (Array.isArray(n.props.children) ? n.props.children : [n.props.children]));
    const flatText = renderedTexts.filter(x => typeof x === 'string').join(' | ');
    assert.ok(flatText.includes('Delta') && flatText.includes('$320'));
    assert.ok(flatText.includes('Download Muse for Chrome'));
    assert.ok(flatText.includes('团队站会'));
    assert.ok(flatText.includes('Breeze') && (flatText.includes('使用这个语音') || flatText.includes('Use this voice')));
    assert.ok(flatText.includes('plan.md'));
  } finally {
    await act(async () => tree.unmount());
  }

  // 7. Muse Web parity visual overhaul checks (generic_list, local_map, browser_task, MuseActionCard, embedded dashed options)
  const { MuseActionCard } = require('../src/components/MuseInlineCards.tsx');
  const listArts = museEventArtifacts({
    event_name: 'message.widget',
    payload: {
      widget_id: 'w-list-1',
      kind: 'generic_list',
      data: {
        title: '推荐列表',
        items: [
          { title: '打开官网', subtitle: '外部网页', url: 'https://example.com' },
          { title: '快捷回复', subtitle: '点击发一句话', send_text: '你好' },
        ],
      },
    },
  });
  const mapArts = museEventArtifacts({
    event_name: 'message.widget',
    payload: {
      widget_id: 'w-map-imm-1',
      kind: 'local_map',
      data: {
        title: '深圳示例标记',
        latitude: 22.5431,
        longitude: 114.0579,
      },
    },
  });
  const browserArts = museEventArtifacts({
    event_name: 'message.widget',
    payload: {
      widget_id: 'w-br-1',
      kind: 'browser_task',
      data: { status: 'completed', title: 'example.com' },
    },
  });
  let parityTree;
  await act(async () => {
    parityTree = create(
      React.createElement(
        React.Fragment,
        null,
        React.createElement(MuseRichCard, {
          artifact: listArts[0],
          onOpenUrl: noop,
          onOpenHtml: noop,
          onSendMessage: noop,
        }),
        React.createElement(MuseRichCard, {
          artifact: mapArts[0],
          onOpenUrl: noop,
          onOpenHtml: noop,
          onSendMessage: noop,
        }),
        browserArts[0]
          ? React.createElement(MuseRichCard, {
              artifact: browserArts[0],
              onOpenUrl: noop,
              onOpenHtml: noop,
              onSendMessage: noop,
            })
          : null,
        React.createElement(MuseActionCard, {
          artifact: travArts[0],
          onPress: noop,
        }),
      ),
    );
  });
  try {
    const pTexts = parityTree.root.findAllByType('Text').flatMap(n => (Array.isArray(n.props.children) ? n.props.children : [n.props.children]));
    const pFlat = pTexts.filter(x => typeof x === 'string').join(' | ');
    assert.ok(pFlat.includes('推荐列表') && pFlat.includes('打开官网') && pFlat.includes('快捷回复'));
    assert.ok(!pTexts.some(x => x === '列表' || x === 'List'), 'generic_list should not render cluttered [列表] badge');
    assert.ok(parityTree.root.findByProps({ testID: `muse-rich-action-${mapArts[0].id}` }));
    assert.ok(parityTree.root.findByProps({ testID: `muse-action-card-${travArts[0].widgetId}` }));
  } finally {
    await act(async () => parityTree.unmount());
  }

  const chatSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'ChatScreen.tsx'), 'utf8');
  assert.match(chatSrc, /embedOptionsInBubble/);
  assert.match(chatSrc, /inlineBubbleOptions\.map\(art => renderOptionGroupCard\(art, true\)\)/);
  assert.match(chatSrc, /standaloneOptionCards/);
  const richSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'MuseRichCards.tsx'), 'utf8');
  assert.match(richSrc, /t\('浏览器'\)/);
  assert.doesNotMatch(richSrc, /styles\.browserBrand\}>Browser</);

  // 8. No-image external_link website card (e.g. kkapi.work) stays a compact monogram link_preview card — never an action_card with "连接"
  const plainExtArts = museEventArtifacts({
    event_name: 'message.widget',
    payload: {
      widget_id: 'w-ext-kkapi',
      kind: 'external_link',
      data: {
        title: 'kkapi.work',
        url: 'https://kkapi.work',
      },
    },
  });
  assert.equal(plainExtArts.length, 1);
  assert.equal(plainExtArts[0].kind, 'rich_card');
  assert.equal(plainExtArts[0].cardType, 'link_preview');
  const openedExtUrls = [];
  let extTree;
  await act(async () => {
    extTree = create(
      React.createElement(MuseRichCard, {
        artifact: plainExtArts[0],
        onOpenUrl: url => openedExtUrls.push(url),
        onOpenHtml: noop,
        onSendMessage: noop,
      }),
    );
  });
  try {
    const extTexts = extTree.root.findAllByType('Text').flatMap(n => (Array.isArray(n.props.children) ? n.props.children : [n.props.children]));
    assert.ok(extTexts.includes('KK'), 'renders 2-letter domain monogram');
    assert.ok(extTexts.includes('kkapi.work'), 'renders domain/title');
    assert.ok(!extTexts.some(x => x === '连接' || x === '立即连接'), 'must not render connect button on plain website links');
    await act(async () => extTree.root.findByProps({ testID: `muse-rich-card-${plainExtArts[0].id}` }).props.onPress());
    assert.deepEqual(openedExtUrls, ['https://kkapi.work']);
  } finally {
    await act(async () => extTree.unmount());
  }
});

