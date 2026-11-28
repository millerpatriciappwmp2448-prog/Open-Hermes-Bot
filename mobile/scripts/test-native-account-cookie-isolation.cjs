const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..', 'modules');
const cue = fs.readFileSync(path.join(root, 'hermes-cue', 'HermesCueModule.swift'), 'utf8');
const muse = fs.readFileSync(path.join(root, 'hermes-muse', 'HermesMuseModule.swift'), 'utf8');
const cueScreen = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'CueAgentsScreen.tsx'), 'utf8');
const museScreen = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'MuseAgentsScreen.tsx'), 'utf8');
const ts = require('typescript');
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, filename);
const { nativeAccountIdentity, nativeAccountMatches } = require('../src/nativeAccountIdentity.ts');

assert.match(cue, /guard let cookieHeader = self\.loadCookieHeader\(accountId: accountId, host: "api\.manus\.im", path: requestPath\), !cookieHeader\.isEmpty/);
assert.doesNotMatch(cue, /accountId == "cue-primary"\s*\{/);
assert.match(cue, /private lazy var accountSession: URLSession[\s\S]*?URLSessionConfiguration\.ephemeral[\s\S]*?httpCookieStorage = nil[\s\S]*?httpShouldSetCookies = false/);
assert.match(cue, /private lazy var socketSession: URLSession[\s\S]*?URLSessionConfiguration\.ephemeral[\s\S]*?httpCookieStorage = nil[\s\S]*?httpShouldSetCookies = false/);
assert.match(cue, /self\.accountSession\.data\(for: request\)/);
assert.doesNotMatch(cue, /URLSession\.shared\.data\(for: request\)/);
assert.match(cue, /private func loadCookieHeader\(accountId: String, host: String = "api\.manus\.im", path: String = "\/"\) -> String\?[\s\S]*?JSONSerialization\.jsonObject\(with: data\) as\? \[\[String: Any\]\][\s\S]*?return Self\.cookieHeader\(cookies, host: host, path: path\)[\s\S]*?return stored/);
assert.match(cue, /private static func cookieHeader\(_ cookies: \[HTTPCookie\], host: String, path: String\) -> String\?[\s\S]*?cookie\.domain\.hasPrefix\("\."\)[\s\S]*?pathMatches[\s\S]*?expiresDate[\s\S]*?sorted \{ \$0\.path\.count > \$1\.path\.count \}/);
assert.match(cue, /let credentials = await self\.currentCredentials\(host: "api\.manus\.im", path: requestPath\)/);
assert.match(cue, /private func currentCredentials\(host: String, path: String\)[\s\S]*?cookieMutationGate\.acquire\(\)[\s\S]*?currentAccount\(\)[\s\S]*?sessionToken\(accountId: accountId\)[\s\S]*?cookieMutationGate\.release\(\)/);
assert.match(cue, /private actor CueCookieMutationGate/);
for (const method of ['captureAccount', 'activateAccount', 'clearLoginSession', 'signOut']) {
  const start = cue.indexOf(`AsyncFunction("${method}")`);
  assert.notEqual(start, -1, `Cue ${method} must exist`);
  const next = cue.indexOf('\n    AsyncFunction(', start + 1);
  const body = cue.slice(start, next === -1 ? cue.length : next);
  assert.match(body, /cookieMutationGate\.acquire\(\)/, `Cue ${method} must serialize shared WebView cookie changes`);
  assert.match(body, /cookieMutationGate\.release\(\)/, `Cue ${method} must release the cookie gate`);
}

assert.match(muse, /guard let saved = loadCookieHeader\(accountId, host: "muse\.ai", path: requestPath\), !saved\.isEmpty/);
assert.doesNotMatch(muse, /accountId == "muse-primary"\s*\{/);
assert.match(muse, /private lazy var accountSession: URLSession[\s\S]*?URLSessionConfiguration\.ephemeral[\s\S]*?httpCookieStorage = nil[\s\S]*?httpShouldSetCookies = false/);
assert.doesNotMatch(muse, /URLSession\.shared\.data\(for:/);
assert.match(muse, /private func loadCookieHeader\(_ id: String, host: String = "muse\.ai", path: String = "\/"\) -> String\?[\s\S]*?JSONSerialization\.jsonObject\(with: data\) as\? \[\[String: Any\]\][\s\S]*?return Self\.cookieHeader\(cookies, host: host, path: path\)[\s\S]*?return stored/);
assert.match(muse, /private static func cookieHeader\(_ cookies: \[HTTPCookie\], host: String, path: String\) -> String\?[\s\S]*?cookie\.domain\.hasPrefix\("\."\)[\s\S]*?pathMatches[\s\S]*?expiresDate[\s\S]*?sorted \{ \$0\.path\.count > \$1\.path\.count \}/);
assert.match(muse, /guard let saved = loadCookieHeader\(accountId\), !saved\.isEmpty/);
assert.match(muse, /let configuration = URLSessionConfiguration\.ephemeral[\s\S]*?configuration\.httpCookieStorage = nil[\s\S]*?configuration\.httpShouldSetCookies = false[\s\S]*?let session = URLSession\(configuration: configuration\)[\s\S]*?session\.webSocketTask\(with: request\)/);
assert.doesNotMatch(muse, /URLSession\.shared\.webSocketTask\(with: request\)/);
assert.match(muse, /private actor MuseCookieMutationGate/);
for (const method of ['captureAccount', 'activateAccount', 'clearLoginSession', 'signOut']) {
  const start = muse.indexOf(`AsyncFunction("${method}")`);
  assert.notEqual(start, -1, `Muse ${method} must exist`);
  const next = muse.indexOf('\n    AsyncFunction(', start + 1);
  const body = muse.slice(start, next === -1 ? muse.length : next);
  assert.match(body, /cookieMutationGate\.acquire\(\)/, `Muse ${method} must serialize shared WebView cookie changes`);
  assert.match(body, /cookieMutationGate\.release\(\)/, `Muse ${method} must release the cookie gate`);
}
assert.match(cueScreen, /const accountOperationInFlight = useRef\(false\)/);
assert.match(cueScreen, /if \(accountOperationInFlight\.current\) return;/);
assert.match(museScreen, /const accountOperationInFlight = useRef\(false\)/);
assert.match(museScreen, /if \(accountOperationInFlight\.current\) return;/);
assert.match(cueScreen, /useEffect\(\(\) => \{\s*let active = true;\s*accountOperationInFlight\.current = true;/);
assert.match(museScreen, /useEffect\(\(\) => \{\s*let active = true;\s*accountOperationInFlight\.current = true;/);
assert.equal(nativeAccountIdentity({ viewer_id: 'account-1' }), 'account-1');
assert.equal(nativeAccountIdentity({ user: { id: 'account-2' } }), 'account-2');
assert.equal(nativeAccountMatches('account-1', { viewer: { id: 'account-1' } }), true);
assert.equal(nativeAccountMatches('account-1', { data: { user_id: 'account-2' } }), false);
assert.match(cueScreen, /nativeAccountMatches\(currentAccountId, identity\)/);
assert.match(museScreen, /nativeAccountMatches\(accountId, capturedIdentity\)/);
assert.match(cueScreen, /if \(previousAccount\?\.accountId === capturedAccountId\)[\s\S]*?deleteItemAsync\(CUE_ACCOUNT_KEY\)[\s\S]*?else if \(previousAccount\?\.accountId\)[\s\S]*?activateAccount\(previousAccount\.accountId\)/, 'Cue failed secondary-account login must preserve and restore the previous account');
assert.match(museScreen, /if \(previousAccount\?\.accountId === capturedAccountId\)[\s\S]*?deleteItemAsync\(KEY\)[\s\S]*?else if \(previousAccount\?\.accountId\)[\s\S]*?activateAccount\(previousAccount\.accountId\)/, 'Muse failed secondary-account login must preserve and restore the previous account');

console.log('PASS: Cue and Muse account requests use saved account cookies without shared cookie storage fallbacks');