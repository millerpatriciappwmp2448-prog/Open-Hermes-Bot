const assert = require('node:assert/strict');
const { test } = require('node:test');
const React = require('react');
const { act, create } = require('react-test-renderer');
const fs = require('node:fs');
const path = require('node:path');
const NodeModule = require('node:module');
const harness = require('./helpers/native-screen-harness.cjs');
const { readSwiftFile } = require('./swift-module-reader.cjs');

function loadIsolatedVoiceModal() {
  const voiceModalPath = require.resolve('../src/components/VoiceCallModal.tsx');
  const museNativePath = require.resolve('../src/museNative.ts');
  const origVoiceCache = require.cache[voiceModalPath];
  const prevLoad = NodeModule._load;
  let listener = null;

  const mockMuseModule = {
    museNative: {
      startOfficialVoiceCall: async () => {},
      stopOfficialVoiceCall: async () => {},
      setOfficialVoiceMuted: async () => {},
      setOfficialVoiceSpeaker: async () => {},
    },
    addMuseOfficialVoiceListener: cb => {
      listener = cb;
      return {
        remove: () => {
          if (listener === cb) listener = null;
        },
      };
    },
  };

  delete require.cache[voiceModalPath];
  NodeModule._load = function patchedLoad(request, parent, isMain) {
    try {
      if (parent && NodeModule._resolveFilename(request, parent) === museNativePath) {
        return mockMuseModule;
      }
    } catch {}
    return prevLoad.call(this, request, parent, isMain);
  };

  let IsolatedVoiceCallModal;
  try {
    ({ VoiceCallModal: IsolatedVoiceCallModal } = require(voiceModalPath));
  } finally {
    NodeModule._load = prevLoad;
    if (origVoiceCache) require.cache[voiceModalPath] = origVoiceCache;
    else delete require.cache[voiceModalPath];
  }

  return {
    VoiceCallModal: IsolatedVoiceCallModal,
    getListener: () => listener,
  };
}

test('Swift audio session & Muse voice engine implement continuous mic recovery, audio levels, and UTF-8 JSON/Thrift captions', () => {
  const audioSrc = readSwiftFile('hermes-core', 'HermesAudioSessionManager.swift');
  const voiceSrc = readSwiftFile('hermes-muse', 'MuseOfficialVoiceEngine.swift');

  assert.match(audioSrc, /private var sessionActivated = false/);
  assert.match(audioSrc, /onRouteChanged: \(@MainActor \(\) -> Void\)\? = nil/);
  assert.match(audioSrc, /onEnterForeground: \(@MainActor \(\) -> Void\)\? = nil/);
  assert.equal(audioSrc.includes('try!'), false);

  assert.match(voiceSrc, /function attemptInPlaceMicRecovery\(pc, reason\)/);
  assert.match(voiceSrc, /sender\.replaceTrack\(freshTrack\)/);
  assert.match(voiceSrc, /type: 'audio_level', inputLevel:/);
  assert.match(voiceSrc, /type: 'mic_status', status: 'recovering'/);
  assert.match(voiceSrc, /type: 'call_healthy'/);
  assert.match(voiceSrc, /checkMicHealthNow:\s*function\(\)/);
  assert.match(voiceSrc, /onResumeFromInterruption:\s*function\(\)/);
  assert.match(voiceSrc, /micStallRecoveries < 4/);
  assert.match(voiceSrc, /0x7b \|\| b === 0x5b/);
  assert.match(voiceSrc, /function hasUnmutedElForTrack\(trackId, excludeEl\)/);
  assert.match(voiceSrc, /a\.__hermesWebCreatedAudio = true/);
  assert.match(voiceSrc, /function scheduleMicHealthCheck\(delayMs\)[\s\S]*?runMicStatsCheck\(p, false\)/);
  assert.match(voiceSrc, /function isNonCaptionTimestampOrId\(txt\)/);
  assert.equal(voiceSrc.includes('extractFirstUtf8String(botCaption || botStruct'), false);
  assert.equal(voiceSrc.includes('restartIce('), false);
  assert.equal(voiceSrc.includes('try!'), false);
});

