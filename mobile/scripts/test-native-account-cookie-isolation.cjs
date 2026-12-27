const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { readSwiftModule, readSwiftFile } = require('./swift-module-reader.cjs');

const core = readSwiftModule('hermes-core');
const cue = readSwiftModule('hermes-cue');
const muse = readSwiftModule('hermes-muse');
function readStoreFramework() {
  const srcRoot = path.join(__dirname, '..', 'src');
  const readDirSorted = (sub, first = []) => {
    const dir = path.join(srcRoot, sub);
    if (!fs.existsSync(dir)) return '';
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.ts') || f.endsWith('.tsx')).sort();
    const ordered = [...first.filter((f) => files.includes(f)), ...files.filter((f) => !first.includes(f))];
    return ordered.map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n');
  };
  return [
    fs.readFileSync(path.join(srcRoot, 'store.tsx'), 'utf8'),
    readDirSorted('store'),
    readDirSorted('providers', ['cueProvider.ts', 'museProvider.ts']),
  ].join('\n');
}
const cueScreen = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'CueAgentsScreen.tsx'), 'utf8');
const museScreen = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'MuseAgentsScreen.tsx'), 'utf8');
const museLogin = fs.readFileSync(path.join(__dirname, '..', 'src', 'museLogin.ts'), 'utf8');
const accountsScreen = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'NativeAccountsScreen.tsx'), 'utf8');
const ts = require('typescript');
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, filename);
const { nativeLoginFailureDisposition, nativeLoginRetryDelayMs } = require('../src/nativeLogin.ts');
const { nativeAccountEmail, nativeAccountIdentity, nativeAccountMatches } = require('../src/nativeAccountIdentity.ts');
const { parseCueCredentialCookies, parseMuseCredentialCookies } = require('../src/nativeCredentials.ts');

