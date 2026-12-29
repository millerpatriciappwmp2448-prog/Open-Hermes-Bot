const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { readSwiftFile } = require('./swift-module-reader.cjs');

const mobileRoot = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(mobileRoot, rel), 'utf8');

// 1. HermesWebsiteDataStoreRegistry: never mutate proxyConfigurations on cache hit
const proxySettings = readSwiftFile('hermes-core', 'HermesProxySettings.swift');
const storeRegistry = readSwiftFile('hermes-core', 'HermesWebsiteDataStoreRegistry.swift');
assert.match(proxySettings, /public static func signature\(\) -> String/);
assert.match(storeRegistry, /^import Network$/m);
assert.match(storeRegistry, /appliedProxySignature:\s*\[UUID:\s*String\]/);
const storeForBody = storeRegistry.slice(
  storeRegistry.indexOf('public static func store(for identifier: UUID)'),
  storeRegistry.indexOf('public static func resolveStore'),
);
const cacheHitBlock = storeForBody.slice(
  storeForBody.indexOf('if let existing = cache[identifier]'),
  storeForBody.indexOf('let created ='),
);
assert.doesNotMatch(cacheHitBlock, /proxyConfigurations/, 'store(for:) cache hit must never mutate WKWebsiteDataStore.proxyConfigurations');
assert.match(storeRegistry, /appliedProxySignature\[identifier\] != sig/, 'applyProxyToCachedStores must only update changed signatures');

