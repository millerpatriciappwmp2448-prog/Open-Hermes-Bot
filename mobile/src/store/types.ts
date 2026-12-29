import type {
  BridgeClient,
  BridgeDevice,
  BridgeHealth,
  BridgeModels,
  BridgeSession,
  BridgeToolCatalog,
  HistoryPage,
  JobAction,
  JobInput,
  PushRelayConfig,
  ServerMonitor,
  TranscriptPage,
} from '../api';
import type { BloubShape } from '../bloubFrames';
import type { ChatPreferences } from '../chatPreferences';
import type {
  CodexChat,
  CodexMessagesResponse,
  CodexSidebar,
  CodexSupervisorStatus,
  CodexWatchSpec,
  DesktopHiveRoom,
  DesktopHiveRoomSummary,
  HostAgentsResponse,
} from '../codexSupervisor';
import type { Attachment, Bot, Message, MessageArtifact, MessageKind, Prefs, Thread } from '../data';
import type { ModelRef } from '../modelSelection';
import type { MuseInteractivePrompt } from '../museNative';
import type { NativeBinding } from '../nativeAgents';
import type { Schedule } from '../schedules';

export type Toggles = {
  haptics: boolean;
};

export type ConnectionStatus = 'offline' | 'connecting' | 'connected' | 'error';

export type Connection = {
  status: ConnectionStatus;
  /** The bridge's address, as typed and as normalized. */
  url: string;
  device: string;
  error?: string;
  health?: BridgeHealth;
  /** Primary profile's server default, for the connection summary only. */
  model: string;
  provider: string;
};

export type NewBot = {
  name: string;
  shape: BloubShape;
  color: string;
  model: string;
  section?: string;
  selectedModel?: ModelRef | null;
  nativeBinding?: NativeBinding;
};

export type NewGroup = {
  name: string;
  members: string[];
  model: string;
  nativeMembers?: NativeBinding[];
};

export type Outgoing = {
  text: string;
  kind?: MessageKind;
  attachment?: Attachment;
  duration?: string;
  wireText?: string;
  ephemeralSecret?: boolean;
  retryMessageId?: string;
  retryFailedMessageId?: string;
};

export type Saved = {
  url: string;
  token: string;
  device: string;
};

export type ActiveVoiceCall = {
  threadId: string;
  expandNonce: number;
  incomingReminder?: string;
};

export type NativePendingEntry = {
  threadId: string;
  botId: string;
  prompt: string;
  sent?: boolean;
  echoed: boolean;
  assistantId: string;
  text: string;
  lastDeltaAt?: number;
  resolve?: (text: string) => void;
  reject?: (error: Error) => void;
};

export type MusePendingEntry = {
  threadId: string;
  botId: string;
  assistantId: string;
  text: string;
  accountId: string;
  sessionId: string;
  userMessageId?: string;
  acknowledged?: boolean;
  messageIds?: Record<string, string>;
  assistantTexts?: Record<string, string>;
  assistantArtifacts?: Record<string, MessageArtifact[]>;
  doneIds?: Set<string>;
  seenEventKeys?: Set<string>;
  lastEventSequence?: number;
  lastActivity?: string;
  lastDeltaAt?: number;
  lastRenderAt?: number;
  lastBackfillReply?: string;
  backfillStableCount?: number;
  toolHistory?: { name: string; status: 'running' | 'done' }[];
  earlyEvents?: { accountId?: string; requestId: string; line: string }[];
  resolve?: (text: string) => void;
  reject?: (error: Error) => void;
  doneTimer?: ReturnType<typeof setTimeout>;
  fallbackTimer?: ReturnType<typeof setTimeout>;
  flushTimer?: ReturnType<typeof setTimeout>;
};

