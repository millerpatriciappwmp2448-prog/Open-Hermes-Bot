const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { MODULES_ROOT, listSwiftFiles, readSwiftModule, readSwiftFile } = require('./swift-module-reader.cjs');

// 1. Podspecs exist, reference Sources/**/*.swift, and wire HermesCore dependency
const corePod = fs.readFileSync(path.join(MODULES_ROOT, 'hermes-core', 'HermesCore.podspec'), 'utf8');
const musePod = fs.readFileSync(path.join(MODULES_ROOT, 'hermes-muse', 'HermesMuse.podspec'), 'utf8');
const cuePod = fs.readFileSync(path.join(MODULES_ROOT, 'hermes-cue', 'HermesCue.podspec'), 'utf8');

for (const [name, pod] of [['HermesCore', corePod], ['HermesMuse', musePod], ['HermesCue', cuePod]]) {
  assert.match(pod, /s\.source_files\s*=\s*'Sources\/\*\*\/\*\.swift'/, `${name}.podspec must load Sources/**/*.swift`);
}
assert.doesNotMatch(corePod, /s\.dependency\s+'ExpoModulesCore'/, 'HermesCore must remain pure Swift without ExpoModulesCore');
assert.match(musePod, /s\.dependency\s+'HermesCore'/, 'HermesMuse.podspec must declare HermesCore dependency');
assert.match(cuePod, /s\.dependency\s+'HermesCore'/, 'HermesCue.podspec must declare HermesCore dependency');

// 2. Zero legacy monolithic root .swift files remain outside Sources/
for (const modName of ['hermes-core', 'hermes-muse', 'hermes-cue']) {
  const rootFiles = fs.readdirSync(path.join(MODULES_ROOT, modName), { withFileTypes: true })
    .filter(entry => entry.isFile() && entry.name.endsWith('.swift'))
    .map(entry => entry.name);
  assert.deepEqual(rootFiles, [], `${modName} must have zero legacy root .swift files outside Sources/`);
}

// 3. HermesMuseModule.swift is genuinely modularized instead of a 5500-line monolith
const museModuleLines = readSwiftFile('hermes-muse', 'HermesMuseModule.swift').split(/\r?\n/).length;
assert.ok(museModuleLines < 1200, `HermesMuseModule.swift should be < 1200 lines after modularization (got ${museModuleLines})`);

// 4. Swift lexer brace-balance & framework import checks + safety invariants across all files in all 3 modules
function countSwiftBraceDelta(src) {
  let depth = 0;
  let inLineComment = false;
  let blockComment = 0;
  const strStack = []; // { multi: boolean, interpParens: number }
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    const nxt = src[i + 1] || '';
    if (inLineComment) {
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (blockComment > 0) {
      if (ch === '/' && nxt === '*') { blockComment += 1; i += 1; continue; }
      if (ch === '*' && nxt === '/') { blockComment -= 1; i += 1; continue; }
      continue;
    }
    if (strStack.length > 0 && strStack[strStack.length - 1].interpParens === 0) {
      const top = strStack[strStack.length - 1];
      if (ch === '\\') {
        if (nxt === '(') { top.interpParens = 1; i += 1; continue; }
        i += 1;
        continue;
      }
      if (top.multi && src.startsWith('"""', i)) { strStack.pop(); i += 2; continue; }
      if (!top.multi && ch === '"') { strStack.pop(); continue; }
      continue;
    }
    if (ch === '/' && nxt === '/') { inLineComment = true; i += 1; continue; }
    if (ch === '/' && nxt === '*') { blockComment += 1; i += 1; continue; }
    if (src.startsWith('"""', i)) { strStack.push({ multi: true, interpParens: 0 }); i += 2; continue; }
    if (ch === '"') { strStack.push({ multi: false, interpParens: 0 }); continue; }
    if (strStack.length > 0 && strStack[strStack.length - 1].interpParens > 0) {
      const top = strStack[strStack.length - 1];
      if (ch === '(') { top.interpParens += 1; continue; }
      if (ch === ')') { top.interpParens -= 1; continue; }
      if (ch === '{') { depth += 1; continue; }
      if (ch === '}') { depth -= 1; continue; }
      continue;
    }
    if (ch === '{') depth += 1;
    else if (ch === '}') depth -= 1;
  }
  return { depth, blockComment };
}

