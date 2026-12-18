const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const React = require('react');
const { create, act } = require('react-test-renderer');
const harness = require('./helpers/native-screen-harness.cjs');

require.extensions['.ts'] = (module, filename) => {
  module._compile(
    ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText,
    filename,
  );
};

require.extensions['.tsx'] = (module, filename) => {
  module._compile(
    ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.ReactJSX,
      },
    }).outputText,
    filename,
  );
};

const {
  resolveMuseConnectorIconSource,
  isMuseSvgUrl,
  decodeSvgDataUri,
  getMuseConnectorBrandStyle,
  isLikelyMuseOAuthCallbackUrl,
  buildMuseConnectorDeepLink,
} = require('../src/museConnectorHelpers.ts');

const {
  parseMuseConnectors,
  parseMuseConnectorConnectAction,
  getMuseConnectorConnectInfo,
  connectMuseConnectorUsernamePassword,
  linkMuseConnectorAccount,
  connectMuseConnectorDirect,
  reconnectMuseConnector,
  listMuseConnectorAccounts,
  unlinkMuseConnectorAccount,
  listMuseCustomConnectors,
  registerMuseCustomConnector,
  deleteMuseCustomConnector,
  museNative,
} = require('../src/museNative.ts');

async function main() {
  // 1. Icon URL / slug / inline SVG resolution
  assert.deepEqual(
    resolveMuseConnectorIconSource({ icon_url: '/icons/gmail.svg' }),
    { iconUrl: 'https://muse.ai/icons/gmail.svg' },
  );
  assert.deepEqual(
    resolveMuseConnectorIconSource({ iconUrl: '//cdn.muse.ai/icons/github.png' }),
    { iconUrl: 'https://cdn.muse.ai/icons/github.png' },
  );
  assert.deepEqual(
    resolveMuseConnectorIconSource({ icon: 'data:image/svg+xml;utf8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%3E%3C%2Fsvg%3E' }),
    { iconUrl: 'data:image/svg+xml;utf8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%3E%3C%2Fsvg%3E' },
  );
  assert.deepEqual(
    resolveMuseConnectorIconSource({ icon: '<svg viewBox="0 0 24 24"></svg>' }),
    { inlineSvg: '<svg viewBox="0 0 24 24"></svg>' },
  );
  assert.deepEqual(
    resolveMuseConnectorIconSource({ icon: 'google_calendar' }),
    { iconSlug: 'google_calendar' },
  );

  assert.equal(isMuseSvgUrl('https://muse.ai/icons/gmail.svg?v=2'), true);
  assert.equal(isMuseSvgUrl('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='), true);
  assert.equal(isMuseSvgUrl('https://cdn.example.com/icon.png'), false);
  assert.equal(decodeSvgDataUri('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='), '<svg></svg>');

  // 2. Brand style lookup & deterministic fallback
  const gmailBrand = getMuseConnectorBrandStyle({ id: 'gmail', name: 'Gmail' });
  assert.equal(gmailBrand.vectorKey, 'gmail');
  assert.equal(gmailBrand.glyph, 'M');

  const calBrand = getMuseConnectorBrandStyle({ id: 'cal', name: 'Google 日历' });
  assert.equal(calBrand.vectorKey, 'calendar');

  const githubBrand = getMuseConnectorBrandStyle({ id: 'github', name: 'GitHub' });
  assert.equal(githubBrand.vectorKey, 'github');

  const notionBrand = getMuseConnectorBrandStyle({ id: 'notion', name: 'Notion' });
  assert.equal(notionBrand.glyph, 'N');

  const metaBrand = getMuseConnectorBrandStyle({ id: 'meta_business', name: 'Meta 商务管理平台' });
  assert.equal(metaBrand.vectorKey, 'meta');

  const mfBrand = getMuseConnectorBrandStyle({ id: 'money_forward', name: 'マネーフォワード ME' });
  assert.equal(mfBrand.glyph, 'MF');

  const museMailBrand = getMuseConnectorBrandStyle({ id: 'muse_mail', name: 'Muse 邮箱' });
  assert.equal(museMailBrand.vectorKey, 'mail');

  const unknownBrandA = getMuseConnectorBrandStyle({ id: 'acme_cloud', name: 'Acme Cloud' });
  const unknownBrandB = getMuseConnectorBrandStyle({ id: 'acme_cloud', name: 'Acme Cloud' });
  assert.equal(unknownBrandA.bg, unknownBrandB.bg);
  assert.equal(unknownBrandA.glyph, 'AC');
  assert.ok(unknownBrandA.bg.startsWith('#') && unknownBrandA.glyph.length >= 1);

  // 3. parseMuseConnectors icon + link URL extraction & featured/categories merge
  const parsedList = parseMuseConnectors({
    featured: [{ id: 'gmail', name: 'Gmail', state: 'connected' }],
    categories: [
      {
        id: 'prod',
        title: '效率提升',
        connectors: [
          {
            id: 'gmail',
            name: 'Gmail',
            state: 'connected',
            icon_url: '/icons/gmail.svg',
            consent: { account_center: { consent_url: '/consent/gmail' } },
          },
          {
            id: 'notion',
            name: 'Notion',
            state: 'disconnected',
            icon: 'notion',
            link_url: 'https://api.notion.com/v1/oauth/authorize',
          },
        ],
      },
    ],
  });
  assert.equal(parsedList.length, 2);
  assert.equal(parsedList[0].iconUrl, 'https://muse.ai/icons/gmail.svg');
  assert.equal(parsedList[0].consentUrl, 'https://muse.ai/consent/gmail');
  assert.equal(parsedList[0].category, '效率提升');
  assert.equal(parsedList[1].iconSlug, 'notion');
  assert.equal(parsedList[1].connectUrl, 'https://api.notion.com/v1/oauth/authorize');

  // 4. parseMuseConnectorConnectAction across all variants
  assert.deepEqual(
    parseMuseConnectorConnectAction({ action: { type: 'oauth', url: 'https://accounts.google.com/o/oauth2' } }, 'gmail'),
    { type: 'oauth', rawType: 'oauth', url: 'https://accounts.google.com/o/oauth2', provider: 'gmail' },
  );
  assert.deepEqual(
    parseMuseConnectorConnectAction({ result: { action: { type: 'direct_oauth', link_url: '/connect/github' } } }, 'github'),
    { type: 'oauth', rawType: 'direct_oauth', url: 'https://muse.ai/connect/github', provider: 'github' },
  );
  const upAction = parseMuseConnectorConnectAction({ action: { type: 'username_password', provider: 'opentable' } }, 'opentable');
  assert.equal(upAction.type, 'username_password');
  assert.equal(upAction.form.fields.length, 2);
  assert.equal(upAction.form.fields[0].name, 'username');
  assert.equal(upAction.form.fields[1].name, 'password');

  const customUpAction = parseMuseConnectorConnectAction({
    action: {
      type: 'credentials',
      form: {
        title: 'Login',
        fields: [
          { name: 'email', label: 'Email', type: 'email' },
          { name: 'secret', label: 'PIN', type: 'password' },
        ],
      },
    },
  }, 'custom_crm');
  assert.equal(customUpAction.type, 'username_password');
  assert.equal(customUpAction.form.fields[0].name, 'email');
  assert.equal(customUpAction.form.fields[1].type, 'password');

  // 5. getMuseConnectorConnectInfo fallbacks: /accounts/link then web_setup (never dead-ends)
  const calls = [];
  const mockSvc = async (_acc, service, reqPath, method, body) => {
    calls.push({ service, reqPath, method, body });
    if (reqPath.startsWith('/connectors/instagram/connect/info')) {
      return { status: 200, body: JSON.stringify({ action: { type: 'none' } }) };
    }
    if (reqPath.startsWith('/connectors/instagram/accounts/link')) {
      return { status: 200, body: JSON.stringify({ link_url: 'https://accountscenter.instagram.com/oauth' }) };
    }
    if (reqPath.startsWith('/connectors/custom_no_link/connect/info')) {
      return { status: 200, body: JSON.stringify({ action: { type: 'none' } }) };
    }
    if (reqPath.startsWith('/connectors/custom_no_link/accounts/link')) {
      return { status: 404, body: '{}' };
    }
    if (reqPath.startsWith('/connectors/custom_no_link?')) {
      return { status: 404, body: '{}' };
    }
    if (reqPath === '/username_password_auth/callback') {
      return { status: 404, body: '{}' };
    }
    if (reqPath === '/v1/credentials/capture') {
      return { status: 200, body: JSON.stringify({ credential_id: 'cred-1' }) };
    }
    if (reqPath === '/connectors/meta_business/connect') {
      return { status: 200, body: JSON.stringify({ ok: true, connected: true }) };
    }
    return { status: 200, body: '{}' };
  };
  museNative.gatewayServiceRequest = mockSvc;
  museNative.gatewayRequest = async (acc, p, m, b) => mockSvc(acc, 'daemon', p, m, b);

  const igAction = await getMuseConnectorConnectInfo('acc-1', 'instagram', 'sess-1');
  assert.equal(igAction.type, 'oauth');
  assert.equal(igAction.url, 'https://accountscenter.instagram.com/oauth');

  const webAction = await getMuseConnectorConnectInfo('acc-1', 'custom_no_link', 'sess-1');
  assert.equal(webAction.type, 'web_setup');
  assert.equal(webAction.url, 'https://muse.ai/connectors/connect/custom_no_link');

  // 5b. Deep links, multi-account management, 409 deep-link fallback, custom connectors, and Swift routing
  assert.equal(buildMuseConnectorDeepLink('notion', 'connect'), 'https://muse.ai/connectors/connect/notion');
  assert.equal(buildMuseConnectorDeepLink('meta_business', 'connect'), 'https://muse.ai/connect/consent?service=meta_business');
  assert.equal(buildMuseConnectorDeepLink('instagram', 'connect'), 'https://muse.ai/connect/ac?service=instagram');
  assert.equal(buildMuseConnectorDeepLink('gmail', 'reconnect', 'ga-1'), 'https://muse.ai/connectors/reconnect/gmail/ga-1');
  assert.equal(buildMuseConnectorDeepLink('gmail', 'add_account'), 'https://muse.ai/connectors/gmail/accounts/link');

  const withAccounts = parseMuseConnectors({
    connectors: [
      {
        id: 'gmail',
        name: 'Gmail',
        state: 'connected',
        accounts: [{ id: 'ga-1', label: 'alice@gmail.com', status: 'connected' }],
      },
    ],
  });
  assert.equal(withAccounts[0].accounts?.length, 1);
  assert.equal(withAccounts[0].accounts?.[0].label, 'alice@gmail.com');
  assert.equal(withAccounts[0].accounts?.[0].connected, true);

  const fullCalls = [];
  const fullSvc = async (_acc, service, reqPath, method, body) => {
    fullCalls.push({ service, reqPath, method, body });
    if (reqPath === '/connectors/slack/reconnect') {
      return { status: 409, body: JSON.stringify({ code: 'account_reconnect_required' }) };
    }
    if (reqPath === '/connectors/slack/accounts') {
      return { status: 200, body: JSON.stringify({ accounts: [{ id: 'sl-1', label: 'Work', status: 'needs_reauth' }] }) };
    }
    if (reqPath === '/connectors/slack/accounts/sl-1/reconnect') {
      return { status: 404, body: '{}' };
    }
    if (reqPath === '/connectors/slack' || reqPath.startsWith('/connectors/slack?')) {
      return { status: 200, body: JSON.stringify({ connector: { id: 'slack', name: 'Slack' } }) };
    }
    if (reqPath === '/v1/custom-connectors/list') {
      return { status: 200, body: JSON.stringify({ connectors: [{ id: 'cc-1', name: 'Internal MCP', endpoint: 'https://mcp.example.com', status: 'active' }] }) };
    }
    return { status: 200, body: '{}' };
  };
  museNative.gatewayServiceRequest = fullSvc;
  museNative.gatewayRequest = async (acc, p, m, b) => fullSvc(acc, 'daemon', p, m, b);

  const recFallback = await reconnectMuseConnector('acc-1', 'slack', 'sess-1');
  assert.equal(recFallback.linkUrl, 'https://muse.ai/connectors/reconnect/slack/sl-1');

  const listedAccounts = await listMuseConnectorAccounts('acc-1', 'slack');
  assert.equal(listedAccounts[0].needsReauth, true);
  await unlinkMuseConnectorAccount('acc-1', 'slack', 'sl-1');
  assert.ok(fullCalls.some(c => c.reqPath === '/connectors/slack/accounts/sl-1/unlink'));

  const customs = await listMuseCustomConnectors('acc-1');
  assert.equal(customs[0].isCustom, true);
  assert.equal(customs[0].name, 'Internal MCP');
  await registerMuseCustomConnector('acc-1', { name: 'My Tool', endpoint: 'https://tool.example.com/sse' });
  assert.ok(fullCalls.some(c => c.service === 'authd' && c.reqPath === '/v1/custom-connectors/register'));
  await deleteMuseCustomConnector('acc-1', 'cc-1');
  assert.ok(fullCalls.some(c => c.service === 'authd' && c.reqPath === '/v1/custom-connectors/delete'));

  const swiftOps = fs.readFileSync(path.resolve(__dirname, '../modules/hermes-muse/Sources/MuseModuleOperations.swift'), 'utf8');
  assert.match(swiftOps, /clean\.hasPrefix\("\/v1\/custom-connectors"\)/);
  assert.match(swiftOps, /clean\.hasPrefix\("\/oauth\/callback"\)/);
  assert.match(swiftOps, /clean\.hasPrefix\("\/api\/foa_auth\/callback"\)/);
  assert.match(swiftOps, /clean == "\/permissions"/);

  museNative.gatewayServiceRequest = mockSvc;
  museNative.gatewayRequest = async (acc, p, m, b) => mockSvc(acc, 'daemon', p, m, b);

  // Username/password fallback to /v1/credentials/capture
  await connectMuseConnectorUsernamePassword('acc-1', 'opentable', { username: 'a@b.com', password: 'pw' }, 'sess-1');
  assert.ok(calls.some(c => c.service === 'authd' && c.reqPath === '/username_password_auth/callback'));
  assert.ok(calls.some(c => c.service === 'authd' && c.reqPath === '/v1/credentials/capture'));

  await linkMuseConnectorAccount('acc-1', 'instagram', 'sess-1');
  await connectMuseConnectorDirect('acc-1', 'meta_business', 'sess-1');
  assert.ok(calls.some(c => c.service === 'daemon' && c.reqPath === '/connectors/meta_business/connect'));

  // 6. OAuth callback URL detection
  assert.equal(isLikelyMuseOAuthCallbackUrl('https://muse.ai/', false), false);
  assert.equal(isLikelyMuseOAuthCallbackUrl('https://muse.ai/oauth/callback?code=123', false), true);
  assert.equal(isLikelyMuseOAuthCallbackUrl('https://muse.ai/settings?tab=connectors', true), true);
  assert.equal(isLikelyMuseOAuthCallbackUrl('https://accounts.google.com/signin', true), false);

  // 7. Static + UI checks on MuseWorkspaceSheet
  const wsSource = fs.readFileSync(path.resolve(__dirname, '../src/components/MuseWorkspaceSheet.tsx'), 'utf8');
  assert.equal(wsSource.includes('暂不支持一键授权'), false, 'Legacy dead-end alert must be removed');
  assert.ok(wsSource.includes('<MuseConnectorIcon'), 'MuseConnectorIcon must be rendered');
  assert.ok(wsSource.includes('<MuseConnectorAuthOverlay'), 'MuseConnectorAuthOverlay must be rendered');

  const overlaySource = fs.readFileSync(path.resolve(__dirname, '../src/components/MuseConnectorAuthOverlay.tsx'), 'utf8');
  assert.equal(/<\s*Modal\b/.test(overlaySource), false, 'Must not nest <Modal> inside <Sheet>');
  assert.ok(overlaySource.includes('museNative.presentSafariAuth'), 'Must support SFSafariViewController SSO via presentSafariAuth');
  assert.ok(overlaySource.includes('muse-connector-sso-safari'), 'Must expose Safari SSO button');
  assert.ok(overlaySource.includes('muse-connector-sso-external'), 'Must expose default browser SSO button');
  assert.ok(overlaySource.includes('AppState.addEventListener'), 'Must auto-verify connector sync on foreground return');

  const swiftModule = fs.readFileSync(path.resolve(__dirname, '../modules/hermes-muse/Sources/HermesMuseModule.swift'), 'utf8');
  assert.ok(swiftModule.includes('import SafariServices'), 'HermesMuseModule must import SafariServices');
  assert.ok(swiftModule.includes('AsyncFunction("presentSafariAuth")'), 'HermesMuseModule must expose presentSafariAuth');
  assert.ok(swiftModule.includes('SFSafariViewController'), 'HermesMuseModule must present SFSafariViewController');

  harness.setStore({ listNativeBotTargets: async () => [] });
  museNative.gatewayServiceRequest = async (_acc, _svc, reqPath) => {
    if (reqPath.startsWith('/connectors?')) {
      return {
        status: 200,
        body: JSON.stringify({
          connectors: [
            { id: 'gmail', name: 'Gmail', state: 'connected', supports_multiple_accounts: true },
            { id: 'opentable', name: 'OpenTable', state: 'disconnected' },
          ],
        }),
      };
    }
    if (reqPath.startsWith('/connectors/opentable/connect/info')) {
      return { status: 200, body: JSON.stringify({ action: { type: 'username_password', provider: 'opentable' } }) };
    }
    if (reqPath === '/v1/credentials') {
      return { status: 200, body: JSON.stringify({ credentials: [] }) };
    }
    return { status: 200, body: '{}' };
  };
  museNative.gatewayRequest = async (acc, p, m, b) => museNative.gatewayServiceRequest(acc, 'daemon', p, m, b);

  const { MuseWorkspaceSheet } = require('../src/components/MuseWorkspaceSheet.tsx');
  let tree;
  try {
    await act(async () => {
      tree = create(
        React.createElement(MuseWorkspaceSheet, {
          visible: true,
          onClose: () => {},
          initialTab: 'permissions',
          bot: {
            id: 'b1',
            name: 'Muse',
            shape: 'cercle',
            color: '#2563eb',
            role: 'Muse',
            session: 's1',
            nativeBinding: { id: 'b1', provider: 'muse', accountId: 'acc-1', sessionId: 's1', name: 'Muse' },
          },
          messages: [],
          onOpenCloudComputer: () => {},
          onOpenCall: () => {},
          onOpenAutomations: () => {},
          onOpenFileSearch: () => {},
          onPreviewImage: () => {},
          onSendPrompt: () => {},
        }),
        { createNodeMock: harness.createNodeMock },
      );
    });
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 60));
    });

    assert.ok(tree.root.findByProps({ testID: 'muse-connector-icon-gmail' }));
    assert.ok(tree.root.findByProps({ testID: 'muse-connector-icon-opentable' }));
    assert.ok(tree.root.findByProps({ testID: 'muse-connector-add-account-gmail' }));

    await act(async () => {
      await tree.root.findByProps({ testID: 'muse-connector-connect-opentable' }).props.onPress();
    });
    assert.ok(tree.root.findByProps({ testID: 'muse-connector-credform-box' }));
    assert.ok(tree.root.findByProps({ testID: 'muse-connector-credform-input-username' }));
    assert.ok(tree.root.findByProps({ testID: 'muse-connector-credform-input-password' }));
  } finally {
    if (tree) await act(async () => tree.unmount());
    delete museNative.gatewayRequest;
    delete museNative.gatewayServiceRequest;
  }

  console.log('PASS: Muse connector icons, multi-flow auth, credential form, and OAuth helpers');
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
