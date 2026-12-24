const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

function extractAndCompile(source, snippet, exportExpr) {
  const transpiled = ts.transpileModule(`${snippet}\nmodule.exports = ${exportExpr};`, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  }).outputText;
  const mod = { exports: {} };
  vm.runInNewContext(`(function(module, exports){${transpiled}\n})`, {
    RegExp, String, Boolean, Object, Array,
  })(mod, mod.exports);
  return mod.exports;
}

function run() {
  const root = path.resolve(__dirname, '..');

  // 1. Strict HTML web-app filter (no mp3, mp4, images, pdf, or random http urls)
  const museNativeSrc = fs.readFileSync(path.join(root, 'src/museNative.ts'), 'utf8');
  const fnMatch = museNativeSrc.match(/export function isMuseHtmlWebApp[\s\S]*?\n\}/);
  assert.ok(fnMatch, 'isMuseHtmlWebApp must exist in museNative.ts');
  const isMuseHtmlWebApp = extractAndCompile(museNativeSrc, fnMatch[0], 'isMuseHtmlWebApp');

  // Must REJECT non-HTML media/files even when named "space" or inside workspace/spaces or having http URL
  const rejectCases = [
    { name: 'podcast.mp3', path: 'workspace/spaces/podcast.mp3', isDir: false, kind: 'file', url: 'https://muse.ai/files/podcast.mp3' },
    { name: 'space_theme.mp3', path: 'workspace/artifacts/space_theme.mp3', isDir: false, kind: 'artifact', mimeType: 'audio/mpeg' },
    { name: 'clip.mp4', path: 'workspace/spaces/clip.mp4', isDir: false, kind: 'artifact' },
    { name: 'cover.png', path: 'workspace/spaces/cover.png', isDir: false, kind: 'image' },
    { name: 'diagram.svg', path: 'workspace/artifacts/diagram.svg', isDir: false, kind: 'artifact' },
    { name: 'report.pdf', path: 'workspace/spaces/report.pdf', isDir: false, kind: 'artifact', url: 'https://muse.ai/report.pdf' },
    { name: 'notes.md', path: 'workspace/spaces/notes.md', isDir: false, kind: 'file' },
    { name: 'meta.json', path: 'workspace/spaces/meta.json', isDir: false, kind: 'file' },
    { name: 'index.html', path: 'workspace/spaces/index.html', isDir: true, kind: 'dir' },
    { name: 'track.m4a', path: 'workspace/artifacts/track.m4a', isDir: false, kind: 'artifact', mimeType: 'text/html' },
    { name: 'external-link', path: 'workspace/artifacts/external-link', isDir: false, kind: 'artifact', url: 'https://example.com/page' },
  ];
  for (const row of rejectCases) {
    assert.equal(isMuseHtmlWebApp(row), false, `Should reject ${row.path}`);
  }

  // Must ACCEPT real HTML web apps
  const acceptCases = [
    { name: 'index.html', path: 'workspace/spaces/todo/index.html', isDir: false, kind: 'artifact' },
    { name: 'dashboard.htm', path: 'workspace/artifacts/dashboard.htm', isDir: false, kind: 'file' },
    { name: 'app.html?v=2', path: 'workspace/artifacts/app.html?v=2', isDir: false, kind: 'artifact' },
    { name: 'mini-app', path: 'workspace/artifacts/mini-app', isDir: false, kind: 'artifact', mimeType: 'text/html; charset=utf-8' },
  ];
  for (const row of acceptCases) {
    assert.equal(isMuseHtmlWebApp(row), true, `Should accept ${row.path}`);
  }

  // 2. MuseSpacesHubScreen uses lightweight APIs + strict chat filter + SWR cache + incremental flush
  const hubSrc = fs.readFileSync(path.join(root, 'src/screens/MuseSpacesHubScreen.tsx'), 'utf8');
  assert.doesNotMatch(hubSrc, /fetchMuseWorkspaceOverview/);
  assert.match(hubSrc, /listMuseSpaces\(acc\.accountId\)/);
  assert.match(hubSrc, /listMuseWebArtifacts\(acc\.accountId\)/);
  assert.match(hubSrc, /SPACES_CACHE_KEY/);
  assert.match(hubSrc, /memorySpacesCache/);
  assert.match(hubSrc, /readSpacesCache\(/);
  assert.match(hubSrc, /writeSpacesCache\(/);
  assert.match(hubSrc, /CONCURRENCY = Math\.min\(2, (?:museA|a)ccounts\.length\)/);
  assert.match(hubSrc, /mountedRef\.current/);
  assert.match(hubSrc, /if \(!entry\.isDir && !isWebOrSpaceArtifact\(entry\)\) continue;/);
  assert.doesNotMatch(hubSrc, /html_preview/);
  assert.match(hubSrc, /art\?\.cardType === 'space_proposal'/);
  assert.match(hubSrc, /art\?\.cardType === 'space_build_completed'/);
  assert.match(hubSrc, /fetchMuseSpaceHtml\(/);

  // 3. listMuseWebArtifacts skips media preset
  const webArtSection = museNativeSrc.match(/export async function listMuseWebArtifacts[\s\S]*?\n\}/);
  assert.ok(webArtSection, 'listMuseWebArtifacts must exist');
  assert.doesNotMatch(webArtSection[0], /preset:\s*'media'/);
  assert.match(webArtSection[0], /isMuseHtmlWebApp\(item\)/);

  // 4. iOS crash hardening: background guards & CADisplayLink weak proxy
  const metalSrc = fs.readFileSync(path.join(root, 'modules/hermes-core/Sources/HermesNebulaMetalView.swift'), 'utf8');
  assert.match(metalSrc, /didEnterBackgroundNotification/);
  assert.match(metalSrc, /willResignActiveNotification/);
  assert.match(metalSrc, /applicationState != \.background/);
  assert.match(metalSrc, /removeObserver\(obs\)/);

  const fwSrc = fs.readFileSync(path.join(root, 'modules/hermes-core/Sources/HermesFireworksView.swift'), 'utf8');
  assert.match(fwSrc, /final class DisplayLinkProxy/);
  assert.match(fwSrc, /weak var target: HermesFireworksView\?/);
  assert.match(fwSrc, /didEnterBackgroundNotification/);
  assert.match(fwSrc, /invalidateDisplayLink\(\)/);
  assert.doesNotMatch(fwSrc, /CADisplayLink\(target:\s*self/);

  const avatarSrc = fs.readFileSync(path.join(root, 'modules/hermes-muse/Sources/MuseAvatarVideoView.swift'), 'utf8');
  assert.match(avatarSrc, /didReceiveMemoryWarningNotification/);
  assert.match(avatarSrc, /willResignActiveNotification/);
  assert.match(avatarSrc, /byteCount <= 32 \* 1024 \* 1024/);

  const museModSrc = fs.readFileSync(path.join(root, 'modules/hermes-muse/Sources/HermesMuseModule.swift'), 'utf8');
  assert.match(museModSrc, /previous\.finish\(false\)/);
  assert.match(museModSrc, /root\.viewIfLoaded\?\.window != nil/);

  // 5. PhonePilot YouTube/media recovery, return-to-Hermes scheme, and unstructured reply auto-retry
  const pilotSrc = fs.readFileSync(path.join(root, 'src/phonePilot.ts'), 'utf8');
  assert.match(pilotSrc, /com\.hermesbot\.mobile/);
  assert.match(pilotSrc, /swipe DOWN/i);
  const pilotRunnerSrc = fs.readFileSync(path.join(root, 'src/phonePilotRunner.ts'), 'utf8');
  assert.match(pilotRunnerSrc, /parseWarning === 'unstructured_reply'/);
  const nativeTouchSrc = fs.readFileSync(path.join(root, 'modules/hermes-pilot/Sources/NativeTouchCaptureEngine.swift'), 'utf8');
  assert.match(nativeTouchSrc, /"com\.google\.ios\.youtube":\s*"youtube:\/\/"/);
  assert.match(nativeTouchSrc, /"com\.hermesbot\.mobile":\s*"hermesbot:\/\/"/);

  // 6. Muse gateway heartbeat /api/ping zombie recovery + PhonePilot channel-drop retry + Workspace clean artifacts
  assert.match(pilotRunnerSrc, /isTransientChannelError/);
  const gwTransportSrc = fs.readFileSync(path.join(root, 'modules/hermes-muse/Sources/MuseGatewayTransport.swift'), 'utf8');
  assert.match(gwTransportSrc, /requiredFailures = hasInFlightActivity\(\) \? 3 : 2/);
  const museOpsSrc = fs.readFileSync(path.join(root, 'modules/hermes-muse/Sources/MuseModuleOperations.swift'), 'utf8');
  assert.match(museOpsSrc, /let isPingProbe = path == "\/api\/ping"/);
  const wsSheetSrc = fs.readFileSync(path.join(root, 'src/components/MuseWorkspaceSheet.tsx'), 'utf8');
  assert.match(wsSheetSrc, /isBuiltSpaceCard/);
  assert.match(wsSheetSrc, /fetchMuseSpaceHtml\(accountId/);

  console.log('test-spaces-and-crashes: all 6 groups passed');
}

run();
