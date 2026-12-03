import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Page } from '../components/Page';
import { Card, Hint, PrimaryButton, SectionLabel } from '../components/UI';
import { Bloub } from '../components/Bloub';
import { BrandGlyph, PlatformIconTile, PlatformTagPill, type BrandKind } from '../components/PlatformIcons';
import type { BloubShape } from '../bloubFrames';
import { useStore } from '../store';
import { t, useTranslation } from '../i18n';
import {
  hasNativeSession,
  isNativeAccountConnected,
  nativeAccountTargets,
  nativeQuotaLabel,
  nativeQuotaRemainingPercent,
  persistNativeBinding,
  readNativeAccountDirectory,
  readNativeBindings,
  signOutNativeAccountDirectoryItem,
  syncNativeAccountDirectoryItem,
  updateNativeBotPresentation,
  type NativeBinding,
  type NativeProvider,
} from '../nativeAgents';
import { SHAPES } from '../data';
import type { RootStackParamList } from '../nav';
import { useAppNavigation } from '../nav';
import { useTheme } from '../theme';
import { mergeCodexSidebar, orderCodexSidebar } from '../codexSupervisor';
import type { CodexSidebar, CodexSupervisorStatus } from '../codexSupervisor';

type AccountRow = Awaited<ReturnType<typeof readNativeAccountDirectory>>[number];
type AccountFilter = 'all' | 'cue' | 'muse' | 'codex';

