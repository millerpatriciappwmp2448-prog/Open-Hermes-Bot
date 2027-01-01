import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Linking } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ActivityIndicator, Keyboard, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { requireNativeViewManager } from 'expo-modules-core';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../nav';
import { useAppNavigation } from '../nav';
import * as SecureStore from 'expo-secure-store';
import { cueNative } from '../cueNative';
import { markPrimaryCueAgents, parseCueAgents, parseCueHistory, parseCueOrchestratorAgent, parseCueQuota, parseCueSocketEvent, preserveCueAgentPresentation, type CueAgentRecord, type CueQuotaRecord } from '../cueAdapter';
import { parseCueCredentialCookies } from '../nativeCredentials';
import { ensureNativeBindingForAccount, nativeQuotaRemainingPercent, updateNativeAgentPresentation, updateNativeBindingsForAccount } from '../nativeAgents';
import { nativeAccountEmail, nativeAccountIdentity, nativeAccountMatches } from '../nativeAccountIdentity';
import { classifyNativeLoginAuth, createNativeLoginCheckpoint, isProxyOrWafBlockResponse, parseNativeLoginCheckpoint, retryNativeLoginCheck, stageVerifiedNativeLogin } from '../nativeLogin';
import { createNativeLoginStoreId } from '../nativeLoginStore';
import { Bloub } from '../components/Bloub';
import { BotAvatar } from '../components/BotAvatar';
import { PlatformIconTile, PlatformTagPill } from '../components/PlatformIcons';
import { BackIcon } from '../components/Icons';
import { COLORS, SHAPES } from '../data';
import type { BloubShape } from '../bloubFrames';
import { Page } from '../components/Page';
import { Card, Hint, PrimaryButton, SectionLabel } from '../components/UI';
import { t, useTranslation } from '../i18n';
import { useTheme } from '../theme';
import { useStore } from '../store';
import { normalizeDepartmentName, registerDepartment } from '../departments';

const CUE_ACCOUNT_KEY = 'hermes.cue.account.v1';
const CUE_ACCOUNTS_KEY = 'hermes.cue.accounts';
const CUE_SYNC_CHECKPOINT_KEY = 'hermes.cue.sync-checkpoint';
const SECURE_WRITE_OPTIONS = typeof (SecureStore as { AFTER_FIRST_UNLOCK?: unknown }).AFTER_FIRST_UNLOCK === 'number'
  ? { keychainAccessible: (SecureStore as { AFTER_FIRST_UNLOCK: number }).AFTER_FIRST_UNLOCK }
  : undefined;
function setSecureItem(key: string, value: string): Promise<void> {
  return SECURE_WRITE_OPTIONS
    ? SecureStore.setItemAsync(key, value, SECURE_WRITE_OPTIONS)
    : SecureStore.setItemAsync(key, value);
}
const CUE_ORIGINS = new Set(['cue.im', 'www.cue.im', 'app.cue.im', 'manus.im', 'www.manus.im', 'api.manus.im']);
const CUE_IDENTITY_ENDPOINTS: Array<[string, string]> = [
  ['/user.v1.UserService/UserInfo', 'POST'],
  ['/user.v1.UserService/GetUser', 'POST'],
  ['/user.v1.UserService/GetMe', 'POST'],
  ['/api/user/self', 'GET'],
];

function cueUserDisplayName(user: Record<string, any>, fallbackEmail?: string): string {
  const fullName = [user.firstname || user.firstName || user.first_name, user.lastname || user.lastName || user.last_name]
    .map(part => (part == null ? '' : String(part).trim()))
    .filter(Boolean)
    .join(' ');
  const email = nativeAccountEmail(user) || fallbackEmail || '';
  const candidates = [
    user.nickname,
    fullName,
    user.displayName,
    user.display_name,
    user.displayname,
    user.name,
    user.handle,
  ].map(part => (part == null ? '' : String(part).trim())).filter(Boolean);
  const specific = candidates.find(name => name.toLowerCase() !== 'cue' && name.toLowerCase() !== 'user');
  if (specific) return specific;
  if (email) return email.split('@')[0] || email;
  return candidates[0] || '';
}

function isCueLoginNavigationAllowed(rawUrl: string): boolean {
  try {
    const url = new URL(rawUrl);
    return (url.protocol === 'https:' || url.protocol === 'http:') && Boolean(url.hostname);
  } catch {
    return false;
  }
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
  backSignal: number;
  forwardSignal: number;
  reloadSignal: number;
  closePopupSignal: number;
};
const CueAccountWebView = Platform.OS === 'ios'
  ? requireNativeViewManager<AccountWebViewProps>('HermesCue', 'AccountWebView')
  : null;

type CueAccount = { accountId: string; displayName: string; email?: string; sessionStoreId?: string; signedOut?: boolean; agents: CueAgent[]; quota: CueQuota; signedInAt: number };
type CueAgent = CueAgentRecord & { displayName?: string; section?: string; avatarColor?: string; avatarShape?: BloubShape; avatarStyle?: 'bloub' | 'brand' | 'muse-live' };
type CueQuota = CueQuotaRecord;
type CueChatMessage = { id: string; role: 'user' | 'bot'; text: string; createdAtMs?: number };

