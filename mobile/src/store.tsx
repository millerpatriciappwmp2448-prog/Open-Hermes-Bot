import { t, useTranslation, localeTag } from './i18n';
import { localizeDemo } from './i18n/demo';
import { modelForTurn, readModelPick, withModelPick, type ModelRef } from './modelSelection';
import { profileNameFor } from './botNames';
import type { CodexChat, CodexChatMessage, CodexSidebar, CodexSupervisorStatus, CodexWatchSpec } from './codexSupervisor';
import { readChatPreferences, withChatPreferences, sessionsForBot, type ChatPreferences } from './chatPreferences';
import { readSchedules, type Schedule } from './schedules';
import { sameTodos, type TodoItem } from './taskDock';
import { watchTurn, type TurnWatch, type RunSnapshot } from './turnRecovery';
import { createReplyNotifier, type ReplyNotice } from './replyNotifications';
import { createReplySpeaker } from './replySpeech';
import { maxSpeechLength, speakReply, stopReplySpeech } from './speechDevice';
import { installReplyNotificationHandler, notificationAccess, presentReplyNotification } from './notificationDevice';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { AppState, Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import {
  BOTS,
  MESSAGES,
  PREFS,
  THREADS,
  DEFAULT_MODEL,
  type Attachment,
  type Bot,
  type Message,
  type MessageArtifact,
  type MessageKind,
  type Prefs,
  type Thread,
} from './data';
import type { BloubShape } from './bloubFrames';
import { attachMuseBindingSession, autoEnsureBindingsForConnectedAccounts, canonicalizeNativeBindings, nativeQuotaLabel, persistNativeBinding, readCrossSpaceMuseSessionId, readNativeBindings, readNativeAccount, readNativeAccountTargets, refreshNativeAccountQuota, removeNativeBinding, saveCrossSpaceMuseSessionId, updateNativeBindingCrossSpace, updateNativeBotPresentation, updateNativeBindingTarget, updateNativeBindingsForAccount, type NativeBinding } from './nativeAgents';
import { applyNativeProxyConfig, readNativeProxyConfig } from './nativeProxy';
import {
  cueNative,
  deleteCueSchedule,
  listCueSchedules,
  prepareCueAttachment,
  toggleCueSchedule,
  type CueUploadedAttachment,
} from './cueNative';
import { parseCueHistory, parseCueSocketEvent } from './cueAdapter';
import { addMuseGatewayListener, createMuseAccountSession, deleteMuseSchedule, isMuseLazySessionId, listMuseAccountSessions, listMuseApprovals, listMuseSchedules, listMuseTaskRuns, mergeNativeHistoryMessages, museNative, museNodeId, museJson, prepareMuseAttachmentItem, runMuseSchedule, museEventName, museEventText, museEventArtifacts, museEventPayload, museEventSessionId, museEventUserMessageId, museEventMessageId, museEventTimestampMs, museEventSequence, museEventActivityCode, museActivityBusy, museTurnCanSettle, museEventToolInfo, museActivityLabelKey, museHistoryEvents, museStreamAck, museStreamAckError, museAssistantReplyAfterAck, museHistoryTurnStatus, museEventInteractivePrompts, museWidgetCompletedId, type MuseChatItem, type MuseInteractivePrompt } from './museNative';
import { readNativeGroupSnapshot, removeNativeGroupSnapshot, writeNativeGroupSnapshot } from './nativeGroupStorage';
import { canonicalizeNativeGroupBindings, clearInterruptedGroupTurns, groupHasEnoughMembers, nativeGroupHostSessionKey, nativeGroupMuseSessionId, NATIVE_GROUP_TURN_LIMIT, runNativeGroupRound, withUpdatedGroupMemberBinding, withoutGroupMember } from './nativeGroup';
import { createNativeQueueAbortSignal, withNativeSessionQueue } from './nativeSessionQueue';
import { buildNativeRelayAgents, createNativeRelayLoop, extractCrossSpaceHermesTarget, formatCrossSpacePromptForNative } from './nativeRelay';
import { normalizeDepartmentName, readLocalBotSections, registerDepartment, writeLocalBotSection } from './departments';
import { normalizeEpochSec, relativeTime } from './time';
export { relativeTime };
import { clearHermesHostSnapshot, KEEP_RECENT_MESSAGES_ON_CLEAN, pruneLocalCacheKeepingRecent, readHermesSnapshot, writeHermesSnapshot } from './hermesCache';
import { normalizePushRelayConfig, readLocalPushRelay, writeLocalPushRelay } from './pushRelay';


function museReplyText(body: string): string {
  const candidates: unknown[] = [];
  try { candidates.push(JSON.parse(body)); } catch {
    for (const line of body.split(/\r?\n/).map(value => value.trim()).filter(Boolean)) {
      try { candidates.push(JSON.parse(line)); } catch { /* ignore non-JSON framing */ }
    }
  }
  const visit = (value: unknown): string => {
    if (!value || typeof value !== 'object') return '';
    const row = value as Record<string, unknown>;
    for (const key of ['text', 'content', 'text_append', 'message']) if (typeof row[key] === 'string' && row[key]) return String(row[key]);
    for (const key of ['delta', 'event', 'payload', 'data', 'result']) { const nested = visit(row[key]); if (nested) return nested; }
    return '';
  };
  return candidates.map(visit).filter(Boolean).join('');
}

const MUSE_CHAT_CAPABILITIES = ['hotel_results', 'chat_cancel', 'delta_stream', 'custom_reactions', 'custom_reactions_facebook_thumbs_up_v1'];

function withGroupMemberTimeout<T>(promise: Promise<T>, memberName: string, onTimeout?: () => void): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => { onTimeout?.(); reject(new Error(`${memberName} 回复超时。`)); }, 120_000);
    promise.then(value => { clearTimeout(timer); resolve(value); }, error => { clearTimeout(timer); reject(error); });
  });
}

function createLivenessWatchdog(
  getLastActivityAt: () => number,
  onTimeout: () => void,
  idleMs: number,
  maxMs = 300_000,
): () => void {
  const startedAt = Date.now();
  let stopped = false;
  const interval = setInterval(() => {
    if (stopped) return;
    const now = Date.now();
    const last = Math.max(startedAt, getLastActivityAt() || startedAt);
    if (now - last >= idleMs || now - startedAt >= maxMs) {
      stopped = true;
      clearInterval(interval);
      onTimeout();
    }
  }, 10_000);
  if (typeof interval === 'object' && interval && typeof (interval as { unref?: () => void }).unref === 'function') {
    (interval as { unref: () => void }).unref();
  }
  return () => {
    stopped = true;
    clearInterval(interval);
  };
}

function isTransientMuseGatewayError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error || '');
  if (!msg) return false;
  if (/401|403|412|owner_rv|cvm_disabled|重新登录|登录已过期|已停止|abort/i.test(msg)) return false;
  return /socket|websocket|connection|reset|closed|broken|timeout|timed out|超时|通道已关闭|通道已断开|重置|连接等待已取消|HTTP 50[234]|gateway/i.test(msg);
}

function cuePendingKey(accountId: string, sessionId: string): string {
  return `${accountId}::${sessionId}`;
}

function canonicalNativeBindings(rows: NativeBinding[]): NativeBinding[] {
  return canonicalizeNativeBindings(rows);
}

function nativeBindingToBot(binding: NativeBinding): Bot {
  return {
    id: binding.id,
    name: binding.name,
    shape: binding.avatarShape || 'cercle' as BloubShape,
    color: binding.avatarColor || '#8b5cf6',
    avatarStyle: binding.avatarStyle,
    role: binding.provider === 'cue' ? 'Cue' : 'Muse',
    session: binding.sessionId?.slice(0, 8) || '',
    section: binding.section,
    permissions: {
      crossSpace: binding.crossSpace !== false,
      manageCreated: false,
    },
    nativeBinding: binding,
  };
}

function relayDeviceIdFor(device: string, token: string): string {
  let hash = 2166136261;
  for (let i = 0; i < token.length; i++) {
    hash ^= token.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const cleanDevice = (device || 'iphone').trim().replace(/[^a-zA-Z0-9._-]+/g, '-').slice(0, 32) || 'iphone';
  return `${cleanDevice}-${(hash >>> 0).toString(16)}`;
}
import {
  BridgeError,
  bridgeHealth,
  bridgePair,
  createBridgeClient,
  normalizeUrl,
  type BridgeBot,
  type BridgeClient,
  type BridgeDevice,
  type BridgeHealth,
  type BridgeModels,
  type BridgeSession,
  type BridgeToolCatalog,
  type PushRelayConfig,
  type JobAction,
  type JobInput,
  type HistoryPage,
  type TranscriptPage,
  type ServerMonitor,
  type BridgeRun,
  type BridgeGroup,
  type BridgeGroupRun,
  type GroupRunRef,
  type NativeRelayRequest,
} from './api';

/**
 * What the app knows while it runs.
 *
 * Two lives, one store. Without a bridge the screens draw the sample the app
 * shipped with. Once a phone is paired, the bots, the conversations and the
 * transcripts come from Hermes — and a message sent here is a real turn. The
 * bridge's address and this phone's token are the only things kept on the
 * device; everything said stays on the host.
 */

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

type NewBot = { name: string; shape: BloubShape; color: string; model: string; section?: string; selectedModel?: ModelRef | null; nativeBinding?: NativeBinding };
type NewGroup = { name: string; members: string[]; model: string; nativeMembers?: NativeBinding[] };
type Outgoing = {
  text: string;
  kind?: MessageKind;
  attachment?: Attachment;
  duration?: string;
};

type Store = {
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
  loadCodexMessages: (threadId: string) => Promise<{ messages: CodexChatMessage[]; status: string; turnStatus: string | null }>;
  sendCodexMessage: (threadId: string, prompt: string) => Promise<{ status: string }>;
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

  send: (threadId: string, payload: Outgoing) => void;
  /** Stop the reply being written; the part already received stays. */
  stop: (threadId: string) => void;
  react: (threadId: string, messageId: string, emoji: string) => void;
  removeMessage: (threadId: string, messageId: string) => void;
  musePromptsForAccount: (accountId: string) => MuseInteractivePrompt[];
  dismissMusePrompt: (accountId: string, promptId: string) => void;
  refreshMusePrompts: (accountId: string) => Promise<void>;
  clearLocalCache?: () => Promise<{ freedBytes: number; remainingBytes: number; keptCount: number }>;
};

const StoreContext = createContext<Store | null>(null);

function slug(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'bot'
  );
}

function uniqueId(base: string, taken: string[]): string {
  if (!taken.includes(base)) return base;
  let index = 2;
  while (taken.includes(`${base}-${index}`)) index += 1;
  return `${base}-${index}`;
}

function groupThread(group: BridgeGroup, rows: Message[], existingPinned = false): Thread {
  const lastActivityAt = normalizeEpochSec(group.lastActive) || undefined;
  return { id: group.id, groupId: group.id, kind: 'group', name: group.name,
    botId: group.members[0]?.bot || '', members: group.members.map(member => member.bot),
    memberSessions: Object.fromEntries(group.members.map(member => [member.bot, member.sessionId])),
    pinned: existingPinned,
    preview: previewOf(rows, t('暂无会话')),
    lastActivityAt,
    time: relativeTime(lastActivityAt), threadModel: '',
    subtitle: t('{0} 个智能体 · 各自独立会话', { '0': group.members.length }) };
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url.replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
  }
}

/* ------------------------------------------------------------- the token */

const KEEP = 'hermes.bridge';

type Saved = { url: string; token: string; device: string };

let keychain: typeof import('expo-secure-store') | null = null;
try {
  // SecureStore is the Keychain on iOS. The browser has none of it, so the
  // token lives in memory there — and a reload asks for the code again.
  keychain = require('expo-secure-store');
} catch {
  keychain = null;
}

async function readSaved(): Promise<Saved | null> {
  if (!keychain) return null;
  try {
    const raw = await keychain.getItemAsync(KEEP);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed?.url || !parsed?.token) return null;
    return { url: String(parsed.url), token: String(parsed.token), device: String(parsed.device || '') };
  } catch {
    return null;
  }
}

async function writeSaved(value: Saved | null): Promise<void> {
  if (!keychain) return;
  try {
    if (value) await keychain.setItemAsync(KEEP, JSON.stringify(value));
    else await keychain.deleteItemAsync(KEEP);
  } catch {
    // The Keychain refused: the session works, it just will not survive a
    // restart.
  }
}

/* ------------------------------------------------------------ the shapes */

function toBot(raw: BridgeBot): Bot {
  return {
    id: raw.id,
    name: raw.name,
    shape: (raw.shape || 'cercle') as BloubShape,
    color: raw.color || '#8b5cf6',
    role: raw.primary ? t("默认") : 'Hermes',
    session: raw.profile === 'default' ? '' : raw.profile.slice(0, 4),
    description: raw.role || '',
    tag: raw.tag || '',
    primary: raw.primary,
    capabilities: raw.capabilities || [],
    tagAuto: raw.tagAuto === true,
    createdBy: raw.createdBy || '',
    permissions: {
      crossSpace: raw.permissions?.crossSpace === true,
      manageCreated: raw.permissions?.manageCreated === true,
      coordinator: raw.permissions?.coordinator === true,
    },
  };
}

function toMessages(threadId: string, botId: string, rows: { role: string; content: string }[]): Message[] {
  const out: Message[] = [];
  rows.forEach((row, index) => {
    if (row.role !== 'user' && row.role !== 'assistant') return;
    if (!row.content) return;
    out.push({
      id: `${threadId}:${index}`,
      from: row.role === 'user' ? 'user' : botId,
      text: row.content,
    });
  });
  return out;
}

