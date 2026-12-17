import { useCallback, useEffect, useState } from 'react';
import { AppState, Pressable, ScrollView, Text, View } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { Card, Field, Hint, PrimaryButton, SectionLabel } from '../components/UI';
import { Page } from '../components/Page';
import { t, useTranslation } from '../i18n';
import { themedStyles } from '../theme';
import {
  connectHive,
  createHiveTask,
  disconnectHive,
  hiveStatus,
  listHiveRooms,
  listHiveThreads,
  readHiveConfig,
  refreshHiveRoom,
  type HiveRoom,
  type HiveStatus,
  type HiveThread,
} from '../hive';

const STATUS_LABELS: Record<string, string> = {
  not_configured: '未配置', unavailable: '不可用', connected: '已连接',
  running: '运行中', sending: '发送中', delivery_unknown: '送达未知',
  needs_attention: '需要处理', completed: '已完成', failed: '失败',
  interrupted: '已中断', cancelled: '已取消',
};

function statusLabel(value: string): string {
  return t(STATUS_LABELS[value] || value || '未知');
}

export function HiveScreen() {
  useTranslation();
  const { styles, C } = useStyles();
  const focused = useIsFocused();
  const [endpoint, setEndpoint] = useState('');
  const [token, setToken] = useState('');
  const [status, setStatus] = useState<HiveStatus | null>(null);
  const [threads, setThreads] = useState<HiveThread[]>([]);
  const [rooms, setRooms] = useState<HiveRoom[]>([]);
  const [selectedThread, setSelectedThread] = useState('');
  const [goal, setGoal] = useState('');
  const [loading, setLoading] = useState(false);
  const [busyRoom, setBusyRoom] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const connected = status?.connected === true;
  const selected = threads.find(thread => thread.id === selectedThread);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const [config, nextStatus, nextRooms] = await Promise.all([readHiveConfig(), hiveStatus(), listHiveRooms()]);
      setEndpoint(config.endpoint);
      setStatus(nextStatus);
      setRooms(nextRooms);
      if (nextStatus.connected) {
        const result = await listHiveThreads();
        setThreads(result.threads);
        setSelectedThread(current => current || result.threads[0]?.id || '');
      } else {
        setThreads([]);
        setSelectedThread('');
      }
      if (nextStatus.error) setError(nextStatus.error);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('蜂巢读取失败，请重试。'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (focused) void load();
  }, [focused, load]);

  useEffect(() => {
    const listener = AppState.addEventListener('change', next => {
      if (next === 'active' && focused) void load();
    });
    return () => listener.remove();
  }, [focused, load]);

  async function connect() {
    setLoading(true); setError(''); setNotice('');
    try {
      const next = await connectHive({ endpoint, token });
      setStatus(next);
      if (next.ok) {
        setToken(''); setNotice(t('Codex Companion 已连接。'));
        await load();
      } else setError(next.error || t('Companion 暂不可用。'));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('连接蜂巢失败，请检查地址和 token。'));
    } finally {
      setLoading(false);
    }
  }

  async function disconnect() {
    await disconnectHive();
    setStatus({ ok: true, connected: false, credentialStored: false, state: 'not_configured', endpoint: '' });
    setEndpoint(''); setToken(''); setThreads([]); setSelectedThread('');
    setNotice(t('蜂巢已断开。')); setError('');
  }

  async function sendTask() {
    if (!selectedThread || !goal.trim() || loading) return;
    setLoading(true); setError(''); setNotice('');
    try {
      const result = await createHiveTask({ threadId: selectedThread, threadTitle: selected?.title, goal });
      setRooms(current => [result.room, ...current.filter(room => room.id !== result.room.id)]);
      setGoal('');
      setNotice(result.deliveryUnknown ? t('派单状态不确定，请刷新任务确认 Codex 是否收到，暂勿重复发送。') : t('任务已发送给 Codex。'));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('任务发送失败，请重试。'));
    } finally {
      setLoading(false);
    }
  }

  async function refreshRoom(room: HiveRoom) {
    if (busyRoom) return;
    setBusyRoom(room.id); setError('');
    try {
      const result = await refreshHiveRoom(room.id);
      setRooms(current => current.map(item => item.id === room.id ? result.room : item));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('任务状态读取失败，请重试。'));
    } finally {
      setBusyRoom('');
    }
  }

  return (
    <Page title={t('蜂巢')} right={<Pressable accessibilityRole="button" disabled={loading} onPress={() => void load()} style={styles.refresh}><Text style={styles.link}>{loading ? t('读取中') : t('刷新')}</Text></Pressable>}>
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <Text style={styles.heading}>{t('Agent Hive')}</Text>
        <Text style={styles.caption}>{t('独立于 Hermes 群聊；当前首期接入 Codex。Hermes、Claude 和反重力不会自动加入。')}</Text>

        <SectionLabel>{t('Codex 连接')}</SectionLabel>
        <Card>
          <Field label={t('Tailscale Companion 地址')} value={endpoint} onChange={setEndpoint} placeholder="https://电脑名.你的尾网.ts.net" editable={!loading} />
          <Field label={t('Companion token')} value={token} onChange={setToken} placeholder={status?.credentialStored ? t('已安全保存，留空保持不变') : t('粘贴 companion token')} secure editable={!loading} />
          <View style={styles.actions}>
            <PrimaryButton label={loading ? t('连接中…') : t('连接 Codex')} disabled={loading || !endpoint.trim() || (!token.trim() && !status?.credentialStored)} onPress={() => void connect()} />
            {status?.credentialStored ? <PrimaryButton label={t('断开')} tone="quiet" disabled={loading} onPress={() => void disconnect()} /> : null}
          </View>
          <Text style={styles.caption}>{connected ? `${t('状态')}：${statusLabel(status?.state || 'connected')}` : t('手机端只接受 Tailscale HTTPS；本机 127.0.0.1 仅供桌面端使用。')}</Text>
        </Card>

        <SectionLabel>{t('Codex 会话')}</SectionLabel>
        <Card>
          {!connected ? <Hint>{t('先连接 Companion，再选择电脑上已有的 Codex 会话。')}</Hint> : threads.length ? threads.map((thread, index) => {
            const selectedRow = thread.id === selectedThread;
            return <Pressable key={thread.id} onPress={() => setSelectedThread(thread.id)} accessibilityRole="radio" accessibilityState={{ selected: selectedRow }} style={[styles.thread, index > 0 && styles.line, selectedRow && styles.selected]}>
              <View style={styles.threadCopy}><Text style={styles.threadTitle} numberOfLines={2}>{thread.title}</Text><Text style={styles.caption}>{statusLabel(thread.status)}{thread.cwd ? ` · ${thread.cwd}` : ''}</Text></View>
              {selectedRow ? <Text style={styles.selectedMark}>✓</Text> : null}
            </Pressable>;
          }) : <Hint>{loading ? t('读取中') : t('暂无可用 Codex 会话，请先在桌面端打开一个聊天。')}</Hint>}
        </Card>

        <SectionLabel>{t('派发任务')}</SectionLabel>
        <Card>
          <Field label={t('任务目标')} value={goal} onChange={setGoal} placeholder={t('描述希望 Codex 完成的工作…')} editable={connected && !loading} />
          <PrimaryButton label={t('发送给 Codex')} disabled={!connected || !selectedThread || !goal.trim() || loading} onPress={() => void sendTask()} />
          <Text style={styles.caption}>{t('连接中断或超时时不会自动重发；请刷新任务确认送达。')}</Text>
        </Card>

        <SectionLabel>{t('蜂巢任务')}</SectionLabel>
        {rooms.length ? rooms.map(room => <Card key={room.id}>
          <View style={styles.roomHead}><View style={styles.roomCopy}><Text style={styles.threadTitle}>{room.name}</Text><Text style={styles.caption}>{room.threadTitle} · {statusLabel(room.status)}</Text></View><Pressable accessibilityRole="button" disabled={busyRoom === room.id} onPress={() => void refreshRoom(room)}><Text style={styles.link}>{busyRoom === room.id ? t('读取中') : t('核对')}</Text></Pressable></View>
          <Text style={styles.goal}>{room.goal}</Text>
          {room.error ? <Text accessibilityRole="alert" style={styles.error}>{room.error}</Text> : null}
          {room.latest ? <Text selectable style={styles.result}>{room.latest}</Text> : null}
        </Card>) : <Hint>{t('还没有蜂巢任务。')}</Hint>}

        {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
        {notice ? <Text accessibilityRole="status" style={styles.notice}>{notice}</Text> : null}
        <Text style={styles.foot}>{t('桌面端 Companion 需要在 Codex 聊天中重新 Register 后保持运行；Tailscale Serve 路由由你单独管理，本应用不会修改。')}</Text>
      </ScrollView>
    </Page>
  );
}

