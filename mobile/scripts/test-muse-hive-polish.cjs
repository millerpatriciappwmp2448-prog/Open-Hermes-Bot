const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const repoRoot = path.resolve(__dirname, '..', '..');
const read = rel => fs.readFileSync(path.join(repoRoot, rel), 'utf8');

// 1. MuseOfficialVoiceEngine.swift caption separation & watchdog hardening
const voiceSwift = read('mobile/modules/hermes-muse/Sources/MuseOfficialVoiceEngine.swift');
assert.ok(voiceSwift.includes('var hasReceivedUserDataCaption = false;'), 'hasReceivedUserDataCaption flag missing');
assert.ok(voiceSwift.includes('var hasReceivedBotDataCaption = false;'), 'hasReceivedBotDataCaption flag missing');
assert.ok(voiceSwift.includes('var allowDomUser = '), 'per-role allowDomUser flag missing');
assert.ok(voiceSwift.includes('var allowDomBot = '), 'per-role allowDomBot flag missing');
assert.ok(voiceSwift.includes('function extractCaptionString('), 'extractCaptionString helper missing');
assert.ok(!/if \((?:phase|mappedPhase) === 'speaking'\) \{\s*lastUserText = '';/.test(voiceSwift), 'must not wipe lastUserText when switching to speaking');
assert.ok(voiceSwift.includes('!(code === 4 && bt)'), 'must guard stale st[2] during active bot speaking');
assert.ok(voiceSwift.includes("nodeRole === 'alert' || nodeRole === 'timer' || nodeRole === 'log'"), 'must skip [role="log"] outer transcript container');
assert.ok(!voiceSwift.includes("querySelectorAll('[data-testid*=\"transcript\"], [data-testid*=\"caption\"], [aria-live=\"polite\"], [aria-live=\"assertive\"], [role=\"log\"]"), 'must remove [role="log"] from DOM caption querySelectorAll');
assert.ok(!voiceSwift.includes('[class*="message" i], p, li\').length > 1'), 'must not drop multi-paragraph/list AI captions');
assert.ok(!voiceSwift.includes('txt.indexOf(lastUserText) !== -1'), 'must not drop AI replies echoing short user words');
assert.ok(voiceSwift.includes('sinceConnectedMs >= 7000 && !dtxPaused'), 'must suppress premature zeroAtStart during initial connect / quiet listening');

const cueVoiceSwift = read('mobile/modules/hermes-cue/Sources/CueOfficialVoiceEngine.swift');
assert.ok(cueVoiceSwift.includes('function emitCueCaption(isUser, rawText, isFinal)'), 'Cue emitCueCaption missing');
assert.ok(/if \(isUser\) \{\s*if \(text !== lastUserText \|\| isFinal\) \{\s*lastUserText = text;\s*lastBotText = '';/.test(cueVoiceSwift), 'Cue must reset lastBotText on new user turn');
assert.ok(cueVoiceSwift.includes("room.registerTextStreamHandler('lk.transcription'"), 'Cue should register lk.transcription text stream handler');

// Swift safety contracts
const hermesMuseMod = read('mobile/modules/hermes-muse/Sources/HermesMuseModule.swift');
assert.ok(hermesMuseMod.split(/\r?\n/).length < 1200, 'HermesMuseModule.swift must stay under 1200 lines');
for (const swiftFile of fs.readdirSync(path.join(repoRoot, 'mobile/modules/hermes-muse/Sources'))) {
  if (!swiftFile.endsWith('.swift')) continue;
  const src = read(`mobile/modules/hermes-muse/Sources/${swiftFile}`);
  assert.ok(!src.includes('try!'), `${swiftFile} must contain zero try!`);
}

// 2. VoiceCallModal.tsx per-role caption suppression, dual-bubble layout & live gateway streaming fallback
const voiceModal = read('mobile/src/components/VoiceCallModal.tsx');
assert.ok(voiceModal.includes('userCaptionTextRef'), 'userCaptionTextRef missing');
assert.ok(voiceModal.includes('lastWebRtcUserCaptionAtRef'), 'lastWebRtcUserCaptionAtRef missing');
assert.ok(voiceModal.includes('lastWebRtcAssistantCaptionAtRef'), 'lastWebRtcAssistantCaptionAtRef missing');
assert.ok(voiceModal.includes('addMuseGatewayListener'), 'addMuseGatewayListener streaming fallback missing');
assert.ok(!voiceModal.includes('if (recentWebRtc) return;'), 'must not use shared recentWebRtc blackout across roles');
assert.ok(!voiceModal.includes('[visible, voiceMode, officialConnected, messages, userCaptionText, assistantCaptionText, recordTranscriptTurn]'), 'caption state must not be in mirror effect deps');
assert.ok(voiceModal.includes('testID="voice-dual-caption-stage"'), 'dual-bubble caption stage missing');
assert.match(voiceModal, /userBubbleRow:\s*\{[\s\S]*?justifyContent:\s*'flex-end'/, 'user bubble row must align right');
assert.match(voiceModal, /assistantBubbleRow:\s*\{[\s\S]*?justifyContent:\s*'flex-start'/, 'assistant bubble row must align left');

// 3. MuseLibraryScreen.tsx playback listener, cache invalidation, and list-view Space actions
const libScreen = read('mobile/src/screens/MuseLibraryScreen.tsx');
assert.ok(libScreen.includes('addMuseAudioPlaybackListener'), 'MuseLibraryScreen must subscribe to addMuseAudioPlaybackListener');
assert.ok(libScreen.includes('invalidateMuseSpacesHubCache'), 'MuseLibraryScreen must invalidate Spaces Hub cache on Space rename/delete');
assert.ok(libScreen.includes('clearCachedMuseStaticSpaceHtml'), 'MuseLibraryScreen must clear static Space HTML cache on Space rename/delete');
assert.ok(libScreen.includes('podcastPlaybackProgress'), 'MuseLibraryScreen should track podcast playback progress');

const hubScreen = read('mobile/src/screens/MuseSpacesHubScreen.tsx');
assert.ok(hubScreen.includes('export function invalidateMuseSpacesHubCache'), 'MuseSpacesHubScreen must export invalidateMuseSpacesHubCache');

// 4. MuseWorkspaceSheet.tsx Ideas parity + preserved Sheet height="90%" contract
const wsSheet = read('mobile/src/components/MuseWorkspaceSheet.tsx');
assert.ok(wsSheet.includes('height="90%"'), 'MuseWorkspaceSheet must keep Sheet height="90%"');
assert.ok(wsSheet.includes('executeMuseIdeaCard'), 'MuseWorkspaceSheet Ideas tab must execute official idea cards');
assert.ok(wsSheet.includes('sendMuseIdeaFeedback'), 'MuseWorkspaceSheet Ideas tab must support feedback');
assert.ok(wsSheet.includes('resetMuseIdeas'), 'MuseWorkspaceSheet Ideas tab must support refresh/reset');

// 5. End-to-end 1-on-1 Hive agent stop (/agent/stop)
assert.ok(read('companion/server.cjs').includes("route === 'POST /agent/stop'"), 'companion server missing POST /agent/stop');
assert.ok(read('bridge/hermes_bridge/codex.py').includes("('POST', '/agent/stop')"), 'bridge codex.py missing /agent/stop');
assert.ok(read('bridge/hermes_bridge/server.py').includes('agent/stop'), 'bridge server.py missing agent/stop');
assert.ok(read('mobile/src/hive.ts').includes('export async function stopDirectAgentJob'), 'hive.ts missing stopDirectAgentJob');
assert.ok(read('mobile/src/api.ts').includes('codexAgentStop'), 'api.ts missing codexAgentStop');
assert.ok(read('mobile/src/store/useCodexBridge.ts').includes('stopCodexAgentJob'), 'useCodexBridge.ts missing stopCodexAgentJob');
const hiveScreen = read('mobile/src/screens/HiveScreen.tsx');
assert.ok(hiveScreen.includes('handleStopActiveJob'), 'HiveScreen missing handleStopActiveJob');
assert.ok(hiveScreen.includes('testID="hive-stop-job-btn"'), 'HiveScreen missing stop job button');
assert.ok(hiveScreen.includes("polled.status === 'aborted'"), 'HiveScreen watcher must handle aborted status');

// 6. Hive rooms expandable multi-line live output, error-card retry, and Antigravity Second Look
const roomsModal = read('mobile/src/components/hive/HiveRoomsModal.tsx');
assert.ok(roomsModal.includes('testID="hive-room-live-toggle"'), 'HiveRoomsModal missing expandable live toggle');
assert.ok(roomsModal.includes('handleRetryMember'), 'HiveRoomsModal missing error card retry');
assert.ok(roomsModal.includes('hive-card-retry-'), 'HiveRoomsModal missing error card retry button testID');
assert.ok(read('mobile/src/components/hive/SecondLookModal.tsx').includes("'antigravity'"), 'SecondLookModal must include antigravity');
assert.ok(read('companion/localAgents.cjs').includes("'antigravity'].includes(id)"), 'runSecondLook must allow antigravity');

// 7. Muse Space active iframe selection (no hidden blank shield!) & vertical scroll unlock
const spaceWv = read('mobile/modules/hermes-muse/Sources/MuseAccountWebView.swift');
assert.ok(spaceWv.includes('function pickActiveSpaceFrame()'), 'MuseAccountWebView must select active Space iframe instead of first querySelector match');
assert.ok(spaceWv.includes('function clearAppliedFrame()'), 'MuseAccountWebView must clear stale promoted iframe classes');
assert.ok(spaceWv.includes('html.__hermes_space_fs_active nav,'), 'host chrome hiding must be scoped under html.__hermes_space_fs_active');
assert.ok(spaceWv.includes('reused.scrollView.bounces = false'), 'pooled spaceMode WKWebView must disable outer bounce');
assert.ok(spaceWv.includes('next.scrollView.bounces = isLocalLoopbackSpace || !spaceMode'), 'fresh non-loopback spaceMode WKWebView must disable outer bounce while loopback enables native bounce');
assert.ok(!spaceWv.includes("html{height:100%!important;width:100%!important;max-width:100%!important;margin:0!important;padding:0!important;overflow:hidden!important;"), 'inner Space html must not trap overflow:hidden');
assert.ok(spaceWv.includes('html{min-height:100%!important;height:auto!important;width:100%!important;max-width:100%!important;margin:0!important;padding:0!important;overflow-x:hidden!important;overflow-y:auto!important;-webkit-overflow-scrolling:touch!important;'), 'inner Space html must allow Standards-Mode vertical root scrolling');

// Execute extracted spaceFullscreenScript pickActiveSpaceFrame against the exact live muse.ai 2-iframe DOM
const fsScriptMatch = spaceWv.match(/let spaceFullscreenScript = """([\s\S]*?)"""/);
assert.ok(fsScriptMatch, 'could not extract spaceFullscreenScript');
const vm = require('node:vm');
const makeMockIframe = ({ src, frameAttr, slug, testId, zIndex, display, rect }) => ({
  src: src || '',
  style: { zIndex: zIndex || '', display: display || '' },
  isConnected: true,
  classList: { contains: () => false, add() {}, remove() {} },
  setAttribute() {},
  addEventListener() {},
  getAttribute(name) {
    if (name === 'src') return src || null;
    if (name === 'data-hatch-space-frame') return frameAttr;
    if (name === 'data-space-slug') return slug || null;
    if (name === 'data-testid') return testId || null;
    return null;
  },
  hasAttribute: () => false,
  getBoundingClientRect: () => rect || { width: 0, height: 0 },
});
const hiddenPlaceholder = makeMockIframe({ src: null, frameAttr: '', rect: { width: 0, height: 0 } });
const realCvmFrame = makeMockIframe({
  src: '/api/hatch/cvm-frame?protocol=3&v=1797066381000&r=0&maps=1',
  frameAttr: 'cvm',
  slug: 'zhou-liu-xiao-zhu-shou',
  zIndex: '10',
  rect: { width: 390, height: 784 },
});
const mockWin = {
  getComputedStyle: el => ({ display: el.style.display || 'block', visibility: 'visible', pointerEvents: 'auto', opacity: '1', zIndex: el.style.zIndex || 'auto' }),
  webkit: { messageHandlers: { museBrowserBridge: { postMessage() {} } } },
};
const mockDoc = {
  readyState: 'loading',
  documentElement: { classList: { add() {}, remove() {} } },
  head: { appendChild() {} },
  getElementById: () => null,
  createElement: () => ({ id: '', textContent: '' }),
  querySelectorAll: () => [hiddenPlaceholder, realCvmFrame],
  addEventListener() {},
};
vm.runInNewContext(fsScriptMatch[1], {
  window: mockWin,
  document: mockDoc,
  MutationObserver: class { observe() {} },
  setInterval: () => 1,
  clearInterval() {},
  setTimeout: () => 1,
  requestAnimationFrame: fn => fn(),
  Date,
});
assert.equal(mockWin.__hermesPickActiveSpaceFrame(), realCvmFrame, 'pickActiveSpaceFrame must skip hidden empty iframes[0] and pick active cvm iframe');

// Static Space CSS must be injected right after <head> (before page styles) with !important root scroll rules
const spaceWebModalSrc = read('mobile/src/components/MuseSpaceWebModal.tsx');
assert.ok(spaceWebModalSrc.includes('<head$1>${viewportMeta}${mobileCss}'), 'MuseSpaceWebModal must inject mobileCss right after <head> before page styles');
assert.ok(spaceWebModalSrc.includes('overflow-y:auto!important;-webkit-overflow-scrolling:touch!important;'), 'MuseSpaceWebModal must force vertical scroll on static Space html');

// 8. Wave 3: remove Files pill, official 3D Idea color icons, Muse-blue Podcasts hero & chat cards, native controlAudioFile
const chatScreenSrc = read('mobile/src/screens/ChatScreen.tsx');
const quickBarMatch = chatScreenSrc.match(/testID="muse-composer-quick-bar"[\s\S]{0,800}\]\s+as\s+const\)/);
assert.ok(quickBarMatch, 'muse-composer-quick-bar not found in ChatScreen.tsx');
assert.ok(!quickBarMatch[0].includes("id: 'files'"), 'ChatScreen muse-composer-quick-bar must not include confusing files pill');
assert.ok(quickBarMatch[0].includes("id: 'library'") && quickBarMatch[0].includes("id: 'ideas'"), 'ChatScreen quick bar must keep library and ideas pills');

const speakerSwift = read('mobile/modules/hermes-muse/Sources/MuseVoiceSpeaker.swift');
assert.ok(speakerSwift.includes('func controlAudioFile('), 'MuseVoiceSpeaker must implement controlAudioFile');
assert.ok(speakerSwift.includes('enableRate = true'), 'MuseVoiceSpeaker must enable playback rate control');
assert.ok(hermesMuseMod.includes('AsyncFunction("controlAudioFile")'), 'HermesMuseModule must expose controlAudioFile');

const museNativeSrc = read('mobile/src/museNative.ts');
assert.ok(museNativeSrc.includes("'/api/idea-cards?iconPalette=color&pageSize=30'"), 'museNative must request iconPalette=color for ideas');
assert.ok(museNativeSrc.includes('export async function fetchMusePodcastFeed'), 'museNative must export fetchMusePodcastFeed');
assert.ok(museNativeSrc.includes('/^\\/idea-cards\\//i.test(clean)'), 'normalizeMuseFeedMediaPaths must handle /idea-cards/ paths');
assert.ok(museNativeSrc.includes('/^\\/podcasts\\//i.test(clean)'), 'normalizeMuseFeedMediaPaths must handle /podcasts/ paths');

assert.ok(libScreen.includes('testID="muse-podcast-hero-player"'), 'MuseLibraryScreen must render Muse-blue hero podcast player');
assert.ok(libScreen.includes('fetchMusePodcastFeed'), 'MuseLibraryScreen must load podcast feed metadata');
assert.ok(libScreen.includes('colorIcons: true'), 'MuseLibraryScreen must request colorIcons for Ideas');
assert.ok(libScreen.includes('function MuseIdeaIcon'), 'MuseLibraryScreen must render transparent 3D color icons via MuseIdeaIcon');
assert.ok(wsSheet.includes('colorIcons: true'), 'MuseWorkspaceSheet must request colorIcons for Ideas');
assert.ok(wsSheet.includes('function MuseWsIdeaIcon'), 'MuseWorkspaceSheet must render clean 3D color icons via MuseWsIdeaIcon');

const chatMediaSrc = read('mobile/src/components/MuseChatMedia.tsx');
assert.ok(chatMediaSrc.includes('muse-podcast-chat-card-'), 'MuseChatMedia must render rich Muse-blue podcast chat card');
assert.ok(chatMediaSrc.includes('museNative.controlAudioFile'), 'MuseChatMedia podcast card must wire seek/rate/skip to native controlAudioFile');
assert.ok(chatMediaSrc.includes('muse-audio-bubble-'), 'MuseChatMedia must keep compact audio bubble for voice notes');

const museEventsSrc = read('mobile/src/museEvents.ts');
assert.ok(museEventsSrc.includes('isPodcast: true'), 'museEvents must mark podcast cards with isPodcast');
assert.ok(museEventsSrc.includes("kind === 'podcast' || kind === 'podcast_episode'"), 'museEvents must parse podcast widget cards');

// 9. Wave 4: Feed gated URLs/expand/carousel badge/search, Spaces Hub lightbox safe-area+share, video loading, Idea hero icon, Podcast delete cleanup, Voice transcript copy, Hive room state hygiene
const feedCardSrc = read('mobile/src/components/MuseFeedCard.tsx');
assert.ok(feedCardSrc.includes('!/.metaaivm\\.com\\//i.test(rawUrl)') || feedCardSrc.includes('!/\\.metaaivm\\.com\\//i.test(rawUrl)'), 'MuseFeedMediaThumb must route metaaivm URLs through fetchMuseFeedMediaUri');
assert.ok(feedCardSrc.includes('muse-feed-expand-'), 'MuseFeedCard must support expanding long summaries');
assert.ok(feedCardSrc.includes('imgCountBadge'), 'MuseFeedCard carousel must display image count badge');
assert.ok(feedCardSrc.includes('<Text selectable numberOfLines={3} style={styles.title}>'), 'MuseFeedCard title must be selectable');

assert.ok(museNativeSrc.includes('sandbox:\\/\\/'), 'extractFeedImageUrls must allow sandbox:// URLs');
assert.ok(museNativeSrc.includes('\\/(?:fs|media)\\/raw\\/'), 'extractFeedImageUrls must allow /fs/raw/ URLs');

assert.ok(libScreen.includes('filteredFeedItems'), 'MuseLibraryScreen must filter feed items with search query');
assert.ok(libScreen.includes('videoLoadingPath'), 'MuseLibraryScreen must show loading state when opening videos');
assert.ok(libScreen.includes('<MuseIdeaIcon accountId={accountId} rawUrl={ideaDetail.iconUrl} size={56} />'), 'MuseLibraryScreen Idea Detail modal must render 3D hero icon');
assert.ok(libScreen.includes('setPodcastPlaybackProgress(null)'), 'MuseLibraryScreen must clear playback state when deleting playing podcast');

const spacesHubSrc = read('mobile/src/screens/MuseSpacesHubScreen.tsx');
assert.ok(spacesHubSrc.includes('useSafeAreaInsets'), 'MuseSpacesHubScreen lightbox must respect safe area insets');
assert.ok(spacesHubSrc.includes('Share.share('), 'MuseSpacesHubScreen lightbox must offer share action');

const goalsPanelSrc = read('mobile/src/components/MuseGoalsPanel.tsx');
assert.ok(goalsPanelSrc.includes('filterCounts[item.id]'), 'MuseGoalsPanel filter pills must show goal counts');
assert.ok(goalsPanelSrc.includes('<Text selectable style={styles.goalTitle}>'), 'MuseGoalsPanel title must be selectable');

const voiceCardSrc = read('mobile/src/components/VoiceCallSummaryCard.tsx');
assert.ok(voiceCardSrc.includes('voice-call-copy-transcript'), 'VoiceCallSummaryCard must offer copy transcript button');

assert.ok(roomsModal.includes('setLiveExpanded(false);') && roomsModal.includes('setAskReplyDrafts({});'), 'HiveRoomsModal openRoom must reset liveExpanded and askReplyDrafts');

// 10. Two airy light atmospheric themes: celadon (青瓷朝露) & lavender (紫藤云雾)
const appStoreSrc = read('mobile/src/appearanceStore.ts');
assert.ok(appStoreSrc.includes("'celadon'") && appStoreSrc.includes("'lavender'"), 'appearanceStore must register celadon and lavender themes');
assert.ok(!/if \(preference === 'dark'[\s\S]{0,120}(?:'celadon'|'lavender')/.test(appStoreSrc), 'celadon and lavender must resolve to light scheme');

const themeSrc = read('mobile/src/theme.ts');
assert.ok(themeSrc.includes('celadon:') && themeSrc.includes('lavender:'), 'theme.ts must define celadon and lavender palettes');
assert.ok(themeSrc.includes('celadon: build(factory(palettes.celadon))') && themeSrc.includes('lavender: build(factory(palettes.lavender))'), 'themedStyles must precompute celadon and lavender sheets');

const backdropSrc = read('mobile/src/components/ThemeBackdrop.tsx');
assert.ok(backdropSrc.includes("celadon: require('../../assets/themes/celadon.jpg')"), 'ThemeBackdrop must map celadon.jpg');
assert.ok(backdropSrc.includes("lavender: require('../../assets/themes/lavender.jpg')"), 'ThemeBackdrop must map lavender.jpg');
assert.ok(fs.existsSync(path.join(repoRoot, 'mobile/assets/themes/celadon.jpg')), 'celadon.jpg wallpaper asset missing');
assert.ok(fs.existsSync(path.join(repoRoot, 'mobile/assets/themes/lavender.jpg')), 'lavender.jpg wallpaper asset missing');

const appearanceSrc = read('mobile/src/screens/AppearanceScreen.tsx');
assert.ok(appearanceSrc.includes("t('青瓷朝露')") && appearanceSrc.includes("t('紫藤云雾')"), 'AppearanceScreen must display 青瓷朝露 and 紫藤云雾');
const settingsSrc = read('mobile/src/screens/SettingsScreen.tsx');
assert.ok(settingsSrc.includes("t('青瓷朝露')") && settingsSrc.includes("t('紫藤云雾')"), 'SettingsScreen must display 青瓷朝露 and 紫藤云雾');

// 11. Wave 5 audit fixes: phone-groups hydration guard, podcast ref/unmount safety, AsyncGate cancel race, foreground sync dedup, SpacePool eviction, HermesAsyncMutex.withLock, uploads pruning
const phoneSyncSrc = read('mobile/src/store/usePhoneGroupSync.ts');
assert.ok(phoneSyncSrc.includes('!hydrated || connectionStatus !=='), 'usePhoneGroupSync must wait for local hydration before syncing phone groups');
const storeSrc = read('mobile/src/store.tsx');
assert.ok(storeSrc.includes('hydrated: nativeGroupsHydrated'), 'store.tsx must pass nativeGroupsHydrated to usePhoneGroupSync');
assert.ok(storeSrc.includes('.finally(() => setNativeGroupsHydrated(true))'), 'store.tsx must settle nativeGroupsHydrated in finally');

assert.ok(libScreen.includes('podcastsRef.current.some(p => p.id === ev.clipId)'), 'MuseLibraryScreen must ignore non-podcast audio events');
assert.ok(libScreen.includes('playingPodcastIdRef.current'), 'MuseLibraryScreen unmount cleanup must read playingPodcastIdRef');
assert.ok(speakerSwift.includes('"status": "playing",\n          "positionMs": Self.safeMs(existing.currentTime),\n          "durationMs": Self.safeMs(existing.duration),\n          "rate": Double(chatPlaybackRate)') || speakerSwift.includes('"status": "playing",\r\n          "positionMs": Self.safeMs(existing.currentTime),\r\n          "durationMs": Self.safeMs(existing.duration),\r\n          "rate": Double(chatPlaybackRate)'), 'MuseVoiceSpeaker resume must return rate');

const gwSwift = read('mobile/modules/hermes-muse/Sources/MuseGatewayTransport.swift');
assert.ok(gwSwift.includes('} else if Task.isCancelled {'), 'MuseAsyncGate.wait must check Task.isCancelled before storing waiter');

const bgSyncSrc = read('mobile/src/store/useNativeBackgroundSync.ts');
assert.ok(bgSyncSrc.includes('pendingSyncTimersRef'), 'useNativeBackgroundSync must track scheduled sync timers');
assert.ok(bgSyncSrc.includes('skipSubscriptions: true'), 'foreground resume must not trigger duplicate Muse subscription waves');

const webKitPrimitives = read('mobile/modules/hermes-core/Sources/HermesWebKitPrimitives.swift');
assert.ok(webKitPrimitives.includes('func withLock<T>('), 'HermesAsyncMutex must expose safe withLock helper');
assert.ok(spaceWv.includes('func evict(storeId: String)'), 'MuseSpaceWebPool must support targeted storeId eviction');
assert.ok(hermesMuseMod.includes('MuseSpaceWebPool.shared.evict(storeId:'), 'HermesMuseModule must evict Space pool on commit/signOut');
assert.ok(hermesMuseMod.includes('cookieMutationGate.withLock'), 'HermesMuseModule must use cookieMutationGate.withLock');
assert.ok(read('companion/server.cjs').includes('pruneUploadedHiveFiles'), 'companion server must prune stale uploads');

// 12. Upgraded luxury atmospheric Ivory Gold theme (珠光象牙丝绸 · 香槟流金)
assert.ok(themeSrc.includes("motif: 'ivory'"), 'theme.ts must give ivory an atmospheric motif');
assert.ok(themeSrc.includes("glassBorder: 'rgba(184,146,78,0.16)'"), 'ivory atmosphere must use champagne-gold glass border');
assert.ok(backdropSrc.includes("ivory: require('../../assets/themes/ivory.jpg')"), 'ThemeBackdrop must map ivory.jpg');
assert.ok(fs.existsSync(path.join(repoRoot, 'mobile/assets/themes/ivory.jpg')), 'ivory.jpg wallpaper asset missing');
assert.ok(appearanceSrc.includes("t('珠光象牙丝绸 · 香槟流金')"), 'AppearanceScreen must display upgraded ivory subtitle');

// 13. Space Loading End-to-End Fixes (cookie sync, zombie pool sentinel, transition opacity race, static watchdog, media pause gate, Hub/Library hostMuse merge)
const opsSwift = read('mobile/modules/hermes-muse/Sources/MuseModuleOperations.swift');
assert.ok(opsSwift.includes('func prepareSpaceAccountStore(accountId: String)'), 'MuseModuleOperations must implement prepareSpaceAccountStore');
assert.ok(opsSwift.includes('func spaceStoreKey(_ accountId: String)'), 'MuseModuleOperations must isolate Space store via spaceStoreKey');
assert.ok(opsSwift.includes('let volatileVmCookies: Set<String> = ["hatch_gw", "hatch_vml"]'), 'prepareSpaceAccountStore must strip volatile VM cookies');
assert.ok(opsSwift.includes('MuseSpaceWebPool.shared.evict(storeId: spaceStoreId)'), 'prepareSpaceAccountStore must evict pooled WebView when Space cookies mutate');
assert.ok(hermesMuseMod.includes('MuseSpaceWebPool.shared.evictAll()'), 'setProxyConfig must evict all pooled Space WebViews');

assert.ok(
  spaceWv.includes('webView.navigationDelegate = nil')
    && spaceWv.includes('webView.uiDelegate = nil')
    && spaceWv.includes('webView.stopLoading()')
    && spaceWv.includes('webView.removeFromSuperview()'),
  'MuseSpaceWebPool.teardown must safely detach delegates, stop loading, and remove the WebView without spawning a blank WebContent process',
);
assert.ok(spaceWv.includes('override func didMoveToWindow()'), 'MuseAccountWebView must defer subview teardown out of willMove(toWindow:)');
assert.ok(spaceWv.includes('var renderedReady: Bool'), 'MuseSpaceWebPool.Entry must track renderedReady');
assert.ok(spaceWv.includes('window.__hermesSpaceReapply ? window.__hermesSpaceReapply() : false'), 'pooled warm-hit must verify __hermesSpaceReapply returns true');
assert.ok(spaceWv.includes('let needsFreshLoad = currentStr.isEmpty'), 'reloadSignal must fall back to load(sourceUrl) when URL is empty/about:blank/login');
assert.ok(spaceWv.includes('space_cvm_inner_mounted') && spaceWv.includes('space_cvm_inner_loaded'), 'CVM bridge script must emit inner mount and load events');
assert.ok(spaceWv.includes('space_auth_required') && spaceWv.includes('space_page_error'), 'spaceFullscreenScript must detect auth redirects and Space errors');
assert.ok(spaceWv.includes('opacity:1!important;visibility:visible!important;'), 'promoted Space iframe must force opacity:1 and visibility:visible');

// Verify vm.runInNewContext: iframe with inline opacity:1 and mid-transition computed opacity:0.02 is STILL picked
const fadingCvmFrame = makeMockIframe({
  src: '/api/hatch/cvm-frame?protocol=3&v=1',
  frameAttr: 'cvm',
  slug: 'fading-space',
  zIndex: '10',
  rect: { width: 390, height: 784 },
});
fadingCvmFrame.style.opacity = '1';
const fadingWin = {
  innerWidth: 390,
  innerHeight: 844,
  getComputedStyle: el => ({
    display: el.style.display || 'block',
    visibility: 'visible',
    pointerEvents: 'auto',
    opacity: el === fadingCvmFrame ? '0.02' : '1',
    zIndex: el.style.zIndex || 'auto',
  }),
  webkit: { messageHandlers: { museBrowserBridge: { postMessage() {} } } },
};
const fadingDoc = {
  readyState: 'loading',
  documentElement: { classList: { add() {}, remove() {} } },
  head: { appendChild() {} },
  getElementById: () => null,
  createElement: () => ({ id: '', textContent: '' }),
  querySelectorAll: () => [hiddenPlaceholder, fadingCvmFrame],
  addEventListener() {},
};
vm.runInNewContext(fsScriptMatch[1], {
  window: fadingWin,
  document: fadingDoc,
  MutationObserver: class { observe() {} },
  setInterval: () => 1,
  clearInterval() {},
  setTimeout: () => 1,
  requestAnimationFrame: fn => fn(),
  Date,
});
assert.equal(fadingWin.__hermesPickActiveSpaceFrame(), fadingCvmFrame, 'pickActiveSpaceFrame must not skip an iframe whose inline opacity is 1 during a CSS fade-in transition');

assert.ok(museNativeSrc.includes('export function setMuseMediaBackgroundPaused'), 'museNative must export setMuseMediaBackgroundPaused');
assert.ok(museNativeSrc.includes('mediaBackgroundPaused'), 'acquireFeedMediaSlot must respect mediaBackgroundPaused');
assert.ok(museNativeSrc.includes('connFromUrl.hostMuse'), 'parseMuseSpaceSummaries must extract hostMuse');
assert.ok(museNativeSrc.includes("window\\.parent|parent)\\.postMessage"), 'isSelfContainedStaticSpaceHtml must reject host-bridge postMessage Spaces');
assert.ok(museNativeSrc.includes("\\b(?:import|export)\\b[^;\\n]*?['\"](?:\\.\\.?\\/|\\/)"), 'isSelfContainedStaticSpaceHtml must reject relative ESM imports');

assert.ok(!spaceWebModalSrc.includes("'probing'"), 'MuseSpaceWebModal must eliminate dead-blocking probing renderMode');
assert.ok(spaceWebModalSrc.includes('wakeMuseVm'), 'MuseSpaceWebModal must proactively wake sleeping VM');
assert.ok(spaceWebModalSrc.includes('setMuseMediaBackgroundPaused'), 'MuseSpaceWebModal must pause background Hub thumbnails during Space load');
assert.ok(spaceWebModalSrc.includes('static_render_failed'), 'MuseSpaceWebModal must watch for blank/broken static renders');
assert.ok(spaceWebModalSrc.includes('space_cvm_inner_loaded'), 'MuseSpaceWebModal must dismiss veil on space_cvm_inner_loaded');
assert.ok(spaceWebModalSrc.includes('space_auth_required'), 'MuseSpaceWebModal must handle space_auth_required recovery');

assert.ok(spacesHubSrc.includes('hostMuse: sp.hostMuse'), 'MuseSpacesHubScreen must propagate hostMuse from spaces.list');
assert.ok(spacesHubSrc.includes('const shouldFetchCover = Boolean(previewRaw) || !synced || isShared;'), 'MuseSpacesHubScreen must skip blind cover 404 probes for synced Spaces without preview');
assert.ok(libScreen.includes('hostMuse: sp.hostMuse'), 'MuseLibraryScreen must propagate hostMuse from spaces.list');
assert.ok(libScreen.includes('hostMuse: prev.hostMuse || sp.hostMuse'), 'MuseLibraryScreen must merge sharedRes hostMuse onto matching rows');

// 14. Group Muse confirmation/option prompts carry sender & context and stop cross-session leakage
const eventsSrc = read('mobile/src/museEvents.ts');
assert.ok(eventsSrc.includes('contextText?: string;'), 'museEvents prompt types must declare contextText');
assert.ok(eventsSrc.includes('...(contextText ? { contextText } : {})'), 'museEventInteractivePrompts must attach host message contextText');

const groupStatusSrc = read('mobile/src/groupMemberStatus.ts');
assert.ok(groupStatusSrc.includes('prompts?: MuseInteractivePrompt[];'), 'DerivedGroupMemberReceipt must expose all matching prompts');
assert.ok(groupStatusSrc.includes('const isActiveInGroup ='), 'deriveGroupMemberReceipts must gate unscoped approvals by active group status');

const promptModalSrc = read('mobile/src/components/MusePromptModal.tsx');
assert.ok(promptModalSrc.includes('testID="muse-prompt-sender"'), 'MusePromptModal must render sender tag');
assert.ok(promptModalSrc.includes('testID="muse-prompt-context-box"'), 'MusePromptModal must render context box');

const inlineCardsSrc = read('mobile/src/components/MuseInlineCards.tsx');
assert.ok(inlineCardsSrc.includes('testID="muse-inline-approval-sender"'), 'MuseInlineApprovalCard must render sender tag');
assert.ok(inlineCardsSrc.includes('muse-approval-context-${prompt.approvalId}'), 'MuseInlineApprovalCard must render context quote box');

assert.ok(chatScreenSrc.includes('const resolveMusePromptContext = useCallback'), 'ChatScreen must define resolveMusePromptContext');
assert.ok(chatScreenSrc.includes('senderName={isGroup ? apCtx.botName : undefined}'), 'ChatScreen must pass senderName to MuseInlineApprovalCard');
assert.ok(chatScreenSrc.includes('senderName={isGroup ? openPromptCtx.botName : undefined}'), 'ChatScreen must pass senderName to MusePromptModal');
assert.ok(chatScreenSrc.includes('bannerPromptCtx.contextText'), 'ChatScreen prompt banner must prefer actual contextText');
assert.ok(chatScreenSrc.includes('@${senderBot.name} ${choice}'), 'ChatScreen group inline options must @mention owning Muse bot');
assert.ok(chatScreenSrc.includes('@${openPromptCtx.botName} ${promptText}'), 'ChatScreen group modal options must @mention owning Muse bot');

// 15. CallKit/hark-call reminders, Hive DSH Go 2.3.x parity, chat display prefs, and Phone Pilot upgrades
const corePodspec = read('mobile/modules/hermes-core/HermesCore.podspec');
assert.ok(corePodspec.includes("'CallKit'"), 'HermesCore.podspec must link CallKit framework');

const callEngineSwift = read('mobile/modules/hermes-core/Sources/HermesCallReminderEngine.swift');
assert.ok(callEngineSwift.includes('CXProviderDelegate'), 'HermesCallReminderEngine must implement CXProviderDelegate');
assert.ok(callEngineSwift.includes('AVSpeechSynthesizerDelegate'), 'HermesCallReminderEngine must implement AVSpeechSynthesizerDelegate');
assert.ok(!/\btry!|\bas!|\bunowned\b/.test(callEngineSwift), 'HermesCallReminderEngine must not use force-try, force-cast, or unowned');

const pilotModuleSwift = read('mobile/modules/hermes-pilot/Sources/HermesPilotModule.swift');
assert.ok(pilotModuleSwift.includes('"onCallReminderEvent"'), 'HermesPilotModule must emit onCallReminderEvent');
assert.ok(pilotModuleSwift.includes('triggerIncomingCallReminder'), 'HermesPilotModule must expose triggerIncomingCallReminder');
assert.ok(pilotModuleSwift.includes('endIncomingCallReminder'), 'HermesPilotModule must expose endIncomingCallReminder');

const callReminderSrc = read('mobile/src/callReminder.ts');
const callReminderScreenSrc = read('mobile/src/screens/CallReminderScreen.tsx');
const navSrc = read('mobile/src/nav.ts');
const appSrc = read('mobile/App.tsx');
const settingsScreenSrc15 = read('mobile/src/screens/SettingsScreen.tsx');
assert.ok(callReminderSrc.includes('buildHarkCallAppsScript'), 'callReminder.ts must export buildHarkCallAppsScript');
assert.ok(callReminderSrc.includes('triggerHiveJobCallReminder'), 'callReminder.ts must export triggerHiveJobCallReminder');
assert.ok(callReminderScreenSrc.includes('call-reminder-test-btn'), 'CallReminderScreen must expose test call button');
assert.ok(navSrc.includes('CallReminders: undefined'), 'nav.ts must declare CallReminders route');
assert.ok(appSrc.includes('startCallReminderScheduler()'), 'App.tsx must start call reminder scheduler');
assert.ok(settingsScreenSrc15.includes('settings-call-reminders-row'), 'SettingsScreen must link to CallReminders');
assert.ok(settingsScreenSrc15.includes('settings-chat-layout-row'), 'SettingsScreen must include chat layout toggle');
assert.ok(settingsScreenSrc15.includes('settings-collapse-thinking-row'), 'SettingsScreen must include collapse thinking toggle');

const wsFilesModalSrc = read('mobile/src/components/hive/WorkspaceFilesModal.tsx');
const diffViewerSrc = read('mobile/src/components/hive/DiffViewerModal.tsx');
const roomDetailsSrc = read('mobile/src/components/hive/RoomDetailsModal.tsx');
const hiveScreenSrc = read('mobile/src/screens/HiveScreen.tsx');
assert.ok(wsFilesModalSrc.includes('onReadFile'), 'WorkspaceFilesModal must support inline file reading');
assert.ok(diffViewerSrc.includes('onRevertFile'), 'DiffViewerModal must support single-file git revert');
assert.ok(roomDetailsSrc.includes('useWorktree: true'), 'RoomDetailsModal must support isolated git worktree creation');
assert.ok(roomDetailsSrc.includes("action: 'effort'"), 'RoomDetailsModal must support per-seat reasoning effort');
assert.ok(hiveScreenSrc.includes('testID="hive-queue-bar"'), 'HiveScreen must render 1-on-1 message queue bar');
assert.ok(hiveScreenSrc.includes('testID="hive-slash-menu"'), 'HiveScreen must render / slash command picker');
assert.ok(hiveScreenSrc.includes('triggerHiveJobCallReminder'), 'HiveScreen must trigger auto-call on job completion');

const bridgeCodexPy = read('bridge/hermes_bridge/codex.py');
const bridgeServerPy = read('bridge/hermes_bridge/server.py');
for (const op of ['hive/files/list', 'hive/files/read', 'hive/files/revert']) {
  assert.ok(bridgeCodexPy.includes(`'/${op}'`), `bridge codex.py must allow /${op}`);
  assert.ok(bridgeServerPy.includes(op), `bridge server.py must route ${op}`);
}

const chatDisplayPrefsSrc = read('mobile/src/chatDisplayPrefsStore.ts');
assert.ok(chatDisplayPrefsSrc.includes('collapseThinkingByDefault'), 'chatDisplayPrefsStore must declare collapseThinkingByDefault');
assert.ok(chatDisplayPrefsSrc.includes('chatLayoutMode'), 'chatDisplayPrefsStore must declare chatLayoutMode');
assert.ok(chatScreenSrc.includes('useChatDisplayPrefs'), 'ChatScreen must consume useChatDisplayPrefs');
assert.ok(chatScreenSrc.includes('bubblePlainBot'), 'ChatScreen must define plain document layout style');

const phonePilotSrc = read('mobile/src/phonePilot.ts');
const phonePilotRunnerSrc = read('mobile/src/phonePilotRunner.ts');
const phonePilotScreenSrc = read('mobile/src/screens/PhonePilotScreen.tsx');
assert.ok(phonePilotSrc.includes('autoReturnToHermes'), 'phonePilot.ts must declare autoReturnToHermes');
assert.ok(phonePilotSrc.includes('com.google.ios.youtube'), 'phonePilot.ts must map YouTube alias');
assert.ok(phonePilotSrc.includes('stuckHint'), 'phonePilot.ts must support stuckHint');
assert.ok(phonePilotRunnerSrc.includes('unchangedFrameStreak'), 'phonePilotRunner.ts must detect unchanged frame streaks');
assert.ok(phonePilotScreenSrc.includes('autoReturnToHermes'), 'PhonePilotScreen must expose autoReturnToHermes toggle');

const storeLineCount = read('mobile/src/store.tsx').split(/\r?\n/).length;
const museModuleLineCount = read('mobile/modules/hermes-muse/Sources/HermesMuseModule.swift').split(/\r?\n/).length;
assert.ok(storeLineCount < 4200, `store.tsx must stay under 4200 lines (got ${storeLineCount})`);
assert.ok(museModuleLineCount < 1200, `HermesMuseModule.swift must stay under 1200 lines (got ${museModuleLineCount})`);

// 16. Post-Space disconnect & crash fixes (isolated Space WKWebsiteDataStore, immediate teardown, gateway inbound freshness, deferred didMoveToWindow, termination circuit breaker)
const gwTransportSwift = read('mobile/modules/hermes-muse/Sources/MuseGatewayTransport.swift');
const cloudBrowserSwift = read('mobile/modules/hermes-muse/Sources/MuseCloudBrowserView.swift');
assert.ok(opsSwift.includes('"hermes.muse.space-store.\\(accountId)"'), 'spaceStoreKey must use dedicated prefix separate from accountStoreKey');
assert.ok(opsSwift.includes('storedSpace != primaryStoreId'), 'prepareSpaceAccountStore must never reuse the primary login store');
assert.ok(opsSwift.includes('func recoverAfterSpaceExit(accountId: String)'), 'MuseModuleOperations must implement recoverAfterSpaceExit');
assert.ok(opsSwift.includes('await deleteStaleVmCookies(accountId: accountId)'), 'recoverAccountConnectionState must clear stale VM cookies');
assert.ok(opsSwift.includes('resetAccountSessions(for: accountId)'), 'recoverAccountConnectionState must reset account URLSession pool');
assert.ok(opsSwift.includes('&& inboundAge < 10'), 'concurrent gateway timeouts must reconnect when inbound socket traffic is stale');
assert.ok(hermesMuseMod.includes('AsyncFunction("recoverAfterSpaceExit")'), 'HermesMuseModule must expose recoverAfterSpaceExit');
assert.ok(gwTransportSwift.includes('func secondsSinceLastInbound()'), 'MusePersistentGateway must expose secondsSinceLastInbound');
assert.ok(gwTransportSwift.includes('func probeHealth(timeoutSeconds: UInt64 = 4)'), 'MusePersistentGateway must expose probeHealth');
assert.ok(gwTransportSwift.includes('func hasWarmGateway(for accountId: String)'), 'MuseGatewayPool must expose hasWarmGateway');
assert.ok(spaceWv.includes('processTerminateCount > 2'), 'MuseAccountWebView must cap WebContent termination auto-reloads');
assert.ok(spaceWv.includes('DispatchQueue.main.async'), 'MuseAccountWebView must defer teardown and deinit WebKit cleanup to main queue');
assert.ok(!/willMove\(toWindow[\s\S]{0,180}releaseSpaceWebViewToPoolIfNeeded/.test(spaceWv), 'willMove(toWindow:) must not call releaseSpaceWebViewToPoolIfNeeded synchronously');
assert.ok(cloudBrowserSwift.includes('imageView.image = nil'), 'MuseCloudBrowserView must release decoded VNC image on teardown');
assert.ok(museNativeSrc.includes('recoverAfterSpaceExit?'), 'museNative must declare recoverAfterSpaceExit');
assert.ok(spaceWebModalSrc.includes('recoverAfterSpaceExit'), 'MuseSpaceWebModal must invoke recoverAfterSpaceExit on close/unmount');

// 17. Native 127.0.0.1 loopback Space proxy backed by existing Noise daemon gateway
const localServerSwift = read('mobile/modules/hermes-muse/Sources/MuseSpaceLocalServer.swift');
assert.ok(localServerSwift.includes('final class MuseSpaceLocalServer'), 'MuseSpaceLocalServer class must exist');
assert.ok(localServerSwift.includes('.ipv4(.loopback)'), 'MuseSpaceLocalServer must bind strictly to 127.0.0.1 loopback');
assert.ok(localServerSwift.includes('206') && localServerSwift.includes('Content-Range: bytes'), 'MuseSpaceLocalServer must support HTTP Range / 206 for audio & video');
assert.ok(localServerSwift.includes('extractTokenFromReferer') && localServerSwift.includes('extractTokenAndSubpath'), 'MuseSpaceLocalServer must authenticate via path token or Referer');
assert.ok(localServerSwift.includes('peer-spaces/by-id/') && localServerSwift.includes('ts-spaces/'), 'MuseSpaceLocalServer must proxy both own and shared peer Spaces');
assert.ok(localServerSwift.includes('contains("..")'), 'MuseSpaceLocalServer must reject path traversal');
assert.ok(!/\btry!|\bas!|\bunowned\b/.test(localServerSwift), 'MuseSpaceLocalServer must not use force-try, force-cast, or unowned');

assert.ok(hermesMuseMod.includes('AsyncFunction("openLocalSpaceSession")'), 'HermesMuseModule must expose openLocalSpaceSession');
assert.ok(hermesMuseMod.includes('AsyncFunction("closeLocalSpaceSession")'), 'HermesMuseModule must expose closeLocalSpaceSession');
assert.ok(spaceWv.includes('isLocalLoopbackSpace'), 'MuseAccountWebView must detect loopback Space URLs');
assert.ok(spaceWv.includes('configuration.websiteDataStore = .nonPersistent()'), 'loopback Space WebView must use nonPersistent data store');

assert.ok(museNativeSrc.includes('openLocalSpaceSession?'), 'museNative must declare openLocalSpaceSession');
assert.ok(museNativeSrc.includes('closeLocalSpaceSession?'), 'museNative must declare closeLocalSpaceSession');
assert.ok(spaceWebModalSrc.includes("renderMode === 'local'"), 'MuseSpaceWebModal must render local loopback Space mode');
assert.ok(spaceWebModalSrc.includes('space_local_needs_compat'), 'MuseSpaceWebModal must auto-fallback on space_local_needs_compat');
assert.ok(spaceWebModalSrc.includes('testID="muse-space-mode-toggle"'), 'MuseSpaceWebModal must offer 1-tap mode toggle pill');
assert.ok(spaceWebModalSrc.includes('styles.loadingCard'), 'MuseSpaceWebModal must render centered loadingCard inside loadingVeil');

// 17b. Space display reliability regressions (TCP FIN, listenerReady, cookie fallback, CVM observer, CSS order, 403 guard)
assert.ok(localServerSwift.includes('contentContext: .finalMessage'), 'MuseSpaceLocalServer must send responses with .finalMessage to avoid TCP RST');
assert.ok(localServerSwift.includes('isComplete: true'), 'MuseSpaceLocalServer must mark HTTP response send as complete');
assert.ok(localServerSwift.includes('private var listenerReady = false'), 'MuseSpaceLocalServer must track listenerReady across .waiting transitions');
assert.ok(localServerSwift.includes('extractTokenFromCookie') && localServerSwift.includes('hermes_space_tok='), 'MuseSpaceLocalServer must support cookie-based session fallback');
assert.ok(localServerSwift.includes('isUncompiledSourceHtml'), 'MuseSpaceLocalServer must reject uncompiled Vite/TSX source HTML');
assert.ok(localServerSwift.includes('--bottom-padding:env(safe-area-inset-bottom,0px)'), 'MuseSpaceLocalServer must provide --bottom-padding CSS variable');

assert.ok(spaceWv.includes("attributeFilter: ['src', 'srcdoc']"), 'MuseAccountWebView CVM observer must watch src/srcdoc attribute changes');
assert.ok(spaceWv.includes('你还没有访问权限'), 'MuseAccountWebView must detect explicit access-denied message');
assert.ok(spaceWv.includes('--bottom-padding:env(safe-area-inset-bottom,0px)'), 'MuseAccountWebView inner scroll style must provide --bottom-padding CSS variable');
assert.ok(spaceWv.includes('contentInsetAdjustmentBehavior = spaceMode ? .never : .automatic'), 'MuseAccountWebView must disable automatic insets for all spaceMode views');

assert.ok(spaceWebModalSrc.includes("useState<'static' | 'local' | 'live'>(() =>"), 'MuseSpaceWebModal must lazily initialize renderMode to avoid live flash');
assert.ok(spaceWebModalSrc.includes('--bottom-padding:env(safe-area-inset-bottom,0px)'), 'MuseSpaceWebModal static HTML must provide --bottom-padding CSS variable');
assert.ok(spaceWebModalSrc.includes('<head$1>${viewportMeta}${mobileCss}'), 'MuseSpaceWebModal static HTML must inject mobileCss right after <head> before page styles');

const museOpsSwift = read('mobile/modules/hermes-muse/Sources/MuseModuleOperations.swift');
assert.ok(
  museOpsSwift.includes('isNonAuthForbiddenPath')
    && museOpsSwift.includes('path.hasPrefix("/spaces/")')
    && museOpsSwift.includes('path.hasPrefix("/peer-spaces/")'),
  'MuseModuleOperations must not disconnect active Noise gateway on 403 from /spaces/ or /peer-spaces/ probes',
);

// 18. Muse Ideas v2 nested schema, iconPalette=color query param, /idea-cards/media/ normalization & SvgXml icon rendering
assert.ok(museNativeSrc.includes('function extractMuseMediaVariantUrl'), 'museNative must extract media variants from Muse v2 icon/previewImage objects');
assert.ok(museNativeSrc.includes("`/api/idea-cards/${encodeURIComponent(cleanId)}?iconPalette=color`"), 'getMuseIdeaDetail must use iconPalette=color');
assert.ok((libScreen.includes('<SafeSvgXml') && libScreen.includes('xml={svgXml}')) && (wsSheet.includes('<SafeSvgXml') && wsSheet.includes('xml={svgXml}')), 'MuseIdeaIcon and MuseWsIdeaIcon must render SVG data URIs via SafeSvgXml');
assert.ok(museNativeSrc.includes("mime !== 'image/svg+xml'"), 'fetchMuseFeedMediaUri must keep SVG icons inline instead of caching as .png');

{
  const Module = require('node:module');
  const ts = require('typescript');
  const origLoad = Module._load;
  const origTsExt = require.extensions['.ts'];
  require.extensions['.ts'] = (mod, filename) => mod._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, filename);
  Module._load = function (req, parent, isMain) {
    if (req === 'react-native') return { Platform: { OS: 'ios' } };
    if (req === 'expo-modules-core') return { EventEmitter: class {}, requireNativeModule: () => ({}) };
    if (req === 'expo-localization') return { getLocales: () => [{ languageTag: 'zh-CN' }] };
    if (req === 'expo-secure-store') return { getItemAsync: async () => null, setItemAsync: async () => {} };
    return origLoad.call(this, req, parent, isMain);
  };
  let museNativeMod;
  try {
    museNativeMod = require('../src/museNative.ts');
  } finally {
    Module._load = origLoad;
    require.extensions['.ts'] = origTsExt;
  }
  const v2Ideas = museNativeMod.parseMuseIdeas({
    result: {
      sections: [{
        id: 'sec-1',
        title: '为你推荐',
        cards: [{
          id: 'card-v2-1',
          content: { title: '追踪假期申请', summary: '自动整理申请进度。', fitReason: '匹配你的日程' },
          presentation: {
            labels: [{ role: 'primary', text: '效率' }],
            icon: {
              variants: [
                { role: 'thumb', url: '/idea-cards/media/h-thumb?v=1' },
                { role: 'original', url: '/idea-cards/media/h-orig?v=2' },
              ],
            },
            previewImage: {
              variants: [{ role: 'original', url: '/idea-cards/media/h-prev?v=3' }],
            },
          },
          items: [{
            id: 'it-1',
            type: 'reminder',
            selectable: true,
            isSelected: false,
            content: { title: '每日提醒', summary: '上午 9 点汇总' },
            presentation: { previewImage: { variants: [{ role: 'original', url: '/idea-cards/media/it-prev' }] } },
          }],
        }],
      }],
    },
  });
  assert.equal(v2Ideas.length, 1);
  assert.equal(v2Ideas[0].title, '追踪假期申请');
  assert.equal(v2Ideas[0].summary, '自动整理申请进度。');
  assert.equal(v2Ideas[0].category, '效率');
  assert.equal(v2Ideas[0].howItWorks, '匹配你的日程');
  assert.equal(v2Ideas[0].iconUrl, '/idea-cards/media/h-orig?v=2');
  assert.equal(v2Ideas[0].previewImageUrl, '/idea-cards/media/h-prev?v=3');
  assert.equal(v2Ideas[0].hasColorIcon, true);
  assert.equal(v2Ideas[0].packItems?.[0]?.title, '每日提醒');
  assert.equal(v2Ideas[0].packItems?.[0]?.isSelected, false);
  assert.equal(v2Ideas[0].packItems?.[0]?.previewImageUrl, '/idea-cards/media/it-prev');

  assert.deepEqual(
    museNativeMod.normalizeMuseFeedMediaPaths('/idea-cards/media/h-abc?v=1'),
    ['/api/idea-cards/media/h-abc?v=1', '/idea-cards/media/h-abc?v=1'],
  );
  assert.deepEqual(
    museNativeMod.normalizeMuseFeedMediaPaths('/api/idea-cards/media/h-abc?v=1'),
    ['/api/idea-cards/media/h-abc?v=1', '/idea-cards/media/h-abc?v=1'],
  );
  assert.deepEqual(
    museNativeMod.normalizeMuseFeedMediaPaths('https://vm.metaaivm.com/idea-cards/media/h-abc?v=1'),
    ['/api/idea-cards/media/h-abc?v=1', '/idea-cards/media/h-abc?v=1'],
  );
  assert.equal(
    museNativeMod.normalizeMuseMediaPathForNoise('https://vm.metaaivm.com/idea-cards/media/h-abc?v=1'),
    '/api/idea-cards/media/h-abc?v=1',
  );

  (async () => {
    const calledListPaths = [];
    const fetched = await museNativeMod.listMuseIdeas('acc-v2', async (_acc, reqPath) => {
      calledListPaths.push(reqPath);
      if (reqPath === '/api/idea-cards?iconPalette=color&pageSize=30') {
        return {
          status: 200,
          body: JSON.stringify({ sections: [{ title: '精选', cards: [{ id: 'c1', content: { title: 'Test' }, presentation: { icon: { variants: [{ role: 'original', url: '/idea-cards/media/icon1' }] } } }] }] }),
        };
      }
      return { status: 404, body: '{}' };
    }, { colorIcons: true });
    assert.equal(calledListPaths[0], '/api/idea-cards?iconPalette=color&pageSize=30');
    assert.equal(fetched[0]?.iconUrl, '/idea-cards/media/icon1');

    const calledDetailPaths = [];
    const detail = await museNativeMod.getMuseIdeaDetail('acc-v2', 'c1', async (_acc, reqPath) => {
      calledDetailPaths.push(reqPath);
      return {
        status: 200,
        body: JSON.stringify({ result: { card: { id: 'c1', content: { title: 'Test' }, presentation: { icon: { variants: [{ role: 'original', url: '/idea-cards/media/icon1' }] } } } } }),
      };
    });
    assert.equal(calledDetailPaths[0], '/api/idea-cards/c1?iconPalette=color');
    assert.equal(detail?.iconUrl, '/idea-cards/media/icon1');
    console.log('PASS: test-muse-hive-polish.cjs (all assertions passed)');
  })().catch(err => {
    console.error(err);
    process.exit(1);
  });
}