export function NativeAccountsScreen({ route }: NativeStackScreenProps<RootStackParamList, 'NativeAccounts'>) {
  useTranslation();
  const navigation = useAppNavigation();
  const { C, scheme } = useTheme();
  const isDark = scheme === 'dark';
  const { bots, addBot, updateBot, reloadNativeBindings, setNativeBotTarget, connection, loadCodexStatus, loadCodexChats } = useStore();
  const focused = useIsFocused();
  const [filter, setFilter] = useState<AccountFilter>('all');
  const [accounts, setAccounts] = useState<AccountRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [creatingAccountId, setCreatingAccountId] = useState<string | null>(null);
  const [syncingAccountKey, setSyncingAccountKey] = useState<string | null>(null);
  const [switchingAgentKey, setSwitchingAgentKey] = useState<string | null>(null);
  const [confirmSignOutKey, setConfirmSignOutKey] = useState<string | null>(null);
  const [accountStatusMessage, setAccountStatusMessage] = useState('');
  const [draft, setDraft] = useState<{ provider: NativeProvider; accountId: string; binding: NativeBinding; name: string; section: string; shape: BloubShape; color: string } | null>(null);
  const [savingDraft, setSavingDraft] = useState(false);
  const [draftError, setDraftError] = useState('');
  const [codexSidebar, setCodexSidebar] = useState<CodexSidebar | null>(null);
  const [codexStatus, setCodexStatus] = useState<CodexSupervisorStatus | null>(null);
  const [codexLoading, setCodexLoading] = useState(false);
  const [codexError, setCodexError] = useState('');
  const [codexStatusError, setCodexStatusError] = useState('');
  const [openCodexProjects, setOpenCodexProjects] = useState<Record<string, boolean>>({});
  const codexScope = useMemo(() => ({ url: connection.url, active: focused && connection.status === 'connected' }), [connection.status, connection.url, focused]);
  const liveCodexScope = useRef<typeof codexScope | null>(null);
  const codexChatsPending = useRef<symbol | null>(null);
  const codexStatusPending = useRef<symbol | null>(null);

  const surface = C.cardRaised;
  const activePillBg = isDark ? '#f3f4f6' : '#111315';
  const activePillInk = isDark ? '#111315' : '#ffffff';
  const subtlePillBg = isDark ? 'rgba(255,255,255,0.06)' : '#f4f6fa';
  const bluePillBg = isDark ? 'rgba(59,130,246,0.18)' : '#e8f1ff';
  const bluePillInk = isDark ? '#7db4ff' : '#2563eb';
  const emeraldBg = isDark ? 'rgba(16,185,129,0.18)' : '#e6f9f0';
  const emeraldInk = isDark ? '#34d399' : '#059669';
  const cardShadow = isDark
    ? {}
    : { shadowColor: '#0f172a', shadowOpacity: 0.045, shadowRadius: 10, shadowOffset: { width: 0, height: 2 } };
  const pillShadow = isDark
    ? {}
    : { shadowColor: '#0f172a', shadowOpacity: 0.035, shadowRadius: 6, shadowOffset: { width: 0, height: 1 } };

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      setAccounts(await readNativeAccountDirectory());
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (focused) void refresh();
  }, [focused, refresh]);

  const refreshCodexChats = useCallback(async (cursor?: string) => {
    if (!codexScope.active || liveCodexScope.current !== codexScope || codexChatsPending.current || typeof loadCodexChats !== 'function') return;
    const request = Symbol();
    codexChatsPending.current = request;
    const current = () => liveCodexScope.current === codexScope && codexChatsPending.current === request;
    setCodexLoading(true); setCodexError('');
    try {
      const page = await loadCodexChats(cursor);
      if (!current()) return;
      const sidebar: CodexSidebar = Array.isArray(page) ? { threads: page, sections: [], projects: [] } : page;
      setCodexSidebar(existing => cursor ? mergeCodexSidebar(existing, sidebar, true) : sidebar);
      if (sidebar.historyUnavailable) setCodexError(t('部分 Codex 历史会话暂不可用。'));
    } catch (error) {
      if (current()) setCodexError(error instanceof Error ? error.message : t('无法读取 Codex 项目和会话。'));
    } finally {
      if (current()) { codexChatsPending.current = null; setCodexLoading(false); }
    }
  }, [codexScope, loadCodexChats]);

  const refreshCodexStatus = useCallback(async () => {
    if (!codexScope.active || liveCodexScope.current !== codexScope || codexStatusPending.current || typeof loadCodexStatus !== 'function') return;
    const request = Symbol();
    codexStatusPending.current = request;
    const current = () => liveCodexScope.current === codexScope && codexStatusPending.current === request;
    setCodexStatusError('');
    try {
      const status = await loadCodexStatus();
      if (current()) setCodexStatus(status);
    } catch (error) {
      if (current()) setCodexStatusError(error instanceof Error ? error.message : t('无法读取监督状态。'));
    } finally {
      if (current()) codexStatusPending.current = null;
    }
  }, [codexScope, loadCodexStatus]);

  useLayoutEffect(() => {
    setCodexSidebar(null);
    setCodexStatus(null);
    setCodexError('');
    setCodexStatusError('');
    setOpenCodexProjects({});
  }, [connection.url]);

  useLayoutEffect(() => {
    liveCodexScope.current = codexScope;
    setCodexLoading(false);
    if (!codexScope.active) {
      setCodexSidebar(null);
      setCodexStatus(null);
      setCodexError('');
      setCodexStatusError('');
      setOpenCodexProjects({});
    }
    return () => {
      liveCodexScope.current = null;
      codexChatsPending.current = null;
      codexStatusPending.current = null;
    };
  }, [codexScope]);

  useEffect(() => {
    void refreshCodexChats();
    void refreshCodexStatus();
  }, [refreshCodexChats, refreshCodexStatus]);

  const openProvider = (
    provider: NativeProvider,
    accountId?: string,
    storeId?: string,
    addAccount = false,
    loginMethod?: 'web' | 'safari' | 'import',
  ) => {
    if (provider === 'cue') {
      navigation.navigate('CueAgents', { accountId, storeId, addAccount, loginMethod });
    } else {
      navigation.navigate('MuseAgents', {
        accountId,
        storeId,
        addAccount,
        loginMethod: loginMethod === 'import' ? 'import' : 'web',
      });
    }
  };

  const openBot = useCallback(async (provider: NativeProvider, account: AccountRow) => {
    if (creatingAccountId || savingDraft) return;
    if (draft?.accountId === account.accountId && draft.provider === provider) { setDraft(null); return; }
    setCreatingAccountId(`${provider}:${account.accountId}`);
    setDraftError('');
    try {
      const current = bots.find(row => row.nativeBinding?.provider === provider && row.nativeBinding.accountId === account.accountId);
      const bindings = await readNativeBindings();
      const existing = bindings.find(row => row.id === account.botBinding?.id) || bindings.find(row => row.provider === provider && row.accountId === account.accountId);
      const targets = nativeAccountTargets(provider, account);
      let target = targets.find(row => row.id === existing?.agentId && row.sessionId === existing?.sessionId) || (existing?.agentId ? undefined : targets[0]);
      if (!target && provider === 'cue') throw new Error(t('Cue 账号尚无可用 Agent 会话，请先在账号管理中同步并确认 Agent。'));
      if (!target && provider === 'muse') {
        if (!account.sessionStoreId) throw new Error(t('Muse 账号尚无已验证的登录会话，请先重新授权。'));
        const { createMuseAccountSession, museNative, museSessions } = await import('../museNative');
        const sessionsResult = await museNative.gatewayRequest(account.accountId, '/api/session/list', 'GET', null);
        if (sessionsResult.status < 200 || sessionsResult.status >= 300) throw new Error(t('Muse 会话列表读取失败（HTTP {0}）。', { '0': String(sessionsResult.status) }));
        const sessions = museSessions(JSON.parse(sessionsResult.body)).filter(session => session.id && session.id !== account.accountId);
        const sessionId = sessions[0]?.id || await createMuseAccountSession(account.accountId, museNative.gatewayRequest);
        target = { id: sessionId, name: sessions.find(session => session.id === sessionId)?.title || 'Muse session', sessionId };
        const { cacheMuseAccountSession } = await import('../nativeAgents');
        await cacheMuseAccountSession(account.accountId, sessions.find(session => session.id === sessionId) || { id: sessionId, title: 'Muse session' });
        const refreshedAccounts = await readNativeAccountDirectory();
        setAccounts(refreshedAccounts);
        account = refreshedAccounts.find(row => row.provider === provider && row.accountId === account.accountId) || account;
      }
      const binding: NativeBinding = existing ? {
        ...existing,
        ...(target ? { agentId: target.id, sessionId: target.sessionId } : {}),
      } : {
        id: `native:${provider}:${account.accountId}`,
        provider,
        accountId: account.accountId,
        agentId: target?.id || '',
        sessionId: target?.sessionId,
        name: account.displayName || (provider === 'cue' ? 'Cue' : 'Muse'),
        accountName: account.displayName,
        accountEmail: account.email,
        quota: account.quota as NativeBinding['quota'],
      };
      setDraft({ provider, accountId: account.accountId, binding, name: current?.name || binding.name || account.displayName, section: current?.section || binding.section || '', shape: current?.shape || binding.avatarShape || 'cercle', color: current?.color || binding.avatarColor || '#2563eb' });
    } catch (error) {
      setDraftError(error instanceof Error ? error.message : t('无法绑定 Bot。'));
    } finally {
      setCreatingAccountId(null);
    }
  }, [bots, creatingAccountId, draft, savingDraft]);

  useEffect(() => {
    if (!focused || !route?.params?.provider || !route?.params?.accountId) return;
    const provider = route.params.provider;
    const accountId = route.params.accountId;
    const account = accounts.find(row => row.provider === provider && row.accountId === accountId);
    if (!account) return;
    void openBot(provider, account);
    navigation.setParams({ provider: undefined, accountId: undefined });
  }, [focused, accounts, navigation, openBot, route?.params?.provider, route?.params?.accountId]);

  const saveBot = useCallback(async () => {
    if (!draft || savingDraft || !draft.name.trim() || !hasNativeSession(draft.binding)) return;
    setSavingDraft(true);
    setDraftError('');
    try {
      const presentation = { name: draft.name.trim(), section: draft.section.trim() || undefined, avatarShape: draft.shape, avatarColor: draft.color };
      const existingBot = bots.find(row => row.id === draft.binding.id || row.nativeBinding?.provider === draft.provider && row.nativeBinding.accountId === draft.accountId);
      if (existingBot) {
        const savedBinding = await persistNativeBinding({ ...draft.binding, ...presentation });
        if (!savedBinding.sessionId) throw new Error(t('该账号尚无可用的原生会话。'));
        await updateBot(existingBot.id, { name: presentation.name, section: presentation.section || '', shape: draft.shape, color: draft.color });
      } else {
        let binding = await persistNativeBinding({ ...draft.binding, ...presentation });
        if (!binding.sessionId) throw new Error(t('该账号尚无可用的原生会话。'));
        binding = await updateNativeBotPresentation(binding.id, presentation) || binding;
        const created = await addBot({ name: binding.name, shape: binding.avatarShape || draft.shape, color: binding.avatarColor || draft.color, model: '', section: binding.section, nativeBinding: binding });
        if (typeof created !== 'string') throw new Error(t('Bot 创建未完成，请重试。'));
        navigation.navigate('Chat', { threadId: created });
      }
      await reloadNativeBindings();
      const refreshed = await readNativeAccountDirectory();
      setAccounts(refreshed);
      setDraft(null);
    } catch (error) {
      setDraftError(error instanceof Error ? error.message : t('Bot 创建未完成，请重试。'));
    } finally {
      setSavingDraft(false);
    }
  }, [accounts, addBot, bots, draft, reloadNativeBindings, updateBot]);

  const syncOneAccount = useCallback(async (provider: NativeProvider, account: AccountRow) => {
    const key = `${provider}:${account.accountId}`;
    if (syncingAccountKey) return;
    setSyncingAccountKey(key);
    setConfirmSignOutKey(null);
    setAccountStatusMessage('');
    try {
      const result = await syncNativeAccountDirectoryItem(provider, account.accountId);
      await reloadNativeBindings();
      setAccounts(await readNativeAccountDirectory());
      if (result.authExpired) {
        setAccountStatusMessage(t('{0} 登录已过期，请点击「重新登录」。', { '0': account.displayName || (provider === 'cue' ? 'Cue' : 'Muse') }));
      } else if (!result.ok) {
        setAccountStatusMessage(t('暂时无法同步 {0}，请稍后重试。', { '0': account.displayName || (provider === 'cue' ? 'Cue' : 'Muse') }));
      }
    } catch (error) {
      setAccountStatusMessage(error instanceof Error ? error.message : t('账号同步失败，请稍后重试。'));
    } finally {
      setSyncingAccountKey(null);
    }
  }, [reloadNativeBindings, syncingAccountKey]);

  const switchAccountTarget = useCallback(async (bindingId: string, targetId: string) => {
    if (!bindingId || switchingAgentKey || typeof setNativeBotTarget !== 'function') return;
    const key = `${bindingId}:${targetId}`;
    setSwitchingAgentKey(key);
    setAccountStatusMessage('');
    try {
      await setNativeBotTarget(bindingId, targetId);
      await reloadNativeBindings();
      setAccounts(await readNativeAccountDirectory());
    } catch (error) {
      setAccountStatusMessage(error instanceof Error ? error.message : t('无法切换账号会话。'));
    } finally {
      setSwitchingAgentKey(null);
    }
  }, [reloadNativeBindings, setNativeBotTarget, switchingAgentKey]);

  const signOutOneAccount = useCallback(async (provider: NativeProvider, account: AccountRow) => {
    const key = `${provider}:${account.accountId}`;
    if (confirmSignOutKey !== key) {
      setConfirmSignOutKey(key);
      return;
    }
    setConfirmSignOutKey(null);
    setSyncingAccountKey(key);
    setAccountStatusMessage('');
    try {
      await signOutNativeAccountDirectoryItem(provider, account.accountId, account.sessionStoreId);
      setAccounts(await readNativeAccountDirectory());
    } catch (error) {
      setAccountStatusMessage(error instanceof Error ? error.message : t('退出授权失败，请重试。'));
    } finally {
      setSyncingAccountKey(null);
    }
  }, [confirmSignOutKey]);

  const grouped = (provider: NativeProvider) => accounts.filter(account => account.provider === provider);
  const cueRows = grouped('cue');
  const museRows = grouped('muse');
  const connectedAccountCount = accounts.filter(isNativeAccountConnected).length;
  const boundNativeCount = accounts.filter(account => {
    const bot = account.botId ? bots.find(row => row.id === account.botId) : undefined;
    const binding = bot?.nativeBinding || account.botBinding;
    return Boolean(binding && hasNativeSession(binding));
  }).length;
  const relayReadyCount = bots.filter(bot => bot.nativeBinding && hasNativeSession(bot.nativeBinding) && bot.nativeBinding.crossSpace !== false).length;
  const codexBot = bots.find(bot => bot.capabilities?.includes('codex-supervisor'));
  const codexProjects = codexSidebar ? orderCodexSidebar(codexSidebar) : [];
  const codexState = codexStatus?.enabled ? t('正在监督') : codexStatus?.state === 'paused' ? t('已暂停') : codexStatus ? t('尚未开始') : codexStatusError ? t('暂无数据') : t('读取中');
  const filterTabs: Array<{ id: AccountFilter; label: string; count: number; icon?: BrandKind }> = [
    { id: 'all', label: t('全部'), count: accounts.length + (codexBot ? 1 : 0) },
    { id: 'muse', label: 'Muse', count: museRows.length, icon: 'muse' },
    { id: 'cue', label: 'Cue', count: cueRows.length, icon: 'cue' },
    { id: 'codex', label: 'Codex', count: codexProjects.length, icon: 'codex' },
  ];

  const renderProvider = (provider: NativeProvider, label: string, domain: string) => {
    const rows = grouped(provider);
    const barColor = provider === 'cue' ? '#2563eb' : '#1d4ed8';
    return (
      <View key={provider} style={{ gap: 8 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 4 }}>
          <Text style={{ color: C.text2, fontSize: 13, fontWeight: '600' }}>
            {provider === 'cue' ? 'Cue (Manus)' : 'Meta Muse'}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t(rows.length ? '添加 {0} 账号' : '登录 {0} 账号', { '0': label })}
              onPress={() => openProvider(provider, undefined, undefined, true, 'web')}
              style={({ pressed }) => ({ paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, backgroundColor: activePillBg, opacity: pressed ? 0.72 : 1 })}
            >
              <Text style={{ color: activePillInk, fontSize: 11.5, fontWeight: '600' }}>+ {t('网页登录')}</Text>
            </Pressable>
            {provider === 'cue' ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('Safari 系统登录')}
                onPress={() => openProvider('cue', undefined, undefined, true, 'safari')}
                style={({ pressed }) => ({ paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, backgroundColor: bluePillBg, opacity: pressed ? 0.72 : 1 })}
              >
                <Text style={{ color: bluePillInk, fontSize: 11.5, fontWeight: '600' }}>{t('Safari 登录')}</Text>
              </Pressable>
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('导入会话凭据')}
              onPress={() => openProvider(provider, undefined, undefined, true, 'import')}
              style={({ pressed }) => ({ paddingHorizontal: 9, paddingVertical: 5, borderRadius: 999, backgroundColor: surface, borderWidth: 1, borderColor: C.line, opacity: pressed ? 0.72 : 1 })}
            >
              <Text style={{ color: C.text2, fontSize: 11.5, fontWeight: '500' }}>{t(provider === 'cue' ? '导入凭据' : '导入 Cookie')}</Text>
            </Pressable>
          </View>
        </View>

        <View
          style={{
            borderRadius: 20,
            backgroundColor: surface,
            borderWidth: 1,
            borderColor: C.line,
            overflow: 'hidden',
            ...cardShadow,
          }}
        >
          {rows.length ? rows.map((account, index) => {
            const rowKey = `${provider}:${account.accountId}`;
            const connected = isNativeAccountConnected(account);
            const count = provider === 'cue' ? account.agents?.length || 0 : account.sessions?.length || 0;
            const quota = nativeQuotaLabel(account.quota as any);
            const quotaPercent = nativeQuotaRemainingPercent(account.quota as any);
            const bot = account.botId ? bots.find(row => row.id === account.botId) : undefined;
            const binding = bot?.nativeBinding || account.botBinding;
            const bindingId = bot?.id || binding?.id;
            const canOpenBot = Boolean(binding && bindingId && hasNativeSession(binding));
            const targets = nativeAccountTargets(provider, account);
            const canCreateBot = targets.length > 0 || (provider === 'muse' && Boolean(account.sessionStoreId));
            const busyRow = creatingAccountId === rowKey || syncingAccountKey === rowKey;
            const confirmingSignOut = confirmSignOutKey === rowKey;
            const baseTitle = account.displayName && account.displayName !== 'Cue' && account.displayName !== 'Muse'
              ? account.displayName
              : (provider === 'cue' ? 'Cue (Manus)' : 'Meta Muse');
            const titleText = quotaPercent != null ? `${baseTitle}  (${quotaPercent})` : baseTitle;
            const identityLine = account.email || domain;

            return (
              <View key={rowKey}>
                {index > 0 ? <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: C.line, marginLeft: 74 }} /> : null}
                <View style={{ paddingHorizontal: 14, paddingVertical: 14, gap: 10 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                    <Pressable
                      testID={`native-account-${provider}-${account.accountId}`}
                      accessibilityRole="button"
                      accessibilityLabel={account.displayName || label}
                      disabled={busyRow}
                      onPress={() => openProvider(provider, account.accountId, account.sessionStoreId)}
                      style={({ pressed }) => ({ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12, opacity: busyRow ? 0.55 : pressed ? 0.72 : 1, minWidth: 0 })}
                    >
                      <PlatformIconTile kind={provider} size={48} status={connected ? 'online' : 'warning'} ringColor={surface} />
                      <View style={{ flex: 1, gap: 3, minWidth: 0 }}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
                          <Text numberOfLines={1} style={{ color: C.text, fontWeight: '700', fontSize: 16, flexShrink: 1, letterSpacing: -0.2 }}>
                            {titleText}
                          </Text>
                          <PlatformTagPill kind={provider} label={label} />
                        </View>
                        <Text numberOfLines={1} style={{ color: C.text2, fontSize: 13 }}>
                          {t('手机独立直连')} · {identityLine}
                        </Text>
                        <Text numberOfLines={1} style={{ color: C.text2, fontSize: 11.5 }}>
                          <Text style={{ color: connected ? emeraldInk : '#d97706', fontWeight: '600' }}>
                            {connected ? t('已连接') : t('需重新授权')}
                          </Text>
                          {` · ${count} ${t(provider === 'cue' ? '个 Cue Agent' : '个原生会话')}${quota ? ` · ${quota}` : ''}`}
                          {binding ? ` · ${binding.name}` : ` · ${t('尚未创建 Bot')}`}
                        </Text>
                        {quotaPercent != null ? (
                          <View testID={`native-quota-bar-${provider}-${account.accountId}`} style={{ height: 3.5, borderRadius: 2, backgroundColor: subtlePillBg, overflow: 'hidden', marginTop: 3 }}>
                            <View style={{ height: 3.5, width: `${Math.max(4, quotaPercent)}%`, borderRadius: 2, backgroundColor: quotaPercent < 15 ? C.red : barColor }} />
                          </View>
                        ) : null}
                      </View>
                    </Pressable>
                    {busyRow ? (
                      <ActivityIndicator color={bluePillInk} />
                    ) : canOpenBot ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={t('打开 Bot')}
                        onPress={() => navigation.navigate('Chat', { threadId: `bot:${bindingId}` })}
                        style={({ pressed }) => ({ paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, backgroundColor: bluePillBg, opacity: pressed ? 0.72 : 1 })}
                      >
                        <Text style={{ color: bluePillInk, fontSize: 12, fontWeight: '600' }}>{t('打开 Bot')}</Text>
                      </Pressable>
                    ) : canCreateBot ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={t('为 {0} 创建 Bot', { '0': account.displayName || label })}
                        onPress={() => void openBot(provider, account)}
                        style={({ pressed }) => ({ paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, backgroundColor: activePillBg, opacity: pressed ? 0.72 : 1 })}
                      >
                        <Text style={{ color: activePillInk, fontSize: 12, fontWeight: '600' }}>{t('为 {0} 创建 Bot', { '0': account.displayName || label })}</Text>
                      </Pressable>
                    ) : null}
                  </View>

                {provider === 'cue' && targets.length > 0 ? (
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingLeft: 60 }}>
                    {targets.map(target => {
                      const activeTarget = binding?.agentId === target.id;
                      const switching = switchingAgentKey === `${bindingId}:${target.id}`;
                      return (
                        <Pressable
                          key={target.id}
                          accessibilityRole="button"
                          disabled={switching || !bindingId}
                          onPress={() => {
                            if (bindingId && !activeTarget) {
                              void switchAccountTarget(bindingId, target.id);
                            } else if (bindingId) {
                              navigation.navigate('Chat', { threadId: `bot:${bindingId}` });
                            }
                          }}
                          style={({ pressed }) => ({
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 5,
                            paddingHorizontal: 9,
                            paddingVertical: 4.5,
                            borderRadius: 999,
                            backgroundColor: activeTarget ? bluePillBg : subtlePillBg,
                            borderWidth: 1,
                            borderColor: activeTarget ? `${bluePillInk}33` : C.line,
                            opacity: pressed ? 0.72 : 1,
                          })}
                        >
                          <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: activeTarget ? '#10b981' : C.text2, opacity: activeTarget ? 1 : 0.4 }} />
                          <Text numberOfLines={1} style={{ color: activeTarget ? bluePillInk : C.text2, fontSize: 11.5, fontWeight: activeTarget ? '600' : '500', maxWidth: 150 }}>
                            {target.name}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                ) : null}

                <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6, paddingLeft: 60 }}>
                  {connected ? (
                    <>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={t('同步 {0}', { '0': account.displayName || label })}
                        disabled={busyRow}
                        onPress={() => void syncOneAccount(provider, account)}
                        style={{ paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, backgroundColor: subtlePillBg }}
                      >
                        <Text style={{ color: C.text2, fontSize: 11.5, fontWeight: '500' }}>
                          {syncingAccountKey === rowKey ? t('正在同步…') : t('立即同步')}
                        </Text>
                      </Pressable>
                      {binding ? (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={t(canOpenBot ? '编辑 Bot 名称与头像' : '重新绑定 Bot 会话')}
                          disabled={savingDraft || (!canCreateBot && canOpenBot)}
                          onPress={() => void openBot(provider, account)}
                          style={{ paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, backgroundColor: subtlePillBg }}
                        >
                          <Text style={{ color: C.text2, fontSize: 11.5, fontWeight: '500' }}>{t('编辑 Bot')}</Text>
                        </Pressable>
                      ) : null}
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={t('授权 / 管理账号')}
                        onPress={() => openProvider(provider, account.accountId, account.sessionStoreId)}
                        style={{ paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, backgroundColor: subtlePillBg }}
                      >
                        <Text style={{ color: C.text2, fontSize: 11.5, fontWeight: '500' }}>{t('授权 / 管理账号')}</Text>
                      </Pressable>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={confirmingSignOut ? t('确认退出授权') : t('退出授权')}
                        disabled={busyRow}
                        onPress={() => void signOutOneAccount(provider, account)}
                        style={{ paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, backgroundColor: confirmingSignOut ? `${C.red}1f` : subtlePillBg }}
                      >
                        <Text style={{ color: confirmingSignOut ? C.red : C.text2, fontSize: 11.5, fontWeight: confirmingSignOut ? '600' : '500' }}>
                          {confirmingSignOut ? t('再次点击确认退出') : t('退出授权')}
                        </Text>
                      </Pressable>
                    </>
                  ) : (
                    <>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={t('重新登录')}
                        onPress={() => openProvider(provider, account.accountId, undefined, false, 'web')}
                        style={{ paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, backgroundColor: '#f59e0b22' }}
                      >
                        <Text style={{ color: '#d97706', fontSize: 11.5, fontWeight: '600' }}>{t('重新登录')}</Text>
                      </Pressable>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={t('导入凭据重新授权')}
                        onPress={() => openProvider(provider, account.accountId, undefined, false, 'import')}
                        style={{ paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, backgroundColor: subtlePillBg }}
                      >
                        <Text style={{ color: C.text2, fontSize: 11.5, fontWeight: '500' }}>{t(provider === 'cue' ? '导入凭据' : '导入 Cookie')}</Text>
                      </Pressable>
                    </>
                  )}
                </View>
                </View>
              </View>
            );
          }) : (
            <Pressable
              accessibilityRole="button"
              onPress={() => openProvider(provider, undefined, undefined, true, 'web')}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 14 }}
            >
              <PlatformIconTile kind={provider} size={46} ringColor={surface} />
              <View style={{ flex: 1, gap: 3 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
                  <Text style={{ color: C.text, fontSize: 15, fontWeight: '600' }}>{t('尚未绑定账号')}</Text>
                  <PlatformTagPill kind={provider} label={label} />
                </View>
                <Text style={{ color: C.text2, fontSize: 12 }}>
                  {provider === 'cue'
                    ? t('支持内置隔离浏览器登录、系统 Safari 登录，或粘贴会话 Cookie / Token 导入。')
                    : t('支持内置隔离浏览器登录，或粘贴含 hatch_sess 的会话 Cookie 导入。')}
                </Text>
              </View>
              <Text style={{ color: C.text2, fontSize: 18 }}>›</Text>
            </Pressable>
          )}
        </View>
      </View>
    );
  };

  return (
    <Page title={t('账号管理')}>
      <ScrollView contentContainerStyle={{ padding: 16, gap: 14 }}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingVertical: 2 }}>
          {filterTabs.map(tab => {
            const active = filter === tab.id;
            return (
              <Pressable
                key={tab.id}
                testID={`account-filter-${tab.id}`}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => setFilter(tab.id)}
                style={({ pressed }) => ({
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 6,
                  paddingHorizontal: 14,
                  paddingVertical: 8,
                  borderRadius: 999,
                  backgroundColor: active ? activePillBg : surface,
                  borderWidth: 1,
                  borderColor: active ? activePillBg : C.line,
                  opacity: pressed ? 0.75 : 1,
                  ...(active ? {} : pillShadow),
                })}
              >
                {tab.icon ? <BrandGlyph kind={tab.icon} size={16} /> : null}
                <Text style={{ color: active ? activePillInk : C.text, fontSize: 13, fontWeight: active ? '700' : '500' }}>{tab.label}</Text>
                <Text style={{ color: active ? activePillInk : C.text2, fontSize: 12, opacity: active ? 0.8 : 0.7 }}>{tab.count}</Text>
              </Pressable>
            );
          })}
        </ScrollView>

        <View
          testID="botark-account-summary"
          style={{
            flexDirection: 'row',
            borderRadius: 16,
            backgroundColor: surface,
            borderWidth: 1,
            borderColor: C.line,
            paddingVertical: 11,
            ...cardShadow,
          }}
        >
          <View style={{ flex: 1, alignItems: 'center', gap: 2 }}>
            <Text style={{ color: emeraldInk, fontSize: 18, fontWeight: '700' }}>{connectedAccountCount}</Text>
            <Text style={{ color: C.text2, fontSize: 11 }}>{t('已连接账号')}</Text>
          </View>
          <View style={{ width: StyleSheet.hairlineWidth, backgroundColor: C.line }} />
          <View style={{ flex: 1, alignItems: 'center', gap: 2 }}>
            <Text style={{ color: C.text, fontSize: 18, fontWeight: '700' }}>{boundNativeCount}</Text>
            <Text style={{ color: C.text2, fontSize: 11 }}>{t('原生 Bot')}</Text>
          </View>
          <View style={{ width: StyleSheet.hairlineWidth, backgroundColor: C.line }} />
          <View style={{ flex: 1, alignItems: 'center', gap: 2 }}>
            <Text style={{ color: C.text, fontSize: 18, fontWeight: '700' }}>{codexProjects.length}</Text>
            <Text style={{ color: C.text2, fontSize: 11 }}>{t('Codex 项目组')}</Text>
          </View>
        </View>

        {connection.status === 'connected' && relayReadyCount > 0 ? (
          <View testID="native-relay-ready-pill" style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 13, paddingVertical: 9, borderRadius: 14, backgroundColor: emeraldBg }}>
            <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: '#10b981' }} />
            <Text style={{ color: emeraldInk, fontSize: 12, fontWeight: '600', flex: 1 }}>
              {t('跨空间桥接已就绪 · {0} 个原生智能体在线可与 Hermes 互通', { '0': String(relayReadyCount) })}
            </Text>
          </View>
        ) : null}

        {accountStatusMessage ? <Text accessibilityRole="alert" style={{ color: '#d97706', fontSize: 12, paddingHorizontal: 4 }}>{accountStatusMessage}</Text> : null}

        {loading && accounts.length === 0 ? (
          <View style={{ alignItems: 'center', padding: 16 }}>
            <ActivityIndicator color={bluePillInk} />
            <Text style={{ color: C.text2, marginTop: 8 }}>{t('正在读取已绑定账号…')}</Text>
          </View>
        ) : null}

        <Text style={{ color: C.text2, fontSize: 13, fontWeight: '600', paddingHorizontal: 4, marginBottom: -6 }}>
          {t('个人智能体')}
        </Text>

        {filter === 'all' || filter === 'cue' ? renderProvider('cue', 'Cue', 'cue.im') : null}
        {filter === 'all' || filter === 'muse' ? renderProvider('muse', 'Muse', 'muse.ai') : null}

        {filter === 'all' || filter === 'codex' ? (
          <View style={{ gap: 8 }}>
            <SectionLabel>{t('Codex 工作区 · Magpie')}</SectionLabel>
            <View style={{ borderRadius: 20, backgroundColor: surface, borderWidth: 1, borderColor: C.line, overflow: 'hidden' }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', padding: 14, gap: 12 }}>
                <PlatformIconTile kind="codex" size={46} status={connection.status === 'connected' ? 'online' : 'offline'} ringColor={surface} />
                <View style={{ flex: 1, gap: 2 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
                    <Text style={{ color: C.text, fontWeight: '700', fontSize: 15.5 }}>{codexBot?.name || t('Codex 监督员')}</Text>
                    <PlatformTagPill kind="codex" label="Codex" />
                  </View>
                  <Text style={{ color: C.text2, fontSize: 12.5 }}>
                    {`${connection.status === 'connected' ? codexState : t('未连接 Hermes')} · ${t('{0} 个项目组', { '0': String(codexProjects.length) })}`}
                  </Text>
                </View>
                {codexBot ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('打开 Codex Bot')}
                    onPress={() => {
                      if (liveCodexScope.current === codexScope && codexScope.active) navigation.navigate('Chat', { threadId: `bot:${codexBot.id}` });
                    }}
                    style={{ paddingHorizontal: 11, paddingVertical: 6.5, borderRadius: 999, backgroundColor: emeraldBg }}
                  >
                    <Text style={{ color: emeraldInk, fontSize: 12, fontWeight: '600' }}>{t('打开 Bot')}</Text>
                  </Pressable>
                ) : null}
              </View>
              {codexStatusError ? <Text accessibilityRole="alert" style={{ color: C.text2, fontSize: 12, paddingHorizontal: 14, paddingBottom: 8 }}>{codexStatusError}</Text> : null}
              {codexError ? <Text accessibilityRole="alert" style={{ color: C.text2, fontSize: 12, paddingHorizontal: 14, paddingBottom: 8 }}>{codexError}</Text> : null}
              {codexProjects.map(project => {
                const expanded = openCodexProjects[project.id] ?? false;
                return (
                  <View key={project.id} style={{ borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line, paddingHorizontal: 14, paddingVertical: 10, gap: 6 }}>
                    <Pressable
                      testID={`codex-account-project:${project.id}`}
                      accessibilityRole="button"
                      accessibilityState={{ expanded }}
                      onPress={() => setOpenCodexProjects(current => ({ ...current, [project.id]: !expanded }))}
                      style={{ minHeight: 36, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}
                    >
                      <Text style={{ color: C.text, fontSize: 13, fontWeight: '600' }}>{`${project.kind === 'project' ? project.name : t(project.name)} · ${project.chats.length}`}</Text>
                      <Text style={{ color: C.text2, fontSize: 13 }}>{expanded ? '⌄' : '›'}</Text>
                    </Pressable>
                    {expanded ? project.chats.map(chat => (
                      <Pressable
                        key={chat.id}
                        accessibilityRole="button"
                        accessibilityLabel={t('打开 Codex 会话：{0}', { '0': chat.title || chat.id })}
                        onPress={() => {
                          if (liveCodexScope.current === codexScope && codexScope.active) navigation.navigate('CodexSupervisor', { threadId: chat.id, connectionUrl: codexScope.url });
                        }}
                        style={{ paddingVertical: 7, paddingHorizontal: 10, borderRadius: 10, backgroundColor: subtlePillBg }}
                      >
                        <Text numberOfLines={1} style={{ color: C.text, fontSize: 12.5 }}>{chat.title || chat.id}</Text>
                        <Text numberOfLines={1} style={{ color: C.text2, fontSize: 10.5 }}>{chat.status?.type === 'active' ? t('正在运行') : t('已有会话')}{chat.summary ? ` · ${chat.summary}` : ''}</Text>
                      </Pressable>
                    )) : null}
                  </View>
                );
              })}
              {codexLoading && !codexSidebar ? <View style={{ alignItems: 'center', padding: 12 }}><ActivityIndicator color={emeraldInk} /><Text style={{ color: C.text2, marginTop: 6 }}>{t('正在读取 Codex 项目和会话…')}</Text></View> : null}
              {!codexLoading && !codexError && codexSidebar && codexSidebar.threads.length === 0 ? <Text style={{ color: C.text2, fontSize: 12, paddingHorizontal: 14, paddingBottom: 12 }}>{t('电脑上暂无可用的 Codex 会话。')}</Text> : null}
              {codexSidebar?.nextCursor ? <PrimaryButton label={t(codexLoading ? '读取中' : '加载更多 Codex 会话')} tone="quiet" disabled={codexLoading || !codexScope.active} onPress={() => void refreshCodexChats(codexSidebar.nextCursor || undefined)} /> : null}
              <View style={{ flexDirection: 'row', gap: 8, paddingHorizontal: 14, paddingBottom: 12, paddingTop: 2 }}>
                <Pressable
                  accessibilityRole="button"
                  disabled={codexLoading || !codexScope.active}
                  onPress={() => { void refreshCodexChats(); void refreshCodexStatus(); }}
                  style={{ paddingHorizontal: 11, paddingVertical: 6, borderRadius: 999, backgroundColor: subtlePillBg, opacity: codexLoading || !codexScope.active ? 0.5 : 1 }}
                >
                  <Text style={{ color: C.text2, fontSize: 12, fontWeight: '500' }}>{t(codexLoading ? '读取中' : '刷新 Codex 项目与会话')}</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => navigation.navigate('CodexSupervisor')}
                  style={{ paddingHorizontal: 11, paddingVertical: 6, borderRadius: 999, backgroundColor: subtlePillBg }}
                >
                  <Text style={{ color: C.text2, fontSize: 12, fontWeight: '500' }}>{t('打开 Codex 工作区')}</Text>
                </Pressable>
              </View>
            </View>
          </View>
        ) : null}

        {draft ? (
          <Card>
            <View style={{ padding: 14, gap: 12 }}>
              <Text style={{ color: C.text, fontSize: 16, fontWeight: '700' }}>{bots.some(row => row.nativeBinding?.provider === draft.provider && row.nativeBinding.accountId === draft.accountId) ? t('编辑 Bot') : t('创建 Bot')}</Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <Bloub shape={draft.shape} color={draft.color} size={44} />
                <TextInput accessibilityLabel={t('Bot 名称')} value={draft.name} onChangeText={name => setDraft(current => current ? { ...current, name } : current)} editable={!savingDraft} placeholder={t('Bot 名称')} placeholderTextColor={C.text2} style={{ flex: 1, color: C.text, borderBottomWidth: 1, borderBottomColor: C.line, paddingVertical: 8 }} />
              </View>
              <TextInput accessibilityLabel={t('部门 / 分组')} value={draft.section} onChangeText={section => setDraft(current => current ? { ...current, section } : current)} editable={!savingDraft} placeholder={t('部门 / 分组')} placeholderTextColor={C.text2} style={{ color: C.text, borderBottomWidth: 1, borderBottomColor: C.line, paddingVertical: 8 }} />
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 9 }}>
                {['#2563eb', '#8b5cf6', '#10b981', '#ef4444', '#f97316', '#ec4899'].map(color => (
                  <Pressable key={color} accessibilityRole="button" accessibilityLabel={color} onPress={() => setDraft(current => current ? { ...current, color } : current)} style={{ width: 30, height: 30, borderRadius: 15, backgroundColor: color, borderWidth: draft.color === color ? 3 : 0, borderColor: C.text }} />
                ))}
              </View>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {SHAPES.map(option => (
                  <Pressable key={option.id} accessibilityRole="button" accessibilityLabel={option.id} onPress={() => setDraft(current => current ? { ...current, shape: option.id } : current)} style={{ padding: 6, borderWidth: draft.shape === option.id ? 1 : 0, borderColor: bluePillInk, borderRadius: 9 }}>
                    <Bloub shape={option.id} color={draft.color} size={28} />
                  </Pressable>
                ))}
              </View>
              {draftError ? <Text accessibilityRole="alert" style={{ color: C.red }}>{draftError}</Text> : null}
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <View style={{ flex: 1 }}><PrimaryButton label={t('取消')} tone="quiet" disabled={savingDraft} onPress={() => { setDraft(null); setDraftError(''); }} /></View>
                <View style={{ flex: 1 }}><PrimaryButton label={savingDraft ? t('正在处理…') : bots.some(row => row.nativeBinding?.provider === draft.provider && row.nativeBinding.accountId === draft.accountId) ? t('保存更改') : t('创建 Bot')} disabled={savingDraft || !draft.name.trim()} onPress={() => void saveBot()} /></View>
              </View>
            </View>
          </Card>
        ) : null}

        {draftError && !draft ? <Hint>{draftError}</Hint> : null}
        <PrimaryButton label={t('刷新账号列表')} tone="quiet" onPress={() => void refresh()} />
        {accounts.length > 0 ? <Hint>{t('账号登录状态由手机本机保存；账号不可用时可进入对应平台重新授权。')}</Hint> : null}
      </ScrollView>
    </Page>
  );
}