const useStyles = themedStyles(({ C }) => ({
  body: { padding: 20, paddingBottom: 40, gap: 10 },
  heading: { marginTop: 4, color: C.text, fontSize: 19, fontWeight: '600' },
  caption: { color: C.text2, fontSize: 11, lineHeight: 17 },
  actions: { flexDirection: 'row', gap: 8, marginTop: 8 },
  refresh: { minWidth: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  link: { color: C.text, fontSize: 12 },
  thread: { minHeight: 58, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, paddingVertical: 9 },
  threadCopy: { flex: 1, gap: 2 },
  threadTitle: { color: C.text, fontSize: 13, fontWeight: '500' },
  selected: { backgroundColor: C.field },
  selectedMark: { color: C.green, fontSize: 16, fontWeight: '600' },
  line: { borderTopWidth: 1, borderTopColor: C.hairline },
  roomHead: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, padding: 14 },
  roomCopy: { flex: 1, gap: 2 },
  goal: { color: C.text2, fontSize: 12, lineHeight: 18, paddingHorizontal: 14, paddingBottom: 12 },
  result: { color: C.text, backgroundColor: C.field, marginHorizontal: 14, marginBottom: 14, padding: 10, borderRadius: 8, fontSize: 11, lineHeight: 16 },
  error: { color: C.red, fontSize: 12, lineHeight: 18 },
  notice: { color: C.green, fontSize: 12, lineHeight: 18 },
  foot: { color: C.text2, fontSize: 10, lineHeight: 15, textAlign: 'center', marginTop: 8 },
}));
