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
const { nativeLoginFailureDisposition } = require('../src/nativeLogin.ts');
const { nativeAccountIdentity, nativeAccountMatches } = require('../src/nativeAccountIdentity.ts');

assert.match(cue, /private func accountCookieHeader\(accountId: String, host: String, path: String\) async -> String\?[\s\S]*?UserDefaults\.standard\.string\(forKey: accountStoreKey\(accountId\)\)[\s\S]*?cookies\(storeId: storeId\)[\s\S]*?loadCookieHeader\(accountId: accountId, host: host, path: path\)/);
assert.doesNotMatch(cue, /accountId == "cue-primary"\s*\{/);
assert.match(cue, /private lazy var accountSession: URLSession[\s\S]*?URLSessionConfiguration\.ephemeral[\s\S]*?httpCookieStorage = nil[\s\S]*?httpShouldSetCookies = false/);
assert.match(cue, /private lazy var socketSession: URLSession[\s\S]*?URLSessionConfiguration\.ephemeral[\s\S]*?httpCookieStorage = nil[\s\S]*?httpShouldSetCookies = false/);
assert.match(cue, /self\.accountSession\.data\(for: request\)/);
assert.match(cue, /private func persistResponseCookies\(_ response: HTTPURLResponse, accountId: String, staged: Bool = false\)[\s\S]*?loadCookieData\(accountId: accountId, staged: staged\)[\s\S]*?saveCookieData\(accountId: accountId, value: value, staged: staged\)/);
const cueAccountRequest = cue.slice(cue.indexOf('AsyncFunction("request")'), cue.indexOf('AsyncFunction("currentRequest")'));
const cueCurrentRequest = cue.slice(cue.indexOf('AsyncFunction("currentRequest")'), cue.indexOf('AsyncFunction("startSocket")'));
assert.match(cueAccountRequest, /persistResponseCookies\(response, accountId: accountId\)/, 'Cue account-scoped requests must persist rotated cookies under their explicit account');
assert.match(cueCurrentRequest, /persistResponseCookies\(response, accountId: credentials\.accountId\)/, 'Cue current-session requests must not use a racy global active account when persisting cookies');
assert.match(cue, /stagedHttp\([\s\S]*?persistResponseCookies\(response, accountId: accountId, staged: true\)/);
assert.match(cue, /private func persistResponseCookies\([\s\S]*?await cookieMutationGate\.acquire\(\)[\s\S]*?if !staged, let storeId[\s\S]*?store\.httpCookieStore\.setCookie\(cookie\)[\s\S]*?saveCookieData\(accountId: accountId, value: value, staged: staged\)/, 'Cue cookie rotation must update only the selected account partition and Keychain record');
assert.doesNotMatch(cue, /URLSession\.shared\.data\(for: request\)/);
assert.match(cue, /private func loadCookieHeader\(accountId: String, host: String = "api\.manus\.im", path: String = "\/", staged: Bool = false\) -> String\?[\s\S]*?JSONSerialization\.jsonObject\(with: data\) as\? \[\[String: Any\]\][\s\S]*?return Self\.cookieHeader\(cookies, host: host, path: path\)[\s\S]*?return stored/);
assert.match(cue, /private static func cookieHeader\(_ cookies: \[HTTPCookie\], host: String, path: String\) -> String\?[\s\S]*?cookie\.domain\.hasPrefix\("\."\)[\s\S]*?pathMatches[\s\S]*?expiresDate[\s\S]*?sorted \{ \$0\.path\.count > \$1\.path\.count \}/);
assert.match(cue, /let credentials = await self\.currentCredentials\(host: "api\.manus\.im", path: requestPath\)/);
assert.match(cue, /private func currentCredentials\(host: String, path: String\)[\s\S]*?cookieMutationGate\.acquire\(\)[\s\S]*?currentAccount\(\)[\s\S]*?saveCookieHeader\(accountId: accountId, cookies: values\)[\s\S]*?sessionToken\(in: header/);
assert.match(cue, /private actor CueCookieMutationGate/);
for (const method of ['captureAccount', 'activateAccount', 'clearLoginSession', 'signOut']) {
  const start = cue.indexOf(`AsyncFunction("${method}")`);
  assert.notEqual(start, -1, `Cue ${method} must exist`);
  const next = cue.indexOf('\n    AsyncFunction(', start + 1);
  const body = cue.slice(start, next === -1 ? cue.length : next);
  assert.match(body, /cookieMutationGate\.acquire\(\)/, `Cue ${method} must serialize shared WebView cookie changes`);
  assert.match(body, /cookieMutationGate\.release\(\)/, `Cue ${method} must release the cookie gate`);
}

assert.match(muse, /private func accountCookieHeader\(accountId: String, host: String, path: String, staged: Bool = false\) async -> String\?[\s\S]*?accountStoreKey\(accountId\)[\s\S]*?cookies\(storeId: storeId\)/);
assert.doesNotMatch(muse, /accountId == "muse-primary"\s*\{/);
assert.match(muse, /private lazy var accountSession: URLSession[\s\S]*?URLSessionConfiguration\.ephemeral[\s\S]*?httpCookieStorage = nil[\s\S]*?httpShouldSetCookies = false/);
assert.doesNotMatch(muse, /URLSession\.shared\.data\(for:/);
assert.match(muse, /private func loadCookieHeader\(_ id: String, host: String = "muse\.ai", path: String = "\/", staged: Bool = false\) -> String\?[\s\S]*?JSONSerialization\.jsonObject\(with: data\) as\? \[\[String: Any\]\][\s\S]*?return Self\.cookieHeader\(cookies, host: host, path: path\)[\s\S]*?return stored/);
assert.match(muse, /private static func cookieHeader\(_ cookies: \[HTTPCookie\], host: String, path: String\) -> String\?[\s\S]*?cookie\.domain\.hasPrefix\("\."\)[\s\S]*?pathMatches[\s\S]*?expiresDate[\s\S]*?sorted \{ \$0\.path\.count > \$1\.path\.count \}/);
assert.match(cue, /private func accountCookieHeader\(accountId: String, host: String, path: String\) async -> String\?[\s\S]*?if let storeId = UserDefaults\.standard\.string\(forKey: accountStoreKey\(accountId\)\)[\s\S]*?if let header = Self\.cookieHeader\(values, host: host, path: path\)[\s\S]*?return loadCookieHeader\(accountId: accountId, host: host, path: path\)/);
assert.match(cue, /private func persistResponseCookies\(_ response: HTTPURLResponse, accountId: String, staged: Bool = false\)[\s\S]*?rows\.removeAll/);
assert.match(muse, /guard let saved = await accountCookieHeader\(accountId: accountId, host: "muse\.ai", path: requestPath, staged: staged\), !saved\.isEmpty/);
assert.match(muse, /let configuration = URLSessionConfiguration\.ephemeral[\s\S]*?configuration\.httpCookieStorage = nil[\s\S]*?configuration\.httpShouldSetCookies = false[\s\S]*?let session = URLSession\(configuration: configuration\)[\s\S]*?session\.webSocketTask\(with: request\)/);
assert.doesNotMatch(muse, /URLSession\.shared\.webSocketTask\(with: request\)/);
assert.match(muse, /private func persistResponseCookies\(_ response: HTTPURLResponse, accountId: String, staged: Bool = false\) async[\s\S]*?await cookieMutationGate\.acquire\(\)[\s\S]*?if !staged, let storeId[\s\S]*?store\.httpCookieStore\.setCookie\(cookie\)[\s\S]*?save\(accountId, data: data, staged: staged\)/);
assert.match(muse, /if let response = response as\? HTTPURLResponse \{ await persistResponseCookies\(response, accountId: accountId, staged: staged\) \}/, 'Muse staged login checks must update only staged credentials');
assert.match(muse, /AsyncFunction\("signOut"\)[\s\S]*?delete\(accountId\)[\s\S]*?clearCurrentCookies\(storeId: storeId\)/, 'Muse sign-out clears that account partition while preserving Bot bindings');
assert.match(muse, /private func accountCookieHeader\(accountId: String, host: String, path: String, staged: Bool = false\) async -> String\?[\s\S]*?let values = await cookies\(storeId: storeId\)[\s\S]*?try\? self\.save\(accountId, values, staged: false\)/);
assert.match(muse, /private actor MuseCookieMutationGate/);
assert.match(cue, /private enum CueAccountIdentityCheck[\s\S]*?case rejected[\s\S]*?case inconclusive/);
assert.match(muse, /private enum MuseAccountIdentityCheck[\s\S]*?case rejected[\s\S]*?case inconclusive/);
assert.match(cue, /private func verifyAccountIdentity\(accountId: String, storeId: String\) async -> CueAccountIdentityCheck[\s\S]*?http\.statusCode == 401 \|\| http\.statusCode == 403[\s\S]*?\.rejected/);
assert.match(muse, /private func verifyAccountIdentity\(accountId: String, storeId: String\) async -> MuseAccountIdentityCheck[\s\S]*?http\.statusCode == 401 \|\| http\.statusCode == 403[\s\S]*?\.rejected/);
assert.match(cue, /private func verifyAccountIdentity[\s\S]*?if http\.statusCode == 401 \|\| http\.statusCode == 403 \{ return \.rejected \}/);
assert.match(muse, /private func verifyAccountIdentity[\s\S]*?if http\.statusCode == 401 \|\| http\.statusCode == 403 \{ return \.rejected \}/);
const cueActivate = cue.slice(cue.indexOf('AsyncFunction("activateAccount")'), cue.indexOf('AsyncFunction("clearLoginSession")'));
const museActivate = muse.slice(muse.indexOf('AsyncFunction("activateAccount")'), muse.indexOf('AsyncFunction("clearLoginSession")'));
assert.match(cueActivate, /if !existingCookies\.isEmpty \{[\s\S]*?identity == \.matching[\s\S]*?identity != \.rejected[\s\S]*?restoreCookieHeader/);
assert.match(museActivate, /if !existingCookies\.isEmpty \{[\s\S]*?currentIdentity == \.matching[\s\S]*?currentIdentity != \.rejected[\s\S]*?restore\(header/);
assert.match(cueScreen, /onOpenWindow=\{handleCueOpenWindow\}/);
assert.match(museScreen, /onOpenWindow=\{handleMuseOpenWindow\}/);
for (const [provider, source] of [['Cue', cue], ['Muse', muse]]) {
  const webViewStart = source.indexOf(`private final class ${provider}AccountWebView`);
  const moduleStart = source.indexOf(`public final class Hermes${provider}Module`);
  const webView = source.slice(webViewStart, moduleStart);
  assert.match(webView, /let identifier = UUID\(uuidString: storeId\)/, `${provider} popup requires a valid account store identifier`);
  assert.match(webView, /configuration\.websiteDataStore\.identifier == identifier/, `${provider} popup must use the originating account's isolated store`);
  assert.doesNotMatch(webView, /websiteDataStore\(storeId\)/, `${provider} web view cannot call a helper scoped to its module`);
}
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
assert.match(cueScreen, /const confirmedMismatch = !!identity && !nativeAccountMatches\(saved\.accountId, identity\)/);
assert.match(cueScreen, /classifyNativeLoginAuth\(authStatuses, Boolean\(identity && !confirmedMismatch\), confirmedMismatch\)/);
assert.match(cueScreen, /classifyNativeLoginAuth\(authStatuses, Boolean\(identity && !confirmedMismatch\), confirmedMismatch\)/, 'Cue reauthorization only follows explicit auth rejection or identity mismatch');
assert.match(museScreen, /classifyNativeLoginAuth\(authStatuses, identityMatches, identityMismatch\)/, 'Muse reauthorization only follows explicit auth rejection or identity mismatch');
assert.match(cueScreen, /<CueAccountWebView[\s\S]*?key=\{loginStoreId\}/, 'Cue login view is recreated when an isolated account store changes');
assert.match(museScreen, /<MuseAccountWebView[\s\S]*?key=\{loginStoreId\}/, 'Muse login view is recreated when an isolated account store changes');
assert.equal(nativeLoginFailureDisposition([401, 401]), 'reauthorize');
assert.equal(nativeLoginFailureDisposition([401, 503]), 'retry');
assert.equal(nativeLoginFailureDisposition([503]), 'retry');
assert.equal(nativeLoginFailureDisposition([200], true), 'reauthorize');
assert.equal(nativeLoginFailureDisposition([]), 'retry');
assert.match(museScreen, /classifyNativeLoginAuth\([\s\S]*?authState === 'inconclusive'[\s\S]*?保留现有登录会话/);
assert.match(cueScreen, /const authState = classifyNativeLoginAuth\(authStatuses, Boolean\(identity && !confirmedMismatch\), confirmedMismatch\)/, 'Cue restoration accepts a confirmed identity and only rejects a confirmed account mismatch');
assert.match(museScreen, /const authState = classifyNativeLoginAuth\(authStatuses, identityMatches, identityMismatch\)/, 'Muse restoration accepts a confirmed identity and only rejects a confirmed account mismatch');
assert.match(museScreen, /const verified = await retryNativeLoginCheck\([\s\S]*?museNative\.request\(saved\.accountId, '\/api\/auth\/check'/, 'Muse account restoration retries transient auth checks before classifying the saved session');
assert.match(cueScreen, /onOpenWindow=\{handleCueOpenWindow\}/);
assert.match(museScreen, /onOpenWindow=\{handleMuseOpenWindow\}/);
assert.match(cueScreen, /function isCueLoginNavigationAllowed\(rawUrl: string\)[\s\S]*?url\.protocol === 'https:'/);
assert.match(cueScreen, /const confirmedMismatch = !!identity && !nativeAccountMatches\(saved\.accountId, identity\)/);
assert.match(museScreen, /let auth: Record<string, any> = \{\}/);
assert.match(cueScreen, /onNavigation=\{handleCueNavigation\}/);
assert.match(museScreen, /onNavigation=\{handleMuseNavigation\}/);
assert.match(cueScreen, /await cueNative\.activateAccount\(saved\.accountId, storeId\)/, 'Cue account restoration uses the selected account persistent store');
assert.match(museScreen, /await museNative\.activateAccount\(saved\.accountId, storeId\)/, 'Muse account restoration uses the selected account persistent store');

console.log('PASS: Cue and Muse account requests use saved account cookies without shared cookie storage fallbacks');