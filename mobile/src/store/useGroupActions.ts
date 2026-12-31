import { useCallback, useEffect, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import { BridgeError, type BridgeClient } from '../api';
import type { Bot, Message, Thread } from '../data';
import { t } from '../i18n';
import { clearInterruptedGroupTurns } from '../nativeGroup';
import {
  buildNativeGroupSnapshotPayload,
  groupThread,
  previewOf,
  slug,
  uniqueId,
} from './helpers';
import type { Saved, Store } from './types';

export function useGroupActions(params: {
  bots: Bot[];
  threads: Thread[];
  messages: Record<string, Message[]>;
  clientRef: MutableRefObject<BridgeClient | null>;
  syncedRef: MutableRefObject<string | null>;
  savedRef: MutableRefObject<Saved | null>;
  revisionsRef: MutableRefObject<Record<string, number>>;
  threadsRef: MutableRefObject<Thread[]>;
  messagesRef: MutableRefObject<Record<string, Message[]>>;
  botsRef: MutableRefObject<Bot[]>;
  nativeGroupsRestoredRef: MutableRefObject<boolean>;
  nativeGroupsHydrated: boolean;
  setThreads: Dispatch<SetStateAction<Thread[]>>;
  setMessages: Dispatch<SetStateAction<Record<string, Message[]>>>;
  invalidateSync: () => void;
  retireThread: (id: string) => void;
  writeNativeGroupSnapshot: (payload: ReturnType<typeof buildNativeGroupSnapshotPayload>) => Promise<void>;
  removeNativeGroupSnapshot: (id: string) => Promise<void>;
}) {
  const {
    bots,
    threads,
    messages,
    clientRef,
    syncedRef,
    savedRef,
    revisionsRef,
    threadsRef,
    messagesRef,
    botsRef,
    nativeGroupsRestoredRef,
    nativeGroupsHydrated,
    setThreads,
    setMessages,
    invalidateSync,
    retireThread,
    writeNativeGroupSnapshot,
    removeNativeGroupSnapshot,
  } = params;

  const addGroup = useCallback<Store['addGroup']>(
    async ({ name, members, model, nativeMembers }) => {
      const label = name.trim() || t('团队');
      const active = clientRef.current;
      // A group containing direct Cue/Muse accounts is a local native group.
      // It must never be sent to the Hermes bridge, which cannot impersonate
      // those accounts and would otherwise produce a misleading API group.
      if ((nativeMembers?.length || 0) > 0 || members.some(memberId => botsRef.current.find(bot => bot.id === memberId)?.nativeBinding)) {
        if (members.length && (!active || syncedRef.current === null)) throw new BridgeError(t('混合群还包含 Hermes 智能体，请先连接 Hermes 服务。'));
        const id = uniqueId(`${slug(label)}-group`, threadsRef.current.map(thread => thread.id));
        const firstNative = nativeMembers?.[0];
        const firstHermes = bots.find(bot => bot.id === members[0]);
        const subtitle = t('{0} 个智能体 · 原生账号群组', { '0': members.length + (nativeMembers?.length || 0) });
        const thread: Thread = {
          id,
          kind: 'group',
          botId: firstHermes?.id || firstNative?.id || '',
          name: label,
          preview: t('已创建原生账号群组。'),
          time: t('刚刚'),
          threadModel: model,
          members,
          nativeMembers,
          localGroup: true,
          nativeGroupMode: 'auto',
          subtitle,
        };
        threadsRef.current = [thread, ...threadsRef.current];
        setThreads(threadsRef.current);
        setMessages(current => ({ ...current, [id]: [] }));
        if (nativeGroupsRestoredRef.current) {
          void writeNativeGroupSnapshot(buildNativeGroupSnapshotPayload(threadsRef.current, messages, botsRef.current)).catch(() => undefined);
        }
        return id;
      }
      if (active || savedRef.current) {
        if (!active || syncedRef.current === null) throw new BridgeError(t('请先连接服务器。'));
        const group = await active.createGroup({ name: label, members });
        if (clientRef.current !== active) throw new BridgeError(t('连接已改变，请重试。'));
        invalidateSync();
        revisionsRef.current[group.id] = (revisionsRef.current[group.id] || 0) + 1;
        const revision = revisionsRef.current[group.id];
        threadsRef.current = [groupThread(group, []), ...threadsRef.current.filter(row => row.id !== group.id)];
        setThreads(threadsRef.current);
        setMessages(current => ({ ...current, [group.id]: [] }));
        const rows = await active.groupMessages(group.id).catch(() => undefined);
        if (clientRef.current !== active) throw new BridgeError(t('连接已改变，请重试。'));
        if (rows && revisionsRef.current[group.id] === revision && threadsRef.current.some(row => row.id === group.id)) {
          setThreads(current => current.map(row => row.id === group.id ? { ...row, preview: previewOf(rows, t('暂无会话')) } : row));
          setMessages(current => ({ ...current, [group.id]: rows }));
        }
        return group.id;
      }
      const id = uniqueId(
        `${slug(label)}-group`,
        threads.map(thread => thread.id),
      );
      const first = bots.find(bot => bot.id === members[0]);
      setThreads(current => [
        {
          id,
          kind: 'group',
          botId: members[0] ?? '',
          name: label,
          preview: t('{0} · 已创建演示群组。', { '0': first?.name ?? t('智能体') }),
          time: t('刚刚'),
          threadModel: model,
          members,
          subtitle: t('{0} 个智能体 · 各自独立会话', { '0': members.length }),
        },
        ...current,
      ]);
      setMessages(current => ({ ...current, [id]: [] }));
      return id;
    },
    [bots, threads, messages, clientRef, syncedRef, savedRef, revisionsRef, threadsRef, botsRef, nativeGroupsRestoredRef, setThreads, setMessages, invalidateSync, writeNativeGroupSnapshot],
  );

  const updateGroup = useCallback<Store['updateGroup']>(async (id, patch) => {
    const thread = threadsRef.current.find(row => row.id === id);
    if (!thread) throw new BridgeError(t('此会话已不存在'));
    if (thread.groupId) {
      const active = clientRef.current;
      if (!active || syncedRef.current === null) throw new BridgeError(t('请先连接服务器。'));
      const group = await active.updateGroup(thread.groupId, patch);
      if (clientRef.current !== active) throw new BridgeError(t('连接已改变，请重试。'));
      invalidateSync();
      retireThread(id);
      if (group.id !== id) retireThread(group.id);
      const revision = revisionsRef.current[group.id];
      threadsRef.current = threadsRef.current.map(row => row.id === id
        ? { ...groupThread(group, []), pinned: row.pinned, preview: row.preview, time: row.time } : row);
      setThreads(threadsRef.current);
      setMessages(current => { const next = { ...current }; delete next[id]; next[group.id] = current[id] || []; return next; });
      const rows = await active.groupMessages(group.id).catch(() => undefined);
      if (clientRef.current !== active) throw new BridgeError(t('连接已改变，请重试。'));
      if (rows && revisionsRef.current[group.id] === revision && threadsRef.current.some(row => row.id === group.id)) {
        setThreads(current => current.map(row => row.id === group.id ? { ...row, preview: previewOf(rows, t('暂无会话')) } : row));
        setMessages(current => ({ ...current, [group.id]: rows }));
      }
      return group.id;
    }
    if (thread.localGroup || thread.nativeMembers?.length || patch.nativeMembers !== undefined || patch.nativeGroupMode !== undefined) {
      const nextMembers = patch.members ?? thread.members ?? [];
      const nextNative = patch.nativeMembers ?? thread.nativeMembers ?? [];
      if (nextMembers.length + nextNative.length < 2) throw new BridgeError(t('群组至少需要两个智能体。'));
      const updated: Thread = {
        ...thread,
        ...patch,
        ...(patch.members !== undefined || patch.nativeMembers !== undefined ? { nativeGroupPendingMembers: [] } : {}),
        members: nextMembers,
        nativeMembers: nextNative,
        localGroup: true,
        botId: nextMembers[0] || nextNative[0]?.id || '',
        subtitle: t('{0} 个智能体 · 原生账号群组', { '0': nextMembers.length + nextNative.length }),
      };
      threadsRef.current = threadsRef.current.map(row => row.id === id ? updated : row);
      setThreads(threadsRef.current);
      if (thread.localGroup && nativeGroupsRestoredRef.current) {
        void writeNativeGroupSnapshot(buildNativeGroupSnapshotPayload(threadsRef.current, messagesRef.current, botsRef.current)).catch(() => undefined);
      }
      return id;
    }
    setThreads(current =>
      current.map(row =>
        row.id === id
          ? {
              ...row,
              ...patch,
              subtitle:
                patch.members && patch.members.length > 0
                  ? t('{0} 个智能体 · 各自独立会话', { '0': patch.members.length })
                  : row.subtitle,
            }
          : row,
      ),
    );
    return id;
  }, [clientRef, syncedRef, revisionsRef, threadsRef, messagesRef, botsRef, nativeGroupsRestoredRef, setThreads, setMessages, invalidateSync, retireThread, writeNativeGroupSnapshot]);

  useEffect(() => {
    if (!nativeGroupsRestoredRef.current || !nativeGroupsHydrated) return;
    const groups = threads.filter(thread => thread.kind === 'group' && thread.nativeGroupPendingMembers?.length);
    if (!groups.length) return;
    const repaired = new Map(groups.map(group => [group.id, clearInterruptedGroupTurns(group)]));
    threadsRef.current = threadsRef.current.map(thread => repaired.get(thread.id) || thread);
    setThreads(threadsRef.current);
    void writeNativeGroupSnapshot(buildNativeGroupSnapshotPayload(threadsRef.current, messagesRef.current, botsRef.current)).catch(() => undefined);
  }, [threads, nativeGroupsHydrated, nativeGroupsRestoredRef, threadsRef, messagesRef, botsRef, setThreads, writeNativeGroupSnapshot]);

  const leaveGroup = useCallback<Store['leaveGroup']>(async id => {
    const thread = threadsRef.current.find(row => row.id === id);
    if (thread?.localGroup) await removeNativeGroupSnapshot(id);
    if (thread?.groupId) {
      const active = clientRef.current;
      if (!active || syncedRef.current === null) throw new BridgeError(t('请先连接服务器。'));
      await active.deleteGroup(thread.groupId);
      if (clientRef.current !== active) throw new BridgeError(t('连接已改变，请重试。'));
    }
    invalidateSync();
    retireThread(id);
    threadsRef.current = threadsRef.current.filter(thread => thread.id !== id);
    setThreads(threadsRef.current);
    setMessages(current => {
      const next = { ...current };
      delete next[id];
      return next;
    });
  }, [clientRef, syncedRef, threadsRef, setThreads, setMessages, invalidateSync, retireThread, removeNativeGroupSnapshot]);

  return { addGroup, updateGroup, leaveGroup };
}