// 2. HermesCueModule: thread-safe lock-protected HermesManagedSessions (no lazy var race)
const cueModule = readSwiftFile('hermes-cue', 'HermesCueModule.swift');
assert.doesNotMatch(cueModule, /lazy var accountSession|lazy var socketSession|lazy var socketDelegate/, 'HermesCueModule must not use thread-unsafe lazy var URLSessions');
assert.match(cueModule, /private var _accountSession: HermesManagedSession\?/);
assert.match(cueModule, /private var _socketSession: HermesManagedSession\?/);
assert.match(cueModule, /private var accountSession: HermesManagedSession \{\s*lock\.withLock/);
assert.match(cueModule, /private var socketSession: HermesManagedSession \{\s*lock\.withLock/);

// 3. HermesMuseModule: lock-protected activeAccountId/activeLoginStoreId + line budget
const museModule = readSwiftFile('hermes-muse', 'HermesMuseModule.swift');
const museModuleLines = museModule.split(/\r?\n/).length;
assert.ok(museModuleLines < 1200, `HermesMuseModule.swift must stay < 1200 lines (got ${museModuleLines})`);
assert.match(museModule, /let quotaDiscoveryGate = HermesAsyncMutex\(\)/);
assert.doesNotMatch(museModule, /self\.activeAccountId\s*=|self\.activeLoginStoreId\s*=/, 'HermesMuseModule must route active login state through ticketLock helpers');

// 4. MuseModuleOperations: bounded quotaAction, global discovery gate, REST-first, zero force-unwraps
const museOps = readSwiftFile('hermes-muse', 'MuseModuleOperations.swift');
assert.match(museOps, /func getActiveLoginStoreId\(\) -> String\?/);
assert.match(museOps, /func setActiveLoginState\(accountId: String\?, storeId: String\?\)/);
const quotaBody = museOps.slice(museOps.indexOf('func quotaAction(accountId: String)'), museOps.indexOf('func inviteAction('));
assert.ok(quotaBody.indexOf('tryRestQuotaEndpoints') < quotaBody.indexOf('quotaDiscoveryGate.withLock'), 'quotaAction must try lightweight REST endpoints before chunk scanning');
assert.match(quotaBody, /quotaDiscoveryGate\.withLock/);
assert.match(quotaBody, /lastQuotaDiscoveryFailureAt/);
assert.match(quotaBody, /sourceUrls\.prefix\(24\)/);
assert.match(quotaBody, /prefix\(12\)/);
assert.match(quotaBody, /by:\s*2/);
assert.match(quotaBody, /data\.count\s*<=\s*1_500_000/);
assert.match(quotaBody, /script\.contains\("fetchSubscriptionAction"\)/);
assert.doesNotMatch(museOps, /manifestRaw!|identityRaw!/, 'MuseModuleOperations must not force-unwrap avatar manifest/identity responses');

// 5. WebKit teardown & JS alert presenter safety
const museWv = readSwiftFile('hermes-muse', 'MuseAccountWebView.swift');
const cueWv = readSwiftFile('hermes-cue', 'CueAccountWebView.swift');
const museVoice = readSwiftFile('hermes-muse', 'MuseOfficialVoiceEngine.swift');
for (const [name, src] of [['MuseAccountWebView', museWv], ['CueAccountWebView', cueWv]]) {
  const deinitStart = src.indexOf('deinit {');
  assert.notEqual(deinitStart, -1, `${name} must define deinit for cleanup`);
  const deinitBlock = src.slice(deinitStart, deinitStart + 900);
  assert.doesNotMatch(deinitBlock, /loadHTMLString\(""/, `${name} deinit must not call loadHTMLString during teardown`);
  assert.match(src, /presenter\.presentedViewController == nil,\s*!presenter\.isBeingDismissed,\s*!presenter\.isBeingPresented,\s*presenter\.viewIfLoaded\?\.window != nil/, `${name} must guard JS alert/confirm/prompt presenter readiness`);
}
const poolTeardown = museWv.slice(museWv.indexOf('private func teardown(_ webView: WKWebView)'), museWv.indexOf('final class MuseAccountWebView:'));
assert.doesNotMatch(poolTeardown, /loadHTMLString\(""/, 'MuseSpaceWebPool.teardown must not call loadHTMLString');
assert.match(cueWv, /processTerminateCount <= 2/, 'CueAccountWebView must cap WebContent termination reload loops');
assert.match(museVoice, /warm\.navigationDelegate = nil\s*warm\.uiDelegate = nil/);

// 6. MuseAvatarVideoView: bounded concurrent AVAssetReader pumps + generation safety + 256px cap + cache & recovery
const avatarVideo = readSwiftFile('hermes-muse', 'MuseAvatarVideoView.swift');
assert.match(avatarVideo, /maxConcurrentPumps = 2/);
assert.match(avatarVideo, /enforcePumpCapLocked/);
assert.match(avatarVideo, /pumpGeneration/);
assert.match(avatarVideo, /256\.0 \/ maxExtent/);
assert.match(avatarVideo, /minFrameInterval = 0\.048/);
assert.match(avatarVideo, /scheduleNextWaitingPump/);
assert.match(avatarVideo, /cachedFrames/);
assert.match(avatarVideo, /memoryRecoveryTask/);
assert.match(avatarVideo, /let onVideoError = EventDispatcher\(\)/);

// 7. HermesCallReminderEngine: lazy CallKit & AVSpeechSynthesizer initialization
const callEngine = readSwiftFile('hermes-core', 'HermesCallReminderEngine.swift');
assert.match(callEngine, /private var _provider: CXProvider\?/);
assert.match(callEngine, /private var _callController: CXCallController\?/);
assert.match(callEngine, /private var _synthesizer: AVSpeechSynthesizer\?/);
assert.match(callEngine, /private func ensureProviderOnMain\(\) -> CXProvider/);
assert.doesNotMatch(callEngine, /private override init\(\) \{\s*let config = CXProviderConfiguration/, 'HermesCallReminderEngine must not eagerly allocate CXProvider at app startup');

// 8. MuseMapNavigator: zero force-unwraps
const mapNav = readSwiftFile('hermes-muse', 'MuseMapNavigator.swift');
assert.doesNotMatch(mapNav, /userLoc!|lastGeocodeLoc!/);

// 9. MuseSpaceLocalServer: cancel listener on timeout + receive watchdog
const localServer = readSwiftFile('hermes-muse', 'MuseSpaceLocalServer.swift');
assert.match(localServer, /startingListenerTask/);
assert.match(localServer, /nwListener\.cancel\(\)\s*finish\(\.failure\(NSError\(domain: "MuseSpaceLocalServer", code: 504/);
assert.match(localServer, /let watchdog = DispatchWorkItem/);

// 10. VNC dimension bounds & deadlock-free main-thread hops
const cloudBrowser = readSwiftFile('hermes-muse', 'MuseCloudBrowserView.swift');
const trollVnc = readSwiftFile('hermes-pilot', 'TrollVncClient.swift');
const touchEngine = readSwiftFile('hermes-pilot', 'NativeTouchCaptureEngine.swift');
assert.match(cloudBrowser, /rw <= 4096, rh <= 4096, rw \* rh <= 16_777_216/);
assert.match(trollVnc, /fbWidth <= 4096, fbHeight <= 4096, fbWidth \* fbHeight <= 16_777_216/);
assert.match(trollVnc, /rw <= 4096, rh <= 4096, rw \* rh <= 16_777_216/);
assert.doesNotMatch(trollVnc, /DispatchQueue\.main\.sync/);
assert.doesNotMatch(touchEngine, /DispatchQueue\.main\.sync/);

// 11. NativeAccountsScreen: static deferred row avatars + sequential refresh queue
const accountsScreen = read('src/screens/NativeAccountsScreen.tsx');
const museLiveAvatar = read('src/components/MuseLiveAvatar.tsx');
const botAvatar = read('src/components/BotAvatar.tsx');
assert.match(museLiveAvatar, /deferCloudResolve/);
assert.match(museLiveAvatar, /resolveDiskCachedAvatarAsset/);
assert.match(museLiveAvatar, /onVideoError/);
assert.match(botAvatar, /deferCloudResolve/);
assert.match(accountsScreen, /animated=\{museBotAvatarStyle === 'muse-live'\}\s*deferCloudResolve/);
assert.match(accountsScreen, /connectedAccountsSignature/);

// 12. Safe popTo('NativeAccounts') fallback in MuseAgentsScreen & CueAgentsScreen
const museAgents = read('src/screens/MuseAgentsScreen.tsx');
const cueAgents = read('src/screens/CueAgentsScreen.tsx');
for (const [name, src] of [['MuseAgentsScreen', museAgents], ['CueAgentsScreen', cueAgents]]) {
  assert.match(src, /hasAccountsInStack[\s\S]*?navigation\.popTo\('NativeAccounts'\)[\s\S]*?navigation\.navigate\('NativeAccounts'\)/, `${name} must guard popTo('NativeAccounts') with navigate fallback`);
}

// 13. Chat screen crash hardening
const chatScreen = read('src/screens/ChatScreen.tsx');
assert.doesNotMatch(chatScreen, /prewarmOfficialVoiceCall/, 'ChatScreen must not auto-prewarm a hidden voice WKWebView on chat entry');
assert.equal((chatScreen.match(/<CueWorkspaceSheet\b/g) || []).length, 1, 'ChatScreen must mount CueWorkspaceSheet exactly once');
assert.match(chatScreen, /const CHAT_HISTORY_PAGE_SIZE = 50;/);
assert.match(chatScreen, /testID="chat-load-earlier-turns"/);
assert.match(chatScreen, /allowInlineWebView=\{index >= turns\.length - 4\}/);
assert.match(chatScreen, /provider="muse"[\s\S]{0,220}animated=\{index >= turns\.length - 4\}/);
for (const guard of ['{previewImage ?', '{htmlPreview ?', '{liveMapTarget ?', '{spaceWebPreview ?', '{docPreview ?']) {
  assert.ok(chatScreen.includes(guard), `ChatScreen must conditionally mount ${guard}`);
}

const richCards = read('src/components/MuseRichCards.tsx');
const htmlModalBody = richCards.slice(
  richCards.indexOf('export function MuseHtmlViewerModal('),
  richCards.indexOf('export function MuseDocumentViewerModal('),
);
assert.match(htmlModalBody, /if \(!visible\) return null;/, 'MuseHtmlViewerModal must return null when hidden');
assert.match(htmlModalBody, /onContentProcessDidTerminate/, 'MuseHtmlViewerModal must handle WebContent process termination');
const htmlCardBody = richCards.slice(
  richCards.indexOf('export const MuseHtmlWidgetCard ='),
  richCards.indexOf('type ListRowDisplay ='),
);
assert.match(htmlCardBody, /allowInlineWebView\s*=\s*true/);
assert.match(htmlCardBody, /onContentProcessDidTerminate/);

const voiceSummaryCard = read('src/components/VoiceCallSummaryCard.tsx');
assert.match(voiceSummaryCard, /\{open \? \(\s*<Modal\b/, 'VoiceCallSummaryCard must conditionally mount its Modal');

const messageSheet = read('src/screens/MessageSheet.tsx');
assert.match(messageSheet, /if \(!visible \|\| !message\) return null;/, 'MessageSheet must not render hidden modal tree');

const museNative = read('src/museNative.ts');
assert.match(museNative, /MAX_CHAT_MEDIA_CACHE = 80/);
assert.match(museNative, /async function runWithChatMediaSlot</);

const chatMedia = read('src/components/MuseChatMedia.tsx');
const videoTileBody = chatMedia.slice(
  chatMedia.indexOf('export function MuseChatVideoTile('),
  chatMedia.indexOf('export function MuseChatMedia('),
);
const videoEffectBody = videoTileBody.slice(
  videoTileBody.indexOf('useEffect('),
  videoTileBody.indexOf('const handlePress ='),
);
assert.doesNotMatch(videoEffectBody, /resolveMuseChatMediaMeta/, 'MuseChatVideoTile must not eagerly download videos on mount');

const voiceSpeaker = readSwiftFile('hermes-muse', 'MuseVoiceSpeaker.swift');
assert.match(voiceSpeaker, /private static func safeMs\(_ seconds: Double\) -> Int/);
assert.match(voiceSpeaker, /private var _synthesizer: AVSpeechSynthesizer\?/);
assert.doesNotMatch(voiceSpeaker, /Int\(max\(0,\s*CMTimeGetSeconds\(/);

assert.match(museOps, /presenter\.presentedViewController == nil,\s*!presenter\.isBeingDismissed,\s*!presenter\.isBeingPresented,\s*presenter\.viewIfLoaded\?\.window != nil/);
assert.match(museOps, /size\.intValue <= 10 \* 1024 \* 1024/);
assert.match(museOps, /let maxTotalExtractedBytes = 40 \* 1024 \* 1024/);
assert.match(museVoice, /didReceiveMemoryWarningNotification/);

// 14. Whole-app crash hardening (Metal lifecycle, lazy orb allocation, Cue voice, Swift bounds, SafeSvgXml, conditional modals)
for (const [name, src] of [
  ['HermesNebulaMetalView.swift', readSwiftFile('hermes-core', 'HermesNebulaMetalView.swift')],
  ['HermesSkyWheelMetalView.swift', readSwiftFile('hermes-core', 'HermesSkyWheelMetalView.swift')],
  ['HermesFireworksView.swift', readSwiftFile('hermes-core', 'HermesFireworksView.swift')],
]) {
  assert.match(src, /MainActor\.assumeIsolated/, `${name} must pause/resume synchronously on lifecycle notifications`);
  assert.match(src, /applicationState == \.active/, `${name} must require .active state before rendering`);
}
const orbExpo = readSwiftFile('hermes-pilot', 'HermesNebulaOrbExpoView.swift');
assert.match(orbExpo, /private var nebulaView: HermesNebulaMetalView\?/);
assert.match(orbExpo, /private var fireworksView: HermesFireworksView\?/);
assert.match(orbExpo, /private var skyWheelView: HermesSkyWheelMetalView\?/);

const cueVoice = readSwiftFile('hermes-cue', 'CueOfficialVoiceEngine.swift');
assert.match(cueVoice, /guard webView != nil else \{ return \}/);
assert.match(cueVoice, /guard terminatedWebView === webView else \{ return \}/);
assert.match(cueVoice, /current\?\.navigationDelegate = nil\s*current\?\.uiDelegate = nil/);

const gwTransport = readSwiftFile('hermes-muse', 'MuseGatewayTransport.swift');
assert.match(gwTransport, /rawStatus <= UInt64\(Int\.max\)/);
assert.match(museModule, /keysym <= Int\(UInt32\.max\)/);
assert.match(museModule, /root\.presentedViewController == nil/);
assert.match(proxySettings, /dblVal\.isFinite/);
assert.match(readSwiftFile('hermes-core', 'HermesAdaptiveVad.swift'), /rawLevel\.isFinite/);
assert.doesNotMatch(mapNav, /resolvedTitle!/);
assert.match(readSwiftFile('hermes-pilot', 'PhonePilotPiPBubble.swift'), /pixelBufferPool = nil/);

const safeSvg = read('src/components/SafeSvgXml.tsx');
assert.match(safeSvg, /getDerivedStateFromError/);
const libScreen = read('src/screens/MuseLibraryScreen.tsx');
const wsSheet = read('src/components/MuseWorkspaceSheet.tsx');
assert.match(libScreen, /<SafeSvgXml\b/);
assert.match(wsSheet, /<SafeSvgXml\b/);
for (const guard of ['{spaceWeb.visible ?', '{docViewer.visible ?', '{fileEditor ?', '{ideaDetail ?', '{feedPromptOpen ?', '{renamingSpace !== null || renameFileTarget !== null ?', '{lightbox ?']) {
  assert.ok(libScreen.includes(guard), `MuseLibraryScreen must conditionally mount ${guard}`);
}

const convScreen = read('src/screens/ConversationsScreen.tsx');
assert.match(convScreen, /animated=\{effectiveAvatarStyle === 'muse-live' \? true : undefined\}/);
assert.match(convScreen, /deferCloudResolve/);
assert.match(convScreen, /\{menu \? \(\s*<Modal\b/);

const connPanel = read('src/components/MuseConnectionsPanel.tsx');
assert.match(connPanel, /<Switch[\s\S]{0,160}testID="muse-auto-interconnect-switch"[\s\S]{0,160}disabled=\{autoBusy\}/);
assert.match(connPanel, /concurrency:\s*1/);

const autoInterconnect = read('src/museAutoInterconnect.ts');
assert.match(autoInterconnect, /ATTEMPTS_KEY/);
assert.match(autoInterconnect, /writeAttempts\(attempts, now\)/);
assert.match(autoInterconnect, /MAX_FRESH_PER_RUN/);

assert.match(gwTransport, /func isBusyForEviction\(/);
assert.match(museOps, /await enforceWarmPool\(protecting: accountId\)/);
assert.match(mapNav, /mapView\.delegate = nil\s*locationManager\.delegate = nil/);
assert.match(cloudBrowser, /framebuffer\.count >= fbWidth \* fbHeight \* 4/);
assert.match(cueModule, /if self\.sockets\[sessionId\] === task/);
assert.match(cueModule, /finishLogin/);
assert.match(avatarVideo, /if activeKeys\.count > 1/);
assert.match(avatarVideo, /private func cancelPump\(/);
assert.match(avatarVideo, /lastWallEmit/);
const localSpaceServer = readSwiftFile('hermes-muse', 'MuseSpaceLocalServer.swift');
assert.match(localSpaceServer, /let timedOut = !resumed/);
assert.match(orbExpo, /override func willMove\(toWindow/);
const sheetComp = read('src/components/Sheet.tsx');
assert.match(sheetComp, /if \(!modalMounted && !visible\) return null;/);
assert.match(sheetComp, /finished \|\| !latest\.current\.visible/);
const connIcon = read('src/components/MuseConnectorIcon.tsx');
assert.match(connIcon, /<SafeSvgXml\b/);
assert.match(connIcon, /<SafeSvgUri\b/);
assert.doesNotMatch(connIcon, /<SvgXml\b|<SvgUri\b/);
assert.doesNotMatch(convScreen, /LayoutAnimation\.configureNext/);
assert.doesNotMatch(chatScreen, /LayoutAnimation\.configureNext/);
assert.doesNotMatch(read('src/screens/ChatSettingsScreen.tsx'), /LayoutAnimation\.configureNext/);

const voiceModal = read('src/components/VoiceCallModal.tsx');
assert.match(voiceModal, /\{visible && !minimized \? \(\s*<Modal\b/);
const incomingOverlay = read('src/components/IncomingCallOverlay.tsx');
assert.match(incomingOverlay, /if \(!inAppCall\) return null;/);

const spacesHub = read('src/screens/MuseSpacesHubScreen.tsx');
for (const guard of ['{spaceWeb.visible ?', '{viewer.visible ?', '{previewImage ?']) {
  assert.ok(spacesHub.includes(guard), `MuseSpacesHubScreen must conditionally mount ${guard}`);
}

const compViewer = read('src/screens/ComputerViewerScreen.tsx');
assert.match(compViewer, /\{musePreviewImage \? \(\s*<Modal\b/);
assert.match(compViewer, /onContentProcessDidTerminate/);
assert.match(read('src/screens/PhonePilotScreen.tsx'), /\{previewBase64 \? \(\s*<Modal\b/);
assert.match(read('src/screens/SettingsScreen.tsx'), /\{languageOpen && languagePopup \? \(\s*<Modal\b/);

for (const file of [
  'DiffViewerModal.tsx',
  'HiveConnectionModal.tsx',
  'HiveDrawer.tsx',
  'HiveRoomsModal.tsx',
  'RoomDetailsModal.tsx',
  'SecondLookModal.tsx',
  'SessionOverviewModal.tsx',
  'WorkspaceFilesModal.tsx',
  'WorkspacePickerModal.tsx',
]) {
  assert.match(read(`src/components/hive/${file}`), /if \(!visible\) return null;/, `${file} must return null when hidden`);
}

// 14. HermesManagedSession: ref-counted URLSession retirement (fixes CFNetwork SIGABRT on invalidated session)
const networkTransport = readSwiftFile('hermes-core', 'HermesNetworkTransport.swift');
assert.match(networkTransport, /public final class HermesManagedSession\b/);
assert.match(networkTransport, /private var activeTasks\s*=\s*0/);
assert.match(networkTransport, /private var retired\s*=\s*false/);
assert.match(networkTransport, /public func data\(for request: URLRequest\) async throws -> \(Data, URLResponse\)\?/);
assert.match(networkTransport, /public func makeWebSocketTask\(with request: URLRequest\) -> URLSessionWebSocketTask\?/);
assert.match(networkTransport, /public func retire\(cancelExisting: Bool = false\)/);

assert.match(museModule, /var accountSessions: \[String: HermesManagedSession\] = \[:\]/);
assert.match(museModule, /var quotaSessions: \[String: HermesManagedSession\] = \[:\]/);
assert.match(museModule, /\.retire\(\)/);
assert.doesNotMatch(museModule, /finishTasksAndInvalidate\(\)/, 'HermesMuseModule must retire HermesManagedSession instead of calling finishTasksAndInvalidate directly');

assert.match(museOps, /func performAccountData\(for accountId: String, request: URLRequest\)/);
assert.match(museOps, /func performQuotaData\(for accountId: String, request: URLRequest\)/);
assert.doesNotMatch(museOps, /quotaClientSession\.data\(for:|clientSession\.data\(for:/, 'MuseModuleOperations must not call data(for:) on cached local session variables');
const museDirectAccountCalls = museOps.match(/accountSession\(for:[^)]*\)\.data\(for:/g) || [];
const museDirectQuotaCalls = museOps.match(/quotaSession\(for:[^)]*\)\.data\(for:/g) || [];
assert.equal(museDirectAccountCalls.length, 1, 'Only performAccountData may call accountSession(for:).data(for:)');
assert.equal(museDirectQuotaCalls.length, 1, 'Only performQuotaData may call quotaSession(for:).data(for:)');

assert.match(cueModule, /private func performAccountData\(for request: URLRequest\)/);
assert.match(cueModule, /private func makeCueWebSocketTask\(with request: URLRequest\)/);
assert.match(cueModule, /\.retire\(/);
const cueDirectAccountCalls = cueModule.match(/accountSession\.data\(for:/g) || [];
assert.equal(cueDirectAccountCalls.length, 1, 'Only performAccountData may call accountSession.data(for:)');

console.log('test-ios-crash-hardening: OK');
