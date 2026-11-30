import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AppState, Keyboard, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { Page } from '../components/Page';
import { Hint, PrimaryButton } from '../components/UI';
import { Toggle } from '../components/Toggle';
import { ServerModelPicker } from '../components/ServerModelPicker';
import { mergeCodexSidebar, modelOutput, orderCodexSidebar } from '../codexSupervisor';
import type { CodexChat, CodexChatMessage, CodexSidebar, CodexSupervisorStatus } from '../codexSupervisor';
import type { ModelRef } from '../modelSelection';
import { localeTag, t, useTranslation } from '../i18n';
import { useAppNavigation } from '../nav';
import { useStore } from '../store';
import { themedStyles } from '../theme';

const STATES: Record<string, string> = {
  stopped: '尚未开始', paused: '已暂停', watching: '正在监督', backoff: '等待自动重试',
  attention: '需要处理', deliveryUnknown: '正在确认消息送达', awaitingCodex: '已发送，等待 Codex',
  disconnected: '电脑连接中断', completed: '目标已完成',
};
const REVIEW_STATES: Record<string, string> = { off: '已关闭', pending: '等待分析', running: '正在分析', ready: '分析已更新', unavailable: '分析暂不可用' };
const time = (value?: number) => value ? new Date(value).toLocaleString(localeTag()) : t('暂无数据');
const chatPage = (value: CodexSidebar | CodexChat[]): CodexSidebar => Array.isArray(value)
  ? { threads: value, sections: [], projects: [] }
  : value;