const frameworkUsageChecks = [
  ['UIKit', /\b(UIApplication|UIWindow|UIView|UIImage|UIViewController|UIAlertController|UIDevice|UIColor|UIImageView|UIGestureRecognizer|UITapGestureRecognizer|UIPanGestureRecognizer|UIPinchGestureRecognizer|UIKeyCommand)\b/],
  ['WebKit', /\b(WKWebView|WKWebsiteDataStore|WKWebViewConfiguration|WKNavigationDelegate|WKUIDelegate|WKScriptMessageHandler|WKUserScript|WKScriptMessage|WKSecurityOrigin|WKNavigationAction|WKWindowFeatures|WKFrameInfo|WKNavigation)\b/],
  ['AVFoundation', /\b(AVAudioSession|AVAudioApplication|AVAudioPlayer|AVSpeechSynthesizer|AVSpeechUtterance|AVQueuePlayer|AVPlayerLooper|AVPlayerLayer|AVURLAsset|AVPlayerItem)\b/],
  ['AudioToolbox', /\bAudioServicesPlaySystemSound\b/],
  ['CryptoKit', /\b(Curve25519|AES|SHA256|HMAC|SymmetricKey|SharedSecret)\b/],
  ['Security', /\b(SecItemUpdate|SecItemAdd|SecItemCopyMatching|SecItemDelete|SecRandomCopyBytes|kSecClass|errSecSuccess)\b/],
  ['Network', /\b(NWPathMonitor|NWPath|ProxyConfiguration|NWEndpoint)\b/],
  ['AuthenticationServices', /\b(ASWebAuthenticationSession|ASWebAuthenticationPresentationContextProviding|ASPresentationAnchor)\b/],
  ['CoreGraphics', /\b(CGImage|CGContext|CGColorSpace|CGBitmapInfo|CGDataProvider)\b/],
  ['Intents', /\b(INSendMessageIntent|INPerson|INPersonHandle|INSpeakableString|INImage|INInteraction)\b/],
  ['UserNotifications', /\b(UNMutableNotificationContent|UNNotificationRequest|UNUserNotificationCenter|UNNotificationAttachment)\b/],
  ['ExpoModulesCore', /\b(ModuleDefinition|ExpoView|EventDispatcher)\b/],
];

for (const modName of ['hermes-core', 'hermes-muse', 'hermes-cue']) {
  const files = listSwiftFiles(modName);
  assert.ok(files.length >= 3, `${modName} must contain modular Sources/*.swift files`);
  for (const filePath of files) {
    const label = path.relative(MODULES_ROOT, filePath);
    const src = fs.readFileSync(filePath, 'utf8');
    assert.doesNotMatch(src, /\btry!/, `${label} must not use try!`);
    assert.doesNotMatch(src, /URL\(string:[^\n]*\)!/, `${label} must not force-unwrap URL(string:)`);
    assert.doesNotMatch(src, /(@[A-Za-z_][A-Za-z0-9_]*)[ \t]*\r?\n[ \t]*\1\b/, `${label} must not repeat identical global actor/compiler attributes`);
    assert.doesNotMatch(src, /URLSession\.shared/, `${label} must not use URLSession.shared`);
    assert.doesNotMatch(src, /Dictionary\(uniqueKeysWithValues:/, `${label} must not use Dictionary(uniqueKeysWithValues:)`);
    assert.doesNotMatch(src, /mode:\s*\.voiceChat[^;\n]*\.allowBluetoothA2DP/, `${label} must not combine .allowBluetoothA2DP with .voiceChat`);

    const imports = new Set([...src.matchAll(/^import\s+(\w+)/gm)].map(m => m[1]));
    for (const [fw, pattern] of frameworkUsageChecks) {
      if (fw === 'ExpoModulesCore' && modName === 'hermes-core') continue;
      if (pattern.test(src)) {
        assert.ok(imports.has(fw), `${label} uses ${fw} APIs and must import ${fw}`);
      }
    }
    const { depth, blockComment } = countSwiftBraceDelta(src);
    assert.equal(depth, 0, `${label} has unbalanced braces (delta=${depth})`);
    assert.equal(blockComment, 0, `${label} has unclosed block comment`);
  }
}

// 5. Zero duplicated legacy infra symbols in HermesMuse or HermesCue
const museSrc = readSwiftModule('hermes-muse');
const cueSrc = readSwiftModule('hermes-cue');
const forbiddenDupes = [
  'MuseProxySettings',
  'CueProxySettings',
  'MuseWebsiteDataStoreRegistry',
  'CueWebsiteDataStoreRegistry',
  'MuseCookieMutationGate',
  'CueCookieMutationGate',
  'WeakMuseBrowserScriptHandler',
  'WeakMuseOfficialVoiceScriptHandler',
  'WeakCueOfficialVoiceScriptHandler',
  'MuseAccountIdentityCheck',
  'CueAccountIdentityCheck',
];
for (const sym of forbiddenDupes) {
  assert.equal(museSrc.includes(sym), false, `HermesMuse must not retain legacy duplicate ${sym}`);
  assert.equal(cueSrc.includes(sym), false, `HermesCue must not retain legacy duplicate ${sym}`);
}

// 6. All shared HermesCore symbols are explicitly declared public
const coreSrc = readSwiftModule('hermes-core');
const requiredPublicCoreSymbols = [
  /public\s+enum\s+HermesProxySettings/,
  /public\s+enum\s+HermesWebsiteDataStoreRegistry/,
  /public\s+enum\s+HermesKeychainVault/,
  /public\s+enum\s+HermesNetworkTransport/,
  /public\s+final\s+class\s+HermesNetworkPathWatcher/,
  /public\s+final\s+class\s+HermesVoiceAudioController/,
  /public\s+actor\s+HermesAsyncMutex/,
  /public\s+enum\s+HermesAccountIdentityCheck/,
  /public\s+final\s+class\s+HermesWeakScriptMessageHandler/,
  /public\s+enum\s+HermesWebKitUtils/,
  /public\s+enum\s+HermesCommunicationNotifier/,
];
for (const pat of requiredPublicCoreSymbols) {
  assert.match(coreSrc, pat, `HermesCore must declare ${pat} as public for cross-pod linkage`);
}

console.log('PASS: HermesCore modular native iOS framework, Podspecs, imports, brace balance, and safety invariants verified');
