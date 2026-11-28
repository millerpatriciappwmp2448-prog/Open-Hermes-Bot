import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Platform, ScrollView, Text, View } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { WebView, type WebViewNavigation } from 'react-native-webview';
import { Page } from '../components/Page';
import { Card, Hint, PrimaryButton, Row, SectionLabel } from '../components/UI';
import { useTheme } from '../theme';
import { t, useTranslation } from '../i18n';
import { museNative, museJson, museSessions } from '../museNative';
import { parseMuseQuota } from '../museQuota';
import { preserveMuseSessionPresentation, readNativeBindings, updateNativeBindingsForAccount, type NativeAccountSnapshot } from '../nativeAgents';
import { isMuseLoginNavigationAllowed } from '../museLogin';
import { nativeAccountMatches } from '../nativeAccountIdentity';
import { useStore } from '../store';
import * as SecureStore from 'expo-secure-store';

const KEY = 'hermes.muse.account.v1';
const ACCOUNTS_KEY = 'hermes.muse.accounts';
const MuseWebView = WebView as any;
type Account = { accountId: string; displayName: string; sessions: NonNullable<NativeAccountSnapshot['sessions']>; quota?: Record<string, any>; quotaError?: string };

export function MuseAgentsScreen() {
  useTranslation();
  const { removeBot } = useStore();
  const { C } = useTheme();
  const { reloadNativeBindings } = useStore();
  const focused = useIsFocused();
  const web = useRef<WebView>(null);
  const accountOperationInFlight = useRef(false);
  const [account, setAccount] = useState<Account | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [webSessionReady, setWebSessionReady] = useState(false);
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
      if (activeRaw) {
        const saved = JSON.parse(activeRaw) as Account;
        await museNative.activateAccount(saved.accountId);
        if (!active) return;
        setAccount(saved);
      } else await museNative.clearLoginSession();
    } catch {
      await museNative.clearLoginSession().catch(() => undefined);
      if (active) setAccount(null);
      } finally {
        accountOperationInFlight.current = false;
        if (active) { setWebSessionReady(true); setLoading(false); }
      }
    })();
    return () => { active = false; accountOperationInFlight.current = false; };
  }, []);
  async function sync() {
    if (accountOperationInFlight.current || syncInFlight.current) return;
    accountOperationInFlight.current = true;
    setBusy(true); setError('');
    let capturedAccountId: string | undefined;
    let accountSaved = false;
    try {
      const authResult = await museNative.currentRequest('/api/auth/check', 'POST', '{}');
      if (authResult.status < 200 || authResult.status >= 300) throw new Error(`Muse 登录检查失败（HTTP ${authResult.status}）`);
      const auth = museJson(authResult.body);
      const accountIdValue = auth.viewer_id || auth.viewerId || auth.user_id || auth.userId;
      if (auth.ok !== true || !accountIdValue) throw new Error(t('Muse 尚未确认登录或未返回账号 ID。请先完成登录后重试。'));
      const accountId = String(accountIdValue);
      await museNative.captureAccount(accountId);
      capturedAccountId = accountId;
      const capturedAuth = await museNative.request(accountId, '/api/auth/check', 'POST', '{}');
      const capturedIdentity = capturedAuth.status >= 200 && capturedAuth.status < 300 ? museJson(capturedAuth.body) : {};
      if (capturedAuth.status < 200 || capturedAuth.status >= 300 || capturedIdentity.ok !== true || !nativeAccountMatches(accountId, capturedIdentity)) {
        await museNative.signOut(accountId).catch(() => undefined);
        throw new Error(t('Muse 登录账号在保存前后不一致。为防止串号，请重新登录后重试。'));
      }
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
      const nextSessions = preserveMuseSessionPresentation(
        museSessions(sessionsRaw),
        accounts.find(row => row.accountId === accountId)?.sessions,
      );
      const next: Account = { accountId, displayName: String(auth.name || auth.email || 'Muse'), sessions: nextSessions, quota, quotaError };
      const registry = [...accounts.filter(row => row.accountId !== accountId), next];
      await SecureStore.setItemAsync(ACCOUNTS_KEY, JSON.stringify(registry)); await SecureStore.setItemAsync(KEY, JSON.stringify(next));
      accountSaved = true;
      setAccount(next); setAccounts(registry);
      await updateNativeBindingsForAccount('muse', accountId, { accountName: next.displayName, quota, sessions: nextSessions });
      await reloadNativeBindings();
    } catch (e) {
      if (capturedAccountId && !accountSaved) {
        await museNative.signOut(capturedAccountId).catch(() => undefined);
        const activeRaw = await SecureStore.getItemAsync(KEY).catch(() => null);
        let previousAccount: Account | null = null;
        try { if (activeRaw) previousAccount = JSON.parse(activeRaw) as Account; } catch { previousAccount = null; }
        if (previousAccount?.accountId === capturedAccountId) {
          await SecureStore.deleteItemAsync(KEY).catch(() => undefined);
          setAccount(null);
        } else if (previousAccount?.accountId) {
          await museNative.activateAccount(previousAccount.accountId).catch(() => undefined);
          setAccount(previousAccount);
          setWebSessionReady(true);
          web.current?.injectJavaScript(`location.replace('https://muse.ai/'); true;`);
        }
      }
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
      if (account) {
        const bindings = await readNativeBindings();
        for (const binding of bindings.filter(row => row.provider === 'muse' && row.accountId === account.accountId)) await removeBot(binding.id);
        await museNative.signOut(account.accountId);
      }
      await museNative.clearLoginSession();
      const next = accounts.filter(row => row.accountId !== account?.accountId);
      setAccounts(next); setAccount(null);
      await SecureStore.setItemAsync(ACCOUNTS_KEY, JSON.stringify(next));
      await SecureStore.deleteItemAsync(KEY);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { accountOperationInFlight.current = false; setWebSessionReady(true); setBusy(false); }
  }
  async function addAnotherAccount() {
    if (accountOperationInFlight.current) return;
    accountOperationInFlight.current = true;
    setBusy(true); setError(''); setWebSessionReady(false);
    try {
      web.current?.stopLoading();
      await museNative.clearLoginSession();
      setAccount(null);
      setWebSessionReady(true);
      web.current?.injectJavaScript(`location.replace('https://muse.ai/login'); true;`);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
      setWebSessionReady(true);
    } finally { accountOperationInFlight.current = false; setBusy(false); }
  }
  return <Page title={t('Muse 手机账号')}><ScrollView contentContainerStyle={{ padding: 16, gap: 12 }}>
    <Hint>{t('在此 iPhone 内直接登录 Muse。Cookie 保存在 iOS Keychain，不经过 Hermes 或桌面端。')}</Hint>
    {account && <Card><View style={{ padding: 12, gap: 8 }}><Text style={{ color: C.text, fontWeight: '700' }}>{t('已连接')} · {account.displayName}</Text><Text style={{ color: C.text2 }}>{account.sessions.length} {t('个原生会话')}</Text><PrimaryButton tone="quiet" label={t('绑定另一个 Muse 账号为新 Bot')} disabled={busy} onPress={() => void addAnotherAccount()} /><PrimaryButton tone="quiet" label={t('退出 Muse 账号')} disabled={busy} onPress={() => void signOut()} /></View></Card>}
    <PrimaryButton tone="quiet" label={busy ? t('正在同步 Muse…') : t('检查账号并同步')} disabled={busy} onPress={() => void sync()} />
    {loading ? <View style={{ height: 420, alignItems: 'center', justifyContent: 'center' }}><ActivityIndicator color={C.green} /><Text style={{ color: C.text2, marginTop: 8 }}>{t('正在打开 Muse 官方登录页…')}</Text></View> : null}
    {Platform.OS === 'web' ? <Hint>{t('真实 Muse 登录需要 iOS 原生 WebView，请在 iPhone 应用中继续。')}</Hint> : <View style={{ height: 520, overflow: 'hidden', borderRadius: 16, borderWidth: 1, borderColor: C.line }}>{webSessionReady ? <MuseWebView ref={web} source={{ uri: account ? 'https://muse.ai/' : 'https://muse.ai/login' }} javaScriptEnabled domStorageEnabled setSupportMultipleWindows={false} onLoadEnd={() => setLoading(false)} onError={() => { setLoading(false); setError(t('Muse 登录页加载失败，请检查网络。')); }} onShouldStartLoadWithRequest={(r: WebViewNavigation) => isMuseLoginNavigationAllowed(r.url)} /> : <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}><ActivityIndicator color={C.green} /></View>}</View>}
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