export function CodexSupervisorScreen({ route }: import('@react-navigation/native-stack').NativeStackScreenProps<import('../nav').RootStackParamList, 'CodexSupervisor'>) {
  useTranslation();
  const { styles, C, scheme } = useStyles();
  const navigation = useAppNavigation();
  const { connection, bots, modelPicks, loadCodexStatus, loadCodexChats, loadCodexMessages, sendCodexMessage, startCodexWatch, pauseCodexWatch } = useStore();
  const [status, setStatus] = useState<CodexSupervisorStatus | null>(null);
  const [recentChats, setRecentChats] = useState<CodexSidebar | null>(null);
  const [olderChats, setOlderChats] = useState<CodexSidebar | null>(null);
  const sidebar = recentChats && olderChats ? mergeCodexSidebar(recentChats, olderChats, true) : recentChats;
  const chats = sidebar?.threads || [];
  const [threadId, setThreadId] = useState(route?.params?.threadId || '');
  const [goal, setGoal] = useState('');
  const supervisor = bots.find(bot => bot.capabilities?.includes('codex-supervisor'));
  const profile = supervisor?.id || '';
  const [reviewEnabled, setReviewEnabled] = useState(true);
  const [pickOverride, setPick] = useState<ModelRef | null | undefined>(undefined);
  const pick = pickOverride === undefined ? modelPicks[profile] || null : pickOverride;
  const [modelOpen, setModelOpen] = useState(false);
  const [error, setError] = useState('');
  const [chatsError, setChatsError] = useState('');
  const [chatsLoaded, setChatsLoaded] = useState(false);
  const chatCursor = sidebar?.nextCursor;
  const [loadingOlderChats, setLoadingOlderChats] = useState(false);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [messages, setMessages] = useState<CodexChatMessage[]>([]);
  const [messagesLoadedFor, setMessagesLoadedFor] = useState('');
  const [messageInput, setMessageInput] = useState('');
  const [messageBusy, setMessageBusy] = useState(false);
  const [messageError, setMessageError] = useState('');
  const [sendError, setSendError] = useState('');
  const [conversationOpen, setConversationOpen] = useState(Boolean(route?.params?.threadId));
  const [openProjects, setOpenProjects] = useState<Record<string, boolean>>({});
  const [expandedChats, setExpandedChats] = useState<Record<string, boolean>>({});
  const initialized = useRef(false);
  const edited = useRef(false);
  const mounted = useRef(true);
  const statusPending = useRef<symbol | null>(null);
  const chatsPending = useRef<symbol | null>(null);
  const acting = useRef(false);
  const generation = useRef(0);
  const chatListGeneration = useRef(0);
  const connectionScope = useRef(connection.url);
  const requestedThreadConnection = useRef(route?.params?.connectionUrl || '');
  const messageThreadConnection = useRef(connection.url);
  const messageScope = useRef<symbol | null>(null);
  const messagePending = useRef<symbol | null>(null);
  const sendLocked = useRef<symbol | null>(null);
  const focused = useIsFocused();
  const [appActive, setAppActive] = useState(AppState.currentState === 'active');
  const connected = connection.status === 'connected';
  const requestedThreadId = route?.params?.connectionUrl && route.params.connectionUrl !== connection.url ? '' : route?.params?.threadId || '';
  // Keep older bridge test doubles and older companion builds usable while the
  // new chat endpoints roll out.
  const readCodexMessages = useCallback((id: string) => typeof loadCodexMessages === 'function'
    ? loadCodexMessages(id)
    : Promise.resolve({ messages: [] as CodexChatMessage[], status: 'unknown', turnStatus: null }), [loadCodexMessages]);
  const writeCodexMessage = useCallback((id: string, prompt: string) => typeof sendCodexMessage === 'function'
    ? sendCodexMessage(id, prompt)
    : Promise.reject(new Error(t('无法发送到 Codex。'))), [sendCodexMessage]);
  const saved = status?.spec;
  const unchanged = status?.enabled && saved?.threadId === threadId && saved.goal === goal.trim() &&
    saved.profile === profile && saved.reviewEnabled === reviewEnabled &&
    (saved.model || '') === (pick?.model || '') && (saved.provider || '') === (pick?.provider || '');

  useEffect(() => { mounted.current = true; return () => { mounted.current = false; generation.current++; }; }, []);
  useEffect(() => {
    if (requestedThreadConnection.current === (route?.params?.connectionUrl || '')) return;
    requestedThreadConnection.current = route?.params?.connectionUrl || '';
    if (route?.params?.connectionUrl && route.params.connectionUrl !== connection.url) return;
    if (!requestedThreadId) return;
    messageThreadConnection.current = connection.url;
    edited.current = true;
    setThreadId(requestedThreadId);
    setConversationOpen(true);
    setMessages([]); setMessagesLoadedFor(''); setMessageError(''); setSendError(''); setMessageInput(''); setMessageBusy(false);
  }, [connection.url, requestedThreadId, route?.params?.connectionUrl]);
  useEffect(() => {
    const listener = AppState.addEventListener('change', state => setAppActive(state === 'active'));
    return () => listener.remove();
  }, []);

  const refresh = useCallback(async () => {
    if (!connected || busy || acting.current) return;
    const version = generation.current;
    const current = () => mounted.current && version === generation.current;
    const reads: Promise<void>[] = [];
    // Each endpoint has its own lock: a slow companion/status read must not
    // hide healthy chat results, and a slow list must not block pause/status.
    if (!statusPending.current) {
      const request = Symbol(); statusPending.current = request;
      reads.push((async () => {
        try {
          const value = await loadCodexStatus();
          if (!current()) return;
          setStatus(value); setError('');
            if (!initialized.current) {
            initialized.current = true;
            if (value.spec && !edited.current && !requestedThreadId) {
              setThreadId(value.spec.threadId); setGoal(value.spec.goal);
              setConversationOpen(true);
              setReviewEnabled(value.spec.reviewEnabled);
              if (value.spec.profile === profile) {
                setPick(value.spec.model ? { model: value.spec.model, provider: value.spec.provider || '' } : null);
              }
            }
          }
        } catch (e) {
          if (current()) setError(e instanceof Error ? e.message : t('无法读取监督状态。'));
        } finally {
          if (statusPending.current === request) statusPending.current = null;
        }
      })());
    }
    if (!chatsPending.current) {
      const request = Symbol(); chatsPending.current = request; setLoading(true);
      const listVersion = ++chatListGeneration.current;
      reads.push((async () => {
        try {
          const rows = await loadCodexChats();
          if (current() && listVersion === chatListGeneration.current) {
            setRecentChats(chatPage(rows)); setChatsError(''); setChatsLoaded(true);
          }
        } catch (e) {
          if (current()) setChatsError(e instanceof Error ? e.message : t('无法读取 Codex 会话。'));
        } finally {
          if (chatsPending.current === request) {
            chatsPending.current = null;
            if (current() && listVersion === chatListGeneration.current) setLoading(false);
          }
        }
      })());
    }
    await Promise.all(reads);
  }, [busy, connected, connection.url, loadCodexChats, loadCodexStatus, profile, requestedThreadId]);

  useEffect(() => {
    if (connectionScope.current === connection.url) return;
    connectionScope.current = connection.url;
    messageThreadConnection.current = '';
    navigation.setParams({ threadId: undefined });
    generation.current++; chatListGeneration.current++; initialized.current = false; edited.current = false;
    statusPending.current = null; chatsPending.current = null; setLoading(false);
    setLoadingOlderChats(false);
    setStatus(null); setRecentChats(null); setOlderChats(null); setThreadId(requestedThreadId); setGoal(''); setConversationOpen(Boolean(requestedThreadId));
    setChatsError(''); setChatsLoaded(false); setPick(undefined);
  }, [connection.url, navigation]);
  useEffect(() => {
    if (!connected) {
      generation.current++; chatListGeneration.current++; statusPending.current = null; chatsPending.current = null; setLoading(false); setLoadingOlderChats(false);
    }
  }, [connected]);
  useEffect(() => {
    if (!connected || !focused || !appActive) return;
    void refresh();
    const timer = setInterval(() => { void refresh(); }, 10000);
    return () => clearInterval(timer);
  }, [appActive, connected, focused, refresh]);

  useEffect(() => {
    messageScope.current = Symbol();
    messagePending.current = null;
    sendLocked.current = null;
    setMessages([]); setMessagesLoadedFor(''); setMessageError(''); setSendError(''); setMessageInput(''); setMessageBusy(false);
    return () => { messageScope.current = null; };
  }, [connected, connection.url]);

  useLayoutEffect(() => {
    const nextThread = threadId;
    const scope = messageScope.current = Symbol();
    messagePending.current = null;
    sendLocked.current = null;
    setMessages([]); setMessagesLoadedFor(''); setMessageError(''); setSendError(''); setMessageInput(''); setMessageBusy(false);
    return () => { if (messageScope.current === scope) messageScope.current = null; };
  }, [threadId]);

  const refreshCodexMessages = useCallback(async (replace = false) => {
    const scope = messageScope.current;
    if (!threadId || messageThreadConnection.current !== connection.url || !scope || (!replace && messagePending.current)) return;
    const request = Symbol();
    messagePending.current = request;
    const selectedThread = threadId;
    const current = () => messageScope.current === scope && threadId === selectedThread && messagePending.current === request;
    try {
      const value = await readCodexMessages(selectedThread);
      if (current()) { setMessages(value.messages || []); setMessagesLoadedFor(selectedThread); setMessageError(''); }
    } catch (error) {
      if (current()) setMessageError(error instanceof Error ? error.message : t('无法读取会话内容。'));
    } finally {
      if (current()) messagePending.current = null;
    }
  }, [connection.url, readCodexMessages, threadId]);

  useEffect(() => {
    if (!connected || !focused || !appActive || !threadId || !conversationOpen || messageThreadConnection.current !== connection.url) return;
    void refreshCodexMessages();
    const timer = setInterval(() => { void refreshCodexMessages(); }, 10000);
    return () => clearInterval(timer);
  }, [appActive, connected, connection.url, conversationOpen, focused, refreshCodexMessages, threadId]);

  async function act(pause: boolean) {
    if (acting.current || (!pause && (unchanged || !profile))) return;
    acting.current = true;
    const version = ++generation.current;
    statusPending.current = null; chatsPending.current = null; setLoading(false); setLoadingOlderChats(false);
    setBusy(true); setError('');
    try {
      const value = pause ? await pauseCodexWatch() : await startCodexWatch({ threadId, hostId: 'local', goal: goal.trim(), profile,
        model: pick?.model || '', provider: pick?.provider || '', reviewEnabled });
      if (mounted.current && version === generation.current) setStatus(value);
    } catch (e) {
      if (mounted.current && version === generation.current) setError(e instanceof Error ? e.message : t('无法更新监督任务。'));
    } finally { acting.current = false; if (mounted.current) setBusy(false); }
  }

  if (!connected) return <Page title={t('Codex 监督')}><View style={styles.body}>
    <Hint>{t('连接 Hermes 后，选择电脑上正在使用的 Codex 会话。')}</Hint>
    <PrimaryButton label={t('连接服务器')} onPress={() => navigation.navigate('Connection')} />
  </View></Page>;

  if (modelOpen) return <Page title={t('监督模型')} right={<Pressable accessibilityRole="button" onPress={() => setModelOpen(false)} style={styles.refresh}>
    <Text style={styles.link}>{t('完成')}</Text></Pressable>}>
    <ServerModelPicker botId={profile} draftPick={pick} onDraftPick={value => { edited.current = true; setPick(value); }} onPicked={() => setModelOpen(false)} />
  </Page>;

  const projects = sidebar ? orderCodexSidebar(sidebar) : [];
  const selectedChat = chats.find(chat => chat.id === threadId) || status?.spec?.threadId === threadId || requestedThreadId === threadId
    ? chats.find(chat => chat.id === threadId) || { id: threadId, title: threadId }
    : undefined;
  const selectedProject = selectedChat && projects.find(project => project.chats.some(chat => chat.id === selectedChat.id));
  const projectOpen = (name: string, index: number) => openProjects[name] ?? (selectedProject ? name === selectedProject.id : index === 0);
  const companionMissing = Boolean(chatsError && chatsError.toLowerCase().includes('companion'));

  async function loadOlderChats() {
    if (!chatCursor || loadingOlderChats || chatsPending.current || !connected) return;
    const cursor = chatCursor;
    const version = generation.current;
    const listVersion = chatListGeneration.current;
    const request = Symbol();
    chatsPending.current = request;
    setLoadingOlderChats(true); setChatsError('');
    try {
      const page = await loadCodexChats(cursor);
      if (!mounted.current || version !== generation.current || listVersion !== chatListGeneration.current) return;
      setOlderChats(current => mergeCodexSidebar(current, chatPage(page), true));
    } catch (e) {
      if (mounted.current && version === generation.current && listVersion === chatListGeneration.current)
        setChatsError(e instanceof Error ? e.message : t('无法读取 Codex 会话。'));
    } finally {
      if (chatsPending.current === request) chatsPending.current = null;
      if (mounted.current && version === generation.current) setLoadingOlderChats(false);
    }
  }

  function renderChat(chat: CodexChat) {
    const output = chat.id === messagesLoadedFor ? messages.filter(message => message.role === 'assistant') : modelOutput(chat);
    const finals = output.filter(message => message.phase !== 'progress');
    const expanded = Boolean(expandedChats[chat.id]);
    const shown = expanded ? output : (finals.length ? finals : output).slice(-2);
    const hidden = output.length - shown.length;
    const long = shown.some(message => message.content.length > 360 || message.content.split('\n').length > 8);
    const selected = threadId === chat.id;
    return <View key={chat.id} style={[styles.choice, selected && styles.selected]}>
      <Pressable accessibilityRole="radio" accessibilityState={{ selected }} aria-checked={selected} disabled={busy}
        onPress={() => { messageThreadConnection.current = connection.url; edited.current = true; setThreadId(chat.id); setConversationOpen(false); }} style={styles.choiceHead}>
        <Text style={styles.choiceTitle} numberOfLines={2}>{chat.title || chat.id}</Text>
        <Text style={styles.caption}>{chat.status?.type === 'active' ? t('正在运行') : t('已有会话')}{selected ? ` · ${t('已选择')}` : ''}</Text>
      </Pressable>
      {shown.length ? <View style={styles.messagePreview}>
        {shown.map((message, index) => <Text key={`${chat.id}:${index}`} selectable numberOfLines={expanded ? undefined : 8}
          style={[styles.output, message.phase === 'progress' && styles.progress]}>{message.content}</Text>)}
      </View> : null}
      {expanded || hidden > 0 || long ? <Pressable accessibilityRole="button" hitSlop={8}
        onPress={() => setExpandedChats(value => ({ ...value, [chat.id]: !expanded }))}>
        <Text style={styles.more}>{expanded ? t('收起') : hidden > 0 ? t('展开全部输出（{0}）', { 0: output.length }) : t('展开全文')}</Text>
      </Pressable> : null}
    </View>;
  }

  async function sendMessage() {
    const prompt = messageInput.trim();
    const scope = messageScope.current;
    if (!threadId || messageThreadConnection.current !== connection.url || !scope || !prompt || sendLocked.current) return;
    const request = Symbol();
    const current = () => messageScope.current === scope && sendLocked.current === request;
    sendLocked.current = request;
    Keyboard.dismiss();
    setMessageBusy(true); setSendError('');
    try {
      const result = await writeCodexMessage(threadId, prompt);
      if (!current()) return;
      if (result.status === 'ambiguous') {
        await refreshCodexMessages(true);
        if (current()) setSendError(t('消息可能已经送达，请刷新确认，不要重复发送。'));
        return;
      }
      setMessageInput('');
      await refreshCodexMessages(true);
    } catch (e) {
      if (current()) setSendError(e instanceof Error ? e.message : t('无法发送到 Codex。'));
    } finally {
      if (current()) { sendLocked.current = null; setMessageBusy(false); }
    }
  }

  return <Page title={t('Codex 监督')} right={<Pressable accessibilityRole="button" accessibilityLabel={t('刷新监督状态')}
    disabled={loading || busy} onPress={() => void refresh()} style={styles.refresh}><Text style={styles.link}>{t('刷新')}</Text></Pressable>}>
    <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
      <Text style={styles.heading}>{t('让工作持续进行')}</Text>
      <Text style={styles.caption}>{t('临时 429 或连接错误会自动等待并续做；监督任务在电脑上运行，关闭手机也会继续。')}</Text>
      {error ? <Text style={styles.error} accessibilityRole="alert">{error}</Text> : null}
      {!status && !error ? <Hint>{t('读取中')}</Hint> : null}
      {status ? <View style={styles.card}>
        <View style={styles.between}><Text style={styles.cardTitle}>{t(STATES[status.state] || '正在监督')}</Text>
          <View style={[styles.dot, { backgroundColor: status.enabled ? C.green : C.text2 }]} /></View>
        <Text style={styles.caption}>{status.observed?.title || t('尚未选择会话')}</Text>
        <Text style={styles.caption}>{t('自动续做次数：{0}', { 0: status.attempts || 0 })}</Text>
        {status.outbox?.status === 'planned' ? <Text style={styles.caption}>{t('下次重试：{0}', { 0: time(status.outbox.dueAt) })}</Text> : null}
        {status.state === 'deliveryUnknown' ? <Text style={styles.caption}>{t('发送回执丢失，正在核对原会话中的消息，避免重复续做。')}</Text> : null}
        {status.state === 'attention' ? <Text style={styles.caption}>{t('请检查 Codex 的授权、额度、人工审批或手动停止状态。')}</Text> : null}
        {status.connectionError ? <Text style={styles.error}>{status.connectionError}</Text> : null}
        {status.enabled ? <PrimaryButton label={t('暂停监督')} tone="quiet" disabled={busy} onPress={() => void act(true)} /> : null}
      </View> : null}

      <Text style={styles.label}>{t('监督哪个 Codex 会话')}</Text>
      {chatsError ? <Text accessibilityRole="alert" style={styles.error}>{chatsError}</Text> : null}
      {companionMissing && !sidebar ? <View style={styles.card}>
        <Text style={styles.cardTitle}>{t('需要 Codex companion')}</Text>
        <Text style={styles.copy}>{t('在运行 Codex 的 Windows 电脑上启动 companion，并保持 SSH 反向隧道连接到服务器。')}</Text>
        <Text selectable style={styles.code}>{'companion\\windows.ps1 -Action Start'}</Text>
      </View> : projects.length ? projects.map((project, index) => {
        const open = projectOpen(project.id, index);
        return <View key={project.id} style={styles.project}>
          <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }}
            onPress={() => setOpenProjects(value => ({ ...value, [project.id]: !open }))} style={styles.projectHead}>
            <Text style={styles.projectName} numberOfLines={1}>{project.kind === 'project' ? project.name : t(project.name)}</Text>
            <Text style={styles.caption}>{project.chats.length}</Text>
            <Text style={styles.chevron}>{open ? '⌄' : '›'}</Text>
          </Pressable>
          {open ? <View style={styles.list}>{project.chats.map(renderChat)}</View> : null}
        </View>;
      }) : !chatsError ? <Text style={styles.caption}>{loading || !chatsLoaded ? t('读取中') : t('电脑上暂无可用的 Codex 会话。')}</Text> : null}
      {sidebar?.historyUnavailable ? <Text style={styles.error}>{t('历史会话暂未读取，请刷新重试。')}</Text> : null}
      {chatCursor ? <Pressable accessibilityRole="button" disabled={loading || loadingOlderChats || busy} onPress={() => void loadOlderChats()} style={styles.openChatButton}>
        <Text style={styles.openChatText}>{t(loadingOlderChats ? '读取中' : '加载更多会话')}</Text>
      </Pressable> : null}
      {selectedChat && !conversationOpen ? <Pressable accessibilityRole="button" onPress={() => setConversationOpen(true)} style={styles.openChatButton}>
        <Text style={styles.openChatText}>{t('查看并控制这个 Codex 会话')}</Text>
      </Pressable> : null}
      {selectedChat && conversationOpen ? <View style={styles.chatCard}>
        <View style={styles.between}><Text style={styles.cardTitle}>{selectedChat.title || selectedChat.id}</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}><Text style={styles.caption}>{selectedChat.isUnread ? t('有新内容') : selectedChat.status?.type === 'active' ? t('正在运行') : ''}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel={t('刷新 Codex 会话内容')} onPress={() => void refreshCodexMessages()} style={styles.refresh}><Text style={styles.link}>{t('刷新')}</Text></Pressable></View></View>
        {messagesLoadedFor === selectedChat.id && messages.length ? messages.map((message, index) => <View key={`${selectedChat.id}:${index}`} style={[styles.chatBubble, message.role === 'user' && styles.userBubble]}>
          <Text selectable style={styles.chatText}>{message.content}</Text></View>) : <Text style={styles.caption}>{messagesLoadedFor === selectedChat.id ? t('此会话暂无消息') : t('读取会话内容中')}</Text>}
        {messageError ? <Text accessibilityRole="alert" style={styles.error}>{messageError}</Text> : null}
        {sendError ? <Text accessibilityRole="alert" style={styles.error}>{sendError}</Text> : null}
        <View style={styles.composerRow}><TextInput value={messageInput} onChangeText={setMessageInput} multiline maxLength={8000}
          editable={!messageBusy} keyboardAppearance={scheme} placeholder={t('输入消息，直接发送到 Codex')} placeholderTextColor={C.text2} style={styles.composer} />
          <Pressable accessibilityRole="button" disabled={messageBusy || !messageInput.trim()} onPress={() => void sendMessage()} style={styles.sendButton}>
            <Text style={styles.sendText}>{messageBusy ? t('发送中') : t('发送')}</Text></Pressable></View>
      </View> : null}
      <Text style={styles.label}>{t('目标与监督指令')}</Text>
      <TextInput accessibilityLabel={t('目标与监督指令')} value={goal} onChangeText={value => { edited.current = true; setGoal(value); }} multiline maxLength={8000}
        editable={!busy} keyboardAppearance={scheme} textAlignVertical="top" style={styles.input}
        placeholder={t('说明任务完成标准、要检查的问题和允许自动纠正的范围。')} placeholderTextColor={C.text2} />

      <View style={styles.between}><Text style={styles.label}>{t('分析与自动纠偏')}</Text><Toggle on={reviewEnabled} onChange={() => { edited.current = true; setReviewEnabled(value => !value); }} label={t('分析与自动纠偏')} /></View>
      <Text style={styles.caption}>{t('由 Codex 监督员分析证据并提出纠偏建议。')}</Text>
      {reviewEnabled ? <>
        <Pressable accessibilityRole="button" disabled={!profile || busy} onPress={() => setModelOpen(true)} style={styles.card}>
          <Text style={styles.choiceTitle}>{t('监督模型')}</Text><Text style={styles.caption}>{pick?.model || t('跟随服务器')}</Text>
        </Pressable>
      </> : null}
      {!profile ? <Text style={styles.error}>{t('未找到 Codex 监督员，请刷新智能体列表。')}</Text> : null}
      <PrimaryButton label={busy ? t('保存中…') : status?.enabled ? t('保存监督设置') : t('开始监督')}
        disabled={busy || loading || !threadId || !goal.trim() || !profile || !status || Boolean(unchanged)} onPress={() => void act(false)} />
      <Text style={styles.caption}>{t('开始后，可自动向选定会话发送续做和纠偏指令，无需逐次确认。')}</Text>

      {status?.review ? <View style={styles.card}>
        <Text style={styles.cardTitle}>{t('分析与建议')}</Text>
        <Text style={styles.caption}>{t(REVIEW_STATES[status.review.status] || '等待分析')}</Text>
        {status.review.analysis ? <Text selectable style={styles.copy}>{status.review.analysis}</Text> : null}
        {status.review.recommendation ? <Text selectable style={styles.copy}>{status.review.recommendation}</Text> : null}
        {status.review.error ? <Text style={styles.error}>{status.review.error}</Text> : null}
      </View> : null}
      {status?.events?.length ? <View style={styles.card}><Text style={styles.cardTitle}>{t('最近动作')}</Text>
        {status.events.slice(-6).reverse().map((event, index) => <View key={`${event.at}:${index}`} style={styles.event}>
          <Text style={styles.caption}>{time(event.at)}</Text><Text style={styles.copy}>{event.message}</Text></View>)}
      </View> : null}
    </ScrollView>
  </Page>;
}

