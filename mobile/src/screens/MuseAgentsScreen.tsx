import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Keyboard, KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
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
import { classifyNativeLoginAuth, createNativeLoginCheckpoint, parseNativeLoginCheckpoint, retryNativeLoginCheck, stageVerifiedNativeLogin } from '../nativeLogin';
import { createNativeLoginStoreId } from '../nativeLoginStore';
import { useStore } from '../store';
import { BackIcon } from '../components/Icons';
import { useAppNavigation } from '../nav';
import * as SecureStore from 'expo-secure-store';
import type { RootStackParamList } from '../nav';

const KEY = 'hermes.muse.account.v1';
const ACCOUNTS_KEY = 'hermes.muse.accounts';
const MUSE_SYNC_CHECKPOINT_KEY = 'hermes.muse.sync-checkpoint';
type AccountWebNavigationEvent = { nativeEvent?: { url?: string; canGoBack?: boolean; canGoForward?: boolean; isPopup?: boolean } };
type AccountWebResponseEvent = { nativeEvent?: { statusCode?: number; rayId?: string; isCloudflareChallenge?: boolean; isForMainFrame?: boolean } };
type AccountWebViewProps = {
  style?: object;
  storeId: string;
  sourceUrl: string;
  allowedHosts: string[];
  onNavigation?: (event: AccountWebNavigationEvent) => void;
  onOpenWindow?: (event: { nativeEvent?: { url?: string } }) => void;
  onResponse?: (event: AccountWebResponseEvent) => void;
  onError?: (event: { nativeEvent?: { message?: string } }) => void;
  onLoadEnd?: () => void;
  backSignal: number;
  forwardSignal: number;
  reloadSignal: number;
  closePopupSignal: number;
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
  const insets = useSafeAreaInsets();
  const focused = useIsFocused();
  const accountOperationInFlight = useRef(false);
  const [account, setAccount] = useState<Account | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [loginStoreId, setLoginStoreId] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [browserState, setBrowserState] = useState({ canGoBack: false, canGoForward: false, isPopup: false });
  const [cloudflareStatus, setCloudflareStatus] = useState('');
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const [backSignal, setBackSignal] = useState(0);
  const [forwardSignal, setForwardSignal] = useState(0);
  const [reloadSignal, setReloadSignal] = useState(0);
  const [closePopupSignal, setClosePopupSignal] = useState(0);
  const [webSessionReady, setWebSessionReady] = useState(false);
  const [loginCookieReady, setLoginCookieReady] = useState(false);
  const [loginIdentityReady, setLoginIdentityReady] = useState(false);
  const [sessionAuthorized, setSessionAuthorized] = useState(false);
  const [error, setError] = useState('');
  const accountRef = useRef<Account | null>(account);
  accountRef.current = account;
  const syncInFlight = useRef(false);
  const loginCookieCheckRunning = useRef(false);
  useEffect(() => {
    setLoginCookieReady(false);
    setLoginIdentityReady(false);
  }, [loginStoreId]);

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSubscription = Keyboard.addListener(showEvent, () => setKeyboardVisible(true));
    const hideSubscription = Keyboard.addListener(hideEvent, () => setKeyboardVisible(false));
    return () => {
      showSubscription.remove();
      hideSubscription.remove();
    };
  }, []);

  useEffect(() => {
    let active = true;
    let recoveryAccount: Account | null = null;
    let recoveryStoreId = '';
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
        recoveryAccount = saved;
        recoveryStoreId = storeId;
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
    } catch (failure) {
      if (active) {
        setError(failure instanceof Error ? failure.message : t('Muse 账号恢复失败，请重新打开账号后重试。'));
        const storeId = recoveryStoreId || createNativeLoginStoreId();
        if (!recoveryAccount) await museNative.selectLoginSession(storeId, '').catch(() => undefined);
        if (recoveryAccount) {
          setAccount(recoveryAccount);
          setSessionAuthorized(false);
          await SecureStore.setItemAsync(KEY, JSON.stringify(recoveryAccount)).catch(() => undefined);
        }
        setLoginStoreId(storeId);
      }
      } finally {
        accountOperationInFlight.current = false;
        if (active) { setWebSessionReady(true); setLoading(false); }
      }
    })();
    return () => { active = false; accountOperationInFlight.current = false; };
  }, [route.params?.accountId, route.params?.addAccount, route.params?.storeId]);
  useEffect(() => {
    let active = true;
    void SecureStore.getItemAsync(MUSE_SYNC_CHECKPOINT_KEY).then(async raw => {
      const checkpoint = parseNativeLoginCheckpoint(raw);
      if (checkpoint && active) {
        setError(t('上次 Muse 账号同步意外中断（阶段：{0}）。请重新检查；若仍闪退，请导出 iOS 崩溃报告。', { '0': checkpoint.stage }));
      }
      if (raw) await SecureStore.deleteItemAsync(MUSE_SYNC_CHECKPOINT_KEY).catch(() => undefined);
    }).catch(() => undefined);
    return () => { active = false; };
  }, []);
  async function sync() {
    if (!loginStoreId || accountOperationInFlight.current || syncInFlight.current) return false;
    accountOperationInFlight.current = true;
    syncInFlight.current = true;
    setBusy(true); setError('');
    let syncStage = '准备检查';
    let syncSucceeded = false;
    const markSyncCheckpoint = (stage: string) => {
      syncStage = stage;
      return SecureStore.setItemAsync(MUSE_SYNC_CHECKPOINT_KEY, createNativeLoginCheckpoint(stage)).catch(() => undefined);
    };
    try {
      await markSyncCheckpoint('检查应用内登录 Cookie');
      const hasAppLogin = await retryNativeLoginCheck(
        async () => await museNative.hasLoginSession(loginStoreId) ? true : null,
        Boolean,
      );
      setLoginCookieReady(Boolean(hasAppLogin));
      if (!hasAppLogin) {
        throw new Error(t('没有检测到本应用内的 Muse 登录。Safari 登录态不会自动共享，请回到应用内完成登录后重试。'));
      }
      await markSyncCheckpoint('读取 Muse 账号身份');
      const auth = await retryNativeLoginCheck(async () => {
        const authResult = await museNative.currentRequest('/api/auth/check', 'POST', '{}');
        if (authResult.status < 200 || authResult.status >= 300) return null;
        return museJson(authResult.body);
      }, value => value.ok === true && Boolean(value.viewer_id || value.viewerId || value.user_id || value.userId));
      setLoginIdentityReady(Boolean(auth));
      if (!auth) throw new Error(t('没有检测到本应用内的 Muse 登录。Safari 登录态不会自动共享，请回到应用内完成登录后重试。'));
      const accountIdValue = auth.viewer_id || auth.viewerId || auth.user_id || auth.userId;
      if (auth.ok !== true || !accountIdValue) throw new Error(t('没有检测到本应用内的 Muse 登录。Safari 登录态不会自动共享，请回到应用内完成登录后重试。'));
      const accountId = String(accountIdValue);
      if (account && account.accountId !== accountId) {
        throw new Error(t('登录的是另一个账号。请登录原账号，或选择添加新账号。'));
      }
      await markSyncCheckpoint('隔离并验证账号凭证');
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
      await markSyncCheckpoint('保存已验证账号');
      await SecureStore.setItemAsync(ACCOUNTS_KEY, JSON.stringify(verifiedRegistry));
      await SecureStore.setItemAsync(KEY, JSON.stringify(verifiedAccount));
      setAccount(verifiedAccount); setAccounts(verifiedRegistry);
      await markSyncCheckpoint('同步会话与额度');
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
      await markSyncCheckpoint('更新账号 Bot 绑定');
      await updateNativeBindingsForAccount('muse', accountId, { accountName: next.displayName, quota, sessions: nextSessions });
      await reloadNativeBindings();
      syncSucceeded = true;
      navigation.popTo('NativeAccounts');
      return true;
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      await SecureStore.setItemAsync(MUSE_SYNC_CHECKPOINT_KEY, createNativeLoginCheckpoint(`失败：${syncStage}`)).catch(() => undefined);
      setError(t('Muse 同步在阶段“{0}”失败：{1}', { '0': syncStage, '1': message }));
      return false;
    } finally {
      if (syncSucceeded) await SecureStore.deleteItemAsync(MUSE_SYNC_CHECKPOINT_KEY).catch(() => undefined);
      syncInFlight.current = false;
      accountOperationInFlight.current = false; setBusy(false);
    }
  }

  useEffect(() => {
    if (!focused || !webSessionReady || sessionAuthorized || !loginStoreId) return;
    let active = true;
    const check = async () => {
      if (!active || loginCookieCheckRunning.current || accountOperationInFlight.current) return;
      loginCookieCheckRunning.current = true;
      try {
        const hasAppLogin = await museNative.hasLoginSession(loginStoreId);
        if (active) setLoginCookieReady(hasAppLogin);
      } catch { } finally {
        loginCookieCheckRunning.current = false;
      }
    };
    void check();
    const timer = setInterval(() => { void check(); }, 1500);
    return () => { active = false; clearInterval(timer); };
  }, [focused, loginStoreId, sessionAuthorized, webSessionReady]);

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
    if (!focused || !account || !sessionAuthorized || AppState.currentState !== 'active') return;
    const refresh = () => { if (AppState.currentState === 'active' && accountRef.current) void refreshSavedAccount(accountRef.current); };
    refresh();
    const timer = setInterval(refresh, 5 * 60_000);
    const subscription = AppState.addEventListener('change', state => { if (state === 'active') refresh(); });
    return () => { clearInterval(timer); subscription.remove(); };
  }, [focused, account?.accountId, sessionAuthorized]);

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
      setLoading(true);
      setBrowserState({ canGoBack: false, canGoForward: false, isPopup: false });
      setBackSignal(0); setForwardSignal(0); setReloadSignal(0); setClosePopupSignal(0);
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
  function handleMuseNavigation(event: AccountWebNavigationEvent) {
    const url = event.nativeEvent?.url;
    setBrowserState(current => ({ canGoBack: Boolean(event.nativeEvent?.canGoBack), canGoForward: Boolean(event.nativeEvent?.canGoForward), isPopup: Boolean(event.nativeEvent?.isPopup) }));
    if (url && isMuseLoginNavigationAllowed(url)) setLoading(false);
  }
  function handleMuseOpenWindow(event: { nativeEvent?: { url?: string } }) {
    const url = event.nativeEvent?.url || '';
    if (isMuseLoginNavigationAllowed(url)) setLoading(false);
  }
  function handleMuseResponse(event: AccountWebResponseEvent) {
    const response = event.nativeEvent;
    if (!response) return;
    if (response.isCloudflareChallenge) {
      const rayId = response.rayId?.trim();
      setCloudflareStatus(rayId ? t('检测到 Cloudflare 验证页（Ray ID：{0}）', { '0': rayId }) : t('检测到 Cloudflare 验证页，请查看挑战页提示。'));
      return;
    }
    if (response.isForMainFrame && response.statusCode && response.statusCode >= 200 && response.statusCode < 400) {
      setCloudflareStatus('');
    }
  }
  return <Page title={t('Muse 手机账号')} immersive={!sessionAuthorized}>
    {sessionAuthorized ? <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }} keyboardShouldPersistTaps="always" automaticallyAdjustKeyboardInsets>
      {account && <Card><View style={{ padding: 12, gap: 8 }}><Text style={{ color: C.text, fontWeight: '700' }}>{t('已连接')} · {account.displayName}</Text><Text style={{ color: C.text2 }}>{account.sessions.length} {t('个原生会话')}</Text><PrimaryButton tone="quiet" label={t('同步 Muse 账号')} disabled={busy} onPress={() => void sync()} /><PrimaryButton tone="quiet" label={t('打开账号管理')} onPress={() => navigation.popTo('NativeAccounts')} /><PrimaryButton tone="quiet" label={t('授权另一个 Muse 账号')} disabled={busy} onPress={() => void addAnotherAccount()} /><PrimaryButton tone="quiet" label={t('退出 Muse 授权')} disabled={busy} onPress={() => void signOut()} /></View></Card>}
      <SectionLabel>{t('Muse 原生会话')}</SectionLabel><Card>{(account?.sessions || []).map(row => <Row key={row.id} name={row.displayName || row.title || t('Muse 会话')} meta={row.preview || row.id} />)}</Card>
      {account?.quota && <Card><View style={{ padding: 12, gap: 4 }}>
        <Text style={{ color: C.text, fontWeight: '700' }}>{String(account.quota.tier?.name || t('Muse 额度'))}</Text>
        <Text style={{ color: C.text2 }}>{String(account.quota.usageRowLabel || t('主额度'))}：{String(account.quota.usageRowValueLabel || (account.quota.usage?.percentUsed != null ? `${account.quota.usage.percentUsed}%` : '—'))}</Text>
        {account.quota.statusSubtitle ? <Text style={{ color: C.text2 }}>{String(account.quota.statusSubtitle)}</Text> : null}
        {account.quota.topupRowLabel || account.quota.topupRowValueLabel ? <Text style={{ color: C.text2 }}>{String(account.quota.topupRowLabel || t('额外额度'))}：{String(account.quota.topupRowValueLabel || '—')}</Text> : null}
      </View></Card>}
      {account?.quotaError ? <Text style={{ color: C.text2 }}>{account.quotaError}</Text> : null}
      {error ? <Text accessibilityRole="alert" style={{ color: C.red }}>{error}</Text> : null}
    </ScrollView> : <KeyboardAvoidingView testID="muse-fullscreen-login" style={{ flex: 1, minHeight: 0 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      {!keyboardVisible ? <View style={{ minHeight: 58, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, gap: 11, borderBottomWidth: 1, borderBottomColor: C.line }}>
        <Pressable accessibilityRole="button" accessibilityLabel={t('返回')} onPress={() => navigation.goBack()} style={{ width: 36, height: 36, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: C.card }}><BackIcon /></Pressable>
        <View style={{ width: 34, height: 34, alignItems: 'center', justifyContent: 'center', borderRadius: 11, backgroundColor: '#2563eb22' }}><Text style={{ color: '#5796ff', fontWeight: '800', fontSize: 15 }}>M</Text></View>
        <View style={{ flex: 1, gap: 2 }}><Text style={{ color: C.text, fontSize: 13, fontWeight: '700' }}>{t('Muse 官方登录')}</Text><Text style={{ color: C.text2, fontSize: 11 }}>{t('账号授权在本机独立保存')}</Text></View>
        <View style={{ paddingHorizontal: 9, paddingVertical: 5, borderRadius: 12, backgroundColor: C.selected }}><Text style={{ color: C.green, fontSize: 10, fontWeight: '600' }}>{t('安全连接')}</Text></View>
      </View> : null}
      {Platform.OS !== 'ios' || !MuseAccountWebView ? <View style={{ flex: 1, justifyContent: 'center', padding: 20 }}><Hint>{t('真实 Muse 登录需要 iOS 原生 WebView，请在 iPhone 应用中继续。')}</Hint></View> : <View testID="muse-login-browser" style={{ flex: 1, minHeight: 0, backgroundColor: C.bg }}>{webSessionReady && loginStoreId ? <MuseAccountWebView key={loginStoreId} style={{ flex: 1, width: '100%', height: '100%' }} storeId={loginStoreId} sourceUrl="https://muse.ai/" backSignal={backSignal} forwardSignal={forwardSignal} reloadSignal={reloadSignal} closePopupSignal={closePopupSignal} allowedHosts={['muse.ai', 'meta.ai', 'metaaivm.com', 'meta.com', 'facebook.com', 'fbcdn.net', 'instagram.com', 'cdninstagram.com', 'google.com', 'googleusercontent.com', 'gstatic.com', 'googleapis.com', 'apple.com', 'icloud.com', 'hcaptcha.com', 'cloudflare.com', 'challenges.cloudflare.com']} onLoadEnd={() => setLoading(false)} onNavigation={handleMuseNavigation} onOpenWindow={handleMuseOpenWindow} onResponse={handleMuseResponse} onError={(event: { nativeEvent?: { message?: string } }) => { setLoading(false); setError(event.nativeEvent?.message || t('Muse 登录页加载失败，请检查网络。')); }} /> : <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}><ActivityIndicator color={C.green} /></View>}</View>}
      {keyboardVisible ? <View testID="muse-keyboard-toolbar" style={{ minHeight: 42, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', borderTopWidth: 1, borderTopColor: C.line, backgroundColor: C.sheet }}>
        <Pressable accessibilityRole="button" accessibilityLabel={t('收起键盘')} onPress={() => Keyboard.dismiss()} style={{ paddingHorizontal: 12, paddingVertical: 7, borderRadius: 9, backgroundColor: C.selected }}><Text style={{ color: C.green, fontSize: 12 }}>{t('收起键盘')}</Text></Pressable>
      </View> : <View testID="muse-browser-toolbar" style={{ minHeight: 46, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', gap: 8, borderTopWidth: 1, borderTopColor: C.line, backgroundColor: C.sheet }}>
        <Pressable accessibilityRole="button" accessibilityLabel={t('网页后退')} disabled={!browserState.canGoBack} onPress={() => setBackSignal(value => value + 1)} style={{ width: 36, height: 36, alignItems: 'center', justifyContent: 'center', opacity: browserState.canGoBack ? 1 : 0.35 }}><Text style={{ color: C.text, fontSize: 20 }}>‹</Text></Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel={t('网页前进')} disabled={!browserState.canGoForward} onPress={() => setForwardSignal(value => value + 1)} style={{ width: 36, height: 36, alignItems: 'center', justifyContent: 'center', opacity: browserState.canGoForward ? 1 : 0.35 }}><Text style={{ color: C.text, fontSize: 20 }}>›</Text></Pressable>
        <Text numberOfLines={1} style={{ flex: 1, color: C.text2, fontSize: 11 }}>{browserState.isPopup ? t('安全登录窗口 · Muse') : t('muse.ai · 独立账号浏览器')}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel={t('收起键盘')} onPress={() => Keyboard.dismiss()} style={{ paddingHorizontal: 9, paddingVertical: 7, borderRadius: 9, backgroundColor: C.selected }}><Text style={{ color: C.green, fontSize: 11 }}>{t('收起键盘')}</Text></Pressable>
        {browserState.isPopup ? <Pressable accessibilityRole="button" accessibilityLabel={t('关闭登录窗口')} onPress={() => setClosePopupSignal(value => value + 1)} style={{ paddingHorizontal: 10, paddingVertical: 7 }}><Text style={{ color: C.green, fontSize: 11 }}>{t('关闭')}</Text></Pressable> : <Pressable accessibilityRole="button" accessibilityLabel={t('刷新登录页')} onPress={() => setReloadSignal(value => value + 1)} style={{ paddingHorizontal: 10, paddingVertical: 7 }}><Text style={{ color: C.green, fontSize: 11 }}>{t('刷新')}</Text></Pressable>}
      </View>}
      {!keyboardVisible ? <View testID="muse-login-actions" style={{ paddingHorizontal: 16, paddingTop: 11, paddingBottom: Math.max(12, insets.bottom + 8), gap: 8, borderTopWidth: 1, borderTopColor: C.line, backgroundColor: C.sheet }}>
        {error ? <Text accessibilityRole="alert" style={{ color: C.red, fontSize: 12 }}>{error}</Text> : null}
        {cloudflareStatus ? <Text accessibilityRole="alert" selectable style={{ color: C.red, textAlign: 'center', fontSize: 11 }}>{cloudflareStatus}</Text> : null}
        {loginIdentityReady ? <Text style={{ color: C.green, textAlign: 'center', fontSize: 11 }}>{t('已验证应用内 Muse 账号，可以安全同步。')}</Text> : <Text style={{ color: C.text2, textAlign: 'center', fontSize: 11 }}>{loading ? t('正在打开 Muse 官方登录页…') : t('请在上方浏览器内登录。Safari 登录状态不会自动共享；应用确认账号身份后才可同步。')}</Text>}
        <Text style={{ color: C.text2, textAlign: 'center', fontSize: 11 }}>{t('Muse 验证码按钮灰色时，请先完成页面显示的安全验证。')}</Text>
        <PrimaryButton label={busy ? t('正在同步 Muse…') : t('登录完成，检查并同步账号')} disabled={busy || !webSessionReady || !loginStoreId} onPress={() => void sync()} />
      </View> : null}
    </KeyboardAvoidingView>}
  </Page>;
}
