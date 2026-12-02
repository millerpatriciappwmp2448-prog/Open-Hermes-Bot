import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ActivityIndicator, Keyboard, KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { requireNativeViewManager } from 'expo-modules-core';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../nav';
import { useAppNavigation } from '../nav';
import * as SecureStore from 'expo-secure-store';
import { cueNative } from '../cueNative';
import { parseCueAgents, parseCueHistory, parseCueQuota, parseCueSocketEvent, preserveCueAgentPresentation, type CueAgentRecord, type CueQuotaRecord } from '../cueAdapter';
import { updateNativeAgentPresentation, updateNativeBindingsForAccount } from '../nativeAgents';
import { nativeAccountIdentity, nativeAccountMatches } from '../nativeAccountIdentity';
import { classifyNativeLoginAuth, createNativeLoginCheckpoint, parseNativeLoginCheckpoint, retryNativeLoginCheck, stageVerifiedNativeLogin } from '../nativeLogin';
import { createNativeLoginStoreId } from '../nativeLoginStore';
import { Bloub } from '../components/Bloub';
import { BackIcon } from '../components/Icons';
import { COLORS, SHAPES } from '../data';
import type { BloubShape } from '../bloubFrames';
import { Page } from '../components/Page';
import { Card, Hint, PrimaryButton, SectionLabel } from '../components/UI';
import { t, useTranslation } from '../i18n';
import { useTheme } from '../theme';
import { useStore } from '../store';

const CUE_ACCOUNT_KEY = 'hermes.cue.account.v1';
const CUE_ACCOUNTS_KEY = 'hermes.cue.accounts';
const CUE_SYNC_CHECKPOINT_KEY = 'hermes.cue.sync-checkpoint';
const CUE_ORIGINS = new Set(['cue.im', 'www.cue.im', 'app.cue.im', 'manus.im', 'www.manus.im', 'api.manus.im']);
const OAUTH_HOST = /(^|\.)(google\.com|googleusercontent\.com|gstatic\.com|googleapis\.com|apple\.com|icloud\.com|microsoft\.com|microsoftonline\.com|msauth\.net|live\.com|hcaptcha\.com)$/i;
const CUE_LOGIN_HOSTS = new Set(['cue.im', 'www.cue.im', 'app.cue.im', 'manus.im', 'www.manus.im']);

function isCueLoginNavigationAllowed(rawUrl: string): boolean {
  try {
    const url = new URL(rawUrl);
    return url.protocol === 'https:' && Boolean(url.hostname);
  } catch {
    return false;
  }
}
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
const CueAccountWebView = Platform.OS === 'ios'
  ? requireNativeViewManager<AccountWebViewProps>('HermesCue', 'AccountWebView')
  : null;

type CueAccount = { accountId: string; displayName: string; sessionStoreId?: string; agents: CueAgent[]; quota: CueQuota; signedInAt: number };
type CueAgent = CueAgentRecord & { displayName?: string; section?: string; avatarColor?: string; avatarShape?: BloubShape };
type CueQuota = CueQuotaRecord;
type CueChatMessage = { id: string; role: 'user' | 'bot'; text: string; createdAtMs?: number };

