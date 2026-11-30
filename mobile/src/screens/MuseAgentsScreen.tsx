import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Platform, ScrollView, Text, View } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { requireNativeViewManager } from 'expo-modules-core';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Page } from '../components/Page';
import { Card, Hint, PrimaryButton, Row, SectionLabel } from '../components/UI';
import { useTheme } from '../theme';
import { t, useTranslation } from '../i18n';
import { museNative, museJson, museSessions } from '../museNative';
import { parseMuseQuota } from '../museQuota';
import { preserveMuseSessionPresentation, updateNativeBindingsForAccount, type NativeAccountSnapshot } from '../nativeAgents';
import { isMuseLoginNavigationAllowed } from '../museLogin';
import { nativeAccountIdentity, nativeAccountMatches } from '../nativeAccountIdentity';
import { classifyNativeLoginAuth, retryNativeLoginCheck, stageVerifiedNativeLogin } from '../nativeLogin';
import { createNativeLoginStoreId } from '../nativeLoginStore';
import { useStore } from '../store';
import { useAppNavigation } from '../nav';
import * as SecureStore from 'expo-secure-store';
import type { RootStackParamList } from '../nav';

const KEY = 'hermes.muse.account.v1';
const ACCOUNTS_KEY = 'hermes.muse.accounts';
type AccountWebViewProps = {
  style?: object;
  storeId: string;
  sourceUrl: string;
  allowedHosts: string[];
  onNavigation?: (event: { nativeEvent?: { url?: string } }) => void;
  onOpenWindow?: (event: { nativeEvent?: { url?: string } }) => void;
  onError?: (event: { nativeEvent?: { message?: string } }) => void;
  onLoadEnd?: () => void;
};
const MuseAccountWebView = Platform.OS === 'ios'
  ? requireNativeViewManager<AccountWebViewProps>('HermesMuse', 'AccountWebView')
  : null;
type Account = { accountId: string; displayName: string; sessionStoreId?: string; sessions: NonNullable<NativeAccountSnapshot['sessions']>; quota?: Record<string, any>; quotaError?: string };