function previewOf(rows: Message[], fallback: string): string {
  const last = [...rows].reverse().find((message) => message.text.trim());
  if (!last) return fallback;
  return last.text.replace(/\s+/g, ' ').trim().slice(0, 90);
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const { language } = useTranslation();
  const demo = useRef({
    bots: Object.values(BOTS),
    threads: THREADS,
    messages: MESSAGES,
  });

  const [bots, setBots] = useState<Bot[]>(demo.current.bots);
  const [threads, setThreads] = useState<Thread[]>(demo.current.threads);
  const [messages, setMessages] = useState<Record<string, Message[]>>(demo.current.messages);
  const [prefs, setPrefs] = useState<Prefs>(PREFS);
  const [toggles, setToggles] = useState<Toggles>({
    haptics: true,
  });
  const [connection, setConnection] = useState<Connection>({
    status: 'offline',
    url: '',
    device: '',
    model: '',
    provider: '',
  });
  const [devices, setDevices] = useState<BridgeDevice[]>([]);
  const [modelOptions, setModelOptions] = useState<Record<string, BridgeModels>>({});
  const [modelPicks, setModelPicks] = useState<Record<string, ModelRef>>({});
  const [pinnedOrder, setPinnedOrder] = useState<string[]>([]);
  const pinnedOrderRef = useRef<string[]>([]);
  const localPinnedRef = useRef<Record<string, boolean>>({});
  const snapshotCacheTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const nativeBotsLoaded = useRef(false);
  const nativeGroupsRestored = useRef(false);
  const [nativeGroupsHydrated, setNativeGroupsHydrated] = useState(false);
  const [appActive, setAppActive] = useState(() => !AppState.currentState || AppState.currentState === 'active');
  const relayWasActiveRef = useRef(false);
  const [chatPreferences, setChatPreferences] = useState<Record<string, ChatPreferences>>({});
  const chatPreferencesRef = useRef(chatPreferences);
  const viewingThreadRef = useRef<string | null>(null);
  const optionsRef = useRef(modelOptions);
  const picksRef = useRef(modelPicks);
  const profilesRef = useRef<Record<string, string>>({});
  const modelWrites = useRef<Promise<unknown>>(Promise.resolve());

  const client = useRef<BridgeClient | null>(null);
  const savedRef = useRef<Saved | null>(null);
  const turnsRef = useRef<Record<string, () => void>>({});
  const watchesRef = useRef<Record<string, TurnWatch>>({});
  const revisionsRef = useRef<Record<string, number>>({});
  const syncRef = useRef<{ key: string; work: Promise<void> } | null>(null);
  const syncGeneration = useRef(0);
  const nativeHistoryGeneration = useRef<Record<string, number>>({});
  const nativeHistoryLoader = useRef<(threadId: string) => Promise<void>>(async () => undefined);
  const threadsRef = useRef<Thread[]>(threads);
  const messagesRef = useRef<Record<string, Message[]>>(messages);
  const botsRef = useRef<Bot[]>(bots);
  const modelRefreshedAtRef = useRef<Record<string, number>>({});
  const pendingBotCreatesRef = useRef<Record<string, Promise<{ botId: string; sessionId?: string } | undefined>>>({});
  const nativePendingRef = useRef<Record<string, { threadId: string; botId: string; prompt: string; sent?: boolean; echoed: boolean; assistantId: string; text: string; lastDeltaAt?: number; resolve?: (text: string) => void; reject?: (error: Error) => void }>>({});
  const musePendingRef = useRef<Record<string, {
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
  }>>({});
  const museEventHandlerRef = useRef<(event: { accountId?: string; requestId: string; line: string }) => void>(() => {});
  const museSubscriptionsRef = useRef<Set<string>>(new Set());
  const museSubscriptionInFlightRef = useRef<Record<string, Promise<string>>>({});
  const [musePromptsByAccount, setMusePromptsByAccount] = useState<Record<string, MuseInteractivePrompt[]>>({});
  const museIdleSyncTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  botsRef.current = bots;

  const upsertMusePrompts = useCallback((accountId: string, incoming: MuseInteractivePrompt[], opts?: { replaceApprovals?: boolean }) => {
    const cleanAcc = String(accountId || '').trim();
    if (!cleanAcc) return;
    if (!incoming.length && !opts?.replaceApprovals) return;
    setMusePromptsByAccount(current => {
      let prev = current[cleanAcc] || [];
      if (opts?.replaceApprovals) {
        prev = prev.filter(p => p.kind !== 'approval');
      }
      const byId = new Map<string, MuseInteractivePrompt>();
      for (const item of prev) byId.set(item.id, item);
      for (const item of incoming) byId.set(item.id, item);
      const nextList = Array.from(byId.values());
      return { ...current, [cleanAcc]: nextList };
    });
  }, []);

  const musePromptsForAccount = useCallback((accountId: string) => {
    return musePromptsByAccount[String(accountId || '').trim()] || [];
  }, [musePromptsByAccount]);

  const dismissMusePrompt = useCallback((accountId: string, promptId: string) => {
    const cleanAcc = String(accountId || '').trim();
    if (!cleanAcc) return;
    setMusePromptsByAccount(current => {
      const existing = current[cleanAcc];
      if (!existing?.length) return current;
      const next = existing.filter(item => item.id !== promptId);
      if (next.length === existing.length) return current;
      return { ...current, [cleanAcc]: next };
    });
  }, []);

  const refreshMusePrompts = useCallback(async (accountId: string) => {
    const cleanAcc = String(accountId || '').trim();
    if (!cleanAcc) return;
    const approvals = await listMuseApprovals(cleanAcc).catch(() => []);
    const prompts: MuseInteractivePrompt[] = approvals
      .filter(ap => !ap.status || ap.status.toLowerCase() === 'pending')
      .map(ap => ({
        kind: 'approval' as const,
        id: `approval:${ap.id}`,
        accountId: cleanAcc,
        approvalId: ap.id,
        title: ap.title,
        ...(ap.summary ? { summary: ap.summary, reason: ap.summary } : {}),
        ...(ap.connector ? { host: ap.connector } : {}),
        decisionOptions: ['allow_once', 'allow_session', 'deny'],
      }));
    upsertMusePrompts(cleanAcc, prompts, { replaceApprovals: true });
  }, [upsertMusePrompts]);

  const nativeBindingPreview = (binding: NativeBinding) => {
    const host = binding.accountEmail || (binding.provider === 'cue' ? 'cue.im' : 'muse.ai');
    const quota = nativeQuotaLabel(binding.quota);
    return `${t('手机独立直连')} · ${host}${quota ? ` · ${quota}` : ''}`;
  };

  const reloadNativeBindings = useCallback(async () => {
    const rows = await readNativeBindings();
    const canonicalRows = canonicalNativeBindings(rows);
    const byId = new Map(rows.map(binding => [binding.id, binding]));
    setBots(current => {
      const updated = current.map(bot => {
        const binding = bot.nativeBinding ? byId.get(bot.nativeBinding.id) : undefined;
        if (!binding) return bot;
        return {
          ...bot,
          name: binding.name,
          section: binding.section,
          shape: binding.avatarShape || bot.shape,
          color: binding.avatarColor || bot.color,
          avatarStyle: binding.avatarStyle ?? bot.avatarStyle,
          permissions: {
            crossSpace: binding.crossSpace !== false,
            manageCreated: false,
          },
          nativeBinding: binding,
        };
      });
      const existing = new Set(updated.map(bot => bot.id));
      const additions = canonicalRows.filter(binding => !existing.has(binding.id)).map(nativeBindingToBot);
      const next = additions.length ? [...updated, ...additions] : updated;
      botsRef.current = next;
      return next;
    });
    setThreads(current => {
      const updated = current.map(thread => {
        if (thread.kind === 'bot') {
          const bot = botsRef.current.find(item => item.id === thread.botId);
          const binding = (bot?.nativeBinding ? byId.get(bot.nativeBinding.id) : undefined) || byId.get(thread.botId);
          return binding ? { ...thread, name: binding.name, section: binding.section, sessionId: binding.sessionId || thread.sessionId, preview: nativeBindingPreview(binding) } : thread;
        }
        const nativeMembers = (thread.nativeMembers || []).map(member => byId.get(member.id) || member);
        return nativeMembers.length ? { ...thread, nativeMembers } : thread;
      });
      const existingIds = new Set(updated.map(thread => thread.id));
      const additions = canonicalRows.filter(binding => !existingIds.has(`bot:${binding.id}`)).map(binding => ({
        id: `bot:${binding.id}`,
        kind: 'bot' as const,
        botId: binding.id,
        name: binding.name,
        section: binding.section,
        preview: nativeBindingPreview(binding),
        time: '',
        threadModel: '',
        sessionId: binding.sessionId,
      }));
      const next = additions.length ? [...additions, ...updated] : updated;
      threadsRef.current = next;
      return next;
    });
  }, []);

  const refreshNativeQuotaInBackground = useCallback((provider: 'cue' | 'muse', accountId: string) => {
    void refreshNativeAccountQuota(provider, accountId).then(updated => {
      if (updated) return reloadNativeBindings();
    }).catch(() => undefined);
  }, [reloadNativeBindings]);

  const setNativeBotTarget = useCallback<Store['setNativeBotTarget']>(async (botId, targetId) => {
    const binding = botsRef.current.find(bot => bot.id === botId)?.nativeBinding;
    if (!binding) throw new BridgeError(t('找不到已绑定的账号。'));
    const updated = await updateNativeBindingTarget(botId, targetId);
    if (!updated?.sessionId) throw new BridgeError(t('所选会话已不存在，请刷新账号后重试。'));
    nativeHistoryGeneration.current[`bot:${botId}`] = (nativeHistoryGeneration.current[`bot:${botId}`] || 0) + 1;
    setMessages(current => ({ ...current, [`bot:${botId}`]: [] }));
    setBots(current => current.map(bot => bot.id === botId ? { ...bot, nativeBinding: updated, session: updated.sessionId!.slice(0, 8) } : bot));
    setThreads(current => current.map(thread => thread.kind === 'bot' && thread.botId === botId
      ? { ...thread, sessionId: updated.sessionId, preview: t('会话已切换，正在同步历史。') }
      : thread.kind === 'group' ? withUpdatedGroupMemberBinding(thread, updated) : thread));
    await nativeHistoryLoader.current(`bot:${botId}`);
  }, []);

  const createNativeBotSession = useCallback<Store['createNativeBotSession']>(async botId => {
    const bot = botsRef.current.find(row => row.id === botId);
    if (bot?.nativeBinding?.provider !== 'muse') throw new BridgeError(t('只有 Muse 支持在此创建新会话。'));
    const { createMuseBindingSession } = await import('./nativeAgents');
    const updated = await createMuseBindingSession(botId);
    if (!updated?.sessionId) throw new BridgeError(t('Muse 未返回有效会话 ID，未切换当前 Bot。'));
    nativeHistoryGeneration.current[`bot:${botId}`] = (nativeHistoryGeneration.current[`bot:${botId}`] || 0) + 1;
    setMessages(current => ({ ...current, [`bot:${botId}`]: [] }));
    setBots(current => current.map(row => row.id === botId ? { ...row, nativeBinding: updated, session: updated.sessionId!.slice(0, 8) } : row));
    setThreads(current => current.map(thread => thread.kind === 'bot' && thread.botId === botId
      ? { ...thread, sessionId: updated.sessionId, preview: t('已创建 Muse 会话，正在同步。') }
      : thread.kind === 'group' ? withUpdatedGroupMemberBinding(thread, updated) : thread));
    await nativeHistoryLoader.current(`bot:${botId}`);
  }, []);

  const deleteNativeBotSession = useCallback<Store['deleteNativeBotSession']>(async (botId, sessionId) => {
    const bot = botsRef.current.find(row => row.id === botId);
    if (bot?.nativeBinding?.provider !== 'muse') throw new BridgeError(t('只有 Muse 支持删除分会话。'));
    const wasActive = bot.nativeBinding.sessionId === sessionId || bot.nativeBinding.agentId === sessionId;
    const { deleteMuseBindingSession } = await import('./nativeAgents');
    const updated = await deleteMuseBindingSession(botId, sessionId);
    if (wasActive && updated?.sessionId) {
      nativeHistoryGeneration.current[`bot:${botId}`] = (nativeHistoryGeneration.current[`bot:${botId}`] || 0) + 1;
      setMessages(current => ({ ...current, [`bot:${botId}`]: [] }));
      setBots(current => current.map(row => row.id === botId ? { ...row, nativeBinding: updated, session: updated.sessionId!.slice(0, 8) } : row));
      setThreads(current => current.map(thread => thread.kind === 'bot' && thread.botId === botId
        ? { ...thread, sessionId: updated.sessionId, preview: t('会话已切换，正在同步历史。') }
        : thread.kind === 'group' ? withUpdatedGroupMemberBinding(thread, updated) : thread));
      if (!isMuseLazySessionId(updated.sessionId)) {
        await nativeHistoryLoader.current(`bot:${botId}`).catch(() => undefined);
      }
    }
    await reloadNativeBindings();
  }, [reloadNativeBindings]);

  const refreshNativeBotTargets = useCallback<Store['refreshNativeBotTargets']>(async botId => {
    const binding = botsRef.current.find(row => row.id === botId)?.nativeBinding;
    if (!binding) return;
    const quotaTask = refreshNativeAccountQuota(binding.provider, binding.accountId, { force: true }).catch(() => false);
    if (binding.provider === 'cue') {
      const { markPrimaryCueAgents, parseCueAgents, parseCueOrchestratorAgent, preserveCueAgentPresentation } = await import('./cueAdapter');
      const { cueNative: native } = await import('./cueNative');
      const [active, accounts] = await Promise.all([readNativeAccount('cue'), SecureStore.getItemAsync('hermes.cue.accounts')]);
      const saved = accounts ? (JSON.parse(accounts) as Array<{ accountId: string; agents?: import('./cueAdapter').CueAgentPresentation[] }>).find(row => row.accountId === binding.accountId) : undefined;
      const [response, orchestratorRes] = await Promise.all([
        native.request(binding.accountId, '/agents.v1.AgentsService/ListAgents', 'POST', JSON.stringify({ limit: 100 })),
        native.request(binding.accountId, '/orchestrator.v1.OrchestratorService/GetSession', 'POST', JSON.stringify({ createIfNotExists: false })).catch(() => ({ status: 0, body: '{}' })),
      ]);
      if (response.status < 200 || response.status >= 300) throw new BridgeError(t('Cue Agent 列表刷新失败。'));
      const orchestratorAgent = orchestratorRes.status >= 200 && orchestratorRes.status < 300
        ? (() => { try { return parseCueOrchestratorAgent(JSON.parse(orchestratorRes.body)); } catch { return null; } })()
        : null;
      const agents = markPrimaryCueAgents(parseCueAgents(JSON.parse(response.body)), orchestratorAgent);
      const previous = saved?.agents || (active?.accountId === binding.accountId ? active.agents || [] : []);
      const merged = preserveCueAgentPresentation(agents, binding.accountId, binding.accountId, previous);
      await updateNativeBindingsForAccount('cue', binding.accountId, { agents: merged });
      const registry = accounts ? JSON.parse(accounts) as Array<Record<string, any>> : [];
      const nextAccounts = [...registry.filter(row => row.accountId !== binding.accountId), { ...(saved || (active?.accountId === binding.accountId ? active : {})), accountId: binding.accountId, agents: merged }];
      await SecureStore.setItemAsync('hermes.cue.accounts', JSON.stringify(nextAccounts));
    } else {
      const { refreshMuseAccountTargets } = await import('./nativeAgents');
      await refreshMuseAccountTargets(binding.accountId);
    }
    await quotaTask;
    await reloadNativeBindings();
  }, [reloadNativeBindings]);

  const listNativeBotTargets = useCallback<Store['listNativeBotTargets']>(async botId => {
    const binding = botsRef.current.find(row => row.id === botId)?.nativeBinding;
    if (!binding) return [];
    return readNativeAccountTargets(binding.provider, binding.accountId);
  }, []);

  useEffect(() => {
    if (nativeBotsLoaded.current) return;
    nativeBotsLoaded.current = true;
    void readNativeProxyConfig().then(applyNativeProxyConfig).catch(() => undefined);
    void autoEnsureBindingsForConnectedAccounts()
      .catch(() => undefined)
      .then(() => Promise.all([readNativeBindings(), readNativeGroupSnapshot(), readLocalBotSections(), readHermesSnapshot()]))
      .then(([rows, snapshot, localSections, hermesSnap]) => {
      const canonicalRows = canonicalNativeBindings(rows);
      const groups = canonicalizeNativeGroupBindings(snapshot.threads.map(clearInterruptedGroupTurns), rows);
      localPinnedRef.current = { ...hermesSnap.localPinned, ...localPinnedRef.current };
      if (!pinnedOrderRef.current.length && hermesSnap.pinnedOrder.length) {
        pinnedOrderRef.current = hermesSnap.pinnedOrder;
        setPinnedOrder(hermesSnap.pinnedOrder);
      }
      const applyLocalSections = syncedRef.current === null && Object.keys(localSections).length > 0;
      setBots(current => {
        const hydrated = applyLocalSections
          ? current.map(bot => (!bot.nativeBinding && localSections[bot.id] && !bot.section ? { ...bot, section: localSections[bot.id] } : bot))
          : current;
        const existing = new Set(hydrated.map(bot => bot.id));
        const additions = canonicalRows.filter(binding => !existing.has(binding.id)).map(nativeBindingToBot);
        return additions.length ? [...hydrated, ...additions] : hydrated;
      });
      setThreads(current => {
        const hydrated = applyLocalSections
          ? current.map(thread => (thread.kind === 'bot' && localSections[thread.botId] && !thread.section ? { ...thread, section: localSections[thread.botId] } : thread))
          : current;
        const existing = new Set([...hydrated, ...groups].map(thread => thread.id));
        const additions = canonicalRows.filter(binding => !existing.has(`bot:${binding.id}`)).map(binding => {
          const cachedMsgs = hermesSnap.messages[`bot:${binding.id}`];
          const lastCached = cachedMsgs?.length ? cachedMsgs[cachedMsgs.length - 1] : undefined;
          const cachedEpoch = normalizeEpochSec(lastCached?.createdAt);
          return {
            id: `bot:${binding.id}`,
            kind: 'bot' as const,
            botId: binding.id,
            name: binding.name,
            section: binding.section,
            pinned: localPinnedRef.current[`bot:${binding.id}`] === true,
            preview: lastCached?.text ? lastCached.text.replace(/\s+/g, ' ').trim().slice(0, 90) : nativeBindingPreview(binding),
            lastActivityAt: cachedEpoch || undefined,
            time: cachedEpoch ? relativeTime(cachedEpoch) : '',
            threadModel: '',
            sessionId: binding.sessionId,
          };
        });
        const currentIds = new Set(hydrated.map(thread => thread.id));
        const restoredGroups = groups
          .filter(group => !currentIds.has(group.id))
          .map(group => ({ ...group, pinned: localPinnedRef.current[group.id] ?? group.pinned }));
        const next = [...additions, ...restoredGroups, ...hydrated];
        threadsRef.current = next;
        return next;
      });
      setMessages(current => {
        const next = { ...current };
        groups.forEach(group => { next[group.id] = snapshot.messages[group.id] || next[group.id] || []; });
        for (const binding of canonicalRows) {
          const tid = `bot:${binding.id}`;
          if ((!next[tid] || !next[tid].length) && hermesSnap.messages[tid]?.length) {
            next[tid] = hermesSnap.messages[tid];
          }
        }
        return next;
      });
      setNativeGroupsHydrated(true);
      nativeGroupsRestored.current = true;
    }).catch(() => undefined);
  }, []);
  const connectionRef = useRef(connection);
  /** The pairing this phone last synced with; a later failed refresh keeps it usable. */
  const syncedRef = useRef<string | null>(null);
  const currentReply = useCallback((reply: Pick<ReplyNotice, 'host' | 'threadId' | 'botId' | 'sessionId'>) => {
    const isNativeHost = reply.host === 'native:muse' || reply.host === 'native:cue';
    if (!isNativeHost && client.current?.baseUrl !== reply.host) return false;
    const thread = threadsRef.current.find(row => row.id === reply.threadId);
    if (!thread) return false;
    if (isNativeHost) return thread.kind !== 'group' && thread.botId === reply.botId;
    return thread.kind === 'group'
      ? thread.members?.includes(reply.botId) === true && thread.memberSessions?.[reply.botId] === reply.sessionId
      : thread.botId === reply.botId && thread.sessionId === reply.sessionId;
  }, []);
  const [replySpeaker] = useState(() => createReplySpeaker({
    state: reply => ({ host: client.current?.baseUrl,
      enabled: currentReply(reply) && chatPreferencesRef.current[reply.botId]?.readAloud === true,
      foreground: AppState.currentState === 'active', viewingThread: viewingThreadRef.current }),
    maxLength: maxSpeechLength, speak: speakReply, stop: stopReplySpeech,
  }));
  const setViewingThread = useCallback((id: string | null) => {
    viewingThreadRef.current = id;
    replySpeaker.reconcile();
  }, [replySpeaker]);
  useEffect(() => { replySpeaker.reconcile(); }, [chatPreferences, connection, replySpeaker]);
  const [replyNotifier] = useState(() => createReplyNotifier({
    state: notice => ({
      enabled: currentReply(notice) && chatPreferencesRef.current[notice.botId]?.notifications !== false,
      foreground: !AppState.currentState || AppState.currentState === 'active',
      viewingThread: viewingThreadRef.current,
    }),
    allowed: async () => await notificationAccess() === 'allowed',
    present: presentReplyNotification,
  }));
  useEffect(() => installReplyNotificationHandler(notice =>
    currentReply(notice) && chatPreferencesRef.current[notice.botId]?.notifications !== false &&
    (AppState.currentState !== 'active' || viewingThreadRef.current !== notice.threadId)), []);
  useEffect(() => {
    threadsRef.current = threads;
  }, [threads]);
  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);
  useEffect(() => {
    if (!nativeGroupsRestored.current || !nativeGroupsHydrated) return;
    const groups = threads.filter(thread => thread.kind === 'group' && (thread.localGroup || thread.nativeMembers?.length || thread.members?.some(id => botsRef.current.find(bot => bot.id === id)?.nativeBinding)));
    void writeNativeGroupSnapshot({ threads: groups, messages: Object.fromEntries(groups.map(group => [group.id, messages[group.id] || []])) }).catch(() => undefined);
  }, [threads, messages, nativeGroupsHydrated]);
  useEffect(() => {
    connectionRef.current = connection;
  }, [connection]);

  useEffect(() => {
    pinnedOrderRef.current = pinnedOrder;
  }, [pinnedOrder]);

  useEffect(() => {
    const active = client.current;
    const hostUrl = active?.baseUrl || savedRef.current?.url || '';
    if (!hostUrl && !bots.some(bot => bot.nativeBinding)) return;
    if (snapshotCacheTimerRef.current) clearTimeout(snapshotCacheTimerRef.current);
    snapshotCacheTimerRef.current = setTimeout(() => {
      const serverBots = active ? botsRef.current.filter(bot => !bot.nativeBinding) : undefined;
      const serverThreads = active
        ? threadsRef.current.filter(thread => !thread.localGroup && !botsRef.current.find(bot => bot.id === thread.botId)?.nativeBinding)
        : undefined;
      void writeHermesSnapshot({
        ...(active ? { hostUrl, bots: serverBots, threads: serverThreads, modelPicks: picksRef.current, chatPreferences: chatPreferencesRef.current } : {}),
        messages: messagesRef.current,
        pinnedOrder: pinnedOrderRef.current,
        localPinned: localPinnedRef.current,
      }).catch(() => undefined);
    }, 350);
    return () => {
      if (snapshotCacheTimerRef.current) clearTimeout(snapshotCacheTimerRef.current);
    };
  }, [bots, threads, messages, pinnedOrder, modelPicks, chatPreferences]);

  const patchNativeThread = useCallback((threadId: string, text: string, finish = true, activitySec?: number) => {
    const preview = text.replace(/\s+/g, ' ').trim().slice(0, 90);
    const cleanEpoch = activitySec ? normalizeEpochSec(activitySec) : (finish ? Math.floor(Date.now() / 1000) : 0);
    setThreads(current => current.map(thread => {
      if (thread.id !== threadId) return thread;
      const nextEpoch = cleanEpoch ? Math.max(thread.lastActivityAt || 0, cleanEpoch) : (thread.lastActivityAt || 0);
      return {
        ...thread,
        preview,
        ...(nextEpoch ? { lastActivityAt: nextEpoch, time: relativeTime(nextEpoch) } : {}),
        ...(finish ? { typing: false, tool: undefined, toolHistory: undefined } : {}),
      };
    }));
  }, []);

  useEffect(() => {
    const subscription = cueNative.addSocketListener(event => {
      if (event.sessionId && (event.type === 'error' || event.type === 'close')) {
        const key = cuePendingKey(event.accountId || '', event.sessionId);
        const pending = nativePendingRef.current[key];
        if (pending) {
          delete nativePendingRef.current[key];
          pending.reject?.(new Error(event.error || t('Cue 实时连接已关闭，请重试。')));
        }
        return;
      }
      if (event.sessionId && event.type === 'sent') {
        const key = cuePendingKey(event.accountId || '', event.sessionId);
        const pending = nativePendingRef.current[key];
        if (pending) {
          pending.sent = true;
          pending.lastDeltaAt = Date.now();
        }
        return;
      }
      if (event.type !== 'packet' || !event.data || !event.sessionId) return;
      const pendingKey = cuePendingKey(event.accountId || '', event.sessionId);
      const pending = nativePendingRef.current[pendingKey];
      if (!pending) return;
      const parsed = parseCueSocketEvent(event.data, event.sessionId);
      if (!parsed) return;
      if (parsed.kind === 'user-message') {
        if (parsed.text.trim() === pending.prompt.trim()) {
          pending.echoed = true;
          pending.lastDeltaAt = Date.now();
        }
        return;
      }
      if (parsed.kind === 'delta') {
        if (!pending.echoed && !pending.sent) return;
        pending.echoed = true;
        pending.lastDeltaAt = Date.now();
        pending.text += parsed.text;
        if (pending.threadId) {
          setMessages(current => {
            const rows = current[pending.threadId] || [];
            const previous = rows.find(row => row.id === pending.assistantId);
            const next = { id: pending.assistantId, from: pending.botId, text: `${previous?.text || ''}${parsed.text}`, createdAt: previous?.createdAt || Date.now() };
            return { ...current, [pending.threadId]: rows.some(row => row.id === next.id) ? rows.map(row => row.id === next.id ? next : row) : [...rows, next] };
          });
        }
        return;
      }
      if (!pending.echoed && !pending.sent) return;
      if (parsed.kind === 'message') {
        pending.lastDeltaAt = Date.now();
        pending.text = parsed.text;
        if (pending.threadId) {
          setMessages(current => {
            const rows = current[pending.threadId] || [];
            const previous = rows.find(row => row.id === pending.assistantId);
            const next = { id: pending.assistantId, from: pending.botId, text: parsed.text, createdAt: previous?.createdAt || Date.now() };
            return { ...current, [pending.threadId]: rows.some(row => row.id === next.id) ? rows.map(row => row.id === next.id ? next : row) : [...rows, next] };
          });
          patchNativeThread(pending.threadId, parsed.text, false, Math.floor(Date.now() / 1000));
        }
        pending.resolve?.(parsed.text);
        delete nativePendingRef.current[pendingKey];
        return;
      }
      if (parsed.kind === 'status') {
        const status = parsed.status.toLowerCase();
        if (status === 'error' || status === 'failed') {
          delete nativePendingRef.current[pendingKey];
          pending.reject?.(new Error(t('Cue Agent 执行失败。')));
        } else if (['stopped', 'waiting', 'idle', 'completed'].includes(status)) {
          delete nativePendingRef.current[pendingKey];
          if (pending.text.trim()) pending.resolve?.(pending.text);
          else pending.reject?.(new Error(t('Cue 已结束本轮，但没有返回回复文本。')));
        }
      }
    });
    return () => subscription.remove();
  }, [patchNativeThread]);

  useEffect(() => () => {
    for (const subscriptionId of museSubscriptionsRef.current) void museNative.stopChatSubscription(subscriptionId).catch(() => undefined);
    museSubscriptionsRef.current.clear();
    for (const key of Object.keys(nativePendingRef.current)) {
      const pending = nativePendingRef.current[key];
      delete nativePendingRef.current[key];
      pending?.resolve?.(pending.text || '');
    }
    for (const key of Object.keys(musePendingRef.current)) {
      const pending = musePendingRef.current[key];
      if (pending?.doneTimer) clearTimeout(pending.doneTimer);
      if (pending?.fallbackTimer) clearTimeout(pending.fallbackTimer);
      if (pending?.flushTimer) clearTimeout(pending.flushTimer);
      delete musePendingRef.current[key];
      pending?.resolve?.(pending.text || '');
    }
    for (const key of Object.keys(museIdleSyncTimersRef.current)) {
      clearTimeout(museIdleSyncTimersRef.current[key]);
      delete museIdleSyncTimersRef.current[key];
    }
  }, []);

  const ensureMuseSubscription = useCallback(async (accountId: string): Promise<string> => {
    const subscriptionId = `muse-sub:${accountId}`;
    const existing = museSubscriptionInFlightRef.current[subscriptionId];
    if (existing) return existing;
    const work = (async () => {
      await museNative.startChatSubscription(accountId, subscriptionId);
      museSubscriptionsRef.current.add(subscriptionId);
      return subscriptionId;
    })().finally(() => {
      if (museSubscriptionInFlightRef.current[subscriptionId] === work) {
        delete museSubscriptionInFlightRef.current[subscriptionId];
      }
    });
    museSubscriptionInFlightRef.current[subscriptionId] = work;
    return work;
  }, []);

  const sendMuseStreamWithRetry = useCallback(async (opts: {
    requestId: string;
    accountId: string;
    payload: Record<string, unknown>;
    isCancelled?: () => boolean;
  }) => {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await ensureMuseSubscription(opts.accountId);
      if (opts.isCancelled?.()) throw new Error(t('已停止'));
      try {
        const result = await museNative.gatewayStream(
          opts.accountId,
          '/chat/stream',
          'POST',
          JSON.stringify(opts.payload),
          opts.requestId,
        );
        if (attempt === 0 && (result.status === 502 || result.status === 503 || result.status === 504) && !opts.isCancelled?.()) {
          const pending = musePendingRef.current[opts.requestId];
          if (pending && !pending.acknowledged) pending.earlyEvents = [];
          continue;
        }
        return result;
      } catch (error) {
        const pending = musePendingRef.current[opts.requestId];
        if (attempt === 0 && !opts.isCancelled?.() && !pending?.acknowledged && isTransientMuseGatewayError(error)) {
          if (pending) pending.earlyEvents = [];
          continue;
        }
        throw error;
      }
    }
    throw new Error(t('Muse 请求失败'));
  }, [ensureMuseSubscription]);

  const sendCueMessageWithWatchdog = useCallback(async (opts: {
    accountId: string;
    sessionId: string;
    threadId: string;
    botId: string;
    prompt: string;
    assistantId: string;
    label: string;
    idleMs: number;
    attachments?: CueUploadedAttachment[];
    isCancelled?: () => boolean;
  }): Promise<string> => {
    const key = cuePendingKey(opts.accountId, opts.sessionId);
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (opts.isCancelled?.()) throw new Error(t('已停止'));
      await cueNative.startSocket(opts.accountId, opts.sessionId);
      if (opts.isCancelled?.()) return '';
      let stopWatchdog: () => void = () => undefined;
      const reply = new Promise<string>((resolve, reject) => {
        stopWatchdog = createLivenessWatchdog(
          () => nativePendingRef.current[key]?.lastDeltaAt || 0,
          () => {
            if (nativePendingRef.current[key]?.assistantId === opts.assistantId) {
              delete nativePendingRef.current[key];
            }
            reject(new Error(`${opts.label} 回复超时。`));
          },
          opts.idleMs,
          300_000,
        );
        nativePendingRef.current[key] = {
          threadId: opts.threadId,
          botId: opts.botId,
          prompt: opts.prompt,
          echoed: false,
          assistantId: opts.assistantId,
          text: '',
          lastDeltaAt: Date.now(),
          resolve: value => { stopWatchdog(); resolve(value); },
          reject: error => { stopWatchdog(); reject(error); },
        };
      });
      void reply.catch(() => undefined);
      try {
        if (opts.attachments && opts.attachments.length > 0 && typeof cueNative.sendMessageWithAttachments === 'function') {
          await cueNative.sendMessageWithAttachments(opts.accountId, opts.sessionId, opts.prompt, opts.attachments);
        } else {
          await cueNative.sendMessage(opts.accountId, opts.sessionId, opts.prompt);
        }
        const sentPending = nativePendingRef.current[key];
        if (sentPending?.assistantId === opts.assistantId) {
          sentPending.sent = true;
          sentPending.lastDeltaAt = Date.now();
        }
        return await reply;
      } catch (error) {
        stopWatchdog();
        const currentPending = nativePendingRef.current[key];
        const wasSent = currentPending?.assistantId === opts.assistantId && Boolean(currentPending.sent);
        if (currentPending?.assistantId === opts.assistantId) delete nativePendingRef.current[key];
        if (attempt === 0 && !wasSent && !opts.isCancelled?.()) {
          continue;
        }
        throw error;
      }
    }
    throw new Error(`${opts.label} 回复超时。`);
  }, []);

  const scheduleMuseHistoryBackfill = useCallback((
    requestId: string,
    accountId: string,
    sessionId: string,
    targetUserMessageId: string,
    delayMs = 4000,
  ) => {
    const current = musePendingRef.current[requestId];
    if (!current || !targetUserMessageId || isMuseLazySessionId(sessionId)) return;
    if (current.fallbackTimer) clearTimeout(current.fallbackTimer);
    current.fallbackTimer = setTimeout(() => {
      const activePending = musePendingRef.current[requestId];
      if (!activePending) return;
      const now = Date.now();
      const silentFor = activePending.lastDeltaAt ? now - activePending.lastDeltaAt : Number.POSITIVE_INFINITY;
      // While live deltas are actively streaming, defer history polling.
      if (silentFor < 5000) {
        scheduleMuseHistoryBackfill(requestId, accountId, sessionId, targetUserMessageId, 3500);
        return;
      }
      // If partial live text already arrived, wait briefly before polling history to verify completeness.
      if (activePending.text.trim() && silentFor < 7500) {
        scheduleMuseHistoryBackfill(requestId, accountId, sessionId, targetUserMessageId, 3000);
        return;
      }
      void museNative.gatewayRequest(
        accountId,
        '/chat/history?session_id=' + encodeURIComponent(sessionId) + '&limit=50',
        'GET',
        null,
      )
        .then(history => {
          const pendingAfter = musePendingRef.current[requestId];
          if (!pendingAfter) return;
          const turnStatus = history && history.status >= 200 && history.status < 300
            ? museHistoryTurnStatus(history.body, targetUserMessageId)
            : { reply: '', hasFinal: false, busy: false };
          const recovered = turnStatus.reply;
          if (turnStatus.busy) {
            pendingAfter.lastDeltaAt = Date.now();
          }
          if (recovered) {
            if (!pendingAfter.text.trim() || recovered.length > pendingAfter.text.length) {
              pendingAfter.lastDeltaAt = Date.now();
              pendingAfter.text = recovered;
              pendingAfter.lastBackfillReply = recovered;
              pendingAfter.backfillStableCount = 0;
              if (pendingAfter.threadId) {
                setMessages(curr => {
                  const rows = curr[pendingAfter.threadId] || [];
                  const targetRow = rows.find(r => r.id === pendingAfter.assistantId) || { id: pendingAfter.assistantId, from: pendingAfter.botId, text: recovered };
                  const cleanRows = rows.filter(r => r.id !== pendingAfter.assistantId && !r.id.startsWith(`${pendingAfter.assistantId}:`));
                  return { ...curr, [pendingAfter.threadId]: [...cleanRows, { ...targetRow, text: recovered }] };
                });
              }
            } else if (recovered === pendingAfter.lastBackfillReply) {
              pendingAfter.backfillStableCount = (pendingAfter.backfillStableCount || 0) + 1;
            } else {
              pendingAfter.lastBackfillReply = recovered;
              pendingAfter.backfillStableCount = 1;
            }
            const hasRunningToolNow = Boolean(pendingAfter.toolHistory?.some(step => step.status === 'running'));
            const stillBusy = turnStatus.busy || museActivityBusy(pendingAfter.lastActivity || '') || hasRunningToolNow;
            if ((!stillBusy && turnStatus.hasFinal && (pendingAfter.backfillStableCount || 0) >= 1) || (pendingAfter.backfillStableCount || 0) >= 2) {
              pendingAfter.resolve?.(pendingAfter.text || recovered);
              return;
            }
          }
          scheduleMuseHistoryBackfill(requestId, accountId, sessionId, targetUserMessageId, 2500);
        })
        .catch(() => {
          if (musePendingRef.current[requestId]) {
            scheduleMuseHistoryBackfill(requestId, accountId, sessionId, targetUserMessageId, 4500);
          }
        });
    }, delayMs);
  }, []);

  useEffect(() => {
    const handleEvent = (event: { accountId?: string; requestId: string; line: string }) => {
      const row = museJson(event.line);
      if (String(row.type || '') !== 'event') return;
      const name = museEventName(row);
      const payload = museEventPayload(row);
      const sessionId = museEventSessionId(row);
      const eventAcc = String(event.accountId || '').trim();
      if (eventAcc) {
        if (name === 'widget.state_updated') {
          const completedWidgetId = museWidgetCompletedId(row);
          if (completedWidgetId) dismissMusePrompt(eventAcc, `widget:${completedWidgetId}`);
        } else {
          const extractedPrompts = museEventInteractivePrompts({ ...row, ...payload }, eventAcc, sessionId);
          if (name === 'approvals.snapshot' || extractedPrompts.length) {
            upsertMusePrompts(eventAcc, extractedPrompts, { replaceApprovals: name === 'approvals.snapshot' });
          }
        }
      }
      const directCandidate = musePendingRef.current[event.requestId];
      const direct = directCandidate && (!event.accountId || directCandidate.accountId === event.accountId) ? directCandidate : undefined;
      const candidates = direct ? [[event.requestId, direct] as const] : Object.entries(musePendingRef.current).filter(([, pending]) => {
        if (event.accountId && pending.accountId !== event.accountId) return false;
        return !sessionId || isMuseLazySessionId(pending.sessionId) || pending.sessionId === sessionId;
      });
      if (candidates.length === 1 && !candidates[0][1].acknowledged) {
        const pending = candidates[0][1];
        pending.earlyEvents ||= [];
        if (pending.earlyEvents.length < 256) pending.earlyEvents.push(event);
        return;
      }
      // A subscription event normally has no requestId. If it also omits the
      // parent user-message id, route it only when exactly one acknowledged
      // turn owns that session. Broadcasting an ambiguous event to every
      // pending turn can append one agent's reply to another bot's thread.
      const acknowledgedCandidates = candidates.filter(([, pending]) => pending.acknowledged);
      const eventUserId = museEventUserMessageId(row);
      const pendingRows = eventUserId
        ? (() => {
            const exact = acknowledgedCandidates.filter(([, pending]) => pending.userMessageId === eventUserId);
            return exact.length ? exact : acknowledgedCandidates.length === 1 ? acknowledgedCandidates : [];
          })()
        : acknowledgedCandidates.length === 1 ? acknowledgedCandidates : [];
      if (!pendingRows.length && eventAcc && !acknowledgedCandidates.length) {
        const idleStatus = museEventActivityCode({ ...row, ...payload } as Record<string, any>);
        const shouldSyncIdle =
          ['delta.message_done', 'message.assistant', 'delta.presentation'].includes(name) ||
          (name === 'agent.status' && !museActivityBusy(idleStatus, payload.busy));
        if (shouldSyncIdle) {
          const matchingThreads = threadsRef.current.filter(th => {
            if (th.kind !== 'bot') return false;
            const b = botsRef.current.find(bot => bot.id === th.botId)?.nativeBinding;
            return b?.provider === 'muse' && b.accountId === eventAcc && (!sessionId || isMuseLazySessionId(b.sessionId) || b.sessionId === sessionId);
          });
          for (const th of matchingThreads) {
            if (museIdleSyncTimersRef.current[th.id]) clearTimeout(museIdleSyncTimersRef.current[th.id]);
            museIdleSyncTimersRef.current[th.id] = setTimeout(() => {
              delete museIdleSyncTimersRef.current[th.id];
              void nativeHistoryLoader.current(th.id).catch(() => undefined);
            }, 600);
          }
        }
      }
      for (const [reqKey, pending] of pendingRows) {
        if (!sessionId && !eventUserId && pendingRows.length !== 1) continue;
        if (eventUserId && pending.userMessageId && eventUserId !== pending.userMessageId) continue;
        const eventMessageId = museEventMessageId(row);
        const eventSequence = museEventSequence(row);
        if (eventSequence > 0) {
          pending.seenEventKeys ||= new Set<string>();
          const eventKey = `${eventSequence}:${name}:${eventMessageId}`;
          if (pending.seenEventKeys.has(eventKey)) continue;
          pending.seenEventKeys.add(eventKey);
          pending.lastEventSequence = Math.max(pending.lastEventSequence || 0, eventSequence);
        }
        const status = museEventActivityCode({ ...row, ...payload } as Record<string, any>);
        if (name === 'subscription.error') {
          const subErrText = String(payload.error || payload.message || row.error || '');
          const hasIncomplete = Object.keys(pending.assistantTexts || {}).some(id => !pending.doneIds?.has(id));
          const isStillBusy = museActivityBusy(pending.lastActivity || '') || Boolean(pending.toolHistory?.some(step => step.status === 'running'));
          // Only settle on subscription.error when the full reply already completed cleanly.
          if (pending.text.trim() && (pending.doneIds?.size || 0) > 0 && !hasIncomplete && !isStillBusy) {
            pending.resolve?.(pending.text);
            continue;
          }
          // Only abort an acknowledged turn immediately on explicit auth/CVM failures;
          // transient socket reconnects are handled by Swift auto-retry + periodic history backfill.
          if (!pending.acknowledged || /401|403|412|owner_rv|expired|过期|重新登录|验证/i.test(subErrText)) {
            pending.reject?.(new Error(subErrText || t('Muse 实时通道异常。')));
          } else if (pending.userMessageId && !pending.fallbackTimer && !isMuseLazySessionId(pending.sessionId)) {
            scheduleMuseHistoryBackfill(reqKey, pending.accountId, pending.sessionId, pending.userMessageId, 1500);
          }
          continue;
        }
        if (name === 'error' || status === 'error' || status === 'failed' || status === 'cancelled') {
          pending.reject?.(new Error(String(payload.error || payload.message || row.error || 'Muse 执行失败。')));
          continue;
        }
        const assistantKey = eventMessageId || '__default__';
        pending.messageIds ||= {};
        pending.assistantTexts ||= {};
        pending.assistantArtifacts ||= {};
        pending.doneIds ||= new Set<string>();
        if (eventMessageId && !pending.messageIds[eventMessageId] && pending.messageIds['__default__'] && !pending.doneIds.has(pending.messageIds['__default__'])) {
          pending.messageIds[eventMessageId] = pending.messageIds['__default__'];
        }
        const targetId = pending.messageIds[assistantKey] ||= eventMessageId && Object.keys(pending.messageIds).length > 0
          ? `${pending.assistantId}:${eventMessageId}`
          : pending.assistantId;
        const eventText = museEventText(name, { ...row, ...payload } as Record<string, any>);
        const eventArtifacts = museEventArtifacts({ ...row, ...payload } as Record<string, any>);
        if (eventArtifacts.length) {
          const prevList = pending.assistantArtifacts[targetId] || [];
          const mergedArtifacts = new Map<string, MessageArtifact>();
          for (const item of [...prevList, ...eventArtifacts]) {
            const key = (item.path || item.url || item.name).toLowerCase();
            const existing = mergedArtifacts.get(key);
            mergedArtifacts.set(key, existing ? { ...existing, ...item } : item);
          }
          pending.assistantArtifacts[targetId] = Array.from(mergedArtifacts.values());
        }
        const flushMusePendingText = (immediate: boolean) => {
          if (!pending.threadId) return;
          const commit = () => {
            if (pending.flushTimer) {
              clearTimeout(pending.flushTimer);
              pending.flushTimer = undefined;
            }
            pending.lastRenderAt = Date.now();
            setMessages(current => {
              const rows = current[pending.threadId] || [];
              const existingById = new Map(rows.map(item => [item.id, item]));
              const nextIds = new Set<string>([
                ...Object.keys(pending.assistantTexts || {}),
                ...Object.keys(pending.assistantArtifacts || {}),
              ]);
              const nextRows = Array.from(nextIds).map(id => {
                const text = pending.assistantTexts?.[id] || '';
                const artifacts = pending.assistantArtifacts?.[id];
                if (!text && (!artifacts || !artifacts.length)) return null;
                return {
                  id,
                  from: pending.botId,
                  text: text || artifacts!.map(a => a.name).join(', '),
                  createdAt: existingById.get(id)?.createdAt || Date.now(),
                  ...(artifacts && artifacts.length ? { artifacts } : {}),
                };
              }).filter(Boolean) as Message[];
              if (!nextRows.length) return current;
              const ids = new Set(nextRows.map(item => item.id));
              return { ...current, [pending.threadId]: [...rows.filter(item => !ids.has(item.id)), ...nextRows] };
            });
          };
          const now = Date.now();
          if (immediate || !pending.lastRenderAt || now - pending.lastRenderAt >= 50) {
            commit();
            return;
          }
          if (!pending.flushTimer) {
            pending.flushTimer = setTimeout(commit, Math.max(16, 50 - (now - pending.lastRenderAt)));
          }
        };
        const toolInfo = museEventToolInfo(name, { ...row, ...payload } as Record<string, any>);
        if (toolInfo) {
          pending.lastDeltaAt = Date.now();
          if (pending.doneTimer) { clearTimeout(pending.doneTimer); pending.doneTimer = undefined; }
          const prevSteps = pending.toolHistory || [];
          let nextSteps: { name: string; status: 'running' | 'done' }[];
          if (toolInfo.status === 'running') {
            const marked = prevSteps.map(step => (step.status === 'running' && step.name !== toolInfo.name ? { ...step, status: 'done' as const } : step));
            const last = marked[marked.length - 1];
            nextSteps = last && last.name === toolInfo.name && last.status === 'running'
              ? marked
              : [...marked, { name: toolInfo.name, status: 'running' as const }].slice(-20);
          } else {
            const idx = [...prevSteps].reverse().findIndex(step => step.name === toolInfo.name);
            if (idx >= 0) {
              const targetIdx = prevSteps.length - 1 - idx;
              nextSteps = prevSteps.map((step, i) => (i === targetIdx ? { ...step, status: 'done' as const } : step));
            } else {
              nextSteps = [...prevSteps.map(step => (step.status === 'running' ? { ...step, status: 'done' as const } : step)), { name: toolInfo.name, status: 'done' as const }].slice(-20);
            }
          }
          pending.toolHistory = nextSteps;
          const activeRunning = [...nextSteps].reverse().find(step => step.status === 'running')?.name;
          if (pending.threadId) {
            setThreads(current => current.map(thread => thread.id === pending.threadId
              ? { ...thread, tool: activeRunning || undefined, toolHistory: [...nextSteps] }
              : thread));
          }
          continue;
        }
        if (name === 'delta.message_start') {
          pending.lastDeltaAt = Date.now();
          if (pending.doneTimer) { clearTimeout(pending.doneTimer); pending.doneTimer = undefined; }
          pending.assistantTexts[targetId] ||= '';
          pending.doneIds.delete(targetId);
          continue;
        }
        if (name === 'delta.text_append' && eventText) {
          pending.lastDeltaAt = Date.now();
          if (pending.doneTimer) { clearTimeout(pending.doneTimer); pending.doneTimer = undefined; }
          pending.assistantTexts[targetId] = `${pending.assistantTexts[targetId] || ''}${eventText}`;
          const hasRunningTool = Boolean(pending.toolHistory?.some(step => step.status === 'running'));
          if (pending.threadId && !hasRunningTool) {
            setThreads(current => current.map(thread => thread.id === pending.threadId && thread.tool ? { ...thread, tool: undefined } : thread));
          }
        }
        else if ((name === 'delta.message_done' || name === 'message.assistant') && (eventText || eventArtifacts.length)) {
          pending.lastDeltaAt = Date.now();
          if (eventText) {
            const prevText = pending.assistantTexts[targetId] || '';
            if (!prevText || eventText.length >= prevText.length || !prevText.startsWith(eventText)) {
              pending.assistantTexts[targetId] = eventText;
            }
          } else if (!pending.assistantTexts[targetId] && eventArtifacts.length) {
            pending.assistantTexts[targetId] = eventArtifacts.map(a => a.name).join(', ');
          }
          pending.doneIds.add(targetId);
          if (pending.toolHistory?.some(step => step.status === 'running')) {
            pending.toolHistory = pending.toolHistory.map(step => ({ ...step, status: 'done' as const }));
            if (pending.threadId) {
              setThreads(current => current.map(thread => thread.id === pending.threadId
                ? { ...thread, tool: undefined, toolHistory: [...(pending.toolHistory || [])] }
                : thread));
            }
          }
        }
        else if (name === 'agent.status') {
          const busy = museActivityBusy(status, payload.busy);
          pending.lastActivity = busy ? status || 'working' : status;
          if (busy) {
            pending.lastDeltaAt = Date.now();
            if (pending.doneTimer) { clearTimeout(pending.doneTimer); pending.doneTimer = undefined; }
            const hasRunningTool = Boolean(pending.toolHistory?.some(step => step.status === 'running'));
            const activityKey = museActivityLabelKey(status);
            if (pending.threadId && !hasRunningTool && activityKey) {
              setThreads(current => current.map(thread => thread.id === pending.threadId ? { ...thread, tool: t(activityKey) } : thread));
            }
            continue;
          }
          if (!pending.text.trim()) continue;
        }
        else continue;
        pending.text = Object.values(pending.assistantTexts).filter(Boolean).join('\n\n');
        flushMusePendingText(name !== 'delta.text_append');
        if (['delta.message_done', 'message.assistant', 'agent.status'].includes(name) && pending.text.trim()) {
          if (pending.threadId) patchNativeThread(pending.threadId, pending.text, false, Math.floor(Date.now() / 1000));
          if (pending.doneTimer) clearTimeout(pending.doneTimer);
          const stillBusyNow = museActivityBusy(pending.lastActivity || '');
          const hasRunningToolNow = Boolean(pending.toolHistory?.some(step => step.status === 'running'));
          if (stillBusyNow || hasRunningToolNow) {
            if (pending.userMessageId && !isMuseLazySessionId(pending.sessionId)) {
              scheduleMuseHistoryBackfill(reqKey, pending.accountId, pending.sessionId, pending.userMessageId, 4500);
            }
          } else {
            const settleDelay = name === 'agent.status' ? 450 : 1500;
            pending.doneTimer = setTimeout(() => {
              pending.doneTimer = undefined;
              const stillBusy = museActivityBusy(pending.lastActivity || '');
              const hasRunningTool = Boolean(pending.toolHistory?.some(step => step.status === 'running'));
              const completedMessages = pending.doneIds || new Set<string>();
              const hasIncompleteMessage = Object.keys(pending.assistantTexts || {}).some(id => !completedMessages.has(id));
              if (pending.text.trim() && museTurnCanSettle(pending.lastActivity || 'online', completedMessages.size, hasIncompleteMessage) && !stillBusy && !hasRunningTool) {
                pending.resolve?.(pending.text);
              }
            }, settleDelay);
          }
        }
      }
    };
    museEventHandlerRef.current = handleEvent;
    const subscription = addMuseGatewayListener(handleEvent);
    return () => {
      subscription.remove();
      if (museEventHandlerRef.current === handleEvent) museEventHandlerRef.current = () => {};
    };
  }, [dismissMusePrompt, patchNativeThread, scheduleMuseHistoryBackfill, upsertMusePrompts]);

  const toggle = useCallback((key: keyof Toggles) => {
    setToggles((current) => ({ ...current, [key]: !current[key] }));
  }, []);

  const setPref = useCallback(<K extends keyof Prefs>(key: K, value: Prefs[K]) => {
    setPrefs((current) => ({ ...current, [key]: value }));
  }, []);

  const display = useMemo(() => {
    const view = { bots, threads, messages };
    return client.current ? view : localizeDemo(view, demo.current, t);
  }, [bots, threads, messages, language, connection.status]);

  const botById = useCallback((id: string) => display.bots.find((bot) => bot.id === id), [display.bots]);
  const threadById = useCallback(
    (id: string) => display.threads.find((thread) => thread.id === id),
    [display.threads],
  );

  /* --------------------------------------------------------- the bridge */

  // Called only after the host accepts a destructive change. A pending sync
  // still describes the old host state and must neither restore it nor resume
  // its runs. Release its lock so the next refresh can read the new state.
  const invalidateSync = useCallback(() => {
    syncGeneration.current++;
    syncRef.current = null;
  }, []);
  const retireThread = useCallback((id: string) => {
    const watch = watchesRef.current[id];
    if (watch) watch.detach();
    else turnsRef.current[id]?.(); // Cancel attachment/session preparation.
    delete watchesRef.current[id];
    delete turnsRef.current[id];
    revisionsRef.current[id] = (revisionsRef.current[id] || 0) + 1;
    if (viewingThreadRef.current === id) replySpeaker.cancel();
  }, [replySpeaker]);

  const observeRun = useCallback((bridge: BridgeClient, threadId: string, botId: string,
    sessionId: string, requestId: string, start?: () => Promise<RunSnapshot>) => {
    if (watchesRef.current[threadId]) return;
    const assistantId = `run:${requestId}`;
    let answer = '';
    let lastTool = '';
    let lastStatus = '';
    let lastSessionId = sessionId;
    const patch = (value: Partial<Thread>) => {
      revisionsRef.current[threadId] = (revisionsRef.current[threadId] || 0) + 1;
      setThreads(current => current.map(thread => thread.id === threadId ? { ...thread, ...value } : thread));
    };
    const upsert = (text: string, failed = false) => {
      if (!text) return;
      setMessages(current => {
        const rows = current[threadId] || [];
        const messageId = failed ? `${assistantId}:error` : assistantId;
        const existing = rows.find(row => row.id === messageId);
        const message: Message = {
          id: messageId,
          from: botId,
          text,
          createdAt: existing?.createdAt ?? Date.now(),
          failed: failed || undefined,
        };
        return { ...current, [threadId]: existing
          ? rows.map(row => row.id === message.id ? message : row) : [...rows, message] };
      });
    };
    let completed = false;
    let streamFlushTimer: ReturnType<typeof setTimeout> | undefined;
    let lastStreamRenderAt = 0;
    const clearStreamFlush = () => {
      if (streamFlushTimer !== undefined) {
        clearTimeout(streamFlushTimer);
        streamFlushTimer = undefined;
      }
    };
    const scheduleStreamUpsert = () => {
      const now = Date.now();
      if (!lastStreamRenderAt || now - lastStreamRenderAt >= 50) {
        clearStreamFlush();
        lastStreamRenderAt = now;
        upsert(answer);
        return;
      }
      if (streamFlushTimer === undefined) {
        streamFlushTimer = setTimeout(() => {
          streamFlushTimer = undefined;
          if (completed) return;
          lastStreamRenderAt = Date.now();
          upsert(answer);
        }, Math.max(16, 50 - (now - lastStreamRenderAt)));
      }
    };
    const finish = (text: string, failed = false, notify = false) => {
      if (completed) return;
      completed = true;
      clearStreamFlush();
      delete watchesRef.current[threadId];
      delete turnsRef.current[threadId];
      upsert(text, failed);
      const nowSec = Math.floor(Date.now() / 1000);
      patch({ typing: false, tool: undefined, toolHistory: undefined, preview: (text || answer).replace(/\s+/g, ' ').slice(0, 90), lastActivityAt: nowSec, time: t('刚刚') });
      if (notify) {
        void replyNotifier.complete({ host: bridge.baseUrl, botId, threadId, sessionId: lastSessionId, requestId,
          name: threadsRef.current.find(row => row.id === threadId)?.name || 'Hermes Bot' });
        // Only turns sent during this store's lifetime are eligible for automatic
        // reading. Restoring old runs/history must never unexpectedly start audio.
        if (start) void replySpeaker.complete({ host: bridge.baseUrl, botId, threadId, sessionId: lastSessionId, requestId, text: text || answer });
      }
    };
    patch({ typing: true, toolHistory: undefined, sessionId });
    const watch = watchTurn({
      start: start || (() => bridge.readTurn(botId, sessionId, requestId)),
      read: () => bridge.readTurn(botId, sessionId, requestId, { wait: 8, len: answer.length, tool: lastTool, status: lastStatus }),
      stream: typeof bridge.streamTurn === 'function'
        ? handlers => bridge.streamTurn(botId, sessionId, requestId, handlers)
        : undefined,
      stop: () => bridge.stopTurn(botId, sessionId, requestId),
    }, {
      snapshot: run => {
        const nextText = run.text || '';
        const nextTool = run.tool || '';
        const nextSessionId = run.sessionId || lastSessionId;
        const nextHistory = Array.isArray(run.toolHistory) ? run.toolHistory : undefined;
        lastStatus = run.status || lastStatus;
        if (nextText !== answer) {
          answer = nextText;
          scheduleStreamUpsert();
        }
        if (nextTool !== lastTool || nextSessionId !== lastSessionId || nextHistory) {
          lastTool = nextTool;
          lastSessionId = nextSessionId;
          patch({ tool: nextTool || undefined, ...(nextHistory ? { toolHistory: nextHistory } : {}), sessionId: nextSessionId });
        }
      },
      done: (text, status) => finish(text || answer, false, status === 'completed'),
      error: error => finish(error instanceof Error ? error.message
        : (error as { message?: string })?.message || t('无法连接智能体。'), true),
    });
    watchesRef.current[threadId] = watch;
    turnsRef.current[threadId] = () => watch.stop();
    if (AppState.currentState && AppState.currentState !== 'active') watch.pause();
  }, [replyNotifier, replySpeaker]);

  const observeGroup = useCallback((bridge: BridgeClient, thread: Thread, requestId: string,
    start?: () => Promise<BridgeGroupRun>) => {
    const threadId = thread.id, groupId = thread.groupId!;
    if (watchesRef.current[threadId]) return;
    let completed = false;
    let responded: string[] = [];
    const patch = (value: Partial<Thread>) => {
      revisionsRef.current[threadId] = (revisionsRef.current[threadId] || 0) + 1;
      setThreads(current => current.map(row => row.id === threadId ? { ...row, ...value } : row));
    };
    const finish = (error?: unknown, notify = false) => {
      if (completed) return;
      completed = true;
      delete watchesRef.current[threadId]; delete turnsRef.current[threadId];
      patch({ typing: false, tool: undefined });
      if (error) {
        const text = error instanceof Error ? error.message : (error as { message?: string })?.message || t('无法连接智能体。');
        setMessages(current => ({ ...current, [threadId]: [...(current[threadId] || []),
          { id: `group-error:${requestId}`, from: '', text, failed: true, notice: true }] }));
        patch({ preview: text });
      }
      if (notify) for (const botId of new Set(responded)) {
        const sessionId = thread.memberSessions?.[botId] || '';
        if (!sessionId || !thread.members?.includes(botId)) continue;
        void replyNotifier.complete({ host: bridge.baseUrl, botId, threadId, groupId, sessionId, requestId,
          name: botsRef.current.find(bot => bot.id === botId)?.name || thread.name });
      }
    };
    patch({ typing: true });
    const watch = watchTurn({
      start: start || (() => bridge.readGroupRound(groupId, requestId)),
      read: () => bridge.readGroupRound(groupId, requestId),
      stop: () => bridge.stopGroupRound(groupId, requestId),
    }, {
      snapshot: run => {
        responded = run.responded || [];
        // stop deliberately omits history when Hermes is unavailable.
        if (run.messages.length || !['cancelled', 'interrupted'].includes(run.status)) {
          setMessages(current => ({ ...current, [threadId]: run.messages }));
          patch({ preview: previewOf(run.messages, t('暂无会话')), lastActivityAt: Math.floor(Date.now() / 1000), time: t('刚刚') });
        }
      },
      done: (_, status) => finish(undefined, status === 'completed'),
      error: error => finish(error),
    });
    watchesRef.current[threadId] = watch;
    turnsRef.current[threadId] = () => watch.stop();
    if (AppState.currentState && AppState.currentState !== 'active') watch.pause();
  }, [replyNotifier]);

  const adopt = useCallback((url: string, token: string, device: string, options?: { fullGroups?: boolean }): Promise<void> => {
    const key = `${url}\n${token}`;
    if (syncRef.current?.key === key) return syncRef.current.work;
    const generation = ++syncGeneration.current;
    const revisions = { ...revisionsRef.current };
    const work = (async () => {
    const bridge = client.current?.baseUrl === normalizeUrl(url) && client.current.token === token
      ? client.current : createBridgeClient(url, token);
    // Publish the host-owned agent, but do not put this optional write ahead of
    // the reads needed to render the connected app.
    void bridge.ensureCodexAgent().catch(() => {});
    const [rawBots, sessions, savedPrefs, nativeSnapshot, nativeBindings, activeTurns, cachedSnapshot] = await Promise.all([
      bridge.bots(),
      bridge.sessions(),
      bridge.prefs(),
      readNativeGroupSnapshot(),
      readNativeBindings().catch(() => [] as NativeBinding[]),
      bridge.activeTurns().catch(error => {
        if (error instanceof BridgeError && error.code === 'unauthorized') throw error;
        return [] as BridgeRun[];
      }),
      readHermesSnapshot(),
    ]);
    const sameCacheHost = cachedSnapshot.hostUrl && normalizeUrl(cachedSnapshot.hostUrl) === bridge.baseUrl;
    const cachedGroups = sameCacheHost
      ? cachedSnapshot.threads.filter(row => row.kind === 'group' && row.groupId && !row.localGroup)
      : [];
    const pending = activeTurns.filter(run => !run.requestId.startsWith('group-'));

    // A conversation another agent opened is listed in history, never used as the main chat.
    const newest = (botId: string): BridgeSession | undefined =>
      sessions
        .filter((row) => row.bot === botId && !row.archived && !row.fromAgent && !row.title?.startsWith('Group · ') && !row.title?.startsWith('Mobile room · '))
        .sort((left, right) => right.lastActive - left.lastActive)[0];

    const loaded = await Promise.all(
      rawBots.map(async (raw) => {
        const running = pending.find(run => run.bot === raw.id);
        const latest = running ? sessions.find(row => row.id === running.sessionId && row.bot === raw.id)
          || { id: running.sessionId, bot: raw.id, lastActive: Date.now() / 1000, messageCount: 0 } as BridgeSession : newest(raw.id);
        const threadId = `bot:${raw.id}`;
        const memRows = messagesRef.current[threadId];
        const rows = (memRows && memRows.length) ? memRows : (sameCacheHost ? (cachedSnapshot.messages[threadId] || []) : []);
        const options = optionsRef.current[raw.id];
        const pick = readModelPick(savedPrefs, raw.profile || 'default');
        return { raw, latest, rows, options, pick };
      }),
    );

    const departmentAssignments = savedPrefs.mobileBotSections as Record<string, string> | undefined;
    const sectionForServerBot = (botId: string): string | undefined => {
      const clean = normalizeDepartmentName(departmentAssignments?.[botId]);
      return clean || undefined;
    };
    const prefCoordinatorId = typeof savedPrefs.mobileCoordinatorBotId === 'string' ? savedPrefs.mobileCoordinatorBotId : '';
    const serverHasCoordinator = loaded.some(entry => entry.raw.permissions?.coordinator === true);
    const nextBots = loaded.map((entry) => {
      const baseBot = toBot(entry.raw);
      const permissions = !serverHasCoordinator && prefCoordinatorId && entry.raw.id === prefCoordinatorId
        ? {
            crossSpace: baseBot.permissions?.crossSpace === true,
            manageCreated: baseBot.permissions?.manageCreated === true,
            coordinator: true,
          }
        : baseBot.permissions;
      return { ...baseBot, permissions, section: sectionForServerBot(entry.raw.id) };
    });
    const nextThreads: Thread[] = loaded.map((entry) => {
      const threadId = `bot:${entry.raw.id}`;
      const rows = entry.rows;
      // A refresh keeps the task list it already read for the same session.
      const previous = threadsRef.current.find((thread) => thread.id === threadId);
      const todos = previous && previous.sessionId === entry.latest?.id ? previous.todos : undefined;
      const lastActivityAt = normalizeEpochSec(entry.latest?.lastActive) || undefined;
      return {
        id: threadId,
        kind: 'bot',
        botId: entry.raw.id,
        name: entry.raw.name,
        description: entry.raw.description || '',
        tag: entry.raw.tag || '',
        preview: previewOf(
          rows,
          entry.latest ? t("{0} 条消息", {"0": entry.latest.messageCount}) : t("暂无会话"),
        ),
        lastActivityAt,
        time: lastActivityAt ? relativeTime(lastActivityAt) : '',
        threadModel: entry.pick?.model || entry.options?.current || '',
        sessionId: entry.latest?.id,
        pinned: (savedPrefs.mobilePinnedBots as Record<string, boolean> | undefined)?.[entry.raw.id] === true,
        section: sectionForServerBot(entry.raw.id),
        todos,
        unread: false,
      };
    });
    const nextMessages: Record<string, Message[]> = {};
    loaded.forEach((entry) => {
      nextMessages[`bot:${entry.raw.id}`] = entry.rows;
    });
    const savedLocalPins = { ...cachedSnapshot.localPinned, ...localPinnedRef.current };
    localPinnedRef.current = savedLocalPins;
    const savedPrefOrder = Array.isArray(savedPrefs.mobilePinnedOrder)
      ? (savedPrefs.mobilePinnedOrder as unknown[]).filter((id): id is string => typeof id === 'string')
      : [];
    const mergedOrder = savedPrefOrder.length
      ? [...savedPrefOrder, ...pinnedOrderRef.current.filter(id => !savedPrefOrder.includes(id))]
      : (pinnedOrderRef.current.length ? pinnedOrderRef.current : cachedSnapshot.pinnedOrder);
    if (mergedOrder.length) {
      pinnedOrderRef.current = mergedOrder;
      setPinnedOrder(mergedOrder);
    }

    const nextOptions: Record<string, BridgeModels> = {};
    const nextPicks: Record<string, ModelRef> = {};
    const profiles: Record<string, string> = {};
    loaded.forEach(({ raw, options, pick }) => {
      profiles[raw.id] = raw.profile || 'default';
      if (options) nextOptions[raw.id] = options;
      if (pick) nextPicks[raw.id] = pick;
    });
    const primary = loaded.find(entry => entry.raw.primary);
    const model = primary?.options?.current || '';
    const provider = primary?.options?.currentProvider || '';

    if (generation !== syncGeneration.current) return;
    const sameHost = client.current?.baseUrl === bridge.baseUrl && client.current.token === bridge.token;
    if (!sameHost) {
      Object.values(watchesRef.current).forEach(watch => watch.detach());
      watchesRef.current = {}; turnsRef.current = {};
      modelRefreshedAtRef.current = {};
    }
    client.current = bridge;
    profilesRef.current = profiles;
    optionsRef.current = nextOptions;
    picksRef.current = nextPicks;
    setModelOptions(nextOptions);
    setModelPicks(nextPicks);
    chatPreferencesRef.current = Object.fromEntries(rawBots.map(raw => [raw.id, readChatPreferences(savedPrefs, raw.profile || 'default')]));
    setChatPreferences(chatPreferencesRef.current);
    const canonicalBindings = canonicalNativeBindings(nativeBindings);
    const nativeBotsFromDisk = canonicalBindings
      .filter(binding => !nextBots.some(bot => bot.id === binding.id))
      .map(nativeBindingToBot);
    setBots(current => {
      const merged = [...nextBots, ...nativeBotsFromDisk];
      const seen = new Set(merged.map(bot => bot.id));
      const extraNative = current.filter(bot => bot.nativeBinding && !seen.has(bot.id));
      return [...merged, ...extraNative];
    });
    const preserve = (id: string) => sameHost && (Boolean(turnsRef.current[id]) || revisionsRef.current[id] !== revisions[id]);
    const savedLocalGroups = nativeSnapshot.threads.filter(thread => thread.localGroup);
    const nativeBotIds = new Set(canonicalBindings.map(binding => binding.id));
    setThreads(current => {
      const priorNativeThreads = new Map(
        current
          .filter(thread => thread.kind === 'bot' && (nativeBotIds.has(thread.botId) || botsRef.current.some(bot => bot.id === thread.botId && bot.nativeBinding)))
          .map(thread => [thread.id, thread]),
      );
      const nativeBotThreads: Thread[] = canonicalBindings
        .filter(binding => !nextThreads.some(row => row.id === `bot:${binding.id}`))
        .map(binding => {
          const prior = priorNativeThreads.get(`bot:${binding.id}`);
          const cachedMsgs = sameCacheHost ? cachedSnapshot.messages[`bot:${binding.id}`] : cachedSnapshot.messages[`bot:${binding.id}`];
          const lastCached = cachedMsgs?.length ? cachedMsgs[cachedMsgs.length - 1] : undefined;
          const cachedEpoch = normalizeEpochSec(lastCached?.createdAt);
          const isPinned = savedLocalPins[`bot:${binding.id}`] ?? prior?.pinned ?? false;
          return prior ? {
            ...prior,
            name: binding.name,
            section: binding.section,
            pinned: isPinned,
            sessionId: binding.sessionId || prior.sessionId,
          } : {
            id: `bot:${binding.id}`,
            kind: 'bot' as const,
            botId: binding.id,
            name: binding.name,
            section: binding.section,
            pinned: isPinned,
            preview: lastCached?.text ? lastCached.text.replace(/\s+/g, ' ').trim().slice(0, 90) : `${t('已绑定 {0} 原生账号', { '0': binding.provider === 'cue' ? 'Cue' : 'Muse' })}${nativeQuotaLabel(binding.quota) ? ` · ${nativeQuotaLabel(binding.quota)}` : ''}`,
            lastActivityAt: cachedEpoch || undefined,
            time: cachedEpoch ? relativeTime(cachedEpoch) : '',
            threadModel: '',
            sessionId: binding.sessionId,
          };
        });
      const extraNativeThreads = [...priorNativeThreads.values()].filter(
        thread => !nextThreads.some(row => row.id === thread.id) && !nativeBotThreads.some(row => row.id === thread.id),
      );
      const retainedHostGroups = current.filter(thread => sameHost && thread.groupId && !thread.localGroup && !nextThreads.some(row => row.id === thread.id));
      const hydratedCachedGroups = !sameHost ? cachedGroups.filter(group => !current.some(row => row.id === group.id)) : [];
      return [
        ...nextThreads.map(thread => {
          const prior = current.find(row => row.id === thread.id);
          return prior && preserve(thread.id) ? { ...thread, sessionId: prior.sessionId,
            typing: prior.typing, tool: prior.tool, todos: prior.todos, preview: prior.preview, lastActivityAt: prior.lastActivityAt, time: prior.time } : thread;
        }),
        ...retainedHostGroups,
        ...hydratedCachedGroups,
        ...nativeBotThreads,
        ...extraNativeThreads,
        ...savedLocalGroups
          .filter(thread => !nextThreads.some(row => row.id === thread.id))
          .map(thread => ({ ...thread, pinned: savedLocalPins[thread.id] ?? thread.pinned })),
        ...current.filter(thread => sameHost && thread.localGroup && !nextThreads.some(row => row.id === thread.id) && !savedLocalGroups.some(saved => saved.id === thread.id)),
      ];
    });
    setMessages(current => {
      const merged: Record<string, Message[]> = {
        ...Object.fromEntries(Object.entries(current).filter(([id]) => id.startsWith('bot:native:'))),
        ...Object.fromEntries(savedLocalGroups.map(thread => [thread.id, nativeSnapshot.messages[thread.id] || current[thread.id] || []])),
        ...Object.fromEntries(Object.entries(current).filter(([id]) =>
          sameHost && threadsRef.current.some(thread => thread.id === id && (thread.groupId || thread.localGroup)))),
        ...Object.fromEntries(cachedGroups.map(group => [group.id, current[group.id] || cachedSnapshot.messages[group.id] || []])),
        ...Object.fromEntries(Object.entries(nextMessages).map(([id, rows]) => [id, preserve(id) ? current[id] || rows : rows])),
      };
      for (const binding of canonicalBindings) {
        const tid = `bot:${binding.id}`;
        if ((!merged[tid] || !merged[tid].length) && cachedSnapshot.messages[tid]?.length) {
          merged[tid] = cachedSnapshot.messages[tid];
        }
      }
      return merged;
    });
    setConnection({ status: 'connected', url, device, model, provider });
    syncedRef.current = key;
    setPrefs((current) => ({
      ...current,
      host: hostOf(url),
      connected: true,
    }));
    // Async step 2: load groups (without blocking initial render), active group rounds, devices, health, and models.
    void Promise.all([
      bridge.groups(options?.fullGroups ? undefined : 2).then(groups => groups.map(group => ({ group }))).catch(error => {
        if (error instanceof BridgeError && error.code === 'unauthorized') throw error;
        return undefined;
      }),
      bridge.activeGroupRounds().catch(() => [] as GroupRunRef[]),
    ]).then(([groupsResult, groupRunsResult]) => {
      if (generation !== syncGeneration.current || client.current !== bridge) return;
      if (groupsResult !== undefined) {
        const groupThreads = groupsResult.map(({ group }) => {
          const prev = threadsRef.current.find(row => row.id === group.id);
          const prevMsgs = messagesRef.current[group.id] || cachedSnapshot.messages[group.id] || [];
          const pinned = savedLocalPins[group.id] ?? prev?.pinned ?? false;
          return groupThread(group, prevMsgs, pinned);
        });
        const activeIds = new Set(groupThreads.map(row => row.id));
        setThreads(current => {
          const withoutStaleGroups = current.filter(row => !row.groupId || row.localGroup || preserve(row.id) || activeIds.has(row.id));
          const existingIds = new Set(withoutStaleGroups.map(row => row.id));
          const updated = withoutStaleGroups.map(row => {
            if (!row.groupId || preserve(row.id)) return row;
            const fresh = groupThreads.find(item => item.id === row.id);
            return fresh || row;
          });
          const added = groupThreads.filter(row => !existingIds.has(row.id));
          return added.length ? [...updated, ...added] : updated;
        });
        void Promise.all(groupsResult.map(async ({ group }) => ({ group, rows: await bridge.groupMessages(group.id).catch(() => undefined) })))
          .then(results => {
            if (generation !== syncGeneration.current || client.current !== bridge) return;
            for (const result of results) {
              if (!result.rows) continue;
              setMessages(current => ({ ...current, [result.group.id]: result.rows! }));
              setThreads(current => current.map(thread => thread.id === result.group.id
                ? { ...thread, preview: previewOf(result.rows!, t('暂无会话')) } : thread));
            }
          }).catch(() => {});
        groupRunsResult.forEach(run => {
          const thread = groupThreads.find(row => row.groupId === run.groupId);
          if (thread && !turnsRef.current[thread.id]) observeGroup(bridge, thread, run.requestId);
        });
      }
    }).catch(() => {});
    void bridge.devices().then(devices => {
      if (generation === syncGeneration.current && client.current === bridge) setDevices(devices);
    }).catch(() => {
      if (generation === syncGeneration.current && client.current === bridge) setDevices([]);
    });
    void bridge.health().then(health => {
      if (generation === syncGeneration.current && client.current === bridge) {
        setConnection(state => ({ ...state, health }));
      }
    }).catch(() => {});
    const nowMs = Date.now();
    const botsNeedingModels = rawBots.filter(raw => !sameHost || !optionsRef.current[raw.id] || nowMs - (modelRefreshedAtRef.current[raw.id] || 0) > 5 * 60 * 1000);
    if (botsNeedingModels.length > 0) void Promise.all(botsNeedingModels.map(async raw => ({ botId: raw.id, options: await bridge.models(raw.id).catch(() => undefined) })))
      .then(results => {
        if (generation !== syncGeneration.current || client.current !== bridge) return;
        const refreshed = { ...optionsRef.current };
        const fetchedAt = Date.now();
        for (const result of results) {
          if (result.options) {
            refreshed[result.botId] = result.options;
            modelRefreshedAtRef.current[result.botId] = fetchedAt;
          }
        }
        optionsRef.current = refreshed;
        setModelOptions(refreshed);
        const primaryOptions = results.find(result => rawBots.find(bot => bot.id === result.botId)?.primary)?.options;
        if (primaryOptions) {
          setConnection(state => ({ ...state, model: primaryOptions.current, provider: primaryOptions.currentProvider }));
          setThreads(current => current.map(thread => thread.botId && !thread.threadModel
            ? { ...thread, threadModel: refreshed[thread.botId]?.current || '' } : thread));
        }
      }).catch(() => {});
    // Prioritize active/viewing & pinned bots before backgrounding the rest in small batches.
    const messageEntries = loaded.filter(entry => entry.latest).sort((left, right) => {
      const leftId = `bot:${left.raw.id}`, rightId = `bot:${right.raw.id}`;
      const leftView = viewingThreadRef.current === leftId ? 0 : 1;
      const rightView = viewingThreadRef.current === rightId ? 0 : 1;
      if (leftView !== rightView) return leftView - rightView;
      const leftPin = (savedPrefs.mobilePinnedBots as Record<string, boolean> | undefined)?.[left.raw.id] ? 0 : 1;
      const rightPin = (savedPrefs.mobilePinnedBots as Record<string, boolean> | undefined)?.[right.raw.id] ? 0 : 1;
      if (leftPin !== rightPin) return leftPin - rightPin;
      return (right.latest?.lastActive || 0) - (left.latest?.lastActive || 0);
    });
    void (async () => {
      for (let i = 0; i < messageEntries.length; i += 3) {
        if (generation !== syncGeneration.current || client.current !== bridge) return;
        const batch = messageEntries.slice(i, i + 3);
        const results = await Promise.all(batch.map(async entry => ({
          threadId: `bot:${entry.raw.id}`,
          sessionId: entry.latest!.id,
          botId: entry.raw.id,
          lastActive: entry.latest!.lastActive,
          rows: await bridge.messages(entry.raw.id, entry.latest!.id, 60).catch(() => undefined),
        })));
        if (generation !== syncGeneration.current || client.current !== bridge) return;
        for (const result of results) {
          if (!result.rows || threadsRef.current.find(thread => thread.id === result.threadId)?.sessionId !== result.sessionId) continue;
          const rows = toMessages(result.threadId, result.botId, result.rows);
          setMessages(current => {
            const serverIds = new Set(rows.map(message => message.id));
            const localTurnMessages = (current[result.threadId] || []).filter(message =>
              (message.from === 'user' && message.id.startsWith('m-') || message.id.startsWith('run:')) &&
              !serverIds.has(message.id) && !rows.some(serverMessage =>
                serverMessage.from === message.from && serverMessage.text === message.text));
            return { ...current, [result.threadId]: [...rows, ...localTurnMessages] };
          });
          const activitySec = normalizeEpochSec(result.lastActive) || undefined;
          setThreads(current => current.map(thread => thread.id === result.threadId
            ? {
                ...thread,
                preview: previewOf(rows, t('暂无会话')),
                ...(activitySec ? { lastActivityAt: activitySec, time: relativeTime(activitySec) } : {}),
              }
            : thread));
        }
      }
    })().catch(() => {});
    if (generation !== syncGeneration.current) return;
    pending.forEach(run => {
      const id = `bot:${run.bot}`;
      if (!turnsRef.current[id] && nextThreads.some(thread => thread.id === id)) {
        observeRun(bridge, id, run.bot, run.sessionId, run.requestId);
      }
    });
    })().catch(error => {
      // Success and failure belong to the same snapshot. An invalidated read
      // must not make refresh/retry/startup discard a newer valid pairing.
      if (generation === syncGeneration.current) throw error;
    });
    syncRef.current = { key, work };
    void work.finally(() => { if (syncRef.current?.work === work) syncRef.current = null; }).catch(() => {});
    return work;
  }, [observeRun, observeGroup]);

  const refreshModels = useCallback(async (botId: string) => {
    const active = client.current;
    if (!active) throw new BridgeError(t('请先连接服务器。'));
    const options = await active.models(botId);
    if (client.current !== active) return;
    optionsRef.current = { ...optionsRef.current, [botId]: options };
    setModelOptions(optionsRef.current);
    setThreads(current => current.map(thread => thread.botId === botId
      ? { ...thread, threadModel: picksRef.current[botId]?.model || options.current } : thread));
  }, []);

  const selectModel = useCallback(async (botId: string, pick: ModelRef | null) => {
    const active = client.current;
    const profile = profilesRef.current[botId];
    if (!active || profile === undefined) throw new BridgeError(t('请先连接服务器。'));
    // Serialize edits, read a fresh snapshot and preserve every unrelated desktop preference.
    const write = modelWrites.current.catch(() => undefined).then(async () => {
      if (client.current !== active) throw new BridgeError(t('连接已改变，请重新选择模型。'));
      const saved = await active.prefs();
      if (client.current !== active) throw new BridgeError(t('连接已改变，请重新选择模型。'));
      await active.savePrefs(withModelPick(saved, profile, pick));
      if (client.current !== active) throw new BridgeError(t('连接已改变，请重新选择模型。'));
      const next = { ...picksRef.current };
      if (pick) next[botId] = pick;
      else delete next[botId];
      picksRef.current = next;
      setModelPicks(next);
      setThreads(current => current.map(thread => thread.botId === botId
        ? { ...thread, threadModel: pick?.model || optionsRef.current[botId]?.current || '' } : thread));
    });
    modelWrites.current = write;
    await write;
  }, []);

  const refresh = useCallback(async () => {
    const active = client.current;
    const current = connectionRef.current;
    if (!active) return;
    try {
      await adopt(current.url, active.token, current.device, { fullGroups: true });
    } catch (error) {
      const message =
        error instanceof BridgeError ? error.message : t("无法从桥接服务读取数据。");
      const unauthorized = error instanceof BridgeError && error.code === 'unauthorized';
      // One failed refresh of a paired, synced phone is a hiccup, not "offline":
      // keep the controls usable and let each action report its own error.
      const keep = !unauthorized && syncedRef.current !== null && client.current === active;
      setConnection((state) => ({ ...state, status: keep ? state.status : 'error', error: message }));
      if (unauthorized) {
        syncedRef.current = null;
        savedRef.current = null;
        await writeSaved(null);
      }
      throw error;
    }
  }, [adopt]);

  const saveChatPreferences = useCallback<Store['saveChatPreferences']>(async (botId, value) => {
    const active = client.current;
    const profile = profilesRef.current[botId];
    const isNativeBot = Boolean(botsRef.current.find(bot => bot.id === botId)?.nativeBinding);
    if (!active || profile === undefined || isNativeBot) {
      if (!isNativeBot && threadsRef.current.some(thread => thread.botId === botId && thread.id.startsWith('bot:'))) {
        throw new BridgeError(t('请先连接服务器。'));
      }
      const previous = chatPreferencesRef.current[botId] || readChatPreferences({}, '');
      chatPreferencesRef.current = { ...chatPreferencesRef.current, [botId]: { ...previous, ...value } };
      setChatPreferences(chatPreferencesRef.current);
      return;
    }
    // All whole-document preference writes share the model queue.
    // The switch moves at once; a failed write puts it back and reports why.
    const before = chatPreferencesRef.current[botId] || readChatPreferences({}, profile);
    chatPreferencesRef.current = { ...chatPreferencesRef.current, [botId]: { ...before, ...value } };
    setChatPreferences(chatPreferencesRef.current);
    const write = modelWrites.current.catch(() => undefined).then(async () => {
      if (client.current !== active) throw new BridgeError(t('连接已改变，请重试。'));
      const saved = await active.prefs();
      if (client.current !== active) throw new BridgeError(t('连接已改变，请重试。'));
      const updated = withChatPreferences(saved, profile, value);
      await active.savePrefs(updated);
      if (client.current !== active) throw new BridgeError(t('连接已改变，请重试。'));
      chatPreferencesRef.current = { ...chatPreferencesRef.current, [botId]: readChatPreferences(updated, profile) };
      setChatPreferences(chatPreferencesRef.current);
    });
    modelWrites.current = write;
    try {
      await write;
    } catch (error) {
      if (client.current === active) {
        const restored = { ...(chatPreferencesRef.current[botId] || before) };
        (Object.keys(value) as (keyof ChatPreferences)[]).forEach(key => { (restored as Record<string, unknown>)[key] = before[key]; });
        chatPreferencesRef.current = { ...chatPreferencesRef.current, [botId]: restored };
        setChatPreferences(chatPreferencesRef.current);
      }
      throw error;
    }
  }, []);

  const loadSessions = useCallback<Store['loadSessions']>(async botId => {
    const active = client.current;
    if (!active) throw new BridgeError(t('请先连接服务器。'));
    const rows = await active.sessions(botId);
    if (client.current !== active) throw new BridgeError(t('连接已改变，请重试。'));
    return sessionsForBot(rows, botId);
  }, []);

  const loadHistory = useCallback<Store['loadHistory']>(async (botId, offset) => {
    const active = client.current;
    if (!active || syncedRef.current === null) throw new BridgeError(t('请先连接服务器。'));
    const page = await active.history(botId, offset);
    if (client.current !== active) throw new BridgeError(t('连接已改变，请重试。'));
    return { ...page, sessions: page.sessions.filter(row => row.bot === botId) };
  }, []);

  const loadMonitor = useCallback<Store['loadMonitor']>(async () => {
    const active = client.current;
    if (!active || syncedRef.current === null) throw new BridgeError(t('请先连接服务器。'));
    const snapshot = await active.monitor();
    if (client.current !== active) throw new BridgeError(t('连接已改变，请重试。'));
    return snapshot;
  }, []);

  const bridgeCall = useCallback(async <T,>(run: (active: BridgeClient) => Promise<T>) => {
    const active = client.current;
    if (!active || syncedRef.current === null) throw new BridgeError(t('请先连接服务器。'));
    const result = await run(active);
    if (client.current !== active) throw new BridgeError(t('连接已改变，请重试。'));
    return result;
  }, []);
  const withLinkedAccounts = useCallback(<T,>(run: (accounts: BridgeClient['linkedAccounts']) => Promise<T>) =>
    bridgeCall(active => run(active.linkedAccounts)), [bridgeCall]);
  const codexCall = bridgeCall;
  const loadCodexStatus = useCallback(() => codexCall(active => active.codexStatus()), [codexCall]);
  const loadCodexChats = useCallback((cursor?: string) => codexCall(active => active.codexChats(cursor)), [codexCall]);
  const loadCodexMessages = useCallback((threadId: string) => codexCall(active => active.codexMessages(threadId)), [codexCall]);
  const sendCodexMessage = useCallback((threadId: string, prompt: string) => codexCall(active => active.codexSend(threadId, prompt)), [codexCall]);
  const startCodexWatch = useCallback((spec: CodexWatchSpec) => codexCall(active => active.startCodexWatch(spec)), [codexCall]);
  const pauseCodexWatch = useCallback(() => codexCall(active => active.pauseCodexWatch()), [codexCall]);

  const loadTranscript = useCallback<Store['loadTranscript']>(async (botId, sessionId, offset) => {
    const active = client.current;
    if (!active || syncedRef.current === null) throw new BridgeError(t('请先连接服务器。'));
    const page = await active.transcript(botId, sessionId, offset);
    if (client.current !== active) throw new BridgeError(t('连接已改变，请重试。'));
    return page;
  }, []);

  const loadTodos = useCallback<Store['loadTodos']>(async (threadId) => {
    const active = client.current;
    const thread = threadsRef.current.find((entry) => entry.id === threadId);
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
    if (client.current !== active) return;
    setThreads((current) =>
      current.map((entry) =>
        // A turn that started meanwhile streams its own, newer list.
        entry.id === threadId && entry.sessionId === sessionId && !entry.typing && !sameTodos(entry.todos, todos)
          ? { ...entry, todos }
          : entry,
      ),
    );
  }, []);

  const retry = useCallback(async () => {
    const saved = savedRef.current;
    if (!saved) return;
    const synced = syncedRef.current === `${saved.url}\n${saved.token}` && client.current !== null;
    // Returning to the app re-syncs quietly; only a phone that never synced shows "connecting".
    if (!synced) setConnection((state) => ({ ...state, status: 'connecting', error: undefined }));
    try {
      await adopt(saved.url, saved.token, saved.device);
    } catch (error) {
      const unauthorized = error instanceof BridgeError && error.code === 'unauthorized';
      if (unauthorized) {
        syncedRef.current = null;
        savedRef.current = null;
        await writeSaved(null);
      }
      const message = error instanceof BridgeError
        ? error.message
        : t("桥接服务未响应，请检查 Tailscale 是否已连接。");
      if (synced && !unauthorized && savedRef.current === saved) {
        setConnection((state) => ({ ...state, error: message }));
        return;
      }
      setConnection((state) => ({
        ...state,
        status: 'error',
        // A rejected token was deleted above, so this phone is no longer paired.
        device: unauthorized ? '' : state.device,
        error: message,
      }));
    }
  }, [adopt]);

  const connect = useCallback(
    async (rawUrl: string, code: string) => {
      const url = normalizeUrl(rawUrl);
      if (!url) throw new BridgeError(t("请先填写桥接服务的 HTTPS 地址。"), 'no_url');
      if (!code.trim()) throw new BridgeError(t("请填写在服务器上生成的配对码。"), 'no_code');
      setConnection((state) => ({ ...state, status: 'connecting', url, error: undefined }));

      try {
        const health = await bridgeHealth(url);
        if (!health.ok) {
          throw new BridgeError(t("桥接服务已运行，但 Hermes 未响应。"), 'no_hermes');
        }

        const deviceName =
          Platform.OS === 'ios' ? 'iPhone' : Platform.OS === 'android' ? 'Android' : t("当前浏览器");
        const paired = await bridgePair(url, code, deviceName);

        await adopt(url, paired.token, paired.device.name);
        const saved = { url, token: paired.token, device: paired.device.name };
        savedRef.current = saved;
        await writeSaved(saved);
      } catch (error) {
        const message =
          error instanceof BridgeError
            ? error.message
            : t("无法连接桥接服务，请检查地址、Tailscale 和服务器状态。");
        setConnection((state) => ({ ...state, status: 'error', error: message, url }));
        throw error;
      }
    },
    [adopt],
  );

  const disconnect = useCallback(async () => {
    const active = client.current;
    if (active?.nativeRelay && typeof active.nativeRelay.register === 'function' && relayWasActiveRef.current) {
      relayWasActiveRef.current = false;
      const deviceId = relayDeviceIdFor(connectionRef.current.device, active.token);
      void active.nativeRelay.register(deviceId, []).catch(() => undefined);
    }
    replySpeaker.cancel();
    syncGeneration.current++;
    syncRef.current = null;
    Object.values(watchesRef.current).forEach(watch => watch.detach());
    watchesRef.current = {};
    turnsRef.current = {};
    client.current = null;
    syncedRef.current = null;
    savedRef.current = null;
    await writeSaved(null);
    void clearHermesHostSnapshot().catch(() => undefined);
    setConnection({ status: 'offline', url: '', device: '', model: '', provider: '' });
    setDevices([]);
    profilesRef.current = {};
    optionsRef.current = {};
    picksRef.current = {};
    setModelOptions({});
    setModelPicks({});
    chatPreferencesRef.current = {};
    setChatPreferences({});
    const remainingNativeBots = botsRef.current.filter(bot => bot.nativeBinding);
    const remainingLocalThreads = threadsRef.current.filter(
      thread => thread.localGroup || remainingNativeBots.some(bot => bot.id === thread.botId),
    );
    if (remainingNativeBots.length || remainingLocalThreads.length) {
      botsRef.current = remainingNativeBots;
      threadsRef.current = remainingLocalThreads;
      setBots(remainingNativeBots);
      setThreads(remainingLocalThreads);
      setMessages(current => {
        const next: Record<string, Message[]> = {};
        remainingLocalThreads.forEach(thread => {
          if (current[thread.id]) next[thread.id] = current[thread.id];
        });
        return next;
      });
    } else {
      setBots(demo.current.bots);
      setThreads(demo.current.threads);
      setMessages(demo.current.messages);
    }
    pinnedOrderRef.current = remainingLocalThreads.filter(row => row.pinned).map(row => row.id);
    setPinnedOrder(pinnedOrderRef.current);
    setPrefs((current) => ({ ...current, connected: false, host: PREFS.host }));
  }, [replySpeaker]);

  const revokeDevice = useCallback(async (id: string) => {
    const active = client.current;
    if (!active) return;
    await active.revokeDevice(id);
    setDevices((current) => current.filter((device) => device.id !== id));
  }, []);

  // A phone that was paired once should not ask again at every launch.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [saved, hermesSnap] = await Promise.all([readSaved(), readHermesSnapshot()]);
      if (!saved || cancelled) return;
      savedRef.current = saved;
      const sameCacheHost = Boolean(hermesSnap.hostUrl && normalizeUrl(hermesSnap.hostUrl) === normalizeUrl(saved.url));
      const cachedServerBots = sameCacheHost ? hermesSnap.bots.filter(bot => !bot.nativeBinding) : [];
      const cachedServerThreads = sameCacheHost
        ? hermesSnap.threads.filter(thread => !thread.localGroup && !cachedServerBots.some(bot => bot.id === thread.botId && bot.nativeBinding))
        : [];
      if (Object.keys(hermesSnap.localPinned).length) {
        localPinnedRef.current = { ...hermesSnap.localPinned, ...localPinnedRef.current };
      }
      if (hermesSnap.pinnedOrder.length) {
        pinnedOrderRef.current = hermesSnap.pinnedOrder;
        setPinnedOrder(hermesSnap.pinnedOrder);
      }
      if (sameCacheHost) {
        picksRef.current = hermesSnap.modelPicks;
        setModelPicks(hermesSnap.modelPicks);
        chatPreferencesRef.current = hermesSnap.chatPreferences;
        setChatPreferences(hermesSnap.chatPreferences);
      }
      // Replace bundled demo bots immediately once a saved pairing exists,
      // showing cached real bots/groups/history while the bridge connects.
      const nativeBots = botsRef.current.filter(bot => bot.nativeBinding);
      const localThreads = threadsRef.current.filter(
        thread => thread.localGroup || nativeBots.some(bot => bot.id === thread.botId),
      );
      const mergedBots = [...cachedServerBots, ...nativeBots];
      const serverIds = new Set(cachedServerThreads.map(row => row.id));
      const mergedThreads = [
        ...cachedServerThreads.map(row => {
          const epoch = normalizeEpochSec(row.lastActivityAt);
          return {
            ...row,
            pinned: row.id.startsWith('bot:') && cachedServerBots.some(b => b.id === row.botId)
              ? row.pinned
              : (localPinnedRef.current[row.id] ?? row.pinned),
            ...(epoch ? { lastActivityAt: epoch, time: relativeTime(epoch) } : {}),
          };
        }),
        ...localThreads.filter(row => !serverIds.has(row.id)),
      ];
      botsRef.current = mergedBots;
      threadsRef.current = mergedThreads;
      setBots(mergedBots);
      setThreads(mergedThreads);
      if (sameCacheHost && Object.keys(hermesSnap.messages).length) {
        setMessages(current => {
          const next: Record<string, Message[]> = {};
          for (const row of localThreads) {
            if (current[row.id]) next[row.id] = current[row.id];
          }
          for (const [tid, msgs] of Object.entries(hermesSnap.messages)) {
            if (!next[tid]?.length && msgs.length) next[tid] = msgs;
          }
          return next;
        });
      }
      setConnection((state) => ({ ...state, status: 'connecting', url: saved.url, device: saved.device }));
      try {
        await adopt(saved.url, saved.token, saved.device);
      } catch (error) {
        if (cancelled) return;
        const unauthorized = error instanceof BridgeError && error.code === 'unauthorized';
        if (unauthorized) {
          savedRef.current = null;
          await writeSaved(null);
        }
        setConnection({
          status: 'error',
          url: saved.url,
          device: unauthorized ? '' : saved.device,
          model: '',
          provider: '',
          error:
            error instanceof BridgeError
              ? error.message
              : t("桥接服务未响应，请检查 Tailscale 是否已连接。"),
        });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [adopt]);

  // Coming back from Tailscale or another app is the usual moment the bridge is
  // reachable again.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      setAppActive(state === 'active');
      if (state !== 'active') replySpeaker.cancel();
      Object.values(watchesRef.current).forEach(watch => state === 'active' ? watch.resume() : watch.pause());
      if (state === 'active') {
        if (savedRef.current) void retry();
        const activeSubIds = Array.from(museSubscriptionsRef.current);
        if (activeSubIds.length) {
          setTimeout(() => {
            if (AppState.currentState && AppState.currentState !== 'active') return;
            for (const subId of activeSubIds) {
              const accId = subId.startsWith('muse-sub:') ? subId.slice('muse-sub:'.length) : '';
              if (accId) void ensureMuseSubscription(accId).catch(() => undefined);
            }
          }, 250);
        }
      }
    });
    return () => subscription.remove();
  }, [retry, replySpeaker, ensureMuseSubscription]);

  const executeRelayedNativeRequest = useCallback(async (request: NativeRelayRequest): Promise<string> => {
    const bot = botsRef.current.find(row => row.id === request.agentId);
    const binding = bot?.nativeBinding;
    if (!binding || !binding.sessionId) {
      throw new Error('Phone-native agent is not bound to an active session.');
    }
    if (binding.crossSpace === false) {
      throw new Error('Cross-space communication is disabled for this phone-native agent.');
    }
    const prompt = formatCrossSpacePromptForNative(request.sender, request.message);
    const relayAssistantId = `relay:${request.requestId}`;
    let replyText = '';
    if (binding.provider === 'cue') {
      replyText = await withNativeSessionQueue(binding.accountId, binding.sessionId, () =>
        sendCueMessageWithWatchdog({
          accountId: binding.accountId,
          sessionId: binding.sessionId!,
          threadId: '',
          botId: binding.id,
          prompt,
          assistantId: relayAssistantId,
          label: binding.name,
          idleMs: 110_000,
        }),
      );
      if (replyText.trim()) refreshNativeQuotaInBackground('cue', binding.accountId);
    } else if (binding.provider === 'muse') {
      const initialSessionId = await readCrossSpaceMuseSessionId(binding.accountId);
      replyText = await withNativeSessionQueue(binding.accountId, initialSessionId || `cross-space:${binding.accountId}`, async () => {
        const { createMuseAccountSession, isMuseLazySessionId, MUSE_LAZY_SESSION_ID, museNative: museGateway } = await import('./museNative');
        let sessionId = await readCrossSpaceMuseSessionId(binding.accountId);
        if (!sessionId) {
          const created = await createMuseAccountSession(binding.accountId, museGateway.gatewayRequest).catch(() => '');
          if (created && created !== binding.accountId && !isMuseLazySessionId(created)) {
            sessionId = created;
            await saveCrossSpaceMuseSessionId(binding.accountId, sessionId);
          }
        }
        const requestId = `muse-relay-${request.requestId}`;
        let stopWatchdog: () => void = () => undefined;
        const reply = new Promise<string>((resolve, reject) => {
          stopWatchdog = createLivenessWatchdog(
            () => musePendingRef.current[requestId]?.lastDeltaAt || 0,
            () => {
              delete musePendingRef.current[requestId];
              reject(new Error(`${binding.name} 回复超时。`));
            },
            110_000,
            300_000,
          );
          musePendingRef.current[requestId] = {
            threadId: '',
            botId: binding.id,
            assistantId: relayAssistantId,
            text: '',
            accountId: binding.accountId,
            sessionId: sessionId || MUSE_LAZY_SESSION_ID,
            lastDeltaAt: Date.now(),
            resolve: value => { stopWatchdog(); resolve(value); },
            reject: error => { stopWatchdog(); reject(error); },
          };
        });
        void reply.catch(() => undefined);
        try {
          const relayPayload: Record<string, unknown> = {
            ...(sessionId && !isMuseLazySessionId(sessionId) ? { session_id: sessionId } : {}),
            node_id: museNodeId(binding.accountId),
            items: [{ type: 'text', text: prompt }],
            capabilities: MUSE_CHAT_CAPABILITIES,
          };
          const result = await sendMuseStreamWithRetry({
            requestId,
            accountId: binding.accountId,
            payload: relayPayload,
          });
          if (result.status < 200 || result.status >= 300) throw new Error(`Muse 请求失败（HTTP ${result.status}）`);
          const ackError = museStreamAckError(result.body);
          if (ackError) throw new Error(ackError);
          const ack = museStreamAck(result.body) || museJson(result.body);
          const ackResult = ack.result && typeof ack.result === 'object' ? ack.result as Record<string, any> : {};
          const ackSessionId = String(ack.session_id || ack.sessionId || ackResult.session_id || ackResult.sessionId || '').trim();
          if ((!sessionId || isMuseLazySessionId(sessionId)) && ackSessionId && ackSessionId !== binding.accountId) {
            sessionId = ackSessionId;
            await saveCrossSpaceMuseSessionId(binding.accountId, ackSessionId);
          }
          const pending = musePendingRef.current[requestId];
          if (pending) {
            if (sessionId) pending.sessionId = sessionId;
            pending.userMessageId = String(ack.user_message_id || ack.userMessageId || ack.message_id || ackResult.user_message_id || ackResult.userMessageId || ackResult.message_id || '');
            pending.acknowledged = true;
            const earlyEvents = pending.earlyEvents || [];
            pending.earlyEvents = [];
            for (const event of earlyEvents) museEventHandlerRef.current(event);
          }
          if (pending?.userMessageId && !pending.text.trim() && sessionId && !isMuseLazySessionId(sessionId)) {
            scheduleMuseHistoryBackfill(requestId, binding.accountId, sessionId, pending.userMessageId, 4000);
          }
          return await reply;
        } finally {
          stopWatchdog();
          const pending = musePendingRef.current[requestId];
          if (pending?.doneTimer) clearTimeout(pending.doneTimer);
          if (pending?.fallbackTimer) clearTimeout(pending.fallbackTimer);
          delete musePendingRef.current[requestId];
        }
      });
      if (replyText.trim()) refreshNativeQuotaInBackground('muse', binding.accountId);
    } else {
      throw new Error('Unsupported phone-native provider.');
    }
    const cleanReply = replyText.trim();
    const targetThreadId = `bot:${binding.id}`;
    if (cleanReply && threadsRef.current.some(row => row.id === targetThreadId)) {
      const noticeText = t('已自动回复来自「{0}」的跨空间消息。', { '0': request.sender });
      setMessages(current => ({
        ...current,
        [targetThreadId]: [
          ...(current[targetThreadId] || []),
          { id: `${relayAssistantId}:notice`, from: '', text: noticeText, notice: true },
        ],
      }));
    }
    return cleanReply;
  }, [ensureMuseSubscription, refreshNativeQuotaInBackground, scheduleMuseHistoryBackfill]);

  const relayAgents = useMemo(() => {
    const bindings = bots
      .map(bot => bot.nativeBinding)
      .filter((binding): binding is NativeBinding => Boolean(binding));
    return buildNativeRelayAgents(bindings);
  }, [bots]);
  const relayAgentsSignature = useMemo(() => JSON.stringify(relayAgents), [relayAgents]);

  useEffect(() => {
    const active = client.current;
    if (connection.status !== 'connected' || !appActive || !active?.nativeRelay) return;
    if (
      typeof active.nativeRelay.register !== 'function' ||
      typeof active.nativeRelay.poll !== 'function' ||
      typeof active.nativeRelay.reply !== 'function'
    ) {
      return;
    }
    const agents = JSON.parse(relayAgentsSignature) as ReturnType<typeof buildNativeRelayAgents>;
    const deviceId = relayDeviceIdFor(connection.device, active.token);
    if (agents.length === 0) {
      if (relayWasActiveRef.current) {
        relayWasActiveRef.current = false;
        void active.nativeRelay.register(deviceId, []).catch(() => undefined);
      }
      return;
    }
    relayWasActiveRef.current = true;
    const loop = createNativeRelayLoop({
      deviceId,
      agents,
      transport: active.nativeRelay,
      execute: executeRelayedNativeRequest,
    });
    return () => {
      loop.stop(false);
    };
  }, [connection.status, connection.url, connection.device, appActive, relayAgentsSignature, executeRelayedNativeRequest]);

  useEffect(() => () => {
    replySpeaker.cancel();
    syncGeneration.current++;
    Object.values(watchesRef.current).forEach(watch => watch.detach());
    watchesRef.current = {};
  }, [replySpeaker]);

  /* ----------------------------------------------------------- the bots */

  const addBot = useCallback<Store['addBot']>(
    async ({ name, shape, color, model, section, selectedModel, nativeBinding }) => {
      const label = name.trim() || t("新智能体");
      const cleanSection = normalizeDepartmentName(section);
      if (nativeBinding) {
        const resolvedNativeSection = cleanSection || normalizeDepartmentName(nativeBinding.section) || undefined;
        const createdBinding = await persistNativeBinding({ ...nativeBinding, name: label, section: resolvedNativeSection, avatarColor: color, avatarShape: shape, avatarStyle: nativeBinding.avatarStyle });
        if (!createdBinding.sessionId) throw new BridgeError(t('该账号尚无可用的原生会话。请先刷新账号会话后再创建 Bot。'));
        if (resolvedNativeSection) void registerDepartment(resolvedNativeSection);
        await reloadNativeBindings();
        const id = createdBinding.id;
        const bot: Bot = {
          ...nativeBindingToBot(createdBinding),
          name: label,
          shape: createdBinding.avatarShape || shape,
          color: createdBinding.avatarColor || color,
          avatarStyle: createdBinding.avatarStyle,
          section: createdBinding.section || undefined,
          session: createdBinding.sessionId.slice(0, 8),
        };
        setBots(current => [...current.filter(entry => entry.id !== id), bot]);
        const threadId = `bot:${id}`;
        setThreads(current => {
          const preview = `${t('已绑定 {0} 原生账号', { '0': createdBinding.provider === 'cue' ? 'Cue' : 'Muse' })}${nativeQuotaLabel(createdBinding.quota) ? ` · ${nativeQuotaLabel(createdBinding.quota)}` : ''}`;
          const existing = current.some(entry => entry.id === threadId);
          if (existing) return current.map(entry => entry.id === threadId
            ? { ...entry, name: label, section: bot.section, sessionId: createdBinding.sessionId, preview }
            : entry.kind === 'group' ? withUpdatedGroupMemberBinding(entry, createdBinding) : entry);
          return [{ id: threadId, kind: 'bot', botId: id, name: label, section: bot.section, preview, time: t('刚刚'), threadModel: '', sessionId: createdBinding.sessionId }, ...current];
        });
        setMessages(current => ({ ...current, [threadId]: [] }));
        return threadId;
      }
      const online = syncedRef.current !== null;
      const taken = bots.map((bot) => bot.id);
      // A Hermes profile name is ASCII; the display name travels as the title.
      const profile = profileNameFor(label, taken);
      const id = online ? profile : uniqueId(slug(label), taken);
      const bot: Bot = {
        id,
        name: label,
        shape,
        color,
        section: cleanSection || undefined,
        role: online ? 'Hermes' : t("新建"),
        session: Math.random().toString(16).slice(2, 6),
      };
      if (cleanSection) {
        void registerDepartment(cleanSection);
        if (!online) void writeLocalBotSection(id, cleanSection);
      }
      setBots((current) => [...current, bot]);
      const threadId = online
        ? `bot:${id}`
        : uniqueId(`${id}-thread`, threadsRef.current.map((thread) => thread.id));
      setThreads((current) => [
        {
          id: threadId,
          kind: 'bot',
          botId: bot.id,
          name: label,
          description: bot.description,
          tag: bot.tag,
          section: bot.section,
          preview: online ? t("正在服务器上创建…") : t("已创建演示智能体。"),
          time: t("刚刚"),
          threadModel: online ? '' : model,
        },
        ...current,
      ]);
      setMessages((current) => ({ ...current, [threadId]: [] }));

      if (online && client.current) {
        const active = client.current;
        const createPromise = active
          .createBot({
            name: profile,
            title: label,
            color,
            shape,
            ...(selectedModel ? { model: selectedModel } : {}),
          })
          .then(async (created) => {
            if (client.current !== active) return undefined;
            profilesRef.current[created.id] = created.profile || 'default';
            // Pre-warm both models and the initial conversation session in parallel so
            // the first user message dispatches immediately without waiting on createSession.
            const [options, initialSession] = await Promise.all([
              active.models(created.id).catch(() => undefined),
              active.createSession(created.id, label).catch(() => undefined),
            ]);
            if (client.current !== active) return undefined;
            if (options) {
              optionsRef.current = { ...optionsRef.current, [created.id]: options };
              setModelOptions(optionsRef.current);
            }
            if (selectedModel) {
              const nextPicks = { ...picksRef.current, [created.id]: selectedModel };
              picksRef.current = nextPicks;
              setModelPicks(nextPicks);
            }
            setBots((current) =>
              current.map((entry) => (entry.id === id ? { ...toBot(created), name: label, section: cleanSection || undefined } : entry)),
            );
            if (cleanSection) {
              try {
                const write = modelWrites.current.catch(() => undefined).then(async () => {
                  const saved = await active.prefs();
                  const assignments = { ...((saved.mobileBotSections as Record<string, string> | undefined) || {}), [created.id]: cleanSection };
                  await active.savePrefs({ ...saved, mobileBotSections: assignments });
                });
                modelWrites.current = write;
                await write;
                void writeLocalBotSection(created.id, cleanSection);
              } catch {
                setConnection((state) => ({ ...state, error: t('智能体已创建，但部门设置未保存。请稍后在智能体设置中重试。') }));
              }
            }
            setThreads((current) =>
              current.map((entry) =>
                entry.id === threadId
                  ? {
                      ...entry,
                      botId: created.id,
                      sessionId: entry.sessionId || initialSession?.id,
                      preview: t("暂无会话"),
                      time: '',
                      threadModel: selectedModel?.model || options?.current || '',
                    }
                  : entry,
              ),
            );
            return { botId: created.id, sessionId: initialSession?.id };
          })
          .catch((error: unknown) => {
            const message =
              error instanceof BridgeError ? error.message : t("无法创建智能体。");
            // Nothing exists on the server, so the placeholder goes away.
            setBots((current) => current.filter((entry) => entry.id !== id));
            setThreads((current) => current.filter((entry) => entry.id !== threadId));
            setConnection((state) => ({ ...state, error: t("无法创建智能体：{0}", { "0": message }) }));
            return undefined;
          })
          .finally(() => {
            if (pendingBotCreatesRef.current[id] === createPromise) {
              delete pendingBotCreatesRef.current[id];
            }
          });
        pendingBotCreatesRef.current[id] = createPromise;
      }
      return threadId;
    },
    [bots],
  );

  const updateBot = useCallback<Store['updateBot']>(
    async (id, patch) => {
      const hasSection = patch.section !== undefined;
      const cleanSection = hasSection ? normalizeDepartmentName(patch.section) : '';
      const resolvedSection = cleanSection || undefined;
      const nativeBinding = botsRef.current.find(bot => bot.id === id)?.nativeBinding;
      if (nativeBinding) {
        const nextBinding = await updateNativeBotPresentation(id, {
          ...(patch.name !== undefined ? { name: patch.name } : {}),
          ...(hasSection ? { section: resolvedSection } : {}),
          ...(patch.color !== undefined ? { avatarColor: patch.color } : {}),
          ...(patch.shape !== undefined ? { avatarShape: patch.shape } : {}),
          ...(patch.avatarStyle !== undefined ? { avatarStyle: patch.avatarStyle } : {}),
        });
        if (!nextBinding) throw new BridgeError(t('找不到已绑定的账号。'));
        if (cleanSection) void registerDepartment(cleanSection);
        const syncedSection = normalizeDepartmentName(nextBinding.section) || undefined;
        setBots(current => current.map(bot => bot.id === id ? {
          ...bot, ...patch, avatarStyle: nextBinding.avatarStyle, section: syncedSection, nativeBinding: nextBinding,
        } : bot));
        setThreads(current => current.map(thread => thread.kind === 'bot' && thread.botId === id ? {
          ...thread,
          ...(patch.name !== undefined ? { name: patch.name } : {}),
          ...(hasSection ? { section: syncedSection } : {}),
        } : thread.kind === 'group' ? withUpdatedGroupMemberBinding(thread, nextBinding) : thread));
        return;
      }
      const active = client.current;
      const serverBot = threadsRef.current.some(thread => thread.botId === id && thread.id.startsWith('bot:'));
      const bridgePatch = {
        ...(patch.name ? { title: patch.name } : {}),
        ...(patch.color ? { color: patch.color } : {}),
        ...(patch.shape ? { shape: patch.shape } : {}),
        ...(patch.tag !== undefined ? { tag: patch.tag } : {}),
      };
      const hasBridgeFields = Object.keys(bridgePatch).length > 0;
      if (serverBot || active || savedRef.current) {
        if (!active || syncedRef.current === null) throw new BridgeError(t('请先连接服务器。'));
        if (hasBridgeFields) {
          await active.updateBot(id, bridgePatch);
          if (client.current !== active) throw new BridgeError(t('连接已改变，请重试。'));
        }
      }
      if (hasSection) {
        if (active) {
          const write = modelWrites.current.catch(() => undefined).then(async () => {
            if (client.current !== active) throw new BridgeError(t('连接已改变，请重试。'));
            const saved = await active.prefs();
            const assignments = { ...((saved.mobileBotSections as Record<string, string> | undefined) || {}) };
            if (cleanSection) assignments[id] = cleanSection;
            else delete assignments[id];
            await active.savePrefs({ ...saved, mobileBotSections: assignments });
            if (client.current !== active) throw new BridgeError(t('连接已改变，请重试。'));
          });
          modelWrites.current = write;
          await write;
        }
        await writeLocalBotSection(id, cleanSection);
        if (cleanSection) void registerDepartment(cleanSection);
      }
      setBots((current) => current.map((bot) => (bot.id === id ? { ...bot, ...patch, ...(hasSection ? { section: resolvedSection } : {}) } : bot)));
      if (patch.name) {
        setThreads((current) =>
          current.map((thread) =>
            thread.kind === 'bot' && thread.botId === id ? { ...thread, name: patch.name! } : thread,
          ),
        );
      }
      if (patch.tag !== undefined) {
        setThreads((current) => current.map((thread) =>
          thread.kind === 'bot' && thread.botId === id ? { ...thread, tag: patch.tag } : thread,
        ));
      }
      if (hasSection) {
        setThreads(current => current.map(thread => thread.kind === 'bot' && thread.botId === id
          ? { ...thread, section: resolvedSection } : thread));
      }
    },
    [],
  );

  /* ------------------------------------------- what a bot is and runs */

  const saveDescription = useCallback<Store['saveDescription']>(async (botId, text) => {
    const active = client.current;
    const wanted = text.trim();
    const serverBot = threadsRef.current.some(thread => thread.botId === botId && thread.id.startsWith('bot:'));
    if (!serverBot && !active && !savedRef.current) {
      setBots(current => current.map(bot => bot.id === botId ? { ...bot, description: wanted } : bot));
      return;
    }
    if (!active || syncedRef.current === null) throw new BridgeError(t('请先连接服务器。'));
    const saved = await active.updateBot(botId, { description: wanted, soul: true });
    if (client.current !== active) throw new BridgeError(t('连接已改变，请重试。'));
    const description = typeof saved?.role === 'string' ? saved.role : wanted;
    setBots((current) => current.map((bot) => (bot.id === botId ? { ...bot, description } : bot)));
    setThreads((current) => current.map((thread) => (thread.botId === botId ? { ...thread, description } : thread)));
    if (wanted) {
      void active.autoTag(botId, true).then((raw) => {
        if (client.current !== active) return;
        const next = toBot(raw);
        setBots((current) => current.map((bot) => (bot.id === botId ? { ...bot, tag: next.tag, tagAuto: next.tagAuto } : bot)));
        setThreads((current) => current.map((thread) => (thread.botId === botId ? { ...thread, tag: next.tag } : thread)));
      }).catch(() => undefined);
    }
  }, []);

  const setBotPermissions = useCallback<Store['setBotPermissions']>(async (botId, values) => {
    const existingNative = botsRef.current.find(bot => bot.id === botId)?.nativeBinding;
    if (existingNative) {
      if (values.crossSpace === undefined) return;
      const nextCrossSpace = Boolean(values.crossSpace);
      const updated = await updateNativeBindingCrossSpace(botId, nextCrossSpace);
      if (!updated) throw new BridgeError(t('找不到已绑定的账号。'));
      setBots(current => current.map(bot => bot.id === botId ? {
        ...bot,
        nativeBinding: updated,
        permissions: { crossSpace: nextCrossSpace, manageCreated: false },
      } : bot));
      return;
    }
    const active = client.current;
    if (!active || syncedRef.current === null) throw new BridgeError(t('请先连接服务器。'));
    const snapshot = botsRef.current;
    const before = snapshot.find(bot => bot.id === botId)?.permissions ?? { crossSpace: false, manageCreated: false, coordinator: false };
    const optimisticNext: Bot['permissions'] = values.coordinator === true
      ? { ...before, ...values, crossSpace: true, manageCreated: true, coordinator: true }
      : ({ ...before, ...values } as Bot['permissions']);
    setBots(current => current.map(bot => {
      if (bot.id === botId) return { ...bot, permissions: optimisticNext };
      if (values.coordinator === true && !bot.nativeBinding && bot.permissions?.coordinator) {
        return { ...bot, permissions: { ...bot.permissions, coordinator: false } };
      }
      return bot;
    }));
    try {
      const raw = await active.setPermissions(botId, values);
      if (client.current !== active) throw new BridgeError(t('连接已改变，请重试。'));
      const serverPerms = toBot(raw).permissions ?? { crossSpace: false, manageCreated: false, coordinator: false };
      setBots(current => current.map(bot => {
        if (bot.id === botId) return { ...bot, permissions: serverPerms };
        if (serverPerms.coordinator && !bot.nativeBinding && bot.permissions?.coordinator) {
          return { ...bot, permissions: { ...bot.permissions, coordinator: false } };
        }
        return bot;
      }));
      if (values.coordinator !== undefined && typeof active.prefs === 'function' && typeof active.savePrefs === 'function') {
        void active.prefs().then(saved => {
          if (client.current !== active) return;
          const currentPrefId = typeof saved.mobileCoordinatorBotId === 'string' ? saved.mobileCoordinatorBotId : '';
          const nextPrefId = serverPerms.coordinator ? botId : (currentPrefId === botId ? '' : currentPrefId);
          if (nextPrefId === currentPrefId) return;
          return active.savePrefs({ ...saved, mobileCoordinatorBotId: nextPrefId });
        }).catch(() => undefined);
      }
    } catch (error) {
      const coordinatorUnsupported =
        values.coordinator !== undefined &&
        error instanceof BridgeError &&
        (error.code === 'bad_permissions' || /bad_permissions|crossSpace|manageCreated/i.test(error.message));
      if (coordinatorUnsupported && client.current === active) {
        const nextCoordinator = Boolean(values.coordinator);
        try {
          let fallbackPerms: Bot['permissions'] = {
            crossSpace: nextCoordinator ? true : before.crossSpace === true,
            manageCreated: nextCoordinator ? true : before.manageCreated === true,
            coordinator: nextCoordinator,
          };
          if (nextCoordinator) {
            const fallbackRaw = await active.setPermissions(botId, { crossSpace: true, manageCreated: true });
            if (client.current !== active) throw new BridgeError(t('连接已改变，请重试。'));
            const basePerms = toBot(fallbackRaw).permissions;
            fallbackPerms = {
              crossSpace: basePerms?.crossSpace ?? true,
              manageCreated: basePerms?.manageCreated ?? true,
              coordinator: true,
            };
          }
          if (typeof active.prefs === 'function' && typeof active.savePrefs === 'function') {
            try {
              const saved = await active.prefs();
              if (client.current === active) {
                const currentPrefId = typeof saved.mobileCoordinatorBotId === 'string' ? saved.mobileCoordinatorBotId : '';
                const nextPrefId = nextCoordinator ? botId : (currentPrefId === botId ? '' : currentPrefId);
                await active.savePrefs({ ...saved, mobileCoordinatorBotId: nextPrefId });
              }
            } catch { /* ignore prefs persistence errors */ }
          }
          if (client.current !== active) throw new BridgeError(t('连接已改变，请重试。'));
          setBots(current => current.map(bot => {
            if (bot.id === botId) return { ...bot, permissions: fallbackPerms };
            if (nextCoordinator && !bot.nativeBinding && bot.permissions?.coordinator) {
              return { ...bot, permissions: { ...bot.permissions, coordinator: false } };
            }
            return bot;
          }));
          return;
        } catch (fallbackError) {
          if (client.current === active) setBots(snapshot);
          throw fallbackError;
        }
      }
      if (client.current === active) setBots(snapshot);
      throw error;
    }
  }, []);

  const autoTagBot = useCallback<Store['autoTagBot']>(async (botId) => {
    const active = client.current;
    if (!active || syncedRef.current === null) throw new BridgeError(t('请先连接服务器。'));
    const raw = await active.autoTag(botId, false);
    if (client.current !== active) throw new BridgeError(t('连接已改变，请重试。'));
    const next = toBot(raw);
    setBots((current) => current.map((bot) => (bot.id === botId ? { ...bot, tag: next.tag, tagAuto: next.tagAuto } : bot)));
    setThreads((current) => current.map((thread) => (thread.botId === botId ? { ...thread, tag: next.tag } : thread)));
  }, []);

  const loadJobs = useCallback<Store['loadJobs']>(async (botId) => {
    const bot = botsRef.current.find(row => row.id === botId);
    if (bot?.nativeBinding?.provider === 'muse') {
      return listMuseSchedules(bot.nativeBinding.accountId);
    }
    if (bot?.nativeBinding?.provider === 'cue') {
      return listCueSchedules(bot.nativeBinding.accountId);
    }
    const active = client.current;
    if (!active) throw new BridgeError(t('请先连接服务器。'));
    return readSchedules(await active.jobs(botId));
  }, []);

  const createJob = useCallback<Store['createJob']>(async (botId, input) => {
    const active = client.current;
    if (!active) throw new BridgeError(t('请先连接服务器。'));
    await active.createJob(botId, input);
  }, []);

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
    const active = client.current;
    if (!active) throw new BridgeError(t('请先连接服务器。'));
    await active.jobAction(botId, jobId, action);
  }, []);

  const loadBotTools = useCallback<Store['loadBotTools']>(async (botId) => {
    const active = client.current;
    if (!active) throw new BridgeError(t('请先连接服务器。'));
    return active.botTools(botId);
  }, []);

  const saveBotMcpServer = useCallback<Store['saveBotMcpServer']>(async (botId, name, spec) => {
    const active = client.current;
    if (!active) throw new BridgeError(t('请先连接服务器。'));
    return active.saveBotMcpServer(botId, name, spec);
  }, []);

  const deleteBotMcpServer = useCallback<Store['deleteBotMcpServer']>(async (botId, name) => {
    const active = client.current;
    if (!active) throw new BridgeError(t('请先连接服务器。'));
    return active.deleteBotMcpServer(botId, name);
  }, []);

  const loadPushRelay = useCallback<Store['loadPushRelay']>(async () => {
    const active = client.current;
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
  }, []);

  const savePushRelay = useCallback<Store['savePushRelay']>(async (config) => {
    const normalized = await writeLocalPushRelay(config);
    const active = client.current;
    if (active && syncedRef.current !== null) {
      const write = modelWrites.current.catch(() => undefined).then(async () => {
        if (client.current !== active) throw new BridgeError(t('连接已改变，请重试。'));
        const saved = await active.prefs();
        await active.savePrefs({ ...saved, mobilePushRelay: normalized });
      });
      modelWrites.current = write;
      await write;
    }
    return normalized;
  }, []);

  const testPushRelay = useCallback<Store['testPushRelay']>(async (config) => {
    const normalized = normalizePushRelayConfig(config);
    if (!normalized.url) throw new BridgeError(t('请先填写有效的推送地址。'));
    const active = client.current;
    if (active && syncedRef.current !== null) {
      try {
        return await active.testPushRelay(normalized);
      } catch (error) {
        if (!(error instanceof BridgeError) || error.status !== 404) throw error;
      }
    }
    const headers: Record<string, string> = { 'Content-Type': normalized.kind === 'ntfy' ? 'text/plain; charset=utf-8' : 'application/json' };
    if (normalized.token) headers.Authorization = `Bearer ${normalized.token}`;
    if (normalized.kind === 'ntfy') headers.Title = 'Hermes Bot';
    const body = normalized.kind === 'ntfy'
      ? 'Hermes Bot test notification'
      : JSON.stringify({ title: 'Hermes Bot', body: t('离线推送通道测试成功，后台任务完成将即时通知你。'), group: normalized.group || 'Hermes Bot' });
    const response = await fetch(normalized.url, { method: 'POST', headers, body });
    return { ok: response.ok, status: response.status, ...(response.ok ? {} : { error: `HTTP ${response.status}` }) };
  }, []);

  const loadRuns = useCallback<Store['loadRuns']>(async (botId) => {
    const bot = botsRef.current.find(row => row.id === botId);
    if (bot?.nativeBinding?.provider === 'muse') {
      return listMuseTaskRuns(bot.nativeBinding.accountId);
    }
    if (bot?.nativeBinding?.provider === 'cue') {
      return [];
    }
    const active = client.current;
    if (!active) throw new BridgeError(t('请先连接服务器。'));
    return active.runs(botId);
  }, []);

  const loadRunMessages = useCallback<Store['loadRunMessages']>(async (botId, sessionId) => {
    const active = client.current;
    if (!active) throw new BridgeError(t('请先连接服务器。'));
    return toMessages(`run:${sessionId}`, botId, await active.messages(botId, sessionId));
  }, []);

  const loadNativeHistory = useCallback<Store['loadNativeHistory']>(async threadId => {
    const generation = (nativeHistoryGeneration.current[threadId] || 0) + 1;
    nativeHistoryGeneration.current[threadId] = generation;
    const thread = threadsRef.current.find(row => row.id === threadId);
    const binding = thread?.kind === 'bot' ? botsRef.current.find(bot => bot.id === thread.botId)?.nativeBinding : undefined;
    if (!binding?.sessionId || (binding.provider !== 'muse' && binding.provider !== 'cue')) return;
    const expectedAccountId = binding.accountId;
    const expectedSessionId = binding.sessionId;
    if (binding.provider === 'cue') {
      // Pre-warm Cue Socket.IO connection immediately in parallel with history loading.
      void cueNative.startSocket(binding.accountId, binding.sessionId).catch(() => undefined);
      let result = await cueNative.request(binding.accountId, `/api/chat/getSessionView?${new URLSearchParams({ sessionId: binding.sessionId, type: 'private', layout: 'events' })}`, 'GET');
      if (result.status === 404 || result.status >= 400) result = await cueNative.request(binding.accountId, `/api/chat/getSessionV2?${new URLSearchParams({ sessionId: binding.sessionId, type: 'private', historyLimit: '100' })}`, 'GET');
      if (result.status < 200 || result.status >= 300) throw new Error(`Cue 历史读取失败（HTTP ${result.status}）`);
      const rows = parseCueHistory(JSON.parse(result.body));
      const currentThread = threadsRef.current.find(row => row.id === threadId);
      const currentBinding = currentThread?.kind === 'bot' ? botsRef.current.find(bot => bot.id === currentThread.botId)?.nativeBinding : undefined;
      if (nativeHistoryGeneration.current[threadId] !== generation || currentBinding?.provider !== 'cue' || currentBinding.accountId !== expectedAccountId || currentBinding.sessionId !== expectedSessionId || !rows.length) return;
      const history: Message[] = rows.map(row => ({
        id: `cue-history:${row.id}`,
        from: row.role === 'user' ? 'user' : binding.id,
        text: row.text,
        ...(row.createdAtMs ? { createdAt: row.createdAtMs } : {}),
      }));
      setMessages(current => ({
        ...current,
        [threadId]: mergeNativeHistoryMessages(history, current[threadId] || [], 'cue-history:'),
      }));
      const last = history[history.length - 1];
      const lastEpoch = normalizeEpochSec(last?.createdAt) || undefined;
      if (last) patchNativeThread(threadId, last.text, !currentThread?.typing, lastEpoch);
      return;
    }
    // Pre-warm Muse subscription and VM gateway ticket cache in parallel with history loading.
    void ensureMuseSubscription(binding.accountId).catch(() => undefined);
    let museSessionId = binding.sessionId;
    if (isMuseLazySessionId(museSessionId)) {
      const discovered = await listMuseAccountSessions(binding.accountId)
        .then(list => list.find(item => item.id && item.id !== binding.accountId))
        .catch(() => undefined);
      if (!discovered?.id) return;
      museSessionId = discovered.id;
      await attachMuseBindingSession(binding.id, discovered.id, discovered.title || 'Muse session').catch(() => undefined);
      await reloadNativeBindings().catch(() => undefined);
    }
    const result = await museNative.gatewayRequest(binding.accountId, '/chat/history?session_id=' + encodeURIComponent(museSessionId) + '&limit=50', 'GET', null);
    if (result.status < 200 || result.status >= 300) throw new Error(`Muse 历史读取失败（HTTP ${result.status}）`);
    const parsed = museJson(result.body);
    const events = museHistoryEvents(parsed);
    const history: Message[] = [];
    const extractedFromHistory: MuseInteractivePrompt[] = [];
    for (const [index, item] of events.entries()) {
      if (!item || typeof item !== 'object') continue;
      const event = item as Record<string, unknown>;
      const name = museEventName(event);
      if (index >= Math.max(0, events.length - 5)) {
        extractedFromHistory.push(...museEventInteractivePrompts(event, binding.accountId, museSessionId));
      }
      if (name !== 'message.user' && name !== 'message.assistant' && name !== 'delta.message_done') continue;
      const payload = museEventPayload(event);
      const content = museEventText(name, { ...event, ...payload });
      const artifacts = museEventArtifacts({ ...event, ...payload });
      if (!content && !artifacts.length) continue;
      const createdAt = museEventTimestampMs(event);
      history.push({
        id: `muse-history:${museEventMessageId(event) || index}`,
        from: name === 'message.user' ? 'user' : binding.id,
        text: content || artifacts.map(a => a.name).join(', '),
        ...(artifacts.length ? { artifacts } : {}),
        ...(createdAt ? { createdAt } : {}),
      });
    }
    if (extractedFromHistory.length) {
      upsertMusePrompts(binding.accountId, extractedFromHistory);
    }
    void refreshMusePrompts(binding.accountId).catch(() => undefined);
    const currentThread = threadsRef.current.find(row => row.id === threadId);
    const currentBinding = currentThread?.kind === 'bot' ? botsRef.current.find(bot => bot.id === currentThread.botId)?.nativeBinding : undefined;
    if (nativeHistoryGeneration.current[threadId] !== generation || currentBinding?.provider !== 'muse' || currentBinding.accountId !== expectedAccountId || (currentBinding.sessionId !== expectedSessionId && currentBinding.sessionId !== museSessionId) || !history.length) return;
    const existingRows = messagesRef.current[threadId] || [];
    const existingLastCreatedAt = existingRows.length ? existingRows[existingRows.length - 1]?.createdAt : undefined;
    setMessages(current => ({
      ...current,
      [threadId]: mergeNativeHistoryMessages(history, current[threadId] || [], 'muse-history:'),
    }));
    const last = history[history.length - 1];
    const lastEpoch = normalizeEpochSec(last?.createdAt) || normalizeEpochSec(existingLastCreatedAt) || currentThread?.lastActivityAt || undefined;
    if (last) patchNativeThread(threadId, last.text, !currentThread?.typing, lastEpoch);
  }, [patchNativeThread, refreshMusePrompts, reloadNativeBindings, upsertMusePrompts]);
  nativeHistoryLoader.current = loadNativeHistory;

  const removeBot = useCallback<Store['removeBot']>(async (id) => {
    if (botById(id)?.primary) throw new BridgeError(t('主智能体不能删除。'));
    const nativeBot = botsRef.current.find(bot => bot.id === id)?.nativeBinding;
    const active = client.current;
    const serverBot = !nativeBot && threadsRef.current.some(thread => thread.botId === id && thread.id.startsWith('bot:'));
    if (!nativeBot && (serverBot || active || savedRef.current)) {
      if (!active || syncedRef.current === null) throw new BridgeError(t('请先连接服务器。'));
      await active.deleteBot(id);
      if (client.current !== active) throw new BridgeError(t('连接已改变，请重试。'));
    }
    const remainingBindings = nativeBot ? await removeNativeBinding(id) : [];
    const removed = new Set(threadsRef.current.filter(thread =>
      (thread.kind === 'bot' && thread.botId === id) ||
      (thread.kind === 'group' && !groupHasEnoughMembers(withoutGroupMember(thread, id)))
    ).map(thread => thread.id));
    await Promise.all(threadsRef.current
      .filter(thread => removed.has(thread.id) && thread.localGroup)
      .map(thread => removeNativeGroupSnapshot(thread.id)));
    invalidateSync();
    for (const thread of threadsRef.current) {
      if (removed.has(thread.id) || thread.kind === 'group' && thread.members?.includes(id)) retireThread(thread.id);
    }
    threadsRef.current = threadsRef.current.filter(thread => !removed.has(thread.id)).map(thread => {
      if (thread.kind !== 'group' || !thread.members?.includes(id) && !thread.nativeMembers?.some(member => member.id === id)) return thread;
      const updated = withoutGroupMember(thread, id);
      return { ...updated, typing: false, tool: undefined,
        subtitle: t('{0} 个智能体 · 原生账号群组', { '0': (updated.members?.length || 0) + (updated.nativeMembers?.length || 0) }) };
    });
    setBots(current => {
      const next = current.filter(bot => bot.id !== id);
      if (!nativeBot) return next;
      const remaining = canonicalNativeBindings(remainingBindings);
      const existingIds = new Set(next.map(bot => bot.id));
      const restored = remaining.filter(binding => !existingIds.has(binding.id)).map(nativeBindingToBot);
      return restored.length ? [...next, ...restored] : next;
    });
    setThreads(threadsRef.current);
    setMessages(current => Object.fromEntries(Object.entries(current).filter(([key]) => !removed.has(key))));
    const nextPicks = { ...picksRef.current }; delete nextPicks[id];
    picksRef.current = nextPicks; setModelPicks(nextPicks);
    const nextOptions = { ...optionsRef.current }; delete nextOptions[id];
    optionsRef.current = nextOptions; setModelOptions(nextOptions);
    const nextChatPreferences = { ...chatPreferencesRef.current }; delete nextChatPreferences[id];
    chatPreferencesRef.current = nextChatPreferences; setChatPreferences(nextChatPreferences);
    delete profilesRef.current[id];
  }, [botById, invalidateSync, retireThread]);

  /* ----------------------------------------------------------- the groups */

  const addGroup = useCallback<Store['addGroup']>(
    async ({ name, members, model, nativeMembers }) => {
      const label = name.trim() || t("团队");
      const active = client.current;
      // A group containing direct Cue/Muse accounts is a local native group.
      // It must never be sent to the Hermes bridge, which cannot impersonate
      // those accounts and would otherwise produce a misleading API group.
      if ((nativeMembers?.length || 0) > 0 || members.some(memberId => botsRef.current.find(bot => bot.id === memberId)?.nativeBinding)) {
        if (members.length && (!active || syncedRef.current === null)) throw new BridgeError(t('混合群还包含 Hermes 智能体，请先连接 Hermes 服务。'));
        const id = uniqueId(`${slug(label)}-group`, threadsRef.current.map(thread => thread.id));
        const firstNative = nativeMembers?.[0];
        const firstHermes = bots.find(bot => bot.id === members[0]);
        const subtitle = t("{0} 个智能体 · 原生账号群组", { '0': members.length + (nativeMembers?.length || 0) });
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
        if (nativeGroupsRestored.current) {
          const groups = threadsRef.current.filter(row => row.kind === 'group' && (row.localGroup || row.nativeMembers?.length || row.members?.some(memberId => botsRef.current.find(bot => bot.id === memberId)?.nativeBinding)));
          void writeNativeGroupSnapshot({ threads: groups, messages: Object.fromEntries(groups.map(group => [group.id, messages[group.id] || []])) }).catch(() => undefined);
        }
        return id;
      }
      if (active || savedRef.current) {
        if (!active || syncedRef.current === null) throw new BridgeError(t('请先连接服务器。'));
        const group = await active.createGroup({ name: label, members });
        if (client.current !== active) throw new BridgeError(t('连接已改变，请重试。'));
        invalidateSync();
        revisionsRef.current[group.id] = (revisionsRef.current[group.id] || 0) + 1;
        const revision = revisionsRef.current[group.id];
        threadsRef.current = [groupThread(group, []), ...threadsRef.current.filter(row => row.id !== group.id)];
        setThreads(threadsRef.current);
        setMessages(current => ({ ...current, [group.id]: [] }));
        // Acceptance is authoritative even if the follow-up history read is
        // temporarily unavailable. Never invite a duplicate create after success.
        const rows = await active.groupMessages(group.id).catch(() => undefined);
        if (client.current !== active) throw new BridgeError(t('连接已改变，请重试。'));
        if (rows && revisionsRef.current[group.id] === revision && threadsRef.current.some(row => row.id === group.id)) {
          setThreads(current => current.map(row => row.id === group.id ? { ...row, preview: previewOf(rows, t('暂无会话')) } : row));
          setMessages(current => ({ ...current, [group.id]: rows }));
        }
        return group.id;
      }
      const id = uniqueId(
        `${slug(label)}-group`,
        threads.map((thread) => thread.id),
      );
      const first = bots.find((bot) => bot.id === members[0]);
      setThreads((current) => [
        {
          id,
          kind: 'group',
          botId: members[0] ?? '',
          name: label,
          preview: t("{0} · 已创建演示群组。", {"0": first?.name ?? t("智能体")}),
          time: t("刚刚"),
          threadModel: model,
          members,
          subtitle: t("{0} 个智能体 · 各自独立会话", {"0": members.length}),
        },
        ...current,
      ]);
      setMessages((current) => ({ ...current, [id]: [] }));
      return id;
    },
    [bots, threads, invalidateSync],
  );

  const updateGroup = useCallback<Store['updateGroup']>(async (id, patch) => {
    const thread = threadsRef.current.find(row => row.id === id);
    if (!thread) throw new BridgeError(t('此会话已不存在'));
    if (thread.groupId) {
      const active = client.current;
      if (!active || syncedRef.current === null) throw new BridgeError(t('请先连接服务器。'));
      const group = await active.updateGroup(thread.groupId, patch);
      if (client.current !== active) throw new BridgeError(t('连接已改变，请重试。'));
      invalidateSync();
      retireThread(id);
      if (group.id !== id) retireThread(group.id);
      const revision = revisionsRef.current[group.id];
      threadsRef.current = threadsRef.current.map(row => row.id === id
        ? { ...groupThread(group, []), pinned: row.pinned, preview: row.preview, time: row.time } : row);
      setThreads(threadsRef.current);
      setMessages(current => { const next = { ...current }; delete next[id]; next[group.id] = current[id] || []; return next; });
      const rows = await active.groupMessages(group.id).catch(() => undefined);
      if (client.current !== active) throw new BridgeError(t('连接已改变，请重试。'));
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
      if (thread.localGroup && nativeGroupsRestored.current) {
        const groups = threadsRef.current.filter(row => row.kind === 'group' && (row.localGroup || row.nativeMembers?.length || row.members?.some(memberId => botsRef.current.find(bot => bot.id === memberId)?.nativeBinding)));
        void writeNativeGroupSnapshot({ threads: groups, messages: Object.fromEntries(groups.map(group => [group.id, messagesRef.current[group.id] || []])) }).catch(() => undefined);
      }
      return id;
    }
    setThreads((current) =>
      current.map((thread) =>
        thread.id === id
          ? {
              ...thread,
              ...patch,
              subtitle:
                patch.members && patch.members.length > 0
                  ? t("{0} 个智能体 · 各自独立会话", {"0": patch.members.length})
                  : thread.subtitle,
            }
          : thread,
      ),
    );
    return id;
  }, [invalidateSync, retireThread]);

  useEffect(() => {
    if (!nativeGroupsRestored.current || !nativeGroupsHydrated) return;
    const groups = threads.filter(thread => thread.kind === 'group' && thread.nativeGroupPendingMembers?.length);
    if (!groups.length) return;
    const repaired = new Map(groups.map(group => [group.id, clearInterruptedGroupTurns(group)]));
    threadsRef.current = threadsRef.current.map(thread => repaired.get(thread.id) || thread);
    setThreads(threadsRef.current);
    const persistedGroups = threadsRef.current.filter(thread => thread.kind === 'group' && (
      thread.localGroup ||
      thread.nativeMembers?.length ||
      thread.members?.some(memberId => botsRef.current.find(bot => bot.id === memberId)?.nativeBinding)
    ));
    void writeNativeGroupSnapshot({
      threads: persistedGroups,
      messages: Object.fromEntries(persistedGroups.map(group => [group.id, messagesRef.current[group.id] || []])),
    }).catch(() => undefined);
  }, [threads, nativeGroupsHydrated]);

  const leaveGroup = useCallback<Store['leaveGroup']>(async (id) => {
    const thread = threadsRef.current.find(row => row.id === id);
    if (thread?.localGroup) await removeNativeGroupSnapshot(id);
    if (thread?.groupId) {
      const active = client.current;
      if (!active || syncedRef.current === null) throw new BridgeError(t('请先连接服务器。'));
      await active.deleteGroup(thread.groupId);
      if (client.current !== active) throw new BridgeError(t('连接已改变，请重试。'));
    }
    invalidateSync();
    retireThread(id);
    threadsRef.current = threadsRef.current.filter(thread => thread.id !== id);
    setThreads(threadsRef.current);
    setMessages((current) => {
      const next = { ...current };
      delete next[id];
      return next;
    });
  }, [invalidateSync, retireThread]);

  /* -------------------------------------------------------- the threads */

  const patchThread = useCallback((id: string, patch: Partial<Thread>) => {
    setThreads((current) =>
      current.map((thread) => (thread.id === id ? { ...thread, ...patch } : thread)),
    );
  }, []);

  const setModel = useCallback<Store['setModel']>(
    (threadId, model) => patchThread(threadId, { threadModel: model }),
    [patchThread],
  );

  const togglePin = useCallback<Store['togglePin']>(async (threadId) => {
    const active = client.current;
    const write = modelWrites.current.catch(() => undefined).then(async () => {
      const thread = threadsRef.current.find(row => row.id === threadId);
      if (!thread) return;
      const pinned = !thread.pinned;
      const isNativeBot = Boolean(botsRef.current.find(bot => bot.id === thread.botId)?.nativeBinding);
      if (thread.id.startsWith('bot:') && !isNativeBot) {
        if (!active) throw new BridgeError(t('请先连接服务器。'));
        await active.pinBot(thread.botId, pinned);
        if (client.current !== active) return;
      } else {
        localPinnedRef.current = { ...localPinnedRef.current, [threadId]: pinned };
      }
      revisionsRef.current[threadId] = (revisionsRef.current[threadId] || 0) + 1;
      threadsRef.current = threadsRef.current.map(row => row.id === threadId ? { ...row, pinned } : row);
      setThreads(threadsRef.current);
      const nextOrder = pinned
        ? (pinnedOrderRef.current.includes(threadId) ? pinnedOrderRef.current : [...pinnedOrderRef.current, threadId])
        : pinnedOrderRef.current.filter(id => id !== threadId);
      pinnedOrderRef.current = nextOrder;
      setPinnedOrder(nextOrder);
      void writeHermesSnapshot({ pinnedOrder: nextOrder, localPinned: localPinnedRef.current }).catch(() => undefined);
      if (active && client.current === active && typeof active.prefs === 'function' && typeof active.savePrefs === 'function') {
        void active.prefs().then(saved => {
          if (client.current !== active) return;
          return active.savePrefs({ ...saved, mobilePinnedOrder: nextOrder });
        }).catch(() => undefined);
      }
    });
    modelWrites.current = write;
    await write;
  }, []);

  const reorderPinned = useCallback<Store['reorderPinned']>(async (orderedIds) => {
    const deduped: string[] = [];
    for (const id of orderedIds) {
      if (id && !deduped.includes(id)) deduped.push(id);
    }
    pinnedOrderRef.current = deduped;
    setPinnedOrder(deduped);
    await writeHermesSnapshot({ pinnedOrder: deduped, localPinned: localPinnedRef.current }).catch(() => undefined);
    const active = client.current;
    if (!active || syncedRef.current === null || typeof active.prefs !== 'function' || typeof active.savePrefs !== 'function') return;
    const write = modelWrites.current.catch(() => undefined).then(async () => {
      if (client.current !== active) return;
      const saved = await active.prefs();
      if (client.current !== active) return;
      await active.savePrefs({ ...saved, mobilePinnedOrder: deduped });
    });
    modelWrites.current = write;
    await write.catch(() => undefined);
  }, []);

  const clearLocalCache = useCallback(async () => {
    const result = await pruneLocalCacheKeepingRecent(threadsRef.current, pinnedOrderRef.current, localPinnedRef.current);
    const keptSet = new Set(result.keptThreadIds);
    setMessages(current => {
      const next: Record<string, Message[]> = {};
      for (const [tid, rows] of Object.entries(current)) {
        const isTyping = threadsRef.current.some(row => row.id === tid && row.typing);
        if (isTyping) {
          next[tid] = rows;
          continue;
        }
        if (keptSet.has(tid) && Array.isArray(rows) && rows.length) {
          next[tid] = rows.slice(-KEEP_RECENT_MESSAGES_ON_CLEAN);
        }
      }
      return next;
    });
    return {
      freedBytes: result.freedBytes,
      remainingBytes: result.remainingBytes,
      keptCount: result.keptThreadIds.length,
    };
  }, []);

  const refreshThreadMessages = useCallback<Store['refreshThreadMessages']>(async (threadId) => {
    const active = client.current;
    if (!active || syncedRef.current === null) return;
    const thread = threadsRef.current.find(row => row.id === threadId);
    if (!thread) return;
    const isNativeBot = Boolean(botsRef.current.find(bot => bot.id === thread.botId)?.nativeBinding);
    if (isNativeBot) return;
    if (thread.kind === 'group' && thread.groupId) {
      const rows = await active.groupMessages(thread.groupId).catch(() => undefined);
      if (!rows || client.current !== active) return;
      setMessages(current => ({ ...current, [threadId]: rows }));
      setThreads(current => current.map(row => row.id === threadId
        ? { ...row, preview: previewOf(rows, t('暂无会话')) } : row));
      return;
    }
    if (thread.kind === 'bot' && thread.sessionId) {
      const raw = await active.messages(thread.botId, thread.sessionId, 80).catch(() => undefined);
      if (!raw || client.current !== active) return;
      if (threadsRef.current.find(row => row.id === threadId)?.sessionId !== thread.sessionId) return;
      const rows = toMessages(threadId, thread.botId, raw);
      setMessages(current => {
        const serverIds = new Set(rows.map(message => message.id));
        const localTurnMessages = (current[threadId] || []).filter(message =>
          ((message.from === 'user' && message.id.startsWith('m-')) || message.id.startsWith('run:')) &&
          !serverIds.has(message.id) &&
          !rows.some(serverMessage => serverMessage.from === message.from && serverMessage.text === message.text));
        return { ...current, [threadId]: [...rows, ...localTurnMessages] };
      });
      setThreads(current => current.map(row => row.id === threadId
        ? { ...row, preview: previewOf(rows, t('暂无会话')) } : row));
    }
  }, []);

  const markRead = useCallback<Store['markRead']>(
    (threadId) => patchThread(threadId, { unread: false }),
    [patchThread],
  );

  const markUnread = useCallback<Store['markUnread']>(
    (threadId) => patchThread(threadId, { unread: true }),
    [patchThread],
  );

  const removeThread = useCallback<Store['removeThread']>(async (threadId) => {
    const thread = threadsRef.current.find((entry) => entry.id === threadId);
    if (!thread) return;
    if (thread.kind === 'group') { await leaveGroup(threadId); return; }
    const nativeBot = botsRef.current.find(bot => bot.id === thread.botId)?.nativeBinding;
    const active = client.current;
    if (thread.kind === 'bot' && !nativeBot && (thread.id.startsWith('bot:') || active || savedRef.current)) {
      if (!active || syncedRef.current === null) throw new BridgeError(t('请先连接服务器。'));
      if (thread.sessionId) await active.deleteSession(thread.botId, thread.sessionId);
      if (client.current !== active) throw new BridgeError(t('连接已改变，请重试。'));
    }
    invalidateSync();
    retireThread(threadId);
    if (thread.kind === 'bot') {
      // A bot's row is the bot itself: deleting the conversation keeps the bot and
      // drops only its server session.
      threadsRef.current = threadsRef.current.map((entry) =>
          entry.id === threadId
            ? {
                ...entry,
                sessionId: undefined,
                typing: false,
                tool: undefined,
                todos: undefined,
                preview: t("暂无会话"),
                lastActivityAt: undefined,
                time: '',
                unread: false,
              }
            : entry,
        );
      setThreads(threadsRef.current);
      setMessages((current) => ({ ...current, [threadId]: [] }));
    } else {
      threadsRef.current = threadsRef.current.filter(entry => entry.id !== threadId);
      setThreads(threadsRef.current);
      setMessages((current) => {
        const next = { ...current };
        delete next[threadId];
        return next;
      });
    }
  }, [leaveGroup, invalidateSync, retireThread]);

  const clearThread = removeThread;

  /* ------------------------------------------------------- the messages */

  const send = useCallback<Store['send']>(
    (threadId, payload) => {
      const body = payload.text.trim();
      if (!body) return;
      const thread = threadsRef.current.find((entry) => entry.id === threadId);
      const nativeBot = thread?.kind === 'bot' ? botsRef.current.find(bot => bot.id === thread.botId)?.nativeBinding : undefined;
      // One turn at a time per conversation: Hermes keeps one session thread.
      if (thread?.typing) return;
      const online =
        syncedRef.current !== null && client.current !== null;
      const nativeOnline = !!thread?.localGroup || !!thread?.nativeMembers?.length;
      const userMessage: Message = {
        id: `m-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
        from: 'user',
        text: body,
        createdAt: Date.now(),
        kind: payload.kind ?? 'text',
        attachment: payload.attachment,
        duration: payload.duration,
      };
      setMessages((current) => ({
        ...current,
        [threadId]: [...(current[threadId] ?? []), userMessage],
      }));
      const sentEpochSec = Math.floor(Date.now() / 1000);
      patchThread(threadId, { preview: body, unread: false, lastActivityAt: sentEpochSec, time: relativeTime(sentEpochSec) });

      if (!thread) return;
      if (!online && !nativeOnline && !nativeBot) {
        const offlineNotice = thread.kind === 'group'
          ? t('当前处于离线演示模式或尚未连接到桥接服务，无法在群组中调度成员。请先连接 Hermes 服务，或新建包含直连智能体的群组。')
          : t('尚未连接到桥接服务，无法发送消息。请先前往设置完成连接。');
        setMessages(current => ({
          ...current,
          [threadId]: [
            ...(current[threadId] ?? []),
            { id: `offline:${userMessage.id}`, from: '', text: offlineNotice, notice: true, failed: true },
          ],
        }));
        patchThread(threadId, { preview: offlineNotice });
        return;
      }
      if (payload.kind === 'voice') {
        patchThread(threadId, { preview: t("语音暂不支持发送到桥接服务。") });
        return;
      }

      const active = client.current;
      if (thread.kind === 'bot' && nativeBot) {
        if (payload.kind === 'attachment' && nativeBot.provider !== 'muse' && nativeBot.provider !== 'cue') {
          const noticeText = t('当前 Cue 直连会话暂不支持发送图片或文件附件，请改为粘贴文本或使用 Hermes / Muse 智能体。');
          setMessages(current => ({
            ...current,
            [threadId]: [
              ...(current[threadId] || []),
              { id: `native-attach-unsupported:${userMessage.id}`, from: '', text: noticeText, notice: true },
            ],
          }));
          patchThread(threadId, { typing: false, tool: undefined, toolHistory: undefined, preview: noticeText });
          return;
        }
        const crossTarget = nativeBot.crossSpace !== false && online && active?.nativeRelay && typeof active.nativeRelay.messageHermes === 'function'
          ? extractCrossSpaceHermesTarget(body, botsRef.current.filter(bot => !bot.nativeBinding))
          : null;
        if (crossTarget && active?.nativeRelay) {
          const assistantId = `cross-space:${userMessage.id}`;
          let crossStopped = false;
          const stopCrossTurn = () => {
            if (crossStopped) return;
            crossStopped = true;
            if (turnsRef.current[threadId] === stopCrossTurn) delete turnsRef.current[threadId];
            patchThread(threadId, { typing: false, tool: undefined, toolHistory: undefined, preview: t('已停止'), time: t('刚刚') });
          };
          turnsRef.current[threadId] = stopCrossTurn;
          patchThread(threadId, { typing: true, tool: t('正在联系其他智能体'), toolHistory: undefined });
          void (async () => {
            try {
              const result = await active.nativeRelay.messageHermes(
                nativeBot.id,
                nativeBot.name,
                crossTarget.bot.id,
                crossTarget.message,
              );
              if (crossStopped) return;
              if (turnsRef.current[threadId] === stopCrossTurn) delete turnsRef.current[threadId];
              const targetLabel = result.agentName || crossTarget.bot.name;
              const text = result.reply?.trim()
                ? t('【跨空间 · {0}】\n{1}', { '0': targetLabel, '1': result.reply.trim() })
                : t('「{0}」已完成处理，但没有返回文本。', { '0': targetLabel });
              setMessages(current => ({
                ...current,
                [threadId]: [
                  ...(current[threadId] || []),
                  { id: assistantId, from: crossTarget.bot.id, text, createdAt: Date.now() },
                ],
              }));
              patchNativeThread(threadId, text, true, Math.floor(Date.now() / 1000));
            } catch (error) {
              if (crossStopped) return;
              if (turnsRef.current[threadId] === stopCrossTurn) delete turnsRef.current[threadId];
              const code = (error as { code?: string } | null)?.code;
              const text = code === 'cross_space_disabled'
                ? t('「{0}」尚未开启跨空间智能体通信，请先在其聊天设置中打开该开关。', { '0': crossTarget.bot.name })
                : error instanceof Error && error.message
                  ? error.message
                  : t('跨空间消息发送失败，请重试。');
              setMessages(current => ({
                ...current,
                [threadId]: [
                  ...(current[threadId] || []),
                  { id: `${assistantId}:error`, from: crossTarget.bot.id, text, failed: true },
                ],
              }));
              patchThread(threadId, { typing: false, tool: undefined, toolHistory: undefined, preview: text });
            }
          })();
          return;
        }
        const assistantId = `native:${userMessage.id}`;
        const museRequestId = `muse-${assistantId}`;
        let nativeStopped = false;
        let activeMuseSessionId = nativeBot.provider === 'muse' ? (nativeBot.sessionId || '') : '';
        const queueAbort = createNativeQueueAbortSignal();
        const stopNativeTurn = () => {
          if (nativeStopped) return;
          nativeStopped = true;
          queueAbort.abort();
          if (turnsRef.current[threadId] === stopNativeTurn) delete turnsRef.current[threadId];
          let partialText = '';
          if (nativeBot.provider === 'cue' && nativeBot.sessionId) {
            const key = cuePendingKey(nativeBot.accountId, nativeBot.sessionId);
            const pending = nativePendingRef.current[key];
            if (pending?.assistantId === assistantId) {
              partialText = pending.text || '';
              delete nativePendingRef.current[key];
              pending.resolve?.(partialText);
            }
          } else if (nativeBot.provider === 'muse') {
            const pending = musePendingRef.current[museRequestId];
            if (pending) {
              partialText = pending.text || '';
              if (pending.sessionId && !isMuseLazySessionId(pending.sessionId)) activeMuseSessionId = pending.sessionId;
              if (pending.doneTimer) clearTimeout(pending.doneTimer);
              if (pending.fallbackTimer) clearTimeout(pending.fallbackTimer);
              if (pending.flushTimer) clearTimeout(pending.flushTimer);
              if (pending.assistantTexts && Object.values(pending.assistantTexts).some(Boolean)) {
                const nowMs = Date.now();
                const finalRows = Object.entries(pending.assistantTexts).filter(([, text]) => text).map(([id, text]) => ({ id, from: pending.botId, text, createdAt: nowMs }));
                const ids = new Set(finalRows.map(item => item.id));
                setMessages(current => ({
                  ...current,
                  [threadId]: [...(current[threadId] || []).filter(item => !ids.has(item.id)), ...finalRows],
                }));
              }
              delete musePendingRef.current[museRequestId];
              pending.resolve?.(partialText);
            }
            if (activeMuseSessionId && !isMuseLazySessionId(activeMuseSessionId)) {
              void museNative.gatewayRequest(
                nativeBot.accountId,
                '/chat/cancel',
                'POST',
                JSON.stringify({ session_id: activeMuseSessionId }),
              ).catch(() => undefined);
            }
          }
          const preview = partialText.replace(/\s+/g, ' ').trim().slice(0, 90) || t('已停止');
          const stopEpoch = Math.floor(Date.now() / 1000);
          patchThread(threadId, { typing: false, tool: undefined, toolHistory: undefined, preview, lastActivityAt: stopEpoch, time: t('刚刚') });
        };
        turnsRef.current[threadId] = stopNativeTurn;
        patchThread(threadId, {
          typing: true,
          tool: nativeBot.provider === 'muse' ? t('正在连接 Muse 云端通道…') : undefined,
          toolHistory: undefined,
        });
        void (async () => {
          try {
            if (nativeBot.provider === 'cue' && nativeBot.sessionId) {
              const prompt = payload.kind === 'attachment' ? (payload.attachment?.name || body) : body;
              const text = await withNativeSessionQueue(nativeBot.accountId, nativeBot.sessionId, async () => {
                let cueAttachments: CueUploadedAttachment[] | undefined;
                if (payload.kind === 'attachment' && payload.attachment) {
                  patchThread(threadId, { tool: t('正在上传附件到 Cue…') });
                  const uploaded = await prepareCueAttachment(nativeBot.accountId, payload.attachment);
                  cueAttachments = [uploaded];
                  patchThread(threadId, { tool: undefined });
                }
                return sendCueMessageWithWatchdog({
                  accountId: nativeBot.accountId,
                  sessionId: nativeBot.sessionId!,
                  threadId,
                  botId: thread.botId,
                  prompt,
                  assistantId,
                  label: nativeBot.name,
                  idleMs: 120_000,
                  attachments: cueAttachments,
                  isCancelled: () => nativeStopped,
                });
              }, { signal: queueAbort.signal });
              if (nativeStopped) return;
              if (turnsRef.current[threadId] === stopNativeTurn) delete turnsRef.current[threadId];
              setMessages(current => ({
                ...current,
                [threadId]: (current[threadId] || []).filter(row => !row.failed),
              }));
              patchNativeThread(threadId, text);
              void replyNotifier.complete({
                host: 'native:cue',
                botId: thread.botId,
                threadId,
                sessionId: nativeBot.sessionId,
                requestId: assistantId,
                name: thread.name || nativeBot.name,
              });
              refreshNativeQuotaInBackground('cue', nativeBot.accountId);
            } else if (nativeBot.provider === 'muse' && nativeBot.sessionId) {
              const queueKey = isMuseLazySessionId(nativeBot.sessionId) ? `lazy:${nativeBot.accountId}` : nativeBot.sessionId;
              const text = await withNativeSessionQueue(nativeBot.accountId, queueKey, async () => {
                if (nativeStopped) return '';
                let activeSessionId = nativeBot.sessionId!;
                if (isMuseLazySessionId(activeSessionId)) {
                  const discovered = await listMuseAccountSessions(nativeBot.accountId)
                    .then(list => list.find(item => item.id && item.id !== nativeBot.accountId))
                    .catch(() => undefined);
                  const created = discovered?.id || await createMuseAccountSession(nativeBot.accountId, museNative.gatewayRequest).catch(() => '');
                  if (created && created !== nativeBot.accountId && !isMuseLazySessionId(created)) {
                    activeSessionId = created;
                    activeMuseSessionId = created;
                    await attachMuseBindingSession(nativeBot.id, created, discovered?.title || 'Muse session').catch(() => undefined);
                    void reloadNativeBindings().catch(() => undefined);
                  }
                }
                if (nativeStopped) return '';
                const requestId = museRequestId;
                let stopWatchdog: () => void = () => undefined;
                const reply = new Promise<string>((resolve, reject) => {
                  stopWatchdog = createLivenessWatchdog(
                    () => musePendingRef.current[requestId]?.lastDeltaAt || 0,
                    () => {
                      delete musePendingRef.current[requestId];
                      reject(new Error(`${nativeBot.name} 回复超时。`));
                    },
                    90_000,
                    300_000,
                  );
                  musePendingRef.current[requestId] = {
                    threadId,
                    botId: thread.botId,
                    assistantId,
                    text: '',
                    accountId: nativeBot.accountId,
                    sessionId: activeSessionId,
                    lastDeltaAt: Date.now(),
                    resolve: value => { stopWatchdog(); resolve(value); },
                    reject: error => { stopWatchdog(); reject(error); },
                  };
                });
                void reply.catch(() => undefined);
                try {
                  const chatItems: MuseChatItem[] = [];
                  if (payload.kind === 'attachment' && payload.attachment) {
                    patchThread(threadId, { tool: t('正在上传附件到 Muse…') });
                    const mediaItem = await prepareMuseAttachmentItem(nativeBot.accountId, payload.attachment, museNative.gatewayRequest);
                    if (nativeStopped) return '';
                    const promptText = body && body !== payload.attachment.name
                      ? body
                      : t('请查看我发送的附件：{0}', { '0': payload.attachment.name });
                    chatItems.push({ type: 'text', text: promptText }, mediaItem);
                    patchThread(threadId, { tool: t('正在连接 Muse 云端通道…') });
                  } else {
                    chatItems.push({ type: 'text', text: body });
                  }
                  const streamPayload: Record<string, unknown> = {
                    ...(isMuseLazySessionId(activeSessionId) ? {} : { session_id: activeSessionId }),
                    node_id: museNodeId(nativeBot.accountId),
                    items: chatItems,
                    capabilities: MUSE_CHAT_CAPABILITIES,
                  };
                  const result = await sendMuseStreamWithRetry({
                    requestId,
                    accountId: nativeBot.accountId,
                    payload: streamPayload,
                    isCancelled: () => nativeStopped,
                  });
                  if (nativeStopped) {
                    const lateAck = museStreamAck(result.body) || museJson(result.body);
                    const lateResult = lateAck.result && typeof lateAck.result === 'object' ? lateAck.result as Record<string, any> : {};
                    const cancelSession = String(lateAck.session_id || lateAck.sessionId || lateResult.session_id || lateResult.sessionId || activeSessionId || '').trim();
                    if (cancelSession && !isMuseLazySessionId(cancelSession)) {
                      void museNative.gatewayRequest(nativeBot.accountId, '/chat/cancel', 'POST', JSON.stringify({ session_id: cancelSession })).catch(() => undefined);
                    }
                    return '';
                  }
                  if (result.status < 200 || result.status >= 300) throw new Error(`Muse 请求失败（HTTP ${result.status}）`);
                  const ackError = museStreamAckError(result.body);
                  if (ackError) throw new Error(ackError);
                  const ack = museStreamAck(result.body) || museJson(result.body);
                  const ackResult = ack.result && typeof ack.result === 'object' ? ack.result as Record<string, any> : {};
                  const ackSessionId = String(ack.session_id || ack.sessionId || ackResult.session_id || ackResult.sessionId || '').trim();
                  if (ackSessionId && ackSessionId !== nativeBot.accountId && isMuseLazySessionId(activeSessionId)) {
                    activeSessionId = ackSessionId;
                    activeMuseSessionId = ackSessionId;
                    const activePending = musePendingRef.current[requestId];
                    if (activePending) activePending.sessionId = ackSessionId;
                    await attachMuseBindingSession(nativeBot.id, ackSessionId).catch(() => undefined);
                    void reloadNativeBindings().catch(() => undefined);
                  }
                  // Clear initial channel-connect status once Muse acknowledges the message
                  patchThread(threadId, { tool: undefined });
                  const pending = musePendingRef.current[requestId];
                  if (pending) {
                    pending.userMessageId = String(ack.user_message_id || ack.userMessageId || ack.message_id || ackResult.user_message_id || ackResult.userMessageId || ackResult.message_id || '');
                    pending.acknowledged = true;
                    const earlyEvents = pending.earlyEvents || [];
                    pending.earlyEvents = [];
                    for (const event of earlyEvents) museEventHandlerRef.current(event);
                  }
                  if (pending?.userMessageId && !pending.text.trim() && !isMuseLazySessionId(activeSessionId)) {
                    scheduleMuseHistoryBackfill(requestId, nativeBot.accountId, activeSessionId, pending.userMessageId, 4000);
                  }
                  return await reply;
                } finally { stopWatchdog(); const pending = musePendingRef.current[requestId]; if (pending?.doneTimer) clearTimeout(pending.doneTimer); if (pending?.fallbackTimer) clearTimeout(pending.fallbackTimer); if (pending?.flushTimer) clearTimeout(pending.flushTimer); delete musePendingRef.current[requestId]; }
              }, { signal: queueAbort.signal });
              if (nativeStopped) return;
              if (turnsRef.current[threadId] === stopNativeTurn) delete turnsRef.current[threadId];
              if (text) setMessages(current => {
                const rows = current[threadId] || [];
                const cleanRows = rows.filter(row => !row.failed && row.id !== assistantId && !row.id.startsWith(`${assistantId}:`));
                return { ...current, [threadId]: [...cleanRows, { id: assistantId, from: thread.botId, text, createdAt: Date.now() }] };
              });
              patchNativeThread(threadId, text || t('Muse 已接受消息。'), true, Math.floor(Date.now() / 1000));
              if (text) {
                void replyNotifier.complete({
                  host: 'native:muse',
                  botId: thread.botId,
                  threadId,
                  sessionId: activeMuseSessionId || nativeBot.sessionId || 'muse:auto',
                  requestId: assistantId,
                  name: thread.name || nativeBot.name,
                });
                refreshNativeQuotaInBackground('muse', nativeBot.accountId);
              }
              setTimeout(() => {
                if (!turnsRef.current[threadId]) {
                  void nativeHistoryLoader.current(threadId).catch(() => undefined);
                }
              }, 1800);
            }
          } catch (error) {
            if (nativeStopped) return;
            if (turnsRef.current[threadId] === stopNativeTurn) delete turnsRef.current[threadId];
            const text = error instanceof Error ? error.message : t('无法连接智能体。');
            const errEpoch = Math.floor(Date.now() / 1000);
            setMessages(current => ({
              ...current,
              [threadId]: [
                ...(current[threadId] || []).filter(row => !row.failed),
                { id: `${assistantId}:error`, from: thread.botId, text, createdAt: errEpoch * 1000, failed: true },
              ],
            }));
            patchThread(threadId, { typing: false, tool: undefined, toolHistory: undefined, preview: text, lastActivityAt: errEpoch, time: relativeTime(errEpoch) });
          }
        })();
        return;
      }
      if (thread.kind === 'group') {
        if (thread.localGroup || thread.nativeMembers?.length) {
          const roundId = userMessage.id;
          let cancelled = false;
          patchThread(threadId, { typing: true });
          const cancelNativeRound = () => {
            cancelled = true;
            delete turnsRef.current[threadId];
            for (const [key, pending] of Object.entries(nativePendingRef.current)) {
              if (pending.threadId !== threadId) continue;
              delete nativePendingRef.current[key];
              pending.reject?.(new Error(t('已停止')));
            }
            for (const [key, pending] of Object.entries(musePendingRef.current)) {
              if (pending.threadId !== threadId) continue;
              delete musePendingRef.current[key];
              if (pending.doneTimer) clearTimeout(pending.doneTimer);
              if (pending.fallbackTimer) clearTimeout(pending.fallbackTimer);
              if (pending.flushTimer) clearTimeout(pending.flushTimer);
              if (pending.sessionId && !isMuseLazySessionId(pending.sessionId)) {
                void museNative.gatewayRequest(
                  pending.accountId,
                  '/chat/cancel',
                  'POST',
                  JSON.stringify({ session_id: pending.sessionId }),
                ).catch(() => undefined);
              }
              pending.reject?.(new Error(t('已停止')));
            }
            patchThread(threadId, { typing: false, tool: undefined, toolHistory: undefined, preview: t('已停止') });
          };
          turnsRef.current[threadId] = cancelNativeRound;
          void (async () => {
            const roster = [
              ...(thread.members || []).map(id => botsRef.current.find(bot => bot.id === id)).filter((bot): bot is Bot => !!bot),
              ...(thread.nativeMembers || []).map(member => ({ id: member.id, name: member.name } as Bot)),
            ].map(member => ({ id: member.id, name: member.name }));
            const nativeById = new Map((thread.nativeMembers || []).map(member => [member.id, member]));
            const hostByMember = { ...(thread.nativeGroupHostSessions || {}) };
            const museByMember = { ...(thread.nativeGroupMuseSessions || {}) };
            const recipients = roster;
          let outcome: Awaited<ReturnType<typeof runNativeGroupRound>> = 'complete';
          const persistGroupSnapshot = (threadPatch: Partial<Thread>): Promise<void> => {
            const current = threadsRef.current.find(row => row.id === threadId);
            if (!current) return Promise.resolve();
            const updated = { ...current, ...threadPatch };
            threadsRef.current = threadsRef.current.map(row => row.id === threadId ? updated : row);
            setThreads(threadsRef.current);
            const groups = threadsRef.current.filter(row => row.kind === 'group' && (row.localGroup || row.nativeMembers?.length || row.members?.some(memberId => botsRef.current.find(bot => bot.id === memberId)?.nativeBinding)));
            return writeNativeGroupSnapshot({ threads: groups, messages: Object.fromEntries(groups.map(group => [group.id, messagesRef.current[group.id] || []])) }).catch(() => undefined);
          };
          const pendingMembers = new Set<string>();
          const coordinatorId = recipients.find(member => {
            const memberBot = botsRef.current.find(bot => bot.id === member.id);
            return memberBot && !memberBot.nativeBinding && memberBot.permissions?.coordinator === true;
          })?.id;
          outcome = await runNativeGroupRound({
              groupName: thread.name,
              brief: body,
              recipients,
              mode: thread.nativeGroupMode || 'auto',
              coordinatorId,
              cancelled: () => cancelled,
              onProgress: recipient => {
                pendingMembers.add(recipient.id);
                persistGroupSnapshot({ nativeGroupPendingMembers: [...pendingMembers] });
              },
              runTurn: async (recipient, prompt, turn) => {
                if (cancelled) throw new Error(t('已停止'));
                const assistantId = `${roundId}:${turn}:${recipient.id}`;
                const displayReply = (text: string) => {
                  if (!text.trim() || cancelled) return;
                  setMessages(current => {
                    const rows = current[threadId] || [];
                    const next: Message = { id: assistantId, from: recipient.id, text, createdAt: Date.now() };
                    const cleanRows = rows.filter(row => row.id !== assistantId && !row.id.startsWith(`${assistantId}:`));
                    return { ...current, [threadId]: [...cleanRows, next] };
                  });
                };
                const native = nativeById.get(recipient.id);
                if (!native) {
                  if (!active || client.current !== active) throw new Error('需要连接 Hermes 服务才能向该成员发送消息。');
                  let sessionId = hostByMember[recipient.id];
                  if (!sessionId) {
                    const created = await active.createSession(recipient.id, nativeGroupHostSessionKey(thread.id, recipient.id));
                    if (client.current !== active || !created.id) throw new Error('无法为这个群组成员创建独立会话。');
                    sessionId = created.id;
                    hostByMember[recipient.id] = sessionId;
                    persistGroupSnapshot({ nativeGroupHostSessions: { ...hostByMember } });
                  }
                  let text = '';
                  let activeTurn = true;
                  try {
                    await withGroupMemberTimeout(new Promise<void>((resolve, reject) => {
                      active.turn({ bot: recipient.id, session: sessionId!, message: prompt, ...modelForTurn(picksRef.current[recipient.id], optionsRef.current[recipient.id]) }, {
                        onDelta: delta => { if (activeTurn) { text += delta; displayReply(text); } },
                        onDone: answer => { if (!activeTurn) return; text = answer || text; displayReply(text); resolve(); },
                        onError: message => { if (activeTurn) reject(new Error(message)); },
                      });
                    }), recipient.name, () => { activeTurn = false; });
                  } catch (error) { activeTurn = false; throw error; }
                  return text;
                }
                if (native.provider === 'cue' && native.sessionId) {
                  if (!native.accountId) throw new Error(`${native.name} 不是已绑定账号 Bot，无法在群组中安全派发。`);
                  return withNativeSessionQueue(native.accountId, native.sessionId, async () => {
                    const text = await sendCueMessageWithWatchdog({
                      accountId: native.accountId,
                      sessionId: native.sessionId!,
                      threadId,
                      botId: native.id,
                      prompt,
                      assistantId,
                      label: recipient.name,
                      idleMs: 120_000,
                      isCancelled: () => cancelled,
                    });
                    if (text) refreshNativeQuotaInBackground('cue', native.accountId);
                    displayReply(text);
                    return text;
                  });
                }
                if (native.provider === 'muse' && native.sessionId) return withNativeSessionQueue(native.accountId, nativeGroupMuseSessionId(museByMember, native.id) || `group:${threadId}:${native.id}`, async () => {
                  if (cancelled) throw new Error(t('已停止'));
                  const { createMuseAccountSession, MUSE_LAZY_SESSION_ID, museNative: museGateway } = await import('./museNative');
                  let groupSessionId = nativeGroupMuseSessionId(museByMember, native.id) || '';
                  if (!groupSessionId) {
                    const created = await createMuseAccountSession(native.accountId, museGateway.gatewayRequest).catch(() => '');
                    if (created && created !== native.accountId && !isMuseLazySessionId(created)) {
                      groupSessionId = created;
                      museByMember[native.id] = created;
                      await persistGroupSnapshot({ nativeGroupMuseSessions: { ...museByMember } });
                    }
                  }
                  const requestId = `muse-${roundId}-${turn}-${native.id}`;
                  let stopWatchdog: () => void = () => undefined;
                  const reply = new Promise<string>((resolve, reject) => {
                    stopWatchdog = createLivenessWatchdog(
                      () => musePendingRef.current[requestId]?.lastDeltaAt || 0,
                      () => {
                        delete musePendingRef.current[requestId];
                        reject(new Error(`${recipient.name} 回复超时。`));
                      },
                      120_000,
                      300_000,
                    );
                    musePendingRef.current[requestId] = {
                      threadId,
                      botId: native.id,
                      assistantId,
                      text: '',
                      accountId: native.accountId,
                      sessionId: groupSessionId || MUSE_LAZY_SESSION_ID,
                      lastDeltaAt: Date.now(),
                      resolve: value => { stopWatchdog(); resolve(value); },
                      reject: error => { stopWatchdog(); reject(error); },
                    };
                  });
                  void reply.catch(() => undefined);
                  try {
                    const groupStreamPayload: Record<string, unknown> = {
                      ...(groupSessionId && !isMuseLazySessionId(groupSessionId) ? { session_id: groupSessionId } : {}),
                      node_id: museNodeId(native.accountId),
                      items: [{ type: 'text', text: prompt }],
                      capabilities: MUSE_CHAT_CAPABILITIES,
                    };
                    const result = await sendMuseStreamWithRetry({
                      requestId,
                      accountId: native.accountId,
                      payload: groupStreamPayload,
                      isCancelled: () => cancelled,
                    });
                    if (result.status < 200 || result.status >= 300) throw new Error(`Muse 请求失败（HTTP ${result.status}）`);
                    const ackError = museStreamAckError(result.body);
                    if (ackError) throw new Error(ackError);
                    const ack = museStreamAck(result.body) || museJson(result.body);
                    const ackResult = ack.result && typeof ack.result === 'object' ? ack.result as Record<string, any> : {};
                    const ackSessionId = String(ack.session_id || ack.sessionId || ackResult.session_id || ackResult.sessionId || '').trim();
                    if ((!groupSessionId || isMuseLazySessionId(groupSessionId)) && ackSessionId && ackSessionId !== native.accountId) {
                      groupSessionId = ackSessionId;
                      museByMember[native.id] = ackSessionId;
                      void persistGroupSnapshot({ nativeGroupMuseSessions: { ...museByMember } });
                    }
                    const pending = musePendingRef.current[requestId];
                    if (pending) {
                      if (groupSessionId) pending.sessionId = groupSessionId;
                      pending.userMessageId = String(ack.user_message_id || ack.userMessageId || ack.message_id || ackResult.user_message_id || ackResult.userMessageId || ackResult.message_id || '');
                      pending.acknowledged = true;
                      const earlyEvents = pending.earlyEvents || [];
                      pending.earlyEvents = [];
                      for (const event of earlyEvents) museEventHandlerRef.current(event);
                    }
                    if (pending?.userMessageId && !pending.text.trim() && groupSessionId && !isMuseLazySessionId(groupSessionId)) {
                      scheduleMuseHistoryBackfill(requestId, native.accountId, groupSessionId, pending.userMessageId, 4000);
                    }
                    const text = await reply;
                    if (text) refreshNativeQuotaInBackground('muse', native.accountId);
                    displayReply(text);
                    return text;
                  } finally { stopWatchdog(); const pending = musePendingRef.current[requestId]; if (pending?.doneTimer) clearTimeout(pending.doneTimer); if (pending?.fallbackTimer) clearTimeout(pending.fallbackTimer); if (pending?.flushTimer) clearTimeout(pending.flushTimer); delete musePendingRef.current[requestId]; }
                });
                throw new Error(`${native.name} 没有已绑定的可用会话。`);
              },
              onReply: (recipient, text, turn, final) => {
                if (cancelled) return;
                pendingMembers.delete(recipient.id);
                persistGroupSnapshot({ nativeGroupPendingMembers: [...pendingMembers] });
                const id = `${roundId}:${turn}:${recipient.id}`;
                const visible = final && thread.nativeGroupMode !== 'manual' ? `${text}\n\n${t('已完成协作并形成最终答复。')}` : text;
                setMessages(current => ({
                  ...current,
                  [threadId]: [
                    ...(current[threadId] || []).filter(row => row.id !== id && !row.id.startsWith(`${id}:`)),
                    { id, from: recipient.id, text: visible, createdAt: Date.now() },
                  ],
                }));
                patchNativeThread(threadId, text, false, Math.floor(Date.now() / 1000));
              },
              onHandoff: (recipient, target) => {
                if (cancelled) return;
                setMessages(current => ({
                  ...current,
                  [threadId]: [...(current[threadId] || []), {
                    id: `${roundId}:handoff:${recipient.id}:${target.id}:${Date.now()}`,
                    from: '',
                    text: t('已将任务从「{0}」交接给「{1}」。', { '0': recipient.name, '1': target.name }),
                    notice: true,
                  }],
                }));
              },
              onFailure: (recipient, error, turn) => {
                const failure: Message = { id: `${roundId}:error:${turn}:${recipient.id}`, from: '', text: `${recipient.name}：${error instanceof Error ? error.message : String(error)}`, notice: true, failed: true };
                setMessages(current => ({ ...current, [threadId]: [...(current[threadId] || []), failure] }));
              },
            });
            if (!cancelled) persistGroupSnapshot({ nativeGroupPendingMembers: [] });
            if (!cancelled && outcome === 'no-recipient') setMessages(current => ({ ...current, [threadId]: [...(current[threadId] || []), { id: `${roundId}:empty`, from: '', text: t('手动派发模式下请先 @ 一位群成员。'), notice: true }] }));
            if (!cancelled && outcome === 'limit') setMessages(current => ({ ...current, [threadId]: [...(current[threadId] || []), { id: `${roundId}:limit`, from: '', text: t('本轮已达到最大交接次数 {0}，可继续发送消息开始新一轮。', { '0': String(NATIVE_GROUP_TURN_LIMIT) }), notice: true }] }));
            if (!cancelled && outcome === 'waiting') setMessages(current => ({ ...current, [threadId]: [...(current[threadId] || []), { id: `${roundId}:waiting`, from: '', text: t('等待你 @ 指定下一位群成员。'), notice: true }] }));
            if (turnsRef.current[threadId] === cancelNativeRound) {
              delete turnsRef.current[threadId];
              patchThread(threadId, { typing: false });
            }
          })().catch(error => {
            if (cancelled) return;
            setMessages(current => ({ ...current, [threadId]: [...(current[threadId] || []), { id: `${roundId}:error`, from: '', text: error instanceof Error ? error.message : t('操作失败，请重试。'), notice: true, failed: true }] }));
            if (turnsRef.current[threadId] === cancelNativeRound) { delete turnsRef.current[threadId]; patchThread(threadId, { typing: false }); }
          });
          return;
        }
        if (!active) return;
        if (!thread.groupId) return;
        const controller = new AbortController();
        let cancelled = false;
        revisionsRef.current[threadId] = (revisionsRef.current[threadId] || 0) + 1;
        patchThread(threadId, { typing: true });
        turnsRef.current[threadId] = () => { cancelled = true; controller.abort(); delete turnsRef.current[threadId]; patchThread(threadId, { typing: false }); };
        void (async () => {
          try {
            let outgoing = body;
            if (payload.kind === 'attachment') {
              if (!payload.attachment) throw new BridgeError(t('请选择要发送的附件。'), 'bad_attachment');
              const uploaded = await active.uploadAttachment(payload.attachment, controller.signal);
              outgoing += `\n\nAttached: ${uploaded.path}`;
            }
            if (cancelled || client.current !== active) return;
            observeGroup(active, thread, userMessage.id,
              () => active.startGroupRound(thread.groupId!, userMessage.id, outgoing));
          } catch (error) {
            if (cancelled || client.current !== active) return;
            delete turnsRef.current[threadId];
            const text = error instanceof Error ? error.message : t('无法连接智能体。');
            setMessages(current => ({ ...current, [threadId]: [...(current[threadId] || []),
              { id: `${userMessage.id}:error`, from: '', text, notice: true, failed: true }] }));
            patchThread(threadId, { typing: false, preview: text });
          }
        })();
        return;
      }
      if (!active) return;
      const botId = thread.botId;
      const assistantId = `a-${Date.now()}`;
      let answer = '';
      let settled = false;
      const uploadController = new AbortController();

      // Write the assistant message only once there is something to show in it.
      const upsert = (text: string, failed = false) => {
        setMessages((current) => {
          const rows = current[threadId] ?? [];
          const next: Message = { id: assistantId, from: botId, text, createdAt: Date.now(), failed: failed || undefined };
          return {
            ...current,
            [threadId]: rows.some((message) => message.id === assistantId)
              ? rows.map((message) => (message.id === assistantId ? next : message))
              : [...rows, next],
          };
        });
      };

      const settle = (text: string, failed: boolean) => {
        if (settled) return;
        settled = true;
        delete turnsRef.current[threadId];
        if (failed && answer.trim()) {
          // Keep what arrived, then say why it stopped.
          upsert(answer);
          setMessages((current) => ({
            ...current,
            [threadId]: [
              ...(current[threadId] ?? []),
              { id: `${assistantId}-error`, from: botId, text, createdAt: Date.now(), failed: true },
            ],
          }));
        } else if (text.trim()) {
          upsert(text, failed);
        }
        const nowSec = Math.floor(Date.now() / 1000);
        patchThread(threadId, {
          typing: false,
          tool: undefined,
          preview: failed ? `⚠︎ ${text}` : text.replace(/\s+/g, ' ').trim().slice(0, 90),
          lastActivityAt: nowSec,
          time: relativeTime(nowSec),
        });
      };

      let close: (() => void) | undefined;
      // Stopping keeps what arrived. It works before the stream opens, too.
      const halt = () => {
        if (settled) return;
        settled = true;
        delete turnsRef.current[threadId];
        uploadController.abort();
        close?.();
        const nowSec = Math.floor(Date.now() / 1000);
        patchThread(threadId, {
          typing: false,
          tool: undefined,
          preview: answer.trim() ? answer.replace(/\s+/g, ' ').trim().slice(0, 90) : t("已停止"),
          lastActivityAt: nowSec,
          time: relativeTime(nowSec),
        });
      };

      revisionsRef.current[threadId] = (revisionsRef.current[threadId] || 0) + 1;
      patchThread(threadId, { typing: true, tool: undefined });
      turnsRef.current[threadId] = halt;

      void (async () => {
        try {
          let outgoing = body;
          if (payload.kind === 'attachment') {
            if (!payload.attachment) throw new BridgeError(t("请选择要发送的附件。"), 'bad_attachment');
            const uploaded = await active.uploadAttachment(payload.attachment, uploadController.signal);
            if (settled) return;
            outgoing = `${body}\n\nAttached: ${uploaded.path}`;
          }
          if (client.current !== active) {
            settle(t("连接已改变，请重新发送。"), true);
            return;
          }
          let resolvedBotId = botId;
          let sessionId = thread.sessionId;
          const pendingCreate = pendingBotCreatesRef.current[botId];
          if (pendingCreate) {
            const created = await pendingCreate;
            if (settled) return;
            if (created?.botId) resolvedBotId = created.botId;
            if (!sessionId && created?.sessionId) sessionId = created.sessionId;
          }
          if (!sessionId) {
            const created = await active.createSession(resolvedBotId, thread.name);
            if (settled) return;
            sessionId = created.id;
            patchThread(threadId, { sessionId });
          }
          // Dispatch immediately without blocking on /v1/models discovery; refresh
          // server defaults asynchronously only when no options are cached yet.
          if (!picksRef.current[resolvedBotId] && !optionsRef.current[resolvedBotId]) {
            const now = Date.now();
            if (now - (modelRefreshedAtRef.current[resolvedBotId] || 0) > 60_000) {
              modelRefreshedAtRef.current[resolvedBotId] = now;
              void active.models(resolvedBotId).then(options => {
                if (client.current !== active) return;
                optionsRef.current = { ...optionsRef.current, [resolvedBotId]: options };
                setModelOptions(optionsRef.current);
                patchThread(threadId, { threadModel: picksRef.current[resolvedBotId]?.model || options.current });
              }).catch(() => undefined);
            }
          }
          if (settled) return;
          if (client.current !== active) {
            settle(t("连接已改变，请重新发送。"), true);
            return;
          }
          const requestId = userMessage.id;
          const input = { bot: resolvedBotId, session: sessionId, requestId, message: outgoing,
            ...modelForTurn(picksRef.current[resolvedBotId], optionsRef.current[resolvedBotId]) };
          observeRun(active, threadId, resolvedBotId, sessionId, requestId, () => active.startTurn(input));

        } catch (error) {
          settle(
            error instanceof BridgeError ? error.message : t("无法连接智能体。"),
            true,
          );
        }
      })();
    },
    [patchThread, observeRun, observeGroup, scheduleMuseHistoryBackfill],
  );

  const stop = useCallback<Store['stop']>((threadId) => {
    const cancel = turnsRef.current[threadId];
    delete turnsRef.current[threadId];
    cancel?.();
    // Safety cleanup: clear any pending Muse/Cue entries and unblock native or detached turns
    // without overriding host-managed Hermes group cancellation checks.
    let clearedNative = false;
    for (const [key, pending] of Object.entries(nativePendingRef.current)) {
      if (pending.threadId !== threadId) continue;
      clearedNative = true;
      delete nativePendingRef.current[key];
      pending.resolve?.(pending.text || '');
    }
    for (const [key, pending] of Object.entries(musePendingRef.current)) {
      if (pending.threadId !== threadId) continue;
      clearedNative = true;
      if (pending.doneTimer) clearTimeout(pending.doneTimer);
      if (pending.fallbackTimer) clearTimeout(pending.fallbackTimer);
      if (pending.flushTimer) clearTimeout(pending.flushTimer);
      delete musePendingRef.current[key];
      pending.resolve?.(pending.text || '');
      if (pending.sessionId && !isMuseLazySessionId(pending.sessionId)) {
        void museNative.gatewayRequest(
          pending.accountId,
          '/chat/cancel',
          'POST',
          JSON.stringify({ session_id: pending.sessionId }),
        ).catch(() => undefined);
      }
    }
    const targetThread = threadsRef.current.find(row => row.id === threadId);
    const isNativeBot = Boolean(
      targetThread?.kind === 'bot' &&
      targetThread.botId &&
      botsRef.current.find(bot => bot.id === targetThread.botId)?.nativeBinding,
    );
    if (targetThread?.typing && (clearedNative || isNativeBot || !cancel)) {
      patchThread(threadId, { typing: false, tool: undefined, toolHistory: undefined });
    }
  }, [patchThread]);

  const react = useCallback<Store['react']>((threadId, messageId, emoji) => {
    setMessages((current) => ({
      ...current,
      [threadId]: (current[threadId] ?? []).map((message) => {
        if (message.id !== messageId) return message;
        if (message.reaction?.emoji === emoji) return { ...message, reaction: undefined };
        return { ...message, reaction: { emoji, count: 1 } };
      }),
    }));
  }, []);

  const removeMessage = useCallback<Store['removeMessage']>((threadId, messageId) => {
    setMessages((current) => ({
      ...current,
      [threadId]: (current[threadId] ?? []).filter((message) => message.id !== messageId),
    }));
  }, []);

  const value = useMemo<Store>(
    () => ({
      bots: display.bots,
      threads: display.threads,
      messages: display.messages,
      toggles,
      toggle,
      prefs,
      setPref,
      connection,
      connect,
      disconnect,
      refresh,
      retry,
      devices,
      revokeDevice,
      modelOptions,
      modelPicks,
      refreshModels,
      selectModel,
      chatPreferences,
      saveChatPreferences,
      setViewingThread,
      loadSessions,
      loadHistory,
      loadTranscript,
      loadMonitor,
      loadCodexStatus,
      withLinkedAccounts,
      loadCodexChats,
      loadCodexMessages,
      sendCodexMessage,
      startCodexWatch,
      pauseCodexWatch,
      loadTodos,
      botById,
      threadById,
      addBot,
      updateBot,
      removeBot,
      saveDescription,
      setBotPermissions,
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
      loadNativeHistory,
      reloadNativeBindings,
      setNativeBotTarget,
      createNativeBotSession,
      deleteNativeBotSession,
      refreshNativeBotTargets,
      listNativeBotTargets,
      addGroup,
      updateGroup,
      leaveGroup,
      setModel,
      togglePin,
      pinnedOrder,
      reorderPinned,
      refreshThreadMessages,
      markRead,
      markUnread,
      removeThread,
      clearThread,
      send,
      stop,
      react,
      removeMessage,
      musePromptsForAccount,
      dismissMusePrompt,
      refreshMusePrompts,
      clearLocalCache,
    }),
    [
      display,
      addBot,
      addGroup,
      botById,
      bots,
      clearThread,
      connect,
      connection,
      devices,
      disconnect,
      leaveGroup,
      markRead,
      markUnread,
      messages,
      prefs,
      react,
      refresh,
      retry,
      removeBot,
      removeMessage,
      removeThread,
      send,
      stop,
      setModel,
      setPref,
      threadById,
      threads,
      toggle,
      togglePin,
      pinnedOrder,
      reorderPinned,
      refreshThreadMessages,
      toggles,
      updateBot,
      updateGroup,
      revokeDevice,
      modelOptions,
      modelPicks,
      refreshModels,
      selectModel,
      chatPreferences,
      saveChatPreferences,
      setViewingThread,
      loadSessions,
      loadHistory,
      loadNativeHistory,
      reloadNativeBindings,
      setNativeBotTarget,
      createNativeBotSession,
      deleteNativeBotSession,
      refreshNativeBotTargets,
      listNativeBotTargets,
      loadTranscript,
      loadMonitor,
      loadCodexStatus,
      withLinkedAccounts,
      loadCodexChats,
      loadCodexMessages,
      sendCodexMessage,
      startCodexWatch,
      pauseCodexWatch,
      loadTodos,
      saveDescription,
      setBotPermissions,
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
      musePromptsForAccount,
      dismissMusePrompt,
      refreshMusePrompts,
      clearLocalCache,
    ],
  );

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore(): Store {
  const store = useContext(StoreContext);
  if (!store) throw new Error('useStore must be used inside StoreProvider');
  return store;
}

export { DEFAULT_MODEL };