export function CueAgentsScreen({ route }: NativeStackScreenProps<RootStackParamList, 'CueAgents'>) {
  useTranslation();
  const navigation = useAppNavigation();
  const { C, scheme } = useTheme();
  const isDark = scheme === 'dark';
  const emeraldInk = isDark ? '#34d399' : '#059669';
  const bluePillBg = isDark ? 'rgba(59,130,246,0.20)' : '#e8f1ff';
  const bluePillInk = isDark ? '#7db4ff' : '#2563eb';
  const insets = useSafeAreaInsets();
  const { reloadNativeBindings } = useStore();
  const focused = useIsFocused();
  const [account, setAccount] = useState<CueAccount | null>(null);
  const [accounts, setAccounts] = useState<CueAccount[]>([]);
  const [loginStoreId, setLoginStoreId] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [loadProgress, setLoadProgress] = useState(0);
  const [currentUrl, setCurrentUrl] = useState('https://cue.im/login');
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
  const [safariBusy, setSafariBusy] = useState(false);
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);
  const [selectedAgent, setSelectedAgent] = useState<CueAgent | null>(null);
  const [editingAgentId, setEditingAgentId] = useState<string | null>(null);
  const [messages, setMessages] = useState<CueChatMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const accountSaveQueue = useRef<Promise<void>>(Promise.resolve());
  const accountOperationInFlight = useRef(false);
  const loginCookieCheckRunning = useRef(false);
  const autoSyncState = useRef<{ storeId: string; attempts: number; lastAt: number }>({ storeId: '', attempts: 0, lastAt: 0 });
  const autoSafariLaunchedStore = useRef('');
  const accountRef = useRef<CueAccount | null>(account);
  accountRef.current = account;
  const routeAgentId = route.params?.agentId;
  const accountId = account?.accountId || 'cue-primary';
  const generation = useRef(0);

  useEffect(() => {
    setLoginCookieReady(false);
    setAuthCookieReady(false);
    setLoginIdentityReady(false);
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
    const listenerGeneration = generation.current;
    const subscription = cueNative.addSocketListener(event => {
    if (listenerGeneration !== generation.current) return;
    if (event.type === 'ready') {
      return;
    }
    if (!selectedAgent?.sessionId || event.accountId && event.accountId !== accountId || event.sessionId !== selectedAgent.sessionId) return;
    if (event.type === 'sent') { setMessages(current => [...current, { id: `${Date.now()}`, role: 'user', text: String((event as any).text || ''), createdAtMs: Date.now() }]); return; }
    if (event.type === 'error') { setError(event.error || t('操作失败，请重试。')); setSending(false); return; }
    if (event.type !== 'packet' || !event.data) return;
    const parsed = parseCueSocketEvent(event.data, selectedAgent.sessionId);
    if (parsed?.kind === 'user-message') {
      setMessages(current => [...current.filter(row => row.id !== parsed.messageId), { id: parsed.messageId, role: 'user', text: parsed.text, createdAtMs: Date.now() }]);
    } else if (parsed?.kind === 'delta') {
      setMessages(current => { const previous = current.find(row => row.id === parsed.messageId); return [...current.filter(row => row.id !== parsed.messageId), { id: parsed.messageId, role: 'bot', text: (previous?.text || '') + parsed.text, createdAtMs: Date.now() }]; });
    } else if (parsed?.kind === 'message') {
      setMessages(current => [...current.filter(row => row.id !== parsed.messageId), { id: parsed.messageId, role: 'bot', text: parsed.text, createdAtMs: parsed.timestamp || Date.now() }]);
      setSending(false);
    } else if (parsed?.kind === 'status' && parsed.status.toLowerCase() !== 'running') setSending(false);
    });
    return () => subscription.remove();
  }, [accountId, selectedAgent?.sessionId]);

  useEffect(() => {
    let active = true;
    let recoveryAccount: CueAccount | null = null;
    let recoveryStoreId = '';
    accountOperationInFlight.current = true;
    void SecureStore.getItemAsync(CUE_ACCOUNT_KEY).then(async raw => {
      if (!active) return;
      try {
        const registryRaw = await SecureStore.getItemAsync(CUE_ACCOUNTS_KEY).catch(() => null);
        const registry = registryRaw ? JSON.parse(registryRaw) as CueAccount[] : [];
        const savedActive = raw ? JSON.parse(raw) as CueAccount : null;
        const selected = route.params?.accountId
          ? registry.find(row => row.accountId === route.params?.accountId) || (savedActive?.accountId === route.params.accountId ? savedActive : null)
          : route.params?.addAccount ? null : savedActive;
        setAccounts(registry);
        if (selected) {
          const storeId = route.params?.storeId || selected.sessionStoreId || createNativeLoginStoreId();
          const saved = { ...selected, sessionStoreId: storeId };
          recoveryAccount = saved;
          recoveryStoreId = storeId;
          const nextRegistry = [...registry.filter(row => row.accountId !== saved.accountId), saved];
          if (selected.sessionStoreId !== storeId || !registry.some(row => row.accountId === saved.accountId)) {
            await setSecureItem(CUE_ACCOUNTS_KEY, JSON.stringify(nextRegistry));
            setAccounts(nextRegistry);
          }
          await cueNative.selectLoginSession(storeId, saved.accountId);
          const authStatuses: number[] = [];
          let identity: Record<string, any> | null = null;
          if (saved.accountId) {
            try {
              await cueNative.activateAccount(saved.accountId, storeId);
              identity = await retryNativeLoginCheck(async () => {
                for (const [path, method] of CUE_IDENTITY_ENDPOINTS) {
                  const response = await cueNative.request(saved.accountId, path, method, method === 'POST' ? '{}' : null);
                  if (response.status === 404 || response.status === 405) continue;
                  authStatuses.push(isProxyOrWafBlockResponse(response.status, response.body) ? 503 : response.status);
                  if (response.status >= 200 && response.status < 300) {
                    try {
                      const parsed = JSON.parse(response.body) as Record<string, any>;
                      if (nativeAccountIdentity(parsed)) return parsed;
                    } catch { continue; }
                  }
                  if (response.status === 401 || response.status === 403) return null;
                }
                return null;
              }, value => Boolean(nativeAccountIdentity(value)));
            } catch { identity = null; }
          }
          const confirmedMismatch = !!identity && !nativeAccountMatches(saved.accountId, identity);
          const authState = classifyNativeLoginAuth(authStatuses, Boolean(identity && !confirmedMismatch), confirmedMismatch);
          if (authState !== 'rejected') {
            if (authState === 'inconclusive') setError(t('暂时无法验证账号登录状态，已保留现有登录会话。请检查网络后重试。'));
            await setSecureItem(CUE_ACCOUNT_KEY, JSON.stringify(saved));
            setAccount(saved);
            setLoginStoreId(storeId);
            setSessionAuthorized(authState === 'authorized');
          } else {
            await cueNative.clearLoginSession(storeId);
            const reauthorizedStoreId = createNativeLoginStoreId();
            await cueNative.selectLoginSession(reauthorizedStoreId, '');
            setAccount(saved);
            setLoginStoreId(reauthorizedStoreId);
            setSessionAuthorized(false);
          }
        } else {
          const storeId = createNativeLoginStoreId();
          await cueNative.selectLoginSession(storeId, '');
          setLoginStoreId(storeId);
          setSessionAuthorized(false);
        }
        if (!active) return;
      } catch (failure) {
        setError(failure instanceof Error ? failure.message : String(failure));
        const storeId = recoveryStoreId || createNativeLoginStoreId();
        if (!recoveryAccount) await cueNative.selectLoginSession(storeId, '').catch(() => undefined);
        if (recoveryAccount) {
          setAccount(recoveryAccount);
          setSessionAuthorized(false);
          await setSecureItem(CUE_ACCOUNT_KEY, JSON.stringify(recoveryAccount)).catch(() => undefined);
        }
        setLoginStoreId(storeId);
      } finally {
        accountOperationInFlight.current = false;
        if (active) setWebSessionReady(true);
      }
    }).catch(() => {
      accountOperationInFlight.current = false;
      if (active) setWebSessionReady(true);
    });
    return () => { active = false; accountOperationInFlight.current = false; };
  }, [route.params?.accountId, route.params?.addAccount, route.params?.storeId]);

  useEffect(() => {
    const agent = account?.agents.find(row => row.id === routeAgentId);
    if (!agent?.sessionId) return;
    const currentGeneration = ++generation.current;
    setSelectedAgent(agent); setMessages([]);
    void loadHistory(agent.sessionId, currentGeneration);
  }, [account, routeAgentId]);

  async function callCue(path: string, method: string, targetAccountId = accountId, body: string | null = method === 'POST' ? '{}' : null) {
    const result = await cueNative.request(targetAccountId, path, method, body);
    if (result.status < 200 || result.status >= 300) throw new Error(`Cue 请求失败（HTTP ${result.status}）`);
    return JSON.parse(result.body) as Record<string, any>;
  }

  async function callCurrentCue(path: string, method: string, body: string | null = method === 'POST' ? '{}' : null) {
    const result = await cueNative.currentRequest(path, method, body);
    if (result.status < 200 || result.status >= 300) throw new Error(`Cue 请求失败（HTTP ${result.status}）`);
    return JSON.parse(result.body) as Record<string, any>;
  }

  async function loadHistory(sessionId: string, expectedGeneration = generation.current) {
    try {
      let result = await cueNative.request(accountId, `/api/chat/getSessionView?${new URLSearchParams({ sessionId, type: 'private', layout: 'events' })}`, 'GET');
      if (result.status === 404 || result.status >= 400) result = await cueNative.request(accountId, `/api/chat/getSessionV2?${new URLSearchParams({ sessionId, type: 'private', historyLimit: '100' })}`, 'GET');
      if (result.status < 200 || result.status >= 300) throw new Error(`Cue 历史请求失败（HTTP ${result.status}）`);
      if (expectedGeneration !== generation.current) return;
      setMessages(parseCueHistory(JSON.parse(result.body)));
      await cueNative.startSocket(accountId, sessionId);
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
  }

  const probeAccount = useCallback(async () => {
    if (accountOperationInFlight.current) return false;
    if (!loginStoreId) {
      setError(t('Cue 登录页尚未准备好，请稍后重试。'));
      return false;
    }
    accountOperationInFlight.current = true;
    setChecking(true); setError('');
    let syncStage = '准备检查';
    let syncSucceeded = false;
    const markSyncCheckpoint = (stage: string) => {
      syncStage = stage;
      return SecureStore.setItemAsync(CUE_SYNC_CHECKPOINT_KEY, createNativeLoginCheckpoint(stage)).catch(() => undefined);
    };
    try {
        await markSyncCheckpoint('检查应用内登录 Cookie');
        const hasAppLogin = await retryNativeLoginCheck(
          async () => await cueNative.hasLoginSession(loginStoreId) ? true : null,
          Boolean,
        );
        setLoginCookieReady(Boolean(hasAppLogin));
        if (!hasAppLogin) {
          throw new Error(t('没有检测到本应用内的 Cue 登录。Safari 登录态不会自动共享，请回到应用内完成登录后重试。'));
        }
        await cueNative.selectLoginSession(loginStoreId, '');
        await markSyncCheckpoint('读取 Cue 账号身份');
        let lastIdentityError = '';
        let sawAuthRejection = false;
        const currentIdentity = await retryNativeLoginCheck(async () => {
          for (const [path, method] of CUE_IDENTITY_ENDPOINTS) {
            try {
              const response = await cueNative.currentRequest(path, method, method === 'POST' ? '{}' : null);
              if (response.status >= 200 && response.status < 300) {
                try {
                  const value = JSON.parse(response.body) as Record<string, any>;
                  if (nativeAccountIdentity(value)) return value;
                } catch { continue; }
                continue;
              }
              if (response.status === 401 || response.status === 403) {
                sawAuthRejection = true;
                lastIdentityError = `HTTP ${response.status}`;
              } else if (response.status !== 404 && response.status !== 405) {
                lastIdentityError = `HTTP ${response.status}`;
              }
            } catch (err) {
              const msg = err instanceof Error ? err.message : String(err);
              if (/No Cue website session|401|403/i.test(msg)) sawAuthRejection = true;
              lastIdentityError = msg;
            }
          }
          return null;
        }, value => Boolean(nativeAccountIdentity(value)));
        setLoginIdentityReady(Boolean(currentIdentity));
        const currentUser = currentIdentity?.user || currentIdentity?.viewer || currentIdentity?.data || currentIdentity || {};
        const currentAccountId = currentIdentity ? nativeAccountIdentity(currentIdentity) : undefined;
        if (!currentIdentity || !currentAccountId || !(cueUserDisplayName(currentUser) || currentUser.id || currentUser.userId || currentUser.user_id || currentUser.uid)) {
          if (!sawAuthRejection && lastIdentityError) {
            throw new Error(t('暂时无法读取 Cue 账号身份（{0}），请检查网络后重试。', { '0': lastIdentityError }));
          }
          throw new Error(t('没有检测到本应用内的 Cue 登录。Safari 登录态不会自动共享，请回到应用内完成登录后重试。'));
        }
        if (account && account.accountId !== currentAccountId) {
          throw new Error(t('登录的是另一个账号。请登录原账号，或选择添加新账号。'));
        }
        await markSyncCheckpoint('隔离并验证账号凭证');
        const identity = await stageVerifiedNativeLogin(currentAccountId, {
          stage: async accountId => {
            await markSyncCheckpoint('采集账号 Cookie');
            await cueNative.captureAccount(accountId, loginStoreId);
          },
          verify: async accountId => {
            for (const [path, method] of CUE_IDENTITY_ENDPOINTS) {
              await markSyncCheckpoint(`验证身份 ${path}`);
              const response = await cueNative.stagedRequest(accountId, path, method, method === 'POST' ? '{}' : null).catch(() => null);
              if (!response || response.status < 200 || response.status >= 300) continue;
              try {
                const value = JSON.parse(response.body) as Record<string, any>;
                if (nativeAccountIdentity(value)) return value;
              } catch { continue; }
            }
            return null;
          },
          matches: nativeAccountMatches,
          commit: async accountId => {
            await markSyncCheckpoint('提交已验证账号 Cookie');
            await cueNative.commitStagedAccount(accountId, loginStoreId);
          },
          discard: cueNative.discardStagedAccount,
        });
        const user = identity?.user || identity?.viewer || identity?.data || identity || {};
        const email = nativeAccountEmail(identity) || nativeAccountEmail(currentIdentity) || undefined;
        const displayName = cueUserDisplayName(user, email);
        if (!identity) throw new Error(t('暂未能确认账号身份，未替换已保存的授权。请重试。'));
        if (!(displayName || email || user.id || user.userId || user.user_id || user.uid)) throw new Error(t('Cue 尚未确认登录。请完成登录后点“检查账号”。'));
        await markSyncCheckpoint('保存已验证账号');
        const registryRaw = await SecureStore.getItemAsync(CUE_ACCOUNTS_KEY).catch(() => null);
        const registry = registryRaw ? JSON.parse(registryRaw) as CueAccount[] : [];
        const previous = registry.find(row => row.accountId === currentAccountId) || accounts.find(row => row.accountId === currentAccountId);
        const resolvedEmail = email || previous?.email;
        const resolvedName = displayName || (resolvedEmail ? resolvedEmail.split('@')[0] : '') || (previous?.displayName && previous.displayName !== 'Cue' ? previous.displayName : '') || 'Cue';
        const verifiedAccount: CueAccount = {
          accountId: currentAccountId,
          displayName: resolvedName,
          email: resolvedEmail,
          sessionStoreId: loginStoreId,
          signedOut: false,
          agents: previous?.agents || [],
          quota: previous?.quota || parseCueQuota({}, {}),
          signedInAt: Date.now(),
        };
        const verifiedRegistry = [...registry.filter(row => row.accountId !== currentAccountId), verifiedAccount];
        await setSecureItem(CUE_ACCOUNTS_KEY, JSON.stringify(verifiedRegistry));
        await setSecureItem(CUE_ACCOUNT_KEY, JSON.stringify(verifiedAccount));
        setAccounts(verifiedRegistry); setAccount(verifiedAccount);
        await markSyncCheckpoint('同步 Agent 与额度');
        const [agentsRaw, membership, credits, orchestratorRaw] = await Promise.all([
          callCue('/agents.v1.AgentsService/ListAgents', 'POST', currentAccountId, JSON.stringify({ limit: 100 })),
          callCue('/user.v1.SubscriptionService/GetAgentsMembership', 'POST', currentAccountId).catch(() => ({})),
          callCue('/user.v1.SubscriptionService/GetAgentsAvailableCredits', 'POST', currentAccountId).catch(() => ({})),
          callCue('/orchestrator.v1.OrchestratorService/GetSession', 'POST', currentAccountId, JSON.stringify({ createIfNotExists: false })).catch(() => null),
        ]);
        const accountId = currentAccountId;
        const savedForAccount = previous || verifiedAccount;
        const orchestratorAgent = orchestratorRaw ? parseCueOrchestratorAgent(orchestratorRaw) : null;
        const parsedAgents = markPrimaryCueAgents(parseCueAgents(agentsRaw), orchestratorAgent);
        const agents = preserveCueAgentPresentation(parsedAgents, accountId, savedForAccount?.accountId, savedForAccount?.agents);
        const next: CueAccount = { accountId, displayName: resolvedName, email: resolvedEmail, sessionStoreId: loginStoreId, signedOut: false, agents, quota: parseCueQuota(membership, credits), signedInAt: Date.now() };
        const nextRegistry = [...registry.filter(row => row.accountId !== accountId), next];
        await setSecureItem(CUE_ACCOUNTS_KEY, JSON.stringify(nextRegistry));
        await setSecureItem(CUE_ACCOUNT_KEY, JSON.stringify(next));
        setAccounts(nextRegistry); setAccount(next); setError('');
        await markSyncCheckpoint('更新账号 Bot 绑定');
        await updateNativeBindingsForAccount('cue', accountId, { accountName: next.displayName, accountEmail: next.email, quota: next.quota, agents: next.agents });
        await ensureNativeBindingForAccount('cue', next, { force: true }).catch(() => undefined);
        await reloadNativeBindings();
        syncSucceeded = true;
        const hasAccountsInStack = Boolean(navigation.getState?.()?.routes?.some((r: { name?: string }) => r.name === 'NativeAccounts'));
        if (hasAccountsInStack) navigation.popTo('NativeAccounts');
        else navigation.navigate('NativeAccounts');
        return true;
    } catch (failure) {
      const message = failure instanceof Error ? failure.message : String(failure);
      await SecureStore.setItemAsync(CUE_SYNC_CHECKPOINT_KEY, createNativeLoginCheckpoint(`失败：${syncStage}`)).catch(() => undefined);
      setError(t('Cue 同步在阶段“{0}”失败：{1}', { '0': syncStage, '1': message }));
      return false;
    }
    finally {
      if (syncSucceeded) await SecureStore.deleteItemAsync(CUE_SYNC_CHECKPOINT_KEY).catch(() => undefined);
      accountOperationInFlight.current = false; setChecking(false);
    }
  }, [account, loginStoreId, reloadNativeBindings]);

  const startSafariLogin = useCallback(async () => {
    if (!loginStoreId || safariBusy || checking || accountOperationInFlight.current) return;
    setSafariBusy(true);
    setError('');
    try {
      const preferEphemeral = Boolean(route.params?.addAccount && accounts.length > 0);
      await cueNative.startSystemBrowserLogin(loginStoreId, preferEphemeral);
      setLoginCookieReady(true);
      setAuthCookieReady(true);
      await probeAccount();
    } catch (failure) {
      const message = failure instanceof Error ? failure.message : String(failure);
      if (!/cancel|ASWebAuthenticationSessionErrorCodeCanceledLogin/i.test(message)) {
        setError(message);
      }
    } finally {
      setSafariBusy(false);
    }
  }, [accounts.length, checking, loginStoreId, probeAccount, route.params?.addAccount, safariBusy]);

  const importCredential = useCallback(async () => {
    if (!loginStoreId || !credentialInput.trim() || checking || accountOperationInFlight.current) return;
    setError('');
    try {
      const cookies = parseCueCredentialCookies(credentialInput);
      await cueNative.importSessionCookies(loginStoreId, cookies);
      setLoginCookieReady(true);
      setAuthCookieReady(true);
      const ok = await probeAccount();
      if (ok) {
        setCredentialInput('');
        setShowImport(false);
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    }
  }, [checking, credentialInput, loginStoreId, probeAccount]);

  useEffect(() => {
    if (!focused || !webSessionReady || sessionAuthorized || !loginStoreId) return;
    if (route.params?.loginMethod === 'safari' && autoSafariLaunchedStore.current !== loginStoreId) {
      autoSafariLaunchedStore.current = loginStoreId;
      void startSafariLogin();
    }
  }, [focused, loginStoreId, route.params?.loginMethod, sessionAuthorized, startSafariLogin, webSessionReady]);

  useEffect(() => {
    if (!focused || !webSessionReady || sessionAuthorized || !loginStoreId) return;
    let active = true;
    const check = async () => {
      if (!active || loginCookieCheckRunning.current || accountOperationInFlight.current || safariBusy || checking) return;
      loginCookieCheckRunning.current = true;
      try {
        const hasAppLogin = await cueNative.hasLoginSession(loginStoreId);
        if (active) setLoginCookieReady(hasAppLogin);
        const hasAuth = hasAppLogin ? await cueNative.hasAuthCookie(loginStoreId).catch(() => false) : false;
        if (active) setAuthCookieReady(hasAuth);
        const now = Date.now();
        if (active && hasAuth) {
          const state = autoSyncState.current.storeId === loginStoreId ? autoSyncState.current : { storeId: loginStoreId, attempts: 0, lastAt: 0 };
          if (state.attempts < 3 && (state.lastAt === 0 || now - state.lastAt >= 4000)) {
            autoSyncState.current = { storeId: loginStoreId, attempts: state.attempts + 1, lastAt: now };
            void probeAccount();
          }
        }
      } catch { } finally {
        loginCookieCheckRunning.current = false;
      }
    };
    const timer = setInterval(() => { void check(); }, 3000);
    return () => { active = false; clearInterval(timer); };
  }, [checking, focused, loginStoreId, probeAccount, safariBusy, sessionAuthorized, webSessionReady]);

  useEffect(() => {
    let active = true;
    void SecureStore.getItemAsync(CUE_SYNC_CHECKPOINT_KEY).then(async raw => {
      const checkpoint = parseNativeLoginCheckpoint(raw);
      if (checkpoint && active) {
        setError(t('上次 Cue 账号同步意外中断（阶段：{0}）。请重新检查；若仍闪退，请导出 iOS 崩溃报告。', { '0': checkpoint.stage }));
      }
      if (raw) await SecureStore.deleteItemAsync(CUE_SYNC_CHECKPOINT_KEY).catch(() => undefined);
    }).catch(() => undefined);
    return () => { active = false; };
  }, []);

  function handleCueNavigation(event: AccountWebNavigationEvent) {
    const url = event.nativeEvent?.url || '';
    if (url) setCurrentUrl(url);
    setBrowserState({ canGoBack: Boolean(event.nativeEvent?.canGoBack), canGoForward: Boolean(event.nativeEvent?.canGoForward), isPopup: Boolean(event.nativeEvent?.isPopup) });
    if (/^https:\/\/(?:cue\.im|www\.cue\.im|app\.cue\.im|manus\.im|www\.manus\.im)\//i.test(url)) setIsLoading(false);
  }

  function handleCueProgress(event: AccountWebProgressEvent) {
    const progress = event.nativeEvent?.progress;
    const loadingNow = event.nativeEvent?.loading;
    if (typeof progress === 'number' && Number.isFinite(progress)) setLoadProgress(progress);
    if (typeof loadingNow === 'boolean') setIsLoading(loadingNow);
  }

  function handleCueOpenWindow(event: { nativeEvent?: { url?: string } }) {
    const url = event.nativeEvent?.url || '';
    if (isCueLoginNavigationAllowed(url)) setIsLoading(false);
  }

  async function refreshSavedAccount(saved: CueAccount) {
    if (accountOperationInFlight.current) return;
    accountOperationInFlight.current = true;
    try {
      const identityCandidates = await Promise.all(
        CUE_IDENTITY_ENDPOINTS.map(([path, method]) => callCue(path, method, saved.accountId).catch(() => null)),
      );
      const identity = identityCandidates.find(value => value && nativeAccountIdentity(value));
      if (!identity || !nativeAccountMatches(saved.accountId, identity)) return;
      const [agentsRaw, membership, credits, orchestratorRaw] = await Promise.all([
        callCue('/agents.v1.AgentsService/ListAgents', 'POST', saved.accountId, JSON.stringify({ limit: 100 })),
        callCue('/user.v1.SubscriptionService/GetAgentsMembership', 'POST', saved.accountId).catch(() => ({})),
        callCue('/user.v1.SubscriptionService/GetAgentsAvailableCredits', 'POST', saved.accountId).catch(() => ({})),
        callCue('/orchestrator.v1.OrchestratorService/GetSession', 'POST', saved.accountId, JSON.stringify({ createIfNotExists: false })).catch(() => null),
      ]);
      const parsedQuota = parseCueQuota(membership, credits);
      const hasQuota = Object.values(parsedQuota).some(value => value != null);
      const user = identity.user || identity.viewer || identity.data || identity;
      const registryRaw = await SecureStore.getItemAsync(CUE_ACCOUNTS_KEY);
      const registry = registryRaw ? JSON.parse(registryRaw) as CueAccount[] : [];
      const latestActive = accountRef.current?.accountId === saved.accountId ? accountRef.current : undefined;
      const latestSaved = registry.find(row => row.accountId === saved.accountId) || latestActive || saved;
      const orchestratorAgent = orchestratorRaw ? parseCueOrchestratorAgent(orchestratorRaw) : null;
      const parsedAgents = markPrimaryCueAgents(parseCueAgents(agentsRaw), orchestratorAgent);
      const agents = preserveCueAgentPresentation(parsedAgents, saved.accountId, latestSaved.accountId, latestSaved.agents);
      const refreshedEmail = nativeAccountEmail(identity) || latestSaved.email;
      const next: CueAccount = {
        ...latestSaved,
        displayName: cueUserDisplayName(user, refreshedEmail) || latestSaved.displayName,
        email: refreshedEmail,
        agents,
        quota: hasQuota ? parsedQuota : latestSaved.quota,
        signedInAt: Date.now(),
      };
      const nextRegistry = [...registry.filter(row => row.accountId !== next.accountId), next];
      await setSecureItem(CUE_ACCOUNTS_KEY, JSON.stringify(nextRegistry));
      if (accountRef.current?.accountId === next.accountId) {
        await setSecureItem(CUE_ACCOUNT_KEY, JSON.stringify(next));
        setAccount(next);
        setAccounts(nextRegistry);
      }
      await updateNativeBindingsForAccount('cue', next.accountId, { accountName: next.displayName, accountEmail: next.email, quota: next.quota, agents: next.agents });
      await ensureNativeBindingForAccount('cue', next).catch(() => undefined);
      await reloadNativeBindings();
    } catch {
      // A transient refresh failure should not interrupt an existing native session.
    } finally {
      accountOperationInFlight.current = false;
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

  function openAgent(agent: CueAgent) {
    if (!agent.sessionId) { setError(t('未返回原生会话 ID')); return; }
    setSelectedAgent(agent); setMessages([]); setError('');
    const currentGeneration = ++generation.current;
    void loadHistory(agent.sessionId, currentGeneration);
  }

  function updateAgent(agentId: string, patch: Partial<CueAgent>) {
    setAccount(current => {
      if (!current) return current;
      const next = { ...current, agents: current.agents.map(agent => agent.id === agentId ? { ...agent, ...patch } : agent) };
      accountSaveQueue.current = accountSaveQueue.current.then(() => setSecureItem(CUE_ACCOUNT_KEY, JSON.stringify(next))).catch(() => setError(t('设置未保存，请重试。')));
      const agent = next.agents.find(row => row.id === agentId);
      if (agent) {
        const cleanSection = normalizeDepartmentName(agent.section) || undefined;
        accountSaveQueue.current = accountSaveQueue.current.then(() => updateNativeAgentPresentation('cue', current.accountId, agentId, {
          name: agent.displayName || agent.name,
          section: cleanSection,
          avatarColor: agent.avatarColor,
          avatarShape: agent.avatarShape,
          avatarStyle: agent.avatarStyle,
        })).then(async () => {
          if (cleanSection) await registerDepartment(cleanSection);
          await reloadNativeBindings();
        }).catch(() => setError(t('设置未保存，请重试。')));
      }
      return next;
    });
  }

  async function sendCueMessage() {
    if (!selectedAgent?.sessionId || !draft.trim() || sending) return;
    setSending(true); setError(''); const value=draft.trim(); setDraft('');
    try {
      await cueNative.startSocket(accountId, selectedAgent.sessionId);
      await cueNative.sendMessage(accountId, selectedAgent.sessionId, value);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure)); setSending(false); setDraft(value);
    }
  }

  async function signOut() {
    if (accountOperationInFlight.current) return;
    accountOperationInFlight.current = true;
    setChecking(true);
    generation.current++;
    setSelectedAgent(null); setMessages([]); setSending(false);
    try {
      setAccount(null); setSessionAuthorized(false); setError('');
      await cueNative.signOut(accountId, loginStoreId).catch(error => setError(error instanceof Error ? error.message : String(error)));
      const latestRegistryRaw = await SecureStore.getItemAsync(CUE_ACCOUNTS_KEY);
      const latestRegistry = latestRegistryRaw ? JSON.parse(latestRegistryRaw) as CueAccount[] : accounts;
      const preservedAccounts = latestRegistry.map(row => row.accountId === accountId ? { ...row, sessionStoreId: undefined, signedOut: true } : row);
      await setSecureItem(CUE_ACCOUNTS_KEY, JSON.stringify(preservedAccounts));
      setWebSessionReady(false);
      await cueNative.clearLoginSession(loginStoreId).catch(() => undefined);
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      await cueNative.removeLoginStore(loginStoreId).catch(() => undefined);
      const nextStoreId = createNativeLoginStoreId();
      await cueNative.selectLoginSession(nextStoreId, '').catch(() => undefined);
      setAccount(null);
      await SecureStore.deleteItemAsync(CUE_ACCOUNT_KEY).catch(() => undefined);
      setLoginStoreId(nextStoreId);
      setWebSessionReady(true);
    } finally {
      accountOperationInFlight.current = false;
      setChecking(false);
    }
  }

  async function addAnotherAccount() {
    if (accountOperationInFlight.current) return;
    accountOperationInFlight.current = true;
    setChecking(true); setError('');
    generation.current++;
    setSelectedAgent(null); setMessages([]); setSending(false);
    try {
      setWebSessionReady(false);
      setIsLoading(true);
      setBrowserState({ canGoBack: false, canGoForward: false, isPopup: false });
      setBackSignal(0); setForwardSignal(0); setReloadSignal(0); setClosePopupSignal(0);
      const nextStoreId = createNativeLoginStoreId();
      await cueNative.selectLoginSession(nextStoreId, '');
      setLoginStoreId(nextStoreId);
      setSessionAuthorized(false);
      setAccount(null);
      setWebSessionReady(true);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
      setWebSessionReady(true);
    } finally { accountOperationInFlight.current = false; setChecking(false); }
  }

  const cueQuotaPercent = account ? nativeQuotaRemainingPercent(account.quota as any) : null;

  return <Page title={t('Cue 手机账号')} immersive={!sessionAuthorized}>
    {sessionAuthorized ? <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }} keyboardShouldPersistTaps="always" automaticallyAdjustKeyboardInsets>
      {account ? <Card><View style={{ padding: 14, gap: 12 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <PlatformIconTile kind="cue" size={46} status="online" ringColor={C.cardRaised} />
          <View style={{ flex: 1, gap: 3, minWidth: 0 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Text numberOfLines={1} style={{ color: C.text, fontWeight: '700', fontSize: 15.5, flexShrink: 1 }}>{account.displayName}</Text>
              <PlatformTagPill kind="cue" label="Cue" />
            </View>
            <Text numberOfLines={1} style={{ color: C.text2, fontSize: 12 }}>
              <Text style={{ color: emeraldInk, fontWeight: '600' }}>{t('已连接')}</Text>
              {account.email && account.email !== account.displayName ? ` · ${account.email}` : ''} · {t('{0} 个 Cue Agent', { '0': account.agents.length })}
            </Text>
          </View>
        </View>
        <View style={{ gap: 6, padding: 10, borderRadius: 12, backgroundColor: C.bg, borderWidth: 1, borderColor: C.line }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Text style={{ color: C.text2, fontSize: 11 }}>{t('Cue 账号额度')}</Text>
            <Text style={{ color: C.text, fontSize: 11.5, fontWeight: '600' }}>{t('剩余')} {account.quota.remainingCredits ?? account.quota.weeklyRemainingCredits ?? '—'} · {t('已用')} {account.quota.usedCredits ?? '—'}</Text>
          </View>
          {cueQuotaPercent != null ? <View style={{ height: 5, borderRadius: 3, backgroundColor: C.line, overflow: 'hidden' }}><View style={{ height: 5, width: `${Math.max(4, cueQuotaPercent)}%`, borderRadius: 3, backgroundColor: cueQuotaPercent < 15 ? C.red : '#2563eb' }} /></View> : null}
          <Text style={{ color: C.text2, fontSize: 10.5 }}>{t('周额度剩余')}：{account.quota.weeklyRemainingCredits ?? '—'} · {t('购买额度剩余')}：{account.quota.purchasedRemainingCredits ?? '—'}</Text>
        </View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 7 }}>
          <Pressable accessibilityRole="button" disabled={checking} onPress={probeAccount} style={({ pressed }) => ({ paddingHorizontal: 12, paddingVertical: 8, borderRadius: 99, backgroundColor: C.text, opacity: checking ? 0.5 : pressed ? 0.72 : 1 })}><Text style={{ color: C.bg, fontSize: 12, fontWeight: '600' }}>{checking ? t('正在同步…') : t('同步 Cue 账号')}</Text></Pressable>
          <Pressable accessibilityRole="button" onPress={() => {
            const hasAccountsInStack = Boolean(navigation.getState?.()?.routes?.some((r: { name?: string }) => r.name === 'NativeAccounts'));
            if (hasAccountsInStack) navigation.popTo('NativeAccounts');
            else navigation.navigate('NativeAccounts');
          }} style={({ pressed }) => ({ paddingHorizontal: 12, paddingVertical: 8, borderRadius: 99, backgroundColor: bluePillBg, opacity: pressed ? 0.72 : 1 })}><Text style={{ color: bluePillInk, fontSize: 12, fontWeight: '600' }}>{t('打开账号管理')}</Text></Pressable>
          {accounts.length === 0 ? (
            <Pressable testID="cue-add-account" accessibilityRole="button" disabled={checking} onPress={() => void addAnotherAccount()} style={({ pressed }) => ({ paddingHorizontal: 12, paddingVertical: 8, borderRadius: 99, backgroundColor: C.bg, borderWidth: 1, borderColor: C.line, opacity: pressed ? 0.72 : 1 })}><Text style={{ color: C.text, fontSize: 12, fontWeight: '600' }}>+ {t('添加 {0} 账号', { '0': 'Cue' })}</Text></Pressable>
          ) : null}
          <Pressable accessibilityRole="button" disabled={checking} onPress={() => void signOut()} style={({ pressed }) => ({ paddingHorizontal: 12, paddingVertical: 8, borderRadius: 99, backgroundColor: C.bg, borderWidth: 1, borderColor: C.line, opacity: pressed ? 0.72 : 1 })}><Text style={{ color: C.red, fontSize: 12, fontWeight: '600' }}>{t('退出 Cue 授权')}</Text></Pressable>
        </View>
      </View></Card> : null}
      <SectionLabel>{t('Cue 账号 Agent')}</SectionLabel>
      {(() => {
        const list = account?.agents || [];
        const hasMarkedPrimary = list.some(item => item.isPrimary);
        return list.map((agent, index) => {
          const editing = editingAgentId === agent.id;
          const isPrimaryAgent = hasMarkedPrimary ? Boolean(agent.isPrimary) : index === 0;
          const avatarStyle = agent.avatarStyle || 'bloub';
          return <Card key={agent.id}><View style={{ padding: 12, gap: 10 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <Pressable onPress={() => openAgent(agent)} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }}>
                <BotAvatar shape={agent.avatarShape || 'cercle'} color={agent.avatarColor || '#8b5cf6'} provider="cue" avatarStyle={avatarStyle} size={40} ringColor={C.cardRaised} />
                <View style={{ flex: 1, gap: 2, minWidth: 0 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <Text numberOfLines={1} style={{ color: C.text, fontWeight: '600', fontSize: 14, flexShrink: 1 }}>{agent.displayName || agent.name}</Text>
                    {isPrimaryAgent ? (
                      <View style={{ paddingHorizontal: 6, paddingVertical: 1.5, borderRadius: 999, backgroundColor: bluePillBg }}>
                        <Text style={{ color: bluePillInk, fontSize: 10.5, fontWeight: '700' }}>{t('主 Bot')}</Text>
                      </View>
                    ) : list.length > 1 ? (
                      <View style={{ paddingHorizontal: 6, paddingVertical: 1.5, borderRadius: 999, backgroundColor: C.bg, borderWidth: 1, borderColor: C.line }}>
                        <Text style={{ color: C.text2, fontSize: 10.5, fontWeight: '500' }}>{t('副 Bot')}</Text>
                      </View>
                    ) : null}
                  </View>
                  <Text numberOfLines={1} style={{ color: C.text2, fontSize: 11 }}>{agent.description || (agent.sessionId ? `${t('原生会话')} · ${agent.sessionId.slice(0, 14)}` : t('未返回原生会话 ID'))}</Text>
                </View>
              </Pressable>
              <Pressable accessibilityRole="button" onPress={() => setEditingAgentId(editing ? null : agent.id)} style={{ paddingHorizontal: 10, paddingVertical: 6, borderRadius: 99, backgroundColor: editing ? C.selected : C.bg, borderWidth: 1, borderColor: C.line }}>
                <Text style={{ color: editing ? C.green : C.text2, fontSize: 11, fontWeight: '600' }}>{editing ? t('收起') : t('自定义外观')}</Text>
              </Pressable>
            </View>
            {editing ? <View style={{ gap: 8, paddingTop: 6, borderTopWidth: 1, borderTopColor: C.line }}>
              <TextInput value={agent.displayName ?? agent.name} onChangeText={value => updateAgent(agent.id, { displayName: value })} placeholder={t('智能体名称')} placeholderTextColor={C.text2} style={{ padding: 9, color: C.text, backgroundColor: C.bg, borderWidth: 1, borderColor: C.line, borderRadius: 10 }} />
              <TextInput value={agent.section || ''} onChangeText={value => updateAgent(agent.id, { section: value || undefined })} placeholder={t('部门 / 分组')} placeholderTextColor={C.text2} style={{ padding: 9, color: C.text, backgroundColor: C.bg, borderWidth: 1, borderColor: C.line, borderRadius: 10 }} />
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <Pressable accessibilityRole="button" onPress={() => updateAgent(agent.id, { avatarStyle: 'brand' })} style={{ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 8, borderRadius: 10, backgroundColor: avatarStyle === 'brand' ? bluePillBg : C.bg, borderWidth: 1, borderColor: avatarStyle === 'brand' ? bluePillInk : C.line }}>
                  <PlatformIconTile kind="cue" size={20} ringColor={C.bg} />
                  <Text style={{ color: avatarStyle === 'brand' ? bluePillInk : C.text2, fontSize: 12, fontWeight: '600' }}>{t('Cue 默认头像')}</Text>
                </Pressable>
                <Pressable accessibilityRole="button" onPress={() => updateAgent(agent.id, { avatarStyle: 'bloub' })} style={{ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 8, borderRadius: 10, backgroundColor: avatarStyle !== 'brand' ? bluePillBg : C.bg, borderWidth: 1, borderColor: avatarStyle !== 'brand' ? bluePillInk : C.line }}>
                  <Bloub shape={agent.avatarShape || 'cercle'} color={agent.avatarColor || '#8b5cf6'} size={20} />
                  <Text style={{ color: avatarStyle !== 'brand' ? bluePillInk : C.text2, fontSize: 12, fontWeight: '600' }}>{t('自定义 Bloub')}</Text>
                </Pressable>
              </View>
              {avatarStyle !== 'brand' ? (
                <>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{COLORS.map(color => <Pressable key={color} onPress={() => updateAgent(agent.id, { avatarColor: color })} accessibilityRole="button" accessibilityLabel={t('颜色 {0}', { '0': color })} style={{ width: 25, height: 25, borderRadius: 13, backgroundColor: color, borderWidth: (agent.avatarColor || '#8b5cf6') === color ? 3 : 0, borderColor: C.text }} />)}</View>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{SHAPES.map(shape => <Pressable key={shape.id} onPress={() => updateAgent(agent.id, { avatarShape: shape.id as BloubShape })} accessibilityRole="button" accessibilityLabel={t(shape.label)} style={{ padding: 4, borderRadius: 8, borderWidth: (agent.avatarShape || 'cercle') === shape.id ? 1 : 0, borderColor: C.green }}><Bloub shape={shape.id} color={agent.avatarColor || '#8b5cf6'} size={25} /></Pressable>)}</View>
                </>
              ) : null}
            </View> : null}
          </View></Card>;
        });
      })()}
      {selectedAgent ? <><SectionLabel>{selectedAgent.name} · {t('原生会话')}</SectionLabel>{messages.map(row => <Card key={row.id}><View style={{ padding: 12, gap: 4 }}><Text style={{ color: C.text2, fontSize: 11 }}>{row.role === 'user' ? t('你') : selectedAgent.name}</Text><Text selectable style={{ color: C.text }}>{row.text}</Text></View></Card>)}<TextInput value={draft} onChangeText={setDraft} editable={!sending} placeholder={t('发送消息')} placeholderTextColor={C.text2} multiline style={{ minHeight: 44, padding: 12, color: C.text, backgroundColor: C.line, borderRadius: 12 }} /><PrimaryButton label={sending ? t('正在回复…') : t('发送消息')} disabled={sending || !draft.trim()} onPress={sendCueMessage} /></> : null}
      {error ? <Text accessibilityRole="alert" style={{ color: C.red }}>{error}</Text> : null}
    </ScrollView> : <View testID="cue-fullscreen-login" style={{ flex: 1, minHeight: 0 }}>
      <View style={{ minHeight: 54, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, gap: 10, borderBottomWidth: 1, borderBottomColor: C.line, backgroundColor: C.bg }}>
        <Pressable accessibilityRole="button" accessibilityLabel={t('返回')} onPress={() => navigation.goBack()} style={({ pressed }) => ({ width: 34, height: 34, alignItems: 'center', justifyContent: 'center', borderRadius: 17, backgroundColor: C.cardRaised, borderWidth: 1, borderColor: C.line, opacity: pressed ? 0.72 : 1 })}><BackIcon /></Pressable>
        <PlatformIconTile kind="cue" size={34} ringColor={C.bg} />
        <View style={{ flex: 1, gap: 1, minWidth: 0 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
            <Text numberOfLines={1} style={{ color: C.text, fontSize: 14, fontWeight: '700' }}>Cue (Manus)</Text>
            <PlatformTagPill kind="cue" label={t('独立')} />
          </View>
          <Text numberOfLines={1} style={{ color: C.text2, fontSize: 10.5 }}>{browserState.isPopup ? t('安全登录窗口 · Cue') : displayHostFor(currentUrl, 'cue.im')}</Text>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel={t('Safari 系统登录')} disabled={safariBusy || checking || !loginStoreId} onPress={() => void startSafariLogin()} style={({ pressed }) => ({ paddingHorizontal: 10, paddingVertical: 6, borderRadius: 99, backgroundColor: bluePillBg, opacity: safariBusy ? 0.5 : pressed ? 0.72 : 1 })}>
          <Text style={{ color: bluePillInk, fontSize: 11, fontWeight: '600' }}>{safariBusy ? t('授权中…') : t('Safari 登录')}</Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel={t('刷新登录页')} onPress={() => { autoSyncState.current = { storeId: loginStoreId, attempts: 0, lastAt: 0 }; setReloadSignal(value => value + 1); }} style={({ pressed }) => ({ width: 32, height: 32, alignItems: 'center', justifyContent: 'center', borderRadius: 16, backgroundColor: C.cardRaised, borderWidth: 1, borderColor: C.line, opacity: pressed ? 0.72 : 1 })}><Text style={{ color: C.text, fontSize: 15 }}>↻</Text></Pressable>
      </View>
      {isLoading && loadProgress < 0.99 ? <View style={{ height: 2, backgroundColor: C.line }}><View style={{ height: 2, width: `${Math.max(12, Math.round(loadProgress * 100))}%`, backgroundColor: '#2563eb' }} /></View> : null}
      {Platform.OS !== 'ios' || !CueAccountWebView ? <View style={{ flex: 1, justifyContent: 'center', padding: 20 }}><Hint>{t('真实 Cue 登录需要 iOS 原生 WebView，请在 iPhone 应用中继续。')}</Hint></View> : <View testID="cue-login-browser" style={{ flex: 1, minHeight: 0, backgroundColor: C.bg }}>{webSessionReady && loginStoreId ? <CueAccountWebView key={loginStoreId} style={{ flex: 1, width: '100%', height: '100%' }} storeId={loginStoreId} sourceUrl={account ? 'https://cue.im/' : 'https://cue.im/login'} backSignal={backSignal} forwardSignal={forwardSignal} reloadSignal={reloadSignal} closePopupSignal={closePopupSignal} allowedHosts={[...CUE_ORIGINS, 'manus.ai', 'manuscdn.com', 'youtube.com', 'msftauth.net', 'cloudflare.com', 'challenges.cloudflare.com', 'stripe.com', 'chromiumapp.org', 'google.com', 'googleusercontent.com', 'gstatic.com', 'googleapis.com', 'apple.com', 'icloud.com', 'microsoft.com', 'microsoftonline.com', 'msauth.net', 'live.com', 'hcaptcha.com']} onLoadEnd={() => { setIsLoading(false); setLoadProgress(1); }} onProgress={handleCueProgress} onNavigation={handleCueNavigation} onOpenWindow={handleCueOpenWindow} onError={(event: { nativeEvent?: { message?: string } }) => { setIsLoading(false); setError(event.nativeEvent?.message || t('Cue 登录页加载失败，请检查网络后重试。')); }} /> : <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}><ActivityIndicator color={C.green} /></View>}</View>}
      {showImport ? <View testID="cue-credential-import" style={{ paddingHorizontal: 14, paddingVertical: 10, gap: 8, borderTopWidth: 1, borderTopColor: C.line, backgroundColor: C.sheet }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Text style={{ color: C.text, fontSize: 12, fontWeight: '600' }}>{t('导入 Cue 会话 Cookie / Token')}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel={t('在 Safari 中打开')} onPress={() => void Linking.openURL('https://cue.im/login')}><Text style={{ color: C.green, fontSize: 11 }}>{t('在 Safari 中打开')}</Text></Pressable>
        </View>
        <TextInput value={credentialInput} onChangeText={setCredentialInput} multiline placeholder={t('粘贴 cue_session_id Cookie、Bearer Token (eyJ...) 或 JSON')} placeholderTextColor={C.text2} autoCapitalize="none" autoCorrect={false} style={{ minHeight: 54, maxHeight: 92, padding: 10, color: C.text, backgroundColor: C.card, borderWidth: 1, borderColor: C.line, borderRadius: 10, fontSize: 11.5 }} />
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <View style={{ flex: 1 }}><PrimaryButton tone="quiet" label={t('取消')} onPress={() => setShowImport(false)} /></View>
          <View style={{ flex: 1 }}><PrimaryButton label={checking ? t('正在检查 Cue 账号…') : t('导入并验证')} disabled={checking || !credentialInput.trim() || !loginStoreId} onPress={() => void importCredential()} /></View>
        </View>
      </View> : null}
      <View testID="cue-browser-toolbar" style={{ minHeight: 42, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', gap: 6, borderTopWidth: 1, borderTopColor: C.line, backgroundColor: C.sheet }}>
        <Pressable accessibilityRole="button" accessibilityLabel={t('网页后退')} disabled={!browserState.canGoBack} onPress={() => setBackSignal(value => value + 1)} style={{ width: 32, height: 32, alignItems: 'center', justifyContent: 'center', opacity: browserState.canGoBack ? 1 : 0.35 }}><Text style={{ color: C.text, fontSize: 19 }}>‹</Text></Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel={t('网页前进')} disabled={!browserState.canGoForward} onPress={() => setForwardSignal(value => value + 1)} style={{ width: 32, height: 32, alignItems: 'center', justifyContent: 'center', opacity: browserState.canGoForward ? 1 : 0.35 }}><Text style={{ color: C.text, fontSize: 19 }}>›</Text></Pressable>
        <View style={{ flex: 1 }} />
        {keyboardVisible ? <Pressable accessibilityRole="button" accessibilityLabel={t('收起键盘')} onPress={() => Keyboard.dismiss()} style={{ paddingHorizontal: 9, paddingVertical: 6, borderRadius: 9, backgroundColor: C.selected }}><Text style={{ color: C.green, fontSize: 11 }}>{t('收起键盘')}</Text></Pressable> : null}
        <Pressable accessibilityRole="button" accessibilityLabel={t('粘贴凭据导入')} onPress={() => setShowImport(value => !value)} style={{ paddingHorizontal: 9, paddingVertical: 6, borderRadius: 9, backgroundColor: showImport ? C.selected : C.card, borderWidth: 1, borderColor: C.line }}><Text style={{ color: showImport ? C.green : C.text2, fontSize: 11 }}>{t('粘贴凭据')}</Text></Pressable>
        {browserState.isPopup ? <Pressable accessibilityRole="button" accessibilityLabel={t('关闭登录窗口')} onPress={() => setClosePopupSignal(value => value + 1)} style={{ paddingHorizontal: 9, paddingVertical: 6 }}><Text style={{ color: C.green, fontSize: 11 }}>{t('关闭')}</Text></Pressable> : null}
      </View>
      <View testID="cue-login-actions" style={{ paddingHorizontal: 14, paddingTop: 9, paddingBottom: Math.max(10, insets.bottom + 6), gap: 6, borderTopWidth: 1, borderTopColor: C.line, backgroundColor: C.sheet }}>
        {error ? <Text accessibilityRole="alert" style={{ color: C.red, fontSize: 12 }}>{error}</Text> : null}
        {loginIdentityReady || authCookieReady ? <Text style={{ color: emeraldInk, textAlign: 'center', fontSize: 11, fontWeight: '600' }}>{checking ? t('已检测到 Cue 会话，正在自动同步账号…') : t('已验证应用内 Cue 账号，可以安全同步。')}</Text> : <Text style={{ color: C.text2, textAlign: 'center', fontSize: 11 }}>{isLoading ? t('正在打开 Cue 官方登录页…') : t('登录后自动同步；若规则模式无法验证，可返回账号管理复制分流规则或配置应用独立代理，也可点「Safari 登录」。')}</Text>}
        <PrimaryButton label={checking ? t('正在检查 Cue 账号…') : t('登录完成，检查并同步账号')} disabled={checking || safariBusy || !webSessionReady || !loginStoreId} onPress={() => void probeAccount()} />
      </View>
    </View>}
  </Page>;
}
