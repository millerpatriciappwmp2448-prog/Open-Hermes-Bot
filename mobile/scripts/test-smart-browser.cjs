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
  const fn = vm.runInNewContext(`(function(require, module, exports){${transpiled}\n})`, {
    console, URL, JSON, Promise, Set, Map, Array, Object, String, Number, Error, Boolean,
  });
  fn(req, mod, mod.exports);
  return mod.exports;
}

async function run() {
  const safariCalls = [];
  const externalCalls = [];
  const mod = loadTsModule(path.resolve(__dirname, '../src/smartBrowser.ts'), {
    'react-native': {
      Platform: { OS: 'ios' },
      Linking: { openURL: async u => { externalCalls.push(u); } },
    },
    './museNative': {
      museNative: {
        presentSafariAuth: async u => {
          safariCalls.push(u);
          return { dismissed: true };
        },
      },
    },
  });

  // 1. Meta/Muse linkshim unwrapping
  assert.equal(
    mod.unwrapLinkShim('https://l.meta.ai/?u=https%3A%2F%2Ftechcrunch.com%2F2026%2Fdevin&h=abc123'),
    'https://techcrunch.com/2026/devin',
  );

  // 2. General news/docs open in native SFSafariViewController (X / Telegram style)
  {
    const c = mod.classifySmartUrl('https://l.meta.ai/?u=https%3A%2F%2Ftechcrunch.com%2F2026%2Fdevin&h=abc123');
    assert.equal(c.target, 'in_app_safari');
    assert.equal(c.resolvedUrl, 'https://techcrunch.com/2026/devin');
  }

  // 3. Universal Link native apps & custom schemes open externally
  for (const u of [
    'https://x.com/elonmusk/status/123',
    'https://t.me/telegram',
    'https://maps.apple.com/?q=Shanghai',
    'https://apps.apple.com/app/id123',
    'https://youtube.com/watch?v=abc',
    'https://www.instagram.com/reel/abc',
    'mailto:test@example.com',
    'tel:10086',
    'https://example.com/app.ipa',
    'https://checkout.stripe.com/c/pay/cs_123',
  ]) {
    const c = mod.classifySmartUrl(u);
    assert.equal(c.target, 'external', `Expected external for ${u}, got ${c.target}`);
  }

  // 4. Google / Apple / Microsoft OAuth must route to SFSafariViewController (never blocked WKWebView)
  for (const u of [
    'https://accounts.google.com/o/oauth2/v2/auth?client_id=123',
    'https://appleid.apple.com/auth/authorize?client_id=abc',
    'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
  ]) {
    assert.equal(mod.isWkWebViewBlockedOAuthUrl(u), true);
    assert.equal(mod.classifySmartUrl(u, { hasMuseAccount: true, isOAuthFlow: true }).target, 'in_app_safari');
  }

  // 5. Muse authenticated pages keep account-isolated muse_webview when bound
  {
    const c1 = mod.classifySmartUrl('https://muse.ai/connectors/connect/gmail', { hasMuseAccount: true });
    assert.equal(c1.target, 'muse_webview');
    const c2 = mod.classifySmartUrl('/connections', { hasMuseAccount: true });
    assert.equal(c2.target, 'muse_webview');
    assert.equal(c2.resolvedUrl, 'https://muse.ai/connections');
    const c3 = mod.classifySmartUrl('https://muse.ai/about', { hasMuseAccount: false });
    assert.equal(c3.target, 'in_app_safari');
  }

  // 6. openSmartUrl actually dispatches to Safari sheet, Linking, or Muse callback & fires onSafariDismissed
  let dismissedCount = 0;
  let webViewUrl = '';
  await mod.openSmartUrl('https://docs.python.org/3/', { onSafariDismissed: () => { dismissedCount += 1; } });
  await mod.openSmartUrl('https://t.me/somechannel');
  await mod.openSmartUrl('https://muse.ai/connectors', {
    hasMuseAccount: true,
    onOpenMuseWebView: u => { webViewUrl = u; },
  });
  assert.deepEqual(safariCalls, ['https://docs.python.org/3/']);
  assert.equal(dismissedCount, 1);
  assert.deepEqual(externalCalls, ['https://t.me/somechannel']);
  assert.equal(webViewUrl, 'https://muse.ai/connectors');

  // 7. Swift MuseAccountWebView forwards custom app URL schemes instead of dropping them
  const swiftWv = fs.readFileSync(
    path.resolve(__dirname, '../modules/hermes-muse/Sources/MuseAccountWebView.swift'),
    'utf8',
  );
  assert.match(swiftWv, /UIApplication\.shared\.open\(url/);

  console.log('test-smart-browser: all 7 groups passed');
}

run().catch(err => {
  console.error(err);
  process.exit(1);
});