assert.match(cue, /private func accountCookieHeader\(accountId: String, host: String, path: String\) async -> String\?[\s\S]*?UserDefaults\.standard\.string\(forKey: accountStoreKey\(accountId\)\)[\s\S]*?cookies\(storeId: storeId\)[\s\S]*?loadCookieHeader\(accountId: accountId, host: host, path: path\)/);
assert.doesNotMatch(cue, /accountId == "cue-primary"\s*\{/);
assert.match(cue, /private var _accountSession: HermesManagedSession\?[\s\S]*?private var accountSession: HermesManagedSession[\s\S]*?lock\.withLock[\s\S]*?HermesManagedSession\(session: makeEphemeralAccountSession\(\)\)/);
assert.match(cue, /private var _socketSession: HermesManagedSession\?[\s\S]*?private var socketSession: HermesManagedSession[\s\S]*?lock\.withLock[\s\S]*?URLSessionConfiguration\.ephemeral[\s\S]*?httpCookieStorage = nil[\s\S]*?httpShouldSetCookies = false[\s\S]*?HermesManagedSession\(session:/);
assert.doesNotMatch(cue, /lazy var accountSession|lazy var socketSession/);
assert.match(cue, /self\.performAccountData\(for: request\)/);
assert.match(cue, /private func persistResponseCookies\(_ response: HTTPURLResponse, accountId: String, staged: Bool = false\)[\s\S]*?loadCookieData\(accountId: accountId, staged: staged\)[\s\S]*?saveCookieData\(accountId: accountId, value: value, staged: staged\)/);
const cueAccountRequest = cue.slice(cue.indexOf('AsyncFunction("request")'), cue.indexOf('AsyncFunction("currentRequest")'));
const cueCurrentRequest = cue.slice(cue.indexOf('AsyncFunction("currentRequest")'), cue.indexOf('AsyncFunction("startSocket")'));
assert.match(cueAccountRequest, /persistResponseCookies\(response, accountId: accountId\)/, 'Cue account-scoped requests must persist rotated cookies under their explicit account');
assert.match(cueCurrentRequest, /persistResponseCookies\(response, accountId: credentials\.accountId\)/, 'Cue current-session requests must not use a racy global active account when persisting cookies');
assert.match(cue, /stagedHttp\([\s\S]*?persistResponseCookies\(response, accountId: accountId, staged: true\)/);
assert.match(cue, /private func persistResponseCookies\([\s\S]*?await cookieMutationGate\.(?:acquire\(\)|withLock\s*\{)[\s\S]*?if !staged, let storeId[\s\S]*?await setCookie\(cookie, storeId: storeId\)[\s\S]*?saveCookieData\(accountId: accountId, value: value, staged: staged\)/, 'Cue cookie rotation must update only the selected account partition and Keychain record');
assert.doesNotMatch(cue + muse + core, /URLSession\.shared\.data\(for: request\)/);
assert.match(cue, /private func loadCookieHeader\(accountId: String, host: String = "api\.manus\.im", path: String = "\/", staged: Bool = false\) -> String\?[\s\S]*?HermesKeychainVault\.decodeCookies\(from: stored\)[\s\S]*?return Self\.apiCookieHeader\(cookies, host: host, path: path\)[\s\S]*?return stored/);
assert.match(core, /public static func cookieHeader\([\s\S]*?_ cookies: \[HTTPCookie\][\s\S]*?cookie\.domain\.hasPrefix\("\."\)[\s\S]*?pathMatches[\s\S]*?expiresDate[\s\S]*?sorted \{ \$0\.path\.count > \$1\.path\.count \}/);
assert.match(cue, /private static func apiCookieHeader\(_ cookies: \[HTTPCookie\], host: String, path: String\) -> String\?[\s\S]*?session_id=\\\(token\)/, 'Cue mirrors .cue.im session tokens onto api.manus.im requests');
assert.match(cue, /let credentials = await self\.currentCredentials\(host: "api\.manus\.im", path: requestPath\)/);
assert.match(cue, /private func currentCredentials\(host: String, path: String\)[\s\S]*?cookieMutationGate\.(?:acquire\(\)|withLock\s*\{)[\s\S]*?currentAccount\(\)[\s\S]*?saveCookieHeader\(accountId: accountId, cookies: values\)[\s\S]*?sessionToken\(in:/);
assert.match(core, /public actor HermesAsyncMutex/);
assert.match(cue, /private let cookieMutationGate = HermesAsyncMutex\(\)/);
for (const method of ['captureAccount', 'activateAccount', 'clearLoginSession', 'signOut']) {
  const start = cue.indexOf(`AsyncFunction("${method}")`);
  assert.notEqual(start, -1, `Cue ${method} must exist`);
  const next = cue.indexOf('\n    AsyncFunction(', start + 1);
  const body = cue.slice(start, next === -1 ? cue.length : next);
  assert.match(body, /cookieMutationGate\.(?:acquire\(\)|withLock\s*\{)/, `Cue ${method} must serialize shared WebView cookie changes`);
  assert.match(body, /cookieMutationGate\.(?:release\(\)|withLock\s*\{)/, `Cue ${method} must release the cookie gate`);
}

assert.match(muse, /func accountCookieHeader\(accountId: String, host: String, path: String, staged: Bool = false\) async -> String\?[\s\S]*?accountStoreKey\(accountId\)[\s\S]*?cookies\(storeId: storeId\)/);
assert.doesNotMatch(muse, /accountId == "muse-primary"\s*\{/);
assert.match(muse, /var accountSessions: \[String: HermesManagedSession\] = \[:\]/);
assert.match(muse, /var quotaSessions: \[String: HermesManagedSession\] = \[:\]/);
assert.match(muse, /func accountSession\(for accountId: String\) -> HermesManagedSession[\s\S]*?accountSessions\[key\] = created/);
assert.match(muse, /func quotaSession\(for accountId: String\) -> HermesManagedSession[\s\S]*?quotaSessions\[key\] = created/);
assert.match(muse, /func resetAccountSessions\(for accountId: String\)[\s\S]*?accountSessions\.removeValue\(forKey: key\)[\s\S]*?quotaSessions\.removeValue\(forKey: key\)[\s\S]*?\.retire\(\)/);
assert.match(muse, /AsyncFunction\("commitStagedAccount"\)[\s\S]*?resetAccountSessions\(for: accountId\)/);
assert.match(muse, /AsyncFunction\("signOut"\)[\s\S]*?clearClientProfile\(for: accountId\)[\s\S]*?resetAccountSessions\(for: accountId\)/);
assert.match(muse, /static let museClientProfiles: \[MuseClientProfile\][\s\S]*?func clientProfile\(for accountId: String\) -> MuseClientProfile/);
assert.match(muse, /actor MuseGatewayPool[\s\S]*?private var lastUsedAccountId: String\?[\s\S]*?func probeAllOnForeground\(\) async[\s\S]*?Task\.sleep\(nanoseconds: delayNs\)/);
assert.match(core, /public static func configureEphemeral[\s\S]*?httpCookieStorage = nil[\s\S]*?httpShouldSetCookies = false[\s\S]*?URLSessionConfiguration\.ephemeral[\s\S]*?configureEphemeral\(configuration/);
assert.doesNotMatch(muse + core, /URLSession\.shared\.data\(for:/);
assert.match(muse, /func loadCookieHeader\(_ id: String, host: String = "muse\.ai", path: String = "\/", staged: Bool = false\) -> String\?[\s\S]*?HermesKeychainVault\.decodeCookies\(from: stored\)[\s\S]*?return Self\.cookieHeader\(cookies, host: host, path: path\)[\s\S]*?return stored/);
assert.match(muse, /static func cookieHeader\(_ cookies: \[HTTPCookie\], host: String, path: String\) -> String\?[\s\S]*?HermesKeychainVault\.cookieHeader/);
assert.match(cue, /private func accountCookieHeader\(accountId: String, host: String, path: String\) async -> String\?[\s\S]*?if let storeId = UserDefaults\.standard\.string\(forKey: accountStoreKey\(accountId\)\)[\s\S]*?if !values\.isEmpty, let header = Self\.apiCookieHeader\(values, host: host, path: path\)[\s\S]*?return loadCookieHeader\(accountId: accountId, host: host, path: path\)/);
assert.match(cue, /private func persistResponseCookies\(_ response: HTTPURLResponse, accountId: String, staged: Bool = false\)[\s\S]*?rows\.removeAll/);
assert.match(muse, /guard let saved = await accountCookieHeader\(accountId: accountId, host: "muse\.ai", path: requestPath, staged: staged\), !saved\.isEmpty/);
assert.match(muse, /let configuration = URLSessionConfiguration\.ephemeral[\s\S]*?HermesNetworkTransport\.configureEphemeral\(configuration\)[\s\S]*?let session = URLSession\(configuration: configuration\)[\s\S]*?session\.webSocketTask\(with: request\)/);
assert.doesNotMatch(muse + core, /URLSession\.shared\.webSocketTask\(with: request\)/);
assert.match(muse, /func persistResponseCookies\(_ response: HTTPURLResponse, accountId: String, staged: Bool = false\) async[\s\S]*?(?:await cookieMutationGate\.acquire\(\)|await cookieMutationGate\.withLock\s*\{)[\s\S]*?if !staged, let storeId[\s\S]*?await setCookie\(cookie, storeId: storeId\)[\s\S]*?save\(accountId, data: data, staged: staged\)/);
assert.match(muse, /if let response = response as\? HTTPURLResponse \{ await persistResponseCookies\(response, accountId: accountId, staged: staged\) \}/, 'Muse staged login checks must update only staged credentials');
assert.match(muse, /AsyncFunction\("signOut"\)[\s\S]*?delete\(accountId\)[\s\S]*?clearCurrentCookies\(storeId: storeId\)/, 'Muse sign-out clears that account partition while preserving Bot bindings');
assert.match(muse, /func accountCookieHeader\(accountId: String, host: String, path: String, staged: Bool = false\) async -> String\?[\s\S]*?let values = await cookies\(storeId: storeId\)[\s\S]*?try\? self\.save\(accountId, values, staged: false\)/);
assert.match(muse, /let cookieMutationGate = HermesAsyncMutex\(\)/);
assert.match(core, /public enum HermesAccountIdentityCheck[\s\S]*?case rejected[\s\S]*?case inconclusive/);
assert.match(cue, /private func verifyAccountIdentity\(accountId: String, storeId: String\) async -> HermesAccountIdentityCheck[\s\S]*?http\.statusCode == 401 \|\| http\.statusCode == 403[\s\S]*?\.rejected/);
assert.match(muse, /func verifyAccountIdentity\(accountId: String, storeId: String\) async -> HermesAccountIdentityCheck[\s\S]*?http\.statusCode == 401 \|\| http\.statusCode == 403[\s\S]*?\.rejected/);
assert.match(cue, /private func verifyAccountIdentity[\s\S]*?if http\.statusCode == 401 \|\| http\.statusCode == 403 \{ return \.rejected \}/);
assert.match(muse, /func verifyAccountIdentity[\s\S]*?if http\.statusCode == 401 \|\| http\.statusCode == 403 \{ return \.rejected \}/);
assert.doesNotMatch(core + cue + muse, /try!/, 'Muse/Cue/Core native request and encryption paths must propagate errors instead of terminating the app');
assert.match(muse, /mutating func encrypt\(_ data: Data, aad: Data\) throws -> Data[\s\S]*?let box = try AES\.GCM\.seal/);
assert.match(muse, /let msg1 = try state\.writeMessage1/);
assert.doesNotMatch(cue + muse + core, /Dictionary\(uniqueKeysWithValues:/, 'Cookie persistence must tolerate repeated HTTP response headers without trapping');
assert.doesNotMatch(cue + muse + core, /URL\(string: [^\n]*\)!/, 'Native account request URLs must fail as errors instead of force-unwrapping remote input');
assert.doesNotMatch(cue, /URLComponents\(string: [^\n]*\)!|components\.url!|existing!|expiresDate!/, 'Cue login and cookie paths must avoid force-unwrapping optional values');
assert.doesNotMatch(muse + core, /URLComponents\(string: [^\n]*\)!|components\.url!|existing!|expiresDate!/, 'Muse login and cookie paths must avoid force-unwrapping optional values');
const cueActivate = cue.slice(cue.indexOf('AsyncFunction("activateAccount")'), cue.indexOf('AsyncFunction("clearLoginSession")'));
const museActivate = muse.slice(muse.indexOf('AsyncFunction("activateAccount")'), muse.indexOf('AsyncFunction("clearLoginSession")'));
assert.match(cueActivate, /if !existingCookies\.isEmpty \{[\s\S]*?identity == \.matching[\s\S]*?identity != \.rejected[\s\S]*?restoreCookieHeader/);
assert.match(museActivate, /if !existingCookies\.isEmpty \{[\s\S]*?currentIdentity == \.matching[\s\S]*?currentIdentity != \.rejected[\s\S]*?restore\(header/);
assert.match(cueScreen, /onOpenWindow=\{handleCueOpenWindow\}/);
assert.match(museScreen, /onOpenWindow=\{handleMuseOpenWindow\}/);
assert.doesNotMatch(cueScreen, /browserContentMode|setBrowserContentMode/, 'Cue keeps one stable browser profile throughout a challenge');
assert.doesNotMatch(museScreen, /browserContentMode|setBrowserContentMode/, 'Muse keeps one stable browser profile throughout a challenge');
assert.match(cueScreen, /async function addAnotherAccount\(\)[\s\S]*?const nextStoreId = createNativeLoginStoreId\(\)/, 'Cue creates a new isolated store without changing the active browser profile');
assert.match(museScreen, /async function addAnotherAccount\(\)[\s\S]*?const nextStoreId = createNativeLoginStoreId\(\)/, 'Muse creates a new isolated store without changing the active browser profile');
assert.equal((museScreen.match(/deleteItemAsync\(MUSE_SYNC_CHECKPOINT_KEY\)/g) || []).length, 2, 'Muse clears an interrupted sync checkpoint once on recovery and once after a successful sync');
assert.match(cue, /AsyncFunction\("hasLoginSession"\)[\s\S]*?cookies\(storeId: storeId\)/, 'Cue login preflight must inspect only the selected app login store');
assert.match(muse, /AsyncFunction\("hasLoginSession"\)[\s\S]*?cookies\(storeId: storeId\)/, 'Muse login preflight must inspect only the selected app login store');
assert.match(fs.readFileSync(path.join(__dirname, '..', 'src', 'cueNative.ts'), 'utf8'), /hasLoginSession\(storeId: string\): Promise<boolean>/);
assert.match(fs.readFileSync(path.join(__dirname, '..', 'src', 'museNative.ts'), 'utf8'), /hasLoginSession\(storeId: string\): Promise<boolean>/);
assert.match(cueScreen, /const hasAppLogin = await retryNativeLoginCheck\([\s\S]*?cueNative\.hasLoginSession\(loginStoreId\)[\s\S]*?if \(!hasAppLogin\)[\s\S]*?Safari 登录态不会自动共享/);
assert.match(cueScreen, /const hasAppLogin = await cueNative\.hasLoginSession\(loginStoreId\);\s*if \(active\) setLoginCookieReady\(hasAppLogin\);/, 'Cue browser login status only observes the selected isolated cookie store');
assert.match(cueScreen, /disabled=\{checking \|\| safariBusy \|\| !webSessionReady \|\| !loginStoreId\}/, 'Cue manual sync stays available even if the cookie probe is inconclusive');
assert.match(cueScreen, /if \(!loginStoreId\) \{[\s\S]*?Cue 登录页尚未准备好[\s\S]*?return false;[\s\S]*?await markSyncCheckpoint\('检查应用内登录 Cookie'\)/, 'Cue sync must stop before native requests when no isolated login store is ready');
assert.match(museScreen, /const hasAppLogin = await retryNativeLoginCheck\([\s\S]*?museNative\.hasLoginSession\(loginStoreId\)[\s\S]*?if \(!hasAppLogin\)[\s\S]*?Safari 登录态不会自动共享/);
assert.match(museScreen, /const hasAppLogin = await museNative\.hasLoginSession\(loginStoreId\);\s*if \(active\) setLoginCookieReady\(hasAppLogin\);/, 'Muse browser login status only observes the selected isolated cookie store');
assert.match(museScreen, /disabled=\{busy \|\| !webSessionReady \|\| !loginStoreId\}/, 'Muse manual sync stays available even if the cookie probe is inconclusive');
assert.match(cueScreen, /const CUE_SYNC_CHECKPOINT_KEY = 'hermes\.cue\.sync-checkpoint'/);
assert.match(cueScreen, /检查应用内登录 Cookie[\s\S]*?读取 Cue 账号身份[\s\S]*?采集账号 Cookie[\s\S]*?验证身份 \$\{path\}[\s\S]*?提交已验证账号 Cookie[\s\S]*?同步 Agent 与额度[\s\S]*?更新账号 Bot 绑定/);
assert.match(cueScreen, /上次 Cue 账号同步意外中断（阶段：\{0\}）/);
assert.match(cueScreen, /失败：\$\{syncStage\}[\s\S]*?if \(syncSucceeded\) await SecureStore\.deleteItemAsync\(CUE_SYNC_CHECKPOINT_KEY\)/, 'failed sync retains a credential-free checkpoint for the next screen visit');
assert.match(cueScreen, /Cue 同步在阶段“\{0\}”失败：\{1\}/, 'the current screen reports the failed synchronization stage');
assert.match(museScreen, /上次 Muse 账号同步意外中断（阶段：\{0\}）/);
assert.match(museScreen, /hermes\.muse\.sync-checkpoint/);
assert.match(museScreen, /Muse 同步在阶段“\{0\}”失败：\{1\}/);
const cueSync = cueScreen.slice(cueScreen.indexOf('const probeAccount = useCallback'), cueScreen.indexOf('\n  const startSafariLogin =', cueScreen.indexOf('const probeAccount = useCallback')));
const museSyncStart = museScreen.indexOf('async function sync(');
const museSync = museScreen.slice(museSyncStart, museScreen.indexOf('\n  useEffect(', museSyncStart));
assert.match(cueSync, /if \(hasAccountsInStack\) navigation\.popTo\('NativeAccounts'\);\s*else navigation\.navigate\('NativeAccounts'\);\s*return true;[\s\S]*?return false;/, 'Cue login sync reports success or failure and safely navigates to NativeAccounts');
assert.match(museSync, /if \(hasAccountsInStack\) navigation\.popTo\('NativeAccounts'\);\s*else navigation\.navigate\('NativeAccounts'\);\s*return true;[\s\S]*?return false;/, 'Muse login sync reports success or failure and safely navigates to NativeAccounts');
assert.match(cueSync, /没有检测到本应用内的 Cue 登录[\s\S]*?catch \(failure\)[\s\S]*?setError\(t\('Cue 同步在阶段/,
  'Cue sync reports missing in-app Safari cookies without committing account credentials');
assert.match(museSync, /没有检测到本应用内的 Muse 登录[\s\S]*?catch \(e\)[\s\S]*?setError\(t\('Muse 同步在阶段/,
  'Muse sync reports missing in-app Safari cookies without committing account credentials');
assert.match(cueScreen, /const probeAccount = useCallback\(async \(\) => \{\s*if \(accountOperationInFlight\.current\) return false;/, 'Cue manual and automatic account synchronization share a single operation lock');
assert.match(museScreen, /async function sync\(\) \{\s*if \(!loginStoreId \|\| accountOperationInFlight\.current \|\| syncInFlight\.current\) return false;/, 'Muse manual and automatic account synchronization share a single operation lock');
assert.match(cueScreen, /let recoveryAccount: CueAccount \| null = null;[\s\S]*?recoveryAccount = saved;[\s\S]*?const storeId = recoveryStoreId \|\| createNativeLoginStoreId\(\);[\s\S]*?if \(!recoveryAccount\) await cueNative\.selectLoginSession\(storeId, ''\)/, 'Cue restores its existing account partition after a transient activation failure instead of switching to a blank login store');
assert.match(museScreen, /let recoveryAccount: Account \| null = null;[\s\S]*?recoveryAccount = saved;[\s\S]*?const storeId = recoveryStoreId \|\| createNativeLoginStoreId\(\);[\s\S]*?if \(!recoveryAccount\) await museNative\.selectLoginSession\(storeId, ''\)/, 'Muse keeps its existing account partition available after a transient activation failure');
assert.match(museSync, /if \(!loginStoreId \|\| accountOperationInFlight\.current \|\| syncInFlight\.current\) return false;[\s\S]*?accountOperationInFlight\.current = true;[\s\S]*?syncInFlight\.current = true;[\s\S]*?syncInFlight\.current = false;[\s\S]*?accountOperationInFlight\.current = false;/, 'Muse manual sync cannot stage or commit the same login concurrently');
assert.ok(cueSync.indexOf('await reloadNativeBindings();') < cueSync.indexOf("navigation.popTo('NativeAccounts')"), 'Cue navigates away from the login WebView only after bindings synchronize');
assert.ok(museSync.indexOf('await reloadNativeBindings();') < museSync.indexOf("navigation.popTo('NativeAccounts')"), 'Muse navigates away from the login WebView only after bindings synchronize');
assert.doesNotMatch(cueSync, /setSessionAuthorized\(true\)/, 'Cue does not tear down the native login view before navigating away');
assert.doesNotMatch(museSync, /setSessionAuthorized\(true\)/, 'Muse does not tear down the native login view before navigating away');
assert.doesNotMatch(cueScreen, /CUE_SYNC_CHECKPOINT_KEY[^\n]*(?:accountId|email|cookie|token)/i, 'Cue sync diagnostics must not persist account identifiers or credentials');
assert.match(cueScreen, /<ScrollView[^>]*keyboardShouldPersistTaps="always"/, 'Cue login taps must reach the embedded web form while the keyboard is open');
assert.match(museScreen, /<ScrollView[^>]*keyboardShouldPersistTaps="always"/, 'Muse login taps must reach the embedded web form while the keyboard is open');
assert.match(cueScreen, /<ScrollView[^>]*automaticallyAdjustKeyboardInsets/, 'Cue login form remains reachable above the keyboard');
assert.match(museScreen, /<ScrollView[^>]*automaticallyAdjustKeyboardInsets/, 'Muse login form remains reachable above the keyboard');
assert.match(cueScreen, /testID="cue-fullscreen-login"[\s\S]*?testID="cue-login-browser"[\s\S]*?width: '100%'[\s\S]*?height: '100%'[\s\S]*?登录完成，检查并同步账号/, 'Cue sign-in uses a full-page browser with fixed account-sync controls');
assert.match(museScreen, /testID="muse-fullscreen-login"[\s\S]*?testID="muse-login-browser"[\s\S]*?width: '100%'[\s\S]*?height: '100%'[\s\S]*?登录完成，检查并同步账号/, 'Muse sign-in uses a full-page browser with fixed account-sync controls');
assert.match(cueScreen, /testID="cue-fullscreen-login"[\s\S]*?Safari 登录[\s\S]*?testID="cue-browser-toolbar"[\s\S]*?网页后退[\s\S]*?网页前进[\s\S]*?粘贴凭据/);
assert.match(museScreen, /testID="muse-fullscreen-login"[\s\S]*?Safari[\s\S]*?testID="muse-browser-toolbar"[\s\S]*?网页后退[\s\S]*?网页前进[\s\S]*?粘贴 Cookie/);
assert.match(cueScreen, /setLoginIdentityReady\(Boolean\(currentIdentity\)\)/, 'Cue login UI readiness depends on a verified account identity rather than cookie presence alone');
assert.match(museScreen, /setLoginIdentityReady\(Boolean\(auth\)\)/, 'Muse login UI readiness depends on a verified account identity rather than cookie presence alone');
assert.match(cueScreen, /accessibilityLabel=\{t\('收起键盘'\)\} onPress=\{\(\) => Keyboard\.dismiss\(\)\}/, 'Cue login offers keyboard dismissal when typing');
assert.match(museScreen, /accessibilityLabel=\{t\('收起键盘'\)\} onPress=\{\(\) => Keyboard\.dismiss\(\)\}/, 'Muse login offers keyboard dismissal when typing');
assert.match(accountsScreen, /Safari 系统登录[\s\S]*?导入会话凭据[\s\S]*?account-filter-[\s\S]*?testID="botark-account-summary"/, 'account center follows top platform filter pills, summary bar, Safari handoff, and credential import UX');
assert.match(accountsScreen, /PlatformIconTile[\s\S]*?PlatformTagPill[\s\S]*?ellipsizeMode="middle"/, 'account center renders brand headers and compact email-first account rows');
assert.match(accountsScreen, /已连接[\s\S]*?个 Cue Agent[\s\S]*?打开 Bot[\s\S]*?授权 \/ 管理账号/, 'account center presents connection status, native agents, the bound bot, and account management');
assert.match(accountsScreen, /尚未创建 Bot[\s\S]*?创建 Bot/, 'unbound accounts have a clear create-bot action');
assert.match(cueScreen, /updateNativeBindingsForAccount\('cue',[\s\S]*?navigation\.popTo\('NativeAccounts'\)/, 'Cue sync persists account data and bot bindings before returning to account management');
assert.match(museScreen, /updateNativeBindingsForAccount\('muse',[\s\S]*?navigation\.popTo\('NativeAccounts'\)/, 'Muse sync persists account data and bot bindings before returning to account management');
assert.match(cueScreen, /allowedHosts=\{\[[^\]]*'challenges\.cloudflare\.com'/, 'Cue login must load Cloudflare Turnstile resources');
assert.match(museScreen, /allowedHosts=\{\[[^\]]*'challenges\.cloudflare\.com'/, 'Muse login must load Cloudflare challenge resources');
assert.match(museScreen, /'meta\.ai'[\s\S]*?'metaaivm\.com'[\s\S]*?'meta\.com'[\s\S]*?'facebook\.com'[\s\S]*?'instagram\.com'/, 'Muse login allows Meta identity and OAuth hosts');
for (const [provider, modName] of [['Cue', 'hermes-cue'], ['Muse', 'hermes-muse']]) {
  const webView = readSwiftFile(modName, `${provider}AccountWebView.swift`);
  assert.match(webView, /backSignal|forwardSignal|reloadSignal/, `${provider} embedded login exposes browser navigation controls`);
  assert.match(webView, /activePopup|popupViews/, `${provider} OAuth popup remains visible in the isolated login browser`);
  assert.match(webView, /closePopupSignal/, `${provider} OAuth popup can be dismissed without losing the parent login view`);
  assert.match(webView, /allowsBackForwardNavigationGestures = true/);
  assert.match(webView, /next\.customUserAgent = Self\.safariUserAgent\(\)/, `${provider} login uses a clean Mobile Safari User-Agent for Google/Meta OAuth and challenge verification`);
  assert.match(webView, /popup\.customUserAgent = Self\.safariUserAgent\(\)/, `${provider} OAuth popups inherit the clean Mobile Safari User-Agent`);
  assert.match(webView, /if navigationAction\.targetFrame\?\.isMainFrame == false \{\s*decisionHandler\(\.allow\)\s*return\s*\}/, `${provider} WebView never blocks Turnstile/OAuth subframes`);
  assert.match(webView, /raw\.hasPrefix\("about:"\) \|\| raw\.hasPrefix\("blob:"\) \|\| raw\.hasPrefix\("data:"\)/, `${provider} WebView allows challenge iframe and popup schemes`);
  assert.match(webView, /webViewWebContentProcessDidTerminate/, `${provider} WebView recovers automatically if WebContent terminates`);
  assert.match(webView, /runJavaScriptAlertPanelWithMessage[\s\S]*?runJavaScriptConfirmPanelWithMessage[\s\S]*?runJavaScriptTextInputPanelWithPrompt/, `${provider} WebView handles JS alert/confirm/prompt dialogs during auth`);
  assert.match(webView, /observe\(popup\)[\s\S]*?observe\(foregroundWebView\)/, `${provider} WebView tracks popup progress and restores parent observation on close`);
  assert.doesNotMatch(webView, /allowedHosts\.contains/, `${provider} login browser does not block secure challenge domains through a fixed host list`);
  assert.match(webView, /scrollView\.delaysContentTouches = false[\s\S]*?scrollView\.canCancelContentTouches = true/, `${provider} web login forwards taps to sign-in controls promptly`);
  assert.match(webView, /popup\.scrollView\.delaysContentTouches = false[\s\S]*?popup\.scrollView\.canCancelContentTouches = true/, `${provider} OAuth popups forward taps to sign-in controls promptly`);
  assert.doesNotMatch(webView, /loadedContentMode|browserContentMode/);
}
assert.match(cue, /ASWebAuthenticationSession[\s\S]*?callbackURLScheme: "cuedev"[\s\S]*?oauth\/desktop-callback/, 'Cue supports native Safari ASWebAuthenticationSession login handoff');
assert.match(cue, /captureCueCallbackUrl[\s\S]*?\.expires: expiry/, 'Cue WebView captures cuedev:// callback tokens with persistent expiry');
assert.match(cue, /AsyncFunction\("hasAuthCookie"\)[\s\S]*?AsyncFunction\("startSystemBrowserLogin"\)[\s\S]*?\.expires: cookieExpiry[\s\S]*?AsyncFunction\("importSessionCookies"\)[\s\S]*?\.expires: expiry/);
assert.match(cue, /enum HermesWebsiteDataStoreRegistry|HermesWebsiteDataStoreRegistry\.store\(for: identifier\)/, 'Cue caches WKWebsiteDataStore per UUID to prevent iOS 17 NetworkProcess session teardowns');
assert.match(core, /public enum HermesWebsiteDataStoreRegistry[\s\S]*?cache\[identifier\]/);
assert.match(cue, /directSessionTokens\[storeId\][\s\S]*?fallbackToken/, 'Cue retains a store-scoped session token fallback for iOS 17 ASWebAuthenticationSession handoffs');
assert.match(muse, /AsyncFunction\("hasAuthCookie"\)[\s\S]*?hatch_sess[\s\S]*?AsyncFunction\("importSessionCookies"\)[\s\S]*?\.expires: expiry/);
assert.match(muse, /HermesWebsiteDataStoreRegistry\.store\(for: identifier\)/, 'Muse caches WKWebsiteDataStore per UUID to prevent iOS 17 NetworkProcess session teardowns');
assert.match(accountsScreen, /isNativeAccountConnected[\s\S]*?需重新授权[\s\S]*?native-quota-bar-[\s\S]*?立即同步[\s\S]*?再次点击确认退出[\s\S]*?重新登录/, 'Account Center distinguishes connected vs signed-out accounts, shows quota bars, and supports inline sync and 2-tap sign-out');
const conversationsScreen = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'ConversationsScreen.tsx'), 'utf8');
const settingsScreen = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'SettingsScreen.tsx'), 'utf8');
const newAgentSheet = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'NewAgentSheet.tsx'), 'utf8');
const botSheet = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'BotSheet.tsx'), 'utf8');
assert.doesNotMatch(conversationsScreen, /workspace-accounts-pill/, 'Home top bar stays clean without an address/account pill');
assert.match(conversationsScreen, /workspace-filter-/, 'Home workspace keeps platform filter bar');
assert.match(settingsScreen, /navigation\.navigate\('Connection'\)[\s\S]*?testID="settings-accounts-card"[\s\S]*?navigation\.navigate\('NativeAccounts'\)[\s\S]*?<Text style=\{styles\.groupLabel\}>/, 'Settings places Account Management right below the Bridge card at the top');
assert.match(newAgentSheet, /testID="quick-login-cue"[\s\S]*?testID="quick-login-muse"/, 'NewAgentSheet provides tactile 2-column quick platform login cards');
assert.match(botSheet, /nativeQuotaRemainingPercent[\s\S]*?管理关联账号 \/ 重新授权/, 'BotSheet surfaces native quota bar and 1-tap account re-authorization');
const chatScreen = fs.readFileSync(path.join(__dirname, '..', 'src', 'screens', 'ChatScreen.tsx'), 'utf8');
const firstRun = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'FirstRun.tsx'), 'utf8');
assert.match(chatScreen, /testID="chat-starter-prompts"[\s\S]*?testID="native-auth-checkpoint"[\s\S]*?重新验证账号[\s\S]*?重试发送/, 'ChatScreen provides Grok Bot starter prompts and inline auth recovery checkpoint card');
assert.match(firstRun, /testID="grok-firstrun"[\s\S]*?testID="firstrun-cue"[\s\S]*?testID="firstrun-muse"/, 'FirstRun onboarding lets users pick standalone platforms immediately');
assert.doesNotMatch(accountsScreen, /botark-desktop-sync|pairBotArk/, 'Account Center stays purely phone-standalone without desktop pairing UI');
assert.deepEqual(
  parseCueCredentialCookies('Cookie: cue_session_id=tok_abc; other=1').map(c => [c.name, c.value, c.domain]),
  [['cue_session_id', 'tok_abc', '.cue.im'], ['other', '1', '.cue.im']],
);
assert.equal(parseCueCredentialCookies('Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1MSJ9.sig').length, 2);
assert.deepEqual(
  parseMuseCredentialCookies('hatch_sess=muse_tok_123').map(c => [c.name, c.value, c.domain]),
  [['hatch_sess', 'muse_tok_123', '.muse.ai']],
);
assert.throws(() => parseMuseCredentialCookies('foo=bar'), /hatch_sess/);
assert.doesNotMatch(cueScreen, /contentMode: 'mobile' \| 'desktop'/);
assert.doesNotMatch(museScreen, /contentMode: 'mobile' \| 'desktop'/);
assert.match(museLogin, /return url\.protocol === 'https:' && Boolean\(url\.hostname\)/, 'Muse login UI recognizes secure third-party verification and identity pages');
assert.match(cueScreen, /if \(!focused \|\| !account \|\| !sessionAuthorized \|\| AppState\.currentState !== 'active'\) return;/, 'Cue account refresh is paused while the user is authorizing a login');
assert.match(museScreen, /if \(!focused \|\| !account \|\| !sessionAuthorized \|\| AppState\.currentState !== 'active'\) return;/, 'Muse account refresh is paused while the user is authorizing a login');
assert.match(cue, /if !accountId\.isEmpty, !values\.isEmpty \{ try\? saveCookieHeader\(accountId: accountId, cookies: values\) \}/, 'Cue first-login cookies must not be written under an empty Keychain account');
const cueCookiePersistence = cue.slice(cue.indexOf('private func persistResponseCookies'), cue.indexOf('private func stagedHttp'));
assert.match(cueCookiePersistence, /guard !accountId\.isEmpty else \{ return \}/, 'Cue response-cookie persistence must reject anonymous login requests');
for (const [provider, modName] of [['Cue', 'hermes-cue'], ['Muse', 'hermes-muse']]) {
  const webView = readSwiftFile(modName, `${provider}AccountWebView.swift`);
  assert.match(webView, /override func layoutSubviews\(\)[\s\S]*?webView\?\.frame = bounds[\s\S]*?popupViews\.values\.forEach \{ \$0\.frame = bounds \}/, `${provider} account web view keeps the login form inside its native viewport`);
  assert.match(webView, /let identifier = UUID\(uuidString: storeId\)/, `${provider} popup requires a valid account store identifier`);
  assert.match(webView, /configuration\.websiteDataStore\.identifier == identifier/, `${provider} popup must use the originating account's isolated store`);
  assert.doesNotMatch(webView, /websiteDataStore\(storeId\)/, `${provider} web view cannot call a helper scoped to its module`);
}
for (const method of ['captureAccount', 'activateAccount', 'clearLoginSession', 'signOut']) {
  const start = muse.indexOf(`AsyncFunction("${method}")`);
  assert.notEqual(start, -1, `Muse ${method} must exist`);
  const next = muse.indexOf('\n    AsyncFunction(', start + 1);
  const body = muse.slice(start, next === -1 ? muse.length : next);
  assert.match(body, /cookieMutationGate\.(?:acquire\(\)|withLock\s*\{)/, `Muse ${method} must serialize shared WebView cookie changes`);
  assert.match(body, /cookieMutationGate\.(?:release\(\)|withLock\s*\{)/, `Muse ${method} must release the cookie gate`);
}
assert.match(cueScreen, /const accountOperationInFlight = useRef\(false\)/);
assert.match(cueScreen, /if \(accountOperationInFlight\.current\) return;/);
assert.match(museScreen, /const accountOperationInFlight = useRef\(false\)/);
assert.match(museScreen, /if \(accountOperationInFlight\.current\) return;/);
assert.match(cueScreen, /useEffect\(\(\) => \{\s*let active = true;\s*let recoveryAccount: CueAccount \| null = null;\s*let recoveryStoreId = '';/);
assert.match(museScreen, /useEffect\(\(\) => \{\s*let active = true;\s*let recoveryAccount: Account \| null = null;\s*let recoveryStoreId = '';/);
assert.match(cueScreen, /let recoveryStoreId = '';\s*accountOperationInFlight\.current = true;/);
assert.match(museScreen, /let recoveryStoreId = '';\s*accountOperationInFlight\.current = true;/);
assert.equal(nativeAccountIdentity({ viewer_id: 'account-1' }), 'account-1');
assert.equal(nativeAccountIdentity({ user: { id: 'account-2' } }), 'account-2');
assert.equal(nativeAccountIdentity({ userId: 'u-123', displayname: 'Alice', email: 'a@example.com' }), 'u-123');
assert.equal(nativeAccountIdentity({ uid: 'uid-999' }), 'uid-999');
assert.equal(nativeAccountIdentity({ ownerId: 'owner-1' }), 'owner-1');
assert.equal(nativeAccountEmail({ user: { email: 'alice@example.com' } }), 'alice@example.com');
assert.equal(nativeAccountEmail({ agentEmailInfo: { email: 'cue@manus.im' } }), 'cue@manus.im');
assert.match(muse, /"same-origin"[\s\S]*?"Sec-Fetch-Site"[\s\S]*?"cors"[\s\S]*?"Sec-Fetch-Mode"/, 'Muse native requests include Fetch Metadata headers to pass CSRF protection');
assert.match(cueScreen, /ensureNativeBindingForAccount\('cue', next/, 'Cue login automatically creates or updates the native Bot binding');
assert.match(museScreen, /ensureNativeBindingForAccount\('muse', next/, 'Muse login automatically creates or updates the native Bot binding');
assert.equal(nativeAccountMatches('account-1', { viewer: { id: 'account-1' } }), true);
assert.equal(nativeAccountMatches('account-1', { data: { user_id: 'account-2' } }), false);
assert.match(cue, /\("\/user\.v1\.UserService\/UserInfo", "POST"\)/, 'Cue native identity verification calls live UserService/UserInfo');
assert.match(cueScreen, /\['\/user\.v1\.UserService\/UserInfo', 'POST'\]/, 'Cue screen probes live UserService/UserInfo first');
assert.match(cueScreen, /'\/agents\.v1\.AgentsService\/ListAgents', 'POST', currentAccountId, JSON\.stringify\(\{ limit: 100 \}\)/, 'Cue ListAgents passes valid limit');
const nativeAgentsSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'nativeAgents.ts'), 'utf8');
const storeSrc = readStoreFramework();
assert.match(nativeAgentsSrc, /'\/agents\.v1\.AgentsService\/ListAgents', 'POST', JSON\.stringify\(\{ limit: 100 \}\)/, 'Cue directory sync passes valid limit to ListAgents');
assert.match(storeSrc, /'\/agents\.v1\.AgentsService\/ListAgents', 'POST', JSON\.stringify\(\{ limit: 100 \}\)/, 'Cue bot target refresh passes valid limit to ListAgents');
assert.match(cue, /NSUnderlyingErrorKey[\s\S]*?ssl=\\\(underlying\.code\)/, 'Cue WebView error reporting surfaces underlying SSL status codes');
assert.match(muse, /NSUnderlyingErrorKey[\s\S]*?ssl=\\\(underlying\.code\)/, 'Muse WebView error reporting surfaces underlying SSL status codes');
assert.match(cueScreen, /const confirmedMismatch = !!identity && !nativeAccountMatches\(saved\.accountId, identity\)/);
assert.match(cueScreen, /Safari 登录态不会自动共享/);
assert.match(museScreen, /Safari 登录态不会自动共享/);
assert.match(cueScreen, /classifyNativeLoginAuth\(authStatuses, Boolean\(identity && !confirmedMismatch\), confirmedMismatch\)/);
assert.match(cueScreen, /classifyNativeLoginAuth\(authStatuses, Boolean\(identity && !confirmedMismatch\), confirmedMismatch\)/, 'Cue reauthorization only follows explicit auth rejection or identity mismatch');
assert.match(museScreen, /classifyNativeLoginAuth\(authStatuses, identityMatches, identityMismatch\)/, 'Muse reauthorization only follows explicit auth rejection or identity mismatch');
assert.match(cueScreen, /<CueAccountWebView[\s\S]*?key=\{loginStoreId\}/, 'Cue login view remains stable while Cloudflare verifies the same account session');
assert.match(museScreen, /<MuseAccountWebView[\s\S]*?key=\{loginStoreId\}/, 'Muse login view remains stable while Cloudflare verifies the same account session');
assert.equal(nativeLoginFailureDisposition([401, 401]), 'reauthorize');
assert.equal(nativeLoginFailureDisposition([401, 503]), 'retry');
assert.equal(nativeLoginFailureDisposition([503]), 'retry');
assert.equal(nativeLoginFailureDisposition([200], true), 'reauthorize');
assert.equal(nativeLoginFailureDisposition([]), 'retry');
assert.equal(nativeLoginRetryDelayMs(1), 2500);
assert.equal(nativeLoginRetryDelayMs(10), 30000);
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

for (const [name, source] of [['Cue', cue], ['Muse', muse]]) {
  assert.match(source, /(?:private\s+)?func cookies\(storeId: String\? = nil\) async -> \[HTTPCookie\][\s\S]*?return await cookiesOnMainActor\(storeId: selectedStoreId\)/, `${name} cookie reads must hop to the main actor`);
  assert.match(source, /@MainActor\s+(?:private\s+)?func cookiesOnMainActor\(storeId: String\) async -> \[HTTPCookie\][\s\S]*?httpCookieStore\.getAllCookies/);
  assert.match(source, /@MainActor\s+(?:private\s+)?func setCookieOnMainActor\(_ cookie: HTTPCookie, storeId: String\) async[\s\S]*?httpCookieStore\.setCookie/);
  assert.match(source, /@MainActor\s+(?:private\s+)?func deleteCookieOnMainActor\(_ cookie: HTTPCookie, storeId: String\) async[\s\S]*?httpCookieStore\.delete/);
  assert.match(source, /@MainActor\s+(?:private\s+)?func websiteDataStore\(_ storeId: String\) -> WKWebsiteDataStore/);
  assert.match(source, /@MainActor\s+(?:private\s+)?func removeWebsiteDataStore\(_ identifier: UUID\) async/);
  assert.match(source, /(?:private\s+)?func cookies\(storeId: String\? = nil\) async -> \[HTTPCookie\] \{\s*guard let selectedStoreId = storeId \?\? [^{]+\{ return \[\] \}\s*return await cookiesOnMainActor\(storeId: selectedStoreId\)\s*\}/);
}

assert.match(muse, /struct MuseGatewayTicket[\s\S]*?cachedGatewayTicket\(for: accountId\)[\s\S]*?clearGatewayTicket\(for: accountId\)/, 'Muse caches VM lease and gateway tokens per account and invalidates on retry or sign-out');
assert.match(muse, /confidential[\s\S]*?\/api\/hatch\/cold-lease-cvm[\s\S]*?\/api\/hatch\/vm\/wake[\s\S]*?Task\.sleep/, 'Muse wakes sleeping VMs, resolves CVM via cold-lease-cvm, and retries VM lease across standard and confidential');
assert.match(cue, /assumesHTTP3Capable = false/, 'Cue disables QUIC HTTP/3 for rule-mode proxy reliability');
assert.match(core + '\n' + cue, /proxyConfigurations[\s\S]*?AsyncFunction\("setProxyConfig"\)/, 'Cue supports iOS 17 per-app ProxyConfiguration');
assert.match(muse, /assumesHTTP3Capable = false/, 'Muse disables QUIC HTTP/3 for rule-mode proxy reliability');
assert.match(core + '\n' + muse, /proxyConfigurations[\s\S]*?AsyncFunction\("setProxyConfig"\)/, 'Muse supports iOS 17 per-app ProxyConfiguration');
assert.match(accountsScreen, /testID="native-proxy-card"[\s\S]*?独立网络代理/, 'Account Management keeps collapsible in-app proxy controls');
assert.doesNotMatch(accountsScreen, /复制 Quantumult X|复制 Clash \/ Stash 规则|一键复制规则模式分流/, 'Account Management hides split-rule copy buttons');
assert.match(accountsScreen, /testID=\{`cue-account-bots-\$\{account\.accountId\}`\}/, 'Account Management displays every Cue Agent/Bot under its Cue account');
assert.doesNotMatch(conversationsScreen, /PlatformIconTile/, 'Home screen keeps its original Bloub conversation list instead of Account Management cards');
assert.match(storeSrc, /Pre-warm Cue Socket\.IO connection[\s\S]*?Pre-warm Muse subscription/, 'Chat history loader pre-warms native Cue and Muse connections');
assert.match(storeSrc, /const settleDelay = name === 'agent\.status'[\s\S]*?180[\s\S]*?650/, 'Muse replies settle cleanly after ensuring output completion');

const Module = require('node:module');
const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'expo-secure-store') return { getItemAsync: async () => null, setItemAsync: async () => {} };
  if (request === 'react-native') return { Platform: { OS: 'ios' } };
  if (request === 'expo-modules-core') {
    return {
      EventEmitter: class {},
      requireNativeModule: () => ({}),
    };
  }
  if (request === 'expo-localization') return { getLocales: () => [{ languageTag: 'zh-CN' }] };
  return origLoad.call(this, request, parent, isMain);
};
const { parseNativeProxyInput, formatRuleProxySnippet } = require('../src/nativeProxy.ts');
const { museNodeId } = require('../src/museNative.ts');
Module._load = origLoad;
const uuidV4Re = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
assert.equal(museNodeId('acct-alpha'), museNodeId('acct-alpha'), 'museNodeId must remain deterministic per account');
assert.notEqual(museNodeId('acct-alpha'), museNodeId('acct-beta'), 'museNodeId must differentiate distinct Muse accounts');
assert.match(museNodeId('acct-alpha'), uuidV4Re, 'museNodeId must use an opaque UUID v4 format');
assert.doesNotMatch(museNodeId('acct-alpha'), /hermes-ios|acct-alpha/i, 'museNodeId must not leak uniform app prefix or raw account id');
assert.match(storeSrc, /const clearForegroundTimers = \(\) =>[\s\S]*?const delayMs = index === 0 \? 250 : 250 \+ index \* 650[\s\S]*?foregroundTimers\.push\(timer\)/, 'Foreground Muse subscription recovery must stagger multi-account reconnects');
assert.deepEqual(parseNativeProxyInput('127.0.0.1:7890'), { enabled: true, scheme: 'http', host: '127.0.0.1', port: 7890, username: undefined, password: undefined });
assert.deepEqual(parseNativeProxyInput('socks5://u:p@192.168.1.2:1080'), { enabled: true, scheme: 'socks5', host: '192.168.1.2', port: 1080, username: 'u', password: 'p' });
assert.equal(parseNativeProxyInput('not a valid :999999'), null);
assert.match(formatRuleProxySnippet('clash'), /DOMAIN-SUFFIX,api\.manus\.im|DOMAIN-SUFFIX,manus\.im[\s\S]*?DOMAIN-SUFFIX,muse\.ai[\s\S]*?DOMAIN-SUFFIX,metaaivm\.com/);
assert.match(formatRuleProxySnippet('qx'), /HOST-SUFFIX,cue\.im[\s\S]*?HOST-SUFFIX,muse\.ai/);
const museNativeSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'museNative.ts'), 'utf8');
assert.match(museNativeSrc, /MUSE_LAZY_SESSION_ID = 'muse:auto'/, 'Muse supports lazy session initialization when gateway session list is empty');
assert.match(museNativeSrc, /'\/sessions\/list'/, 'Muse session listing probes the live /sessions/list gateway endpoint');
assert.match(museNativeSrc, /'\/api\/session\/list'/, 'Muse session listing prioritizes the canonical /api/session/list gateway endpoint');
assert.match(muse, /percentEncodedQuery = queryPairs\.joined\(separator: "&"\)/, 'Muse Noise WebSocket URL strictly RFC-3986 encodes auth_token and notary_token query params');
assert.match(muse, /request\.setValue\(userAgent, forHTTPHeaderField: "User-Agent"\)/, 'Muse Noise WebSocket upgrade sends browser User-Agent header');
assert.match(muse, /isOwnerRvChallenge/, 'Muse Noise handshake detects CVM owner RV challenges cleanly');
assert.match(muse, /var serviceFrame = MuseProto\.fields\(responsePayload\)/, 'Muse Noise transport decodes canonical ServiceResponse field 1 directly as ServiceFrame');
assert.match(muse, /vmHostname[\s\S]*?metaaivm\.com/, 'Muse gateway ticket extraction handles vmHostname and metaaivm.com fallback');
assert.match(muse, /case 1:[\s\S]*?case 5:/, 'Muse protobuf parser skips 64-bit and 32-bit wire types cleanly');
assert.match(cueScreen, /markPrimaryCueAgents/, 'Cue account screen identifies and sorts the primary Cue bot first');
assert.match(accountsScreen, /testID="bot-avatar-style-brand"/, 'Account Management lets users select Cue/Muse default brand avatar');

console.log('PASS: Cue and Muse account requests use saved account cookies without shared cookie storage fallbacks');
