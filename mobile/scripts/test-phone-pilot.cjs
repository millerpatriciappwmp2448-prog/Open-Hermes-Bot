const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

require('./helpers/native-screen-harness.cjs');

const {
  buildPhonePilotStepPrompt,
  classifySensitivePilotAction,
  formatPilotActionLabel,
  isPhonePilotInternalPromptText,
  isPhonePilotInternalReplyText,
  isPhonePilotSessionId,
  matchOcrElement,
  parseMusePilotAction,
  resolveAppTarget,
  sanitizePhonePilotConfig,
} = require('../src/phonePilot.ts');
const {
  clearPhonePilotSessionCache,
  runPhonePilotTask,
} = require('../src/phonePilotRunner.ts');
const { createMuseAccountSession } = require('../src/museNative.ts');
const { loadMuseThreadHistory } = require('../src/providers/museProvider.ts');

const ROOT = path.resolve(__dirname, '..');

test('HermesPilot native module files follow safe dual-engine Swift contracts', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'modules/hermes-pilot/package.json'), 'utf8'));
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'modules/hermes-pilot/expo-module.config.json'), 'utf8'));
  const podspec = fs.readFileSync(path.join(ROOT, 'modules/hermes-pilot/HermesPilot.podspec'), 'utf8');
  const modSwift = fs.readFileSync(path.join(ROOT, 'modules/hermes-pilot/Sources/HermesPilotModule.swift'), 'utf8');
  const vncSwift = fs.readFileSync(path.join(ROOT, 'modules/hermes-pilot/Sources/TrollVncClient.swift'), 'utf8');
  const nativeSwift = fs.readFileSync(path.join(ROOT, 'modules/hermes-pilot/Sources/NativeTouchCaptureEngine.swift'), 'utf8');
  const bgSwift = fs.readFileSync(path.join(ROOT, 'modules/hermes-pilot/Sources/PhonePilotBackgroundKeeper.swift'), 'utf8');

  assert.equal(pkg.name, '@hermes-bot/hermes-pilot');
  assert.deepEqual(cfg.apple.modules, ['HermesPilotModule']);
  assert.match(podspec, /s\.name\s*=\s*'HermesPilot'/);
  assert.match(podspec, /CoreVideo/);

  for (const [name, src] of [
    ['HermesPilotModule.swift', modSwift],
    ['TrollVncClient.swift', vncSwift],
    ['NativeTouchCaptureEngine.swift', nativeSwift],
    ['PhonePilotBackgroundKeeper.swift', bgSwift],
  ]) {
    assert.equal(/\btry!/.test(src), false, `${name} must not use try!`);
  }

  assert.match(modSwift, /Name\("HermesPilot"\)/);
  assert.match(modSwift, /AsyncFunction\("probeEngines"\)\s*\{\s*\(rawConfig:\s*\[String:\s*Any\]\)\s*->\s*\[String:\s*Any\]\s+in/);
  assert.match(modSwift, /AsyncFunction\("captureScreen"\)\s*\{\s*\(rawConfig:\s*\[String:\s*Any\]\)\s*->\s*\[String:\s*Any\]\s+in/);
  assert.match(modSwift, /AsyncFunction\("executeAction"\)\s*\{\s*\(rawConfig:\s*\[String:\s*Any\],\s*action:\s*\[String:\s*Any\]\)\s*->\s*\[String:\s*Any\]\s+in/);
  assert.match(modSwift, /AsyncFunction\("startBackgroundKeepAlive"\)\s*\{\s*\(\s*\)\s*async\s*->\s*Bool\s+in/);
  assert.match(modSwift, /AsyncFunction\("stopBackgroundKeepAlive"\)\s*\{\s*\(\s*\)\s*async\s*->\s*Bool\s+in/);
  assert.match(modSwift, /AsyncFunction\("notifyPilotEvent"\)\s*\{\s*\([^)]*\)\s*async\s*->\s*Bool\s+in/);

  assert.match(vncSwift, /import CommonCrypto/);
  assert.match(vncSwift, /CCCryptorStatus\(kCCSuccess\)/);
  assert.match(vncSwift, /kCCAlgorithmDES/);
  assert.match(vncSwift, /SO_NOSIGPIPE/);
  assert.match(vncSwift, /RFB 003\.008/);
  assert.match(vncSwift, /jpegData\(compressionQuality:/);
  assert.match(vncSwift, /final class TrollVncClient[\s\S]*static func encodeBgraJpeg[\s\S]*private final class VncSession/);

  assert.match(nativeSwift, /CVPixelBufferCreate/);
  assert.match(nativeSwift, /CVPixelBufferGetIOSurface/);
  assert.equal(/IOSurfaceCreate/.test(nativeSwift), false, 'NativeTouchCaptureEngine must use CoreVideo CVPixelBuffer instead of raw IOSurfaceCreate');
  assert.match(nativeSwift, /dlopen\("\/System\/Library\/Frameworks\/QuartzCore\.framework\/QuartzCore"/);
  assert.match(nativeSwift, /dlsym\([^,]+,\s*"CARenderServerRenderDisplay"\)/);
  assert.match(nativeSwift, /dlsym\([^,]+,\s*"IOHIDEventSystemClientDispatchEvent"\)/);
  assert.match(nativeSwift, /NSClassFromString\("LSApplicationWorkspace"\)/);
  const cConvLines = nativeSwift.split(/\r?\n/).filter(l => /@convention\(c\)/.test(l));
  assert.ok(cConvLines.length >= 4);
  for (const line of cConvLines) {
    assert.equal(/\b(CFTypeRef|CFString|CFAllocator|IOSurfaceRef|NSString|AnyObject|Bool|ObjCBool)\b/.test(line), false, `@convention(c) must only use C-ABI types: ${line}`);
  }

  assert.match(bgSwift, /session\.category != \.playAndRecord/);
});

test('TrollStore IPA build adds safe Phone Pilot entitlements without breaking container or banned keys', () => {
  const script = fs.readFileSync(path.join(ROOT, 'scripts/build-trollstore-ipa.sh'), 'utf8');
  for (const required of [
    'application-identifier',
    'com.apple.developer.team-identifier',
    'com.apple.developer.usernotifications.communication',
    'keychain-access-groups',
    'com.apple.QuartzCore.global-capture',
    'com.apple.QuartzCore.secure-capture',
    'com.apple.private.hid.client.event-dispatch',
    'com.apple.private.hid.client.event-dispatch.internal',
    'com.apple.frontboard.launchapplications',
    'com.apple.springboard.opensensitiveurl',
  ]) {
    assert.match(script, new RegExp(required.replace(/\./g, '\\.')), `Missing entitlement ${required}`);
  }
  for (const forbidden of [
    'platform-application',
    'com.apple.private.security.no-sandbox',
    'com.apple.private.security.no-container',
    'com.apple.private.cs.debugger',
    'dynamic-codesigning',
    'com.apple.private.skip-library-validation',
  ]) {
    assert.equal(script.includes(forbidden), false, `Forbidden entitlement ${forbidden} must not be added`);
  }
});

test('Navigation, UI entry points, and file size budgets remain intact', () => {
  const navSrc = fs.readFileSync(path.join(ROOT, 'src/nav.ts'), 'utf8');
  const appSrc = fs.readFileSync(path.join(ROOT, 'App.tsx'), 'utf8');
  const settingsSrc = fs.readFileSync(path.join(ROOT, 'src/screens/SettingsScreen.tsx'), 'utf8');
  const sheetSrc = fs.readFileSync(path.join(ROOT, 'src/components/MuseWorkspaceSheet.tsx'), 'utf8');
  const chatSrc = fs.readFileSync(path.join(ROOT, 'src/screens/ChatScreen.tsx'), 'utf8');
  const storeLines = fs.readFileSync(path.join(ROOT, 'src/store.tsx'), 'utf8').split(/\r?\n/).length;
  const swiftModLines = fs.readFileSync(path.join(ROOT, 'modules/hermes-muse/Sources/HermesMuseModule.swift'), 'utf8').split(/\r?\n/).length;

  assert.match(navSrc, /PhonePilot:\s*\{/);
  assert.match(appSrc, /name="PhonePilot"/);
  assert.match(appSrc, /PhonePilotOverlay/);
  assert.match(settingsSrc, /navigation\.navigate\('PhonePilot'\)/);
  assert.match(sheetSrc, /onOpenPhonePilot/);
  assert.match(chatSrc, /onOpenPhonePilot=\{\(\) => navigation\.navigate\('PhonePilot'/);
  assert.ok(storeLines < 4200, `store.tsx line count ${storeLines} must stay < 4200`);
  assert.ok(swiftModLines < 1200, `HermesMuseModule.swift line count ${swiftModLines} must stay < 1200`);
});

test('parseMusePilotAction clamps coordinates, handles markdown fences, prose JSON, and aliases', () => {
  const fenced = parseMusePilotAction('```json\n{"thought":"Tap send","action":{"type":"click","x":-40,"y":1450}}\n```');
  assert.equal(fenced.thought, 'Tap send');
  assert.deepEqual(fenced.action, { type: 'tap', x: 0, y: 1000 });

  const prose = parseMusePilotAction('Let me scroll down first.\n{"thought":"Scroll feed","action":{"type":"scroll","direction":"up"}}\nDone.');
  assert.equal(prose.action.type, 'swipe');
  assert.equal(prose.action.x1, 500);
  assert.equal(prose.action.y1, 740);
  assert.equal(prose.action.y2, 260);

  const launch = parseMusePilotAction('{"thought":"Open WeChat","action":{"type":"open","target":"\u5fae\u4fe1"}}');
  assert.deepEqual(launch.action, { type: 'open_app', app: 'com.tencent.xin' });

  const unstructured = parseMusePilotAction('Sorry, I cannot see the button.');
  assert.equal(unstructured.action.type, 'ask_user');
  assert.equal(unstructured.parseWarning, 'unstructured_reply');
});

test('resolveAppTarget and classifySensitivePilotAction protect payments, passwords, and CAPTCHAs', () => {
  assert.equal(resolveAppTarget('\u8bbe\u7f6e'), 'com.apple.Preferences');
  assert.equal(resolveAppTarget('\u5c0f\u7ea2\u4e66'), 'com.xingin.discover');
  assert.equal(resolveAppTarget('Safari'), 'com.apple.mobilesafari');
  assert.equal(resolveAppTarget('com.custom.app'), 'com.custom.app');

  const safeTap = classifySensitivePilotAction({ type: 'tap', x: 300, y: 400 }, 'Tap Settings > General');
  assert.equal(safeTap.sensitive, false);

  const payTap = classifySensitivePilotAction({ type: 'tap', x: 500, y: 880 }, 'Click Confirm Payment now');
  assert.equal(payTap.sensitive, true);
  assert.equal(payTap.isCaptcha, false);

  const captchaTap = classifySensitivePilotAction({ type: 'swipe', x1: 200, y1: 500, x2: 750, y2: 500 }, 'Slide CAPTCHA puzzle');
  assert.equal(captchaTap.sensitive, true);
  assert.equal(captchaTap.isCaptcha, true);

  assert.match(formatPilotActionLabel({ type: 'tap', x: 123, y: 456 }), /123.*456/);
});

test('runPhonePilotTask completes multi-step loop and cleans up keep-alive', async () => {
  clearPhonePilotSessionCache();
  let keepAliveStarts = 0;
  let keepAliveStops = 0;
  let stepIdx = 0;
  const executedActions = [];
  const replies = [
    '{"thought":"Launch Settings","action":{"type":"open_app","app":"settings"}}',
    '{"thought":"Tap Wi-Fi row","action":{"type":"tap","x":450,"y":310}}',
    '{"thought":"Connected to Office-5G","action":{"type":"done","summary":"Connected to Office-5G"}}',
  ];

  const controller = new AbortController();
  const cfg = sanitizePhonePilotConfig({ engineMode: 'trollvnc', maxSteps: 8, stepDelayMs: 400, autoReturnToHermes: false });
  const res = await runPhonePilotTask({
    accountId: 'acc-pilot-1',
    task: 'Check Wi-Fi',
    config: cfg,
    signal: controller.signal,
    deps: {
      createSession: async () => 'pilot-sess-1',
      startKeepAlive: async () => { keepAliveStarts += 1; return true; },
      stopKeepAlive: async () => { keepAliveStops += 1; return true; },
      notifyEvent: async () => true,
      sleep: async () => undefined,
      captureScreen: async () => ({
        ok: true,
        engine: 'trollvnc',
        width: 1179,
        height: 2556,
        imageWidth: 443,
        imageHeight: 960,
        jpegBase64: 'ZmFrZWpwZWc=',
      }),
      executeAction: async (_c, action) => {
        executedActions.push(action);
        return { ok: true, engine: 'trollvnc', detail: 'ok' };
      },
      askMuse: async opts => {
        assert.equal(opts.sessionId, 'pilot-sess-1');
        assert.equal(opts.jpegBase64, 'ZmFrZWpwZWc=');
        const reply = replies[stepIdx] || replies[replies.length - 1];
        stepIdx += 1;
        return reply;
      },
    },
  });

  assert.equal(res.status, 'done');
  assert.equal(res.summary, 'Connected to Office-5G');
  assert.equal(executedActions.length, 2);
  assert.equal(executedActions[0].type, 'open_app');
  assert.equal(executedActions[0].app, 'com.apple.Preferences');
  assert.equal(executedActions[1].type, 'tap');
  assert.equal(keepAliveStarts, 1);
  assert.equal(keepAliveStops, 1);
});

test('runPhonePilotTask pauses on sensitive screen, notifies user, and resumes after manual action', async () => {
  clearPhonePilotSessionCache();
  let askCount = 0;
  let pausedCount = 0;
  let notifyUrgent = 0;
  const executed = [];
  const promptSample = buildPhonePilotStepPrompt({ task: 'Test', step: 1, maxSteps: 5, history: [] });
  assert.match(promptSample, /0 to 1000/);

  const res = await runPhonePilotTask({
    accountId: 'acc-pilot-2',
    task: 'Check order',
    config: sanitizePhonePilotConfig({ engineMode: 'auto', maxSteps: 5, requireConfirmSensitive: true, autoReturnToHermes: false }),
    signal: new AbortController().signal,
    callbacks: {
      waitForUserDecision: async info => {
        pausedCount += 1;
        assert.equal(info.isCaptcha, false);
        return 'resume_after_manual';
      },
    },
    deps: {
      createSession: async () => 'pilot-sess-2',
      startKeepAlive: async () => true,
      stopKeepAlive: async () => true,
      notifyEvent: async (_title, _body, urgent) => {
        if (urgent) notifyUrgent += 1;
        return true;
      },
      sleep: async () => undefined,
      captureScreen: async () => ({
        ok: true,
        engine: 'trollvnc',
        width: 1179,
        height: 2556,
        jpegBase64: 'ZmFrZWpwZWc=',
      }),
      executeAction: async (_c, action) => {
        executed.push(action);
        return { ok: true, engine: 'trollvnc', detail: 'ok' };
      },
      askMuse: async () => {
        askCount += 1;
        if (askCount === 1) {
          return '{"thought":"User needs to enter payment password","action":{"type":"tap","x":500,"y":700}}';
        }
        return '{"thought":"Order confirmed","action":{"type":"done","summary":"Checked order after manual confirm"}}';
      },
    },
  });

  assert.equal(pausedCount, 1);
  assert.equal(notifyUrgent, 1);
  assert.equal(executed.length, 0);
  assert.equal(res.status, 'done');
});

test('runPhonePilotTask honors emergency abort and cleans up keep-alive', async () => {
  clearPhonePilotSessionCache();
  let keepAliveStops = 0;
  const controller = new AbortController();

  const res = await runPhonePilotTask({
    accountId: 'acc-pilot-3',
    task: 'Browse feed',
    config: sanitizePhonePilotConfig({ maxSteps: 5 }),
    signal: controller.signal,
    deps: {
      createSession: async () => 'pilot-sess-3',
      startKeepAlive: async () => true,
      stopKeepAlive: async () => { keepAliveStops += 1; return true; },
      notifyEvent: async () => true,
      sleep: async () => undefined,
      captureScreen: async () => ({ ok: true, engine: 'native', jpegBase64: 'ZmFrZQ==' }),
      executeAction: async () => ({ ok: true, engine: 'native', detail: 'ok' }),
      askMuse: async () => {
        controller.abort();
        throw new Error('aborted');
      },
    },
  });

  assert.equal(res.status, 'stopped');
  assert.equal(keepAliveStops, 1);
});

test('createMuseAccountSession sends POST /session/start with method /api/session/start and persistent uuid', async () => {
  const calls1 = [];
  const sid1 = await createMuseAccountSession('acc-muse-1', async (_acc, pathArg, method, body) => {
    calls1.push({ pathArg, method, body: JSON.parse(body || '{}') });
    return { status: 200, body: JSON.stringify({ ok: true }) };
  });
  assert.equal(calls1.length, 1);
  assert.equal(calls1[0].method, 'POST');
  assert.equal(calls1[0].pathArg, '/session/start');
  assert.equal(calls1[0].body.method, '/api/session/start');
  assert.match(calls1[0].body.session_id, /^[0-9a-f-]{36}$/i);
  assert.deepEqual(calls1[0].body.params, { origin: 'fresh', lifecycle: 'persistent' });
  assert.equal(sid1, calls1[0].body.session_id);

  const sid2 = await createMuseAccountSession('acc-muse-2', async () => ({
    status: 200,
    body: JSON.stringify({ ok: true, session_id: 'server-sid-789' }),
  }));
  assert.equal(sid2, 'server-sid-789');
});

test('runPhonePilotTask with isolateSession never falls back to muse:auto when session creation fails', async () => {
  clearPhonePilotSessionCache();
  let askCount = 0;
  let createCount = 0;
  const res = await runPhonePilotTask({
    accountId: 'acc-pilot-strict',
    task: 'Check screen',
    config: sanitizePhonePilotConfig({ isolateSession: true, maxSteps: 5 }),
    signal: new AbortController().signal,
    deps: {
      createSession: async () => {
        createCount += 1;
        throw new Error('session start failed');
      },
      sleep: async () => undefined,
      captureScreen: async () => ({ ok: true, engine: 'trollvnc', jpegBase64: 'ZmFrZQ==' }),
      executeAction: async () => ({ ok: true, engine: 'trollvnc', detail: 'ok' }),
      askMuse: async () => {
        askCount += 1;
        return '{"action":{"type":"done","summary":"should not run"}}';
      },
    },
  });
  assert.equal(createCount, 2);
  assert.equal(askCount, 0);
  assert.equal(res.status, 'error');
});

test('loadMuseThreadHistory filters Phone Pilot internal turns and extracts inline workspace images cleanly', async () => {
  const internalPrompt = buildPhonePilotStepPrompt({
    task: '打開百度地圖看看周圍最近的可以給港澳通行證加簽注機器的地方',
    step: 3,
    maxSteps: 15,
    screenWidth: 1172,
    screenHeight: 2536,
    history: [],
  }) + '\n\n[image:image/jpeg workspace/user/media_library/image/phone-step-2-789ecfd0.jpg]';
  const internalReply = '{"thought":"画面切回手机操控界面，重新打开百度地图查看搜索。","action":{"type":"open_app","app":"百度地图"}}';

  assert.equal(isPhonePilotInternalPromptText(internalPrompt), true);
  assert.equal(isPhonePilotInternalReplyText(internalReply), true);
  assert.equal(isPhonePilotInternalReplyText('{"thought":"note"}'), false);
  assert.equal(isPhonePilotInternalReplyText('普通中文回复'), false);

  const loaded = await loadMuseThreadHistory(
    {
      museNative: {
        gatewayRequest: async () => ({
          status: 200,
          body: JSON.stringify({
            events: [
              { event: 'message.user', message_id: 'm1', payload: { text: '幫我看看這張圖\n[image:image/jpeg workspace/user/media_library/image/photo.jpg]' } },
              { event: 'message.assistant', message_id: 'm2', payload: { text: '好的，我看到了。' } },
              { event: 'message.user', message_id: 'm3', payload: { text: internalPrompt } },
              { event: 'message.assistant', message_id: 'm4', payload: { text: internalReply } },
            ],
          }),
        }),
      },
      ensureSubscription: async () => 'sub-1',
      reloadBindings: async () => undefined,
    },
    { id: 'bot-m1', provider: 'muse', accountId: 'acc-m1', sessionId: 'sess-main-1', name: 'Muse' },
  );

  assert.equal(loaded.messages.length, 2);
  assert.equal(loaded.messages[0].text, '幫我看看這張圖');
  assert.equal(loaded.messages[0].artifacts?.length, 1);
  assert.equal(loaded.messages[0].artifacts?.[0].kind, 'image');
  assert.equal(loaded.messages[0].artifacts?.[0].path, 'workspace/user/media_library/image/photo.jpg');
  assert.equal(loaded.messages[1].text, '好的，我看到了。');
});

test('resolveAppTarget supports Traditional Chinese app names and store.tsx guards live pilot events', () => {
  assert.equal(resolveAppTarget('百度地圖'), 'com.baidu.map');
  assert.equal(resolveAppTarget('設置'), 'com.apple.Preferences');
  assert.equal(resolveAppTarget('設定'), 'com.apple.Preferences');
  assert.equal(isPhonePilotSessionId('acc-x', 'sess-x'), false);

  const storeSrc = fs.readFileSync(path.join(ROOT, 'src/store.tsx'), 'utf8');
  const storeLines = storeSrc.split(/\r?\n/).length;
  assert.match(storeSrc, /pilot-/);
  assert.match(storeSrc, /isPhonePilotSessionId/);
  assert.match(storeSrc, /isPhonePilotInternalReplyText/);
  assert.ok(storeLines < 4200, `store.tsx line count ${storeLines} must stay < 4200`);

  const bgKeeperSwift = fs.readFileSync(path.join(ROOT, 'modules/hermes-pilot/Sources/PhonePilotBackgroundKeeper.swift'), 'utf8');
  assert.match(bgKeeperSwift, /player\.volume\s*=\s*0\.01/);
  const runnerSrc = fs.readFileSync(path.join(ROOT, 'src/phonePilotRunner.ts'), 'utf8');
  assert.match(runnerSrc, /createLivenessWatchdog\(/);
  assert.match(runnerSrc, /2400/);
  const pilotSrc = fs.readFileSync(path.join(ROOT, 'src/phonePilot.ts'), 'utf8');
  assert.match(pilotSrc, /do NOT repeat open_app again/);
});

test('PhonePilot v2 native Swift Vision OCR, ActionSettle, and PiP bubble follow safe contracts', () => {
  const podspec = fs.readFileSync(path.join(ROOT, 'modules/hermes-pilot/HermesPilot.podspec'), 'utf8');
  const modSwift = fs.readFileSync(path.join(ROOT, 'modules/hermes-pilot/Sources/HermesPilotModule.swift'), 'utf8');
  const visionSwift = fs.readFileSync(path.join(ROOT, 'modules/hermes-pilot/Sources/PhonePilotVisionAnalyzer.swift'), 'utf8');
  const pipSwift = fs.readFileSync(path.join(ROOT, 'modules/hermes-pilot/Sources/PhonePilotPiPBubble.swift'), 'utf8');

  assert.match(podspec, /Vision/);
  assert.match(podspec, /AVKit/);
  assert.match(podspec, /CoreMedia/);

  for (const [name, src] of [
    ['PhonePilotVisionAnalyzer.swift', visionSwift],
    ['PhonePilotPiPBubble.swift', pipSwift],
  ]) {
    assert.equal(/\btry!/.test(src), false, `${name} must not use try!`);
  }

  assert.match(modSwift, /Events\([^)]*"onPilotPiPStopRequested"/);
  assert.match(modSwift, /AsyncFunction\("waitForScreenSettle"\)/);
  assert.match(modSwift, /AsyncFunction\("startFloatingBubble"\)/);
  assert.match(modSwift, /AsyncFunction\("updateFloatingBubble"\)/);
  assert.match(modSwift, /AsyncFunction\("stopFloatingBubble"\)/);
  assert.match(visionSwift, /VNRecognizeTextRequest/);
  assert.match(visionSwift, /func waitForSettle/);
  assert.match(pipSwift, /AVPictureInPictureController/);
  assert.match(pipSwift, /canStartPictureInPictureAutomaticallyFromInline = true/);
  assert.match(pipSwift, /session\.category != \.playAndRecord/);
});

test('tap_text parses, matches OCR alternatives, enforces safety guards, auto-scrolls, and reuses settled frames + PiP bubble', async () => {
  clearPhonePilotSessionCache();

  const parsedTapText = parseMusePilotAction('{"thought":"Open Battery","action":{"type":"tap_text","text":"Battery | 电池"}}');
  assert.deepEqual(parsedTapText.action, { type: 'tap_text', text: 'Battery | 电池', scrollIfMissing: true });
  assert.equal(isPhonePilotInternalReplyText('{"thought":"Open Battery","action":{"type":"tap_text","text":"Battery | 电池"}}'), true);

  const payTapText = classifySensitivePilotAction({ type: 'tap_text', text: '立即支付' }, 'Tap pay button');
  assert.equal(payTapText.sensitive, true);

  const hit = matchOcrElement(
    [
      { text: '通用', x: 300, y: 400 },
      { text: '电池', x: 320, y: 640 },
    ],
    'Battery | 电池',
  );
  assert.equal(hit?.x, 320);
  assert.equal(hit?.y, 640);

  let captureCalls = 0;
  let settleCalls = 0;
  let bubbleStarts = 0;
  let bubbleUpdates = 0;
  let bubbleStops = 0;
  const executed = [];
  const promptsSeen = [];
  let askIdx = 0;

  const res = await runPhonePilotTask({
    accountId: 'acc-pilot-v2',
    task: 'Open Battery screen',
    config: sanitizePhonePilotConfig({
      engineMode: 'trollvnc',
      maxSteps: 6,
      enableOcr: true,
      smartSettle: true,
      floatingPiPBubble: true,
      autoReturnToHermes: false,
    }),
    signal: new AbortController().signal,
    deps: {
      createSession: async () => 'pilot-sess-v2',
      startKeepAlive: async () => true,
      stopKeepAlive: async () => true,
      startFloatingBubble: async () => { bubbleStarts += 1; return true; },
      updateFloatingBubble: async () => { bubbleUpdates += 1; return true; },
      stopFloatingBubble: async () => { bubbleStops += 1; return true; },
      notifyEvent: async () => true,
      sleep: async () => undefined,
      captureScreen: async () => {
        captureCalls += 1;
        if (captureCalls === 1) {
          return {
            ok: true,
            engine: 'trollvnc',
            width: 1179,
            height: 2556,
            jpegBase64: 'ZnJhbWUx',
            frameGrid: 'Z3JpZDE=',
            ocrElements: [{ text: '通用', x: 300, y: 420 }],
          };
        }
        // After auto-scroll probe, "电池" appears on screen.
        return {
          ok: true,
          engine: 'trollvnc',
          width: 1179,
          height: 2556,
          jpegBase64: 'ZnJhbWUy',
          frameGrid: 'Z3JpZDI=',
          ocrElements: [{ text: '电池', x: 340, y: 580 }],
        };
      },
      waitForScreenSettle: async () => {
        settleCalls += 1;
        return {
          ok: true,
          settled: true,
          changed: true,
          elapsedMs: 480,
          probes: 2,
          frame: {
            ok: true,
            engine: 'trollvnc',
            width: 1179,
            height: 2556,
            jpegBase64: 'ZnJhbWUz',
            frameGrid: 'Z3JpZDM=',
            ocrElements: [{ text: '低电量模式', x: 360, y: 310 }],
          },
        };
      },
      executeAction: async (_cfg, action) => {
        executed.push(action);
        return { ok: true, engine: 'trollvnc', detail: 'ok' };
      },
      askMuse: async opts => {
        promptsSeen.push(opts.prompt);
        askIdx += 1;
        if (askIdx === 1) {
          return '{"thought":"Find and tap Battery","action":{"type":"tap_text","text":"Battery | 电池","scrollIfMissing":true}}';
        }
        return '{"thought":"Battery page opened","action":{"type":"done","summary":"Battery screen is open"}}';
      },
    },
  });

  assert.equal(res.status, 'done');
  assert.equal(res.summary, 'Battery screen is open');
  assert.equal(captureCalls, 2, 'Step 2 should reuse the settled frame without a 3rd capture');
  assert.equal(settleCalls, 1);
  assert.equal(executed.length, 2, 'Should auto-scroll once then tap matched OCR coordinates');
  assert.equal(executed[0].type, 'swipe');
  assert.deepEqual(executed[1], { type: 'tap', x: 340, y: 580 });
  assert.match(promptsSeen[0], /On-screen OCR text elements/);
  assert.match(promptsSeen[1], /低电量模式/);
  assert.equal(bubbleStarts, 1);
  assert.ok(bubbleUpdates >= 2);
  assert.equal(bubbleStops, 1);
});

test('autoReturnToHermes returns to Hermes Bot on done and stuckHint fires on repeated unchanged frames', async () => {
  clearPhonePilotSessionCache();
  const executed = [];
  const prompts = [];
  let askIdx = 0;
  const res = await runPhonePilotTask({
    accountId: 'acc-pilot-v3',
    task: 'Resume YouTube and return',
    config: sanitizePhonePilotConfig({ engineMode: 'trollvnc', maxSteps: 6, stepDelayMs: 400 }),
    signal: new AbortController().signal,
    deps: {
      createSession: async () => 'pilot-sess-v3',
      startKeepAlive: async () => true,
      stopKeepAlive: async () => true,
      notifyEvent: async () => true,
      sleep: async () => undefined,
      captureScreen: async () => ({
        ok: true,
        engine: 'trollvnc',
        width: 1179,
        height: 2556,
        jpegBase64: 'ZmFrZQ==',
        frameGrid: 'SAMEGRID',
      }),
      executeAction: async (_cfg, action) => {
        executed.push(action);
        return { ok: true, engine: 'trollvnc', detail: 'ok' };
      },
      askMuse: async opts => {
        prompts.push(opts.prompt);
        askIdx += 1;
        if (askIdx <= 3) return '{"thought":"tap","action":{"type":"tap","x":500,"y":500}}';
        return '{"thought":"finished","action":{"type":"done","summary":"Resumed video"}}';
      },
    },
  });
  assert.equal(res.status, 'done');
  assert.match(prompts[2], /STUCK RECOVERY ALERT/, '3rd unchanged frame must inject stuckHint');
  assert.equal(executed[executed.length - 1].type, 'open_app');
  assert.equal(executed[executed.length - 1].app, 'com.hermesbot.mobile');
});

test('PhonePilot enforces unified persistent permissions and native screen orientation rotation', async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const {
    sanitizePhonePilotConfig,
    checkPilotActionPermission,
  } = require('../src/phonePilot.ts');
  const { runPhonePilotTask } = require('../src/phonePilotRunner.ts');

  const defaults = sanitizePhonePilotConfig({});
  assert.equal(defaults.allowTouch, true);
  assert.equal(defaults.allowTypeText, true);
  assert.equal(defaults.allowOpenApp, true);
  assert.equal(defaults.allowSelfControl, false);
  assert.equal(defaults.requireConfirmSensitive, true);

  const custom = sanitizePhonePilotConfig({
    allowTouch: false,
    allowTypeText: false,
    allowOpenApp: false,
    allowSelfControl: true,
    requireConfirmSensitive: false,
  });
  assert.equal(checkPilotActionPermission({ type: 'tap', x: 500, y: 500 }, custom).allowed, false);
  assert.equal(checkPilotActionPermission({ type: 'type_text', text: 'hi' }, custom).allowed, false);
  assert.equal(checkPilotActionPermission({ type: 'open_app', app: 'com.apple.Preferences' }, custom).allowed, false);
  assert.equal(checkPilotActionPermission({ type: 'press_key', key: 'home' }, custom).allowed, false);
  assert.equal(checkPilotActionPermission({ type: 'press_key', key: 'app_switcher' }, custom).allowed, false);
  assert.equal(checkPilotActionPermission({ type: 'open_app', app: 'com.hermesbot.mobile' }, defaults).allowed, false);
  assert.equal(checkPilotActionPermission({ type: 'open_app', app: 'Hermes Bot' }, defaults).allowed, false);
  assert.equal(checkPilotActionPermission({ type: 'open_app', app: 'com.hermesbot.mobile' }, { ...defaults, allowSelfControl: true }).allowed, true);
  assert.equal(checkPilotActionPermission({ type: 'done', summary: 'ok' }, custom).allowed, true);

  let askIdx = 0;
  let pauseSeen = null;
  const executed = [];
  const res = await runPhonePilotTask({
    accountId: 'acc-perm',
    task: 'Type search text',
    config: sanitizePhonePilotConfig({
      engineMode: 'trollvnc',
      allowTypeText: false,
      smartSettle: false,
      autoReturnToHermes: false,
    }),
    signal: new AbortController().signal,
    callbacks: {
      waitForUserDecision: async pauseInfo => {
        pauseSeen = pauseInfo;
        return 'approve';
      },
    },
    deps: {
      createSession: async () => 'pilot-perm-sess',
      startKeepAlive: async () => true,
      stopKeepAlive: async () => true,
      notifyEvent: async () => true,
      sleep: async () => undefined,
      captureScreen: async () => ({
        ok: true,
        engine: 'trollvnc',
        width: 1179,
        height: 2556,
        jpegBase64: 'ZnJhbWU=',
      }),
      executeAction: async (_cfg, action) => {
        executed.push(action);
        return { ok: true, engine: 'trollvnc', detail: 'ok' };
      },
      askMuse: async () => {
        askIdx += 1;
        if (askIdx === 1) {
          return '{"thought":"Type query","action":{"type":"type_text","text":"hello"}}';
        }
        return '{"thought":"Finished","action":{"type":"done","summary":"Typed"}}';
      },
    },
  });

  assert.equal(res.status, 'done');
  assert.ok(pauseSeen, 'disabled permission must pause with waitForUserDecision');
  assert.equal(executed.length, 1);
  assert.equal(executed[0].type, 'type_text');

  const screenSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'PhonePilotScreen.tsx'), 'utf8');
  assert.match(screenSrc, /phone-pilot-permissions-card/);
  assert.match(screenSrc, /allowTouch/);
  assert.match(screenSrc, /allowTypeText/);
  assert.match(screenSrc, /allowOpenApp/);
  assert.match(screenSrc, /allowSelfControl/);
  assert.equal((screenSrc.match(/pilot\.config\.requireConfirmSensitive/g) || []).length, 2, 'requireConfirmSensitive should only appear once (toggle + callback, no duplicate row)');

  const swiftSrc = fs.readFileSync(path.join(__dirname, '..', 'modules', 'hermes-pilot', 'Sources', 'NativeTouchCaptureEngine.swift'), 'utf8');
  assert.match(swiftSrc, /currentInterfaceOrientation/);
  assert.match(swiftSrc, /rotateBgraBuffer/);
  assert.match(swiftSrc, /mapNormalizedTouchPoint/);
  assert.match(swiftSrc, /"orientation":\s*Self\.orientationLabel/);
});
