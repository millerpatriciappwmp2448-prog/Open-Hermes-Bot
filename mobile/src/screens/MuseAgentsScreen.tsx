import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Keyboard, Linking, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { requireNativeViewManager } from 'expo-modules-core';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Page } from '../components/Page';
import { Card, Hint, PrimaryButton, Row, SectionLabel } from '../components/UI';
import { useTheme } from '../theme';
import { t, useTranslation } from '../i18n';
import { museNative, museJson, museSessions } from '../museNative';
import { parseMuseCredentialCookies } from '../nativeCredentials';
import { parseMuseQuota } from '../museQuota';
import { discoverMuseAccountEmail, ensureNativeBindingForAccount, nativeQuotaRemainingPercent, preserveMuseSessionPresentation, updateNativeBindingsForAccount, type NativeAccountSnapshot } from '../nativeAgents';
import { isMuseCheckpointUrl, isMuseLoginNavigationAllowed } from '../museLogin';
import { isGenericNativeLabel, nativeAccountEmail, nativeAccountHeadingInfo, nativeAccountIdentity, nativeAccountMatches, pickPreferredAccountEmail } from '../nativeAccountIdentity';
import { classifyNativeLoginAuth, createNativeLoginCheckpoint, isProxyOrWafBlockResponse, parseNativeLoginCheckpoint, retryNativeLoginCheck, stageVerifiedNativeLogin } from '../nativeLogin';
import { createNativeLoginStoreId } from '../nativeLoginStore';
import { useStore } from '../store';
import { BackIcon } from '../components/Icons';
import { PlatformIconTile, PlatformTagPill } from '../components/PlatformIcons';
import { useAppNavigation } from '../nav';
import * as SecureStore from 'expo-secure-store';
import * as Clipboard from 'expo-clipboard';
import type { RootStackParamList } from '../nav';

const KEY = 'hermes.muse.account.v1';
const ACCOUNTS_KEY = 'hermes.muse.accounts';
const MUSE_SYNC_CHECKPOINT_KEY = 'hermes.muse.sync-checkpoint';
const SECURE_WRITE_OPTIONS = typeof (SecureStore as { AFTER_FIRST_UNLOCK?: unknown }).AFTER_FIRST_UNLOCK === 'number'
  ? { keychainAccessible: (SecureStore as { AFTER_FIRST_UNLOCK: number }).AFTER_FIRST_UNLOCK }
  : undefined;
function setSecureItem(key: string, value: string): Promise<void> {
  return SECURE_WRITE_OPTIONS
    ? SecureStore.setItemAsync(key, value, SECURE_WRITE_OPTIONS)
    : SecureStore.setItemAsync(key, value);
}
function displayHostFor(rawUrl: string, fallback: string): string {
  try {
    return new URL(rawUrl).host || fallback;
  } catch {
    return fallback;
  }
}
type AccountWebNavigationEvent = { nativeEvent?: { url?: string; canGoBack?: boolean; canGoForward?: boolean; isPopup?: boolean } };
type AccountWebProgressEvent = { nativeEvent?: { progress?: number; loading?: boolean } };
type AccountWebViewProps = {
  style?: object;
  storeId: string;
  sourceUrl: string;
  allowedHosts: string[];
  onNavigation?: (event: AccountWebNavigationEvent) => void;
  onOpenWindow?: (event: { nativeEvent?: { url?: string } }) => void;
  onProgress?: (event: AccountWebProgressEvent) => void;
  onError?: (event: { nativeEvent?: { message?: string } }) => void;
  onLoadEnd?: () => void;
  onBrowserState?: (event: { nativeEvent?: { type?: string; email?: string } }) => void;
  backSignal: number;
  forwardSignal: number;
  reloadSignal: number;
  closePopupSignal: number;
};
const MuseAccountWebView = Platform.OS === 'ios'
  ? requireNativeViewManager<AccountWebViewProps>('HermesMuse', 'AccountWebView')
  : null;
type Account = { accountId: string; displayName: string; email?: string; note?: string; sessionStoreId?: string; signedOut?: boolean; sessions: NonNullable<NativeAccountSnapshot['sessions']>; quota?: Record<string, any>; quotaError?: string };

