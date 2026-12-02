import { useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import * as SecureStore from 'expo-secure-store';
import type { RootStackParamList } from '../nav';
import { cueNative } from '../cueNative';
import { createCueRoundTracker, dispatchCueGroupMessage, type CueGroup, type CueGroupMessage } from '../cueGroups';
import { parseCueSocketEvent } from '../cueAdapter';
import { Page } from '../components/Page';
import { Card, Field, Hint, PrimaryButton, Row, SectionLabel } from '../components/UI';
import { t, useTranslation } from '../i18n';
import { useTheme } from '../theme';

const ACCOUNT_KEY = 'hermes.cue.account.v1';
const GROUPS_KEY = 'hermes.cue.native-groups.v1';
const MESSAGES_KEY = 'hermes.cue.native-group-messages.v1';
type SavedCueAccount = { accountId?: string; displayName: string; agents: { id: string; name: string; displayName?: string; sessionId?: string }[] };
type MessageStore = Record<string, CueGroupMessage[]>;

export function CueGroupsScreen({ route }: NativeStackScreenProps<RootStackParamList, 'CueGroups'>) {
  useTranslation();
  const { C } = useTheme();
  const [groups, setGroups] = useState<CueGroup[]>([]);
  const [account, setAccount] = useState<SavedCueAccount | null>(null);
  const [messagesByGroup, setMessagesByGroup] = useState<MessageStore>({});
  const [selected, setSelected] = useState<CueGroup | null>(null);
  const [creating, setCreating] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [name, setName] = useState('');
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const knownMessages = useRef(new Set<string>());
  const tracker = useRef(createCueRoundTracker());
  const accountId = account?.accountId || 'cue-primary';
  const saveQueue = useRef(Promise.resolve());
  const messageStore = useRef<MessageStore>({});
  function updateMessages(update: (store: MessageStore) => MessageStore) {
    const next = update(messageStore.current);
    messageStore.current = next;
    setMessagesByGroup(next);
    saveQueue.current = saveQueue.current.then(() => SecureStore.setItemAsync(MESSAGES_KEY, JSON.stringify(next))).catch(() => setError(t('设置未保存，请重试。')));
  }
  const activeSessionIds = useMemo(() => new Map((selected?.members || []).map(member => [member.sessionId, member])), [selected]);
  const visibleMessages = selected ? messagesByGroup[selected.id] || [] : [];

  useEffect(() => {
    let active = true;
    void Promise.all([SecureStore.getItemAsync(GROUPS_KEY), SecureStore.getItemAsync(MESSAGES_KEY), SecureStore.getItemAsync(ACCOUNT_KEY)]).then(([rawGroups, rawMessages, rawAccount]) => {
      if (!active) return;
      try { setGroups(rawGroups ? JSON.parse(rawGroups) as CueGroup[] : []); } catch { setGroups([]); }
      try { messageStore.current = rawMessages ? JSON.parse(rawMessages) as MessageStore : {}; setMessagesByGroup(messageStore.current); } catch { setMessagesByGroup({}); }
      try { setAccount(rawAccount ? JSON.parse(rawAccount) as SavedCueAccount : null); } catch { setAccount(null); }
    }).catch(failure => { if (active) setError(String(failure)); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!route.params?.groupId || !groups.length) return;
    const group = groups.find(row => row.id === route.params?.groupId);
    if (group) setSelected(group);
  }, [groups, route.params?.groupId]);

  useEffect(() => {
    if (!selected) return;
    const baseline = new Set((messagesByGroup[selected.id] || []).map(message => `${message.memberId}:${message.id}`));
    knownMessages.current = baseline;
    let alive = true;
    const sub = cueNative.addSocketListener(event => {
      if (!alive || event.type !== 'packet' || !event.data || (event.accountId && event.accountId !== accountId)) return;
      const member = activeSessionIds.get(event.sessionId);
      if (!member) return;
      const parsed = parseCueSocketEvent(event.data, member.sessionId);
      if (!parsed || !tracker.current.accept(parsed)) return;
      if (parsed.kind === 'status') {
        if (!parsed.messageId || parsed.status.toLowerCase() === 'running') return;
        updateMessages(current => {
          const previous = current[selected.id] || [];
          const next = { ...current, [selected.id]: previous.map(row => row.memberId === member.id && row.id === parsed.messageId ? { ...row, streaming: false } : row) };
          return next;
        });
        return;
      }
      const messageId = parsed.messageId;
      if (parsed.kind === 'user-message') return;
      if (parsed.kind === 'delta') {
        const storeKey = `${member.id}:${messageId}`;
        if (knownMessages.current.has(storeKey)) return;
        updateMessages(current => {
          const previous = current[selected.id] || [];
          const old = previous.find(row => row.memberId === member.id && row.id === messageId);
          const nextMessage: CueGroupMessage = { id: messageId, groupId: selected.id, memberId: member.id, memberName: member.name, role: 'bot', text: (old?.text || '') + parsed.text, createdAt: Date.now(), streaming: true };
          const next = { ...current, [selected.id]: [...previous.filter(row => !(row.memberId === member.id && row.id === messageId)), nextMessage] };
          return next;
        });
      } else {
        if (!parsed.text.trim()) return;
        knownMessages.current.add(`${member.id}:${messageId}`);
        updateMessages(current => {
          const previous = current[selected.id] || [];
          const nextMessage: CueGroupMessage = { id: messageId, groupId: selected.id, memberId: member.id, memberName: member.name, role: 'bot', text: parsed.text, createdAt: parsed.timestamp || Date.now() };
          const next = { ...current, [selected.id]: [...previous.filter(row => !(row.memberId === member.id && row.id === messageId)), nextMessage].sort((left, right) => left.createdAt - right.createdAt) };
          return next;
        });
      }
    });
    return () => { alive = false; sub.remove(); tracker.current.clear(); };
  }, [accountId, selected?.id]);

  async function saveGroups(next: CueGroup[]) {
    await SecureStore.setItemAsync(GROUPS_KEY, JSON.stringify(next));
    setGroups(next);
  }

  async function createGroup() {
    if (busyRef.current) return;
    const members = (account?.agents || []).filter(agent => selectedIds.includes(agent.id) && agent.sessionId).map(agent => ({ id: agent.id, name: agent.displayName || agent.name, sessionId: agent.sessionId! }));
    if (!name.trim() || members.length < 2) { setError(t('至少选择两个有原生会话的 Cue Agent。')); return; }
    busyRef.current = true; setBusy(true); setError('');
    try {
      const group: CueGroup = { id: `cue-group-${Date.now().toString(36)}`, name: name.trim(), members, createdAt: Date.now() };
      await saveGroups([group, ...groups]);
      setSelected(group); setCreating(false); setName(''); setSelectedIds([]);
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
    finally { busyRef.current = false; setBusy(false); }
  }

  async function sendMessage() {
    if (!selected || !draft.trim() || busyRef.current) return;
    busyRef.current = true; setBusy(true); setError('');
    const text = draft.trim(); setDraft('');
    try {
      const result = await dispatchCueGroupMessage(selected, text, async (sessionId, message) => {
        await cueNative.startSocket(accountId, sessionId);
        tracker.current.expect(sessionId, message);
        try { await cueNative.sendMessage(accountId, sessionId, message); } catch (failure) { tracker.current.forget(sessionId); throw failure; }
      });
      updateMessages(current => ({ ...current, [selected.id]: [...(current[selected.id] || []), result.message].sort((left, right) => left.createdAt - right.createdAt) }));
      if (result.failures.length) setError(result.failures.join('\n'));
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); setDraft(text); }
    finally { busyRef.current = false; setBusy(false); }
  }

  return <Page title={t('Cue 原生协作群')}><ScrollView contentContainerStyle={{ padding: 16, gap: 12 }} keyboardShouldPersistTaps="handled">
    {selected || creating ? <PrimaryButton tone="quiet" label={t('返回群列表')} disabled={busy} onPress={() => { setSelected(null); setCreating(false); setError(''); }} /> : null}
    {!selected && !creating && <>
      <Hint>{t('这些群组保存在本机，并直接向成员的 Cue 原生会话发送消息，不经过桥接邮箱或桌面端。')}</Hint>
      <Card>{groups.map(group => <Row key={group.id} name={group.name} meta={`${group.members.length} Cue Agent`} onPress={() => { setSelected(group); setError(''); }} />)}</Card>
      <PrimaryButton label={t('新建 Cue 协作群')} onPress={() => { setName(''); setSelectedIds([]); setCreating(true); setError(''); }} />
      {!account?.agents.length && <Hint>{t('先在 Cue 手机账号页登录并同步真实账号 Agent。')}</Hint>}
    </>}
    {creating && <>
      <Field label={t('群组名称')} value={name} onChange={setName} editable={!busy} />
      <SectionLabel>{t('选择群成员')}</SectionLabel>
      <Card>{(account?.agents || []).map(agent => <Row key={agent.id} name={agent.displayName || agent.name} meta={agent.sessionId ? t('原生会话') : t('缺少原生会话')} value={selectedIds.includes(agent.id) ? '✓' : '＋'} onPress={!agent.sessionId || busy ? undefined : () => setSelectedIds(current => current.includes(agent.id) ? current.filter(id => id !== agent.id) : [...current, agent.id])} />)}</Card>
      <PrimaryButton label={t('创建 Cue 协作群')} disabled={busy || !name.trim() || selectedIds.filter(id => account?.agents.some(agent => agent.id === id && agent.sessionId)).length < 2} onPress={() => void createGroup()} />
    </>}
    {selected && <>
      <SectionLabel>{selected.name}</SectionLabel>
      <Hint>{t('每条群消息会同时发送给所有成员；成员回答通过各自 Cue 原生实时流返回。当前群组仅支持 Cue 原生 Agent。')}</Hint>
      {selected.members.map(member => <Row key={member.id} name={member.name} meta={member.sessionId.slice(-8)} />)}
      {visibleMessages.map((message, index) => <Card key={`${message.memberId}:${message.id}:${index}`}><View style={{ padding: 12, gap: 5 }}><Row name={message.role === 'user' ? message.memberName : message.memberName} meta={message.streaming ? t('正在回复…') : undefined} /><Text selectable style={{ color: C.text }}>{message.text}</Text></View></Card>)}
      <Field label={t('群消息')} value={draft} onChange={setDraft} editable={!busy} />
      <PrimaryButton label={busy ? t('正在发送…') : t('发送给全部成员')} disabled={busy || !draft.trim()} onPress={() => void sendMessage()} />
    </>}
    {!!error && <Text accessibilityRole="alert" style={{ color: C.red }}>{error}</Text>}
  </ScrollView></Page>;
}
