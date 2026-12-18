import { useEffect, useRef, useState } from 'react';
import { ScrollView, Text } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import type { LinkedAccount, WorkDetail, WorkRoom } from '../api';
import type { HiveAgentSessionRef } from '../agentHiveContract';
import { codexHiveSession } from '../agentHiveContract';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../nav';
import { CodexChatPicker } from '../components/CodexChatPicker';
import { Page } from '../components/Page';
import { Card, Field, Hint, PrimaryButton, Row, SectionLabel } from '../components/UI';
import { t, useTranslation } from '../i18n';
import { useStore } from '../store';
import { useTheme } from '../theme';

export function WorkgroupsScreen({route}: NativeStackScreenProps<RootStackParamList, 'Workgroups'>) {
  useTranslation();
  const { connection } = useStore();
  const focused = useIsFocused();
  return <Page title={t('协作会话')}>{connection.status !== 'connected' ? <Hint>{t('请先连接服务器。')}</Hint> : focused && <Rooms key={`${connection.url}:${route.params?.roomId || ''}`} initialRoomId={route.params?.roomId} />}</Page>;
}

function Rooms({initialRoomId}: {initialRoomId?: string}) {
  const { withLinkedAccounts } = useStore();
  const { C } = useTheme();
  const [room,setRoom] = useState<WorkRoom | null>(null);
  const [creating,setCreating] = useState(false);
  const [rooms,setRooms] = useState<WorkRoom[]>([]);
  const [accounts,setAccounts] = useState<LinkedAccount[]>([]);
  const [detail,setDetail] = useState<WorkDetail | null>(null);
  const [members,setMembers] = useState<string[]>([]);
  const [codexThreads,setCodexThreads] = useState<HiveAgentSessionRef[]>([]);
  const [choosing,setChoosing] = useState(false);
  const [name,setName] = useState('');
  const [draft,setDraft] = useState('');
  const [assignee,setAssignee] = useState('');
  const [error,setError] = useState('');
  const [notice,setNotice] = useState('');
  const [revision,setRevision] = useState(0);
  const [busy,setBusy] = useState(false);
  const lock = useRef(false);
  const pending = useRef({key:'', id:''});
  const roomId = room?.id;
  useEffect(() => {
    if (initialRoomId) setRoom({id: initialRoomId, name: ''});
  }, [initialRoomId]);
  useEffect(() => {
    let current = true;
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        if (roomId) { const data = await withLinkedAccounts(api => api.room(roomId)); if (current) setDetail(data); }
        else if (creating) { const data = await withLinkedAccounts(api => api.list()); if (current) setAccounts(data.accounts.filter(row => row.connected)); }
        else { const data = await withLinkedAccounts(api => api.rooms()); if (current) setRooms(data.rooms); }
      } catch (failure) { if (current) setError(String(failure)); }
      if (current && roomId) timer = setTimeout(load,5000);
    }
    void load(); return () => { current=false; clearTimeout(timer); };
  },[roomId,creating,revision,withLinkedAccounts]);

  function open(next: WorkRoom | null) {
    setRoom(next); setCreating(false); setDetail(null); setAssignee(''); setDraft(''); setNotice(''); setError('');
  }
  async function act(run: () => Promise<void>) {
    if (lock.current) return;
    lock.current=true; setBusy(true); setError(''); setNotice('');
    try { await run(); } catch (failure) { setError(String(failure)); }
    finally { lock.current=false; setBusy(false); setRevision(value => value+1); }
  }
  const label = (id: string) => id === 'owner' ? t('你') : detail?.members.find(row => row.id===id)?.name || id;
  const states: Record<string,string> = {queued:t('已入队，等待回交'),sent:t('已提交到 Codex'),uncertain:t('提交未确认，请勿重发'),done:t('已回交'),failed:t('执行未完成')};
  return <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{padding:16,gap:12}}>
    {room || creating ? <PrimaryButton label={t('返回群列表')} tone="quiet" disabled={busy} onPress={() => open(null)} /> : null}
    {!room && !creating && <>
      <Hint>{t('仅在确认创建后保存群组。打开群组不会启动任何成员。')}</Hint>
      <Card>{rooms.map(row => <Row key={row.id} name={row.name} onPress={() => open(row)} />)}</Card>
      <PrimaryButton label={t('新建任务群')} onPress={() => { setName('');setMembers([]);setCodexThreads([]);setChoosing(false);setCreating(true);setError(''); }} />
    </>}
    {creating && <>
      <Field label={t('群组名称')} value={name} onChange={setName} editable={!busy} />
      <SectionLabel>{t('选择群成员')}</SectionLabel>
      <Card>{accounts.map(row => <Row key={row.id} name={`${row.provider.toUpperCase()} · ${row.name}`} meta={row.id.slice(-6)} value={members.includes(row.id)?'✓':'＋'} onPress={busy?undefined:() => setMembers(ids => ids.includes(row.id)?ids.filter(id => id!==row.id):[...ids,row.id])} />)}</Card>
      {!accounts.length && <Hint>{t('请先连接至少一个 Cue 或 Muse 账号。')}</Hint>}
      <Row name="Codex" meta={codexThreads.length ? t('{0} 个会话', { '0': String(codexThreads.length) }) : t('选择 Codex 会话')}
        value={choosing ? '⌄' : '›'} onPress={busy?undefined:() => setChoosing(!choosing)} />
      {choosing && <CodexChatPicker value="" multiple selectedIds={codexThreads.map(session => session.sessionId)}
        onToggleSession={session => setCodexThreads(current => current.some(item => item.sessionId === session.sessionId)
          ? current.filter(item => item.sessionId !== session.sessionId) : [...current, session])} />}
      {codexThreads.map(session => <Row key={session.sessionId} name={session.title} meta={session.agentId.toUpperCase()}
        value="×" onPress={busy?undefined:() => setCodexThreads(current => current.filter(item => item.sessionId !== session.sessionId))} />)}
      <PrimaryButton label={t('创建任务群')} disabled={busy || !name.trim() || name.trim().length>80 || members.length+codexThreads.length>20 || members.length+codexThreads.length<2} onPress={() => act(async () => {
        const result=await withLinkedAccounts(api => api.createRoom(name.trim(),members,'',codexThreads.map(session => ({id:session.sessionId,title:session.title}))));open({id:result.id,name:name.trim()});
      })} />
    </>}
    {room && <>
      <SectionLabel>{room.name}</SectionLabel>
      <Hint>{t('群消息发给已连接的 Cue / Muse。Codex 会话仅接收明确分配的任务；回交的结果对群成员可见。')}</Hint>
      {detail?.events.map(event => <Card key={event.id}><Row name={event.assignee?`${t('分配任务')} → ${label(event.assignee)}`:label(event.sender)} meta={event.status?states[event.status]:undefined} />
        <Text selectable style={{padding:12,color:C.text}}>{event.body}</Text>
        {event.result && <Text selectable style={{padding:12,color:C.text}}>{t('任务结果')}：{event.result}</Text>}
        {event.task && event.assignee?.startsWith('codex') && event.status!=='done' && event.status!=='failed' && <PrimaryButton label={t('取回 Agent 结果')} tone="quiet" disabled={busy} onPress={() => act(async () => {
          const result=await withLinkedAccounts(api => api.roomAction(room.id,'sync',{task:event.task!})); if(result.status==='unconfirmed') setNotice(t('尚未找到此任务的最终回复，请到所选 Agent 会话核对。'));
        })} />}
      </Card>)}
      <SectionLabel>{t('消息或任务')}</SectionLabel>
      <Card><Row name={t('群消息')} value={!assignee?'✓':''} onPress={busy?undefined:() => setAssignee('')} />
        {detail?.members.map(row => <Row key={row.id} name={row.name} meta={!row.available?t('已解绑'):undefined} value={assignee===row.id?'✓':''} onPress={!row.available||busy?undefined:() => setAssignee(row.id)} />)}</Card>
      <Field label={assignee?t('任务内容'):t('群消息')} value={draft} onChange={setDraft} editable={!busy} />
      <PrimaryButton label={assignee?t('分配任务'):t('发送群消息')} disabled={!detail || busy || !draft.trim() || draft.length>4000 || (!!assignee && !detail.members.some(row=>row.id===assignee && row.available))} onPress={() => act(async () => {
        const key=JSON.stringify([room.id,assignee,draft]);
        if (pending.current.key!==key) pending.current={key,id:`mobile-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`};
        await withLinkedAccounts(api => assignee ? api.roomAction(room.id,'tasks',{assignee,message:draft,requestId:pending.current.id}) : api.roomAction(room.id,'messages',{message:draft})); pending.current.key='';setDraft('');
      })} />
    </>}
    {!!error && <Text accessibilityRole="alert" style={{color:C.red}}>{error}</Text>}
    {!!notice && <Hint>{notice}</Hint>}
    <PrimaryButton label={t('刷新')} tone="quiet" disabled={busy} onPress={() => { setError('');setRevision(value=>value+1); }} />
  </ScrollView>;
}