export function MuseAgentsScreen({ route }: NativeStackScreenProps<RootStackParamList, 'MuseAgents'>) {
  useTranslation();
  const navigation = useAppNavigation();
  const { reloadNativeBindings } = useStore();
  const { C, scheme } = useTheme();
  const isDark = scheme === 'dark';
  const emeraldInk = isDark ? '#34d399' : '#059669';
  const bluePillBg = isDark ? 'rgba(59,130,246,0.20)' : '#e8f1ff';
  const bluePillInk = isDark ? '#7db4ff' : '#2563eb';
  const insets = useSafeAreaInsets();
  const focused = useIsFocused();
  const accountOperationInFlight = useRef(false);
  const [account, setAccount] = useState<Account | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [loginStoreId, setLoginStoreId] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadProgress, setLoadProgress] = useState(0);
  const [currentUrl, setCurrentUrl] = useState('https://muse.ai/');
  const [browserState, setBrowserState] = useState({ canGoBack: false, canGoForward: false, isPopup: false });
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const [backSignal, setBackSignal] = useState(0);
  const [forwardSignal, setForwardSignal] = useState(0);
  const [reloadSignal, setReloadSignal] = useState(0);
  const [closePopupSignal, setClosePopupSignal] = useState(0);
  const [webSessionReady, setWebSessionReady] = useState(false);
  const [loginCookieReady, setLoginCookieReady] = useState(false);
  const [authCookieReady, setAuthCookieReady] = useState(false);
  const [loginIdentityReady, setLoginIdentityReady] = useState(false);
  const [sessionAuthorized, setSessionAuthorized] = useState(false);
  const [showImport, setShowImport] = useState(route.params?.loginMethod === 'import');
  const [credentialInput, setCredentialInput] = useState('');
  const [error, setError] = useState('');
  const accountRef = useRef<Account | null>(account);
  accountRef.current = account;
  const syncInFlight = useRef(false);
  const loginCookieCheckRunning = useRef(false);
  const autoSyncState = useRef<{ storeId: string; attempts: number; lastAt: number }>({ storeId: '', attempts: 0, lastAt: 0 });
  const currentUrlRef = useRef(currentUrl);
  currentUrlRef.current = currentUrl;
  const capturedLoginEmailRef = useRef('');
  const syncRef = useRef<() => Promise<boolean>>(async () => false);
  useEffect(() => {
    setLoginCookieReady(false);
    setAuthCookieReady(false);
    setLoginIdentityReady(false);
    capturedLoginEmailRef.current = '';
    autoSyncState.current = { storeId: loginStoreId, attempts: 0, lastAt: 0 };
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
          await setSecureItem(ACCOUNTS_KEY, JSON.stringify(nextRegistry));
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
            authStatuses.push(isProxyOrWafBlockResponse(authResult.status, authResult.body) ? 503 : authResult.status);
            if (authResult.status < 200 || authResult.status >= 300) return null;
            auth = museJson(authResult.body);
            return auth;
          }, value => value.ok === true && Boolean(nativeAccountIdentity(value)));
          if (verified) auth = verified;
          const authId = nativeAccountIdentity(auth) || '';
          identityMatches = auth.ok === true && nativeAccountMatches(saved.accountId, { ...auth, userId: authId });
          identityMismatch = Boolean(nativeAccountIdentity(auth) && !nativeAccountMatches(saved.accountId, auth));
        } catch { identityMatches = false; }
        const authState = classifyNativeLoginAuth(authStatuses, identityMatches, identityMismatch);
        if (authState === 'rejected') {
          await museNative.clearLoginSession(storeId);
          const reauthorizedStoreId = createNativeLoginStoreId();
          await museNative.selectLoginSession(reauthorizedStoreId, '');
          if (!active) return;
          setAccount(saved);
          setLoginStoreId(reauthorizedStoreId);
          setSessionAuthorized(false);
          setError(t('Muse 登录已过期，请重新登录并检查账号。'));
          return;
        }
        if (!active) return;
        setAccount(saved);
        setSessionAuthorized(authState === 'authorized');
        if (route.params?.reauthorize && authState === 'authorized') {
          setError(t('当前账号登录 Cookie 有效，但云端工作区访问受限。请核对下方账号是否为有权限的账号、切换手机代理节点，或点「重新网页授权」。'));
        } else if (authState === 'inconclusive') {
          setError(t('暂时无法验证账号登录状态，已保留现有登录会话。请检查网络后重试。'));
        }
        await setSecureItem(KEY, JSON.stringify(saved));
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
          await setSecureItem(KEY, JSON.stringify(recoveryAccount)).catch(() => undefined);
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
      await museNative.selectLoginSession(loginStoreId, '');
      await markSyncCheckpoint('读取 Muse 账号身份');
      let lastAuthError = '';
      let sawAuthRejection = false;
      const auth = await retryNativeLoginCheck(async () => {
        try {
          const authResult = await museNative.currentRequest('/api/auth/check', 'POST', '{}');
          if (authResult.status >= 200 && authResult.status < 300) {
            const parsed = museJson(authResult.body);
            if (parsed.ok === true || parsed.authenticated === true) {
              if (!nativeAccountIdentity(parsed) || !nativeAccountEmail(parsed)) {
                for (const extraPath of ['/api/session', '/api/auth/session', '/api/auth/me', '/api/me', '/api/user']) {
                  const extraRes = await museNative.currentRequest(extraPath, 'GET', null).catch(() => null);
                  if (extraRes && extraRes.status >= 200 && extraRes.status < 300) {
                    const extra = museJson(extraRes.body);
                    const merged: Record<string, any> = { ...extra, ...parsed, ...(nativeAccountEmail(extra) && !nativeAccountEmail(parsed) ? { email: nativeAccountEmail(extra) } : {}), ok: true };
                    if (nativeAccountIdentity(merged)) return merged;
                  }
                }
              }
              if (nativeAccountIdentity(parsed)) return parsed;
            }
            return null;
          }
          if (authResult.status === 401) {
            sawAuthRejection = true;
            lastAuthError = `HTTP ${authResult.status}`;
          } else {
            lastAuthError = `HTTP ${authResult.status}`;
          }
          return null;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (/No active Muse login session|401/i.test(msg)) sawAuthRejection = true;
          lastAuthError = msg;
          return null;
        }
      }, value => (value.ok === true || value.authenticated === true) && Boolean(nativeAccountIdentity(value)));
      setLoginIdentityReady(Boolean(auth));
      if (!auth) {
        if (!sawAuthRejection && lastAuthError) {
          throw new Error(t('暂时无法读取 Muse 账号身份（{0}），请检查网络后重试。', { '0': lastAuthError }));
        }
        throw new Error(t('没有检测到本应用内的 Muse 登录。Safari 登录态不会自动共享，请回到应用内完成登录后重试。'));
      }
      const accountIdValue = nativeAccountIdentity(auth);
      if ((auth.ok !== true && auth.authenticated !== true) || !accountIdValue) throw new Error(t('没有检测到本应用内的 Muse 登录。Safari 登录态不会自动共享，请回到应用内完成登录后重试。'));
      const accountId = String(accountIdValue);
      if (account && account.accountId !== accountId) {
        throw new Error(t('登录的是另一个账号。请登录原账号，或选择添加新账号。'));
      }
      await markSyncCheckpoint('隔离并验证账号凭证');
      const capturedIdentity = await stageVerifiedNativeLogin(accountId, {
        stage: targetAccountId => museNative.captureAccount(targetAccountId, loginStoreId),
        verify: async targetAccountId => {
          const response = await museNative.stagedRequest(targetAccountId, '/api/auth/check', 'POST', '{}');
          if (response.status < 200 || response.status >= 300) return null;
          const parsed = museJson(response.body);
          if (parsed.ok === true || parsed.authenticated === true) {
            if (!nativeAccountIdentity(parsed) || !nativeAccountEmail(parsed)) {
              for (const extraPath of ['/api/session', '/api/auth/session', '/api/auth/me', '/api/me', '/api/user']) {
                const extraRes = await museNative.stagedRequest(targetAccountId, extraPath, 'GET', null).catch(() => null);
                if (extraRes && extraRes.status >= 200 && extraRes.status < 300) {
                  const extra = museJson(extraRes.body);
                  const merged: Record<string, any> = { ...extra, ...parsed, ...(nativeAccountEmail(extra) && !nativeAccountEmail(parsed) ? { email: nativeAccountEmail(extra) } : {}), ok: true };
                  if (nativeAccountIdentity(merged)) return merged;
                }
              }
            }
            if (nativeAccountIdentity(parsed)) return parsed;
          }
          return null;
        },
        matches: (targetAccountId, value) => (value.ok === true || value.authenticated === true) && nativeAccountMatches(targetAccountId, value),
        commit: targetAccountId => museNative.commitStagedAccount(targetAccountId, loginStoreId),
        discard: museNative.discardStagedAccount,
      });
      if (!capturedIdentity) throw new Error(t('暂未能确认账号身份，未替换已保存的授权。请重试。'));
      const latestRegistryRaw = await SecureStore.getItemAsync(ACCOUNTS_KEY);
      const latestRegistry = latestRegistryRaw ? JSON.parse(latestRegistryRaw) as Account[] : accounts;
      const previous = latestRegistry.find(row => row.accountId === accountId) || accounts.find(row => row.accountId === accountId);
      const hintEmail = pickPreferredAccountEmail([
        nativeAccountEmail(capturedIdentity),
        nativeAccountEmail(auth),
        capturedLoginEmailRef.current,
        previous?.email,
      ]);
      const rawCandidateName = String(auth.name || auth.displayName || auth.display_name || auth.user?.name || capturedIdentity.name || '').trim();
      const nonGenericCandidateName = rawCandidateName && !isGenericNativeLabel(rawCandidateName) ? rawCandidateName : '';
      const nonGenericPrevName = previous?.displayName && !isGenericNativeLabel(previous.displayName) ? previous.displayName : '';
      const resolvedDisplayName = nonGenericCandidateName || (hintEmail ? hintEmail.split('@')[0] : '') || nonGenericPrevName || 'Muse';
      const verifiedAccount: Account = {
        accountId,
        displayName: resolvedDisplayName,
        email: hintEmail,
        ...(previous?.note ? { note: previous.note } : {}),
        sessionStoreId: loginStoreId,
        signedOut: false,
        sessions: previous?.sessions || [],
        quota: previous?.quota,
      };
      const verifiedRegistry = [...latestRegistry.filter(row => row.accountId !== accountId), verifiedAccount];
      await markSyncCheckpoint('保存已验证账号');
      await setSecureItem(ACCOUNTS_KEY, JSON.stringify(verifiedRegistry));
      await setSecureItem(KEY, JSON.stringify(verifiedAccount));
      setAccount(verifiedAccount); setAccounts(verifiedRegistry);
      await markSyncCheckpoint('同步会话与额度');
      const { createMuseAccountSession, listMuseAccountSessions } = await import('../museNative');
      const withSyncTimeout = <T,>(work: Promise<T>, ms: number, label: string): Promise<T> => new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(label)), ms);
        work.then(
          value => { clearTimeout(timer); resolve(value); },
          err => { clearTimeout(timer); reject(err); },
        );
      });
      let listedSessions: ReturnType<typeof museSessions> = [];
      let sessionSyncNote = '';
      let quota: Record<string, any> | undefined;
      let quotaError: string | undefined;
      try {
        listedSessions = await withSyncTimeout(listMuseAccountSessions(accountId), 35_000, t('Muse 会话同步超时，已先保存账号连接，发送消息时会自动重试。'));
      } catch (err) {
        sessionSyncNote = err instanceof Error ? err.message : String(err);
      }
      try {
        const quotaRes = await withSyncTimeout(museNative.quotaAction(accountId), 12_000, 'quota timeout');
        if (quotaRes.status >= 200 && quotaRes.status < 300) {
          quota = parseMuseQuota(quotaRes.body) || undefined;
        }
      } catch {
        // Leave quota fallback below.
      }
      if (!quota) {
        quota = accounts.find(row => row.accountId === accountId)?.quota;
        quotaError = t('额度暂时无法刷新，显示上次读取结果。');
      }
      let nextSessions = preserveMuseSessionPresentation(listedSessions, verifiedAccount.sessions);
      if (!nextSessions.length && !sessionSyncNote) {
        try {
          const createdSessionId = await withSyncTimeout(
            createMuseAccountSession(accountId, museNative.gatewayRequest),
            22_000,
            t('Muse 会话初始化超时，发送首条消息时会自动重试。'),
          );
          if (createdSessionId && createdSessionId !== accountId) {
            nextSessions = [{ id: createdSessionId, title: 'Muse session' }];
            sessionSyncNote = '';
          }
        } catch (createErr) {
          if (!sessionSyncNote) sessionSyncNote = createErr instanceof Error ? createErr.message : String(createErr);
        }
      }
      const discoveredEmail = await discoverMuseAccountEmail(accountId, {
        authData: capturedIdentity || auth,
        quotaData: quota,
        hintEmail,
      }).catch(() => ({ email: undefined, displayName: undefined }));
      const finalEmail = pickPreferredAccountEmail([discoveredEmail.email, hintEmail, nativeAccountEmail(quota)]);
      const nonGenericDiscoveredName = discoveredEmail.displayName && !isGenericNativeLabel(discoveredEmail.displayName)
        ? discoveredEmail.displayName
        : '';
      const finalDisplayName = nonGenericCandidateName || nonGenericDiscoveredName || (finalEmail ? finalEmail.split('@')[0] : '') || nonGenericPrevName || resolvedDisplayName;
      const next: Account = {
        accountId,
        displayName: finalDisplayName,
        email: finalEmail,
        ...(previous?.note ? { note: previous.note } : {}),
        sessionStoreId: loginStoreId,
        signedOut: false,
        sessions: nextSessions,
        quota,
        quotaError: quotaError || sessionSyncNote || undefined,
      };
      const finalRegistryRaw = await SecureStore.getItemAsync(ACCOUNTS_KEY);
      const finalRegistry = finalRegistryRaw ? JSON.parse(finalRegistryRaw) as Account[] : accounts;
      const registry = [...finalRegistry.filter(row => row.accountId !== accountId), next];
      await setSecureItem(ACCOUNTS_KEY, JSON.stringify(registry)); await setSecureItem(KEY, JSON.stringify(next));
      setAccount(next); setAccounts(registry);
      await markSyncCheckpoint('更新账号 Bot 绑定');
      await updateNativeBindingsForAccount('muse', accountId, { accountName: next.displayName, accountEmail: next.email, quota: next.quota, sessions: nextSessions });
      await ensureNativeBindingForAccount('muse', next, { force: true }).catch(() => undefined);
      await reloadNativeBindings();
      syncSucceeded = true;
      const hasAccountsInStack = Boolean(navigation.getState?.()?.routes?.some((r: { name?: string }) => r.name === 'NativeAccounts'));
      if (hasAccountsInStack) navigation.popTo('NativeAccounts');
      else navigation.navigate('NativeAccounts');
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

  syncRef.current = sync;

  const importCredential = useCallback(async () => {
    if (!loginStoreId || !credentialInput.trim() || busy || accountOperationInFlight.current) return;
    setError('');
    try {
      const cookies = parseMuseCredentialCookies(credentialInput);
      await museNative.importSessionCookies(loginStoreId, cookies);
      setLoginCookieReady(true);
      setAuthCookieReady(true);
      const ok = await syncRef.current();
      if (ok) {
        setCredentialInput('');
        setShowImport(false);
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    }
  }, [busy, credentialInput, loginStoreId]);

  const fillCredentialFromClipboard = useCallback(async () => {
    try {
      const clip = await Clipboard.getStringAsync();
      if (clip && clip.trim()) setCredentialInput(clip.trim());
      else setError(t('剪贴板为空，请先在电脑浏览器复制 hatch_sess 或 Cookie。'));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : t('读取剪贴板失败，请手动粘贴。'));
    }
  }, []);

  const openCredentialImportWithClipboard = useCallback(() => {
    setError('');
    setShowImport(true);
    void fillCredentialFromClipboard();
  }, [fillCredentialFromClipboard]);

  useEffect(() => {
    if (!focused || !webSessionReady || sessionAuthorized || !loginStoreId) return;
    let active = true;
    const check = async () => {
      if (!active || loginCookieCheckRunning.current || accountOperationInFlight.current || busy) return;
      loginCookieCheckRunning.current = true;
      try {
        const hasAppLogin = await museNative.hasLoginSession(loginStoreId);
        if (active) setLoginCookieReady(hasAppLogin);
        const hasAuth = hasAppLogin ? await museNative.hasAuthCookie(loginStoreId).catch(() => false) : false;
        if (active) setAuthCookieReady(hasAuth);
        const now = Date.now();
        if (active && hasAuth && !isMuseCheckpointUrl(currentUrlRef.current)) {
          const state = autoSyncState.current.storeId === loginStoreId ? autoSyncState.current : { storeId: loginStoreId, attempts: 0, lastAt: 0 };
          if (state.attempts < 3 && (state.lastAt === 0 || now - state.lastAt >= 4000)) {
            autoSyncState.current = { storeId: loginStoreId, attempts: state.attempts + 1, lastAt: now };
            void syncRef.current();
          }
        }
      } catch { } finally {
        loginCookieCheckRunning.current = false;
      }
    };
    const timer = setInterval(() => { void check(); }, 3000);
    return () => { active = false; clearInterval(timer); };
  }, [busy, focused, loginStoreId, sessionAuthorized, webSessionReady]);

  async function refreshSavedAccount(saved: Account) {
    if (syncInFlight.current || accountOperationInFlight.current) return;
    syncInFlight.current = true;
    try {
      const authResult = await museNative.request(saved.accountId, '/api/auth/check', 'POST', '{}');
      const auth = authResult.status >= 200 && authResult.status < 300 ? museJson(authResult.body) : {};
      const authId = nativeAccountIdentity(auth) || '';
      if (auth.ok !== true || !nativeAccountMatches(saved.accountId, { ...auth, userId: authId })) return;
      const { listMuseAccountSessions } = await import('../museNative');
      const discoveredEmail = await discoverMuseAccountEmail(saved.accountId, {
        authData: auth,
        hintEmail: capturedLoginEmailRef.current || saved.email,
      }).catch(() => ({ email: undefined, displayName: undefined }));
      const refreshedEmail = pickPreferredAccountEmail([discoveredEmail.email, nativeAccountEmail(auth), capturedLoginEmailRef.current, saved.email]);
      const [listedSessions, quotaResult] = await Promise.all([
        listMuseAccountSessions(saved.accountId).catch(() => null),
        museNative.quotaAction(saved.accountId).catch(() => ({ status: 0, body: '' })),
      ]);
      const parsedQuota = quotaResult.status >= 200 && quotaResult.status < 300 ? parseMuseQuota(quotaResult.body) : null;
      const resolvedRefreshedEmail = pickPreferredAccountEmail([refreshedEmail, nativeAccountEmail(parsedQuota || undefined)]);
      const registryRaw = await SecureStore.getItemAsync(ACCOUNTS_KEY);
      const registry = registryRaw ? JSON.parse(registryRaw) as Account[] : [];
      const latestSaved = registry.find(row => row.accountId === saved.accountId) || (accountRef.current?.accountId === saved.accountId ? accountRef.current : undefined) || saved;
      const rawAuthName = String(auth.name || auth.displayName || auth.display_name || '').trim();
      const nonGenericAuthName = rawAuthName && !isGenericNativeLabel(rawAuthName) ? rawAuthName : '';
      const nonGenericDiscoveredName = discoveredEmail.displayName && !isGenericNativeLabel(discoveredEmail.displayName) ? discoveredEmail.displayName : '';
      const nonGenericLatestName = latestSaved.displayName && !isGenericNativeLabel(latestSaved.displayName) ? latestSaved.displayName : '';
      const next: Account = {
        ...latestSaved,
        displayName: nonGenericAuthName || nonGenericDiscoveredName || (resolvedRefreshedEmail ? resolvedRefreshedEmail.split('@')[0] : '') || nonGenericLatestName || latestSaved.displayName,
        email: resolvedRefreshedEmail || latestSaved.email,
        sessions: preserveMuseSessionPresentation(listedSessions || latestSaved.sessions, latestSaved.sessions),
        quota: parsedQuota || latestSaved.quota,
      };
      const nextRegistry = [...registry.filter(row => row.accountId !== next.accountId), next];
      await setSecureItem(ACCOUNTS_KEY, JSON.stringify(nextRegistry));
      if (accountRef.current?.accountId === next.accountId) {
        await setSecureItem(KEY, JSON.stringify(next));
        setAccount(next);
        setAccounts(nextRegistry);
      }
      await updateNativeBindingsForAccount('muse', next.accountId, { accountName: next.displayName, accountEmail: next.email, quota: next.quota, sessions: next.sessions });
      await ensureNativeBindingForAccount('muse', next).catch(() => undefined);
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

  async function createAccountSideSession() {
    if (!account || busy || accountOperationInFlight.current) return;
    setBusy(true); setError('');
    try {
      const { createMuseAccountSession } = await import('../museNative');
      const sessionId = await createMuseAccountSession(account.accountId, museNative.gatewayRequest);
      if (!sessionId || sessionId === account.accountId) {
        throw new Error(t('无法创建 Muse 分会话。'));
      }
      const nextSessions = [{ id: sessionId, title: 'Muse session' }, ...account.sessions.filter(row => row.id !== sessionId)];
      const next: Account = { ...account, sessions: nextSessions };
      const latestRegistryRaw = await SecureStore.getItemAsync(ACCOUNTS_KEY);
      const latestRegistry = latestRegistryRaw ? JSON.parse(latestRegistryRaw) as Account[] : accounts;
      const registry = [...latestRegistry.filter(row => row.accountId !== next.accountId), next];
      await setSecureItem(ACCOUNTS_KEY, JSON.stringify(registry));
      await setSecureItem(KEY, JSON.stringify(next));
      setAccount(next); setAccounts(registry);
      await updateNativeBindingsForAccount('muse', next.accountId, { sessions: nextSessions });
      await reloadNativeBindings();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : t('无法创建 Muse 分会话。'));
    } finally {
      setBusy(false);
    }
  }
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
      const latestRegistryRaw = await SecureStore.getItemAsync(ACCOUNTS_KEY);
      const latestRegistry = latestRegistryRaw ? JSON.parse(latestRegistryRaw) as Account[] : accounts;
      const nextAccounts = latestRegistry.map(row => row.accountId === account?.accountId ? { ...row, sessionStoreId: undefined, signedOut: true } : row);
      setAccounts(nextAccounts);
      await setSecureItem(ACCOUNTS_KEY, JSON.stringify(nextAccounts));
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
    if (url) setCurrentUrl(url);
    setBrowserState({ canGoBack: Boolean(event.nativeEvent?.canGoBack), canGoForward: Boolean(event.nativeEvent?.canGoForward), isPopup: Boolean(event.nativeEvent?.isPopup) });
    if (url && isMuseLoginNavigationAllowed(url)) setLoading(false);
  }
  function handleMuseProgress(event: AccountWebProgressEvent) {
    const progress = event.nativeEvent?.progress;
    const loadingNow = event.nativeEvent?.loading;
    if (typeof progress === 'number' && Number.isFinite(progress)) setLoadProgress(progress);
    if (typeof loadingNow === 'boolean') setLoading(loadingNow);
  }
  function handleMuseOpenWindow(event: { nativeEvent?: { url?: string } }) {
    const url = event.nativeEvent?.url || '';
    if (isMuseLoginNavigationAllowed(url)) setLoading(false);
  }
  const museQuotaPercent = account?.quota ? nativeQuotaRemainingPercent(account.quota) : null;
  const onCheckpoint = isMuseCheckpointUrl(currentUrl);
  return <Page title={t('Muse 手机账号')} immersive={!sessionAuthorized}>
    {sessionAuthorized ? <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }} keyboardShouldPersistTaps="always" automaticallyAdjustKeyboardInsets>
      {account && <Card><View style={{ padding: 14, gap: 12 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <PlatformIconTile kind="muse" size={46} status="online" ringColor={C.cardRaised} />
          <View style={{ flex: 1, gap: 3, minWidth: 0 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Text numberOfLines={1} style={{ color: C.text, fontWeight: '700', fontSize: 15.5, flexShrink: 1 }}>
                {nativeAccountHeadingInfo({ provider: 'muse', email: account.email, note: account.note, displayName: account.displayName, domain: 'muse.ai' }).heading}
              </Text>
              <PlatformTagPill kind="muse" label="Muse" />
            </View>
            <Text numberOfLines={1} style={{ color: C.text2, fontSize: 12 }}>
              <Text style={{ color: emeraldInk, fontWeight: '600' }}>{t('已连接')}</Text>
              {account.email && account.email !== account.displayName ? ` · ${account.email}` : ''} · {account.sessions.length} {t('个原生会话')}
            </Text>
          </View>
        </View>
        {account.quota ? <View style={{ gap: 6, padding: 10, borderRadius: 12, backgroundColor: C.bg, borderWidth: 1, borderColor: C.line }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Text style={{ color: C.text2, fontSize: 11 }}>{String(account.quota.tier?.name || t('Muse 额度'))}</Text>
            <Text style={{ color: C.text, fontSize: 11.5, fontWeight: '600' }}>{String(account.quota.usageRowLabel || t('主额度'))}：{String(account.quota.usageRowValueLabel || (account.quota.usage?.percentUsed != null ? `${account.quota.usage.percentUsed}%` : '—'))}</Text>
          </View>
          {museQuotaPercent != null ? <View style={{ height: 5, borderRadius: 3, backgroundColor: C.line, overflow: 'hidden' }}><View style={{ height: 5, width: `${Math.max(4, museQuotaPercent)}%`, borderRadius: 3, backgroundColor: museQuotaPercent < 15 ? C.red : '#2563eb' }} /></View> : null}
          {account.quota.statusSubtitle ? <Text style={{ color: C.text2, fontSize: 10.5 }}>{String(account.quota.statusSubtitle)}</Text> : null}
          {account.quota.topupRowLabel || account.quota.topupRowValueLabel ? <Text style={{ color: C.text2, fontSize: 10.5 }}>{String(account.quota.topupRowLabel || t('额外额度'))}：{String(account.quota.topupRowValueLabel || '—')}</Text> : null}
        </View> : null}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 7 }}>
          <Pressable accessibilityRole="button" disabled={busy} onPress={() => void sync()} style={({ pressed }) => ({ paddingHorizontal: 12, paddingVertical: 8, borderRadius: 99, backgroundColor: C.text, opacity: busy ? 0.5 : pressed ? 0.72 : 1 })}><Text style={{ color: C.bg, fontSize: 12, fontWeight: '600' }}>{busy ? t('正在同步…') : t('同步 Muse 账号')}</Text></Pressable>
          <Pressable testID="muse-reauth-web-btn" accessibilityRole="button" disabled={busy} onPress={() => void addAnotherAccount()} style={({ pressed }) => ({ paddingHorizontal: 12, paddingVertical: 8, borderRadius: 99, backgroundColor: bluePillBg, opacity: busy ? 0.5 : pressed ? 0.72 : 1 })}><Text style={{ color: bluePillInk, fontSize: 12, fontWeight: '600' }}>{t('重新网页授权 / 换号')}</Text></Pressable>
          <Pressable accessibilityRole="button" onPress={() => {
            const hasAccountsInStack = Boolean(navigation.getState?.()?.routes?.some((r: { name?: string }) => r.name === 'NativeAccounts'));
            if (hasAccountsInStack) navigation.popTo('NativeAccounts');
            else navigation.navigate('NativeAccounts');
          }} style={({ pressed }) => ({ paddingHorizontal: 12, paddingVertical: 8, borderRadius: 99, backgroundColor: bluePillBg, opacity: pressed ? 0.72 : 1 })}><Text style={{ color: bluePillInk, fontSize: 12, fontWeight: '600' }}>{t('打开账号管理')}</Text></Pressable>
          <Pressable testID="muse-add-account" accessibilityRole="button" disabled={busy} onPress={() => void addAnotherAccount()} style={({ pressed }) => ({ paddingHorizontal: 12, paddingVertical: 8, borderRadius: 99, backgroundColor: C.bg, borderWidth: 1, borderColor: C.line, opacity: pressed ? 0.72 : 1 })}><Text style={{ color: C.text, fontSize: 12, fontWeight: '600' }}>+ {t('添加 {0} 账号', { '0': 'Muse' })}</Text></Pressable>
          <Pressable accessibilityRole="button" disabled={busy} onPress={() => void signOut()} style={({ pressed }) => ({ paddingHorizontal: 12, paddingVertical: 8, borderRadius: 99, backgroundColor: C.bg, borderWidth: 1, borderColor: C.line, opacity: pressed ? 0.72 : 1 })}><Text style={{ color: C.red, fontSize: 12, fontWeight: '600' }}>{t('退出 Muse 授权')}</Text></Pressable>
        </View>
      </View></Card>}
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <SectionLabel>{t('Muse 原生会话')}</SectionLabel>
        {account ? <Pressable testID="muse-screen-new-session" accessibilityRole="button" disabled={busy} onPress={() => void createAccountSideSession()} style={({ pressed }) => ({ paddingHorizontal: 10, paddingVertical: 5, borderRadius: 99, backgroundColor: bluePillBg, opacity: busy ? 0.5 : pressed ? 0.72 : 1 })}><Text style={{ color: bluePillInk, fontSize: 11.5, fontWeight: '600' }}>{busy ? t('正在创建…') : `+ ${t('新建 Muse 分会话')}`}</Text></Pressable> : null}
      </View>
      <Card>{(account?.sessions || []).map(row => <Row key={row.id} name={row.title || row.displayName || t('Muse 会话')} meta={row.preview || row.id} />)}</Card>
      {account?.quotaError ? <Text style={{ color: C.text2 }}>{account.quotaError}</Text> : null}
      {error ? <Text accessibilityRole="alert" style={{ color: C.red }}>{error}</Text> : null}
    </ScrollView> : <View testID="muse-fullscreen-login" style={{ flex: 1, minHeight: 0 }}>
      <View style={{ minHeight: 54, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, gap: 10, borderBottomWidth: 1, borderBottomColor: C.line, backgroundColor: C.bg }}>
        <Pressable accessibilityRole="button" accessibilityLabel={t('返回')} onPress={() => navigation.goBack()} style={({ pressed }) => ({ width: 34, height: 34, alignItems: 'center', justifyContent: 'center', borderRadius: 17, backgroundColor: C.cardRaised, borderWidth: 1, borderColor: C.line, opacity: pressed ? 0.72 : 1 })}><BackIcon /></Pressable>
        <PlatformIconTile kind="muse" size={34} ringColor={C.bg} />
        <View style={{ flex: 1, gap: 1, minWidth: 0 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
            <Text numberOfLines={1} style={{ color: C.text, fontSize: 14, fontWeight: '700' }}>Meta Muse</Text>
            <PlatformTagPill kind="muse" label={t('独立')} />
          </View>
          <Text numberOfLines={1} style={{ color: C.text2, fontSize: 10.5 }}>{browserState.isPopup ? t('安全登录窗口 · Muse') : displayHostFor(currentUrl, 'muse.ai')}</Text>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel={t('在 Safari 中打开')} onPress={() => void Linking.openURL(currentUrl || 'https://muse.ai/')} style={({ pressed }) => ({ paddingHorizontal: 10, paddingVertical: 6, borderRadius: 99, backgroundColor: bluePillBg, opacity: pressed ? 0.72 : 1 })}>
          <Text style={{ color: bluePillInk, fontSize: 11, fontWeight: '600' }}>Safari</Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel={t('刷新登录页')} onPress={() => { autoSyncState.current = { storeId: loginStoreId, attempts: 0, lastAt: 0 }; setReloadSignal(value => value + 1); }} style={({ pressed }) => ({ width: 32, height: 32, alignItems: 'center', justifyContent: 'center', borderRadius: 16, backgroundColor: C.cardRaised, borderWidth: 1, borderColor: C.line, opacity: pressed ? 0.72 : 1 })}><Text style={{ color: C.text, fontSize: 15 }}>↻</Text></Pressable>
      </View>
      {loading && loadProgress < 0.99 ? <View style={{ height: 2, backgroundColor: C.line }}><View style={{ height: 2, width: `${Math.max(12, Math.round(loadProgress * 100))}%`, backgroundColor: '#2563eb' }} /></View> : null}
      {onCheckpoint ? <View testID="muse-checkpoint-banner" style={{ paddingHorizontal: 14, paddingVertical: 8, backgroundColor: '#f59e0b1a', borderBottomWidth: 1, borderBottomColor: '#f59e0b44' }}><Text style={{ color: '#f59e0b', fontSize: 11.5, fontWeight: '600' }}>{t('正在进行 Meta 安全验证，请在页面内完成验证后等待自动同步。')}</Text></View> : null}
      {Platform.OS !== 'ios' || !MuseAccountWebView ? <View style={{ flex: 1, justifyContent: 'center', padding: 20 }}><Hint>{t('真实 Muse 登录需要 iOS 原生 WebView，请在 iPhone 应用中继续。')}</Hint></View> : <View testID="muse-login-browser" style={{ flex: 1, minHeight: 0, backgroundColor: C.bg }}>{webSessionReady && loginStoreId ? <MuseAccountWebView key={loginStoreId} style={{ flex: 1, width: '100%', height: '100%' }} storeId={loginStoreId} sourceUrl="https://muse.ai/" backSignal={backSignal} forwardSignal={forwardSignal} reloadSignal={reloadSignal} closePopupSignal={closePopupSignal} allowedHosts={['muse.ai', 'meta.ai', 'metaaivm.com', 'meta.com', 'facebook.com', 'fbcdn.net', 'instagram.com', 'cdninstagram.com', 'google.com', 'googleusercontent.com', 'gstatic.com', 'googleapis.com', 'apple.com', 'icloud.com', 'hcaptcha.com', 'cloudflare.com', 'challenges.cloudflare.com']} onLoadEnd={() => { setLoading(false); setLoadProgress(1); }} onProgress={handleMuseProgress} onNavigation={handleMuseNavigation} onOpenWindow={handleMuseOpenWindow} onBrowserState={(event: { nativeEvent?: { type?: string; email?: string } }) => { const ev = event?.nativeEvent; if (ev?.type === 'login_email' && typeof ev.email === 'string' && ev.email.includes('@')) { capturedLoginEmailRef.current = ev.email.trim(); } }} onError={(event: { nativeEvent?: { message?: string } }) => { setLoading(false); setError(event.nativeEvent?.message || t('Muse 登录页加载失败，请检查网络。')); }} /> : <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}><ActivityIndicator color={C.green} /></View>}</View>}
      <View style={{ paddingHorizontal: 14, paddingVertical: 8, gap: 6, borderTopWidth: 1, borderTopColor: C.line, backgroundColor: C.sheet }}>
        <Pressable
          testID="muse-quick-import-credential-btn"
          accessibilityRole="button"
          accessibilityLabel={t('粘贴 hatch_sess / Cookie 快速导入')}
          accessibilityState={{ expanded: showImport }}
          disabled={busy}
          onPress={openCredentialImportWithClipboard}
          style={({ pressed }) => ({
            minHeight: 38,
            paddingHorizontal: 12,
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: 10,
            backgroundColor: showImport ? C.selected : bluePillBg,
            borderWidth: 1,
            borderColor: showImport ? C.green : C.line,
            opacity: busy ? 0.5 : pressed ? 0.72 : 1,
          })}
        >
          <Text style={{ color: bluePillInk, fontSize: 12.5, fontWeight: '600' }}>{t('粘贴 hatch_sess / Cookie 快速导入')}</Text>
        </Pressable>
        <Text style={{ color: C.text2, fontSize: 10.5, lineHeight: 14 }}>
          {t('电脑浏览器已登录不会自动同步到手机；从电脑 Cookie 复制 hatch_sess 粘贴到这里')}
        </Text>
      </View>
      {showImport ? <View testID="muse-credential-import" style={{ paddingHorizontal: 14, paddingVertical: 10, gap: 8, borderTopWidth: 1, borderTopColor: C.line, backgroundColor: C.sheet }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Text style={{ color: C.text, fontSize: 12, fontWeight: '600' }}>{t('导入 Muse 会话 Cookie')}</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <Pressable testID="muse-paste-clipboard-btn" accessibilityRole="button" accessibilityLabel={t('从剪贴板粘贴')} onPress={() => void fillCredentialFromClipboard()}><Text style={{ color: C.green, fontSize: 11 }}>{t('从剪贴板粘贴')}</Text></Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel={t('在 Safari 中打开')} onPress={() => void Linking.openURL('https://muse.ai/')}><Text style={{ color: C.green, fontSize: 11 }}>{t('在 Safari 中打开')}</Text></Pressable>
          </View>
        </View>
        <TextInput value={credentialInput} onChangeText={setCredentialInput} multiline placeholder={t('粘贴 Cookie 请求头、JSON 或 Netscape cookies.txt（需含 hatch_sess）')} placeholderTextColor={C.text2} autoCapitalize="none" autoCorrect={false} style={{ minHeight: 54, maxHeight: 92, padding: 10, color: C.text, backgroundColor: C.card, borderWidth: 1, borderColor: C.line, borderRadius: 10, fontSize: 11.5 }} />
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <View style={{ flex: 1 }}><PrimaryButton tone="quiet" label={t('取消')} onPress={() => setShowImport(false)} /></View>
          <View style={{ flex: 1 }}><PrimaryButton label={busy ? t('正在同步 Muse…') : t('导入并验证')} disabled={busy || !credentialInput.trim() || !loginStoreId} onPress={() => void importCredential()} /></View>
        </View>
      </View> : null}
      <View testID="muse-browser-toolbar" style={{ minHeight: 42, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', gap: 6, borderTopWidth: 1, borderTopColor: C.line, backgroundColor: C.sheet }}>
        <Pressable accessibilityRole="button" accessibilityLabel={t('网页后退')} disabled={!browserState.canGoBack} onPress={() => setBackSignal(value => value + 1)} style={{ width: 32, height: 32, alignItems: 'center', justifyContent: 'center', opacity: browserState.canGoBack ? 1 : 0.35 }}><Text style={{ color: C.text, fontSize: 19 }}>‹</Text></Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel={t('网页前进')} disabled={!browserState.canGoForward} onPress={() => setForwardSignal(value => value + 1)} style={{ width: 32, height: 32, alignItems: 'center', justifyContent: 'center', opacity: browserState.canGoForward ? 1 : 0.35 }}><Text style={{ color: C.text, fontSize: 19 }}>›</Text></Pressable>
        <View style={{ flex: 1 }} />
        {keyboardVisible ? <Pressable accessibilityRole="button" accessibilityLabel={t('收起键盘')} onPress={() => Keyboard.dismiss()} style={{ paddingHorizontal: 9, paddingVertical: 6, borderRadius: 9, backgroundColor: C.selected }}><Text style={{ color: C.green, fontSize: 11 }}>{t('收起键盘')}</Text></Pressable> : null}
        <Pressable accessibilityRole="button" accessibilityLabel={t('粘贴凭据导入')} onPress={() => setShowImport(value => !value)} style={{ paddingHorizontal: 9, paddingVertical: 6, borderRadius: 9, backgroundColor: showImport ? C.selected : C.card, borderWidth: 1, borderColor: C.line }}><Text style={{ color: showImport ? C.green : C.text2, fontSize: 11 }}>{t('粘贴 Cookie')}</Text></Pressable>
        {browserState.isPopup ? <Pressable accessibilityRole="button" accessibilityLabel={t('关闭登录窗口')} onPress={() => setClosePopupSignal(value => value + 1)} style={{ paddingHorizontal: 9, paddingVertical: 6 }}><Text style={{ color: C.green, fontSize: 11 }}>{t('关闭')}</Text></Pressable> : null}
      </View>
      <View testID="muse-login-actions" style={{ paddingHorizontal: 14, paddingTop: 9, paddingBottom: Math.max(10, insets.bottom + 6), gap: 6, borderTopWidth: 1, borderTopColor: C.line, backgroundColor: C.sheet }}>
        {error ? <Text accessibilityRole="alert" style={{ color: C.red, fontSize: 12 }}>{error}</Text> : null}
        {loginIdentityReady || authCookieReady ? <Text style={{ color: emeraldInk, textAlign: 'center', fontSize: 11, fontWeight: '600' }}>{busy ? t('已检测到 Muse 会话，正在自动同步账号…') : t('已验证应用内 Muse 账号，可以安全同步。')}</Text> : <Text style={{ color: C.text2, textAlign: 'center', fontSize: 11 }}>{loading ? t('正在打开 Muse 官方登录页…') : t('登录后自动同步；若规则模式无法打开或验证，可返回账号管理复制分流规则或配置应用独立代理。')}</Text>}
        <PrimaryButton label={busy ? t('正在同步 Muse…') : t('登录完成，检查并同步账号')} disabled={busy || !webSessionReady || !loginStoreId} onPress={() => void sync()} />
      </View>
    </View>}
  </Page>;
}
