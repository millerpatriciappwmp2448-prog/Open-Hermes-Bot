const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readSwiftFile } = require('./swift-module-reader.cjs');
require('./helpers/native-screen-harness.cjs');

const {
  formatCookiesForExport,
  parseCueCredentialCookies,
  parseMuseCredentialCookies,
  parseNetscapeCookies,
} = require('../src/nativeCredentials.ts');
const { reconnectMuseConnector } = require('../src/museNative.ts');
const { diagnoseCueAccount, diagnoseMuseAccount } = require('../src/accountDiagnostics.ts');
const { syncNativeAccountDirectoryItem } = require('../src/nativeAgents.ts');
const { selectWarmMuseAccounts } = require('../src/store/useNativeBackgroundSync.ts');
const harness = require('./helpers/native-screen-harness.cjs');

test('Multi-format Cookie import and export round-trip for Muse and Cue (JSON, Header, Netscape cookies.txt)', () => {
  const sampleMuseCookies = [
    { name: 'hatch_sess', value: 'sess_token_1234567890abcd', domain: '.muse.ai', path: '/', expires: 1893456000, secure: true, httpOnly: true },
    { name: 'hatch_pref', value: 'compact=1', domain: '.muse.ai', path: '/', expires: 1893456000, secure: false, httpOnly: false },
  ];

  // Export JSON -> re-import preserves expiry/secure/httpOnly
  const jsonText = formatCookiesForExport(sampleMuseCookies, 'json');
  const parsedFromJson = parseMuseCredentialCookies(jsonText);
  assert.equal(parsedFromJson.length, 2);
  assert.equal(parsedFromJson[0].name, 'hatch_sess');
  assert.equal(parsedFromJson[0].httpOnly, true);
  assert.equal(parsedFromJson[0].expires, 1893456000);
  assert.equal(parsedFromJson[1].secure, false);

  // Export Cookie header -> re-import parses all pairs
  const headerText = `Cookie: ${formatCookiesForExport(sampleMuseCookies, 'header')}`;
  const parsedFromHeader = parseMuseCredentialCookies(headerText);
  assert.equal(parsedFromHeader.some(c => c.name === 'hatch_sess' && c.value === 'sess_token_1234567890abcd'), true);

  // Export Netscape cookies.txt (including #HttpOnly_) -> parseNetscapeCookies & parseMuseCredentialCookies
  const netscapeText = formatCookiesForExport(sampleMuseCookies, 'netscape');
  assert.match(netscapeText, /^# Netscape HTTP Cookie File/m);
  assert.match(netscapeText, /^#HttpOnly_\.muse\.ai\tTRUE\t\/\tTRUE\t1893456000\thatch_sess\tsess_token_1234567890abcd/m);
  const netscapeEntries = parseNetscapeCookies(netscapeText);
  assert.equal(netscapeEntries.length, 2);
  assert.equal(netscapeEntries[0].httpOnly, true);
  assert.equal(netscapeEntries[1].secure, false);

  const parsedFromNetscape = parseMuseCredentialCookies(netscapeText);
  assert.equal(parsedFromNetscape.length, 2);
  assert.equal(parsedFromNetscape[0].value, 'sess_token_1234567890abcd');

  // Cue Netscape export + re-import filters unrelated domains and checks session cookie
  const mixedCueNetscape = [
    '# Netscape HTTP Cookie File',
    '#HttpOnly_.cue.im\tTRUE\t/\tTRUE\t1893456000\tcue_session_id\tcue_secret_987654321',
    '.example.com\tTRUE\t/\tFALSE\t1893456000\tnoise\tignore_me',
  ].join('\n');
  const parsedCue = parseCueCredentialCookies(mixedCueNetscape);
  assert.equal(parsedCue.length, 1);
  assert.equal(parsedCue[0].name, 'cue_session_id');
  assert.equal(parsedCue[0].domain, '.cue.im');

  assert.throws(
    () => parseMuseCredentialCookies('# Netscape HTTP Cookie File\n.muse.ai\tTRUE\t/\tTRUE\t1893456000\tother\t123\n'),
    /hatch_sess/,
  );
});

test('reconnectMuseConnector handles HTTP 409 account_reconnect_required with inline account_id and fallback connector detail lookup', async () => {
  const calls1 = [];
  const res1 = await reconnectMuseConnector(
    'acc-muse-1',
    'gmail',
    'sess-1',
    async (_acc, path, method, body) => {
      calls1.push({ path, method, body });
      if (path === '/connectors/gmail/reconnect') {
        return { status: 409, body: JSON.stringify({ error: 'account_reconnect_required', account_id: 'ca_999' }) };
      }
      if (path === '/connectors/gmail/accounts/ca_999/reconnect') {
        return { status: 200, body: JSON.stringify({ link_url: 'https://auth.muse.ai/oauth/gmail-reauth' }) };
      }
      return { status: 404, body: '{}' };
    },
  );
  assert.equal(res1.linkUrl, 'https://auth.muse.ai/oauth/gmail-reauth');
  assert.deepEqual(calls1.map(c => `${c.method} ${c.path}`), [
    'POST /connectors/gmail/reconnect',
    'POST /connectors/gmail/accounts/ca_999/reconnect',
  ]);

  // Fallback to GET /connectors/{id} when 409 omits account_id
  const calls2 = [];
  const res2 = await reconnectMuseConnector(
    'acc-muse-1',
    'notion',
    undefined,
    async (_acc, path, method) => {
      calls2.push(`${method} ${path}`);
      if (method === 'POST' && path === '/connectors/notion/reconnect') {
        return { status: 409, body: JSON.stringify({ code: 'account_reconnect_required' }) };
      }
      if (method === 'GET' && path === '/connectors/notion') {
        return { status: 200, body: JSON.stringify({ connector: { id: 'notion', accounts: [{ id: 'acct_notion_2' }] } }) };
      }
      if (method === 'POST' && path === '/connectors/notion/accounts/acct_notion_2/reconnect') {
        return { status: 200, body: JSON.stringify({ url: 'https://muse.ai/oauth/notion' }) };
      }
      return { status: 500, body: '{}' };
    },
  );
  assert.equal(res2.linkUrl, 'https://muse.ai/oauth/notion');
  assert.deepEqual(calls2, [
    'POST /connectors/notion/reconnect',
    'GET /connectors/notion',
    'POST /connectors/notion/accounts/acct_notion_2/reconnect',
  ]);
});

test('diagnoseMuseAccount and diagnoseCueAccount classify healthy, auth_expired, vm_sleeping, and network_error states', async () => {
  const healthyMuse = await diagnoseMuseAccount('muse-1', {
    request: async (_acc, path) => {
      if (path.startsWith('/api/auth/check')) return { status: 200, body: JSON.stringify({ ok: true }) };
      if (path.startsWith('/api/session')) return { status: 200, body: JSON.stringify({ vmSession: { status: 'ready', vmId: 'vm-1' } }) };
      return { status: 404, body: '{}' };
    },
    gatewayRequest: async () => ({ status: 200, body: '{"ok":true}' }),
    quotaAction: async () => ({ status: 200, body: JSON.stringify({ subscription: { usageRowValueLabel: '80% left' } }) }),
  });
  assert.equal(healthyMuse.status, 'healthy');
  assert.equal(healthyMuse.gatewayOk, true);
  assert.equal(healthyMuse.quotaLabel, '80% left');

  const sleepingMuse = await diagnoseMuseAccount('muse-1', {
    request: async (_acc, path) => {
      if (path.startsWith('/api/auth/check')) return { status: 200, body: JSON.stringify({ ok: true }) };
      return { status: 200, body: JSON.stringify({ vmSession: { status: 'waking' } }) };
    },
    gatewayRequest: async () => { throw new Error('502 VM waking'); },
    quotaAction: async () => ({ status: 500, body: '{}' }),
  });
  assert.equal(sleepingMuse.status, 'vm_sleeping');

  const expiredMuse = await diagnoseMuseAccount('muse-1', {
    request: async () => ({ status: 401, body: JSON.stringify({ ok: false }) }),
    gatewayRequest: async () => ({ status: 500, body: '{}' }),
  });
  assert.equal(expiredMuse.status, 'auth_expired');

  const wafBlockedMuse = await diagnoseMuseAccount('muse-1', {
    request: async () => ({ status: 403, body: '<!DOCTYPE html><html><title>Just a moment...</title></html>' }),
    gatewayRequest: async () => ({ status: 500, body: '{}' }),
  });
  assert.equal(wafBlockedMuse.status, 'network_error');
  assert.equal(wafBlockedMuse.cookieStatus, 'blocked');

  const wafBlockedCue = await diagnoseCueAccount('cue-1', {
    request: async () => ({ status: 403, body: '<!DOCTYPE html><html>Attention Required! | Cloudflare</html>' }),
  });
  assert.equal(wafBlockedCue.status, 'network_error');
  assert.equal(wafBlockedCue.cookieStatus, 'blocked');

  const healthyCue = await diagnoseCueAccount('cue-1', {
    request: async () => ({ status: 200, body: JSON.stringify({ limitCredits: 1000, usedCredits: 250, remainingCredits: 750 }) }),
  });
  assert.equal(healthyCue.status, 'healthy');
  assert.equal(healthyCue.quotaLabel, '750');

  const netErrCue = await diagnoseCueAccount('cue-1', {
    request: async () => { throw new Error('Timed out connecting to api.manus.im'); },
  });
  assert.equal(netErrCue.status, 'network_error');
});

test('Swift native stability contracts: warm-pool LRU cap, first-502 VM wake, cookie export, and voice ICE-TCP fallback', () => {
  const transportSrc = readSwiftFile('hermes-muse', 'MuseGatewayTransport.swift');
  const opsSrc = readSwiftFile('hermes-muse', 'MuseModuleOperations.swift');
  const museModSrc = readSwiftFile('hermes-muse', 'HermesMuseModule.swift');
  const cueModSrc = readSwiftFile('hermes-cue', 'HermesCueModule.swift');
  const voiceSrc = readSwiftFile('hermes-muse', 'MuseOfficialVoiceEngine.swift');

  // Item 1: LRU warm pool cap
  assert.match(transportSrc, /private static let warmCapDefaultsKey = "hermes\.muse\.warm-pool-cap\.v1"/);
  assert.match(transportSrc, /func evictExcessIdleGateways\(/);
  assert.match(transportSrc, /func hasInFlightActivity\(/);
  assert.match(museModSrc, /AsyncFunction\("setWarmPoolLimit"\)/);
  assert.match(museModSrc, /AsyncFunction\("getWarmPoolStatus"\)/);
  assert.match(museModSrc, /if error\.localizedDescription\.contains\("\(pool-hibernate\)"\) \{ break \}/);

  // Item 2: First-502 targeted VM wake & account health diagnostics
  assert.match(transportSrc, /let wakeVmId = activeVmId \?\? lastAttemptedVmId/);
  assert.match(transportSrc, /let shouldWakeFirst = !handshakeRejected \|\| nsError\.code == 502 \|\| nsError\.code == 503 \|\| nsError\.code == 504/);
  assert.match(opsSrc, /func diagnoseAccount\(accountId: String\) async -> \[String: Any\]/);
  assert.match(museModSrc, /AsyncFunction\("diagnoseAccount"\)/);

  // Item 4: Export cookies on both Muse and Cue modules
  assert.match(opsSrc, /func exportCookiesForAccount\(_ accountId: String\) async throws -> \[\[String: Any\]\]/);
  assert.match(museModSrc, /AsyncFunction\("exportSessionCookies"\)/);
  assert.match(cueModSrc, /AsyncFunction\("exportSessionCookies"\)/);

  // Item 5: Voice ICE-TCP + restartIce + auto fallback
  assert.match(voiceSrc, /function filterSdpForTcp\(/);
  assert.match(voiceSrc, /function sdpHasTcpCandidate\(/);
  assert.match(voiceSrc, /function prioritizeTcpIceServers\(/);
  assert.match(voiceSrc, /type: 'transport_fallback', mode: 'tcp'/);
  assert.match(voiceSrc, /udp_ice_stalled_tcp_fallback/);
  assert.equal(voiceSrc.includes('restartIce('), false);
  assert.match(museModSrc, /AsyncFunction\("setOfficialVoicePreferTcp"\)/);
  assert.match(museModSrc, /AsyncFunction\("getOfficialVoicePreferTcp"\)/);

  // Item 6: Keychain AfterFirstUnlock & 403 WAF separation contracts
  const keychainSrc = readSwiftFile('hermes-core', 'HermesKeychainVault.swift');
  assert.match(keychainSrc, /kSecAttrAccessibleAfterFirstUnlock/);
  assert.match(keychainSrc, /errSecInteractionNotAllowed/);
  assert.match(opsSrc, /static func isExplicitAuthRejection\(/);
  assert.match(opsSrc, /static func isProxyOrWafBlock\(/);
  assert.match(opsSrc, /"reason": "waf_blocked"/);
  assert.match(cueModSrc, /if http\.statusCode == 403[\s\S]*?return \.inconclusive/);
});

test('selectWarmMuseAccounts respects warmPoolLimit and prioritizes active, pending, and already-warm accounts', () => {
  const res = selectWarmMuseAccounts({
    candidateAccounts: ['acc-1', 'acc-2', 'acc-3', 'acc-4', 'acc-5'],
    activeAccountId: 'acc-4',
    pendingAccountIds: ['acc-2'],
    warmAccountIds: ['acc-3', 'acc-1'],
    lastActivityByAccount: { 'acc-5': 900, 'acc-1': 500 },
    limit: 2,
  });
  assert.deepEqual(res.warmAccounts, ['acc-4', 'acc-2']);
  assert.equal(res.warmAccountSet.has('acc-5'), false);

  // Pending accounts are never dropped even if limit=1 and another account is active
  const pendingKept = selectWarmMuseAccounts({
    candidateAccounts: ['acc-1', 'acc-2', 'acc-3'],
    activeAccountId: 'acc-1',
    pendingAccountIds: ['acc-3'],
    limit: 1,
  });
  assert.deepEqual(pendingKept.warmAccounts, ['acc-1', 'acc-3']);

  // Already-warm accounts keep priority over idle cold accounts
  const keepWarm = selectWarmMuseAccounts({
    candidateAccounts: ['acc-1', 'acc-2', 'acc-3'],
    warmAccountIds: ['acc-2'],
    lastActivityByAccount: { 'acc-3': 9999 },
    limit: 2,
  });
  assert.deepEqual(keepWarm.warmAccounts, ['acc-2', 'acc-3']);
});

test('syncNativeAccountDirectoryItem keeps session on 403 WAF block and marks signedOut only on real 401', async () => {
  const { museNative } = require('../src/museNative.ts');
  const origRequest = museNative.request;
  const origSaved = harness.savedPreferences.get('hermes.muse.accounts');
  try {
    harness.savedPreferences.set('hermes.muse.accounts', JSON.stringify([
      {
        accountId: 'muse-acc-1',
        displayName: 'Muse 1',
        sessionStoreId: 'store-muse-1',
        signedOut: false,
        sessions: [{ id: 'sess-1', title: 'S1' }],
      },
    ]));

    // 1. Cloudflare 403 HTML block must NOT clear sessionStoreId or mark signedOut
    museNative.request = async () => ({ status: 403, body: '<!DOCTYPE html><html>Just a moment...</html>' });
    const blockedRes = await syncNativeAccountDirectoryItem('muse', 'muse-acc-1');
    assert.equal(blockedRes.ok, false);
    assert.equal(blockedRes.blocked, true);
    assert.equal(blockedRes.authExpired, undefined);
    const savedAfterBlock = JSON.parse(harness.savedPreferences.get('hermes.muse.accounts'));
    assert.equal(savedAfterBlock[0].signedOut, false);
    assert.equal(savedAfterBlock[0].sessionStoreId, 'store-muse-1');

    // 2. Real 401 must mark signedOut=true
    museNative.request = async () => ({ status: 401, body: JSON.stringify({ ok: false }) });
    const expiredRes = await syncNativeAccountDirectoryItem('muse', 'muse-acc-1');
    assert.equal(expiredRes.ok, false);
    assert.equal(expiredRes.authExpired, true);
    const savedAfter401 = JSON.parse(harness.savedPreferences.get('hermes.muse.accounts'));
    assert.equal(savedAfter401[0].signedOut, true);
    assert.equal(savedAfter401[0].sessionStoreId, undefined);
  } finally {
    museNative.request = origRequest;
    if (origSaved === undefined) harness.savedPreferences.delete('hermes.muse.accounts');
    else harness.savedPreferences.set('hermes.muse.accounts', origSaved);
  }
});