test('VoiceCallModal handles mic_status/audio_level, mirrors chat-stream captions in official mode, and renders flagship aurora UI', async () => {
  const { VoiceCallModal, getListener } = loadIsolatedVoiceModal();

  const bot = {
    id: 'muse-voice-polish',
    name: 'Muse Aurora',
    shape: 'cercle',
    color: '#2563eb',
    avatarStyle: 'muse-live',
    role: 'Muse',
    session: 'sess-aurora',
    nativeBinding: {
      id: 'muse-voice-polish',
      provider: 'muse',
      accountId: 'acc-aurora',
      agentId: 'sess-aurora',
      sessionId: 'sess-aurora',
      name: 'Muse Aurora',
    },
  };
  const thread = {
    id: 'bot:muse-voice-polish',
    kind: 'bot',
    botId: bot.id,
    name: 'Muse Aurora',
    preview: '',
    time: '',
    threadModel: '',
    sessionId: 'sess-aurora',
    typing: false,
  };
  const preExistingMessages = [
    { id: 'msg-old-1', from: 'user', text: '旧的历史消息' },
    { id: 'msg-old-2', from: bot.id, text: '旧的机器人回复' },
  ];

  const makeEl = msgs =>
    React.createElement(VoiceCallModal, {
      visible: true,
      onClose: () => {},
      onOpenChat: () => {},
      thread,
      bot,
      messages: msgs,
      onSend: () => {},
      onStop: () => {},
    });

  let tree;
  await act(async () => {
    tree = create(makeEl(preExistingMessages), { createNodeMock: harness.createNodeMock });
  });

  try {
    await act(async () => {
      await new Promise(r => setTimeout(r, 40));
    });
    const listener = getListener();
    assert.ok(listener, 'Official voice listener must be registered');

    // Before the official call connects, omit placeholder waveform bars so the stage status pill sits higher near the orb
    assert.equal(tree.root.findAllByProps({ testID: 'voice-waveform' }).length, 0);

    // Connected + mic recovery telemetry
    await act(async () => {
      listener({ type: 'state', state: 'connected' });
      listener({ type: 'audio_level', inputLevel: 0.48, outputLevel: 0 });
      listener({ type: 'mic_status', status: 'recovering', reason: 'frozen_outbound_audio' });
    });
    const recoveringSnapshot = JSON.stringify(tree.toJSON());
    assert.ok(
      recoveringSnapshot.includes('正在重新连接麦克风') || recoveringSnapshot.includes('Reconnecting microphone'),
      'Recovering mic status must surface clear status pill copy',
    );

    await act(async () => {
      listener({ type: 'mic_status', status: 'recovered', reason: 'frozen_outbound_audio' });
      listener({ type: 'audio_level', inputLevel: 0, outputLevel: 0.55 });
    });
    const recoveredSnapshot = JSON.stringify(tree.toJSON());
    assert.ok(
      recoveredSnapshot.includes('麦克风已恢复') || recoveredSnapshot.includes('Microphone restored'),
      'Recovered mic status must surface brief restored pill',
    );

    // Pre-existing baseline messages must NOT leak into caption cards before new turn arrives
    assert.equal(tree.root.findAllByProps({ testID: 'voice-user-caption' }).length, 0);
    assert.equal(tree.root.findAllByProps({ testID: 'voice-assistant-caption' }).length, 0);

    // Synthetic connect markers like "call in" / "[Call in]" must NEVER surface in captions
    await act(async () => {
      listener({ type: 'transcript', role: 'user', text: 'call in', isFinal: true });
      listener({ type: 'transcript', role: 'assistant', text: '[Call in]', isFinal: true });
      tree.update(
        makeEl([
          ...preExistingMessages,
          { id: 'msg-call-in-marker', from: 'user', text: 'Call in' },
        ]),
      );
    });
    assert.equal(tree.root.findAllByProps({ testID: 'voice-user-caption' }).length, 0);
    assert.equal(tree.root.findAllByProps({ testID: 'voice-assistant-caption' }).length, 0);

    // Chat-stream fallback mirrors newly arrived user + assistant turns cleanly when WebRTC omits captions
    const textOf = node => node.findAllByType('Text').map(n => String(n.props.children ?? '')).join(' ');
    await act(async () => {
      tree.update(
        makeEl([
          ...preExistingMessages,
          { id: 'msg-live-u1', from: 'user', text: '今天天气怎么样？' },
        ]),
      );
    });
    const userCaption = tree.root.findByProps({ testID: 'voice-user-caption' });
    assert.ok(textOf(userCaption).includes('今天天气怎么样？'));

    await act(async () => {
      tree.update(
        makeEl([
          ...preExistingMessages,
          { id: 'msg-live-u1', from: 'user', text: '今天天气怎么样？' },
          { id: 'msg-live-a1', from: bot.id, text: '今天晴朗微风，气温 24 度。' },
        ]),
      );
    });
    const assistantCaption = tree.root.findByProps({ testID: 'voice-assistant-caption' });
    assert.ok(textOf(assistantCaption).includes('今天晴朗微风，气温 24 度。'));
    assert.equal(tree.root.findAllByProps({ testID: 'voice-user-quote' }).length, 0, 'User quote must not be mixed onto assistant caption');

    // Visual architecture & contract invariants
    assert.ok(tree.root.findAllByType('RadialGradient').length >= 3, 'Aurora backdrop must include 3 radial glows');
    assert.ok(tree.root.findAllByType('Circle').length >= 2, 'Aurora backdrop must include orbital hairline rings');
    assert.ok(tree.root.findByProps({ testID: 'voice-waveform' }));
    assert.ok(tree.root.findByProps({ testID: 'voice-toggle-speaker' }));
    assert.ok(tree.root.findByProps({ testID: 'voice-hangup-btn' }));

    const voiceSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'VoiceCallModal.tsx'), 'utf8');
    assert.equal(voiceSrc.includes('实时转写'), false);
    assert.equal(voiceSrc.includes('已识别'), false);
    assert.equal(voiceSrc.includes("t('我说')"), false);

    assert.equal(tree.root.findAllByProps({ testID: 'voice-minimized-bar' }).length, 0);
    await act(async () => {
      tree.root.findByProps({ testID: 'voice-minimize-btn' }).props.onPress();
    });
    const minimizedBar = tree.root.findByProps({ testID: 'voice-minimized-bar' });
    const minimizedText = textOf(minimizedBar);
    assert.ok(minimizedText.includes('今天晴朗微风，气温 24 度。'));
    assert.equal(minimizedText.includes(thread.name), false, 'Minimized call bar must not repeat the bot name');
    assert.doesNotMatch(minimizedText, /\b\d{2}:\d{2}\b/, 'Minimized call bar must not repeat the call timer');
    assert.ok(minimizedBar.findByProps({ testID: 'voice-expand-btn' }));
    await act(async () => {
      minimizedBar.findByProps({ testID: 'voice-expand-btn' }).props.onPress();
    });
    assert.equal(tree.root.findAllByProps({ testID: 'voice-minimized-bar' }).length, 0);
  } finally {
    if (tree) await act(async () => tree.unmount());
  }
});

