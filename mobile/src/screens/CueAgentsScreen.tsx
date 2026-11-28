import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import type { ComponentType } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { WebView, type WebViewNavigation } from 'react-native-webview';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../nav';
import * as SecureStore from 'expo-secure-store';
import { cueNative } from '../cueNative';
import { parseCueAgents, parseCueHistory, parseCueQuota, parseCueSocketEvent, preserveCueAgentPresentation, type CueAgentRecord, type CueQuotaRecord } from '../cueAdapter';
import { readNativeBindings, updateNativeAgentPresentation, updateNativeBindingsForAccount } from '../nativeAgents';
import { nativeAccountIdentity, nativeAccountMatches } from '../nativeAccountIdentity';
import { Bloub } from '../components/Bloub';
import { COLORS, SHAPES } from '../data';
import type { BloubShape } from '../bloubFrames';
import { Page } from '../components/Page';
import { Card, Hint, PrimaryButton, SectionLabel } from '../components/UI';
import { t, useTranslation } from '../i18n';
import { useTheme } from '../theme';
import { useStore } from '../store';

const CUE_ACCOUNT_KEY = 'hermes.cue.account.v1';
const CUE_ACCOUNTS_KEY = 'hermes.cue.accounts';
const CUE_ORIGINS = new Set(['cue.im', 'www.cue.im', 'app.cue.im', 'manus.im', 'www.manus.im', 'api.manus.im']);
const OAUTH_HOST = /(^|\.)(google\.com|googleusercontent\.com|gstatic\.com|googleapis\.com|apple\.com|icloud\.com|microsoft\.com|microsoftonline\.com|msauth\.net|live\.com|hcaptcha\.com)$/i;
const CueWebView = WebView as ComponentType<any>;

type CueAccount = { accountId: string; displayName: string; agents: CueAgent[]; quota: CueQuota; signedInAt: number };
type CueAgent = CueAgentRecord & { displayName?: string; section?: string; avatarColor?: string; avatarShape?: BloubShape };
type CueQuota = CueQuotaRecord;
type CueChatMessage = { id: string; role: 'user' | 'bot'; text: string; createdAtMs?: number };

