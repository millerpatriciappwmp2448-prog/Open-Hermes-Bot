import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import type { HiveRoom, HiveThread } from '../hermes';

type Props = { onClose: () => void };

function endpointForDisplay(endpoint?: string) {
  return endpoint || 'http://127.0.0.1:8770';
}

export function HivePage({ onClose }: Props) {
  const bridge = window.hive;
  const [endpoint, setEndpoint] = useState('http://127.0.0.1:8770');
  const [token, setToken] = useState('');
  const [connection, setConnection] = useState<{ connected?: boolean; credentialStored?: boolean; state?: string; endpoint?: string; error?: string }>({});
  const [threads, setThreads] = useState<HiveThread[]>([]);
  const [rooms, setRooms] = useState<HiveRoom[]>([]);
  const [selectedThread, setSelectedThread] = useState('');
  const [goal, setGoal] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const connected = Boolean(connection.connected);

  const selected = useMemo(() => threads.find((thread) => thread.id === selectedThread), [threads, selectedThread]);

  const load = useCallback(async () => {
    if (!bridge) return;
    setLoading(true);
    setError('');
    try {
      const [status, roomResult] = await Promise.all([bridge.status(), bridge.rooms()]);
      setConnection(status);
      if (status.endpoint) setEndpoint(endpointForDisplay(status.endpoint));
      setRooms(roomResult.rooms ?? []);
      if (status.connected) {
        const result = await bridge.threads();
        setThreads(result.threads ?? []);
        setSelectedThread((current) => current || result.threads?.[0]?.id || '');
      } else setThreads([]);
      if (!status.ok) setError(status.error ?? 'Codex companion could not be reached.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Hive could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, [bridge]);

  useEffect(() => { void load(); }, [load]);

  async function connect() {
    if (!bridge) return;
    setLoading(true);
    setError('');
    setNotice('');
    try {
      const result = await bridge.connect({ endpoint, token });
      setConnection(result);
      if (!result.ok) setError(result.error ?? 'Codex companion could not be reached.');
      else {
        setToken('');
        setNotice('Codex companion connected.');
        await load();
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Connection failed.');
    } finally {
      setLoading(false);
    }
  }

  async function disconnect() {
    if (!bridge) return;
    await bridge.disconnect();
    setConnection({ connected: false, state: 'not_configured' });
    setThreads([]);
    setNotice('Hive disconnected.');
  }

  async function createTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!bridge || !selectedThread || !goal.trim()) return;
    setLoading(true);
    setError('');
    setNotice('');
    try {
      const result = await bridge.createRoom({ threadId: selectedThread, name: selected?.title, goal: goal.trim() });
      if (result.room) setRooms((current) => [result.room!, ...current.filter((room) => room.id !== result.room?.id)]);
      setGoal('');
      if (result.deliveryUnknown) setNotice('派单状态不确定。请刷新任务确认 Codex 是否收到，暂勿重复发送。');
      else if (result.ok) setNotice('任务已发送给 Codex。');
      if (result.error) setError(result.error);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Task could not be sent.');
    } finally {
      setLoading(false);
    }
  }

  async function refreshRoom(room: HiveRoom) {
    if (!bridge) return;
    setError('');
    try {
      const result = await bridge.refreshRoom(room.id);
      setRooms((current) => current.map((item) => item.id === room.id ? result.room : item));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Task status could not be read.');
    }
  }

  if (!bridge) return <main className="hive-page"><p>Hive is unavailable in this window.</p></main>;

  return (
    <main className="hive-page">
      <header className="hive-header">
        <div><p className="hive-kicker">AGENT HIVE</p><h1>蜂巢</h1><p>独立于 Hermes 群聊。当前首期接入 Codex 桌面会话。</p></div>
        <button type="button" className="button-ghost" onClick={onClose}>返回聊天</button>
      </header>

      <section className="hive-card">
        <div className="hive-card-heading"><div><h2>Codex 连接</h2><p>本机使用 Companion；跨设备使用 Tailscale HTTPS。</p></div><span className={`hive-state ${connected ? 'is-connected' : ''}`}>{connected ? '已连接' : connection.state === 'credential_missing' ? '需要令牌' : '未连接'}</span></div>
        <label className="hive-label">Companion 地址<input value={endpoint} onChange={(event) => setEndpoint(event.target.value)} placeholder="http://127.0.0.1:8770 或 https://host.tailnet.ts.net" autoComplete="url" /></label>
        <label className="hive-label">Companion token<input value={token} onChange={(event) => setToken(event.target.value)} placeholder={connected ? '已安全保存在本机钥匙串；留空不变更' : '粘贴 companion token'} type="password" autoComplete="new-password" /></label>
        <div className="hive-actions"><button type="button" className="button-primary" disabled={loading || (!token.trim() && !connection.credentialStored)} onClick={() => void connect()}>{loading ? '连接中…' : '连接 Codex'}</button>{connected ? <button type="button" className="button-ghost" onClick={() => void disconnect()}>断开</button> : null}<button type="button" className="button-ghost" disabled={loading} onClick={() => void load()}>刷新</button></div>
        <p className="hive-help">远端地址需为 Tailscale Serve 提供的 `https://…ts.net` 私有地址；本应用不会开启 Serve、Funnel 或修改现有配置。</p>
      </section>

      <section className="hive-card">
        <div className="hive-card-heading"><div><h2>新任务</h2><p>选择现有 Codex 会话；Companion 不创建 Codex 会话。</p></div></div>
        <form className="hive-form" onSubmit={(event) => void createTask(event)}>
          <label className="hive-label">Codex 会话<select value={selectedThread} onChange={(event) => setSelectedThread(event.target.value)} disabled={!connected || loading}><option value="">{connected ? '选择一个现有会话' : '请先连接 Codex'}</option>{threads.map((thread) => <option key={thread.id} value={thread.id}>{thread.title}</option>)}</select></label>
          <label className="hive-label">目标<textarea value={goal} onChange={(event) => setGoal(event.target.value)} maxLength={8000} rows={4} placeholder="描述希望 Codex 完成的工作…" disabled={!connected} /></label>
          <div className="hive-actions"><button className="button-primary" type="submit" disabled={!connected || loading || !selectedThread || !goal.trim()}>发送给 Codex</button><span className="hive-help">超时或连接中断时不会自动重发。</span></div>
        </form>
      </section>

      <section className="hive-card">
        <div className="hive-card-heading"><div><h2>任务</h2><p>任务状态单独保存在本机应用数据目录。</p></div><button type="button" className="button-ghost" onClick={() => void load()} disabled={loading}>刷新列表</button></div>
        {rooms.length ? <div className="hive-rooms">{rooms.map((room) => <article className="hive-room" key={room.id}><div className="hive-room-heading"><div><h3>{room.name}</h3><p>{room.threadTitle} · {room.status}</p></div><button type="button" className="button-ghost" onClick={() => void refreshRoom(room)}>检查结果</button></div>{room.error ? <p className="hive-error">{room.error}</p> : null}<p className="hive-goal">{room.goal}</p>{room.latest ? <pre className="hive-result">{room.latest}</pre> : null}</article>)}</div> : <p className="hive-empty">还没有蜂巢任务。</p>}
      </section>

      {error ? <p className="hive-message is-error" role="status">{error}</p> : null}
      {notice ? <p className="hive-message" role="status">{notice}</p> : null}
    </main>
  );
}
