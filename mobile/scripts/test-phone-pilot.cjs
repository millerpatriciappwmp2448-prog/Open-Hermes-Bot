const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

require('./helpers/native-screen-harness.cjs');

const {
  buildPhonePilotStepPrompt,
  classifySensitivePilotAction,
  formatPilotActionLabel,
  parseMusePilotAction,
  resolveAppTarget,
  sanitizePhonePilotConfig,
} = require('../src/phonePilot.ts');
const {
  clearPhonePilotSessionCache,
  runPhonePilotTask,
} = require('../src/phonePilotRunner.ts');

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
  const cfg = sanitizePhonePilotConfig({ engineMode: 'trollvnc', maxSteps: 8, stepDelayMs: 400 });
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
    config: sanitizePhonePilotConfig({ engineMode: 'auto', maxSteps: 5, requireConfirmSensitive: true }),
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