export function CueAgentsScreen({ route }: NativeStackScreenProps<RootStackParamList, 'CueAgents'>) {
  useTranslation();
  const { C } = useTheme();
  const { reloadNativeBindings, removeBot } = useStore();
  const focused = useIsFocused();
  const webView = useRef<WebView>(null);
  const [account, setAccount] = useState<CueAccount | null>(null);
  const [accounts, setAccounts] = useState<CueAccount[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [webSessionReady, setWebSessionReady] = useState(false);
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);
  const [selectedAgent, setSelectedAgent] = useState<CueAgent | null>(null);
  const [messages, setMessages] = useState<CueChatMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const accountSaveQueue = useRef<Promise<void>>(Promise.resolve());
  const accountOperationInFlight = useRef(false);
  const accountRef = useRef<CueAccount | null>(account);
  accountRef.current = account;
  const routeAgentId = route.params?.agentId;
  const accountId = account?.accountId || 'cue-primary';
  const generation = useRef(0);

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
    accountOperationInFlight.current = true;
    void SecureStore.getItemAsync(CUE_ACCOUNT_KEY).then(async raw => {
      if (!active) return;
      if (!raw) {
        await cueNative.clearLoginSession().catch(() => undefined);
        if (active) setWebSessionReady(true);
        return;
      }
      try {
        const saved = JSON.parse(raw) as CueAccount;
        const registryRaw = await SecureStore.getItemAsync(CUE_ACCOUNTS_KEY).catch(() => null);
        const registry = registryRaw ? JSON.parse(registryRaw) as CueAccount[] : [];
        setAccounts(registry.some(row => row.accountId === saved.accountId) ? registry : [...registry, saved]);
        if (saved.accountId) await cueNative.activateAccount(saved.accountId);
        if (!active) return;
        setAccount(saved);
      } catch {
        await cueNative.clearLoginSession().catch(() => undefined);
        await SecureStore.deleteItemAsync(CUE_ACCOUNT_KEY);
      } finally {
        accountOperationInFlight.current = false;
        if (active) setWebSessionReady(true);
      }
    }).catch(() => {
      accountOperationInFlight.current = false;
      if (active) setWebSessionReady(true);
    });
    return () => { active = false; accountOperationInFlight.current = false; };
  }, []);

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
    if (accountOperationInFlight.current) return;
    accountOperationInFlight.current = true;
    setChecking(true); setError('');
    let capturedAccountId: string | undefined;
    let accountSaved = false;
    try {
        const currentIdentityCandidates = await Promise.all([
          callCurrentCue('/user.v1.UserService/GetUser', 'POST').catch(() => null),
          callCurrentCue('/user.v1.UserService/GetMe', 'POST').catch(() => null),
          callCurrentCue('/api/user/self', 'GET').catch(() => null),
        ]);
        const currentIdentity = currentIdentityCandidates.find(value => value && nativeAccountIdentity(value));
        const currentUser = currentIdentity?.user || currentIdentity?.viewer || currentIdentity?.data || currentIdentity || {};
        const currentAccountId = currentIdentity ? nativeAccountIdentity(currentIdentity) : undefined;
        if (!currentIdentity || !currentAccountId || !(currentUser.displayName || currentUser.display_name || currentUser.name || currentUser.email || currentUser.handle || currentUser.id || currentUser.userId || currentUser.user_id)) {
          throw new Error(t('Cue 尚未确认登录。请完成登录后点“检查账号”。'));
        }
        await cueNative.captureAccount(currentAccountId);
        capturedAccountId = currentAccountId;
        const identityCandidates = await Promise.all([
          callCue('/user.v1.UserService/GetUser', 'POST', currentAccountId).catch(() => null),
          callCue('/user.v1.UserService/GetMe', 'POST', currentAccountId).catch(() => null),
          callCue('/api/user/self', 'GET', currentAccountId).catch(() => null),
        ]);
        const identity = identityCandidates.find(value => value && nativeAccountIdentity(value));
        const user = identity?.user || identity?.viewer || identity?.data || identity || {};
        const displayName = String(user.displayName || user.display_name || user.name || user.email || user.handle || '');
        if (!identity || !nativeAccountMatches(currentAccountId, identity)) {
          await cueNative.signOut(currentAccountId).catch(() => undefined);
          throw new Error(t('Cue 登录账号在保存前后不一致。为防止串号，请重新登录后重试。'));
        }
        if (!(displayName || user.id || user.userId || user.user_id)) throw new Error(t('Cue 尚未确认登录。请完成登录后点“检查账号”。'));
        const registryRaw = await SecureStore.getItemAsync(CUE_ACCOUNTS_KEY).catch(() => null);
        const [agentsRaw, membership, credits] = await Promise.all([
          callCue('/agents.v1.AgentsService/ListAgents', 'POST', currentAccountId),
          callCue('/user.v1.SubscriptionService/GetAgentsMembership', 'POST', currentAccountId).catch(() => ({})),
          callCue('/user.v1.SubscriptionService/GetAgentsAvailableCredits', 'POST', currentAccountId).catch(() => ({})),
        ]);
        const accountId = currentAccountId;
        const savedForAccount = [...(registryRaw ? JSON.parse(registryRaw) as CueAccount[] : []), ...(account ? [account] : [])].find(row => row.accountId === accountId);
        const agents = preserveCueAgentPresentation(parseCueAgents(agentsRaw), accountId, savedForAccount?.accountId, savedForAccount?.agents);
        const next: CueAccount = { accountId, displayName: displayName || 'Cue', agents, quota: parseCueQuota(membership, credits), signedInAt: Date.now() };
        const registry = registryRaw ? JSON.parse(registryRaw) as CueAccount[] : [];
        const nextRegistry = [...registry.filter(row => row.accountId !== accountId), next];
        await SecureStore.setItemAsync(CUE_ACCOUNTS_KEY, JSON.stringify(nextRegistry));
        await SecureStore.setItemAsync(CUE_ACCOUNT_KEY, JSON.stringify(next));
        accountSaved = true;
        setAccounts(nextRegistry); setAccount(next); setError('');
        await updateNativeBindingsForAccount('cue', accountId, { accountName: next.displayName, quota: next.quota, agents: next.agents });
        await reloadNativeBindings();
    } catch (failure) {
      if (capturedAccountId && !accountSaved) {
        await cueNative.signOut(capturedAccountId).catch(() => undefined);
        const activeRaw = await SecureStore.getItemAsync(CUE_ACCOUNT_KEY).catch(() => null);
        let previousAccount: CueAccount | null = null;
        try { if (activeRaw) previousAccount = JSON.parse(activeRaw) as CueAccount; } catch { previousAccount = null; }
        if (previousAccount?.accountId === capturedAccountId) {
          await SecureStore.deleteItemAsync(CUE_ACCOUNT_KEY).catch(() => undefined);
          setAccount(null);
        } else if (previousAccount?.accountId) {
          await cueNative.activateAccount(previousAccount.accountId).catch(() => undefined);
          setAccount(previousAccount);
          setWebSessionReady(true);
          webView.current?.injectJavaScript(`location.replace('https://cue.im/'); true;`);
        }
      }
      setError(failure instanceof Error ? failure.message : String(failure));
    }
    finally { accountOperationInFlight.current = false; setChecking(false); }
  }, [account, reloadNativeBindings]);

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
    if (!focused || !account || AppState.currentState !== 'active') return;
    const refresh = () => { if (AppState.currentState === 'active' && accountRef.current) void refreshSavedAccount(accountRef.current); };
    refresh();
    const timer = setInterval(refresh, 5 * 60_000);
    const subscription = AppState.addEventListener('change', state => { if (state === 'active') refresh(); });
    return () => { clearInterval(timer); subscription.remove(); };
  }, [focused, account?.accountId]);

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
    webView.current?.stopLoading();
    setSelectedAgent(null); setMessages([]); setSending(false);
    try {
      const bindings = await readNativeBindings();
      for (const binding of bindings.filter(row => row.provider === 'cue' && row.accountId === accountId)) await removeBot(binding.id);
      await SecureStore.deleteItemAsync(CUE_ACCOUNT_KEY).catch(() => undefined);
      const nextAccounts = accounts.filter(row => row.accountId !== accountId);
      setAccounts(nextAccounts);
      await SecureStore.setItemAsync(CUE_ACCOUNTS_KEY, JSON.stringify(nextAccounts));
      setAccount(null); setError('');
      await cueNative.signOut(accountId).catch(error => setError(error instanceof Error ? error.message : String(error)));
      setWebSessionReady(false);
      await cueNative.clearLoginSession().catch(() => undefined);
      setWebSessionReady(true);
      webView.current?.injectJavaScript(`location.replace('https://cue.im/login'); true;`);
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
    webView.current?.stopLoading();
    setSelectedAgent(null); setMessages([]); setSending(false);
    try {
      setWebSessionReady(false);
      await cueNative.clearLoginSession();
      setAccount(null);
      setWebSessionReady(true);
      webView.current?.injectJavaScript(`location.replace('https://cue.im/login'); true;`);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
      setWebSessionReady(true);
    } finally { accountOperationInFlight.current = false; setChecking(false); }
  }

  function navigationAllowed(request: WebViewNavigation): boolean {
    try {
      const url = new URL(request.url);
      if (url.protocol !== 'https:') return false;
      if (CUE_ORIGINS.has(url.hostname)) return true;
      return OAUTH_HOST.test(url.hostname);
    } catch { return false; }
  }

  return <Page title={t('Cue 手机账号')}><ScrollView contentContainerStyle={{ padding: 16, gap: 12 }} keyboardShouldPersistTaps="handled">
    <Hint>{t('在此 iPhone 内通过 Cue 官方登录页授权。登录 Cookie 保存在本机 iOS Keychain 和 WebView 网站存储中，仅供本机直连 Cue 使用，不发送给 Hermes 服务或桌面端。')}</Hint>
    {account ? <Card><View style={{ padding: 12, gap: 8 }}><Text style={{ color: C.text, fontWeight: '700' }}>{t('已连接')} · {account.displayName}</Text><Text style={{ color: C.text2, fontSize: 12 }}>{t('{0} 个 Cue Agent', { '0': account.agents.length })}</Text><PrimaryButton tone="quiet" label={t('绑定另一个 Cue 账号为新 Bot')} disabled={checking} onPress={() => void addAnotherAccount()} /><PrimaryButton tone="quiet" label={t('退出 Cue 账号')} disabled={checking} onPress={() => void signOut()} /></View></Card> : null}
    <PrimaryButton label={checking ? t('正在检查 Cue 账号…') : t('检查账号并同步')} disabled={checking} tone="quiet" onPress={probeAccount} />
    {isLoading ? <View style={{ padding: 24, alignItems: 'center' }}><ActivityIndicator color={C.green} /><Text style={{ color: C.text2, marginTop: 8 }}>{t('正在打开 Cue 官方登录页…')}</Text></View> : null}
    {Platform.OS === 'web' ? <Hint>{t('真实 Cue 登录需要 iOS 原生 WebView，请在 iPhone 应用中继续。')}</Hint> : <View style={{ height: 520, overflow: 'hidden', borderRadius: 16, borderWidth: 1, borderColor: C.line }}>{webSessionReady ? <CueWebView ref={webView} source={{ uri: account ? 'https://cue.im/' : 'https://cue.im/login' }} javaScriptEnabled domStorageEnabled thirdPartyCookiesEnabled setSupportMultipleWindows={false} onLoadEnd={(event: { nativeEvent: WebViewNavigation }) => { setIsLoading(false); }} onNavigationStateChange={(nav: WebViewNavigation) => { if (/^https:\/\/(?:cue\.im|www\.cue\.im|app\.cue\.im|manus\.im|www\.manus\.im)\//i.test(nav.url)) setIsLoading(false); }} onShouldStartLoadWithRequest={navigationAllowed} onError={() => { setIsLoading(false); setError(t('Cue 登录页加载失败，请检查网络后重试。')); }} /> : <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}><ActivityIndicator color={C.green} /></View>}</View>}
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
    {account ? <><SectionLabel>{t('Cue 账号额度')}</SectionLabel><Card><View style={{ padding: 12, gap: 5 }}>
      <Text style={{ color: C.text2, fontSize: 12 }}>{t('已用')}：{account.quota.usedCredits ?? '—'} · {t('剩余')}：{account.quota.remainingCredits ?? account.quota.weeklyRemainingCredits ?? '—'}</Text>
      <Text style={{ color: C.text2, fontSize: 12 }}>{t('周额度剩余')}：{account.quota.weeklyRemainingCredits ?? '—'} · {t('购买额度剩余')}：{account.quota.purchasedRemainingCredits ?? '—'}</Text>
    </View></Card></> : null}
    {error ? <Text accessibilityRole="alert" style={{ color: C.red }}>{error}</Text> : null}
  </ScrollView></Page>;
}