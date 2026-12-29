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
  const loadDesktopHiveRunning = useCallback(() => bridgeCall(active => active.codexHiveRunning()), [bridgeCall]);
  const loadCodexAgentThreads = useCallback(
    (agent: string) => bridgeCall(active => active.codexAgentThreads(agent)),
    [bridgeCall],
  );
  const loadCodexAgentMessages = useCallback(
    (agent: string, threadId: string) => bridgeCall(active => active.codexAgentMessages(agent, threadId)),
    [bridgeCall],
  );
  const sendCodexAgentMessage = useCallback(
    (input: { agent: string; threadId?: string; prompt: string; model?: string; cwd?: string; permissionMode?: import('../codexSupervisor').HivePermissionMode; reasoningEffort?: import('../codexSupervisor').HiveReasoningEffort | ''; attachments?: Array<{ name: string; mime?: string; path: string }>; allowFork?: boolean }) =>
      bridgeCall(active => active.codexAgentSend(input)),
    [bridgeCall],
  );
  const uploadDesktopHiveFile = useCallback(
    (input: { name: string; mimeType: string; base64: string }) =>
      bridgeCall(active => active.codexHiveUpload(input)),
    [bridgeCall],
  );
  const listDesktopHiveFiles = useCallback(
    (input: { cwd: string; relPath?: string }) =>
      bridgeCall(active => active.codexHiveFilesList(input)),
    [bridgeCall],
  );
  const readDesktopHiveFile = useCallback(
    (input: { cwd: string; relPath: string }) =>
      bridgeCall(active => active.codexHiveFilesRead(input)),
    [bridgeCall],
  );
  const revertDesktopHiveFile = useCallback(
    (input: { cwd: string; relPath: string }) =>
      bridgeCall(active => active.codexHiveFilesRevert(input)),
    [bridgeCall],
  );
  const pollCodexAgentJob = useCallback(
    (jobId: string) => bridgeCall(active => active.codexAgentJob(jobId)),
    [bridgeCall],
  );
  const stopCodexAgentJob = useCallback(
    (input: { jobId?: string; agent?: string; threadId?: string }) =>
      bridgeCall(active => active.codexAgentStop(input)),
    [bridgeCall],
  );
  const loadDesktopHiveRooms = useCallback(() => bridgeCall(active => active.codexHiveRooms()), [bridgeCall]);
  const loadDesktopHiveWorkspaces = useCallback(() => bridgeCall(active => active.codexHiveWorkspaces()), [bridgeCall]);
  const desktopHiveWorkspacesAction = useCallback(
    (input: { action: 'browse' | 'add' | 'remove'; path?: string; name?: string }) =>
      bridgeCall(active => active.codexHiveWorkspacesAction(input)),
    [bridgeCall],
  );
  const createDesktopHiveRoom = useCallback(
    (input: import('../codexSupervisor').CreateDesktopHiveRoomInput) =>
      bridgeCall(active => active.codexHiveRoomCreate(input)),
    [bridgeCall],
  );
  const getDesktopHiveRoom = useCallback((roomId: string) => bridgeCall(active => active.codexHiveRoomGet(roomId)), [bridgeCall]);
  const sayDesktopHiveRoom = useCallback(
    (roomId: string, text: string, toSeatIds?: string[], attachments?: Array<{ name: string; mime?: string; path: string }>) =>
      bridgeCall(active => active.codexHiveRoomSay(roomId, text, toSeatIds, attachments)),
    [bridgeCall],
  );
  const addDesktopHiveRoomTask = useCallback(
    (roomId: string, title: string, assigneeSeatId?: string, details?: string) =>
      bridgeCall(active => active.codexHiveRoomTask(roomId, title, assigneeSeatId, details)),
    [bridgeCall],
  );
  const stopDesktopHiveRoom = useCallback((roomId: string) => bridgeCall(active => active.codexHiveRoomStop(roomId)), [bridgeCall]);
  const updateDesktopHiveSeat = useCallback(
    (input: {
      roomId: string;
      seatId: string;
      action: 'mode' | 'model' | 'effort' | 'workspace' | 'add' | 'rebind' | 'swap' | 'remove' | 'rename';
      permissionMode?: import('../codexSupervisor').HivePermissionMode;
      reasoningEffort?: import('../codexSupervisor').HiveReasoningEffort | '';
      workspaceCwd?: string;
      useWorktree?: boolean;
      reset?: boolean;
      agentId?: string;
      label?: string;
      model?: string;
    }) =>
      bridgeCall(active => active.codexHiveRoomSeat(input)),
    [bridgeCall],
  );
  const taskActionDesktopHiveRoom = useCallback(
    (input: { roomId: string; taskId: string; action: 'reassign' | 'note'; assigneeSeatId?: string; note?: string }) =>
      bridgeCall(active => active.codexHiveRoomTaskAction(input)),
    [bridgeCall],
  );
  const answerAskDesktopHiveRoom = useCallback(
    (input: { roomId: string; askId?: string; decision: 'allow' | 'allow_room' | 'deny' | 'answer' | 'allow_all'; text?: string }) =>
      bridgeCall(active => active.codexHiveRoomAsk(input)),
    [bridgeCall],
  );
  const runDesktopSecondLook = useCallback(
    (input: { selfAgent: string; reviewers: string[]; contextSummary: string; focus?: string; cwd?: string }) =>
      bridgeCall(active => active.codexAgentSecondLook(input)),
    [bridgeCall],
  );
  const deleteCodexAgentThread = useCallback(
    (agent: string, threadId: string) => bridgeCall(active => active.codexAgentDelete(agent, threadId)),
    [bridgeCall],
  );
  const deleteDesktopHiveRoom = useCallback((roomId: string) => bridgeCall(active => active.codexHiveRoomDelete(roomId)), [bridgeCall]);
  const sendCodexMessage = useCallback(
    (threadId: string, prompt: string, allowFork?: boolean) => bridgeCall(active => active.codexSend(threadId, prompt, allowFork)),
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
    loadDesktopHiveRunning,
    loadCodexAgentThreads,
    loadCodexAgentMessages,
    sendCodexAgentMessage,
    uploadDesktopHiveFile,
    listDesktopHiveFiles,
    readDesktopHiveFile,
    revertDesktopHiveFile,
    pollCodexAgentJob,
    stopCodexAgentJob,
    loadDesktopHiveRooms,
    loadDesktopHiveWorkspaces,
    desktopHiveWorkspacesAction,
    createDesktopHiveRoom,
    getDesktopHiveRoom,
    sayDesktopHiveRoom,
    addDesktopHiveRoomTask,
    stopDesktopHiveRoom,
    updateDesktopHiveSeat,
    taskActionDesktopHiveRoom,
    answerAskDesktopHiveRoom,
    runDesktopSecondLook,
    deleteCodexAgentThread,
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
    loadDesktopHiveRunning,
    loadCodexAgentThreads,
    loadCodexAgentMessages,
    sendCodexAgentMessage,
    uploadDesktopHiveFile,
    listDesktopHiveFiles,
    readDesktopHiveFile,
    revertDesktopHiveFile,
    pollCodexAgentJob,
    stopCodexAgentJob,
    loadDesktopHiveRooms,
    loadDesktopHiveWorkspaces,
    desktopHiveWorkspacesAction,
    createDesktopHiveRoom,
    getDesktopHiveRoom,
    sayDesktopHiveRoom,
    addDesktopHiveRoomTask,
    stopDesktopHiveRoom,
    updateDesktopHiveSeat,
    taskActionDesktopHiveRoom,
    answerAskDesktopHiveRoom,
    runDesktopSecondLook,
    deleteCodexAgentThread,
    deleteDesktopHiveRoom,
    sendCodexMessage,
    startCodexWatch,
    pauseCodexWatch,
  ]);
}
