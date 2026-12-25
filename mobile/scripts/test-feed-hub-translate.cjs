const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

function loadTsModule(filePath, mocks = {}) {
  const source = fs.readFileSync(filePath, 'utf8');
  const transpiled = ts.transpileModule(source, {
    fileName: filePath,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  }).outputText;
  const mod = { exports: {} };
  const req = spec => {
    if (Object.prototype.hasOwnProperty.call(mocks, spec)) return mocks[spec];
    throw new Error(`Unexpected require: ${spec}`);
  };
  vm.runInNewContext(`(function(require, module, exports){${transpiled}\n})`, {
    console, JSON, Promise, Set, Map, Array, Object, String, Number, Error, Boolean,
    RegExp, Math, URL, encodeURIComponent, decodeURIComponent, setTimeout, clearTimeout,
    AbortController,
  })(req, mod, mod.exports);
  return mod.exports;
}

async function run() {
  const root = path.resolve(__dirname, '..');

  // 1. feedTranslate language detection, Google primary, MyMemory fallback, and caching
  const ft = loadTsModule(path.join(root, 'src/feedTranslate.ts'));
  assert.equal(ft.needsChineseTranslation('Cognition brings its AI coding agent Devin to iPhone and iPad'), true);
  assert.equal(ft.needsChineseTranslation("China's DR001 returns to 1.25% as funding eases"), true);
  assert.equal(ft.needsChineseTranslation('科技 · PPT Master v8 generates native PowerPoint from any document'), true);
  assert.equal(ft.needsChineseTranslation('AfD民调领先，联盟党跌破20%'), false);
  assert.equal(ft.needsChineseTranslation('Kimi推出首个Flash模型K3.2 Flash'), false);
  assert.equal(ft.needsChineseTranslation('ROBOTIS带AI Sapiens与HX Friends去CES 2027'), false);
  assert.equal(ft.needsChineseTranslation('8000多个恶意 skills 占领 skills.sh 榜单投放 Windows 窃密程序'), false);
  assert.equal(ft.needsChineseTranslation('https://example.com/very/long/url/only'), false);

  let googleCalls = 0;
  const mockGoogleFetch = async url => {
    googleCalls += 1;
    assert.match(url, /translate\.googleapis\.com/);
    const q = new URL(url).searchParams.get('q') || '';
    return {
      ok: true,
      json: async () => [[[`[中]${q}`, q]]],
    };
  };

  const tr1 = await ft.translateFeedEntryToZh(
    {
      id: 'u1',
      kicker: 'AI News',
      title: 'Cognition brings Devin to iPhone and iPad',
      summary: 'Developers can now review pull requests and launch coding tasks on mobile.',
    },
    mockGoogleFetch,
  );
  assert.equal(tr1.title, '[中]Cognition brings Devin to iPhone and iPad');
  assert.equal(tr1.summary, '[中]Developers can now review pull requests and launch coding tasks on mobile.');
  assert.equal(tr1.provider, 'google');
  const callsAfterFirst = googleCalls;
  assert.ok(callsAfterFirst >= 2);

  // Repeat call must hit cache with 0 network calls
  const tr1Cached = await ft.translateFeedEntryToZh(
    {
      id: 'u1',
      kicker: 'AI News',
      title: 'Cognition brings Devin to iPhone and iPad',
      summary: 'Developers can now review pull requests and launch coding tasks on mobile.',
    },
    async () => { throw new Error('Should not refetch cached translation'); },
  );
  assert.deepEqual(tr1Cached, tr1);

  // Fallback to MyMemory when Google fails
  const mockFallbackFetch = async url => {
    if (url.includes('translate.googleapis.com')) throw new Error('Blocked');
    assert.match(url, /api\.mymemory\.translated\.net/);
    const q = new URL(url).searchParams.get('q') || '';
    return {
      ok: true,
      json: async () => ({ responseData: { translatedText: `[MM]${q}` } }),
    };
  };
  const tr2 = await ft.translateFeedEntryToZh(
    {
      id: 'u2',
      title: 'PPT Master v8 generates native PowerPoint from any document',
      summary: 'Supports slide themes, charts, and speaker notes automatically.',
    },
    mockFallbackFetch,
  );
  assert.equal(tr2.provider, 'mymemory');
  assert.equal(tr2.title, '[MM]PPT Master v8 generates native PowerPoint from any document');

  // 2. museNative parseMuseFeed image extraction + Meta linkshim unwrapping + media path normalization
  const museNativeSrc = fs.readFileSync(path.join(root, 'src/museNative.ts'), 'utf8');
  assert.match(museNativeSrc, /imageUrls\?:\s*string\[\];/);
  assert.match(museNativeSrc, /function unwrapMetaLinkShim/);
  assert.match(museNativeSrc, /function extractFeedImageUrls/);
  assert.match(museNativeSrc, /export function normalizeMuseFeedMediaPaths/);
  assert.match(museNativeSrc, /export async function fetchMuseFeedMediaUri/);

  // Test parseMuseFeed directly via harness require
  require('./helpers/native-screen-harness.cjs');
  const { parseMuseFeed, normalizeMuseFeedMediaPaths } = require('../src/museNative.ts');
  assert.deepEqual(
    normalizeMuseFeedMediaPaths('/feed/units/u123/media/hero.webp'),
    ['/api/feed/units/u123/media/hero.webp', '/feed/units/u123/media/hero.webp'],
  );

  const parsedFeed = parseMuseFeed({
    days: [{
      local_date: '2026-12-24',
      editions: [{
        generated_at_ms: 1798017000000,
        units: [
          {
            unit_id: 'unit-hero',
            title: 'PPT Master v8 generates native PowerPoint',
            body_md: 'Read [announcement](https://l.meta.ai/?u=https%3A%2F%2Fexample.com%2Fpost&h=abc) now.',
            attachment: {
              kind: 'carousel',
              image_urls: ['/feed/units/unit-hero/media/img1', '/feed/units/unit-hero/media/img2'],
            },
          },
          {
            unit_id: 'unit-single',
            title: 'ROBOTIS at CES 2027',
            body_md: 'New robot reveal ![photo](https://cdn.example.com/robot.jpg)',
            attachment: {
              kind: 'hero_image',
              hero_image_url: '/feed/units/unit-single/media/cover',
            },
          },
        ],
      }],
    }],
  });
  assert.equal(parsedFeed.length, 2);
  assert.equal(parsedFeed[0].sourceUrl, 'https://example.com/post');
  assert.deepEqual(parsedFeed[0].imageUrls, ['/feed/units/unit-hero/media/img1', '/feed/units/unit-hero/media/img2']);
  assert.deepEqual(parsedFeed[1].imageUrls, ['/feed/units/unit-single/media/cover', 'https://cdn.example.com/robot.jpg']);
  assert.equal(parsedFeed[1].summary, 'New robot reveal');

  // 3. MuseSpacesHubScreen integrates Feed tab, SWR feed cache, images lightbox, and MuseFeedCard
  const hubSrc = fs.readFileSync(path.join(root, 'src/screens/MuseSpacesHubScreen.tsx'), 'utf8');
  assert.match(hubSrc, /spaces-hub-tab-\$\{seg\.id\}/);
  assert.match(hubSrc, /id: 'feed'/);
  assert.match(hubSrc, /FEED_CACHE_KEY/);
  assert.match(hubSrc, /listMuseFeed\(acc\.accountId,\s*undefined,\s*\{\s*primaryOnly:\s*true\s*\}\)/);
  assert.match(hubSrc, /<MuseFeedCard/);
  assert.match(hubSrc, /lightboxImg/);

  // 4. MuseWorkspaceSheet primary nav bar prevents overflow (vertical icon-over-label + minWidth: 0 + overflow: hidden)
  const wsSrc = fs.readFileSync(path.join(root, 'src/components/MuseWorkspaceSheet.tsx'), 'utf8');
  assert.match(wsSrc, /primaryNavPill:\s*\{[\s\S]*minWidth:\s*0[\s\S]*overflow:\s*'hidden'[\s\S]*flexDirection:\s*'column'/);
  assert.match(wsSrc, /adjustsFontSizeToFit/);
  assert.match(wsSrc, /<MuseFeedCard/);

  // 5. Official Muse Spaces v2 protocol (/spaces/v2, /spaces/cvm/{slug}/, /spaces/{slug}/export.html) & chat space cards
  const { listMuseSpaces, fetchMuseSpaceHtml, isRenderableMuseImageUrl, normalizeMuseMediaPathForNoise } = require('../src/museNative.ts');
  const { museEventArtifacts } = require('../src/museEvents.ts');

  assert.equal(isRenderableMuseImageUrl('icon:coopicon?glyph=star&mask=circle'), false);
  assert.equal(isRenderableMuseImageUrl('https://abc.s.metaaiusercontent.com/icon.jpg'), true);
  assert.equal(isRenderableMuseImageUrl('/api/spaces/icons/badge.png'), true);
  assert.equal(isRenderableMuseImageUrl('sandbox:///workspace/spaces/demo/thumb.webp'), true);
  assert.equal(isRenderableMuseImageUrl('workspace/spaces/demo/icon.png'), true);
  assert.equal(normalizeMuseMediaPathForNoise('sandbox:///workspace/spaces/demo/thumb.webp'), '/fs/raw/workspace/spaces/demo/thumb.webp');
  assert.equal(normalizeMuseMediaPathForNoise('/workspace/spaces/demo/icon.png'), '/fs/raw/workspace/spaces/demo/icon.png');
  assert.equal(normalizeMuseMediaPathForNoise('/api/spaces/icons/calc.png'), '/api/spaces/icons/calc.png');
  assert.equal(normalizeMuseMediaPathForNoise('/spaces/cvm/demo/thumb.webp'), '/spaces/cvm/demo/thumb.webp');

  const gwCalls = [];
  const spaces = await listMuseSpaces(
    'acc-1',
    async (_acc, p, m) => {
      gwCalls.push(`${m} ${p}`);
      if (p.startsWith('/spaces/v2')) {
        return {
          status: 200,
          body: JSON.stringify({
            spaces: [
              {
                slug: 'daily-board',
                space_id: 'sp-1',
                name: '每日看板',
                image_url: 'icon:coopicon?glyph=grid',
                preview_image: {
                  version: '1',
                  icon_url: '/api/spaces/icons/calc.png',
                  thumbnail_url: '/spaces/cvm/daily-board/thumb.webp',
                  preview_card_url: '/spaces/cvm/daily-board/card.webp',
                },
                construction_status: 'completed',
                updated_at_ms: 1798018000000,
              },
              {
                slug: 'friend-tracker',
                name: '好友协作面板',
                is_shared: true,
                view_url: 'https://muse.ai/s/friend-tracker',
                updated_at_ms: 1798017000000,
              },
            ],
          }),
        };
      }
      return { status: 404, body: '{}' };
    },
  );
  assert.ok(gwCalls.some(c => c.includes('/spaces/v2?include_constructing=true')));
  assert.equal(spaces.length, 2);
  assert.equal(spaces[0].slug, 'daily-board');
  assert.equal(spaces[0].previewImageUrl, '/spaces/cvm/daily-board/card.webp');
  assert.equal(spaces[0].iconUrl, '/api/spaces/icons/calc.png');
  assert.equal(spaces[1].slug, 'friend-tracker');
  assert.equal(spaces[1].isShared, true);

  // Live clean ts-spaces build takes priority over CVM-wrapped HTML (data-hatch-cvm-bundle)
  const { isCvmWrappedSpaceHtml, fetchMuseSpaceMediaUri } = require('../src/museNative.ts');
  assert.equal(isCvmWrappedSpaceHtml('<script data-hatch-cvm-bundle>boot()</script>'), true);
  assert.equal(isCvmWrappedSpaceHtml('<!doctype html><html><body><h1>Counter</h1></body></html>'), false);

  const binOrder = [];
  const cvmHtmlRes = await fetchMuseSpaceHtml(
    'acc-1',
    { slug: 'shi-li-kong-jian' },
    async () => ({ status: 404, body: '' }),
    async (_acc, p) => {
      binOrder.push(p);
      if (p === '/fs/raw/workspace/ts-spaces/shi-li-kong-jian/.space-build/index.html') {
        const html = '<!doctype html><html><body><h1>你好 示例空間</h1></body></html>';
        return { status: 200, dataBase64: Buffer.from(html, 'utf8').toString('base64'), mimeType: 'text/html; charset=utf-8' };
      }
      return { status: 404, dataBase64: '', mimeType: 'application/octet-stream' };
    },
  );
  assert.deepEqual(binOrder, ['/fs/raw/workspace/ts-spaces/shi-li-kong-jian/.space-build/index.html']);
  assert.ok(cvmHtmlRes && cvmHtmlRes.html.includes('你好 示例空間'));

  // Skips CVM-wrapped /spaces/cvm/ response if clean standalone export.html or ts-spaces/index.html exists
  const wrappedFallbackRes = await fetchMuseSpaceHtml(
    'acc-1',
    { slug: 'daily-board' },
    async (_acc, p) => {
      if (p === '/spaces/daily-board/export.html') {
        return { status: 200, body: '<!doctype html><html><body><script data-hatch-cvm-bundle>1</script></body></html>' };
      }
      if (p === '/spaces/cvm/daily-board/') {
        return { status: 200, body: '<!doctype html><html><body><script data-hatch-cvm-bundle>2</script></body></html>' };
      }
      return { status: 404, body: '' };
    },
  );
  assert.ok(wrappedFallbackRes && wrappedFallbackRes.html.includes('data-hatch-cvm-bundle'));

  // Falls back to export.html when ts-spaces files are unavailable
  const htmlRes = await fetchMuseSpaceHtml('acc-1', { slug: 'daily-board' }, async (_acc, p) => {
    if (p === '/spaces/daily-board/export.html') {
      return { status: 200, body: '<!doctype html><html><body><h1>Daily Board</h1></body></html>' };
    }
    return { status: 404, body: '' };
  });
  assert.ok(htmlRes && htmlRes.html.includes('Daily Board'));

  // fetchMuseSpaceMediaUri falls back to live VM ts-spaces/icon.webp and space-versions/v1/preview.png
  const fallbackIconCalls = [];
  const iconFallback = await fetchMuseSpaceMediaUri(
    'acc-1',
    { slug: 'shi-li-kong-jian', kind: 'icon' },
    async (_acc, p) => {
      fallbackIconCalls.push(p);
      if (p === '/fs/raw/workspace/ts-spaces/shi-li-kong-jian/icon.webp') {
        return { status: 200, dataBase64: 'UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=', mimeType: 'image/webp' };
      }
      return { status: 404, dataBase64: '', mimeType: 'application/octet-stream' };
    },
  );
  assert.deepEqual(fallbackIconCalls, ['/fs/raw/workspace/ts-spaces/shi-li-kong-jian/icon.webp']);
  assert.ok(iconFallback && iconFallback.startsWith('data:image/webp;base64,'));

  const fallbackCoverCalls = [];
  const coverFallback = await fetchMuseSpaceMediaUri(
    'acc-1',
    { slug: 'shi-li-kong-jian', kind: 'cover' },
    async (_acc, p) => {
      fallbackCoverCalls.push(p);
      if (p === '/fs/raw/workspace/space-versions/shi-li-kong-jian/v1/preview.png') {
        return { status: 200, dataBase64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', mimeType: 'image/png' };
      }
      return { status: 404, dataBase64: '', mimeType: 'application/octet-stream' };
    },
  );
  assert.deepEqual(fallbackCoverCalls, ['/fs/raw/workspace/space-versions/shi-li-kong-jian/v1/preview.png']);
  assert.ok(coverFallback && coverFallback.startsWith('data:image/png;base64,'));

  // Peer connection-space URLs extract hostMuse/spaceId and try `_bundle` first
  const peerOrder = [];
  const peerRes = await fetchMuseSpaceHtml(
    'acc-1',
    { url: 'https://muse.ai/connection-space/muse1host/sp-uuid-123' },
    async () => ({ status: 404, body: '' }),
    async (_acc, p) => {
      peerOrder.push(p);
      if (p === '/peer-spaces/by-id/muse1host/sp-uuid-123/_bundle') {
        const html = '<!doctype html><html><body><h1>羊毛情报局</h1></body></html>';
        return { status: 200, dataBase64: Buffer.from(html, 'utf8').toString('base64'), mimeType: 'text/html' };
      }
      return { status: 404, dataBase64: '', mimeType: 'application/octet-stream' };
    },
  );
  assert.deepEqual(peerOrder, ['/peer-spaces/by-id/muse1host/sp-uuid-123/_bundle']);
  assert.ok(peerRes && peerRes.html.includes('羊毛情报局'));

  // Hub filters out hidden/internal dirs (.proposals) and stops resurrecting deleted chat cards after live sync
  assert.match(hubSrc, /function isHiddenOrInternalSpaceEntry/);
  assert.match(hubSrc, /syncedAccountIds/);
  assert.match(hubSrc, /width:\s*'100%',\s*\r?\n\s*height:\s*'100%'/);

  // Chat cards resolve Space icon/preview via spacesMetaIndex fallback + enable mobile responsive adaptation
  const { registerMuseSpacesMeta } = require('../src/museNative.ts');
  registerMuseSpacesMeta('acc-meta-test', [
    { id: 'sp-yangmao', name: '羊毛情报局', slug: 'yang-mao-qing-bao-ju', iconUrl: '/api/spaces/icons/coupon.png', isShared: true },
  ]);
  const metaIconCalls = [];
  const metaResolved = await fetchMuseSpaceMediaUri(
    'acc-meta-test',
    { title: '羊毛情报局', kind: 'icon' },
    async (_acc, p) => {
      metaIconCalls.push(p);
      if (p === '/api/spaces/icons/coupon.png') {
        return { status: 200, dataBase64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', mimeType: 'image/png' };
      }
      return { status: 404, dataBase64: '', mimeType: 'application/octet-stream' };
    },
  );
  assert.equal(metaIconCalls[0], '/api/spaces/icons/coupon.png');
  assert.ok(metaResolved && metaResolved.startsWith('data:image/png;base64,'));

  // fetchMuseFeedMediaUri resolves sandbox:// local paths via /fs/raw/... and sniffs PNG MIME
  const mediaCalls = [];
  const { fetchMuseFeedMediaUri } = require('../src/museNative.ts');
  const pngUri = await fetchMuseFeedMediaUri('acc-1', 'sandbox:///workspace/spaces/demo/icon.png', async (_acc, p) => {
    mediaCalls.push(p);
    return { status: 200, dataBase64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', mimeType: 'application/octet-stream' };
  });
  assert.deepEqual(mediaCalls, ['/fs/raw/workspace/spaces/demo/icon.png']);
  assert.ok(pngUri && pngUri.startsWith('data:image/png;base64,'));

  const spArts = museEventArtifacts({
    event_name: 'delta.presentation',
    payload: {
      presentation: {
        presentation_id: 'sp-card-1',
        kind: 'space_build_completed',
        data: {
          slug: 'daily-board',
          space_name: '每日看板',
          description: '汇总任务与灵感',
          construction_status: 'completed',
          image_url: 'icon:coopicon?glyph=grid',
          preview_image: { preview_card_url: '/spaces/cvm/daily-board/card.webp' },
          features: [{ title: '任务板', description: '拖拽排序' }],
        },
      },
    },
  });
  assert.equal(spArts.length, 1);
  assert.equal(spArts[0].cardType, 'space_build_completed');
  assert.equal(spArts[0].cardData.slug, 'daily-board');
  assert.equal(spArts[0].imageUrl, '/spaces/cvm/daily-board/card.webp');
  assert.deepEqual(spArts[0].cardData.features, ['任务板：拖拽排序']);

  const richSrc = fs.readFileSync(path.join(root, 'src/components/MuseRichCards.tsx'), 'utf8');
  assert.match(richSrc, /muse-space-open-\$\{artifact\.id\}/);
  assert.match(richSrc, /muse-space-build-\$\{artifact\.id\}/);
  assert.match(richSrc, /isHtmlTextPresent/);
  assert.match(richSrc, /enableSpaceTunnel/);
  assert.match(richSrc, /isMuseGlyphMaskIcon/);
  assert.match(richSrc, /enableMobileAdapt/);
  assert.match(richSrc, /ensureMuseSpacesMeta/);
  assert.match(richSrc, /!isHtmlDoc && \(onOpenQuickLook \|\| onSummarize\)/);
  assert.doesNotMatch(richSrc, /muse-doc-modal-copy/);
  assert.doesNotMatch(richSrc, /muse-doc-modal-share/);
  assert.match(hubSrc, /const sameAccount = winner\.accountId === other\.accountId;/);

  // Live authenticated MuseSpaceWebModal URL resolution for own & peer Spaces
  const { resolveMuseSpaceWebUrl, extractOwnedSpaceSlug } = require('../src/components/MuseSpaceWebModal.tsx');
  assert.equal(
    resolveMuseSpaceWebUrl({ slug: 'shi-li-kong-jian' }),
    'https://muse.ai/library/artifacts/shi-li-kong-jian',
  );
  assert.equal(
    resolveMuseSpaceWebUrl({ hostMuse: 'muse1host', spaceId: 'sp-123' }),
    'https://muse.ai/connection-space/muse1host/sp-123',
  );
  assert.equal(
    resolveMuseSpaceWebUrl({ hostMuse: 'muse1host', slug: 'yang-mao-qing-bao-ju' }),
    'https://muse.ai/connection-space/muse1host/yang-mao-qing-bao-ju',
  );
  assert.equal(
    resolveMuseSpaceWebUrl({ url: 'https://muse.ai/connection-space/muse1host/sp-123' }),
    'https://muse.ai/connection-space/muse1host/sp-123',
  );
  assert.equal(extractOwnedSpaceSlug('https://muse.ai/library/artifacts/ce-shi-kong-jian'), 'ce-shi-kong-jian');
  assert.equal(extractOwnedSpaceSlug('https://muse.ai/connection-space/muse1host/sp-123'), undefined);
  assert.match(hubSrc, /<MuseSpaceWebModal/);
  assert.match(hubSrc, /museAccountKey/);
  assert.match(hubSrc, /autoLoadedKeyRef/);
  assert.match(hubSrc, /memorySyncedAccountIds/);
  assert.match(hubSrc, /muse-spaces-cache\.v2/);
  assert.match(hubSrc, /Two-phase progressive fetch/);

  // 6. Static Space fast-path + LRU cache + runtime/hasServerActions + iOS 17 vertical scroll & warm pool
  const {
    parseMuseSpaceSummaries,
    isSelfContainedStaticSpaceHtml,
    fetchMuseStaticSpaceFast,
    getCachedMuseStaticSpaceHtml,
    clearCachedMuseStaticSpaceHtml,
  } = require('../src/museNative.ts');

  const metaParsed = parseMuseSpaceSummaries({
    spaces: [
      { slug: 'fast-calc', name: '计算器', runtime: 'static', has_server_actions: false },
      { slug: 'server-app', name: '动态应用', runtime: 'node', has_server_actions: true },
    ],
  });
  assert.equal(metaParsed[0].runtime, 'static');
  assert.equal(metaParsed[0].hasServerActions, false);
  assert.equal(metaParsed[1].runtime, 'node');
  assert.equal(metaParsed[1].hasServerActions, true);

  assert.equal(
    isSelfContainedStaticSpaceHtml('<!doctype html><html><head><style>body{color:#fff}</style></head><body><h1>Hello</h1><script>console.log(1)</script></body></html>'),
    true,
  );
  assert.equal(
    isSelfContainedStaticSpaceHtml('<!doctype html><html><head><link rel="stylesheet" href="https://cdn.example.com/a.css"></head><body><h1>CDN</h1></body></html>'),
    true,
  );
  assert.equal(
    isSelfContainedStaticSpaceHtml('<!doctype html><html><head><script type="module" src="./assets/index-123.js"></script></head><body><div id="root"></div></body></html>'),
    false,
  );
  assert.equal(
    isSelfContainedStaticSpaceHtml('<!doctype html><html><head><link rel="stylesheet" href="/assets/app.css"></head><body><div>Bundle</div></body></html>'),
    false,
  );
  assert.equal(
    isSelfContainedStaticSpaceHtml('<!doctype html><html><body><script data-hatch-cvm-bundle>boot()</script></body></html>'),
    false,
  );

  let fastBinCalls = 0;
  clearCachedMuseStaticSpaceHtml('acc-fast', 'fast-calc');
  const fastFirst = await fetchMuseStaticSpaceFast('acc-fast', 'fast-calc', {
    binaryFn: async (_acc, p) => {
      fastBinCalls += 1;
      if (p === '/fs/raw/workspace/ts-spaces/fast-calc/.space-build/index.html') {
        const html = '<!doctype html><html><body><h1>Fast Space</h1></body></html>';
        return { status: 200, dataBase64: Buffer.from(html, 'utf8').toString('base64'), mimeType: 'text/html' };
      }
      return { status: 404, dataBase64: '', mimeType: 'application/octet-stream' };
    },
  });
  assert.ok(fastFirst && fastFirst.cached === false && fastFirst.html.includes('Fast Space'));
  assert.equal(fastBinCalls, 1);
  assert.ok(getCachedMuseStaticSpaceHtml('acc-fast', 'fast-calc'));

  // Repeat call hits LRU cache with 0 network calls
  const fastSecond = await fetchMuseStaticSpaceFast('acc-fast', 'fast-calc', {
    binaryFn: async () => { throw new Error('Should not hit network on warm static cache'); },
  });
  assert.ok(fastSecond && fastSecond.cached === true && fastSecond.html.includes('Fast Space'));

  // Multi-file Vite build early-exits in 1 call so live WebView takes over immediately
  let viteCalls = 0;
  const viteRes = await fetchMuseStaticSpaceFast('acc-fast', 'vite-bundle', {
    binaryFn: async () => {
      viteCalls += 1;
      const html = '<!doctype html><html><head><script type="module" src="./assets/index.js"></script></head><body><div id="root"></div></body></html>';
      return { status: 200, dataBase64: Buffer.from(html, 'utf8').toString('base64'), mimeType: 'text/html' };
    },
  });
  assert.equal(viteRes, null);
  assert.equal(viteCalls, 1);

  const webViewSwift = fs.readFileSync(path.join(root, 'modules/hermes-muse/Sources/MuseAccountWebView.swift'), 'utf8');
  assert.match(webViewSwift, /(?:private )?final class MuseSpaceWebPool/);
  assert.match(webViewSwift, /didReceiveMemoryWarningNotification/);
  assert.match(webViewSwift, /next\.scrollView\.isScrollEnabled = true/);
  assert.match(webViewSwift, /next\.scrollView\.canCancelContentTouches = true/);
  assert.doesNotMatch(webViewSwift, /scrollView\.isScrollEnabled = !spaceMode/);
  assert.doesNotMatch(webViewSwift, /scrollView\.canCancelContentTouches = !spaceMode/);
  assert.match(webViewSwift, /spaceSubframeScrollScript/);
  assert.match(webViewSwift, /WKUserScript\(source: spaceSubframeScrollScript, injectionTime: \.atDocumentEnd, forMainFrameOnly: false\)/);
  assert.match(webViewSwift, /overflow-y:auto!important;-webkit-overflow-scrolling:touch!important/);
  assert.doesNotMatch(webViewSwift, /\btry!/);

  const spaceModalSrc = fs.readFileSync(path.join(root, 'src/components/MuseSpaceWebModal.tsx'), 'utf8');
  assert.match(spaceModalSrc, /fetchMuseStaticSpaceFast/);
  assert.match(spaceModalSrc, /getCachedMuseStaticSpaceHtml/);
  assert.match(spaceModalSrc, /preparedStoreIdCache/);
  assert.match(spaceModalSrc, /key=\{storeId\}/);
  assert.match(spaceModalSrc, /onBrowserState=/);

  // 7. Full-screen MuseLibraryScreen (Library/Ideas/Goals/Feed parity) & virtualized MuseSpacesHubScreen
  const {
    parseMuseIdeas,
    executeMuseIdeaCard,
    sendMuseIdeaFeedback,
    resetMuseIdeas,
    listMuseLibraryMedia,
    pinMuseArtifact,
    removeMuseArtifact,
    deleteMuseSpace,
    deleteMusePodcastEpisode,
    deleteMuseFeedUnit,
    getMuseFeedPrompt,
    updateMuseFeedPrompt,
  } = require('../src/museNative.ts');
  const { listMuseGoalActions, reorderMuseGoal } = require('../src/museGoals.ts');

  const parsedIdeas = parseMuseIdeas({
    sections: [
      {
        title: '效率提升',
        cards: [
          {
            id: 'idea-1',
            title: '每日 AI 简报自动化',
            summary: '自动汇总科技动态并生成播客',
            media_handle: 'h-abc',
            how_it_works: '每天 8 点抓取并整理',
            pack_items: [{ id: 'p1', title: '每日简报任务', kind: 'Automation' }],
          },
        ],
      },
    ],
  });
  assert.equal(parsedIdeas.length, 1);
  assert.equal(parsedIdeas[0].section, '效率提升');
  assert.equal(parsedIdeas[0].iconUrl, '/api/idea-cards/media/h-abc');
  assert.equal(parsedIdeas[0].packItems?.length, 1);

  const rpcLog = [];
  const mockRpc = async (_acc, p, m, b) => {
    rpcLog.push(`${m} ${p}`);
    if (p === '/api/idea-cards/idea-1/execute') return { status: 200, body: JSON.stringify({ session_id: 's-new' }) };
    if (p === '/api/ideas/idea-1/feedback') {
      assert.match(String(b), /feedback_down/);
      return { status: 200, body: '{}' };
    }
    if (p === '/api/ideas/reset') return { status: 200, body: '{}' };
    if (p === '/fs/library') {
      return {
        status: 200,
        body: JSON.stringify({
          entries: [
            { name: 'hero.png', path: 'workspace/media/hero.png', kind: 'image' },
            { name: 'clip.mp4', path: 'workspace/media/clip.mp4', kind: 'file' },
          ],
        }),
      };
    }
    if (p === '/api/artifacts/pin') return { status: 200, body: '{}' };
    if (p === '/artifacts/remove') return { status: 200, body: '{}' };
    if (p.startsWith('/spaces/v2/demo-slug')) return { status: 200, body: '{}' };
    if (p === '/api/podcasts/episodes/ep-1') return { status: 200, body: '{}' };
    if (p === '/api/feed/units/u-99') return { status: 200, body: '{}' };
    if (p === '/api/feed/prompt' && m === 'GET') return { status: 200, body: JSON.stringify({ prompt: 'Focus on iOS & AI' }) };
    if (p === '/api/feed/prompt' && m === 'PATCH') return { status: 200, body: '{}' };
    if (p.startsWith('/activity/goals/g-1/actions')) return { status: 200, body: JSON.stringify({ actions: [{ id: 'a1', title: '完成本周打卡' }] }) };
    if (p === '/goals/g-2/order') return { status: 200, body: '{}' };
    return { status: 404, body: '{}' };
  };

  const execRes = await executeMuseIdeaCard('acc-1', 'idea-1', { mode: 'full' }, mockRpc);
  assert.equal(execRes.ok, true);
  assert.equal(execRes.sessionId, 's-new');
  assert.equal(await sendMuseIdeaFeedback('acc-1', 'idea-1', 'feedback_down', undefined, mockRpc), true);
  assert.equal(await resetMuseIdeas('acc-1', mockRpc), true);
  const imgsOnly = await listMuseLibraryMedia('acc-1', 'images', mockRpc);
  const vidsOnly = await listMuseLibraryMedia('acc-1', 'video', mockRpc);
  assert.equal(imgsOnly.length, 1);
  assert.equal(imgsOnly[0].name, 'hero.png');
  assert.equal(vidsOnly.length, 1);
  assert.equal(vidsOnly[0].name, 'clip.mp4');
  assert.equal(await pinMuseArtifact('acc-1', 'workspace/a.md', true, mockRpc), true);
  assert.equal(await removeMuseArtifact('acc-1', 'workspace/a.md', mockRpc), true);
  assert.equal(await deleteMuseSpace('acc-1', 'demo-slug', false, mockRpc), true);
  assert.equal(await deleteMusePodcastEpisode('acc-1', 'ep-1', mockRpc), true);
  assert.equal(await deleteMuseFeedUnit('acc-1', 'u-99', mockRpc), true);
  assert.equal(await getMuseFeedPrompt('acc-1', mockRpc), 'Focus on iOS & AI');
  assert.equal(await updateMuseFeedPrompt('acc-1', 'Updated prompt', mockRpc), true);
  const goalActs = await listMuseGoalActions('acc-1', 'g-1', 10, mockRpc);
  assert.equal(goalActs.length, 1);
  assert.equal(goalActs[0].title, '完成本周打卡');
  assert.equal(await reorderMuseGoal('acc-1', 'g-2', { parentGoalId: 'g-1' }, mockRpc), true);

  // Non-floating full-screen MuseLibraryScreen route + ChatScreen composer quick bar wiring
  const navSrc = fs.readFileSync(path.join(root, 'src/nav.ts'), 'utf8');
  const appSrc = fs.readFileSync(path.join(root, 'App.tsx'), 'utf8');
  const chatSrc = fs.readFileSync(path.join(root, 'src/screens/ChatScreen.tsx'), 'utf8');
  const libSrc = fs.readFileSync(path.join(root, 'src/screens/MuseLibraryScreen.tsx'), 'utf8');
  const goalsPanelSrc = fs.readFileSync(path.join(root, 'src/components/MuseGoalsPanel.tsx'), 'utf8');
  assert.match(navSrc, /MuseLibrary:\s*\{/);
  assert.match(appSrc, /<Stack\.Screen name="MuseLibrary" component=\{MuseLibraryScreen\}/);
  assert.match(chatSrc, /id: 'library', label: t\('资源库'\)/);
  assert.match(chatSrc, /navigation\.navigate\('MuseLibrary'/);
  assert.match(libSrc, /<Page\b/);
  assert.match(libSrc, /muse-lib-tab-/);
  assert.match(libSrc, /executeMuseIdeaCard/);
  assert.match(libSrc, /updateMuseFeedPrompt/);
  assert.match(libSrc, /listMuseLibraryMedia/);
  assert.match(goalsPanelSrc, /GOAL_CATEGORY_PRESETS/);
  assert.match(goalsPanelSrc, /listMuseGoalActions/);
  assert.match(goalsPanelSrc, /muse-goal-rename-/);

  // Virtualized FlatList + memoized cards in MuseSpacesHubScreen for smooth 60fps scrolling
  assert.match(hubSrc, /<FlatList\b/);
  assert.match(hubSrc, /removeClippedSubviews/);
  assert.match(hubSrc, /const VisualSpaceCard = memo\(/);
  assert.match(hubSrc, /const MiniAccountAvatar = memo\(/);

  console.log('test-feed-hub-translate: all 7 groups passed');
}

run().catch(err => {
  console.error(err);
  process.exit(1);
});
