import { useCallback, useMemo } from 'react';
import type { BridgeClient } from '../api';
import type { CodexWatchSpec } from '../codexSupervisor';

export function useCodexBridge(bridgeCall: <T>(run: (active: BridgeClient) => Promise<T>) => Promise<T>) {
  const withLinkedAccounts = useCallback(
    <T,>(run: (accounts: BridgeClient['linkedAccounts']) => Promise<T>) =>
      bridgeCall(active => run(active.linkedAccounts)),
    [bridgeCall],
  );
  const loadCodexStatus = useCallback(() => bridgeCall(active => active.codexStatus()), [bridgeCall]);
  const loadCodexChats = useCallback((cursor?: string) => bridgeCall(active => active.codexChats(cursor)), [bridgeCall]);
  const loadCodexMessages = useCallback(
    (threadId: string, includeDetails = false) => bridgeCall(active => active.codexMessages(threadId, includeDetails)),
    [bridgeCall],
  );
  const loadCodexAgents = useCallback(() => bridgeCall(active => active.codexAgents()), [bridgeCall]);
  const loadCodexAgentThreads = useCallback(
    (agent: string) => bridgeCall(active => active.codexAgentThreads(agent)),
    [bridgeCall],
  );
  const loadCodexAgentMessages = useCallback(
    (agent: string, threadId: string) => bridgeCall(active => active.codexAgentMessages(agent, threadId)),
    [bridgeCall],
  );
  const sendCodexMessage = useCallback(
    (threadId: string, prompt: string) => bridgeCall(active => active.codexSend(threadId, prompt)),
    [bridgeCall],
  );
  const startCodexWatch = useCallback(
    (spec: CodexWatchSpec) => bridgeCall(active => active.startCodexWatch(spec)),
    [bridgeCall],
  );
  const pauseCodexWatch = useCallback(() => bridgeCall(active => active.pauseCodexWatch()), [bridgeCall]);

  return useMemo(() => ({
    withLinkedAccounts,
    loadCodexStatus,
    loadCodexChats,
    loadCodexMessages,
    loadCodexAgents,
    loadCodexAgentThreads,
    loadCodexAgentMessages,
    sendCodexMessage,
    startCodexWatch,
    pauseCodexWatch,
  }), [
    withLinkedAccounts,
    loadCodexStatus,
    loadCodexChats,
    loadCodexMessages,
    loadCodexAgents,
    loadCodexAgentThreads,
    loadCodexAgentMessages,
    sendCodexMessage,
    startCodexWatch,
    pauseCodexWatch,
  ]);
}