export type Store = {
  bots: Bot[];
  threads: Thread[];
  messages: Record<string, Message[]>;
  toggles: Toggles;
  toggle: (key: keyof Toggles) => void;
  prefs: Prefs;
  setPref: <K extends keyof Prefs>(key: K, value: Prefs[K]) => void;

  connection: Connection;
  connect: (url: string, code: string) => Promise<void>;
  disconnect: () => Promise<void>;
  refresh: () => Promise<void>;
  /** Try the saved pairing again after the bridge or Tailscale was away. */
  retry: () => Promise<void>;
  devices: BridgeDevice[];
  revokeDevice: (id: string) => Promise<void>;
  modelOptions: Record<string, BridgeModels>;
  modelPicks: Record<string, ModelRef>;
  refreshModels: (botId: string) => Promise<void>;
  selectModel: (botId: string, model: ModelRef | null) => Promise<void>;
  chatPreferences: Record<string, ChatPreferences>;
  saveChatPreferences: (botId: string, value: Partial<ChatPreferences>) => Promise<void>;
  setViewingThread: (threadId: string | null) => void;
  loadSessions: (botId: string) => Promise<BridgeSession[]>;
  loadHistory: (botId: string, offset: number) => Promise<HistoryPage>;
  loadTranscript: (botId: string, sessionId: string, offset: number) => Promise<TranscriptPage>;
  loadMonitor: () => Promise<ServerMonitor>;
  loadCodexStatus: () => Promise<CodexSupervisorStatus>;
  withLinkedAccounts: <T>(run: (accounts: BridgeClient['linkedAccounts']) => Promise<T>) => Promise<T>;
  loadCodexChats: (cursor?: string) => Promise<CodexSidebar>;
  loadCodexMessages: (threadId: string, includeDetails?: boolean) => Promise<CodexMessagesResponse>;
  loadCodexAgents: () => Promise<HostAgentsResponse>;
  loadCodexAgentThreads: (agent: string) => Promise<{ agent: string; hostName: string; readOnly: boolean; threads: CodexChat[] }>;
  loadCodexAgentMessages: (agent: string, threadId: string) => Promise<CodexMessagesResponse>;
  sendCodexAgentMessage: (input: { agent: string; threadId?: string; prompt: string; model?: string; cwd?: string; permissionMode?: import('../codexSupervisor').HivePermissionMode; reasoningEffort?: import('../codexSupervisor').HiveReasoningEffort | ''; attachments?: Array<{ name: string; mime?: string; path: string }>; allowFork?: boolean }) => Promise<{ status: string; reply?: string; sessionId?: string; conversationId?: string; jobId?: string; doing?: string; liveText?: string }>;
  loadDesktopHiveRunning: () => Promise<import('../codexSupervisor').HiveRunningResponse>;
  uploadDesktopHiveFile: (input: { name: string; mimeType: string; base64: string }) => Promise<{ ok: boolean; name: string; mime: string; path: string; size: number }>;
  listDesktopHiveFiles: (input: { cwd: string; relPath?: string }) => Promise<{ cwd: string; relPath: string; parentRelPath: string; entries: import('../codexSupervisor').HiveWorkspaceEntry[] }>;
  readDesktopHiveFile: (input: { cwd: string; relPath: string }) => Promise<import('../codexSupervisor').HiveFileReadResult>;
  revertDesktopHiveFile: (input: { cwd: string; relPath: string }) => Promise<{ ok: boolean; cwd: string; relPath: string }>;
  pollCodexAgentJob: (jobId: string) => Promise<{ jobId: string; status: 'running' | 'done' | 'error' | 'aborted'; doing?: string; liveText?: string; reply?: string; sessionId?: string; conversationId?: string; error?: string; code?: string; reason?: string; canFork?: boolean }>;
  stopCodexAgentJob: (input: { jobId?: string; agent?: string; threadId?: string }) => Promise<{ ok: boolean; stopped: boolean; stoppedJobIds?: string[]; status?: string }>;
  loadDesktopHiveRooms: () => Promise<{ hostName: string; rooms: DesktopHiveRoomSummary[] }>;
  loadDesktopHiveWorkspaces: () => Promise<{ hostName: string; homeDir?: string; workspaces: import('../codexSupervisor').HiveWorkspace[] }>;
  desktopHiveWorkspacesAction: (input: { action: 'browse' | 'add' | 'remove'; path?: string; name?: string }) => Promise<{
    hostName: string;
    currentPath?: string;
    parentPath?: string;
    entries?: Array<{ name: string; path: string }>;
    workspaces?: import('../codexSupervisor').HiveWorkspace[];
    workspace?: import('../codexSupervisor').HiveWorkspace;
    removed?: boolean;
  }>;
  createDesktopHiveRoom: (input: import('../codexSupervisor').CreateDesktopHiveRoomInput) => Promise<{ room: DesktopHiveRoom }>;
  getDesktopHiveRoom: (roomId: string) => Promise<{ room: DesktopHiveRoom }>;
  sayDesktopHiveRoom: (roomId: string, text: string, toSeatIds?: string[], attachments?: Array<{ name: string; mime?: string; path: string }>) => Promise<{ room: DesktopHiveRoom }>;
  addDesktopHiveRoomTask: (roomId: string, title: string, assigneeSeatId?: string, details?: string) => Promise<{ room: DesktopHiveRoom }>;
  stopDesktopHiveRoom: (roomId: string) => Promise<{ room: DesktopHiveRoom }>;
  updateDesktopHiveSeat: (input: {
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
  }) => Promise<{ room: DesktopHiveRoom }>;
  taskActionDesktopHiveRoom: (input: { roomId: string; taskId: string; action: 'reassign' | 'note'; assigneeSeatId?: string; note?: string }) => Promise<{ room: DesktopHiveRoom }>;
  answerAskDesktopHiveRoom: (input: { roomId: string; askId?: string; decision: 'allow' | 'allow_room' | 'deny' | 'answer' | 'allow_all'; text?: string }) => Promise<{ room: DesktopHiveRoom }>;
  runDesktopSecondLook: (input: { selfAgent: string; reviewers: string[]; contextSummary: string; focus?: string; cwd?: string }) => Promise<import('../codexSupervisor').SecondLookResult>;
  deleteCodexAgentThread: (agent: string, threadId: string) => Promise<{ deleted: boolean; removedCount?: number }>;
  deleteDesktopHiveRoom: (roomId: string) => Promise<{ deleted: boolean }>;
  sendCodexMessage: (threadId: string, prompt: string, allowFork?: boolean) => Promise<{ status: string; reply?: string; sessionId?: string; jobId?: string; doing?: string; liveText?: string }>;
  startCodexWatch: (spec: CodexWatchSpec) => Promise<CodexSupervisorStatus>;
  pauseCodexWatch: () => Promise<CodexSupervisorStatus>;
  /** Read the agent's task list for a chat's session from Hermes. */
  loadTodos: (threadId: string) => Promise<void>;

  botById: (id: string) => Bot | undefined;
  threadById: (id: string) => Thread | undefined;

  addBot: (input: NewBot) => Promise<string>;
  updateBot: (id: string, patch: Partial<Pick<Bot, 'name' | 'shape' | 'color' | 'avatarStyle' | 'tag' | 'section'>>) => Promise<void>;
  removeBot: (id: string) => Promise<void>;
  /** Write what the bot is for into its SOUL.md; it applies from its next session. */
  saveDescription: (botId: string, text: string) => Promise<void>;
  setBotPermissions: (botId: string, values: { crossSpace?: boolean; manageCreated?: boolean; coordinator?: boolean }) => Promise<void>;
  /** Ask the server to summarise the description into a short role tag. */
  autoTagBot: (botId: string) => Promise<void>;
  loadJobs: (botId: string) => Promise<Schedule[]>;
  createJob: (botId: string, input: JobInput) => Promise<void>;
  jobAction: (botId: string, jobId: string, action: JobAction | 'delete') => Promise<void>;
  loadBotTools: (botId: string) => Promise<BridgeToolCatalog>;
  saveBotMcpServer: (botId: string, name: string, spec: { enabled?: boolean; url?: string; command?: string; args?: string[]; description?: string }) => Promise<BridgeToolCatalog>;
  deleteBotMcpServer: (botId: string, name: string) => Promise<BridgeToolCatalog>;
  loadPushRelay: () => Promise<PushRelayConfig>;
  savePushRelay: (config: PushRelayConfig) => Promise<PushRelayConfig>;
  testPushRelay: (config: PushRelayConfig) => Promise<{ ok: boolean; status?: number; error?: string }>;
  /** Sessions written by scheduled runs, newest first. */
  loadRuns: (botId: string) => Promise<BridgeSession[]>;
  loadRunMessages: (botId: string, sessionId: string) => Promise<Message[]>;
  loadNativeHistory: (threadId: string) => Promise<void>;
  reloadNativeBindings: () => Promise<void>;
  setNativeBotTarget: (botId: string, targetId: string) => Promise<void>;
  createNativeBotSession: (botId: string) => Promise<void>;
  deleteNativeBotSession: (botId: string, sessionId: string) => Promise<void>;
  refreshNativeBotTargets: (botId: string) => Promise<void>;
  listNativeBotTargets: (botId: string) => Promise<Array<{ id: string; name: string; sessionId: string; isPrimary?: boolean; description?: string }>>;

  addGroup: (input: NewGroup) => Promise<string>;
  updateGroup: (id: string, patch: Partial<Pick<Thread, 'name' | 'members' | 'nativeMembers' | 'nativeGroupMode'>>) => Promise<string>;
  leaveGroup: (id: string) => Promise<void>;

  setModel: (threadId: string, model: string) => void;
  togglePin: (threadId: string) => Promise<void>;
  pinnedOrder: string[];
  reorderPinned: (orderedIds: string[]) => Promise<void>;
  refreshThreadMessages: (threadId: string) => Promise<void>;
  markRead: (threadId: string) => void;
  markUnread: (threadId: string) => void;
  removeThread: (threadId: string) => Promise<void>;
  clearThread: (threadId: string) => Promise<void>;
  clearGroupMessages?: (threadId: string) => Promise<void>;
  clearGroupGoalPreview?: (threadId: string, clearedGoal: string) => void;

  send: (threadId: string, payload: Outgoing) => void;
  /** Stop the reply being written; the part already received stays. */
  stop: (threadId: string) => void;
  react: (threadId: string, messageId: string, emoji: string) => void;
  removeMessage: (threadId: string, messageId: string) => void;
  musePromptsForAccount: (accountId: string) => MuseInteractivePrompt[];
  dismissMusePrompt: (accountId: string, promptId: string, extraAliases?: string[]) => void;
  refreshMusePrompts: (accountId: string) => Promise<void>;
  clearLocalCache?: () => Promise<{ freedBytes: number; remainingBytes: number; keptCount: number }>;
  activeCall?: ActiveVoiceCall | null;
  startVoiceCall?: (threadId: string, opts?: { incomingReminder?: string }) => void;
  endVoiceCall?: () => void;
};
