import { useCallback, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import {
  BridgeError,
  type BridgeClient,
  type PushRelayConfig,
} from '../api';
import { sessionsForBot } from '../chatPreferences';
import type { Bot, Thread } from '../data';
import { t } from '../i18n';
import { deleteMuseSchedule, listMuseSchedules, listMuseTaskRuns, runMuseSchedule } from '../museNative';
import { normalizePushRelayConfig, readLocalPushRelay, writeLocalPushRelay } from '../pushRelay';
import { readSchedules } from '../schedules';
import { sameTodos, type TodoItem } from '../taskDock';
import { toBot, toMessages } from './helpers';
import type { Saved, Store } from './types';

export function useBotAdmin(deps: {
  clientRef: MutableRefObject<BridgeClient | null>;
  syncedRef: MutableRefObject<string | null>;
  savedRef: MutableRefObject<Saved | null>;
  modelWritesRef: MutableRefObject<Promise<unknown>>;
  botsRef: MutableRefObject<Bot[]>;
  threadsRef: MutableRefObject<Thread[]>;
  setBots: Dispatch<SetStateAction<Bot[]>>;
  setThreads: Dispatch<SetStateAction<Thread[]>>;
  listCueSchedules: (accountId: string) => Promise<import('../schedules').Schedule[]>;
  toggleCueSchedule: (accountId: string, jobId: string, enabled: boolean) => Promise<void>;
  deleteCueSchedule: (accountId: string, jobId: string) => Promise<void>;
}) {
  const {
    clientRef,
    syncedRef,
    savedRef,
    modelWritesRef,
    botsRef,
    threadsRef,
    setBots,
    setThreads,
    listCueSchedules,
    toggleCueSchedule,
    deleteCueSchedule,
  } = deps;

  const loadSessions = useCallback<Store['loadSessions']>(async botId => {
    const active = clientRef.current;
    if (!active) throw new BridgeError(t('请先连接服务器。'));
    const rows = await active.sessions(botId);
    if (clientRef.current !== active) throw new BridgeError(t('连接已改变，请重试。'));
    return sessionsForBot(rows, botId);
  }, [clientRef]);

  const loadHistory = useCallback<Store['loadHistory']>(async (botId, offset) => {
    const active = clientRef.current;
    if (!active || syncedRef.current === null) throw new BridgeError(t('请先连接服务器。'));
    const page = await active.history(botId, offset);
    if (clientRef.current !== active) throw new BridgeError(t('连接已改变，请重试。'));
    return { ...page, sessions: page.sessions.filter(row => row.bot === botId) };
  }, [clientRef, syncedRef]);

  const loadMonitor = useCallback<Store['loadMonitor']>(async () => {
    const active = clientRef.current;
    if (!active || syncedRef.current === null) throw new BridgeError(t('请先连接服务器。'));
    const snapshot = await active.monitor();
    if (clientRef.current !== active) throw new BridgeError(t('连接已改变，请重试。'));
    return snapshot;
  }, [clientRef, syncedRef]);

  const loadTranscript = useCallback<Store['loadTranscript']>(async (botId, sessionId, offset) => {
    const active = clientRef.current;
    if (!active || syncedRef.current === null) throw new BridgeError(t('请先连接服务器。'));
    const page = await active.transcript(botId, sessionId, offset);
    if (clientRef.current !== active) throw new BridgeError(t('连接已改变，请重试。'));
    return page;
  }, [clientRef, syncedRef]);

  const loadTodos = useCallback<Store['loadTodos']>(async threadId => {
    const active = clientRef.current;
    const thread = threadsRef.current.find(entry => entry.id === threadId);
    if (!active || syncedRef.current === null) return;
    if (!thread || thread.kind !== 'bot' || !thread.sessionId || thread.typing) return;
    const { botId, sessionId } = thread;
    let todos: TodoItem[];
    try {
      todos = await active.todos(botId, sessionId);
    } catch {
      // An older bridge or a busy host: the chat simply shows no task list.
      return;
    }
    if (clientRef.current !== active) return;
    setThreads(current =>
      current.map(entry =>
        // A turn that started meanwhile streams its own, newer list.
        entry.id === threadId && entry.sessionId === sessionId && !entry.typing && !sameTodos(entry.todos, todos)
          ? { ...entry, todos }
          : entry,
      ),
    );
  }, [clientRef, syncedRef, threadsRef, setThreads]);

  const saveDescription = useCallback<Store['saveDescription']>(async (botId, text) => {
    const active = clientRef.current;
    const wanted = text.trim();
    const serverBot = threadsRef.current.some(thread => thread.botId === botId && thread.id.startsWith('bot:'));
    if (!serverBot && !active && !savedRef.current) {
      setBots(current => current.map(bot => (bot.id === botId ? { ...bot, description: wanted } : bot)));
      return;
    }
    if (!active || syncedRef.current === null) throw new BridgeError(t('请先连接服务器。'));
    const saved = await active.updateBot(botId, { description: wanted, soul: true });
    if (clientRef.current !== active) throw new BridgeError(t('连接已改变，请重试。'));
    const description = typeof saved?.role === 'string' ? saved.role : wanted;
    setBots(current => current.map(bot => (bot.id === botId ? { ...bot, description } : bot)));
    setThreads(current => current.map(thread => (thread.botId === botId ? { ...thread, description } : thread)));
    if (wanted) {
      void active.autoTag(botId, true).then(raw => {
        if (clientRef.current !== active) return;
        const next = toBot(raw);
        setBots(current => current.map(bot => (bot.id === botId ? { ...bot, tag: next.tag, tagAuto: next.tagAuto } : bot)));
        setThreads(current => current.map(thread => (thread.botId === botId ? { ...thread, tag: next.tag } : thread)));
      }).catch(() => undefined);
    }
  }, [clientRef, syncedRef, savedRef, threadsRef, setBots, setThreads]);

  const autoTagBot = useCallback<Store['autoTagBot']>(async botId => {
    const active = clientRef.current;
    if (!active || syncedRef.current === null) throw new BridgeError(t('请先连接服务器。'));
    const raw = await active.autoTag(botId, false);
    if (clientRef.current !== active) throw new BridgeError(t('连接已改变，请重试。'));
    const next = toBot(raw);
    setBots(current => current.map(bot => (bot.id === botId ? { ...bot, tag: next.tag, tagAuto: next.tagAuto } : bot)));
    setThreads(current => current.map(thread => (thread.botId === botId ? { ...thread, tag: next.tag } : thread)));
  }, [clientRef, syncedRef, setBots, setThreads]);

  const loadJobs = useCallback<Store['loadJobs']>(async botId => {
    const bot = botsRef.current.find(row => row.id === botId);
    if (bot?.nativeBinding?.provider === 'muse') {
      return listMuseSchedules(bot.nativeBinding.accountId);
    }
    if (bot?.nativeBinding?.provider === 'cue') {
      return listCueSchedules(bot.nativeBinding.accountId);
    }
    const active = clientRef.current;
    if (!active) throw new BridgeError(t('请先连接服务器。'));
    return readSchedules(await active.jobs(botId));
  }, [botsRef, clientRef, listCueSchedules]);

  const createJob = useCallback<Store['createJob']>(async (botId, input) => {
    const active = clientRef.current;
    if (!active) throw new BridgeError(t('请先连接服务器。'));
    await active.createJob(botId, input);
  }, [clientRef]);

  const jobAction = useCallback<Store['jobAction']>(async (botId, jobId, action) => {
    const bot = botsRef.current.find(row => row.id === botId);
    if (bot?.nativeBinding?.provider === 'muse') {
      if (action === 'run') {
        await runMuseSchedule(bot.nativeBinding.accountId, jobId);
        return;
      }
      if (action === 'delete') {
        await deleteMuseSchedule(bot.nativeBinding.accountId, jobId);
        return;
      }
      throw new Error(t('Muse 定时任务暂不支持暂停/恢复，可在对话中让 Muse 修改或直接删除。'));
    }
    if (bot?.nativeBinding?.provider === 'cue') {
      if (action === 'pause' || action === 'resume') {
        await toggleCueSchedule(bot.nativeBinding.accountId, jobId, action === 'resume');
        return;
      }
      if (action === 'delete') {
        await deleteCueSchedule(bot.nativeBinding.accountId, jobId);
        return;
      }
      throw new Error(t('Cue 定时任务暂不支持从手机端立即手动触发。'));
    }
    if (action === 'delete') {
      throw new BridgeError(t('请通过对话或服务器管理删除 Hermes 定时任务。'));
    }
    const active = clientRef.current;
    if (!active) throw new BridgeError(t('请先连接服务器。'));
    await active.jobAction(botId, jobId, action);
  }, [botsRef, clientRef, toggleCueSchedule, deleteCueSchedule]);

  const loadBotTools = useCallback<Store['loadBotTools']>(async botId => {
    const active = clientRef.current;
    if (!active) throw new BridgeError(t('请先连接服务器。'));
    return active.botTools(botId);
  }, [clientRef]);

  const saveBotMcpServer = useCallback<Store['saveBotMcpServer']>(async (botId, name, spec) => {
    const active = clientRef.current;
    if (!active) throw new BridgeError(t('请先连接服务器。'));
    return active.saveBotMcpServer(botId, name, spec);
  }, [clientRef]);

  const deleteBotMcpServer = useCallback<Store['deleteBotMcpServer']>(async (botId, name) => {
    const active = clientRef.current;
    if (!active) throw new BridgeError(t('请先连接服务器。'));
    return active.deleteBotMcpServer(botId, name);
  }, [clientRef]);

  const loadPushRelay = useCallback<Store['loadPushRelay']>(async () => {
    const active = clientRef.current;
    if (active && syncedRef.current !== null) {
      try {
        const saved = await active.prefs();
        if (saved.mobilePushRelay && typeof saved.mobilePushRelay === 'object') {
          const normalized = normalizePushRelayConfig(saved.mobilePushRelay as Partial<PushRelayConfig>);
          await writeLocalPushRelay(normalized);
          return normalized;
        }
      } catch {
        // Fall back to local cache when bridge prefs cannot be read.
      }
    }
    return readLocalPushRelay();
  }, [clientRef, syncedRef]);

  const savePushRelay = useCallback<Store['savePushRelay']>(async config => {
    const normalized = await writeLocalPushRelay(config);
    const active = clientRef.current;
    if (active && syncedRef.current !== null) {
      const write = modelWritesRef.current.catch(() => undefined).then(async () => {
        if (clientRef.current !== active) throw new BridgeError(t('连接已改变，请重试。'));
        const saved = await active.prefs();
        await active.savePrefs({ ...saved, mobilePushRelay: normalized });
      });
      modelWritesRef.current = write;
      await write;
    }
    return normalized;
  }, [clientRef, syncedRef, modelWritesRef]);

  const testPushRelay = useCallback<Store['testPushRelay']>(async config => {
    const normalized = normalizePushRelayConfig(config);
    if (!normalized.url) throw new BridgeError(t('请先填写有效的推送地址。'));
    const active = clientRef.current;
    if (active && syncedRef.current !== null) {
      try {
        return await active.testPushRelay(normalized);
      } catch (error) {
        if (!(error instanceof BridgeError) || error.status !== 404) throw error;
      }
    }
    const headers: Record<string, string> = {
      'Content-Type': normalized.kind === 'ntfy' ? 'text/plain; charset=utf-8' : 'application/json',
    };
    if (normalized.token) headers.Authorization = `Bearer ${normalized.token}`;
    if (normalized.kind === 'ntfy') headers.Title = 'Hermes Bot';
    const body =
      normalized.kind === 'ntfy'
        ? 'Hermes Bot test notification'
        : JSON.stringify({
            title: 'Hermes Bot',
            body: t('离线推送通道测试成功，后台任务完成将即时通知你。'),
            group: normalized.group || 'Hermes Bot',
          });
    const response = await fetch(normalized.url, { method: 'POST', headers, body });
    return {
      ok: response.ok,
      status: response.status,
      ...(response.ok ? {} : { error: `HTTP ${response.status}` }),
    };
  }, [clientRef, syncedRef]);

  const loadRuns = useCallback<Store['loadRuns']>(async botId => {
    const bot = botsRef.current.find(row => row.id === botId);
    if (bot?.nativeBinding?.provider === 'muse') {
      return listMuseTaskRuns(bot.nativeBinding.accountId);
    }
    if (bot?.nativeBinding?.provider === 'cue') {
      return [];
    }
    const active = clientRef.current;
    if (!active) throw new BridgeError(t('请先连接服务器。'));
    return active.runs(botId);
  }, [botsRef, clientRef]);

  const loadRunMessages = useCallback<Store['loadRunMessages']>(async (botId, sessionId) => {
    const active = clientRef.current;
    if (!active) throw new BridgeError(t('请先连接服务器。'));
    return toMessages(`run:${sessionId}`, botId, await active.messages(botId, sessionId));
  }, [clientRef]);

  return {
    loadSessions,
    loadHistory,
    loadMonitor,
    loadTranscript,
    loadTodos,
    saveDescription,
    autoTagBot,
    loadJobs,
    createJob,
    jobAction,
    loadBotTools,
    saveBotMcpServer,
    deleteBotMcpServer,
    loadPushRelay,
    savePushRelay,
    testPushRelay,
    loadRuns,
    loadRunMessages,
  };
}
