const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const repoRoot = path.resolve(__dirname, '..', '..');
const read = rel => fs.readFileSync(path.join(repoRoot, rel), 'utf8');

// 1. MuseOfficialVoiceEngine.swift caption separation & watchdog hardening
const voiceSwift = read('mobile/modules/hermes-muse/Sources/MuseOfficialVoiceEngine.swift');
assert.ok(voiceSwift.includes('var hasReceivedDataCaption = false;'), 'hasReceivedDataCaption flag missing');
assert.ok(!/if \((?:phase|mappedPhase) === 'speaking'\) \{\s*lastUserText = '';/.test(voiceSwift), 'must not wipe lastUserText when switching to speaking');
assert.ok(voiceSwift.includes('!(code === 4 && bt)'), 'must guard stale st[2] during active bot speaking');
assert.ok(voiceSwift.includes("var domSuppressMs = hasReceivedDataCaption ? 15000 : 1800;"), 'DOM suppress window should extend after DataChannel captions');
assert.ok(voiceSwift.includes("nodeRole === 'alert' || nodeRole === 'timer' || nodeRole === 'log'"), 'must skip [role="log"] outer transcript container');
assert.ok(!voiceSwift.includes("querySelectorAll('[data-testid*=\"transcript\"], [data-testid*=\"caption\"], [aria-live=\"polite\"], [aria-live=\"assertive\"], [role=\"log\"]"), 'must remove [role="log"] from DOM caption querySelectorAll');
assert.ok(voiceSwift.includes('sinceConnectedMs >= 7000 && !dtxPaused'), 'must suppress premature zeroAtStart during initial connect / quiet listening');

// Swift safety contracts
const hermesMuseMod = read('mobile/modules/hermes-muse/Sources/HermesMuseModule.swift');
assert.ok(hermesMuseMod.split(/\r?\n/).length < 1200, 'HermesMuseModule.swift must stay under 1200 lines');
for (const swiftFile of fs.readdirSync(path.join(repoRoot, 'mobile/modules/hermes-muse/Sources'))) {
  if (!swiftFile.endsWith('.swift')) continue;
  const src = read(`mobile/modules/hermes-muse/Sources/${swiftFile}`);
  assert.ok(!src.includes('try!'), `${swiftFile} must contain zero try!`);
}

// 2. VoiceCallModal.tsx chat-stream caption mirror mutual exclusion
const voiceModal = read('mobile/src/components/VoiceCallModal.tsx');
assert.ok(voiceModal.includes('userCaptionTextRef'), 'userCaptionTextRef missing');
assert.ok(voiceModal.includes('Date.now() - lastWebRtcCaptionAtRef.current < 8000'), 'WebRTC suppression should be 8000ms');
assert.ok(!voiceModal.includes('[visible, voiceMode, officialConnected, messages, userCaptionText, assistantCaptionText, recordTranscriptTurn]'), 'caption state must not be in mirror effect deps');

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
assert.ok(spaceWv.includes('next.scrollView.bounces = !spaceMode'), 'fresh spaceMode WKWebView must disable outer bounce');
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

// Static Space CSS must be injected at end of </head> with !important root scroll rules
const spaceWebModalSrc = read('mobile/src/components/MuseSpaceWebModal.tsx');
assert.ok(spaceWebModalSrc.includes("replace(/<\\/head>/i, `${mobileCss}</head>`)"), 'MuseSpaceWebModal must inject mobileCss at end of </head>');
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
assert.ok(museNativeSrc.includes("'/api/idea-cards?colorIcons=true&pageSize=30'"), 'museNative must request colorIcons=true for ideas');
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

console.log('PASS: test-muse-hive-polish.cjs (all assertions passed)');