test('Muse/Cue voice engines prevent false DTX stalls, sticky TCP lockout, and premature network-flicker drops', async () => {
  const museVoiceSrc = readSwiftFile('hermes-muse', 'MuseOfficialVoiceEngine.swift');
  const cueVoiceSrc = readSwiftFile('hermes-cue', 'CueOfficialVoiceEngine.swift');
  const { VoiceCallModal, getListener } = loadIsolatedVoiceModal();

  // 1. Fresh call resets autoTcpFallbackActive; TCP redial alternates back to auto UDP/TCP when user didn't pin TCP
  assert.match(museVoiceSrc, /if !isRecovery \{\s*resetAutoTcpFallback\(\)/);
  assert.match(museVoiceSrc, /type: 'transport_fallback', mode: 'auto', reason: 'tcp_retry_alternate'/);
  assert.match(museVoiceSrc, /else if mode == "auto" \{\s*autoTcpFallbackActive = false/);

  // 2. Opus DTX quiet-listening guard uses totalSamplesDuration & lastPhase !== 'speaking'
  assert.match(museVoiceSrc, /report\.totalSamplesDuration/);
  assert.match(museVoiceSrc, /var samplesFrozen = hasMediaSource && prevSamplesDur >= 0 && totalSamplesDur === prevSamplesDur/);
  assert.match(museVoiceSrc, /var dtxPaused = lastPhase === 'speaking' \|\| \(hasMediaSource && !samplesFrozen\)/);

  // 3. Disconnect debounce checks flowing RTP, reconnect button scanning, watchdog, and seamless hot recovery
  assert.match(museVoiceSrc, /function isMediaFlowingRecently\(pc, callback\)/);
  assert.match(museVoiceSrc, /3600\);/);
  assert.match(museVoiceSrc, /scheduleDisconnectHandling\(pc, 'stale_webkit_state'\)/);
  assert.match(museVoiceSrc, /重新连接\|重连\|重新呼叫/);
  assert.match(museVoiceSrc, /private var reconnectWatchdogTimer: Task<Void, Never>\?/);
  assert.match(museVoiceSrc, /private var inPageRecoveryRestarts = 0/);
  assert.match(museVoiceSrc, /stopInternal\(deactivateAudio: false\)/);

  // 4. Cue debounce upgraded to 3200ms without breaking reconnectingTimer / 10s grace contracts
  assert.match(cueVoiceSrc, /3200\);/);

  // 5. VoiceCallModal skips burning auto-reconnect retries on auth_required while retrying transient drops
  const bot = {
    id: 'muse-auth-stop',
    name: 'Muse Auth',
    shape: 'cercle',
    color: '#2563eb',
    role: 'Muse',
    session: 'sess-auth',
    nativeBinding: { id: 'muse-auth-stop', provider: 'muse', accountId: 'acc-auth', sessionId: 'sess-auth', name: 'Muse Auth' },
  };
  const thread = {
    id: 'bot:muse-auth-stop',
    kind: 'bot',
    botId: bot.id,
    name: 'Muse Auth',
    preview: '',
    time: '',
    threadModel: '',
    sessionId: 'sess-auth',
    typing: false,
  };
  let tree;
  await act(async () => {
    tree = create(React.createElement(VoiceCallModal, {
      visible: true,
      onClose: () => {},
      thread,
      bot,
      messages: [],
      onSend: () => {},
      onStop: () => {},
    }), { createNodeMock: harness.createNodeMock });
  });
  try {
    await act(async () => { await new Promise(r => setTimeout(r, 30)); });
    const listener = getListener();
    assert.ok(listener);
    await act(async () => {
      listener({ type: 'error', code: 'auth_required', message: 'Muse 登录态已失效，请重新登录。' });
    });
    assert.ok(tree.root.findByProps({ testID: 'voice-retry-btn' }), 'Terminal auth_required should surface error card immediately without auto-reconnect loop');
  } finally {
    if (tree) await act(async () => tree.unmount());
  }
});