export function CueAgentsScreen({ route }: NativeStackScreenProps<RootStackParamList, 'CueAgents'>) {
  useTranslation();
  const navigation = useAppNavigation();
  const { C } = useTheme();
  const insets = useSafeAreaInsets();
  const { reloadNativeBindings } = useStore();
  const focused = useIsFocused();
  const [account, setAccount] = useState<CueAccount | null>(null);
  const [accounts, setAccounts] = useState<CueAccount[]>([]);
  const [loginStoreId, setLoginStoreId] = useState('');
  const [isLoading, setIsLoading] = useState(true);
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
  const [checking, setChecking] = useState(false);
  const [selectedAgent, setSelectedAgent] = useState<CueAgent | null>(null);
  const [messages, setMessages] = useState<CueChatMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const accountSaveQueue = useRef<Promise<void>>(Promise.resolve());
  const accountOperationInFlight = useRef(false);
  const loginCookieCheckRunning = useRef(false);
  const accountRef = useRef<CueAccount | null>(account);
  accountRef.current = account;
  const routeAgentId = route.params?.agentId;
  const accountId = account?.accountId || 'cue-primary';
  const generation = useRef(0);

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
            await SecureStore.setItemAsync(CUE_ACCOUNTS_KEY, JSON.stringify(nextRegistry));
            setAccounts(nextRegistry);
          }
          await cueNative.selectLoginSession(storeId, saved.accountId);
          const authStatuses: number[] = [];
          let identity: Record<string, any> | null = null;
          if (saved.accountId) {
            try {
              await cueNative.activateAccount(saved.accountId, storeId);
              identity = await retryNativeLoginCheck(async () => {
                const response = await cueNative.request(saved.accountId, '/api/user/self', 'GET');
                authStatuses.push(response.status);
                return response.status >= 200 && response.status < 300 ? JSON.parse(response.body) as Record<string, any> : null;
              }, value => Boolean(nativeAccountIdentity(value)));
            } catch { identity = null; }
          }
          const confirmedMismatch = !!identity && !nativeAccountMatches(saved.accountId, identity);
          const authState = classifyNativeLoginAuth(authStatuses, Boolean(identity && !confirmedMismatch), confirmedMismatch);
          if (authState !== 'rejected') {
            if (authState === 'inconclusive') setError(t('暂时无法验证账号登录状态，已保留现有登录会话。请检查网络后重试。'));
            await SecureStore.setItemAsync(CUE_ACCOUNT_KEY, JSON.stringify(saved));
            setAccount(saved);
            setLoginStoreId(storeId);
            setSessionAuthorized(authState === 'authorized');
          } else {
            await cueNative.clearLoginSession(storeId);
            const reauthorizedStoreId = createNativeLoginStoreId();
            await cueNative.selectLoginSession(reauthorizedStoreId, '');
            const retained = { ...saved, sessionStoreId: reauthorizedStoreId };
            const refreshedRegistry = registry.map(row => row.accountId === saved.accountId ? retained : row);
            await SecureStore.setItemAsync(CUE_ACCOUNTS_KEY, JSON.stringify(refreshedRegistry));
            await SecureStore.setItemAsync(CUE_ACCOUNT_KEY, JSON.stringify(retained));
            setAccounts(refreshedRegistry);
            setAccount(retained);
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
          await SecureStore.setItemAsync(CUE_ACCOUNT_KEY, JSON.stringify(recoveryAccount)).catch(() => undefined);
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

  async function callCue(path: string, method: string, targetAccountId = accountId) {
    const result = await cueNative.request(targetAccountId, path, method, method === 'POST' ? '{}' : null);
    if (result.status < 200 || result.status >= 300) throw new Error(`Cue 请求失败（HTTP ${result.status}）`);
    return JSON.parse(result.body) as Record<string, any>;
  }

  async function callCurrentCue(path: string, method: string) {
    const result = await cueNative.currentRequest(path, method, method === 'POST' ? '{}' : null);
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
        await markSyncCheckpoint('读取 Cue 账号身份');
        const currentIdentity = await retryNativeLoginCheck(async () => {
          const paths: Array<[string, string]> = [
            ['/user.v1.UserService/GetUser', 'POST'],
            ['/user.v1.UserService/GetMe', 'POST'],
            ['/api/user/self', 'GET'],
          ];
          for (const [path, method] of paths) {
            const value = await callCurrentCue(path, method).catch(() => null);
            if (value && nativeAccountIdentity(value)) return value;
          }
          return null;
        }, value => Boolean(nativeAccountIdentity(value)));
        setLoginIdentityReady(Boolean(currentIdentity));
        const currentUser = currentIdentity?.user || currentIdentity?.viewer || currentIdentity?.data || currentIdentity || {};
        const currentAccountId = currentIdentity ? nativeAccountIdentity(currentIdentity) : undefined;
        if (!currentIdentity || !currentAccountId || !(currentUser.displayName || currentUser.display_name || currentUser.name || currentUser.email || currentUser.handle || currentUser.id || currentUser.userId || currentUser.user_id)) {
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
            const paths: Array<[string, string]> = [
              ['/user.v1.UserService/GetUser', 'POST'],
              ['/user.v1.UserService/GetMe', 'POST'],
              ['/api/user/self', 'GET'],
            ];
            for (const [path, method] of paths) {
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
        const displayName = String(user.displayName || user.display_name || user.name || user.email || user.handle || '');
        if (!identity) throw new Error(t('暂未能确认账号身份，未替换已保存的授权。请重试。'));
        if (!(displayName || user.id || user.userId || user.user_id)) throw new Error(t('Cue 尚未确认登录。请完成登录后点“检查账号”。'));
        await markSyncCheckpoint('保存已验证账号');
        const registryRaw = await SecureStore.getItemAsync(CUE_ACCOUNTS_KEY).catch(() => null);
        const registry = registryRaw ? JSON.parse(registryRaw) as CueAccount[] : [];
        const previous = registry.find(row => row.accountId === currentAccountId) || accounts.find(row => row.accountId === currentAccountId);
        const verifiedAccount: CueAccount = {
          accountId: currentAccountId,
          displayName: displayName || previous?.displayName || 'Cue',
          sessionStoreId: loginStoreId,
          agents: previous?.agents || [],
          quota: previous?.quota || parseCueQuota({}, {}),
          signedInAt: Date.now(),
        };
        const verifiedRegistry = [...registry.filter(row => row.accountId !== currentAccountId), verifiedAccount];
        await SecureStore.setItemAsync(CUE_ACCOUNTS_KEY, JSON.stringify(verifiedRegistry));
        await SecureStore.setItemAsync(CUE_ACCOUNT_KEY, JSON.stringify(verifiedAccount));
        setAccounts(verifiedRegistry); setAccount(verifiedAccount);
        await markSyncCheckpoint('同步 Agent 与额度');
        const agentsRaw = await callCue('/agents.v1.AgentsService/ListAgents', 'POST', currentAccountId);
        const membership = await callCue('/user.v1.SubscriptionService/GetAgentsMembership', 'POST', currentAccountId).catch(() => ({}));
        const credits = await callCue('/user.v1.SubscriptionService/GetAgentsAvailableCredits', 'POST', currentAccountId).catch(() => ({}));
        const accountId = currentAccountId;
        const savedForAccount = previous || verifiedAccount;
        const agents = preserveCueAgentPresentation(parseCueAgents(agentsRaw), accountId, savedForAccount?.accountId, savedForAccount?.agents);
        const next: CueAccount = { accountId, displayName: displayName || 'Cue', sessionStoreId: loginStoreId, agents, quota: parseCueQuota(membership, credits), signedInAt: Date.now() };
        const nextRegistry = [...registry.filter(row => row.accountId !== accountId), next];
        await SecureStore.setItemAsync(CUE_ACCOUNTS_KEY, JSON.stringify(nextRegistry));
        await SecureStore.setItemAsync(CUE_ACCOUNT_KEY, JSON.stringify(next));
        setAccounts(nextRegistry); setAccount(next); setError('');
        await markSyncCheckpoint('更新账号 Bot 绑定');
        await updateNativeBindingsForAccount('cue', accountId, { accountName: next.displayName, quota: next.quota, agents: next.agents });
        await reloadNativeBindings();
        syncSucceeded = true;
        navigation.popTo('NativeAccounts');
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

  useEffect(() => {
    if (!focused || !webSessionReady || sessionAuthorized || !loginStoreId) return;
    let active = true;
    const check = async () => {
      if (!active || loginCookieCheckRunning.current || accountOperationInFlight.current) return;
      loginCookieCheckRunning.current = true;
      try {
        const hasAppLogin = await cueNative.hasLoginSession(loginStoreId);
        if (active) setLoginCookieReady(hasAppLogin);
      } catch { } finally {
        loginCookieCheckRunning.current = false;
      }
    };
    void check();
    const timer = setInterval(() => { void check(); }, 1500);
    return () => { active = false; clearInterval(timer); };
  }, [focused, loginStoreId, probeAccount, sessionAuthorized, webSessionReady]);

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
    setBrowserState(current => ({ canGoBack: Boolean(event.nativeEvent?.canGoBack), canGoForward: Boolean(event.nativeEvent?.canGoForward), isPopup: Boolean(event.nativeEvent?.isPopup) }));
    if (/^https:\/\/(?:cue\.im|www\.cue\.im|app\.cue\.im|manus\.im|www\.manus\.im)\//i.test(url)) setIsLoading(false);
  }

  function handleCueOpenWindow(event: { nativeEvent?: { url?: string } }) {
    const url = event.nativeEvent?.url || '';
      if (isCueLoginNavigationAllowed(url)) setIsLoading(false);
  }

  function handleCueResponse(event: AccountWebResponseEvent) {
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

  async function refreshSavedAccount(saved: CueAccount) {
    if (accountOperationInFlight.current) return;
    accountOperationInFlight.current = true;
    try {
      const identityCandidates = await Promise.all([
        callCue('/user.v1.UserService/GetUser', 'POST', saved.accountId).catch(() => null),
        callCue('/user.v1.UserService/GetMe', 'POST', saved.accountId).catch(() => null),
        callCue('/api/user/self', 'GET', saved.accountId).catch(() => null),
      ]);
      const identity = identityCandidates.find(value => value && nativeAccountIdentity(value));
      if (!identity || !nativeAccountMatches(saved.accountId, identity)) return;
      const [agentsRaw, membership, credits] = await Promise.all([
        callCue('/agents.v1.AgentsService/ListAgents', 'POST', saved.accountId),
        callCue('/user.v1.SubscriptionService/GetAgentsMembership', 'POST', saved.accountId).catch(() => ({})),
        callCue('/user.v1.SubscriptionService/GetAgentsAvailableCredits', 'POST', saved.accountId).catch(() => ({})),
      ]);
      const parsedQuota = parseCueQuota(membership, credits);
      const hasQuota = Object.values(parsedQuota).some(value => value != null);
      const user = identity.user || identity.viewer || identity.data || identity;
      const registryRaw = await SecureStore.getItemAsync(CUE_ACCOUNTS_KEY).catch(() => null);
      const registry = registryRaw ? JSON.parse(registryRaw) as CueAccount[] : [];
      const latestActive = accountRef.current?.accountId === saved.accountId ? accountRef.current : undefined;
      const latestSaved = registry.find(row => row.accountId === saved.accountId) || latestActive || saved;
      const agents = preserveCueAgentPresentation(parseCueAgents(agentsRaw), saved.accountId, latestSaved.accountId, latestSaved.agents);
      const next: CueAccount = {
        ...latestSaved,
        displayName: String(user.displayName || user.display_name || user.name || user.email || user.handle || latestSaved.displayName),
        agents,
        quota: hasQuota ? parsedQuota : latestSaved.quota,
        signedInAt: Date.now(),
      };
      const nextRegistry = [...registry.filter(row => row.accountId !== next.accountId), next];
      await SecureStore.setItemAsync(CUE_ACCOUNTS_KEY, JSON.stringify(nextRegistry));
      if (accountRef.current?.accountId === next.accountId) {
        await SecureStore.setItemAsync(CUE_ACCOUNT_KEY, JSON.stringify(next));
        setAccount(next);
        setAccounts(nextRegistry);
      }
      await updateNativeBindingsForAccount('cue', next.accountId, { accountName: next.displayName, quota: next.quota, agents: next.agents });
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
      accountSaveQueue.current = accountSaveQueue.current.then(() => SecureStore.setItemAsync(CUE_ACCOUNT_KEY, JSON.stringify(next))).catch(() => setError(t('设置未保存，请重试。')));
      const agent = next.agents.find(row => row.id === agentId);
      if (agent) {
        accountSaveQueue.current = accountSaveQueue.current.then(() => updateNativeAgentPresentation('cue', current.accountId, agentId, {
          name: agent.displayName || agent.name,
          section: agent.section,
          avatarColor: agent.avatarColor,
          avatarShape: agent.avatarShape,
        })).then(() => reloadNativeBindings()).catch(() => setError(t('设置未保存，请重试。')));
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
      const nextAccounts = accounts;
      const preservedAccounts = nextAccounts.map(row => row.accountId === accountId ? { ...row, sessionStoreId: undefined } : row);
      await SecureStore.setItemAsync(CUE_ACCOUNTS_KEY, JSON.stringify(preservedAccounts));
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

  return <Page title={t('Cue 手机账号')} immersive={!sessionAuthorized}>
    {sessionAuthorized ? <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }} keyboardShouldPersistTaps="always" automaticallyAdjustKeyboardInsets>
      {account ? <Card><View style={{ padding: 12, gap: 8 }}><Text style={{ color: C.text, fontWeight: '700' }}>{t('已连接')} · {account.displayName}</Text><Text style={{ color: C.text2, fontSize: 12 }}>{t('{0} 个 Cue Agent', { '0': account.agents.length })}</Text><PrimaryButton tone="quiet" label={t('同步 Cue 账号')} disabled={checking} onPress={probeAccount} /><PrimaryButton tone="quiet" label={t('打开账号管理')} onPress={() => navigation.popTo('NativeAccounts')} /><PrimaryButton tone="quiet" label={t('授权另一个 Cue 账号')} disabled={checking} onPress={() => void addAnotherAccount()} /><PrimaryButton tone="quiet" label={t('退出 Cue 授权')} disabled={checking} onPress={() => void signOut()} /></View></Card> : null}
      <SectionLabel>{t('Cue 账号 Agent')}</SectionLabel>
      {account?.agents.map(agent => <Card key={agent.id}><View style={{ padding: 12, gap: 8 }}>
        <Pressable onPress={() => openAgent(agent)} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Bloub shape={agent.avatarShape || 'cercle'} color={agent.avatarColor || '#8b5cf6'} size={40} />
          <View style={{ flex: 1, gap: 3 }}><Text style={{ color: C.text, fontWeight: '600' }}>{agent.displayName || agent.name}</Text><Text style={{ color: C.text2, fontSize: 11 }}>{agent.description || agent.id}</Text></View>
        </Pressable>
        <TextInput value={agent.displayName ?? agent.name} onChangeText={value => updateAgent(agent.id, { displayName: value })} placeholder={t('智能体名称')} placeholderTextColor={C.text2} style={{ padding: 9, color: C.text, backgroundColor: C.line, borderRadius: 10 }} />
        <TextInput value={agent.section || ''} onChangeText={value => updateAgent(agent.id, { section: value.trim() || undefined })} placeholder={t('部门 / 分组')} placeholderTextColor={C.text2} style={{ padding: 9, color: C.text, backgroundColor: C.line, borderRadius: 10 }} />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{COLORS.map(color => <Pressable key={color} onPress={() => updateAgent(agent.id, { avatarColor: color })} accessibilityRole="button" accessibilityLabel={t('颜色 {0}', { '0': color })} style={{ width: 25, height: 25, borderRadius: 13, backgroundColor: color, borderWidth: (agent.avatarColor || '#8b5cf6') === color ? 3 : 0, borderColor: C.text }} />)}</View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{SHAPES.map(shape => <Pressable key={shape.id} onPress={() => updateAgent(agent.id, { avatarShape: shape.id as BloubShape })} accessibilityRole="button" accessibilityLabel={t(shape.label)} style={{ padding: 4, borderRadius: 8, borderWidth: (agent.avatarShape || 'cercle') === shape.id ? 1 : 0, borderColor: C.green }}><Bloub shape={shape.id} color={agent.avatarColor || '#8b5cf6'} size={25} /></Pressable>)}</View>
        <Text style={{ color: C.text2, fontSize: 11 }}>{agent.sessionId ? `${t('原生会话')} · ${agent.sessionId}` : t('未返回原生会话 ID')}</Text>
      </View></Card>)}
      {selectedAgent ? <><SectionLabel>{selectedAgent.name} · {t('原生会话')}</SectionLabel>{messages.map(row => <Card key={row.id}><View style={{ padding: 12, gap: 4 }}><Text style={{ color: C.text2, fontSize: 11 }}>{row.role === 'user' ? t('你') : selectedAgent.name}</Text><Text selectable style={{ color: C.text }}>{row.text}</Text></View></Card>)}<TextInput value={draft} onChangeText={setDraft} editable={!sending} placeholder={t('发送消息')} placeholderTextColor={C.text2} multiline style={{ minHeight: 44, padding: 12, color: C.text, backgroundColor: C.line, borderRadius: 12 }} /><PrimaryButton label={sending ? t('正在回复…') : t('发送消息')} disabled={sending || !draft.trim()} onPress={sendCueMessage} /></> : null}
      {account ? <><SectionLabel>{t('Cue 账号额度')}</SectionLabel><Card><View style={{ padding: 12, gap: 5 }}><Text style={{ color: C.text2, fontSize: 12 }}>{t('已用')}：{account.quota.usedCredits ?? '—'} · {t('剩余')}：{account.quota.remainingCredits ?? account.quota.weeklyRemainingCredits ?? '—'}</Text><Text style={{ color: C.text2, fontSize: 12 }}>{t('周额度剩余')}：{account.quota.weeklyRemainingCredits ?? '—'} · {t('购买额度剩余')}：{account.quota.purchasedRemainingCredits ?? '—'}</Text></View></Card></> : null}
      {error ? <Text accessibilityRole="alert" style={{ color: C.red }}>{error}</Text> : null}
    </ScrollView> : <KeyboardAvoidingView testID="cue-fullscreen-login" style={{ flex: 1, minHeight: 0 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      {!keyboardVisible ? <View style={{ minHeight: 58, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, gap: 11, borderBottomWidth: 1, borderBottomColor: C.line }}>
        <Pressable accessibilityRole="button" accessibilityLabel={t('返回')} onPress={() => navigation.goBack()} style={{ width: 36, height: 36, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: C.card }}><BackIcon /></Pressable>
        <View style={{ width: 34, height: 34, alignItems: 'center', justifyContent: 'center', borderRadius: 11, backgroundColor: '#8b5cf622' }}><Text style={{ color: '#9b87f5', fontWeight: '800', fontSize: 15 }}>C</Text></View>
        <View style={{ flex: 1, gap: 2 }}><Text style={{ color: C.text, fontSize: 13, fontWeight: '700' }}>{t('Cue 官方登录')}</Text><Text style={{ color: C.text2, fontSize: 11 }}>{t('账号授权在本机独立保存')}</Text></View>
        <View style={{ paddingHorizontal: 9, paddingVertical: 5, borderRadius: 12, backgroundColor: C.selected }}><Text style={{ color: C.green, fontSize: 10, fontWeight: '600' }}>{t('安全连接')}</Text></View>
      </View> : null}
      {Platform.OS !== 'ios' || !CueAccountWebView ? <View style={{ flex: 1, justifyContent: 'center', padding: 20 }}><Hint>{t('真实 Cue 登录需要 iOS 原生 WebView，请在 iPhone 应用中继续。')}</Hint></View> : <View testID="cue-login-browser" style={{ flex: 1, minHeight: 0, backgroundColor: C.bg }}>{webSessionReady && loginStoreId ? <CueAccountWebView key={loginStoreId} style={{ flex: 1, width: '100%', height: '100%' }} storeId={loginStoreId} sourceUrl={account ? 'https://cue.im/' : 'https://cue.im/login'} backSignal={backSignal} forwardSignal={forwardSignal} reloadSignal={reloadSignal} closePopupSignal={closePopupSignal} allowedHosts={[...CUE_ORIGINS, 'manus.ai', 'manuscdn.com', 'youtube.com', 'msftauth.net', 'cloudflare.com', 'challenges.cloudflare.com', 'stripe.com', 'chromiumapp.org', 'google.com', 'googleusercontent.com', 'gstatic.com', 'googleapis.com', 'apple.com', 'icloud.com', 'microsoft.com', 'microsoftonline.com', 'msauth.net', 'live.com', 'hcaptcha.com']} onLoadEnd={() => setIsLoading(false)} onNavigation={handleCueNavigation} onOpenWindow={handleCueOpenWindow} onResponse={handleCueResponse} onError={(event: { nativeEvent?: { message?: string } }) => { setIsLoading(false); setError(event.nativeEvent?.message || t('Cue 登录页加载失败，请检查网络后重试。')); }} /> : <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}><ActivityIndicator color={C.green} /></View>}</View>}
      {keyboardVisible ? <View testID="cue-keyboard-toolbar" style={{ minHeight: 42, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', borderTopWidth: 1, borderTopColor: C.line, backgroundColor: C.sheet }}>
        <Pressable accessibilityRole="button" accessibilityLabel={t('收起键盘')} onPress={() => Keyboard.dismiss()} style={{ paddingHorizontal: 12, paddingVertical: 7, borderRadius: 9, backgroundColor: C.selected }}><Text style={{ color: C.green, fontSize: 12 }}>{t('收起键盘')}</Text></Pressable>
      </View> : <View testID="cue-browser-toolbar" style={{ minHeight: 46, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', gap: 8, borderTopWidth: 1, borderTopColor: C.line, backgroundColor: C.sheet }}>
        <Pressable accessibilityRole="button" accessibilityLabel={t('网页后退')} disabled={!browserState.canGoBack} onPress={() => setBackSignal(value => value + 1)} style={{ width: 36, height: 36, alignItems: 'center', justifyContent: 'center', opacity: browserState.canGoBack ? 1 : 0.35 }}><Text style={{ color: C.text, fontSize: 20 }}>‹</Text></Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel={t('网页前进')} disabled={!browserState.canGoForward} onPress={() => setForwardSignal(value => value + 1)} style={{ width: 36, height: 36, alignItems: 'center', justifyContent: 'center', opacity: browserState.canGoForward ? 1 : 0.35 }}><Text style={{ color: C.text, fontSize: 20 }}>›</Text></Pressable>
        <Text numberOfLines={1} style={{ flex: 1, color: C.text2, fontSize: 11 }}>{browserState.isPopup ? t('安全登录窗口 · Cue') : t('cue.im · 独立账号浏览器')}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel={t('收起键盘')} onPress={() => Keyboard.dismiss()} style={{ paddingHorizontal: 9, paddingVertical: 7, borderRadius: 9, backgroundColor: C.selected }}><Text style={{ color: C.green, fontSize: 11 }}>{t('收起键盘')}</Text></Pressable>
        {browserState.isPopup ? <Pressable accessibilityRole="button" accessibilityLabel={t('关闭登录窗口')} onPress={() => setClosePopupSignal(value => value + 1)} style={{ paddingHorizontal: 10, paddingVertical: 7 }}><Text style={{ color: C.green, fontSize: 11 }}>{t('关闭')}</Text></Pressable> : <Pressable accessibilityRole="button" accessibilityLabel={t('刷新登录页')} onPress={() => setReloadSignal(value => value + 1)} style={{ paddingHorizontal: 10, paddingVertical: 7 }}><Text style={{ color: C.green, fontSize: 11 }}>{t('刷新')}</Text></Pressable>}
      </View>}
      {!keyboardVisible ? <View testID="cue-login-actions" style={{ paddingHorizontal: 16, paddingTop: 11, paddingBottom: Math.max(12, insets.bottom + 8), gap: 8, borderTopWidth: 1, borderTopColor: C.line, backgroundColor: C.sheet }}>
        {error ? <Text accessibilityRole="alert" style={{ color: C.red, fontSize: 12 }}>{error}</Text> : null}
        {cloudflareStatus ? <Text accessibilityRole="alert" selectable style={{ color: C.red, textAlign: 'center', fontSize: 11 }}>{cloudflareStatus}</Text> : null}
        {loginIdentityReady ? <Text style={{ color: C.green, textAlign: 'center', fontSize: 11 }}>{t('已验证应用内 Cue 账号，可以安全同步。')}</Text> : <Text style={{ color: C.text2, textAlign: 'center', fontSize: 11 }}>{isLoading ? t('正在打开 Cue 官方登录页…') : t('请在上方浏览器内登录。Safari 登录状态不会自动共享；应用确认账号身份后才可同步。')}</Text>}
        <Text style={{ color: C.text2, textAlign: 'center', fontSize: 11 }}>{t('Cue 继续按钮灰色时，请先完成页面中的安全验证并等待验证通过。')}</Text>
        <PrimaryButton label={checking ? t('正在检查 Cue 账号…') : t('登录完成，检查并同步账号')} disabled={checking || !webSessionReady || !loginStoreId} onPress={() => void probeAccount()} />
      </View> : null}
    </KeyboardAvoidingView>}
  </Page>;
}