export function MuseAgentsScreen({ route }: NativeStackScreenProps<RootStackParamList, 'MuseAgents'>) {
  useTranslation();
  const navigation = useAppNavigation();
  const { reloadNativeBindings } = useStore();
  const { C } = useTheme();
  const focused = useIsFocused();
  const accountOperationInFlight = useRef(false);
  const [account, setAccount] = useState<Account | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [loginStoreId, setLoginStoreId] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [webSessionReady, setWebSessionReady] = useState(false);
  const [sessionAuthorized, setSessionAuthorized] = useState(false);
  const [error, setError] = useState('');
  const accountRef = useRef<Account | null>(account);
  accountRef.current = account;
  const syncInFlight = useRef(false);
  useEffect(() => {
    let active = true;
    accountOperationInFlight.current = true;
    void (async () => {
      try {
      const [activeRaw, registryRaw] = await Promise.all([SecureStore.getItemAsync(KEY), SecureStore.getItemAsync(ACCOUNTS_KEY)]);
      const registry = registryRaw ? JSON.parse(registryRaw) as Account[] : [];
      setAccounts(registry);
      const activeAccount = activeRaw ? JSON.parse(activeRaw) as Account : null;
      const selected = route.params?.accountId
        ? registry.find(row => row.accountId === route.params?.accountId) || (activeAccount?.accountId === route.params.accountId ? activeAccount : null)
        : route.params?.addAccount ? null : activeAccount;
      if (selected) {
        const storeId = route.params?.storeId || selected.sessionStoreId || createNativeLoginStoreId();
        const saved = { ...selected, sessionStoreId: storeId };
        const nextRegistry = [...registry.filter(row => row.accountId !== saved.accountId), saved];
        if (selected.sessionStoreId !== storeId || !registry.some(row => row.accountId === saved.accountId)) {
          await SecureStore.setItemAsync(ACCOUNTS_KEY, JSON.stringify(nextRegistry));
          setAccounts(nextRegistry);
        }
        const authStatuses: number[] = [];
        let identityMatches = false;
        let identityMismatch = false;
        let auth: Record<string, any> = {};
        try {
          await museNative.selectLoginSession(storeId, saved.accountId);
          await museNative.activateAccount(saved.accountId, storeId);
          const verified = await retryNativeLoginCheck(async () => {
            const authResult = await museNative.request(saved.accountId, '/api/auth/check', 'POST', '{}');
            authStatuses.push(authResult.status);
            if (authResult.status < 200 || authResult.status >= 300) return null;
            auth = museJson(authResult.body);
            return auth;
          }, value => value.ok === true && Boolean(value.viewer_id || value.viewerId || value.user_id || value.userId));
          if (verified) auth = verified;
          const authId = String(auth.viewer_id || auth.viewerId || auth.user_id || auth.userId || '');
          identityMatches = auth.ok === true && nativeAccountMatches(saved.accountId, { ...auth, userId: authId });
          identityMismatch = Boolean(nativeAccountIdentity(auth) && !nativeAccountMatches(saved.accountId, auth));
        } catch { identityMatches = false; }
        const authState = classifyNativeLoginAuth(authStatuses, identityMatches, identityMismatch);
        if (authState === 'rejected') {
          await museNative.clearLoginSession(storeId);
          const reauthorizedStoreId = createNativeLoginStoreId();
          await museNative.selectLoginSession(reauthorizedStoreId, '');
          const retained = { ...saved, sessionStoreId: reauthorizedStoreId };
          const refreshedRegistry = registry.map(row => row.accountId === saved.accountId ? retained : row);
          await SecureStore.setItemAsync(ACCOUNTS_KEY, JSON.stringify(refreshedRegistry));
          await SecureStore.setItemAsync(KEY, JSON.stringify(retained));
          setAccounts(refreshedRegistry);
          if (!active) return;
          setAccount(retained);
          setLoginStoreId(reauthorizedStoreId);
          setSessionAuthorized(false);
          setError(t('Muse 登录已过期，请重新登录并检查账号。'));
          return;
        }
        if (!active) return;
        setAccount(saved);
        setSessionAuthorized(authState === 'authorized');
        if (authState === 'inconclusive') setError(t('暂时无法验证账号登录状态，已保留现有登录会话。请检查网络后重试。'));
        await SecureStore.setItemAsync(KEY, JSON.stringify(saved));
        setLoginStoreId(storeId);
      } else {
        const storeId = createNativeLoginStoreId();
        await museNative.selectLoginSession(storeId, '');
        if (active) setLoginStoreId(storeId);
        if (active) setSessionAuthorized(false);
      }
    } catch {
      if (active) setError(t('Muse 账号恢复失败，请重新打开账号后重试。'));
      } finally {
        accountOperationInFlight.current = false;
        if (active) { setWebSessionReady(true); setLoading(false); }
      }
    })();
    return () => { active = false; accountOperationInFlight.current = false; };
  }, [route.params?.accountId, route.params?.addAccount, route.params?.storeId]);
  async function sync() {
    if (!loginStoreId || accountOperationInFlight.current || syncInFlight.current) return;
    accountOperationInFlight.current = true;
    setBusy(true); setError('');
    try {
      const auth = await retryNativeLoginCheck(async () => {
        const authResult = await museNative.currentRequest('/api/auth/check', 'POST', '{}');
        if (authResult.status < 200 || authResult.status >= 300) return null;
        return museJson(authResult.body);
      }, value => value.ok === true && Boolean(value.viewer_id || value.viewerId || value.user_id || value.userId));
      if (!auth) throw new Error(t('Muse 尚未确认登录或未返回账号 ID。请先完成登录后重试。'));
      const accountIdValue = auth.viewer_id || auth.viewerId || auth.user_id || auth.userId;
      if (auth.ok !== true || !accountIdValue) throw new Error(t('Muse 尚未确认登录或未返回账号 ID。请先完成登录后重试。'));
      const accountId = String(accountIdValue);
      if (account && account.accountId !== accountId) {
        throw new Error(t('登录的是另一个账号。请登录原账号，或选择添加新账号。'));
      }
      const capturedIdentity = await stageVerifiedNativeLogin(accountId, {
        stage: targetAccountId => museNative.captureAccount(targetAccountId, loginStoreId),
        verify: async targetAccountId => {
          const response = await museNative.stagedRequest(targetAccountId, '/api/auth/check', 'POST', '{}');
          return response.status >= 200 && response.status < 300 ? museJson(response.body) : null;
        },
        matches: (targetAccountId, value) => value.ok === true && nativeAccountMatches(targetAccountId, value),
        commit: targetAccountId => museNative.commitStagedAccount(targetAccountId, loginStoreId),
        discard: museNative.discardStagedAccount,
      });
      if (!capturedIdentity) throw new Error(t('暂未能确认账号身份，未替换已保存的授权。请重试。'));
      const previous = accounts.find(row => row.accountId === accountId);
      const verifiedAccount: Account = {
        accountId,
        displayName: String(auth.name || auth.email || previous?.displayName || 'Muse'),
        sessionStoreId: loginStoreId,
        sessions: previous?.sessions || [],
        quota: previous?.quota,
      };
      const verifiedRegistry = [...accounts.filter(row => row.accountId !== accountId), verifiedAccount];
      await SecureStore.setItemAsync(ACCOUNTS_KEY, JSON.stringify(verifiedRegistry));
      await SecureStore.setItemAsync(KEY, JSON.stringify(verifiedAccount));
      setAccount(verifiedAccount); setAccounts(verifiedRegistry);
      setSessionAuthorized(true);
      const sessionsResult = await museNative.gatewayRequest(accountId, '/api/session/list', 'GET', null);
      if (sessionsResult.status < 200 || sessionsResult.status >= 300) throw new Error(`Muse 会话列表读取失败（HTTP ${sessionsResult.status}）`);
      const sessionsRaw = museJson(sessionsResult.body);
      let quota: Record<string, any> | undefined;
      let quotaError: string | undefined;
      try {
        const quotaResult = await museNative.quotaAction(accountId);
        if (quotaResult.status < 200 || quotaResult.status >= 300) throw new Error(`HTTP ${quotaResult.status}`);
        quota = parseMuseQuota(quotaResult.body) || undefined;
        if (!quota) throw new Error('Invalid Muse quota response');
      } catch {
        quota = accounts.find(row => row.accountId === accountId)?.quota;
        quotaError = t('额度暂时无法刷新，显示上次读取结果。');
      }
      const nextSessions = preserveMuseSessionPresentation(museSessions(sessionsRaw), verifiedAccount.sessions);
      const next: Account = { accountId, displayName: String(auth.name || auth.email || 'Muse'), sessionStoreId: loginStoreId, sessions: nextSessions, quota, quotaError };
      const registry = [...accounts.filter(row => row.accountId !== accountId), next];
      await SecureStore.setItemAsync(ACCOUNTS_KEY, JSON.stringify(registry)); await SecureStore.setItemAsync(KEY, JSON.stringify(next));
      setAccount(next); setAccounts(registry);
      await updateNativeBindingsForAccount('muse', accountId, { accountName: next.displayName, quota, sessions: nextSessions });
      await reloadNativeBindings();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally { accountOperationInFlight.current = false; setBusy(false); }
  }
  async function refreshSavedAccount(saved: Account) {
    if (syncInFlight.current || accountOperationInFlight.current) return;
    syncInFlight.current = true;
    try {
      const authResult = await museNative.request(saved.accountId, '/api/auth/check', 'POST', '{}');
      const auth = authResult.status >= 200 && authResult.status < 300 ? museJson(authResult.body) : {};
      const authId = String(auth.viewer_id || auth.viewerId || auth.user_id || auth.userId || '');
      if (auth.ok !== true || !nativeAccountMatches(saved.accountId, { ...auth, userId: authId })) return;
      const [sessionsResult, quotaResult] = await Promise.all([
        museNative.gatewayRequest(saved.accountId, '/api/session/list', 'GET', null),
        museNative.quotaAction(saved.accountId),
      ]);
      if (sessionsResult.status < 200 || sessionsResult.status >= 300) return;
      const parsedQuota = quotaResult.status >= 200 && quotaResult.status < 300 ? parseMuseQuota(quotaResult.body) : null;
      const registryRaw = await SecureStore.getItemAsync(ACCOUNTS_KEY).catch(() => null);
      const registry = registryRaw ? JSON.parse(registryRaw) as Account[] : [];
      const latestSaved = registry.find(row => row.accountId === saved.accountId) || (accountRef.current?.accountId === saved.accountId ? accountRef.current : undefined) || saved;
      const next: Account = {
        ...latestSaved,
        displayName: String(auth.name || auth.email || latestSaved.displayName),
        sessions: preserveMuseSessionPresentation(museSessions(museJson(sessionsResult.body)), latestSaved.sessions),
        quota: parsedQuota || latestSaved.quota,
      };
      const nextRegistry = [...registry.filter(row => row.accountId !== next.accountId), next];
      await SecureStore.setItemAsync(ACCOUNTS_KEY, JSON.stringify(nextRegistry));
      if (accountRef.current?.accountId === next.accountId) {
        await SecureStore.setItemAsync(KEY, JSON.stringify(next));
        setAccount(next);
        setAccounts(nextRegistry);
      }
      await updateNativeBindingsForAccount('muse', next.accountId, { accountName: next.displayName, quota: next.quota, sessions: next.sessions });
      await reloadNativeBindings();
    } catch {
      // Keep the last successful account snapshot during temporary service failures.
    } finally {
      syncInFlight.current = false;
    }
  }
  useEffect(() => {
    if (!focused || !account || AppState.currentState !== 'active') return;
    const refresh = () => { if (AppState.currentState === 'active' && accountRef.current) void refreshSavedAccount(accountRef.current); };
    refresh();
    const timer = setInterval(refresh, 5 * 60_000);
    const subscription = AppState.addEventListener('change', state => { if (state === 'active') refresh(); });
    return () => { clearInterval(timer); subscription.remove(); };
  }, [focused, account?.accountId]);

  async function signOut() {
    if (accountOperationInFlight.current) return;
    accountOperationInFlight.current = true;
    setBusy(true);
    try {
      if (account) await museNative.signOut(account.accountId, loginStoreId);
      await museNative.clearLoginSession(loginStoreId);
      setWebSessionReady(false);
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      await museNative.removeLoginStore(loginStoreId);
      const nextStoreId = createNativeLoginStoreId();
      await museNative.selectLoginSession(nextStoreId, '');
      setLoginStoreId(nextStoreId);
      setAccount(null); setSessionAuthorized(false);
      const nextAccounts = accounts.map(row => row.accountId === account?.accountId ? { ...row, sessionStoreId: undefined } : row);
      setAccounts(nextAccounts);
      await SecureStore.setItemAsync(ACCOUNTS_KEY, JSON.stringify(nextAccounts));
      await SecureStore.deleteItemAsync(KEY);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { accountOperationInFlight.current = false; setWebSessionReady(true); setBusy(false); }
  }
  async function addAnotherAccount() {
    if (accountOperationInFlight.current) return;
    accountOperationInFlight.current = true;
    setBusy(true); setError(''); setWebSessionReady(false);
    try {
      const nextStoreId = createNativeLoginStoreId();
      await museNative.selectLoginSession(nextStoreId, '');
      setLoginStoreId(nextStoreId);
      setAccount(null);
      setSessionAuthorized(false);
      setWebSessionReady(true);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
      setWebSessionReady(true);
    } finally { accountOperationInFlight.current = false; setBusy(false); }
  }
  function handleMuseNavigation(event: { nativeEvent?: { url?: string } }) {
    const url = event.nativeEvent?.url;
    if (url && isMuseLoginNavigationAllowed(url)) setLoading(false);
  }
  function handleMuseOpenWindow(event: { nativeEvent?: { url?: string } }) {
    const url = event.nativeEvent?.url || '';
    if (isMuseLoginNavigationAllowed(url)) setLoading(false);
  }
  return <Page title={t('Muse 手机账号')}><ScrollView contentContainerStyle={{ padding: 16, gap: 12 }}>
    <Hint>{t('在此 iPhone 内通过 Muse 官方登录页授权。完成授权后，点“检查账号并同步”保存账号，再到创建 Bot 中绑定。登录 Cookie 保存在本机 iOS Keychain。')}</Hint>
    {account && <Card><View style={{ padding: 12, gap: 8 }}><Text style={{ color: C.text, fontWeight: '700' }}>{t(sessionAuthorized ? '已连接' : '授权待确认')} · {account.displayName}</Text><Text style={{ color: C.text2 }}>{account.sessions.length} {t('个原生会话')}</Text><PrimaryButton tone="quiet" label={t('创建 / 打开这个账号的 Bot')} disabled={busy || !sessionAuthorized} onPress={() => navigation.popTo('NativeAccounts', { provider: 'muse', accountId: account.accountId })} /><PrimaryButton tone="quiet" label={t('授权另一个 Muse 账号')} disabled={busy} onPress={() => void addAnotherAccount()} /><PrimaryButton tone="quiet" label={t('退出 Muse 授权')} disabled={busy} onPress={() => void signOut()} /></View></Card>}
    <PrimaryButton tone="quiet" label={busy ? t('正在同步 Muse…') : t('检查账号并同步')} disabled={busy || !webSessionReady || !loginStoreId} onPress={() => void sync()} />
    {loading ? <View style={{ height: 420, alignItems: 'center', justifyContent: 'center' }}><ActivityIndicator color={C.green} /><Text style={{ color: C.text2, marginTop: 8 }}>{t('正在打开 Muse 官方登录页…')}</Text></View> : null}
    {Platform.OS !== 'ios' || !MuseAccountWebView ? <Hint>{t('真实 Muse 登录需要 iOS 原生 WebView，请在 iPhone 应用中继续。')}</Hint> : <View style={{ height: 520, overflow: 'hidden', borderRadius: 16, borderWidth: 1, borderColor: C.line }}>{webSessionReady && loginStoreId ? <MuseAccountWebView key={loginStoreId} style={{ flex: 1 }} storeId={loginStoreId} sourceUrl={sessionAuthorized ? 'https://muse.ai/' : 'https://muse.ai/login'} allowedHosts={['muse.ai', 'google.com', 'googleusercontent.com', 'gstatic.com', 'googleapis.com', 'apple.com', 'icloud.com', 'microsoft.com', 'microsoftonline.com', 'msauth.net', 'live.com', 'hcaptcha.com']} onLoadEnd={() => setLoading(false)} onNavigation={handleMuseNavigation} onOpenWindow={handleMuseOpenWindow} onError={(event: { nativeEvent?: { message?: string } }) => { setLoading(false); setError(event.nativeEvent?.message || t('Muse 登录页加载失败，请检查网络。')); }} /> : <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}><ActivityIndicator color={C.green} /></View>}</View>}
    <SectionLabel>{t('Muse 原生会话')}</SectionLabel><Card>{(account?.sessions || []).map(row => <Row key={row.id} name={row.displayName || row.title || t('Muse 会话')} meta={row.preview || row.id} />)}</Card>
    {account?.quota && <Card><View style={{ padding: 12, gap: 4 }}>
      <Text style={{ color: C.text, fontWeight: '700' }}>{String(account.quota.tier?.name || t('Muse 额度'))}</Text>
      <Text style={{ color: C.text2 }}>{String(account.quota.usageRowLabel || t('主额度'))}：{String(account.quota.usageRowValueLabel || (account.quota.usage?.percentUsed != null ? `${account.quota.usage.percentUsed}%` : '—'))}</Text>
      {account.quota.statusSubtitle ? <Text style={{ color: C.text2 }}>{String(account.quota.statusSubtitle)}</Text> : null}
      {account.quota.topupRowLabel || account.quota.topupRowValueLabel ? <Text style={{ color: C.text2 }}>{String(account.quota.topupRowLabel || t('额外额度'))}：{String(account.quota.topupRowValueLabel || '—')}</Text> : null}
    </View></Card>}
    {account?.quotaError ? <Text style={{ color: C.text2 }}>{account.quotaError}</Text> : null}
    {error ? <Text accessibilityRole="alert" style={{ color: C.red }}>{error}</Text> : null}
  </ScrollView></Page>;
}