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
  const sendCodexAgentMessage = useCallback(
    (input: { agent: string; threadId?: string; prompt: string; model?: string; cwd?: string }) =>
      bridgeCall(active => active.codexAgentSend(input)),
    [bridgeCall],
  );
  const loadDesktopHiveRooms = useCallback(() => bridgeCall(active => active.codexHiveRooms()), [bridgeCall]);
  const createDesktopHiveRoom = useCallback(
    (input: { title: string; mode: 'collaborate' | 'each'; members: Array<{ agentId: string; sessionId?: string; sessionTitle?: string; label?: string; role?: string; model?: string }>; goal?: string }) =>
      bridgeCall(active => active.codexHiveRoomCreate(input)),
    [bridgeCall],
  );
  const getDesktopHiveRoom = useCallback((roomId: string) => bridgeCall(active => active.codexHiveRoomGet(roomId)), [bridgeCall]);
  const sayDesktopHiveRoom = useCallback(
    (roomId: string, text: string, toSeatIds?: string[]) => bridgeCall(active => active.codexHiveRoomSay(roomId, text, toSeatIds)),
    [bridgeCall],
  );
  const addDesktopHiveRoomTask = useCallback(
    (roomId: string, title: string, assigneeSeatId?: string, details?: string) =>
      bridgeCall(active => active.codexHiveRoomTask(roomId, title, assigneeSeatId, details)),
    [bridgeCall],
  );
  const deleteDesktopHiveRoom = useCallback((roomId: string) => bridgeCall(active => active.codexHiveRoomDelete(roomId)), [bridgeCall]);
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
    sendCodexAgentMessage,
    loadDesktopHiveRooms,
    createDesktopHiveRoom,
    getDesktopHiveRoom,
    sayDesktopHiveRoom,
    addDesktopHiveRoomTask,
    deleteDesktopHiveRoom,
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
    sendCodexAgentMessage,
    loadDesktopHiveRooms,
    createDesktopHiveRoom,
    getDesktopHiveRoom,
    sayDesktopHiveRoom,
    addDesktopHiveRoomTask,
    deleteDesktopHiveRoom,
    sendCodexMessage,
    startCodexWatch,
    pauseCodexWatch,
  ]);
}
