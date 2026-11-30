import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Page } from '../components/Page';
import { Card, Hint, PrimaryButton, SectionLabel } from '../components/UI';
import { Bloub } from '../components/Bloub';
import type { BloubShape } from '../bloubFrames';
import { useStore } from '../store';
import { t, useTranslation } from '../i18n';
import { hasNativeSession, nativeAccountTargets, nativeQuotaLabel, persistNativeBinding, readNativeAccountDirectory, readNativeBindings, updateNativeBotPresentation, type NativeBinding, type NativeProvider } from '../nativeAgents';
import { SHAPES } from '../data';
import type { RootStackParamList } from '../nav';
import { useAppNavigation } from '../nav';
import { useTheme } from '../theme';
import { mergeCodexSidebar, orderCodexSidebar } from '../codexSupervisor';
import type { CodexSidebar, CodexSupervisorStatus } from '../codexSupervisor';

type AccountRow = Awaited<ReturnType<typeof readNativeAccountDirectory>>[number];

export function NativeAccountsScreen({ route }: NativeStackScreenProps<RootStackParamList, 'NativeAccounts'>) {
  useTranslation();
  const navigation = useAppNavigation();
  const { C } = useTheme();
  const { bots, addBot, updateBot, reloadNativeBindings, connection, loadCodexStatus, loadCodexChats } = useStore();
  const focused = useIsFocused();
  const [accounts, setAccounts] = useState<AccountRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [creatingAccountId, setCreatingAccountId] = useState<string | null>(null);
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

  const refresh = useCallback(async () => {
    setLoading(true);
    try { setAccounts(await readNativeAccountDirectory()); }
    finally { setLoading(false); }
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

  const openProvider = (provider: NativeProvider, accountId?: string, storeId?: string, addAccount = false) => navigation.navigate(provider === 'cue' ? 'CueAgents' : 'MuseAgents', { accountId, storeId, addAccount });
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
        id: `native:${provider}:${account.accountId}`, provider, accountId: account.accountId,
        agentId: target?.id || '', sessionId: target?.sessionId,
        name: account.displayName || (provider === 'cue' ? 'Cue' : 'Muse'), accountName: account.displayName,
        quota: account.quota as NativeBinding['quota'],
      };
      setDraft({ provider, accountId: account.accountId, binding, name: current?.name || binding.name || account.displayName, section: current?.section || binding.section || '', shape: current?.shape || binding.avatarShape || 'cercle', color: current?.color || binding.avatarColor || '#8b5cf6' });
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
  const grouped = (provider: NativeProvider) => accounts.filter(account => account.provider === provider);
  const codexBot = bots.find(bot => bot.capabilities?.includes('codex-supervisor'));
  const codexProjects = codexSidebar ? orderCodexSidebar(codexSidebar) : [];
  const codexState = codexStatus?.enabled ? t('正在监督') : codexStatus?.state === 'paused' ? t('已暂停') : codexStatus ? t('尚未开始') : codexStatusError ? t('暂无数据') : t('读取中');
  const renderProvider = (provider: NativeProvider, label: string) => {
    const rows = grouped(provider);
    return <View key={provider} style={{ gap: 8 }}>
      <SectionLabel>{label}</SectionLabel>
      <Card>
        {rows.length ? rows.map((account, index) => {
          const count = provider === 'cue' ? account.agents?.length || 0 : account.sessions?.length || 0;
          const quota = nativeQuotaLabel(account.quota as any);
          const bot = account.botId ? bots.find(row => row.id === account.botId) : undefined;
          const binding = bot?.nativeBinding || account.botBinding;
          const bindingId = bot?.id || binding?.id;
          const canOpenBot = Boolean(binding && bindingId && hasNativeSession(binding));
          const canCreateBot = nativeAccountTargets(provider, account).length > 0 || provider === 'muse' && Boolean(account.sessionStoreId);
          return <View key={`${provider}:${account.accountId}`} style={{ borderTopWidth: index > 0 ? 1 : 0, borderTopColor: C.line }}>
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <Pressable testID={`native-account-${provider}-${account.accountId}`} accessibilityRole="button" accessibilityLabel={account.displayName || label} disabled={creatingAccountId === `${provider}:${account.accountId}`} onPress={() => openProvider(provider, account.accountId, account.sessionStoreId)} style={{ flex: 1, flexDirection: 'row', alignItems: 'center', padding: 12, gap: 10, opacity: creatingAccountId === `${provider}:${account.accountId}` ? 0.5 : 1 }}>
                {binding ? <Bloub shape={binding.avatarShape || 'cercle'} color={binding.avatarColor || '#8b5cf6'} size={32} /> : null}
                <View style={{ flex: 1 }}><Text style={{ color: C.text, fontWeight: '600' }}>{account.displayName || label}</Text><Text style={{ color: C.text2, fontSize: 12 }}>{`${count} ${t(provider === 'cue' ? '个 Cue Agent' : '个原生会话')}${quota ? ` · ${quota}` : ''}`}</Text></View>
                <Text style={{ color: C.text2, fontSize: 12 }}>{creatingAccountId === `${provider}:${account.accountId}` ? <ActivityIndicator color={C.green} /> : binding?.name || t('{0} 个 Bot', { '0': String(account.botCount) })}</Text>
              </Pressable>
          {canOpenBot ? <Pressable accessibilityRole="button" accessibilityLabel={t('打开 Bot')} onPress={() => navigation.navigate('Chat', { threadId: `bot:${bindingId}` })} style={{ padding: 8, marginRight: 8 }}>
                <Bloub shape={bot?.shape || binding!.avatarShape || 'cercle'} color={bot?.color || binding!.avatarColor || '#8b5cf6'} size={28} />
              </Pressable> : !binding ? <Pressable accessibilityRole="button" accessibilityLabel={t('为 {0} 创建 Bot', { '0': account.displayName || label })} disabled={creatingAccountId === `${provider}:${account.accountId}` || !canCreateBot} onPress={() => void openBot(provider, account)} style={{ padding: 8, marginRight: 8, opacity: creatingAccountId === `${provider}:${account.accountId}` || !canCreateBot ? 0.5 : 1 }}>
                {creatingAccountId === `${provider}:${account.accountId}` ? <ActivityIndicator color={C.green} /> : <Bloub shape="cercle" color={canCreateBot ? '#8b5cf6' : C.text2} size={28} />}
              </Pressable> : null}
          </View>
            <View style={{ paddingHorizontal: 8, paddingBottom: 8, gap: 6 }}>{binding ? <PrimaryButton label={t(canOpenBot ? '编辑 Bot 名称与头像' : '重新绑定 Bot 会话')} tone="quiet" disabled={savingDraft || (!canCreateBot && canOpenBot)} onPress={() => void openBot(provider, account)} /> : canCreateBot ? <PrimaryButton label={t('为 {0} 创建 Bot', { '0': account.displayName || label })} tone="quiet" onPress={() => void openBot(provider, account)} /> : null}<PrimaryButton label={t('授权 / 管理账号')} tone="quiet" onPress={() => openProvider(provider, account.accountId, account.sessionStoreId)} /></View>
          </View>;
        }) : <View style={{ padding: 12 }}><Text style={{ color: C.text2 }}>{t('尚未绑定账号')}</Text></View>}
      </Card>
      <PrimaryButton label={t(rows.length ? '添加 {0} 账号' : '登录 {0} 账号', { '0': label })} tone="quiet" onPress={() => openProvider(provider, undefined, undefined, true)} />
    </View>;
  };

  return <Page title={t('账号与智能体')}><ScrollView contentContainerStyle={{ padding: 16, gap: 12 }}>
    <Hint>{t('统一管理外部智能体账号和 Codex 工作区；每个 Cue / Muse 账号对应一个 Bot，可加入普通群组协作。')}</Hint>
    <View style={{ gap: 8 }}>
      <SectionLabel>{t('Codex 工作区 · Magpie')}</SectionLabel>
      <Hint>{t('通过你电脑上已登录的 Codex / Magpie 会话读取项目、查看对话并发送消息；不会另开 Codex 进程或替换 Magpie 的模型与登录。')}</Hint>
      <Card>
        <View style={{ flexDirection: 'row', alignItems: 'center', padding: 12, gap: 10 }}>
          {codexBot ? <Bloub shape={codexBot.shape} color={codexBot.color} size={34} /> : <Bloub shape="cercle" color="#2563eb" size={34} />}
          <View style={{ flex: 1 }}>
            <Text style={{ color: C.text, fontWeight: '600' }}>{codexBot?.name || t('Codex 监督员')}</Text>
            <Text style={{ color: C.text2, fontSize: 12 }}>{`${connection.status === 'connected' ? codexState : t('未连接 Hermes')} · ${t('{0} 个项目组', { '0': String(codexProjects.length) })}`}</Text>
          </View>
          {codexBot ? <Pressable accessibilityRole="button" accessibilityLabel={t('打开 Codex Bot')} onPress={() => {
            if (liveCodexScope.current === codexScope && codexScope.active) navigation.navigate('Chat', { threadId: `bot:${codexBot.id}` });
          }} style={{ padding: 8 }}><Text style={{ color: C.green, fontSize: 12 }}>{t('打开 Bot')}</Text></Pressable> : null}
        </View>
        {codexStatusError ? <Text accessibilityRole="alert" style={{ color: C.text2, fontSize: 12, paddingHorizontal: 12, paddingBottom: 8 }}>{codexStatusError}</Text> : null}
        {codexError ? <Text accessibilityRole="alert" style={{ color: C.text2, fontSize: 12, paddingHorizontal: 12, paddingBottom: 8 }}>{codexError}</Text> : null}
        {codexProjects.map(project => {
          const expanded = openCodexProjects[project.id] ?? false;
          return <View key={project.id} style={{ borderTopWidth: 1, borderTopColor: C.line, padding: 10, gap: 6 }}>
            <Pressable testID={`codex-account-project:${project.id}`} accessibilityRole="button" accessibilityState={{ expanded }}
              onPress={() => setOpenCodexProjects(current => ({ ...current, [project.id]: !expanded }))}
              style={{ minHeight: 40, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <Text style={{ color: C.text, fontSize: 12, fontWeight: '600' }}>{`${project.kind === 'project' ? project.name : t(project.name)} · ${project.chats.length}`}</Text>
              <Text style={{ color: C.text2, fontSize: 12 }}>{expanded ? '⌄' : '›'}</Text>
            </Pressable>
            {expanded ? project.chats.map(chat => <Pressable key={chat.id} accessibilityRole="button" accessibilityLabel={t('打开 Codex 会话：{0}', { '0': chat.title || chat.id })}
              onPress={() => {
                if (liveCodexScope.current === codexScope && codexScope.active) navigation.navigate('CodexSupervisor', { threadId: chat.id, connectionUrl: codexScope.url });
              }} style={{ paddingVertical: 6, paddingHorizontal: 8, borderRadius: 8, backgroundColor: C.card }}>
              <Text numberOfLines={1} style={{ color: C.text, fontSize: 12 }}>{chat.title || chat.id}</Text>
              <Text numberOfLines={1} style={{ color: C.text2, fontSize: 10 }}>{chat.status?.type === 'active' ? t('正在运行') : t('已有会话')}{chat.summary ? ` · ${chat.summary}` : ''}</Text>
            </Pressable>) : null}
          </View>;
        })}
        {codexLoading && !codexSidebar ? <View style={{ alignItems: 'center', padding: 12 }}><ActivityIndicator color={C.green} /><Text style={{ color: C.text2, marginTop: 6 }}>{t('正在读取 Codex 项目和会话…')}</Text></View> : null}
        {!codexLoading && !codexError && codexSidebar && codexSidebar.threads.length === 0 ? <Text style={{ color: C.text2, fontSize: 12, padding: 12 }}>{t('电脑上暂无可用的 Codex 会话。')}</Text> : null}
        {codexSidebar?.nextCursor ? <PrimaryButton label={t(codexLoading ? '读取中' : '加载更多 Codex 会话')} tone="quiet" disabled={codexLoading || !codexScope.active} onPress={() => void refreshCodexChats(codexSidebar.nextCursor || undefined)} /> : null}
        <View style={{ paddingHorizontal: 8, paddingBottom: 8, gap: 6 }}>
          <PrimaryButton label={t(codexLoading ? '读取中' : '刷新 Codex 项目与会话')} tone="quiet" disabled={codexLoading || !codexScope.active} onPress={() => { void refreshCodexChats(); void refreshCodexStatus(); }} />
          <PrimaryButton label={t('打开 Codex 工作区')} tone="quiet" onPress={() => navigation.navigate('CodexSupervisor')} />
        </View>
      </Card>
    </View>
    <SectionLabel>{t('Cue / Muse 账号')}</SectionLabel>
    {loading && accounts.length === 0 ? <View style={{ alignItems: 'center', padding: 20 }}><ActivityIndicator color={C.green} /><Text style={{ color: C.text2, marginTop: 8 }}>{t('正在读取已绑定账号…')}</Text></View> : null}
    {renderProvider('cue', 'Cue')}
    {renderProvider('muse', 'Muse')}
      {draft ? <Card><View style={{ padding: 14, gap: 12 }}>
      <Text style={{ color: C.text, fontSize: 16, fontWeight: '700' }}>{bots.some(row => row.nativeBinding?.provider === draft.provider && row.nativeBinding.accountId === draft.accountId) ? t('编辑 Bot') : t('创建 Bot')}</Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}><Bloub shape={draft.shape} color={draft.color} size={44} /><TextInput accessibilityLabel={t('Bot 名称')} value={draft.name} onChangeText={name => setDraft(current => current ? { ...current, name } : current)} editable={!savingDraft} placeholder={t('Bot 名称')} placeholderTextColor={C.text2} style={{ flex: 1, color: C.text, borderBottomWidth: 1, borderBottomColor: C.line, paddingVertical: 8 }} /></View>
      <TextInput accessibilityLabel={t('部门 / 分组')} value={draft.section} onChangeText={section => setDraft(current => current ? { ...current, section } : current)} editable={!savingDraft} placeholder={t('部门 / 分组')} placeholderTextColor={C.text2} style={{ color: C.text, borderBottomWidth: 1, borderBottomColor: C.line, paddingVertical: 8 }} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 9 }}>{['#8b5cf6', '#4f9d8f', '#ef4444', '#f97316', '#2563eb', '#ec4899'].map(color => <Pressable key={color} accessibilityRole="button" accessibilityLabel={color} onPress={() => setDraft(current => current ? { ...current, color } : current)} style={{ width: 30, height: 30, borderRadius: 15, backgroundColor: color, borderWidth: draft.color === color ? 3 : 0, borderColor: C.text }} />)}</View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{SHAPES.map(option => <Pressable key={option.id} accessibilityRole="button" accessibilityLabel={option.id} onPress={() => setDraft(current => current ? { ...current, shape: option.id } : current)} style={{ padding: 6, borderWidth: draft.shape === option.id ? 1 : 0, borderColor: C.green, borderRadius: 9 }}><Bloub shape={option.id} color={draft.color} size={28} /></Pressable>)}</View>
      {draftError ? <Text accessibilityRole="alert" style={{ color: C.red }}>{draftError}</Text> : null}
      <View style={{ flexDirection: 'row', gap: 8 }}><View style={{ flex: 1 }}><PrimaryButton label={t('取消')} tone="quiet" disabled={savingDraft} onPress={() => { setDraft(null); setDraftError(''); }} /></View><View style={{ flex: 1 }}><PrimaryButton label={savingDraft ? t('正在处理…') : bots.some(row => row.nativeBinding?.provider === draft.provider && row.nativeBinding.accountId === draft.accountId) ? t('保存更改') : t('创建 Bot')} disabled={savingDraft || !draft.name.trim()} onPress={() => void saveBot()} /></View></View>
    </View></Card> : null}
    {draftError && !draft ? <Hint>{draftError}</Hint> : null}
    <PrimaryButton label={t('刷新账号列表')} tone="quiet" onPress={() => void refresh()} />
    {accounts.length > 0 ? <Hint>{t('账号登录状态由手机本机保存；账号不可用时可进入对应平台重新授权。')}</Hint> : null}
  </ScrollView></Page>;
}