test('VoiceCallModal UI polish: MicOffIcon, square orbital rings, compact assistant caption, and muted hint pill', async () => {
  const iconsModule = require('../src/components/Icons.tsx');
  assert.equal(typeof iconsModule.MicOffIcon, 'function', 'Icons.tsx must export MicOffIcon');

  const voiceSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'VoiceCallModal.tsx'), 'utf8');
  const bgSvgMatch = /<Svg[\s\S]*?preserveAspectRatio="none"[\s\S]*?<\/Svg>/.exec(voiceSrc);
  assert.ok(bgSvgMatch, 'Aurora background Svg should exist');
  assert.equal(bgSvgMatch[0].includes('<Circle'), false, 'Stretched preserveAspectRatio="none" aurora Svg must not contain <Circle>');

  const squareOrbSvgMatch = /<Svg[\s\S]*?viewBox="0 0 320 320"[\s\S]*?<\/Svg>/.exec(voiceSrc);
  assert.ok(squareOrbSvgMatch, 'Square 320x320 orbital ring Svg should exist');
  assert.match(squareOrbSvgMatch[0], /<Circle/, 'Orbital hairline <Circle> rings must live in the square Svg');

  assert.match(
    voiceSrc,
    /testID="voice-assistant-caption"[\s\S]*?<ScrollView/,
    'assistant caption must render without a repeated bot-name header',
  );
  assert.doesNotMatch(voiceSrc, /assistantCaptionHeader|captionSpeakerDotBlue|captionSpeakerTag/);

  const { VoiceCallModal, getListener } = loadIsolatedVoiceModal();
  const bot = {
    id: 'muse-ui-polish-mute',
    name: 'Muse Polish',
    shape: 'cercle',
    color: '#2563eb',
    avatarStyle: 'muse-live',
    role: 'Muse',
    session: 'sess-polish-mute',
    nativeBinding: { id: 'muse-ui-polish-mute', provider: 'muse', accountId: 'acc-polish', sessionId: 'sess-polish-mute', name: 'Muse Polish' },
  };
  const thread = {
    id: 'bot:muse-ui-polish-mute',
    kind: 'bot',
    botId: bot.id,
    name: 'Muse Polish',
    preview: '',
    time: '',
    threadModel: '',
    sessionId: 'sess-polish-mute',
    typing: false,
  };
  let tree;
  await act(async () => {
    tree = create(React.createElement(VoiceCallModal, {
      visible: true,
      onClose: () => {},
      onOpenChat: () => {},
      thread,
      bot,
      messages: [],
      onSend: () => {},
      onStop: () => {},
    }), { createNodeMock: harness.createNodeMock });
  });
  try {
    await act(async () => { await new Promise(r => setTimeout(r, 30)); });
    const listener = getListener();
    assert.ok(listener);
    await act(async () => {
      listener({ type: 'state', state: 'connected' });
    });

    const muteBtnBefore = tree.root.findByProps({ testID: 'voice-mute-btn' });
    assert.equal(muteBtnBefore.findAllByType('MicIcon').length + muteBtnBefore.findAllByType('Rect').length > 0, true);
    assert.equal(tree.root.findAllByProps({ testID: 'voice-muted-hint' }).length, 0);

    await act(async () => {
      muteBtnBefore.props.onPress();
    });

    const muteBtnAfter = tree.root.findByProps({ testID: 'voice-mute-btn' });
    assert.ok(muteBtnAfter.findAllByType('Path').length >= 6, 'Muted button should render MicOffIcon paths');
    assert.ok(tree.root.findByProps({ testID: 'voice-muted-hint' }), 'Idle muted official call should display voice-muted-hint');

    // Pure timer strings or "<Bot> <MM:SS>" chrome from WebRTC DOM/Thrift must never populate captions
    await act(async () => {
      listener({ type: 'transcript', role: 'assistant', text: '00:18' });
      listener({ type: 'transcript', role: 'assistant', text: 'Muse Polish 00:18' });
    });
    assert.equal(tree.root.findAllByProps({ testID: 'voice-assistant-caption' }).length, 0);

    await act(async () => {
      listener({ type: 'transcript', role: 'assistant', text: '你好，现在声音清晰吗？' });
    });
    assert.equal(tree.root.findAllByProps({ testID: 'voice-assistant-caption' }).length, 1);
  } finally {
    if (tree) await act(async () => tree.unmount());
  }
});
