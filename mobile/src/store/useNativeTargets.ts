import { useCallback, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import { BridgeError } from '../api';
import type { cueNative as CueNativeType } from '../cueNative';
import type { Bot, Message, Thread } from '../data';
import { t } from '../i18n';
import { isMuseLazySessionId } from '../museNative';
import {
  readNativeAccountTargets,
  refreshNativeAccountQuota,
  updateNativeBindingTarget,
} from '../nativeAgents';
import { withUpdatedGroupMemberBinding } from '../nativeGroup';
import { refreshCueAccountTargets } from '../providers/cueProvider';
import type { Store } from './types';

export function useNativeTargets(deps: {
  botsRef: MutableRefObject<Bot[]>;
  nativeHistoryGeneration: MutableRefObject<Record<string, number>>;
  nativeHistoryLoader: MutableRefObject<(threadId: string) => Promise<void>>;
  setMessages: Dispatch<SetStateAction<Record<string, Message[]>>>;
  setBots: Dispatch<SetStateAction<Bot[]>>;
  setThreads: Dispatch<SetStateAction<Thread[]>>;
  reloadNativeBindings: () => Promise<void>;
  cueNative: typeof CueNativeType;
}) {
  const {
    botsRef,
    nativeHistoryGeneration,
    nativeHistoryLoader,
    setMessages,
    setBots,
    setThreads,
    reloadNativeBindings,
    cueNative,
  } = deps;

  const refreshNativeQuotaInBackground = useCallback(
    (provider: 'cue' | 'muse', accountId: string) => {
      void refreshNativeAccountQuota(provider, accountId)
        .then(updated => {
          if (updated) return reloadNativeBindings();
        })
        .catch(() => undefined);
    },
    [reloadNativeBindings],
  );

  const setNativeBotTarget = useCallback<Store['setNativeBotTarget']>(
    async (botId, targetId) => {
      const binding = botsRef.current.find(bot => bot.id === botId)?.nativeBinding;
      if (!binding) throw new BridgeError(t('找不到已绑定的账号。'));
      const updated = await updateNativeBindingTarget(botId, targetId);
      if (!updated?.sessionId) throw new BridgeError(t('所选会话已不存在，请刷新账号后重试。'));
      nativeHistoryGeneration.current[`bot:${botId}`] = (nativeHistoryGeneration.current[`bot:${botId}`] || 0) + 1;
      setMessages(current => ({ ...current, [`bot:${botId}`]: [] }));
      setBots(current =>
        current.map(bot =>
          bot.id === botId ? { ...bot, nativeBinding: updated, session: updated.sessionId!.slice(0, 8) } : bot,
        ),
      );
      setThreads(current =>
        current.map(thread =>
          thread.kind === 'bot' && thread.botId === botId
            ? { ...thread, sessionId: updated.sessionId, preview: t('会话已切换，正在同步历史。') }
            : thread.kind === 'group'
              ? withUpdatedGroupMemberBinding(thread, updated)
              : thread,
        ),
      );
      await nativeHistoryLoader.current(`bot:${botId}`);
    },
    [botsRef, nativeHistoryGeneration, nativeHistoryLoader, setMessages, setBots, setThreads],
  );

  const createNativeBotSession = useCallback<Store['createNativeBotSession']>(
    async botId => {
      const bot = botsRef.current.find(row => row.id === botId);
      if (bot?.nativeBinding?.provider !== 'muse') throw new BridgeError(t('只有 Muse 支持在此创建新会话。'));
      const { createMuseBindingSession } = await import('../nativeAgents');
      const updated = await createMuseBindingSession(botId);
      if (!updated?.sessionId) throw new BridgeError(t('Muse 未返回有效会话 ID，未切换当前 Bot。'));
      nativeHistoryGeneration.current[`bot:${botId}`] = (nativeHistoryGeneration.current[`bot:${botId}`] || 0) + 1;
      setMessages(current => ({ ...current, [`bot:${botId}`]: [] }));
      setBots(current =>
        current.map(row =>
          row.id === botId ? { ...row, nativeBinding: updated, session: updated.sessionId!.slice(0, 8) } : row,
        ),
      );
      setThreads(current =>
        current.map(thread =>
          thread.kind === 'bot' && thread.botId === botId
            ? { ...thread, sessionId: updated.sessionId, preview: t('已创建 Muse 会话，正在同步。') }
            : thread.kind === 'group'
              ? withUpdatedGroupMemberBinding(thread, updated)
              : thread,
        ),
      );
      await nativeHistoryLoader.current(`bot:${botId}`);
    },
    [botsRef, nativeHistoryGeneration, nativeHistoryLoader, setMessages, setBots, setThreads],
  );

  const deleteNativeBotSession = useCallback<Store['deleteNativeBotSession']>(
    async (botId, sessionId) => {
      const bot = botsRef.current.find(row => row.id === botId);
      if (bot?.nativeBinding?.provider !== 'muse') throw new BridgeError(t('只有 Muse 支持删除分会话。'));
      const wasActive = bot.nativeBinding.sessionId === sessionId || bot.nativeBinding.agentId === sessionId;
      const { deleteMuseBindingSession } = await import('../nativeAgents');
      const updated = await deleteMuseBindingSession(botId, sessionId);
      if (wasActive && updated?.sessionId) {
        nativeHistoryGeneration.current[`bot:${botId}`] = (nativeHistoryGeneration.current[`bot:${botId}`] || 0) + 1;
        setMessages(current => ({ ...current, [`bot:${botId}`]: [] }));
        setBots(current =>
          current.map(row =>
            row.id === botId ? { ...row, nativeBinding: updated, session: updated.sessionId!.slice(0, 8) } : row,
          ),
        );
        setThreads(current =>
          current.map(thread =>
            thread.kind === 'bot' && thread.botId === botId
              ? { ...thread, sessionId: updated.sessionId, preview: t('会话已切换，正在同步历史。') }
              : thread.kind === 'group'
                ? withUpdatedGroupMemberBinding(thread, updated)
                : thread,
          ),
        );
        if (!isMuseLazySessionId(updated.sessionId)) {
          await nativeHistoryLoader.current(`bot:${botId}`).catch(() => undefined);
        }
      }
      await reloadNativeBindings();
    },
    [botsRef, nativeHistoryGeneration, nativeHistoryLoader, setMessages, setBots, setThreads, reloadNativeBindings],
  );

  const refreshNativeBotTargets = useCallback<Store['refreshNativeBotTargets']>(
    async botId => {
      const binding = botsRef.current.find(row => row.id === botId)?.nativeBinding;
      if (!binding) return;
      const quotaTask = refreshNativeAccountQuota(binding.provider, binding.accountId, { force: true }).catch(() => false);
      if (binding.provider === 'cue') {
        await refreshCueAccountTargets({ cueNative }, binding.accountId);
      } else {
        const { refreshMuseAccountTargets } = await import('../nativeAgents');
        await refreshMuseAccountTargets(binding.accountId);
      }
      await quotaTask;
      await reloadNativeBindings();
    },
    [botsRef, cueNative, reloadNativeBindings],
  );

  const listNativeBotTargets = useCallback<Store['listNativeBotTargets']>(
    async botId => {
      const binding = botsRef.current.find(row => row.id === botId)?.nativeBinding;
      if (!binding) return [];
      return readNativeAccountTargets(binding.provider, binding.accountId);
    },
    [botsRef],
  );

  return {
    refreshNativeQuotaInBackground,
    setNativeBotTarget,
    createNativeBotSession,
    deleteNativeBotSession,
    refreshNativeBotTargets,
    listNativeBotTargets,
  };
}