const useStyles = themedStyles(({ C }) => ({
  body: { padding: 20, paddingBottom: 40, gap: 12 },
  heading: { color: C.text, fontSize: 23, fontWeight: '600', marginTop: 6 },
  label: { color: C.text, fontSize: 14, fontWeight: '600', marginTop: 8 },
  caption: { color: C.text2, fontSize: 12, lineHeight: 19 },
  copy: { color: C.text, fontSize: 14, lineHeight: 21 },
  card: { backgroundColor: C.cardRaised, borderColor: C.line, borderWidth: 1, borderRadius: 15, padding: 15, gap: 8 },
  cardTitle: { color: C.text, fontSize: 16, fontWeight: '600' },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  dot: { height: 8, width: 8, borderRadius: 4 },
  list: { borderRadius: 14, overflow: 'hidden', borderWidth: 1, borderColor: C.line },
  choice: { padding: 13, gap: 6, backgroundColor: C.cardRaised, borderBottomWidth: 1, borderBottomColor: C.hairline },
  choiceHead: { gap: 4 },
  choiceTitle: { color: C.text, fontSize: 14, fontWeight: '500' },
  selected: { backgroundColor: C.selected, borderLeftWidth: 3, borderLeftColor: C.green },
  input: { color: C.text, backgroundColor: C.field, borderRadius: 14, padding: 14, minHeight: 120, fontSize: 14, lineHeight: 21 },
  error: { color: C.red, fontSize: 12, lineHeight: 19 },
  refresh: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  link: { color: C.text, fontSize: 12 },
  event: { gap: 3, paddingTop: 10, borderTopWidth: 1, borderTopColor: C.hairline },
  messagePreview: { gap: 6, paddingTop: 8, borderTopWidth: 1, borderTopColor: C.hairline },
  output: { color: C.text, fontSize: 13, lineHeight: 20, backgroundColor: C.field, borderRadius: 10, padding: 10, overflow: 'hidden' },
  progress: { color: C.text2 },
  more: { color: C.text2, fontSize: 12, fontWeight: '600' },
  project: { gap: 6 },
  chatCard: { backgroundColor: C.cardRaised, borderColor: C.line, borderWidth: 1, borderRadius: 15, padding: 12, gap: 9 },
  openChatButton: { backgroundColor: C.field, borderRadius: 12, minHeight: 42, alignItems: 'center', justifyContent: 'center' },
  openChatText: { color: C.text, fontSize: 13, fontWeight: '600' },
  chatBubble: { alignSelf: 'flex-start', maxWidth: '92%', backgroundColor: C.field, borderRadius: 13, padding: 10 },
  userBubble: { alignSelf: 'flex-end', backgroundColor: C.selected },
  chatText: { color: C.text, fontSize: 14, lineHeight: 21 },
  composerRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
  composer: { flex: 1, color: C.text, backgroundColor: C.field, borderRadius: 14, minHeight: 44, maxHeight: 140, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14, lineHeight: 20 },
  sendButton: { minHeight: 44, paddingHorizontal: 13, borderRadius: 14, backgroundColor: C.green, alignItems: 'center', justifyContent: 'center' },
  sendText: { color: C.bg, fontSize: 13, fontWeight: '600' },
  projectHead: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 36 },
  projectName: { color: C.text, fontSize: 14, fontWeight: '600', flexShrink: 1 },
  chevron: { color: C.text2, fontSize: 14, marginLeft: 'auto' },
  code: { color: C.text, backgroundColor: C.field, borderRadius: 8, padding: 8, fontSize: 12, fontFamily: 'Menlo' },
}), false);