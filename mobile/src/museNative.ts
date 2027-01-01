import { Platform } from 'react-native';
import { EventEmitter, requireNativeModule } from 'expo-modules-core';
import type { BridgeSession } from './api';
import type { Attachment } from './data';
import { t } from './i18n';
import { parseMuseQuota } from './museQuota';
import { sortSchedules, type Schedule } from './schedules';
import { parseMuseApiKeyLinkUrl, parseMuseApprovalObject, parseMuseCredentialLinkUrl, type MuseApprovalDecisionOption } from './museEvents';
import { buildMuseConnectorDeepLink, resolveMuseConnectorIconSource, resolveMuseUrl } from './museConnectorHelpers';
export { museEventName, museEventText, museEventArtifacts, mergeMessageArtifacts, museEventPayload, museEventSessionId, museEventUserMessageId, museEventMessageId, museEventTimestampMs, mergeNativeHistoryMessages, museEventSequence, museEventActivityCode, museActivityBusy, isMuseCommentaryEvent, museTurnCanSettle, museEventToolInfo, museActivityLabelKey, museHistoryEvents, museStreamAck, museStreamAckError, museAssistantReplyAfterAck, museHistoryTurnStatus, museEventInteractivePrompts, museWidgetCompletedId, museEventBrowserTasks, parseMuseApiKeyLinkUrl, parseMuseCredentialLinkUrl, parseMuseApprovalObject, matchMusePromptsForThread, type MuseApiKeyLinkSpec, type MuseCredentialLinkSpec, type MuseApprovalDecisionOption, type MuseCredentialPrompt, type MuseApprovalPrompt, type MuseOptionsPrompt, type MuseApiKeyPrompt, type MuseInteractivePrompt, type MuseBrowserTaskSummary } from './museEvents';

type MuseCookieEntry = {
  name: string;
  value: string;
  domain?: string;
  path?: string;
  expires?: number;
  secure?: boolean;
  httpOnly?: boolean;
};
type NativeProxyPayload = { enabled: boolean; scheme: string; host: string; port: number; username?: string; password?: string };

export type MuseWarmPoolStatus = {
  limit: number;
  warmAccountIds: string[];
  warmCount: number;
};

export type MuseNativeDiagnosisPayload = {
  ok: boolean;
  overallStatus: 'healthy' | 'degraded' | 'auth_expired' | 'vm_sleeping' | 'network_error';
  cookieStatus: string;
  authHttpStatus?: number;
  authLatencyMs?: number;
  sessionLatencyMs?: number;
  vmStatus?: string;
  vmId?: string;
  gatewayOk?: boolean;
  gatewayLatencyMs?: number;
  isWarm?: boolean;
  errorMessage?: string;
};

export type MuseSessionRecoveryResult = {
  ok: boolean;
  recovered?: boolean;
  requiresReauth?: boolean;
  reason?: string;
  overallStatus?: string;
  message?: string;
};

export type MuseAccountAvatarPayload = {
  accountId?: string;
  resolved?: boolean;
  name?: string;
  emoji?: string;
  accentColor?: string;
  videoUri?: string;
  imageUri?: string;
  darkImageUri?: string;
  darkVideoUri?: string;
  workingVideoUri?: string;
  darkWorkingVideoUri?: string;
  hasCustomAvatar?: boolean;
  fromCache?: boolean;
  activeAvatarId?: string;
  selectedAvatarStem?: string;
  switchingTo?: string;
  waitingFor?: string[];
  updatedAt?: number;
};

export type MuseModule = {
  request(accountId: string, path: string, method: string, body?: string | null): Promise<{ status: number; body: string }>;
  currentRequest(path: string, method: string, body?: string | null): Promise<{ status: number; body: string }>;
  stagedRequest(accountId: string, path: string, method: string, body?: string | null): Promise<{ status: number; body: string }>;
  selectLoginSession(storeId: string, accountId: string): Promise<void>;
  clearLoginSession(storeId: string): Promise<void>;
  removeLoginStore(storeId: string): Promise<void>;
  hasLoginSession(storeId: string): Promise<boolean>;
  hasAuthCookie(storeId: string): Promise<boolean>;
  importSessionCookies(storeId: string, entries: MuseCookieEntry[]): Promise<void>;
  exportSessionCookies?: (accountId: string) => Promise<MuseCookieEntry[]>;
  diagnoseAccount?: (accountId: string) => Promise<MuseNativeDiagnosisPayload>;
  recoverAccountSession?: (accountId: string) => Promise<MuseSessionRecoveryResult>;
  setWarmPoolLimit?: (limit: number) => Promise<MuseWarmPoolStatus>;
  getWarmPoolStatus?: () => Promise<MuseWarmPoolStatus>;
  setOfficialVoicePreferTcp?: (enabled: boolean) => Promise<boolean>;
  getOfficialVoicePreferTcp?: () => Promise<boolean>;
  setProxyConfig(config: NativeProxyPayload): Promise<void>;
  quotaAction(accountId: string): Promise<{ status: number; body: string }>;
  inviteAction?: (accountId: string, generate?: boolean) => Promise<{ status: number; body: string }>;
  gatewayRequest(accountId: string, path: string, method: string, body?: string | null): Promise<{ status: number; body: string }>;
  gatewayServiceRequest?: (accountId: string, service: string, path: string, method: string, body?: string | null) => Promise<{ status: number; body: string }>;
  gatewayBinaryBase64?: (accountId: string, path: string, method?: string, body?: string | null, service?: string | null) => Promise<{ status: number; dataBase64: string; mimeType: string }>;
  gatewayStream(accountId: string, path: string, method: string, body: string | null, requestId: string): Promise<{ status: number; body: string }>;
  sendCloudBrowserText?: (taskId: string, text: string) => Promise<boolean>;
  sendCloudBrowserKey?: (taskId: string, keysym: number) => Promise<boolean>;
  getCachedAccountAvatar?: (accountId: string) => Promise<MuseAccountAvatarPayload | null>;
  resolveAccountAvatar(accountId: string, forceRefresh?: boolean): Promise<MuseAccountAvatarPayload>;
  listAccountAvatars(accountId: string): Promise<{ accountId?: string; activeAvatarId?: string; selectedAvatarStem?: string; switchingTo?: string; waitingFor?: string[]; items?: { stem: string; label?: string; imageUri?: string; videoPath?: string; hasVideo?: boolean; isActive?: boolean; isSelected?: boolean; modifiedAt?: number }[] }>;
  setAccountAvatarOverride(accountId: string, stem: string): Promise<MuseAccountAvatarPayload>;
  prepareVoiceAudio?: (mode: 'playback' | 'record' | 'idle', loudspeaker: boolean) => Promise<void>;
  speakVoice?: (utteranceId: string, text: string, language: string, rate: number, pitch: number, loudspeaker: boolean) => Promise<void>;
  speakMuseCloudVoice?: (accountId: string, utteranceId: string, text: string, voiceId?: string | null, loudspeaker?: boolean) => Promise<boolean>;
  stopVoice?: () => Promise<void>;
  fetchChatMedia?: (accountId: string, rawPathOrUrl: string, kindHint?: string | null) => Promise<{
    localUri: string;
    mimeType: string;
    sizeBytes: number;
    cached: boolean;
    posterUri?: string;
    durationSec?: number;
    width?: number;
    height?: number;
  }>;
  presentVideoPlayer?: (fileUri: string) => Promise<boolean>;
  presentFilePreview?: (fileUri: string, title?: string | null) => Promise<boolean>;
  fetchChatDocument?: (
    accountId: string,
    rawPathOrUrl: string,
    fileNameHint?: string | null,
    mimeTypeHint?: string | null,
  ) => Promise<{
    localUri: string;
    mimeType: string;
    sizeBytes?: number;
    cached?: boolean;
  }>;
  fetchChatThumbnail?: (accountId: string, rawPathOrUrl: string) => Promise<string | null>;
  extractPptxSlides?: (fileUri: string) => Promise<{
    slideCount: number;
    slides: Array<{ index: number; title: string; body: string; notes?: string; imageUri?: string }>;
  }>;
  readChatDocumentBase64?: (fileUri: string) => Promise<string | null>;
  getCurrentLocationSnapshot?: (resolveAddress?: boolean) => Promise<{
    ok: boolean;
    latitude?: number;
    longitude?: number;
    accuracy?: number;
    headingDeg?: number;
    cardinalDirection?: string;
    address?: string;
    permissionDenied?: boolean;
    error?: string;
  }>;
  renderMapSnapshot?: (
    title: string,
    query: string,
    latitude?: number | null,
    longitude?: number | null,
    includeUserLocation?: boolean,
  ) => Promise<{
    ok: boolean;
    localUri?: string;
    latitude?: number;
    longitude?: number;
    title?: string;
    subtitle?: string;
    distanceMeters?: number;
    bearingDeg?: number;
    cardinalDirection?: string;
    error?: string;
  }>;
  cacheChatDocument?: (accountId: string, fileName: string, dataBase64?: string | null, text?: string | null) => Promise<{
    localUri: string;
    mimeType?: string;
    sizeBytes?: number;
  }>;
  togglePlayAudioFile?: (clipId: string, fileUri: string, loudspeaker: boolean) => Promise<{ ok: boolean; status: string; positionMs?: number; durationMs?: number; rate?: number; error?: string }>;
  pauseAudioFile?: (clipId?: string | null) => Promise<boolean>;
  stopAudioFile?: (clipId?: string | null) => Promise<void>;
  controlAudioFile?: (clipId?: string | null, positionMs?: number | null, deltaMs?: number | null, rate?: number | null) => Promise<{ ok: boolean; status: string; positionMs?: number; durationMs?: number; rate?: number }>;
  prewarmOfficialVoiceCall?: (accountId: string, sessionId?: string | null) => Promise<void>;
  startOfficialVoiceCall?: (accountId: string, sessionId?: string | null) => Promise<void>;
  setOfficialVoiceMuted?: (muted: boolean) => Promise<void>;
  setOfficialVoiceSpeaker?: (enabled: boolean) => Promise<void>;
  stopOfficialVoiceCall?: () => Promise<void>;
  getMediaCacheBytes?: () => Promise<number>;
  clearMediaCache?: () => Promise<number>;
  presentCommunicationNotification?: (payload: MuseCommunicationNotificationPayload) => Promise<boolean>;
  startChatSubscription(accountId: string, subscriptionId: string): Promise<void>;
  stopChatSubscription(subscriptionId: string): Promise<void>;
  prepareAccountStore(accountId: string): Promise<string>;
  recoverAfterSpaceExit?(accountId: string): Promise<void>;
  openLocalSpaceSession?(
    accountId: string,
    slug?: string | null,
    hostMuse?: string | null,
    spaceId?: string | null,
    dark?: boolean,
  ): Promise<{ ok: boolean; localUrl?: string; token?: string; source?: string; fallbackReason?: string }>;
  closeLocalSpaceSession?(token: string): Promise<void>;
  presentSafariAuth?(url: string): Promise<{ dismissed?: boolean }>;
  captureAccount(accountId: string, storeId: string): Promise<void>;
  commitStagedAccount(accountId: string, storeId: string): Promise<void>;
  discardStagedAccount(accountId: string): Promise<void>;
  activateAccount(accountId: string, storeId: string): Promise<void>;
  signOut(accountId: string, storeId?: string): Promise<void>;
};

const unavailable = async () => { throw new Error('Muse account access is only available in the iOS app.'); };
const native: MuseModule = Platform.OS === 'ios' ? requireNativeModule<MuseModule>('HermesMuse') : {
  request: unavailable as MuseModule['request'], currentRequest: unavailable as MuseModule['currentRequest'], stagedRequest: unavailable as MuseModule['stagedRequest'], selectLoginSession: unavailable as MuseModule['selectLoginSession'], clearLoginSession: async () => undefined, removeLoginStore: async () => undefined, hasLoginSession: async () => false, hasAuthCookie: async () => false, importSessionCookies: unavailable as MuseModule['importSessionCookies'],
  exportSessionCookies: async () => [],
  diagnoseAccount: async (accountId: string) => ({ ok: false, overallStatus: 'network_error', cookieStatus: 'unknown', errorMessage: `Diagnostics unavailable (${accountId})` }),
  recoverAccountSession: async (accountId: string) => ({ ok: false, requiresReauth: true, reason: 'unavailable', message: `Session recovery unavailable (${accountId})` }),
  setWarmPoolLimit: async (limit: number) => ({ limit: Math.max(1, Math.min(6, limit)), warmAccountIds: [], warmCount: 0 }),
  getWarmPoolStatus: async () => ({ limit: 2, warmAccountIds: [], warmCount: 0 }),
  setOfficialVoicePreferTcp: async (enabled: boolean) => Boolean(enabled),
  getOfficialVoicePreferTcp: async () => false,
  setProxyConfig: async () => undefined, captureAccount: unavailable as MuseModule['captureAccount'],
  commitStagedAccount: unavailable as MuseModule['commitStagedAccount'], discardStagedAccount: unavailable as MuseModule['discardStagedAccount'],
  quotaAction: unavailable as MuseModule['quotaAction'],
  inviteAction: async () => ({ status: 0, body: '{}' }),
  gatewayRequest: unavailable as MuseModule['gatewayRequest'],
  gatewayServiceRequest: (async (acc: string, _svc: string, p: string, m: string, b?: string | null) => native.gatewayRequest(acc, p, m, b)) as NonNullable<MuseModule['gatewayServiceRequest']>,
  gatewayBinaryBase64: (async () => ({ status: 501, dataBase64: '', mimeType: 'application/octet-stream' })) as NonNullable<MuseModule['gatewayBinaryBase64']>,
  gatewayStream: unavailable as MuseModule['gatewayStream'],
  sendCloudBrowserText: async () => false,
  sendCloudBrowserKey: async () => false,
  getCachedAccountAvatar: async () => null,
  resolveAccountAvatar: async () => ({ hasCustomAvatar: false }),
  listAccountAvatars: async () => ({ items: [] }),
  setAccountAvatarOverride: async () => ({ hasCustomAvatar: false }),
  prepareVoiceAudio: async () => undefined,
  speakVoice: async () => undefined,
  speakMuseCloudVoice: async () => false,
  stopVoice: async () => undefined,
  fetchChatMedia: unavailable as NonNullable<MuseModule['fetchChatMedia']>,
  presentVideoPlayer: async () => false,
  presentFilePreview: async () => false,
  fetchChatDocument: unavailable as NonNullable<MuseModule['fetchChatDocument']>,
  fetchChatThumbnail: async () => null,
  extractPptxSlides: async () => ({ slideCount: 0, slides: [] }),
  readChatDocumentBase64: async () => null,
  getCurrentLocationSnapshot: async () => ({ ok: false, error: 'Location unavailable' }),
  renderMapSnapshot: async () => ({ ok: false, error: 'Map snapshot unavailable' }),
  cacheChatDocument: unavailable as NonNullable<MuseModule['cacheChatDocument']>,
  togglePlayAudioFile: async () => ({ ok: false, status: 'error', error: 'Audio playback unavailable' }),
  pauseAudioFile: async () => false,
  stopAudioFile: async () => undefined,
  controlAudioFile: async () => ({ ok: false, status: 'idle', positionMs: 0, durationMs: 0, rate: 1 }),
  prewarmOfficialVoiceCall: async () => undefined,
  startOfficialVoiceCall: async () => undefined,
  setOfficialVoiceMuted: async () => undefined,
  setOfficialVoiceSpeaker: async () => undefined,
  stopOfficialVoiceCall: async () => undefined,
  getMediaCacheBytes: async () => 0,
  clearMediaCache: async () => 0,
  presentCommunicationNotification: async () => false,
  startChatSubscription: unavailable as MuseModule['startChatSubscription'],
  stopChatSubscription: unavailable as MuseModule['stopChatSubscription'],
  prepareAccountStore: unavailable as MuseModule['prepareAccountStore'],
  recoverAfterSpaceExit: async () => undefined,
  openLocalSpaceSession: async () => ({ ok: false, fallbackReason: 'unsupported' }),
  closeLocalSpaceSession: async () => undefined,
  activateAccount: unavailable as MuseModule['activateAccount'], signOut: unavailable as MuseModule['signOut'],
};

export type MuseCommunicationNotificationPayload = {
  identifier: string;
  title: string;
  body: string;
  senderId: string;
  senderName: string;
  threadId: string;
  groupName?: string;
  routingData: Record<string, string>;
  avatarStyle?: string;
  provider?: string;
  accountId?: string;
  shape?: string;
  color?: string;
  imageUri?: string;
  videoUri?: string;
};

export type MuseOfficialVoiceEvent = {
  type: 'state' | 'phase' | 'transcript' | 'error' | 'audio_level' | 'mic_status';
  state?: 'connecting' | 'connected' | 'ready' | 'ended';
  stage?: string;
  phase?: 'listening' | 'thinking' | 'speaking';
  role?: 'user' | 'assistant';
  text?: string;
  isFinal?: boolean;
  inputLevel?: number;
  outputLevel?: number;
  status?: string;
  reason?: string;
  code?: string;
  message?: string;
};

export type MuseAudioPlaybackEvent = {
  clipId: string;
  status: 'playing' | 'paused' | 'stopped' | 'ended' | 'error';
  positionMs?: number;
  durationMs?: number;
  rate?: number;
};

type MuseEvents = {
  onMuseGatewayEvent: (event: { accountId?: string; requestId: string; line: string }) => void;
  onMuseVoiceSpeech: (event: { utteranceId: string; status: 'started' | 'done' | 'stopped' | 'error' }) => void;
  onMuseOfficialVoiceEvent: (event: MuseOfficialVoiceEvent) => void;
  onMuseAudioPlayback: (event: MuseAudioPlaybackEvent) => void;
};
const emitter = Platform.OS === 'ios' ? new EventEmitter<MuseEvents>(native as unknown as EventEmitter<MuseEvents>) : null;

export const museNative = native;
export const addMuseGatewayListener = (listener: MuseEvents['onMuseGatewayEvent']) => emitter?.addListener('onMuseGatewayEvent', listener) ?? { remove() {} };
export const addMuseVoiceSpeechListener = (listener: MuseEvents['onMuseVoiceSpeech']) => emitter?.addListener('onMuseVoiceSpeech', listener) ?? { remove() {} };
export const addMuseOfficialVoiceListener = (listener: MuseEvents['onMuseOfficialVoiceEvent']) => emitter?.addListener('onMuseOfficialVoiceEvent', listener) ?? { remove() {} };
export const addMuseAudioPlaybackListener = (listener: MuseEvents['onMuseAudioPlayback']) => emitter?.addListener('onMuseAudioPlayback', listener) ?? { remove() {} };

export function museJson(body: string): Record<string, any> {
  try { const value = JSON.parse(body); return value && typeof value === 'object' ? value : {}; } catch { return {}; }
}

async function museServiceGatewayRequest(
  accountId: string,
  service: string,
  path: string,
  method: string,
  body?: string | null,
  customGateway?: MuseModule['gatewayRequest'],
): Promise<{ status: number; body: string }> {
  if ((!customGateway || customGateway === museNative.gatewayRequest) && typeof museNative.gatewayServiceRequest === 'function') {
    return museNative.gatewayServiceRequest(accountId, service, path, method, body);
  }
  const fn = customGateway || museNative.gatewayRequest;
  return fn(accountId, path, method, body);
}

async function museRequestWithFallback(
  accountId: string,
  candidates: Array<{ path: string; method: 'GET' | 'POST' | 'PUT' | 'DELETE'; body?: string | null; service?: string }>,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<{ status: number; body: string }> {
  let lastRes: { status: number; body: string } = { status: 0, body: '' };
  for (let i = 0; i < candidates.length; i += 1) {
    const c = candidates[i];
    const res = c.service
      ? await museServiceGatewayRequest(accountId, c.service, c.path, c.method, c.body ?? null, gatewayRequest)
      : await gatewayRequest(accountId, c.path, c.method, c.body ?? null);
    lastRes = res;
    if (res.status >= 200 && res.status < 300) return res;
    if (![400, 404, 405, 501].includes(res.status)) break;
  }
  return lastRes;
}

export function museSessions(value: unknown): { id: string; title: string; preview?: string; isThread?: boolean; isPrimary?: boolean; pinned?: boolean }[] {
  let payload = value;
  for (let depth = 0; depth < 3; depth++) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) break;
    const record = payload as Record<string, any>;
    if (record.ok === false || record.success === false) return [];
    if ('result' in record) { payload = record.result; continue; }
    if ('data' in record && !Array.isArray(record.sessions) && !Array.isArray(record.items)) { payload = record.data; continue; }
    break;
  }
  const root = payload && typeof payload === 'object' ? payload as Record<string, any> : {};
  const rows = Array.isArray(root.sessions)
    ? root.sessions
    : Array.isArray(root.items)
      ? root.items
      : Array.isArray(root.results)
        ? root.results
        : Array.isArray(root.threads)
          ? root.threads
          : Array.isArray(root.conversations)
            ? root.conversations
            : Array.isArray(root.chat_sessions)
              ? root.chat_sessions
              : Array.isArray(payload)
                ? payload
                : [];
  return rows.map((row: any) => {
    const kind = String(row.type || row.kind || row.session_type || row.sessionType || '').trim().toLowerCase();
    const isThread =
      row.is_thread === true || row.isThread === true || kind === 'thread'
        ? true
        : row.is_thread === false || row.isThread === false
          ? false
          : undefined;
    const explicitPrimary =
      row.is_primary === true
      || row.isPrimary === true
      || row.is_main === true
      || row.isMain === true
      || row.is_default === true
      || row.isDefault === true
      || row.main === true
      || row.primary === true
      || kind === 'main'
      || kind === 'primary'
      || kind === 'default';
    const pinned = row.pinned === true || row.is_pinned === true || row.isPinned === true;
    return {
      id: String(row.id || row.session_id || row.sessionId || row.thread_id || row.threadId || row.conversation_id || row.conversationId || ''),
      title: String(row.title || row.name || row.display_title || row.displayTitle || 'Muse session'),
      preview: String(row.preview || row.snippet || row.last_message_preview || row.subtitle || ''),
      isThread,
      ...(explicitPrimary || isThread === false ? { isPrimary: true } : {}),
      ...(pinned ? { pinned: true } : {}),
    };
  }).filter((row: any) => row.id);
}

export function extractMuseStartedSessionId(value: unknown): string | null {
  const visit = (candidate: unknown, depth: number): string | null => {
    if (depth > 5 || candidate == null) return null;
    if (typeof candidate === 'string') {
      try { return visit(JSON.parse(candidate), depth + 1); } catch { return null; }
    }
    if (Array.isArray(candidate) || typeof candidate !== 'object') return null;
    const row = candidate as Record<string, unknown>;
    if (row.ok === false || row.success === false || row.error) return null;
    for (const key of ['result', 'data', 'session', 'thread', 'conversation']) {
      if (!(key in row)) continue;
      const id = visit(row[key], depth + 1);
      if (id) return id;
      if (key === 'result' || key === 'data') return null;
    }
    for (const key of ['session_id', 'sessionId', 'thread_id', 'threadId', 'conversation_id', 'conversationId', 'id']) {
      const id = row[key];
      if (typeof id === 'string' && id.trim()) return id.trim();
    }
    return null;
  };
  return visit(value, 0);
}

export const MUSE_LAZY_SESSION_ID = 'muse:auto';

export function isMuseLazySessionId(sessionId?: string | null): boolean {
  return !sessionId || sessionId === MUSE_LAZY_SESSION_ID;
}

/** Build the authenticated Muse official live voice call URL. */
export function buildMuseCallUrl(sessionId?: string | null): string {
  return sessionId && !isMuseLazySessionId(sessionId)
    ? `https://muse.ai/chat/${encodeURIComponent(sessionId)}`
    : 'https://muse.ai/';
}

/** Stable opaque per-account client node identifier sent with Muse /chat/stream requests. */
export function museNodeId(accountId: string): string {
  const cleanAccountId = String(accountId || 'default').trim() || 'default';
  const input = `muse-node-v2:${cleanAccountId}`;
  const seeds = [0x811c9dc5, 0x9e3779b1, 0x85ebca6b, 0xc2b2ae35];
  const primes = [0x01000193, 0x85ebca77, 0xc2b2ae3d, 0x27d4eb2f];
  const words = seeds.map((seed, lane) => {
    let h = (seed ^ Math.imul(lane + 1, 0x9e3779b9)) >>> 0;
    for (let i = 0; i < input.length; i += 1) {
      h ^= input.charCodeAt(i) + Math.imul(lane + 17, i + 1);
      h = Math.imul(h, primes[lane]) >>> 0;
      h ^= h >>> 13;
    }
    h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
    return (h ^ (h >>> 16)) >>> 0;
  });
  const w0 = words[0].toString(16).padStart(8, '0');
  const w1 = ((words[1] & 0xffff0fff) | 0x00004000) >>> 0;
  const w2 = ((words[2] & 0x3fffffff) | 0x80000000) >>> 0;
  const w1Hex = w1.toString(16).padStart(8, '0');
  const w2Hex = w2.toString(16).padStart(8, '0');
  const w3Hex = words[3].toString(16).padStart(8, '0');
  return `${w0}-${w1Hex.slice(0, 4)}-${w1Hex.slice(4, 8)}-${w2Hex.slice(0, 4)}-${w2Hex.slice(4, 8)}${w3Hex}`;
}

function extractRequiredMethodPath(body: string): string | null {
  const match = /`method`\s+must\s+be\s+`(\/[A-Za-z0-9_./-]+)`/i.exec(body || '');
  const candidate = match?.[1]?.trim();
  if (!candidate || candidate.includes('..') || candidate.startsWith('//')) return null;
  return candidate;
}

export async function listMuseAccountSessions(accountId: string): Promise<ReturnType<typeof museSessions>> {
  const candidates: Array<{ path: string; method: 'GET' | 'POST'; body: string | null }> = [
    { path: '/api/session/list', method: 'GET', body: null },
    { path: '/session/list', method: 'GET', body: null },
    { path: '/sessions/list', method: 'GET', body: null },
  ];
  let lastStatus = 0;
  let lastSnippet = '';
  for (const candidate of candidates) {
    const response = await museNative.gatewayRequest(accountId, candidate.path, candidate.method, candidate.body);
    lastStatus = response.status;
    lastSnippet = (response.body || '').replace(/\s+/g, ' ').trim().slice(0, 100);
    if (response.status >= 200 && response.status < 300) {
      const data: unknown = museJson(response.body);
      let payload = data;
      let explicitFailure = false;
      for (let depth = 0; depth < 4 && payload && typeof payload === 'object'; depth++) {
        if (Array.isArray(payload)) return museSessions(data);
        const row = payload as Record<string, unknown>;
        if (row.ok === false || row.success === false || row.error) { explicitFailure = true; break; }
        if (['sessions', 'items', 'results', 'threads', 'conversations', 'chat_sessions'].some(key => Array.isArray(row[key]))) return museSessions(data);
        payload = row.result ?? row.data;
      }
      if (!explicitFailure) return museSessions(data);
      continue;
    }
    if (![400, 404, 405, 501].includes(response.status)) break;
  }
  throw new Error(`Muse 会话列表读取失败（HTTP ${lastStatus || '未知'}${lastSnippet ? `：${lastSnippet}` : ''}）。`);
}

function generateMuseSessionUuid(): string {
  const randomUuid = typeof globalThis.crypto?.randomUUID === 'function'
    ? globalThis.crypto.randomUUID()
    : '';
  if (randomUuid) return randomUuid;
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, ch => {
    const r = Math.floor(Math.random() * 16);
    const v = ch === 'x' ? r : ((r & 0x3) | 0x8);
    return v.toString(16);
  });
}

export async function createMuseAccountSession(
  accountId: string,
  gatewayRequest: MuseModule['gatewayRequest'],
): Promise<string> {
  const freshSessionId = generateMuseSessionUuid();
  const queue: Array<{ path: string; body: Record<string, unknown>; fallbackSessionId?: string }> = [
    {
      path: '/session/start',
      body: { method: '/api/session/start', session_id: freshSessionId, params: { origin: 'fresh', lifecycle: 'persistent' } },
      fallbackSessionId: freshSessionId,
    },
    {
      path: '/session/start',
      body: { method: '/api/session/start', session_id: freshSessionId },
      fallbackSessionId: freshSessionId,
    },
    {
      path: '/api/session/start',
      body: { method: '/api/session/start', session_id: freshSessionId, params: { origin: 'fresh', lifecycle: 'persistent' } },
      fallbackSessionId: freshSessionId,
    },
    { path: '/api/session/start', body: {} },
  ];
  const seen = new Set<string>();
  let lastStatus = 0;
  let lastSnippet = '';
  for (let idx = 0; idx < queue.length && idx < 6; idx++) {
    const candidate = queue[idx];
    const sig = `${candidate.path}:${JSON.stringify(candidate.body)}`;
    if (seen.has(sig)) continue;
    seen.add(sig);
    const response = await gatewayRequest(accountId, candidate.path, 'POST', JSON.stringify(candidate.body));
    lastStatus = response.status;
    lastSnippet = (response.body || '').replace(/\s+/g, ' ').trim().slice(0, 120);
    if (response.status >= 200 && response.status < 300) {
      const body = museJson(response.body);
      if (body.ok === false || body.success === false || body.error) continue;
      const sessionId = extractMuseStartedSessionId(body) || candidate.fallbackSessionId || '';
      if (sessionId && sessionId !== accountId) return sessionId;
      continue;
    }
    if (response.status === 400) {
      const required = extractRequiredMethodPath(response.body || '');
      if (required) {
        queue.splice(
          idx + 1,
          0,
          {
            path: candidate.path,
            body: { method: required, session_id: freshSessionId, params: { origin: 'fresh', lifecycle: 'persistent' } },
            fallbackSessionId: freshSessionId,
          },
          ...(required !== candidate.path
            ? [{
                path: required,
                body: { method: required, session_id: freshSessionId },
                fallbackSessionId: freshSessionId,
              }]
            : []),
        );
      }
      continue;
    }
    if (![404, 405, 501].includes(response.status)) break;
  }
  throw new Error(`Muse 创建会话失败（HTTP ${lastStatus || '未知'}${lastSnippet ? `：${lastSnippet}` : ''}）。`);
}

export async function deleteMuseAccountSession(
  accountId: string,
  sessionId: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<void> {
  const cleanId = sessionId.trim();
  if (!cleanId || isMuseLazySessionId(cleanId)) return;
  const candidates: Array<{ path: string; body: Record<string, unknown> }> = [
    { path: '/api/session/delete', body: { method: '/api/session/delete', session_id: cleanId } },
    { path: '/session/delete', body: { method: '/session/delete', session_id: cleanId } },
  ];
  let lastStatus = 0;
  let lastSnippet = '';
  for (const candidate of candidates) {
    const response = await gatewayRequest(accountId, candidate.path, 'POST', JSON.stringify(candidate.body));
    lastStatus = response.status;
    lastSnippet = (response.body || '').replace(/\s+/g, ' ').trim().slice(0, 120);
    if (response.status >= 200 && response.status < 300) {
      const parsed = museJson(response.body);
      if (parsed.ok !== false && parsed.success !== false && !parsed.error) return;
      continue;
    }
    if (![400, 404, 405, 501].includes(response.status)) break;
  }
  throw new Error(`Muse 删除分会话失败（HTTP ${lastStatus || '未知'}${lastSnippet ? `：${lastSnippet}` : ''}）。`);
}

const MUSE_WEEKDAYS: Record<string, string> = {
  sun: 'Sun',
  mon: 'Mon',
  tue: 'Tue',
  wed: 'Wed',
  thu: 'Thu',
  fri: 'Fri',
  sat: 'Sat',
};

function formatMuseScheduleKey(key: string): string {
  const raw = key.trim();
  if (!raw) return '';
  const at = raw.indexOf('@');
  const kind = (at >= 0 ? raw.slice(0, at) : raw).toLowerCase();
  const payload = at >= 0 ? raw.slice(at + 1) : '';
  switch (kind) {
    case 'runonce':
      return payload ? `${t('单次')} · ${payload.replace('T', ' ').replace(/\.\d+Z?$/, ' UTC')}` : t('单次');
    case 'interval': {
      const m = /^(\d+)([smh])$/i.exec(payload);
      if (!m) return payload ? t('每 {0}', { '0': payload }) : t('定时间隔');
      const n = Number(m[1]);
      const unit = m[2].toLowerCase();
      if (unit === 'h') return t('每{0}小时', { '0': n });
      if (unit === 'm') return t('每{0}分钟', { '0': n });
      return t('每 {0} 秒', { '0': n });
    }
    case 'hourly':
      return t('每小时');
    case 'daily':
      return payload ? `${t('每天')} · ${payload}` : t('每天');
    case 'weekly': {
      const [days, time] = payload.split('-');
      const dayLabel = (days || '')
        .split(',')
        .map(d => MUSE_WEEKDAYS[d.trim().toLowerCase()] || d.trim())
        .filter(Boolean)
        .join(', ');
      return time ? `${t('每周')} · ${dayLabel} ${time}` : `${t('每周')} · ${dayLabel || payload}`;
    }
    case 'monthly': {
      const [doms, time] = payload.split('-');
      return time ? `${t('每月')} · ${doms} · ${time}` : `${t('每月')} · ${payload}`;
    }
    case 'yearly':
      return payload ? `${t('每年')} · ${payload}` : t('每年');
    default:
      return raw;
  }
}

function museEpochMs(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return value < 1e12 ? Math.round(value * 1000) : Math.round(value);
  }
  if (typeof value === 'string' && value.trim()) {
    const asNum = Number(value.trim());
    if (Number.isFinite(asNum) && asNum > 0) {
      return asNum < 1e12 ? Math.round(asNum * 1000) : Math.round(asNum);
    }
    const parsed = Date.parse(value.trim());
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return 0;
}

/** Parse Muse `/tasks` RPC payload into the shared Schedule list shape (filters out heartbeat jobs). */
export function parseMuseSchedules(raw: unknown): Schedule[] {
  let root: unknown = raw;
  if (typeof root === 'string') root = museJson(root);
  if (root && typeof root === 'object' && !Array.isArray(root)) {
    const o = root as Record<string, unknown>;
    if (o.ok === false || o.success === false) return [];
    if ('result' in o && o.result && typeof o.result === 'object') root = o.result;
    else if ('data' in o && o.data && typeof o.data === 'object' && !Array.isArray(o.schedules) && !Array.isArray(o.tasks)) root = o.data;
  }
  const obj = root && typeof root === 'object' && !Array.isArray(root) ? root as Record<string, unknown> : {};
  const list = obj.schedules ?? obj.tasks ?? obj.items ?? (Array.isArray(root) ? root : []);
  if (!Array.isArray(list)) return [];
  const rows: Schedule[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    const id = String(row.id || row.job_id || row.schedule_id || '').trim();
    if (!id) continue;
    const mode = String(row.mode || '').trim().toLowerCase();
    const isHeartbeat = row.is_heartbeat === true || row.isHeartbeat === true || mode === 'heartbeat';
    if (isHeartbeat) continue;
    const scheduleKey = String(row.schedule_key || row.scheduleKey || '').trim();
    const cadence = row.cadence && typeof row.cadence === 'object' ? row.cadence as Record<string, unknown> : null;
    let when = '';
    if (cadence && String(cadence.kind || '').toLowerCase() === 'interval') {
      const sec = Number(cadence.interval_seconds ?? cadence.intervalSeconds ?? 0);
      if (Number.isFinite(sec) && sec > 0) {
        if (sec % 3600 === 0) when = t('每{0}小时', { '0': sec / 3600 });
        else if (sec % 60 === 0) when = t('每{0}分钟', { '0': sec / 60 });
        else when = t('每 {0} 秒', { '0': sec });
      }
    }
    if (!when) when = formatMuseScheduleKey(scheduleKey);
    const timezone = String(row.timezone || row.time_zone || '').trim();
    if (timezone && when && !when.includes(timezone)) {
      when = `${when} (${timezone})`;
    }
    const enabled = row.enabled !== false;
    const rawStatus = String(row.status || row.state || '').trim().toLowerCase();
    const state: Schedule['state'] = !enabled || rawStatus === 'paused'
      ? 'paused'
      : rawStatus === 'failed' || rawStatus === 'error'
        ? 'failed'
        : rawStatus === 'done' || rawStatus === 'completed'
          ? 'done'
          : 'scheduled';
    rows.push({
      id,
      name: String(row.title || row.name || '').trim() || t('未命名任务'),
      when: when || t('定时执行'),
      expression: scheduleKey,
      prompt: String(row.prompt || row.instruction || row.description || '').trim(),
      state,
      nextRun: museEpochMs(row.next_run_at_utc ?? row.nextRunAtUtc ?? row.next_run_at),
      lastRun: museEpochMs(row.last_run_at_utc ?? row.lastRunAtUtc ?? row.last_run_at),
      lastStatus: String(row.last_status || row.lastStatus || '').trim(),
      lastError: String(row.last_error || row.lastError || '').trim(),
      lastDeliveryError: '',
      deliver: 'muse',
      noAgent: false,
      completed: 0,
      source: 'muse',
    });
  }
  return sortSchedules(rows);
}

/** Parse Muse `/tasks/runs` RPC payload into BridgeSession-like rows for AutomationsScreen / JobsPage. */
export function parseMuseTaskRuns(raw: unknown): BridgeSession[] {
  let root: unknown = raw;
  if (typeof root === 'string') root = museJson(root);
  if (root && typeof root === 'object' && !Array.isArray(root)) {
    const o = root as Record<string, unknown>;
    if (o.ok === false || o.success === false) return [];
    if ('result' in o && o.result && typeof o.result === 'object') root = o.result;
    else if ('data' in o && o.data && typeof o.data === 'object' && !Array.isArray(o.runs) && !Array.isArray(o.items)) root = o.data;
  }
  const obj = root && typeof root === 'object' && !Array.isArray(root) ? root as Record<string, unknown> : {};
  const list = obj.runs ?? obj.items ?? obj.results ?? (Array.isArray(root) ? root : []);
  if (!Array.isArray(list)) return [];
  const rows: BridgeSession[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    const runId = String(row.id || row.run_id || '').trim();
    const jobId = String(row.job_id || row.schedule_id || row.task_id || '').trim();
    if (!runId && !jobId) continue;
    const finishedMs = museEpochMs(row.finished_at_utc ?? row.finishedAtUtc ?? row.finished_at);
    const startedMs = museEpochMs(row.started_at_utc ?? row.startedAtUtc ?? row.started_at);
    const atMs = finishedMs || startedMs;
    const tsDate = atMs ? new Date(atMs) : new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const stamp = `${tsDate.getUTCFullYear()}${pad(tsDate.getUTCMonth() + 1)}${pad(tsDate.getUTCDate())}_${pad(tsDate.getUTCHours())}${pad(tsDate.getUTCMinutes())}${pad(tsDate.getUTCSeconds())}`;
    const status = String(row.status || row.state || '').trim();
    const titleBase = String(row.title || '').trim() || t('Muse 定时运行');
    const title = status ? `${titleBase} · ${status}` : titleBase;
    rows.push({
      id: jobId ? `cron_${jobId}_${stamp}` : runId,
      bot: 'muse',
      title,
      messageCount: 1,
      lastActive: atMs ? Math.floor(atMs / 1000) : 0,
      archived: false,
      source: 'muse',
    });
  }
  return rows.sort((a, b) => (b.lastActive || 0) - (a.lastActive || 0));
}

export async function listMuseSchedules(
  accountId: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<Schedule[]> {
  const response = await museRequestWithFallback(
    accountId,
    [
      { path: '/tasks', method: 'GET', body: null },
      { path: '/api/tasks', method: 'GET', body: null },
    ],
    gatewayRequest,
  );
  if (response.status < 200 || response.status >= 300) {
    throw new Error(t('读取 Muse 定时任务失败（HTTP {0}）。', { '0': response.status || 0 }));
  }
  return parseMuseSchedules(response.body);
}

export async function listMuseTaskRuns(
  accountId: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<BridgeSession[]> {
  const response = await museRequestWithFallback(
    accountId,
    [
      { path: '/tasks/runs', method: 'GET', body: null },
      { path: '/api/tasks/runs', method: 'GET', body: null },
    ],
    gatewayRequest,
  );
  if (response.status < 200 || response.status >= 300) return [];
  return parseMuseTaskRuns(response.body);
}

export async function runMuseSchedule(
  accountId: string,
  jobId: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<void> {
  const encoded = encodeURIComponent(jobId);
  const response = await museRequestWithFallback(
    accountId,
    [
      { path: `/tasks/${encoded}/run`, method: 'POST', body: '{}' },
      { path: `/api/tasks/${encoded}/run`, method: 'POST', body: '{}' },
    ],
    gatewayRequest,
  );
  if (response.status < 200 || response.status >= 300) {
    throw new Error(t('触发 Muse 定时任务失败（HTTP {0}）。', { '0': response.status || 0 }));
  }
}

export async function deleteMuseSchedule(
  accountId: string,
  jobId: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<void> {
  const encoded = encodeURIComponent(jobId);
  const response = await museRequestWithFallback(
    accountId,
    [
      { path: `/api/tasks/${encoded}`, method: 'DELETE', body: null },
      { path: `/tasks/${encoded}`, method: 'DELETE', body: null },
    ],
    gatewayRequest,
  );
  if (response.status < 200 || response.status >= 300) {
    throw new Error(t('删除 Muse 定时任务失败（HTTP {0}）。', { '0': response.status || 0 }));
  }
}

export async function pauseMuseSchedule(
  accountId: string,
  jobId: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<void> {
  const encoded = encodeURIComponent(jobId);
  const response = await museRequestWithFallback(
    accountId,
    [
      { path: `/api/tasks/${encoded}/pause`, method: 'POST', body: '{}' },
      { path: `/tasks/${encoded}/pause`, method: 'POST', body: '{}' },
    ],
    gatewayRequest,
  );
  if (response.status < 200 || response.status >= 300) {
    throw new Error(t('暂停 Muse 定时任务失败（HTTP {0}）。', { '0': response.status || 0 }));
  }
}

export async function resumeMuseSchedule(
  accountId: string,
  jobId: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<void> {
  const encoded = encodeURIComponent(jobId);
  const response = await museRequestWithFallback(
    accountId,
    [
      { path: `/api/tasks/${encoded}/resume`, method: 'POST', body: '{}' },
      { path: `/tasks/${encoded}/resume`, method: 'POST', body: '{}' },
    ],
    gatewayRequest,
  );
  if (response.status < 200 || response.status >= 300) {
    throw new Error(t('恢复 Muse 定时任务失败（HTTP {0}）。', { '0': response.status || 0 }));
  }
}

export async function createMuseSchedule(
  accountId: string,
  params: { name: string; prompt: string; cron?: string; timezone?: string },
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<{ ok: boolean; id?: string; unsupported?: boolean; error?: string }> {
  const name = params.name.trim();
  const prompt = params.prompt.trim();
  const cron = (params.cron || '0 9 * * *').trim() || '0 9 * * *';
  const timezone = (params.timezone || '').trim();
  if (!name || !prompt) {
    throw new Error(t('请填写定时任务名称和执行指令。'));
  }
  const body = JSON.stringify({
    name,
    title: name,
    prompt,
    instruction: prompt,
    schedule: cron,
    cron,
    cron_expression: cron,
    ...(timezone ? { timezone } : {}),
  });
  const response = await museRequestWithFallback(
    accountId,
    [
      { path: '/tasks', method: 'POST', body },
      { path: '/api/tasks', method: 'POST', body },
      { path: '/tasks/create', method: 'POST', body },
      { path: '/api/tasks/create', method: 'POST', body },
    ],
    gatewayRequest,
  );
  if (response.status >= 200 && response.status < 300) {
    const parsed = museJson(response.body);
    const createdId = String(parsed.id || parsed.task_id || parsed.job_id || parsed.task?.id || '').trim() || undefined;
    return { ok: true, ...(createdId ? { id: createdId } : {}) };
  }
  if ([400, 404, 405, 501].includes(response.status)) {
    return { ok: false, unsupported: true, error: `HTTP ${response.status}` };
  }
  const detail = extractMuseErrorDetail(response.body);
  return {
    ok: false,
    error: detail || t('创建 Muse 定时任务失败（HTTP {0}）。', { '0': response.status || 0 }),
  };
}

export type MuseChatItem = {
  type: 'text' | 'image' | 'file' | 'file_ref';
  text?: string;
  mime_type?: string;
  data_base64?: string;
  filename?: string;
  path?: string;
};

// 699,048 base64 chars = 174,762 * 4 chars = 524,286 raw bytes (~512 KiB), matching official Muse fs.write chunking.
const MUSE_FS_CHUNK_B64_CHARS = 699_048;
const MUSE_INLINE_IMAGE_MAX_BYTES = 6 * 1024 * 1024;
const MUSE_UPLOAD_MAX_BYTES = 20 * 1024 * 1024;

export function buildMuseWorkspaceUploadPath(filename: string, targetDir = 'workspace/user/files', uniqueSuffix = true): string {
  const safe = String(filename || 'file').replace(/[^a-zA-Z0-9._-]/g, '_') || 'file';
  const cleanDir = String(targetDir || 'workspace/user/files').trim().replace(/^\/+|\/+$/g, '') || 'workspace/user/files';
  if (!uniqueSuffix) {
    return `${cleanDir}/${safe}`;
  }
  const dot = safe.lastIndexOf('.');
  const base = (dot > 0 ? safe.slice(0, dot) : safe).slice(0, 64) || 'file';
  const ext = dot > 0 ? safe.slice(dot).replace(/[^a-zA-Z0-9.]/g, '_').slice(0, 16) : '';
  const rand = Math.random().toString(36).slice(2, 8);
  return `${cleanDir}/${base}_${Date.now().toString(36)}_${rand}${ext}`;
}

export function inferMuseAttachmentMime(attachment: Pick<Attachment, 'name' | 'mimeType'>): string {
  const explicit = String(attachment.mimeType || '').trim().toLowerCase();
  if (explicit && explicit !== 'application/octet-stream') return explicit;
  const lower = String(attachment.name || '').toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.heic') || lower.endsWith('.heif')) return 'image/heic';
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.txt') || lower.endsWith('.md')) return 'text/plain';
  if (lower.endsWith('.csv')) return 'text/csv';
  if (lower.endsWith('.json')) return 'application/json';
  return explicit || 'application/octet-stream';
}

function uint8ToBase64(bytes: Uint8Array): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const has1 = i + 1 < bytes.length;
    const has2 = i + 2 < bytes.length;
    const b1 = has1 ? bytes[i + 1] : 0;
    const b2 = has2 ? bytes[i + 2] : 0;
    const triple = (b0 << 16) | (b1 << 8) | b2;
    out += alphabet[(triple >> 18) & 63];
    out += alphabet[(triple >> 12) & 63];
    out += has1 ? alphabet[(triple >> 6) & 63] : '=';
    out += has2 ? alphabet[triple & 63] : '=';
  }
  return out;
}

export async function readAttachmentBase64(attachment: Pick<Attachment, 'uri' | 'file' | 'name'>): Promise<{ base64: string; bytes: number }> {
  if (attachment.file && typeof attachment.file.arrayBuffer === 'function') {
    const buf = new Uint8Array(await attachment.file.arrayBuffer());
    return { base64: uint8ToBase64(buf), bytes: buf.byteLength };
  }
  if (!attachment.uri) {
    throw new Error(t('无法读取所选附件，请重新选择。'));
  }
  const fsMod = await import('expo-file-system');
  const FileCtor = fsMod?.File;
  if (typeof FileCtor === 'function') {
    const fileObj = new FileCtor(attachment.uri);
    const raw = await fileObj.base64();
    const clean = String(raw || '').replace(/\s+/g, '');
    const pad = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
    const bytes = Math.max(0, Math.floor((clean.length * 3) / 4) - pad);
    return { base64: clean, bytes };
  }
  throw new Error(t('当前平台不支持读取本地附件。'));
}

/** Upload base64 payload to Muse CVM workspace via official chunked `POST /fs/write` (+ staging rename when multi-chunk). */
export async function uploadMuseWorkspaceFile(
  accountId: string,
  filename: string,
  base64Data: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
  options?: { targetDir?: string; uniqueSuffix?: boolean },
): Promise<string> {
  const clean = String(base64Data || '').replace(/\s+/g, '');
  const dest = buildMuseWorkspaceUploadPath(filename, options?.targetDir, options?.uniqueSuffix !== false);
  const chunks: string[] = [];
  if (clean.length === 0) {
    chunks.push('');
  } else {
    for (let offset = 0; offset < clean.length; offset += MUSE_FS_CHUNK_B64_CHARS) {
      chunks.push(clean.slice(offset, offset + MUSE_FS_CHUNK_B64_CHARS));
    }
  }
  const staged = chunks.length > 1;
  const slash = dest.lastIndexOf('/');
  const dir = slash >= 0 ? dest.slice(0, slash + 1) : '';
  const stagingPath = `${dir}.upload-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}.part`;
  const targetPath = staged ? stagingPath : dest;

  for (let i = 0; i < chunks.length; i += 1) {
    const res = await gatewayRequest(
      accountId,
      '/fs/write',
      'POST',
      JSON.stringify({
        path: targetPath,
        data_base64: chunks[i],
        overwrite: i === 0,
        append: i !== 0,
        create_parent: i === 0,
      }),
    );
    if (res.status < 200 || res.status >= 300) {
      throw new Error(t('上传附件到 Muse 失败（HTTP {0}）。', { '0': res.status || 0 }));
    }
  }

  if (staged) {
    const renamed = await gatewayRequest(
      accountId,
      '/fs/rename',
      'POST',
      JSON.stringify({
        source: stagingPath,
        destination: dest,
        create_parent: true,
        overwrite: true,
      }),
    );
    if (renamed.status < 200 || renamed.status >= 300) {
      throw new Error(t('保存 Muse 附件失败（HTTP {0}）。', { '0': renamed.status || 0 }));
    }
  }
  return dest;
}

/** Read and prepare an image or file attachment for Muse `/chat/stream` `items`. */
export async function prepareMuseAttachmentItem(
  accountId: string,
  attachment: Attachment,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<MuseChatItem> {
  const declaredBytes = attachment.bytes ?? attachment.file?.size;
  if (declaredBytes !== undefined && declaredBytes > MUSE_UPLOAD_MAX_BYTES) {
    throw new Error(t('Muse 单次附件不能超过 20 MB，请压缩后重试。'));
  }
  const { base64, bytes } = await readAttachmentBase64(attachment);
  if (bytes <= 0) {
    throw new Error(t('所选附件为空，请重新选择。'));
  }
  if (bytes > MUSE_UPLOAD_MAX_BYTES) {
    throw new Error(t('Muse 单次附件不能超过 20 MB，请压缩后重试。'));
  }
  const mime = inferMuseAttachmentMime(attachment);
  const filename = attachment.name || 'attachment';
  if (mime.startsWith('image/') && bytes <= MUSE_INLINE_IMAGE_MAX_BYTES) {
    return {
      type: 'image',
      mime_type: mime,
      data_base64: base64,
      filename,
    };
  }
  const uploadedPath = await uploadMuseWorkspaceFile(accountId, filename, base64, gatewayRequest);
  return {
    type: 'file_ref',
    path: uploadedPath,
    filename,
    mime_type: mime,
  };
}

export type MuseWorkspaceFile = {
  path: string;
  name: string;
  isDir: boolean;
  sizeBytes?: number;
  modifiedAtMs?: number;
  mimeType?: string;
  kind: 'dir' | 'image' | 'file' | 'artifact';
  source?: 'workspace' | 'artifact' | 'chat';
  url?: string;
};

export type MuseSkillSummary = {
  id: string;
  name: string;
  description?: string;
  enabled?: boolean;
};

export type MuseFeedItem = {
  id: string;
  title: string;
  summary?: string;
  bodyMd?: string;
  kicker?: string;
  category?: string;
  emoji?: string;
  sourceUrl?: string;
  reaction?: 'like' | 'love' | 'dislike' | null;
  isIdea?: boolean;
  whyCreated?: string;
  widgetHtml?: string;
  imageUrls?: string[];
  createdAtMs?: number;
};

export type MuseSpaceSummary = {
  id: string;
  name: string;
  slug?: string;
  spaceId?: string;
  hostMuse?: string;
  sessionId?: string;
  description?: string;
  url?: string;
  indexPath?: string;
  imageUrl?: string;
  previewImageUrl?: string;
  iconUrl?: string;
  constructionStatus?: string;
  isShared?: boolean;
  runtime?: string;
  hasServerActions?: boolean;
  shortcode?: string;
  updatedAtMs?: number;
};

export type MuseIdentityInfo = {
  name: string;
  emoji?: string;
  tagline?: string;
  accentColor?: string;
  hasCustomAvatar?: boolean;
};

export type MuseIdeaPackItem = {
  id: string;
  title: string;
  kind?: string;
  status?: string;
  description?: string;
  previewImageUrl?: string;
  selectable?: boolean;
  isSelected?: boolean;
};

export type MuseIdeaCard = {
  id: string;
  title: string;
  prompt: string;
  summary?: string;
  category?: string;
  section?: string;
  iconUrl?: string;
  previewImageUrl?: string;
  hasColorIcon?: boolean;
  howItWorks?: string;
  packItems?: MuseIdeaPackItem[];
};

export type MusePermissionItem = {
  id: string;
  name: string;
  scope?: string;
  status: string;
  description?: string;
};

export type MuseConnectorAccount = {
  id: string;
  label: string;
  status?: string;
  connected: boolean;
  needsReauth?: boolean;
};

export type MuseConnectorItem = {
  id: string;
  name: string;
  kind?: string;
  connected: boolean;
  description?: string;
  state?: 'connected' | 'needs_reauth' | 'coming_soon' | 'disconnected';
  needsReauth?: boolean;
  iconUrl?: string;
  iconSlug?: string;
  inlineSvg?: string;
  consentUrl?: string;
  connectUrl?: string;
  category?: string;
  isCustom?: boolean;
  supportsMultipleAccounts?: boolean;
  managementKind?: string;
  accounts?: MuseConnectorAccount[];
};

export type MuseConnectorPermissionMode = 'allow' | 'ask' | 'deny';

export type MuseConnectorPermissionMethod = {
  key: string;
  label: string;
  mode: MuseConnectorPermissionMode;
  modeOptions: MuseConnectorPermissionMode[];
  modeSource?: string;
  restricted?: boolean;
};

export type MuseConnectorPermissionGroup = {
  label: string;
  methods: MuseConnectorPermissionMethod[];
};

export type MuseConnectorPermissionSection = {
  label: string;
  groups: MuseConnectorPermissionGroup[];
};

export type MuseConnectorPermissions = {
  sections: MuseConnectorPermissionSection[];
};

export type MuseConnectorFormField = {
  name: string;
  label: string;
  type: 'text' | 'email' | 'password' | 'url';
  placeholder?: string;
  required?: boolean;
  defaultValue?: string;
};

export type MuseConnectorConnectAction = {
  type:
    | 'oauth'
    | 'api_key'
    | 'consent_only'
    | 'username_password'
    | 'messenger'
    | 'whatsapp'
    | 'foa_auth'
    | 'meta_business'
    | 'web_setup'
    | 'none';
  rawType?: string;
  url?: string;
  provider?: string;
  form?: {
    title?: string;
    description?: string;
    fields: MuseConnectorFormField[];
    raw?: Record<string, any>;
  };
  phoneNumber?: string;
};

export type MuseCredentialEntry = {
  name: string;
  domains: string[];
};

export type MuseSharedAgentSummary = {
  id: string;
  name: string;
  description?: string;
  owner?: string;
  capabilities?: string[];
};

export type MusePodcastEpisode = {
  id: string;
  slug?: string;
  title: string;
  summary?: string;
  durationSec?: number;
  publishedAtMs?: number;
  feedName?: string;
  audioUrl?: string;
  audioPath?: string;
  coverUrl?: string;
};

export type MusePodcastFeedInfo = {
  title?: string;
  description?: string;
  coverUrl?: string;
  rssUrl?: string;
  spotifyUrl?: string;
  appleUrl?: string;
  episodeCount?: number;
};

export type MuseOverviewSnapshot = {
  vmId?: string;
  vmType?: string;
  vmState?: string;
  status?: string;
  endpointHost?: string;
  quota?: Record<string, any> | null;
  identity?: MuseIdentityInfo | null;
  skills: MuseSkillSummary[];
  feed: MuseFeedItem[];
  spaces: MuseSpaceSummary[];
  ideas?: MuseIdeaCard[];
  permissions?: MusePermissionItem[];
  connectors?: MuseConnectorItem[];
  sharedAgents?: MuseSharedAgentSummary[];
  podcasts?: MusePodcastEpisode[];
  emailMailbox?: { address?: string; unreadCount?: number } | null;
  recoveryStorage?: { status?: string; detail?: string } | null;
};

const WORKSPACE_IMAGE_RE = /\.(png|jpe?g|webp|gif|heic|heif|svg|bmp)$/i;
const WORKSPACE_ARTIFACT_RE = /\.(html?|pdf|pptx?|docx?|xlsx?|csv|md|markdown|json)$/i;

function joinWorkspacePath(base: string | undefined, child: string): string {
  const cleanChild = child.replace(/^\/+/, '');
  if (!base || cleanChild.includes('/')) return cleanChild || base || '';
  const cleanBase = base.replace(/\/+$/, '');
  return cleanBase ? `${cleanBase}/${cleanChild}` : cleanChild;
}

export function parseMuseWorkspaceEntries(
  raw: unknown,
  basePath?: string,
  source: MuseWorkspaceFile['source'] = 'workspace',
): MuseWorkspaceFile[] {
  let root: unknown = typeof raw === 'string' ? museJson(raw) : raw;
  for (let depth = 0; depth < 3 && root && typeof root === 'object' && !Array.isArray(root); depth++) {
    const obj = root as Record<string, any>;
    if (obj.ok === false || obj.success === false) return [];
    if ('result' in obj && obj.result !== undefined) { root = obj.result; continue; }
    if ('data' in obj && obj.data !== undefined && !Array.isArray(obj.entries) && !Array.isArray(obj.files) && !Array.isArray(obj.artifacts) && !Array.isArray(obj.items)) {
      root = obj.data;
      continue;
    }
    break;
  }
  const container = root && typeof root === 'object' && !Array.isArray(root) ? root as Record<string, any> : {};
  const list = Array.isArray(root)
    ? root
    : Array.isArray(container.entries)
      ? container.entries
      : Array.isArray(container.files)
        ? container.files
        : Array.isArray(container.artifacts)
          ? container.artifacts
          : Array.isArray(container.items)
            ? container.items
            : Array.isArray(container.results)
              ? container.results
              : Array.isArray(container.children)
                ? container.children
                : [];
  const entries: MuseWorkspaceFile[] = [];
  for (const item of list) {
    if (typeof item === 'string') {
      const clean = item.trim();
      if (!clean) continue;
      const isDir = clean.endsWith('/');
      const normalized = clean.replace(/\/+$/, '');
      const fullPath = joinWorkspacePath(basePath, normalized);
      const name = normalized.split('/').pop() || normalized;
      const kind: MuseWorkspaceFile['kind'] = isDir
        ? 'dir'
        : WORKSPACE_IMAGE_RE.test(name)
          ? 'image'
          : WORKSPACE_ARTIFACT_RE.test(name) || source === 'artifact'
            ? 'artifact'
            : 'file';
      entries.push({ path: fullPath, name, isDir, kind, source });
      continue;
    }
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, any>;
    const rawPath = String(row.path || row.file_path || row.filePath || row.relative_path || '').trim();
    const rawName = String(row.name || row.filename || row.title || (rawPath ? rawPath.split('/').pop() : '')).trim();
    if (!rawPath && !rawName) continue;
    const fullPath = rawPath ? joinWorkspacePath(undefined, rawPath) : joinWorkspacePath(basePath, rawName);
    const name = rawName || fullPath.split('/').pop() || fullPath;
    const typeLower = String(row.type || row.kind || '').trim().toLowerCase();
    const isDir = row.is_dir === true || row.isDir === true || typeLower === 'dir' || typeLower === 'directory' || typeLower === 'folder';
    const sizeVal = Number(row.size_bytes ?? row.sizeBytes ?? row.size);
    const modifiedAtMs = museEpochMs(row.modified_at_ms ?? row.updated_at_ms ?? row.mtime_ms ?? row.modified_at ?? row.updated_at ?? row.created_at) || undefined;
    const mimeType = String(row.mime_type || row.mimeType || '').trim() || undefined;
    const url = String(row.url || row.preview_url || row.previewUrl || '').trim() || undefined;
    const kind: MuseWorkspaceFile['kind'] = isDir
      ? 'dir'
      : (mimeType?.startsWith('image/') || WORKSPACE_IMAGE_RE.test(name))
        ? 'image'
        : (source === 'artifact' || WORKSPACE_ARTIFACT_RE.test(name))
          ? 'artifact'
          : 'file';
    entries.push({
      path: fullPath,
      name,
      isDir,
      ...(Number.isFinite(sizeVal) && sizeVal >= 0 ? { sizeBytes: sizeVal } : {}),
      ...(modifiedAtMs ? { modifiedAtMs } : {}),
      ...(mimeType ? { mimeType } : {}),
      ...(url ? { url } : {}),
      kind,
      source,
    });
  }
  const dedup = new Map<string, MuseWorkspaceFile>();
  for (const entry of entries) {
    const key = entry.path.toLowerCase();
    if (!dedup.has(key)) dedup.set(key, entry);
  }
  return Array.from(dedup.values()).sort((a, b) => {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
    if ((b.modifiedAtMs || 0) !== (a.modifiedAtMs || 0)) return (b.modifiedAtMs || 0) - (a.modifiedAtMs || 0);
    return a.name.localeCompare(b.name);
  });
}

function base64ToUint8(base64: string): Uint8Array {
  const clean = String(base64 || '').replace(/[^A-Za-z0-9+/=]/g, '');
  if (!clean) return new Uint8Array(0);
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const lookup = new Int16Array(256).fill(-1);
  for (let i = 0; i < alphabet.length; i++) lookup[alphabet.charCodeAt(i)] = i;
  const pad = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  const byteLen = Math.max(0, Math.floor((clean.length * 3) / 4) - pad);
  const out = new Uint8Array(byteLen);
  let outIdx = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const c0 = lookup[clean.charCodeAt(i)] ?? 0;
    const c1 = lookup[clean.charCodeAt(i + 1)] ?? 0;
    const c2 = lookup[clean.charCodeAt(i + 2)];
    const c3 = lookup[clean.charCodeAt(i + 3)];
    const n = (c0 << 18) | (c1 << 12) | ((c2 >= 0 ? c2 : 0) << 6) | (c3 >= 0 ? c3 : 0);
    if (outIdx < byteLen) out[outIdx++] = (n >> 16) & 255;
    if (c2 >= 0 && outIdx < byteLen) out[outIdx++] = (n >> 8) & 255;
    if (c3 >= 0 && outIdx < byteLen) out[outIdx++] = n & 255;
  }
  return out;
}

function decodeUtf8Bytes(bytes: Uint8Array): string {
  if (!bytes.length) return '';
  if (typeof TextDecoder === 'function') {
    try { return new TextDecoder('utf-8', { fatal: false }).decode(bytes); } catch { /* fallback below */ }
  }
  let s = '';
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (b < 0x80) s += String.fromCharCode(b);
    else if ((b & 0xe0) === 0xc0 && i + 1 < bytes.length) {
      s += String.fromCharCode(((b & 0x1f) << 6) | (bytes[++i] & 0x3f));
    } else if ((b & 0xf0) === 0xe0 && i + 2 < bytes.length) {
      s += String.fromCharCode(((b & 0x0f) << 12) | ((bytes[++i] & 0x3f) << 6) | (bytes[++i] & 0x3f));
    } else {
      s += '\ufffd';
    }
  }
  return s;
}

export function decodeBase64ToUtf8(base64: string): string {
  return decodeUtf8Bytes(base64ToUint8(base64));
}

export function looksTextReadable(name: string, mimeType: string): boolean {
  const m = mimeType.toLowerCase();
  if (m.startsWith('text/') || m.includes('json') || m.includes('xml') || m.includes('javascript') || m.includes('typescript') || m.includes('yaml')) {
    return true;
  }
  return /\.(txt|md|markdown|json|jsonl|html?|css|js|jsx|ts|tsx|py|swift|sh|yaml|yml|toml|csv|log|sql|xml|svg|env)$/i.test(name);
}

export function unwrapMuseWorkspaceFilePath(rawPath: string): string {
  let clean = String(rawPath || '').trim();
  if (!clean) return '';
  if (/^sandbox:\/\//i.test(clean)) {
    clean = clean.replace(/^sandbox:\/+/i, '');
  }
  try {
    if (/^https?:\/\//i.test(clean)) {
      const url = new URL(clean);
      const qPath = url.searchParams.get('path');
      if (url.pathname.startsWith('/api/session/fileserver-read') && qPath) {
        clean = qPath;
      } else if (url.pathname.startsWith('/fs/raw/') || url.pathname.startsWith('/media/raw/')) {
        clean = decodeURIComponent(url.pathname.replace(/^\/(?:fs|media)\/raw\//, ''));
      }
    } else if (clean.startsWith('/api/session/fileserver-read')) {
      const url = new URL(`https://muse.ai${clean}`);
      const qPath = url.searchParams.get('path');
      if (qPath) clean = qPath;
    } else if (clean.startsWith('/fs/raw/') || clean.startsWith('/media/raw/')) {
      clean = decodeURIComponent(clean.replace(/^\/(?:fs|media)\/raw\//, ''));
    }
  } catch { /* keep clean as-is if URL parsing fails */ }
  return clean.trim();
}

export function normalizeMuseFsRelPath(rawPath: string): string {
  const unwrapped = unwrapMuseWorkspaceFilePath(rawPath);
  const trimmed = unwrapped.trim().replace(/^\/+/, '').replace(/\/+$/, '');
  if (!trimmed || trimmed === '.' || trimmed === '/') return '';
  return trimmed;
}

export async function listMuseWorkspaceFiles(
  accountId: string,
  dirPath = 'workspace',
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<MuseWorkspaceFile[]> {
  const unwrapped = unwrapMuseWorkspaceFilePath(dirPath).trim();
  const isRoot = !unwrapped || unwrapped === '/' || unwrapped === '.';
  const relDir = normalizeMuseFsRelPath(dirPath);
  const dirVariants = isRoot
    ? ['', '.', '/']
    : Array.from(new Set([relDir, `/${relDir}`].filter(Boolean)));
  const primaryVariant = dirVariants[0] ?? '';
  const candidates: Array<{ variant: string; path: string; method: 'GET' | 'POST'; body: string | null }> = [];
  for (const variant of dirVariants) {
    candidates.push({ variant, path: '/fs/list', method: 'POST', body: JSON.stringify({ path: variant }) });
  }
  for (const variant of dirVariants) {
    candidates.push({ variant, path: `/fs/list?path=${encodeURIComponent(variant)}`, method: 'GET', body: null });
  }
  candidates.push(
    { variant: primaryVariant, path: '/api/fs/list', method: 'POST', body: JSON.stringify({ path: primaryVariant }) },
    { variant: primaryVariant, path: `/api/files?path=${encodeURIComponent(primaryVariant)}`, method: 'GET', body: null },
  );
  let lastStatus = 0;
  let lastSnippet = '';
  for (const candidate of candidates) {
    const res = await gatewayRequest(accountId, candidate.path, candidate.method, candidate.body);
    lastStatus = res.status;
    lastSnippet = (res.body || '').replace(/\s+/g, ' ').trim().slice(0, 100);
    if (res.status >= 200 && res.status < 300) {
      const parsed = museJson(res.body);
      if (parsed.ok === false || parsed.success === false) continue;
      const cleanBase = candidate.variant === '/' || candidate.variant === '.' ? '' : candidate.variant;
      return parseMuseWorkspaceEntries(parsed, cleanBase, 'workspace');
    }
    if (![400, 403, 404, 405, 422, 501].includes(res.status)) break;
  }
  throw new Error(t('读取工作区文件失败（HTTP {0}）。', { '0': `${lastStatus || 0}${lastSnippet ? ` · ${lastSnippet}` : ''}` }));
}

export function isMuseHtmlWebApp(file: Pick<MuseWorkspaceFile, 'name' | 'path' | 'isDir' | 'kind' | 'mimeType'>): boolean {
  if (file.isDir || file.kind === 'image') return false;
  const rawName = String(file.name || '').split(/[?#]/)[0].trim().toLowerCase();
  const rawPath = String(file.path || '').split(/[?#]/)[0].trim().toLowerCase();
  const target = rawName || rawPath;
  const isHtmlExt = /\.(html?)$/i.test(target) || /\.(html?)$/i.test(rawPath);
  const nonWebExt = /\.(mp3|wav|m4a|aac|ogg|flac|wma|opus|mp4|mov|m4v|webm|avi|mkv|png|jpe?g|gif|webp|heic|heif|bmp|tiff?|ico|svg|pdf|docx?|xlsx?|pptx?|zip|rar|7z|tar|gz|txt|json|csv|md|markdown|xml|yaml|yml|js|mjs|cjs|ts|tsx|jsx|css|py|sh|log|sql|db|sqlite|bin)$/i;
  if (nonWebExt.test(rawName) || nonWebExt.test(rawPath)) return false;
  if (isHtmlExt) return true;
  const mime = String(file.mimeType || '').split(';')[0].trim().toLowerCase();
  return mime === 'text/html' || mime === 'application/xhtml+xml';
}

export async function listMuseWebArtifacts(
  accountId: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<MuseWorkspaceFile[]> {
  const routes: Array<{ path: string; method: 'GET' | 'POST'; body: string | null }> = [
    { path: '/api/artifacts', method: 'GET', body: null },
    { path: '/fs/library', method: 'POST', body: JSON.stringify({ preset: 'artifacts', limit: 60, offset: 0 }) },
  ];
  const results = await Promise.allSettled(
    routes.map(r => gatewayRequest(accountId, r.path, r.method, r.body)),
  );
  const merged = new Map<string, MuseWorkspaceFile>();
  for (const res of results) {
    if (res.status !== 'fulfilled' || res.value.status < 200 || res.value.status >= 300) continue;
    for (const item of parseMuseWorkspaceEntries(res.value.body, 'workspace/artifacts', 'artifact')) {
      if (!isMuseHtmlWebApp(item)) continue;
      const key = item.path.toLowerCase();
      if (!merged.has(key)) merged.set(key, { ...item, source: 'artifact' });
    }
  }
  return Array.from(merged.values()).sort((a, b) => (b.modifiedAtMs || 0) - (a.modifiedAtMs || 0));
}

function encodeFsRawPath(rawPath: string): string | null {
  const clean = String(rawPath || '').trim().split(/[?#]/, 1)[0].replace(/^\/+/, '');
  if (!clean || clean.split('/').some(seg => !seg || seg === '.' || seg === '..')) return null;
  const encoded = clean.split('/').map(seg => encodeURIComponent(seg)).join('/');
  return encoded ? `/fs/raw/${encoded}` : null;
}

export function normalizeMuseMediaPathForNoise(rawUrl: string): string | null {
  let working = String(rawUrl || '').trim();
  if (!working || /^icon:/i.test(working)) return null;
  if (/^sandbox:\/\//i.test(working)) {
    working = working.slice('sandbox://'.length);
    if (!working.startsWith('/')) working = `/${working}`;
  }
  if (/^https?:\/\//i.test(working)) {
    try {
      const u = new URL(working);
      const ideaMediaIdx = u.pathname.toLowerCase().indexOf('/idea-cards/media/');
      if (ideaMediaIdx !== -1) {
        const suffix = u.pathname.slice(ideaMediaIdx);
        return `/api${suffix}${u.search || ''}`;
      }
      const host = u.hostname.toLowerCase();
      if (host === 'muse.ai' || host.endsWith('.muse.ai') || host.endsWith('.metaaivm.com')) {
        if (u.pathname.startsWith('/api/session/fileserver-read')) {
          const qp = u.searchParams.get('path') || '';
          return encodeFsRawPath(qp);
        }
        if (/^\/(?:fs\/raw|media\/raw|api\/|artifacts\/|spaces\/cvm\/|peer-spaces\/|feed\/|idea-cards\/|podcasts\/)/i.test(u.pathname)) {
          return `${u.pathname}${u.search || ''}`;
        }
      }
      return null;
    } catch {
      return null;
    }
  }
  if (working.startsWith('/api/session/fileserver-read')) {
    try {
      const u = new URL(`https://muse.ai${working}`);
      const qp = u.searchParams.get('path') || '';
      return encodeFsRawPath(qp);
    } catch {
      return null;
    }
  }
  if (working.includes('..')) return null;
  if (/^\/(?:fs\/raw|fs\/thumbnail|media\/raw|api\/|artifacts\/|spaces\/cvm\/|peer-spaces\/|feed\/)/i.test(working)) {
    return working;
  }
  if (/^\/?(?:workspace|home|Users)\//i.test(working) || /^\/\./.test(working)) {
    return encodeFsRawPath(working);
  }
  if (working.startsWith('/') && !working.startsWith('//')) {
    const fsCandidate = encodeFsRawPath(working);
    return fsCandidate || working;
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(working)) return null;
  return encodeFsRawPath(working);
}

export function isRenderableMuseImageUrl(raw: unknown): raw is string {
  const s = String(raw || '').trim();
  if (!s) return false;
  if (/^icon:/i.test(s)) return false;
  if (s.includes('..')) return false;
  if (/^(https?:\/\/|data:image\/)/i.test(s)) return true;
  if (/^sandbox:\/\//i.test(s)) return s.length > 'sandbox://'.length;
  if (/^\/(?!\/)[^\s]+$/.test(s)) return true;
  if (/^[^\s]+\.(?:png|jpe?g|webp|gif|svg|avif)(\?[^\s]*)?$/i.test(s)) return true;
  if (/^(?:workspace|spaces)\/[^\s]+$/i.test(s)) return true;
  return false;
}

export function parseMuseSpaceSummaries(raw: unknown): MuseSpaceSummary[] {
  return unwrapMuseCollection(raw, ['spaces', 'saved_spaces', 'peer_spaces', 'items', 'results']).flatMap((row, idx) => {
    const slug = String(row.slug || '').trim() || undefined;
    const rawUrl = String(
      row.share_url || row.view_url || row.source_url || row.url || row.web_url || row.preview_url || '',
    ).trim() || undefined;
    const connFromUrl = parseConnectionSpaceUrl(rawUrl);
    const spaceId = String(row.space_id || row.spaceId || connFromUrl.spaceId || '').trim() || undefined;
    const hostMuse = String(
      row.host_muse || row.hostMuse || row.owner_muse || row.owner_muse_id || row.host_muse_id || connFromUrl.hostMuse || '',
    ).trim() || undefined;
    const name = String(row.name || row.title || row.space_name || slug || spaceId || '').trim();
    if (!name && !slug && !spaceId) return [];
    const sid = String(row.session_id || row.sessionId || row.thread_id || '').trim() || undefined;
    const desc = String(row.description || row.summary || '').trim() || undefined;
    const rawIdx = String(row.index_path || row.entry_path || row.html_path || row.path || '').trim() || undefined;
    const previewObj = row.preview_image && typeof row.preview_image === 'object' ? row.preview_image as Record<string, any> : null;
    const previewImageUrl = [
      previewObj?.preview_card_url,
      previewObj?.thumbnail_url,
      row.preview_card_url,
      row.thumbnail_url,
    ].find(isRenderableMuseImageUrl)?.trim();
    const iconUrl = [
      previewObj?.icon_url,
      row.icon_url,
      row.image_url,
      row.imageUrl,
    ].find(isRenderableMuseImageUrl)?.trim();
    const imageUrl = previewImageUrl || iconUrl;
    const constructionStatus = String(row.construction_status || row.build_status || row.status || '').trim() || undefined;
    const shortcode = String(row.shortcode || '').trim() || undefined;
    const isShared = Boolean(row.is_shared || row.is_saved_foreign_share || hostMuse);
    const runtime = typeof row.runtime === 'string' && row.runtime.trim() ? row.runtime.trim() : undefined;
    const hasServerActions = typeof row.has_server_actions === 'boolean'
      ? row.has_server_actions
      : (typeof row.hasServerActions === 'boolean' ? row.hasServerActions : undefined);
    const updatedAtMs = museEpochMs(row.updated_at_ms ?? row.accessed_at_ms ?? row.updated_at ?? row.created_at_ms) || undefined;
    return [{
      id: String(row.id || spaceId || slug || idx),
      name: name || slug || 'Space',
      ...(slug ? { slug } : spaceId ? { slug: spaceId } : {}),
      ...(spaceId ? { spaceId } : {}),
      ...(hostMuse ? { hostMuse } : {}),
      ...(sid ? { sessionId: sid } : {}),
      ...(desc ? { description: desc } : {}),
      ...(rawUrl && /^https?:\/\//i.test(rawUrl) ? { url: rawUrl } : {}),
      ...(rawIdx ? { indexPath: rawIdx } : {}),
      ...(imageUrl ? { imageUrl } : {}),
      ...(previewImageUrl ? { previewImageUrl } : {}),
      ...(iconUrl ? { iconUrl } : {}),
      ...(constructionStatus ? { constructionStatus } : {}),
      ...(isShared ? { isShared } : {}),
      ...(runtime ? { runtime } : {}),
      ...(typeof hasServerActions === 'boolean' ? { hasServerActions } : {}),
      ...(shortcode ? { shortcode } : {}),
      ...(updatedAtMs ? { updatedAtMs } : {}),
    }];
  });
}

const spacesMetaIndex = new Map<string, MuseSpaceSummary[]>();
const spacesMetaFetchInFlight = new Map<string, Promise<MuseSpaceSummary[]>>();

export function registerMuseSpacesMeta(accountId: string, spaces: MuseSpaceSummary[]) {
  if (!accountId || !Array.isArray(spaces)) return;
  spacesMetaIndex.set(accountId, spaces);
}

export function lookupMuseSpaceMeta(
  accountId: string,
  opts: { slug?: string; spaceId?: string; title?: string },
): MuseSpaceSummary | null {
  const rows = spacesMetaIndex.get(accountId);
  if (!rows || rows.length === 0) return null;
  const slug = String(opts.slug || '').trim().toLowerCase();
  const spaceId = String(opts.spaceId || '').trim().toLowerCase();
  const title = String(opts.title || '').trim().toLowerCase();
  return (
    (slug ? rows.find(r => (r.slug || '').toLowerCase() === slug) : undefined)
    || (spaceId ? rows.find(r => (r.spaceId || '').toLowerCase() === spaceId || (r.id || '').toLowerCase() === spaceId) : undefined)
    || (title ? rows.find(r => (r.name || '').trim().toLowerCase() === title) : undefined)
    || null
  );
}

export async function ensureMuseSpacesMeta(
  accountId: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<MuseSpaceSummary[]> {
  if (!accountId) return [];
  const cached = spacesMetaIndex.get(accountId);
  if (cached) return cached;
  const pending = spacesMetaFetchInFlight.get(accountId);
  if (pending) return pending;
  const task = listMuseSpaces(accountId, gatewayRequest)
    .catch(() => [] as MuseSpaceSummary[])
    .finally(() => { spacesMetaFetchInFlight.delete(accountId); });
  spacesMetaFetchInFlight.set(accountId, task);
  return task;
}

export async function listMuseSpaces(
  accountId: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<MuseSpaceSummary[]> {
  // Official Muse spaces.list RPC is `GET /spaces/v2?include_constructing=true` on service "daemon"
  // (includes own spaces and saved foreign shared spaces; `/api/hatch/saved-spaces` is DELETE-only).
  const raw = await queryMuseFirstOk(
    accountId,
    [
      { service: 'daemon', path: '/spaces/v2?include_constructing=true', method: 'GET', body: null },
      { service: 'daemon', path: '/spaces/v2', method: 'GET', body: null },
      { service: 'daemon', path: '/spaces', method: 'GET', body: null },
      { service: 'daemon', path: '/api/spaces', method: 'GET', body: null },
      { service: 'daemon', path: '/spaces/list', method: 'POST', body: '{}' },
    ],
    gatewayRequest,
  );
  if (!raw) return [];
  const merged = new Map<string, MuseSpaceSummary>();
  for (const sp of parseMuseSpaceSummaries(raw)) {
    const key = (sp.slug || sp.spaceId || sp.id || sp.name).toLowerCase();
    if (!merged.has(key)) merged.set(key, sp);
  }
  const result = Array.from(merged.values()).sort((a, b) => (b.updatedAtMs || 0) - (a.updatedAtMs || 0));
  registerMuseSpacesMeta(accountId, result);
  return result;
}

function sniffImageMimeFromBase64(b64: string, fallbackMime?: string): string {
  const head = String(b64 || '').slice(0, 32);
  if (head.startsWith('iVBOR')) return 'image/png';
  if (head.startsWith('/9j/')) return 'image/jpeg';
  if (head.startsWith('UklGR')) return 'image/webp';
  if (head.startsWith('R0lGOD')) return 'image/gif';
  if (head.startsWith('PHN2Z') || head.startsWith('PD94b')) return 'image/svg+xml';
  if (fallbackMime && /^image\//i.test(fallbackMime)) return fallbackMime;
  return 'image/png';
}

function looksLikeHtmlDocument(text: string): boolean {
  const s = String(text || '').trim();
  if (s.length < 24) return false;
  return /<!doctype\s+html|<html[\s>]|<head[\s>]|<body[\s>]|<div[\s>]|<script[\s>]|<style[\s>]/i.test(s);
}

export function isCvmWrappedSpaceHtml(html: string): boolean {
  const s = String(html || '');
  return /data-hatch-cvm-bundle|cvm-bootstrap:install-bundle|cvm-inner:document-ready|cvm-bridge:init-port/i.test(s);
}

export function isSelfContainedStaticSpaceHtml(html: string): boolean {
  const s = String(html || '').trim();
  if (!looksLikeHtmlDocument(s)) return false;
  if (isCvmWrappedSpaceHtml(s)) return false;
  if (/\/_next\/static\/|\/api\/hatch\/cvm-frame|__next_f/i.test(s)) return false;
  // Reject Spaces requiring Muse's host iframe bridge, server actions, or relative ESM imports.
  if (/(?:window\.parent|parent)\.postMessage\s*\(|\/_actions\/|__HATCH__|hatch-cvm|cvm-bridge|data-hatch-space|\bnew\s+MessageChannel\s*\(/i.test(s)) {
    return false;
  }
  if (/\b(?:import|export)\b[^;\n]*?['"](?:\.\.?\/|\/)/i.test(s) || /\bimport\s*\(\s*['"](?:\.\.?\/|\/)/i.test(s)) {
    return false;
  }
  if (/<(?:iframe|embed)\b[^>]*\bsrc\s*=\s*(?:"(?:\.\.?\/|\/)|'(?:\.\.?\/|\/))/i.test(s)) {
    return false;
  }
  const isExternalOrData = (u: string) => /^(?:https?:\/\/|\/\/|data:|blob:)/i.test(u.trim());
  const scriptSrcRe = /<script\b[^>]*\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/gi;
  let m: RegExpExecArray | null;
  while ((m = scriptSrcRe.exec(s)) !== null) {
    const src = (m[1] || m[2] || m[3] || '').trim();
    if (src && !isExternalOrData(src)) return false;
  }
  const linkTagRe = /<link\b[^>]*>/gi;
  while ((m = linkTagRe.exec(s)) !== null) {
    const tag = m[0];
    if (!/\brel\s*=\s*(?:"[^"]*(?:stylesheet|modulepreload)[^"]*"|'[^']*(?:stylesheet|modulepreload)[^']*')/i.test(tag)) {
      continue;
    }
    const hrefMatch = /\bhref\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i.exec(tag);
    const href = (hrefMatch?.[1] || hrefMatch?.[2] || hrefMatch?.[3] || '').trim();
    if (href && !isExternalOrData(href)) return false;
  }
  return true;
}

const STATIC_SPACE_CACHE_MAX = 16;
const STATIC_SPACE_CACHE_TTL_MS = 10 * 60 * 1000;
const staticSpaceHtmlCache = new Map<string, { html: string; source: string; cachedAt: number }>();

function staticSpaceCacheKey(accountId: string, slug: string): string {
  return `${accountId.trim()}::${slug.trim().toLowerCase()}`;
}

export function getCachedMuseStaticSpaceHtml(accountId: string, slug: string): { html: string; source: string } | null {
  if (!accountId || !slug) return null;
  const key = staticSpaceCacheKey(accountId, slug);
  const entry = staticSpaceHtmlCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.cachedAt > STATIC_SPACE_CACHE_TTL_MS) {
    staticSpaceHtmlCache.delete(key);
    return null;
  }
  // Refresh LRU order
  staticSpaceHtmlCache.delete(key);
  staticSpaceHtmlCache.set(key, entry);
  return { html: entry.html, source: entry.source };
}

export function clearCachedMuseStaticSpaceHtml(accountId: string, slug?: string): void {
  if (!accountId) return;
  if (slug) {
    staticSpaceHtmlCache.delete(staticSpaceCacheKey(accountId, slug));
    return;
  }
  const prefix = `${accountId.trim()}::`;
  for (const key of Array.from(staticSpaceHtmlCache.keys())) {
    if (key.startsWith(prefix)) staticSpaceHtmlCache.delete(key);
  }
}

function storeStaticSpaceHtmlCache(accountId: string, slug: string, html: string, source: string) {
  const key = staticSpaceCacheKey(accountId, slug);
  staticSpaceHtmlCache.delete(key);
  staticSpaceHtmlCache.set(key, { html, source, cachedAt: Date.now() });
  while (staticSpaceHtmlCache.size > STATIC_SPACE_CACHE_MAX) {
    const oldest = staticSpaceHtmlCache.keys().next().value;
    if (!oldest) break;
    staticSpaceHtmlCache.delete(oldest);
  }
}

export async function fetchMuseStaticSpaceFast(
  accountId: string,
  slug: string,
  opts: {
    forceRefresh?: boolean;
    timeoutMs?: number;
    gatewayRequest?: MuseModule['gatewayRequest'];
    binaryFn?: MuseModule['gatewayBinaryBase64'];
  } = {},
): Promise<{ html: string; source: string; cached: boolean } | null> {
  const cleanAccount = String(accountId || '').trim();
  const cleanSlug = String(slug || '').trim();
  if (!cleanAccount || !cleanSlug) return null;
  if (!opts.forceRefresh) {
    const hit = getCachedMuseStaticSpaceHtml(cleanAccount, cleanSlug);
    if (hit) return { ...hit, cached: true };
  }

  const gatewayRequest = opts.gatewayRequest ?? museNative.gatewayRequest;
  const effectiveBinary = opts.binaryFn
    ?? (gatewayRequest === museNative.gatewayRequest ? museNative.gatewayBinaryBase64 : undefined);
  const encSlug = encodeURIComponent(cleanSlug);
  const fastPaths = [
    `/fs/raw/workspace/ts-spaces/${encSlug}/.space-build/index.html`,
    `/fs/raw/workspace/ts-spaces/${encSlug}/index.html`,
  ];
  const timeoutMs = Math.max(800, Math.min(8000, opts.timeoutMs ?? 2800));

  const work = (async (): Promise<{ html: string; source: string; cached: boolean } | null> => {
    for (const p of fastPaths) {
      try {
        let candidateHtml = '';
        let triedBinary = false;
        if (typeof effectiveBinary === 'function') {
          triedBinary = true;
          const binRes = await effectiveBinary(cleanAccount, p, 'GET', null, 'daemon');
          if (binRes && binRes.status >= 200 && binRes.status < 300 && binRes.dataBase64) {
            candidateHtml = decodeBase64ToUtf8(binRes.dataBase64);
          } else if (binRes && binRes.status !== 501) {
            continue;
          }
        }
        if (!candidateHtml && !triedBinary) {
          const res = await museServiceGatewayRequest(cleanAccount, 'daemon', p, 'GET', null, gatewayRequest);
          if (res.status >= 200 && res.status < 300) {
            candidateHtml = res.body;
          }
        }
        if (candidateHtml && isSelfContainedStaticSpaceHtml(candidateHtml)) {
          storeStaticSpaceHtmlCache(cleanAccount, cleanSlug, candidateHtml, p);
          return { html: candidateHtml, source: p, cached: false };
        }
        // If the build output exists on disk but is CVM-wrapped or multi-file bundled, stop probing immediately.
        if (candidateHtml && looksLikeHtmlDocument(candidateHtml)) {
          return null;
        }
      } catch {
        // Fall back to live WebView cleanly.
      }
    }
    return null;
  })();

  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeoutPromise = new Promise<null>(resolve => {
    timer = setTimeout(() => resolve(null), timeoutMs);
  });
  try {
    return await Promise.race([work, timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Fetch renderable HTML for a Muse Space:
 * - Own spaces: prefer CLEAN standalone HTML first (no `/api/hatch/cvm-frame` CSP nonce/MessageChannel wrapper!):
 *   1. `/fs/raw/workspace/ts-spaces/{slug}/.space-build/index.html`
 *   2. `/fs/raw/workspace/ts-spaces/{slug}/index.html`
 *   3. `workspace/ts-spaces/{slug}/index.html` (via `readMuseWorkspaceFile`)
 *   4. `/spaces/{slug}/export.html`
 *   5. `workspace/spaces/{slug}/index.html`
 *   6. `/spaces/cvm/{slug}/` (fallback; only returned last if wrapped with `data-hatch-cvm-bundle`)
 * - Peer shared spaces: `GET /peer-spaces/by-id/{host_muse}/{space_id}/export.html` -> `GET /peer-spaces/{host_muse}/{slug}/`
 */
function parseConnectionSpaceUrl(rawUrl?: string): { hostMuse?: string; spaceId?: string } {
  const s = String(rawUrl || '').trim();
  if (!s) return {};
  const m = /(?:^|\/)connection-space\/([^/?#]+)\/([^/?#]+)/i.exec(s);
  if (!m) return {};
  try {
    return { hostMuse: decodeURIComponent(m[1]), spaceId: decodeURIComponent(m[2]) };
  } catch {
    return { hostMuse: m[1], spaceId: m[2] };
  }
}

export async function fetchMuseSpaceHtml(
  accountId: string,
  opts: { slug?: string; hostMuse?: string; spaceId?: string; indexPath?: string; url?: string },
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
  binaryFn?: MuseModule['gatewayBinaryBase64'],
): Promise<{ html: string; source: string } | null> {
  if (!accountId) return null;
  const conn = parseConnectionSpaceUrl(opts.url);
  const slug = String(opts.slug || '').trim();
  const hostMuse = String(opts.hostMuse || conn.hostMuse || '').trim();
  const spaceId = String(opts.spaceId || conn.spaceId || '').trim();
  const indexPath = String(opts.indexPath || '').trim();
  const encSlug = slug ? encodeURIComponent(slug) : '';

  const daemonPaths: string[] = [];
  if (hostMuse && spaceId) {
    daemonPaths.push(`/peer-spaces/by-id/${encodeURIComponent(hostMuse)}/${encodeURIComponent(spaceId)}/_bundle`);
    daemonPaths.push(`/peer-spaces/by-id/${encodeURIComponent(hostMuse)}/${encodeURIComponent(spaceId)}/export.html`);
  }
  if (hostMuse && slug) {
    daemonPaths.push(`/peer-spaces/${encodeURIComponent(hostMuse)}/${encSlug}/`);
  }
  if (!hostMuse && slug) {
    daemonPaths.push(`/fs/raw/workspace/ts-spaces/${encSlug}/.space-build/index.html`);
    daemonPaths.push(`/fs/raw/workspace/ts-spaces/${encSlug}/index.html`);
    daemonPaths.push(`/spaces/${encSlug}/export.html`);
    daemonPaths.push(`/spaces/cvm/${encSlug}/`);
  }

  const effectiveBinary = binaryFn ?? (gatewayRequest === museNative.gatewayRequest ? museNative.gatewayBinaryBase64 : undefined);
  let cvmFallback: { html: string; source: string } | null = null;

  for (const p of daemonPaths) {
    try {
      let candidateHtml = '';
      let triedBinary = false;
      if (typeof effectiveBinary === 'function') {
        triedBinary = true;
        const binRes = await effectiveBinary(accountId, p, 'GET', null, 'daemon');
        if (binRes && binRes.status >= 200 && binRes.status < 300 && binRes.dataBase64) {
          const decoded = decodeBase64ToUtf8(binRes.dataBase64);
          if (looksLikeHtmlDocument(decoded)) {
            candidateHtml = decoded;
          }
        } else if (binRes && binRes.status !== 501) {
          continue;
        }
      }
      if (!candidateHtml && !triedBinary) {
        const res = await museServiceGatewayRequest(accountId, 'daemon', p, 'GET', null, gatewayRequest);
        if (res.status >= 200 && res.status < 300 && looksLikeHtmlDocument(res.body)) {
          candidateHtml = res.body;
        }
      }
      if (candidateHtml) {
        if (!isCvmWrappedSpaceHtml(candidateHtml)) {
          return { html: candidateHtml, source: p };
        }
        if (!cvmFallback) {
          cvmFallback = { html: candidateHtml, source: p };
        }
      }
    } catch {
      // Try next space render endpoint.
    }
  }

  const fileCandidates = [
    ...(indexPath && /\.html?$/i.test(indexPath) ? [indexPath] : []),
    ...(slug ? [
      `workspace/ts-spaces/${slug}/.space-build/index.html`,
      `workspace/ts-spaces/${slug}/index.html`,
      `workspace/spaces/${slug}/index.html`,
    ] : []),
  ];
  for (const fp of fileCandidates) {
    try {
      const file = await readMuseWorkspaceFile(accountId, fp, gatewayRequest);
      if (file.text && looksLikeHtmlDocument(file.text)) {
        if (!isCvmWrappedSpaceHtml(file.text)) {
          return { html: file.text, source: fp };
        }
        if (!cvmFallback) {
          cvmFallback = { html: file.text, source: fp };
        }
      }
    } catch {
      // Ignore missing index.html file.
    }
  }
  return cvmFallback;
}

/**
 * Resolve the best renderable image URI for a Muse Space card (cover preview or icon),
 * trying the explicit URL first and falling back to the live VM `ts-spaces` / `space-versions` paths.
 */
export async function fetchMuseSpaceMediaUri(
  accountId: string,
  opts: { rawUrl?: string; slug?: string; hostMuse?: string; spaceId?: string; title?: string; url?: string; kind: 'cover' | 'icon' },
  binaryFn: MuseModule['gatewayBinaryBase64'] = museNative.gatewayBinaryBase64,
): Promise<string | null> {
  if (!accountId) return null;
  const conn = parseConnectionSpaceUrl(opts.url);
  const meta = lookupMuseSpaceMeta(accountId, {
    slug: opts.slug,
    spaceId: opts.spaceId || conn.spaceId,
    title: opts.title,
  });
  const slug = String(opts.slug || meta?.slug || '').trim();
  const hostMuse = String(opts.hostMuse || conn.hostMuse || '').trim();
  const spaceId = String(opts.spaceId || conn.spaceId || meta?.spaceId || '').trim();
  const encSlug = slug && !slug.includes('..') ? encodeURIComponent(slug) : '';
  const encHost = hostMuse && !hostMuse.includes('..') ? encodeURIComponent(hostMuse) : '';
  const encSpaceId = spaceId && !spaceId.includes('..') ? encodeURIComponent(spaceId) : '';
  const candidates: string[] = [];
  if (opts.rawUrl && isRenderableMuseImageUrl(opts.rawUrl)) {
    candidates.push(opts.rawUrl.trim());
  }
  if (meta) {
    const metaUrl = opts.kind === 'icon'
      ? (meta.iconUrl || meta.imageUrl)
      : (meta.previewImageUrl || meta.imageUrl);
    if (metaUrl && isRenderableMuseImageUrl(metaUrl)) {
      candidates.push(metaUrl.trim());
    }
  }
  if (encHost && encSpaceId) {
    if (opts.kind === 'icon') {
      candidates.push(
        `/peer-spaces/by-id/${encHost}/${encSpaceId}/icon.webp`,
        `/peer-spaces/by-id/${encHost}/${encSpaceId}/_bundle/icon.webp`,
        `/peer-spaces/by-id/${encHost}/${encSpaceId}/_bundle/assets/icon.webp`,
        `/peer-spaces/by-id/${encHost}/${encSpaceId}/icon.png`,
      );
    } else {
      candidates.push(
        `/peer-spaces/by-id/${encHost}/${encSpaceId}/preview.png`,
        `/peer-spaces/by-id/${encHost}/${encSpaceId}/_bundle/preview.png`,
        `/peer-spaces/by-id/${encHost}/${encSpaceId}/thumbnail.webp`,
      );
    }
  }
  if (encSlug) {
    if (opts.kind === 'icon') {
      candidates.push(
        `/fs/raw/workspace/ts-spaces/${encSlug}/icon.webp`,
        `/fs/raw/workspace/ts-spaces/${encSlug}/icon.png`,
        `/fs/raw/workspace/ts-spaces/${encSlug}/assets/icon.webp`,
      );
    } else {
      candidates.push(
        `/fs/raw/workspace/space-versions/${encSlug}/v1/preview.png`,
        `/fs/raw/workspace/ts-spaces/${encSlug}/preview.png`,
        `/fs/raw/workspace/ts-spaces/${encSlug}/preview.webp`,
      );
    }
  }
  const seen = new Set<string>();
  const preferThumbnail = opts.kind === 'cover';
  for (const cand of candidates) {
    if (!cand || seen.has(cand)) continue;
    seen.add(cand);
    const resolved = await fetchMuseFeedMediaUri(accountId, cand, binaryFn, { preferThumbnail });
    if (resolved) return resolved;
  }
  return null;
}

/**
 * Proxy a sub-request from a running Muse CVM Space WebView over Noise daemon transport
 * (`spaces.cvm.get` / `spaces.cvm.post` or `peerSpaces.asset` / `peerSpaces.post`).
 */
export async function fetchMuseSpaceSubresource(
  accountId: string,
  target: { slug?: string; hostMuse?: string; spaceId?: string },
  subpath: string,
  method = 'GET',
  body?: string | null,
): Promise<{ status: number; dataBase64: string; mimeType: string; text?: string }> {
  const cleanSub = String(subpath || '').replace(/^\/+/, '');
  if (!accountId || !cleanSub || cleanSub.includes('..')) {
    return { status: 400, dataBase64: '', mimeType: 'text/plain', text: '' };
  }
  const upper = String(method || 'GET').toUpperCase();
  const slug = String(target.slug || '').trim();
  const hostMuse = String(target.hostMuse || '').trim();
  const spaceId = String(target.spaceId || '').trim();
  const candidates: string[] = [];
  if (hostMuse && upper !== 'GET' && spaceId) {
    candidates.push(`/peer-spaces/by-id/${encodeURIComponent(hostMuse)}/${encodeURIComponent(spaceId)}/${cleanSub}`);
  } else if (hostMuse && upper === 'GET' && spaceId) {
    candidates.push(`/peer-spaces/by-id/${encodeURIComponent(hostMuse)}/${encodeURIComponent(spaceId)}/_bundle/${cleanSub}`);
    candidates.push(`/peer-spaces/by-id/${encodeURIComponent(hostMuse)}/${encodeURIComponent(spaceId)}/${cleanSub}`);
  } else if (hostMuse && slug) {
    candidates.push(`/peer-spaces/${encodeURIComponent(hostMuse)}/${encodeURIComponent(slug)}/${cleanSub}`);
  } else if (slug) {
    const encSlug = encodeURIComponent(slug);
    const encSub = cleanSub.split('/').map(s => encodeURIComponent(s)).join('/');
    if (upper === 'GET') {
      candidates.push(
        `/fs/raw/workspace/ts-spaces/${encSlug}/.space-build/${encSub}`,
        `/fs/raw/workspace/ts-spaces/${encSlug}/${encSub}`,
      );
    }
    candidates.push(`/spaces/cvm/${encSlug}/${cleanSub}`);
  } else {
    return { status: 404, dataBase64: '', mimeType: 'text/plain', text: '' };
  }
  let lastRes: { status: number; dataBase64: string; mimeType: string; text?: string } = { status: 404, dataBase64: '', mimeType: 'text/plain', text: '' };
  for (const reqPath of candidates) {
    if (typeof museNative.gatewayBinaryBase64 === 'function') {
      const res = await museNative.gatewayBinaryBase64(accountId, reqPath, upper, body ?? null, 'daemon');
      if (res && res.status >= 200 && res.status < 300) {
        const mime = res.mimeType || 'application/octet-stream';
        const isText = /^(text\/|application\/(?:json|javascript|xml))/i.test(mime) || /\.(?:js|mjs|css|json|html?|txt|svg|xml)(\?|$)/i.test(cleanSub);
        return {
          status: res.status,
          dataBase64: res.dataBase64 || '',
          mimeType: mime,
          ...(isText && res.dataBase64 ? { text: decodeBase64ToUtf8(res.dataBase64) } : {}),
        };
      }
      if (res && res.status > 0 && res.status !== 501) {
        lastRes = { status: res.status, dataBase64: '', mimeType: res.mimeType || 'text/plain', text: '' };
        if (![400, 404, 405].includes(res.status)) return lastRes;
        continue;
      }
    }
    const txtRes = await museServiceGatewayRequest(accountId, 'daemon', reqPath, upper, body ?? null);
    lastRes = {
      status: txtRes.status,
      dataBase64: '',
      mimeType: cleanSub.endsWith('.json') ? 'application/json' : 'text/plain; charset=utf-8',
      text: txtRes.body || '',
    };
    if (txtRes.status >= 200 && txtRes.status < 300) return lastRes;
    if (![400, 404, 405].includes(txtRes.status)) return lastRes;
  }
  return lastRes;
}

export async function listMuseArtifacts(
  accountId: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<MuseWorkspaceFile[]> {
  const artifactRoutes: Array<{ path: string; method: 'GET' | 'POST'; body: string | null }> = [
    { path: '/api/artifacts', method: 'GET', body: null },
    { path: '/fs/library', method: 'POST', body: JSON.stringify({ preset: 'artifacts', limit: 60, offset: 0 }) },
    { path: '/fs/library', method: 'POST', body: JSON.stringify({ preset: 'media', limit: 40, offset: 0 }) },
    { path: '/artifacts', method: 'GET', body: null },
    { path: '/artifacts/list', method: 'POST', body: '{}' },
  ];
  const probeDirs = ['workspace/artifacts', 'workspace/outputs', 'workspace/user/files', 'workspace'];

  const [routeResults, dirResults] = await Promise.all([
    Promise.allSettled(artifactRoutes.map(r => gatewayRequest(accountId, r.path, r.method, r.body))),
    Promise.allSettled(probeDirs.map(dir => listMuseWorkspaceFiles(accountId, dir, gatewayRequest))),
  ]);

  const merged = new Map<string, MuseWorkspaceFile>();
  const add = (row: MuseWorkspaceFile) => {
    if (row.isDir) return;
    const key = row.path.toLowerCase();
    const prev = merged.get(key);
    if (!prev) {
      merged.set(key, { ...row, source: row.source || 'artifact' });
    } else if (row.kind === 'artifact' && prev.kind !== 'artifact') {
      merged.set(key, { ...prev, ...row, source: 'artifact' });
    }
  };

  for (const res of routeResults) {
    if (res.status !== 'fulfilled' || res.value.status < 200 || res.value.status >= 300) continue;
    for (const item of parseMuseWorkspaceEntries(res.value.body, 'workspace/artifacts', 'artifact')) {
      add(item);
    }
  }
  for (let i = 0; i < dirResults.length; i++) {
    const res = dirResults[i];
    if (res.status !== 'fulfilled') continue;
    const fromDedicatedDir = probeDirs[i] !== 'workspace';
    for (const item of res.value) {
      if (item.isDir) continue;
      if (fromDedicatedDir || item.kind === 'image' || item.kind === 'artifact') {
        add({ ...item, source: fromDedicatedDir ? 'artifact' : item.source });
      }
    }
  }

  return Array.from(merged.values()).sort((a, b) => {
    if ((b.modifiedAtMs || 0) !== (a.modifiedAtMs || 0)) return (b.modifiedAtMs || 0) - (a.modifiedAtMs || 0);
    return a.name.localeCompare(b.name);
  });
}

export async function readMuseWorkspaceFile(
  accountId: string,
  filePath: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<{ path: string; name: string; mimeType: string; text?: string; dataBase64?: string; sizeBytes?: number }> {
  const cleanPath = unwrapMuseWorkspaceFilePath(filePath);
  if (!cleanPath) throw new Error(t('文件路径为空。'));
  const relPath = cleanPath.replace(/^\/+/, '');
  const absPath = relPath ? `/${relPath}` : '';
  const workspaceAlt = relPath && !relPath.startsWith('workspace/') && !/^https?:\/\//i.test(cleanPath)
    ? `workspace/${relPath}`
    : '';
  const pathVariants = Array.from(
    new Set([relPath, workspaceAlt, absPath].filter(v => Boolean(v) && !/^https?:\/\//i.test(v))),
  );
  const FS_READ_CHUNK_BYTES = 1048576;
  const FS_READ_MAX_CHUNKS = 16;
  const FS_READ_MAX_BYTES = FS_READ_CHUNK_BYTES * FS_READ_MAX_CHUNKS;
  const candidates: Array<{ variant: string; path: string; method: 'GET' | 'POST'; body: string | null; chunked?: boolean; raw?: boolean }> = [];
  for (const variant of pathVariants) {
    const encoded = encodeURIComponent(variant);
    const rawPath = variant
      .replace(/^\/+/, '')
      .split('/')
      .filter(Boolean)
      .map(seg => encodeURIComponent(seg))
      .join('/');
    candidates.push(
      { variant, path: '/fs/read', method: 'POST', body: JSON.stringify({ path: variant, offset: 0, len: FS_READ_CHUNK_BYTES }), chunked: true },
      { variant, path: `/fs/read?path=${encoded}`, method: 'GET', body: null },
      { variant, path: '/api/fs/read', method: 'POST', body: JSON.stringify({ path: variant, offset: 0, len: FS_READ_CHUNK_BYTES }) },
      { variant, path: `/api/fs/read?path=${encoded}`, method: 'GET', body: null },
      ...(rawPath ? [{ variant, path: `/fs/raw/${rawPath}`, method: 'GET' as const, body: null, raw: true }] : []),
    );
  }
  let lastStatus = 0;
  let lastSnippet = '';
  for (const candidate of candidates) {
    const res = await gatewayRequest(accountId, candidate.path, candidate.method, candidate.body);
    lastStatus = res.status;
    lastSnippet = (res.body || '').replace(/\s+/g, ' ').trim().slice(0, 100);
    if (res.status < 200 || res.status >= 300) {
      if ([400, 403, 404, 405, 422, 501].includes(res.status)) continue;
      break;
    }
    const resolvedPath = candidate.variant;
    const name = resolvedPath.split('/').pop() || cleanPath;
    if (candidate.raw) {
      const mimeType = inferMuseAttachmentMime({ name, mimeType: '' });
      const isHtmlFile = /\.html?$/i.test(name);
      const bodyStr = typeof res.body === 'string' ? res.body : '';
      const looksHtmlError = !isHtmlFile && /^\s*(?:<!doctype\s+html|<html[\s>])/i.test(bodyStr);
      if (typeof res.body === 'string' && !looksHtmlError && looksTextReadable(name, mimeType)) {
        return {
          path: resolvedPath,
          name,
          mimeType,
          text: bodyStr,
          sizeBytes: bodyStr.length,
        };
      }
      continue;
    }
    const parsed = museJson(res.body);
    if (parsed.ok === false || parsed.success === false) continue;
    const isJsonPayload = parsed && typeof parsed === 'object' && Object.keys(parsed).length > 0;
    const root = (parsed.result && typeof parsed.result === 'object'
      ? parsed.result
      : parsed.data && typeof parsed.data === 'object'
        ? parsed.data
        : parsed) as Record<string, any>;
    const mimeType = String(root.mime_type || root.mimeType || inferMuseAttachmentMime({ name, mimeType: '' }));
    const encodingLower = String(root.encoding || '').trim().toLowerCase();

    if (typeof root.data_base64 === 'string') {
      const firstChunkB64 = root.data_base64;
      const firstBytes = base64ToUint8(firstChunkB64);
      const chunks: Uint8Array[] = [firstBytes];
      let totalBytes = firstBytes.byteLength;
      if (candidate.chunked && root.eof === false && firstBytes.byteLength > 0) {
        let eof = false;
        for (let chunkIdx = 1; chunkIdx < FS_READ_MAX_CHUNKS && !eof && totalBytes < FS_READ_MAX_BYTES; chunkIdx += 1) {
          const nextRes = await gatewayRequest(
            accountId,
            candidate.path,
            'POST',
            JSON.stringify({ path: candidate.variant, offset: totalBytes, len: FS_READ_CHUNK_BYTES }),
          );
          if (nextRes.status < 200 || nextRes.status >= 300) break;
          const nextParsed = museJson(nextRes.body);
          if (nextParsed.ok === false || nextParsed.success === false) break;
          const nextRoot = (nextParsed.result && typeof nextParsed.result === 'object'
            ? nextParsed.result
            : nextParsed.data && typeof nextParsed.data === 'object'
              ? nextParsed.data
              : nextParsed) as Record<string, any>;
          if (typeof nextRoot.data_base64 !== 'string') break;
          const nextBytes = base64ToUint8(nextRoot.data_base64);
          if (nextBytes.byteLength === 0) break;
          chunks.push(nextBytes);
          totalBytes += nextBytes.byteLength;
          eof = nextRoot.eof !== false;
        }
      }
      let combinedBytes: Uint8Array;
      if (chunks.length === 1) {
        combinedBytes = firstBytes;
      } else {
        combinedBytes = new Uint8Array(totalBytes);
        let cursor = 0;
        for (const chunk of chunks) {
          combinedBytes.set(chunk, cursor);
          cursor += chunk.byteLength;
        }
      }
      const dataBase64 = chunks.length === 1 ? firstChunkB64 : uint8ToBase64(combinedBytes);
      const text = looksTextReadable(name, mimeType) ? decodeUtf8Bytes(combinedBytes) : undefined;
      const sizeVal = Number(root.size_bytes ?? root.sizeBytes ?? root.size ?? totalBytes);
      return {
        path: resolvedPath,
        name,
        mimeType,
        ...(text !== undefined ? { text } : {}),
        dataBase64,
        ...(Number.isFinite(sizeVal) && sizeVal >= 0 ? { sizeBytes: chunks.length > 1 ? totalBytes : sizeVal } : {}),
      };
    }

    const rawContent = typeof root.content === 'string'
      ? root.content
      : typeof root.body === 'string'
        ? root.body
        : undefined;
    const dataBase64 = typeof root.base64 === 'string'
      ? root.base64
      : (encodingLower === 'base64' && rawContent !== undefined ? rawContent : undefined);
    let text = typeof root.text === 'string'
      ? root.text
      : (encodingLower !== 'base64' && rawContent !== undefined ? rawContent : undefined);
    if (text === undefined && !isJsonPayload && typeof res.body === 'string') {
      text = res.body;
    }
    const rawBytes = dataBase64 ? base64ToUint8(dataBase64) : undefined;
    if (text === undefined && rawBytes && looksTextReadable(name, mimeType)) {
      text = decodeUtf8Bytes(rawBytes);
    }
    if (text === undefined && dataBase64 === undefined) continue;
    const sizeVal = Number(root.size_bytes ?? root.sizeBytes ?? root.size ?? rawBytes?.byteLength ?? (text ? text.length : 0));
    return {
      path: resolvedPath,
      name,
      mimeType,
      ...(text !== undefined ? { text } : {}),
      ...(dataBase64 !== undefined ? { dataBase64 } : {}),
      ...(Number.isFinite(sizeVal) && sizeVal > 0 ? { sizeBytes: sizeVal } : {}),
    };
  }
  throw new Error(t('读取文件内容失败（HTTP {0}）。', { '0': `${lastStatus || 0}${lastSnippet ? ` · ${lastSnippet}` : ''}` }));
}

function unwrapMuseObject(raw: unknown): Record<string, any> | null {
  let payload: unknown = typeof raw === 'string' ? museJson(raw) : raw;
  for (let depth = 0; depth < 3 && payload && typeof payload === 'object' && !Array.isArray(payload); depth++) {
    const obj = payload as Record<string, any>;
    if (obj.ok === false || obj.success === false) return null;
    if ('result' in obj && obj.result !== undefined && typeof obj.result === 'object') { payload = obj.result; continue; }
    if ('data' in obj && obj.data !== undefined && typeof obj.data === 'object' && !('name' in obj)) { payload = obj.data; continue; }
    break;
  }
  return payload && typeof payload === 'object' && !Array.isArray(payload) ? payload as Record<string, any> : null;
}

function unwrapMuseCollection(raw: unknown, keys: string[]): Record<string, any>[] {
  let payload: unknown = typeof raw === 'string' ? museJson(raw) : raw;
  for (let depth = 0; depth < 3 && payload && typeof payload === 'object' && !Array.isArray(payload); depth++) {
    const obj = payload as Record<string, any>;
    if (obj.ok === false || obj.success === false) return [];
    if ('result' in obj && obj.result !== undefined) { payload = obj.result; continue; }
    if ('data' in obj && obj.data !== undefined && !keys.some(k => Array.isArray(obj[k]))) { payload = obj.data; continue; }
    break;
  }
  if (Array.isArray(payload)) return payload.filter(item => item && typeof item === 'object') as Record<string, any>[];
  if (payload && typeof payload === 'object') {
    const obj = payload as Record<string, any>;
    for (const key of keys) {
      if (Array.isArray(obj[key])) return obj[key].filter((item: unknown) => item && typeof item === 'object') as Record<string, any>[];
    }
  }
  return [];
}

/** Parse Muse `/identity` payload into display identity metadata. */
export function parseMuseIdentity(raw: unknown): MuseIdentityInfo | null {
  const row = unwrapMuseObject(raw);
  if (!row) return null;
  const rawName = String(row.name || row.display_name || row.displayName || '').trim();
  const name = rawName && rawName !== 'Assistant' ? rawName : 'Muse';
  const emoji = String(row.emoji || '').trim() || undefined;
  const tagline = String(row.tagline || row.bio || row.description || row.persona || '').trim() || undefined;
  const avatar = row.avatar && typeof row.avatar === 'object' ? row.avatar as Record<string, any> : null;
  const accentColor = String(avatar?.chat_theme_color || row.accent_color || row.accentColor || '').trim() || undefined;
  const hasCustomAvatar = Boolean(
    avatar && (avatar.canonical_path || avatar.image_path || avatar.video_path || avatar.video_variants?.idle),
  );
  return { name, emoji, tagline, accentColor, hasCustomAvatar };
}

function extractMuseMediaVariantUrl(media: unknown, preferredRole = 'original'): string {
  if (typeof media === 'string') return media.trim();
  if (!media || typeof media !== 'object') return '';
  const obj = media as Record<string, any>;
  if (Array.isArray(obj.variants)) {
    for (const v of obj.variants) {
      if (v && typeof v === 'object' && String(v.role || '').trim() === preferredRole) {
        const u = String(v.url || '').trim();
        if (u) return u;
      }
    }
    for (const v of obj.variants) {
      if (v && typeof v === 'object') {
        const u = String(v.url || '').trim();
        if (u) return u;
      }
    }
  }
  return String(obj.color_url || obj.colorUrl || obj.url || obj.icon_url || obj.src || '').trim();
}

function parseMuseIdeaPackItems(raw: unknown): MuseIdeaPackItem[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const items = raw
    .filter((x: any) => x && typeof x === 'object')
    .map((x: any, i: number) => {
      const content = x.content && typeof x.content === 'object' ? x.content as Record<string, any> : {};
      const pres = x.presentation && typeof x.presentation === 'object' ? x.presentation as Record<string, any> : {};
      const kind = String(x.kind || x.type || '').trim();
      const desc = String(x.description || x.summary || content.summary || content.buildSummary || content.build_summary || '').trim();
      const rawPreview = extractMuseMediaVariantUrl(pres.previewImage ?? pres.preview_image ?? x.previewImage ?? x.preview_image, 'original');
      const previewImageUrl = rawPreview && isRenderableMuseImageUrl(rawPreview) ? rawPreview : undefined;
      return {
        id: String(x.id || x.item_id || x.itemId || `item-${i}`).trim(),
        title: String(x.title || content.title || x.name || x.label || '').trim(),
        ...(kind ? { kind } : {}),
        ...(typeof x.status === 'string' && x.status.trim() ? { status: x.status.trim() } : {}),
        ...(desc ? { description: desc } : {}),
        ...(previewImageUrl ? { previewImageUrl } : {}),
        ...(typeof x.selectable === 'boolean' ? { selectable: x.selectable } : {}),
        ...(typeof x.isSelected === 'boolean' ? { isSelected: x.isSelected } : {}),
      };
    })
    .filter(item => item.title.length > 0);
  return items.length > 0 ? items : undefined;
}

function mapMuseIdeaRow(row: Record<string, any>, idx: number, fallbackSection?: string): MuseIdeaCard | null {
  const content = row.content && typeof row.content === 'object' ? row.content as Record<string, any> : {};
  const pres = row.presentation && typeof row.presentation === 'object' ? row.presentation as Record<string, any> : {};
  const title = String(row.title || content.title || row.headline || row.label || row.name || '').trim();
  const prompt = String(row.prompt || row.instruction || row.starter_prompt || row.text || title).trim();
  if (!title && !prompt) return null;
  const summary = String(row.summary || content.summary || row.subtitle || row.description || '').trim() || undefined;
  let category = String(row.category_label || row.category || row.tag || row.kind || '').trim();
  if (!category && Array.isArray(pres.labels)) {
    const primaryLabel = pres.labels.find((l: any) => l && typeof l === 'object' && String(l.role || '').trim() === 'primary' && String(l.text || '').trim());
    const anyLabel = primaryLabel || pres.labels.find((l: any) => l && typeof l === 'object' && String(l.text || '').trim());
    if (anyLabel) category = String(anyLabel.text).trim();
  }
  if (!category && Array.isArray(pres.badges)) {
    const firstBadge = pres.badges.find((b: any) => (typeof b === 'string' && b.trim()) || (b && typeof b === 'object' && String(b.text || '').trim()));
    if (firstBadge) category = String(typeof firstBadge === 'string' ? firstBadge : firstBadge.text).trim();
  }
  const section = String(row.section || row.section_title || fallbackSection || '').trim() || undefined;
  const presIcon = extractMuseMediaVariantUrl(pres.icon, 'original');
  const rowIcon = extractMuseMediaVariantUrl(row.icon, 'original');
  const presPreview = extractMuseMediaVariantUrl(pres.previewImage ?? pres.preview_image ?? row.previewImage ?? row.preview_image, 'original');
  const rawColorIcon = String(
    presIcon || row.color_icon_url || row.colorIconUrl || rowIcon || '',
  ).trim();
  const rawMedia = String(rawColorIcon || row.icon_url || row.iconUrl || presPreview || row.image_url || row.imageUrl || '').trim();
  const colorIconHandle = String(row.color_icon_handle || row.colorIconHandle || '').trim();
  const mediaHandle = String(colorIconHandle || row.media_handle || row.mediaHandle || row.icon_handle || row.iconHandle || '').trim();
  const iconUrl = (rawMedia && isRenderableMuseImageUrl(rawMedia))
    ? rawMedia
    : (mediaHandle ? `/api/idea-cards/media/${encodeURIComponent(mediaHandle)}` : undefined);
  const rawPreviewCandidate = String(presPreview || row.image_url || row.imageUrl || '').trim();
  const previewImageUrl = rawPreviewCandidate && isRenderableMuseImageUrl(rawPreviewCandidate) ? rawPreviewCandidate : undefined;
  const hasColorIcon = Boolean(rawColorIcon || colorIconHandle || (iconUrl && /\/(?:api\/)?idea-cards\/media\//i.test(iconUrl)));
  const howItWorks = String(
    row.how_it_works || row.howItWorks || row.explanation || content.fitReason || content.fit_reason || content.buildSummary || content.build_summary || '',
  ).trim() || undefined;
  const packItems = parseMuseIdeaPackItems(row.pack_items || row.packItems || row.items || row.included_items);
  return {
    id: String(row.id || row.card_id || row.idea_card_id || row.idea_id || idx),
    title: title || prompt,
    prompt: prompt || title,
    ...(summary ? { summary } : {}),
    ...(category ? { category } : {}),
    ...(section ? { section } : {}),
    ...(iconUrl ? { iconUrl } : {}),
    ...(previewImageUrl ? { previewImageUrl } : {}),
    ...(hasColorIcon ? { hasColorIcon: true } : {}),
    ...(howItWorks ? { howItWorks } : {}),
    ...(packItems ? { packItems } : {}),
  };
}

/** Parse Muse idea cards response into interactive starter cards. */
export function parseMuseIdeas(raw: unknown): MuseIdeaCard[] {
  const rootObj = unwrapMuseObject(raw);
  if (rootObj && (Array.isArray(rootObj.sections) || Array.isArray(rootObj.featured))) {
    const out: MuseIdeaCard[] = [];
    const seen = new Set<string>();
    const push = (row: unknown, idx: number, sec?: string) => {
      if (!row || typeof row !== 'object') return;
      const mapped = mapMuseIdeaRow(row as Record<string, any>, idx, sec);
      if (!mapped || seen.has(mapped.id)) return;
      seen.add(mapped.id);
      out.push(mapped);
    };
    if (Array.isArray(rootObj.featured)) {
      rootObj.featured.forEach((r: unknown, i: number) => push(r, i, '精选点子'));
    }
    if (Array.isArray(rootObj.sections)) {
      for (const sec of rootObj.sections) {
        if (!sec || typeof sec !== 'object') continue;
        const secObj = sec as Record<string, any>;
        const secTitle = String(secObj.title || secObj.label || secObj.name || '').trim() || undefined;
        const list = Array.isArray(secObj.cards) ? secObj.cards : Array.isArray(secObj.items) ? secObj.items : Array.isArray(secObj.ideas) ? secObj.ideas : [];
        list.forEach((r: unknown, i: number) => push(r, out.length + i, secTitle));
      }
    }
    if (out.length > 0) return out;
  }
  return unwrapMuseCollection(raw, ['cards', 'ideas', 'idea_cards', 'items', 'results']).flatMap((row, idx) => {
    const mapped = mapMuseIdeaRow(row, idx);
    return mapped ? [mapped] : [];
  });
}

function unwrapMetaLinkShim(url: string): string {
  const clean = String(url || '').trim();
  if (!clean) return '';
  try {
    const parsed = new URL(clean);
    if (parsed.hostname === 'l.meta.ai' || parsed.hostname === 'l.facebook.com') {
      const inner = parsed.searchParams.get('u');
      if (inner && /^https?:\/\//i.test(inner)) return inner;
    }
  } catch { /* keep raw url */ }
  return clean;
}

function stripFeedMarkdown(md: string): { plain: string; firstUrl?: string; imageUrls: string[] } {
  const raw = String(md || '').trim();
  if (!raw) return { plain: '', imageUrls: [] };
  let firstUrl: string | undefined;
  const imageUrls: string[] = [];
  const imgRe = /!\[[^\]]*\]\(([^)\s]+)\)/g;
  const linkRe = /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g;
  const plain = raw
    .replace(imgRe, (_all, src: string) => {
      const cleanSrc = String(src || '').trim();
      if (cleanSrc && !imageUrls.includes(cleanSrc)) imageUrls.push(cleanSrc);
      return '';
    })
    .replace(linkRe, (_all, label: string, href: string) => {
      if (!firstUrl) firstUrl = unwrapMetaLinkShim(href);
      return label;
    })
    .replace(/[*_`>#~]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return { plain, ...(firstUrl ? { firstUrl } : {}), imageUrls };
}

function extractFeedImageUrls(row: Record<string, any>, att: Record<string, any> | null, mdImages: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (raw: unknown) => {
    const s = String(raw || '').trim();
    if (!s || seen.has(s)) return;
    if (/^(https?:\/\/|data:image\/|sandbox:\/\/|\/(?:api\/)?feed\/|\/(?:api\/)?idea-cards\/|\/(?:fs|media)\/raw\/|\/(?:images|assets|workspace)\/|\/api\/session\/fileserver-read)/i.test(s)) {
      seen.add(s);
      out.push(s);
    }
  };
  if (att) {
    push(att.hero_image_url);
    push(att.image_url);
    if (Array.isArray(att.image_urls)) {
      for (const u of att.image_urls) push(u);
    }
    if (Array.isArray(att.media_items)) {
      for (const item of att.media_items) {
        if (!item || typeof item !== 'object') continue;
        if (item.kind === 'video') push(item.poster_url || item.thumbnail_url);
        else push(item.url || item.image_url || item.poster_url);
      }
    }
    push(att.social_thumbnail_url);
    if (Array.isArray(att.social_media_items)) {
      for (const item of att.social_media_items) {
        if (!item || typeof item !== 'object') continue;
        push(item.thumbnail_url || (item.kind === 'image' ? item.media_url : ''));
      }
    }
  }
  push(row.hero_image_url);
  push(row.image_url);
  push(row.cover_url);
  push(row.thumbnail_url);
  for (const u of mdImages) push(u);
  return out.slice(0, 4);
}

function mapMuseFeedUnit(row: Record<string, any>, idx: number, editionFallbackMs?: number): MuseFeedItem {
  const title = String(
    row.title || row.subject || row.headline || row.episode_title || row.kicker || row.name || row.actor_name || t('Muse 动态'),
  ).trim();
  const bodyMd = typeof row.body_md === 'string' ? row.body_md.trim() : '';
  const stripped = stripFeedMarkdown(bodyMd);
  const rawSummary = stripped.plain || row.summary || row.snippet || row.subtitle || row.preview || row.description || row.body || row.action || '';
  const sender = typeof row.from === 'string' && row.from.trim() ? `${row.from.trim()} · ` : '';
  const summary = String(rawSummary).trim()
    ? `${sender}${String(rawSummary).trim()}`
    : (sender ? sender.replace(/\s*·\s*$/, '') : undefined);
  const createdAtMs = museEpochMs(
    row.created_at_ms
      ?? row.edition_generated_at_ms
      ?? editionFallbackMs
      ?? row.published_at_ms
      ?? row.timestamp_ms
      ?? row.created_at
      ?? row.updated_at,
  );
  const att = row.attachment && typeof row.attachment === 'object' ? row.attachment : null;
  const widgetHtml = typeof att?.widget_html === 'string' && att.widget_html.trim() ? att.widget_html.trim() : undefined;
  const imageUrls = extractFeedImageUrls(row, att, stripped.imageUrls);
  const sourceUrl = stripped.firstUrl
    || (typeof att?.social_embed_url === 'string' && att.social_embed_url.trim() ? unwrapMetaLinkShim(att.social_embed_url) : undefined)
    || (typeof att?.url === 'string' && /^https?:\/\//i.test(att.url) ? unwrapMetaLinkShim(att.url) : undefined)
    || (typeof row.url === 'string' && /^https?:\/\//i.test(row.url) ? unwrapMetaLinkShim(row.url) : undefined);
  const reactionRaw = row.reaction;
  const reaction: MuseFeedItem['reaction'] =
    reactionRaw === 'like' || reactionRaw === 'love' || reactionRaw === 'dislike' ? reactionRaw : null;
  const isIdea = row.origin === 'idea' || Boolean(row.idea_action?.idea_id);
  const whyCreated = String(
    row.why_created || row.whyCreated || row.explanation || row.rationale || row.reason || '',
  ).trim() || undefined;
  const kicker = typeof row.kicker === 'string' && row.kicker.trim() ? row.kicker.trim() : undefined;
  const category = typeof row.category === 'string' && row.category.trim() ? row.category.trim() : undefined;
  const emoji = typeof row.emoji === 'string' && row.emoji.trim() ? row.emoji.trim() : undefined;
  return {
    id: String(row.unit_id || row.id || row.edition_id || row.episode_id || row.thread_id || `${title}-${idx}`),
    title,
    ...(summary ? { summary } : {}),
    ...(bodyMd ? { bodyMd } : {}),
    ...(kicker ? { kicker } : {}),
    ...(category ? { category } : {}),
    ...(emoji ? { emoji } : {}),
    ...(sourceUrl ? { sourceUrl } : {}),
    ...(reaction !== null ? { reaction } : {}),
    ...(isIdea ? { isIdea } : {}),
    ...(whyCreated ? { whyCreated } : {}),
    ...(widgetHtml ? { widgetHtml } : {}),
    ...(imageUrls.length > 0 ? { imageUrls } : {}),
    ...(createdAtMs ? { createdAtMs } : {}),
  };
}

/**
 * Parse Muse `GET /api/feed` (`days[].editions[].units[]`) as well as flat
 * `/feed`, podcast, peer activity, and email payloads into timeline entries.
 */
export function parseMuseFeed(raw: unknown): MuseFeedItem[] {
  const root: any = typeof raw === 'string' ? museJson(raw) : raw;
  const obj = root && typeof root === 'object' && !Array.isArray(root)
    ? (root.result && typeof root.result === 'object' ? root.result : root.data && typeof root.data === 'object' ? root.data : root)
    : null;

  // 1. Official Muse `GET /api/feed` nested hierarchy: { days: [{ local_date, editions: [{ generated_at_ms, units: [...] }] }] }
  if (obj && Array.isArray(obj.days)) {
    const out: MuseFeedItem[] = [];
    for (const day of obj.days) {
      const editions = Array.isArray(day?.editions) ? day.editions : [];
      for (const ed of editions) {
        const edMs = museEpochMs(ed?.generated_at_ms);
        const units = Array.isArray(ed?.units) ? ed.units : [];
        for (let i = 0; i < units.length; i += 1) {
          const u = units[i];
          if (u && typeof u === 'object') out.push(mapMuseFeedUnit(u, out.length, edMs));
        }
      }
    }
    if (out.length > 0) return out;
  }

  // 2. Direct editions array with nested units
  if (obj && Array.isArray(obj.editions) && obj.editions.some((e: any) => Array.isArray(e?.units))) {
    const out: MuseFeedItem[] = [];
    for (const ed of obj.editions) {
      const edMs = museEpochMs(ed?.generated_at_ms);
      const units = Array.isArray(ed?.units) ? ed.units : [];
      for (const u of units) {
        if (u && typeof u === 'object') out.push(mapMuseFeedUnit(u, out.length, edMs));
      }
    }
    if (out.length > 0) return out;
  }

  // 3. Flat collections (podcasts / peers / email / legacy feed mocks)
  return unwrapMuseCollection(raw, ['units', 'feed', 'entries', 'items', 'editions', 'episodes', 'threads', 'activity', 'results']).map(
    (row, idx) => mapMuseFeedUnit(row, idx),
  );
}

/** Parse Muse `/permissions/inventory` payload into permission & approval entries. */
export function parseMusePermissions(raw: unknown): MusePermissionItem[] {
  return unwrapMuseCollection(raw, ['permissions', 'approvals', 'items', 'entries', 'inventory', 'results']).flatMap((row, idx) => {
    const name = String(row.name || row.title || row.tool || row.origin || row.resource || '').trim();
    if (!name) return [];
    const scope = String(row.scope || row.category || row.kind || '').trim() || undefined;
    const rawStatus = String(row.status || row.decision || row.state || (row.granted === true ? 'approved' : row.granted === false ? 'denied' : 'pending')).trim();
    const description = String(row.description || row.detail || row.reason || '').trim() || undefined;
    return [{
      id: String(row.id || row.permission_id || idx),
      name,
      ...(scope ? { scope } : {}),
      status: rawStatus || 'approved',
      ...(description ? { description } : {}),
    }];
  });
}

/** Parse Muse connectors catalog/list/homepage payload into normalized items. */
export function parseMuseConnectors(raw: unknown): MuseConnectorItem[] {
  const mapRow = (row: Record<string, any>, idx: number, categoryTitle?: string): MuseConnectorItem | null => {
    const name = String(row.name || row.title || row.label || row.slug || '').trim();
    if (!name) return null;
    const id = String(row.id || row.connector_id || idx).trim();
    const kind = String(row.kind || row.type || row.transport || '').trim() || undefined;
    const rawState = String(row.state || '').trim().toLowerCase();
    const needsReauth = Boolean(row.needs_reauth || row.needsReauth || rawState === 'needs_reauth');
    const state: MuseConnectorItem['state'] = rawState === 'connected'
      ? 'connected'
      : rawState === 'needs_reauth'
        ? 'needs_reauth'
        : rawState === 'coming_soon'
          ? 'coming_soon'
          : rawState === 'disconnected'
            ? 'disconnected'
            : needsReauth
              ? 'needs_reauth'
              : row.connected === true
                ? 'connected'
                : row.connected === false || row.enabled === false || row.status === 'disconnected'
                  ? 'disconnected'
                  : undefined;
    const connected = state
      ? state === 'connected'
      : row.connected !== false && row.enabled !== false && row.status !== 'disconnected';
    const description = String(row.description || row.url || row.endpoint || '').trim() || undefined;
    const iconResolved = resolveMuseConnectorIconSource(row);
    const consentUrl = resolveMuseUrl(
      row.consent?.account_center?.consent_url
      || row.consent_url
      || row.consentUrl
      || row.consent?.url,
    );
    const connectUrl = resolveMuseUrl(
      row.connect_url
      || row.connectUrl
      || row.link_url
      || row.linkUrl
      || row.auth_url
      || row.authUrl
      || row.oauth_url
      || row.oauthUrl
      || row.action?.url
      || row.action?.link_url,
    );
    const category = String(categoryTitle || row.category?.title || row.category_title || row.category || '').trim() || undefined;
    const isCustom = Boolean(row.is_custom || row.isCustom || row.display_as_custom);
    const supportsMultipleAccounts = Boolean(row.supports_multiple_accounts || row.supportsMultipleAccounts);
    const managementKind = String(row.management_kind || row.managementKind || '').trim() || undefined;
    const rawAccounts = Array.isArray(row.accounts)
      ? row.accounts
      : Array.isArray(row.connector_accounts)
        ? row.connector_accounts
        : [];
    const accounts: MuseConnectorAccount[] = rawAccounts
      .filter((acc: any) => acc && typeof acc === 'object' && String(acc.id || acc.account_id || acc.accountId || '').trim())
      .map((acc: any) => {
        const accId = String(acc.id || acc.account_id || acc.accountId).trim();
        const accStatus = String(acc.status || acc.state || '').trim() || undefined;
        const accNeedsReauth = Boolean(acc.needs_reauth || acc.needsReauth || accStatus?.toLowerCase() === 'needs_reauth');
        const accConnected = typeof acc.connected === 'boolean'
          ? acc.connected
          : accNeedsReauth
            ? false
            : accStatus
              ? ['connected', 'active', 'linked', 'ok'].includes(accStatus.toLowerCase())
              : Boolean(acc.ok);
        return {
          id: accId,
          label: String(acc.label || acc.email || acc.username || acc.name || accId).trim(),
          ...(accStatus ? { status: accStatus } : {}),
          connected: accConnected,
          ...(accNeedsReauth ? { needsReauth: true } : {}),
        };
      });
    return {
      id,
      name,
      ...(kind ? { kind } : {}),
      connected,
      ...(description ? { description } : {}),
      ...(state ? { state } : {}),
      ...(needsReauth ? { needsReauth } : {}),
      ...(iconResolved.iconUrl ? { iconUrl: iconResolved.iconUrl } : {}),
      ...(iconResolved.iconSlug ? { iconSlug: iconResolved.iconSlug } : {}),
      ...(iconResolved.inlineSvg ? { inlineSvg: iconResolved.inlineSvg } : {}),
      ...(consentUrl ? { consentUrl } : {}),
      ...(connectUrl ? { connectUrl } : {}),
      ...(category ? { category } : {}),
      ...(isCustom ? { isCustom } : {}),
      ...(supportsMultipleAccounts ? { supportsMultipleAccounts } : {}),
      ...(managementKind ? { managementKind } : {}),
      ...(accounts.length > 0 ? { accounts } : {}),
    };
  };

  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const obj = raw as Record<string, any>;
    const payload = (obj.result && typeof obj.result === 'object' ? obj.result : obj.data && typeof obj.data === 'object' ? obj.data : obj) as Record<string, any>;
    if (Array.isArray(payload.featured) || Array.isArray(payload.categories)) {
      const seen = new Map<string, MuseConnectorItem>();
      if (Array.isArray(payload.featured)) {
        payload.featured.forEach((row: unknown, idx: number) => {
          if (!row || typeof row !== 'object') return;
          const item = mapRow(row as Record<string, any>, idx);
          if (item && !seen.has(item.id)) seen.set(item.id, item);
        });
      }
      if (Array.isArray(payload.categories)) {
        payload.categories.forEach((cat: unknown) => {
          if (!cat || typeof cat !== 'object') return;
          const catObj = cat as Record<string, any>;
          const catTitle = String(catObj.title || catObj.id || '').trim() || undefined;
          const list = Array.isArray(catObj.connectors) ? catObj.connectors : [];
          list.forEach((row: unknown, idx: number) => {
            if (!row || typeof row !== 'object') return;
            const item = mapRow(row as Record<string, any>, idx, catTitle);
            if (!item) return;
            const existing = seen.get(item.id);
            if (!existing) {
              seen.set(item.id, item);
            } else {
              seen.set(item.id, {
                ...existing,
                ...(catTitle && !existing.category ? { category: catTitle } : {}),
                ...(!existing.iconUrl && item.iconUrl ? { iconUrl: item.iconUrl } : {}),
                ...(!existing.iconSlug && item.iconSlug ? { iconSlug: item.iconSlug } : {}),
                ...(!existing.inlineSvg && item.inlineSvg ? { inlineSvg: item.inlineSvg } : {}),
                ...(!existing.consentUrl && item.consentUrl ? { consentUrl: item.consentUrl } : {}),
                ...(!existing.connectUrl && item.connectUrl ? { connectUrl: item.connectUrl } : {}),
                ...(!existing.accounts?.length && item.accounts?.length ? { accounts: item.accounts } : {}),
              });
            }
          });
        });
      }
      if (seen.size > 0) return Array.from(seen.values());
    }
  }

  return unwrapMuseCollection(raw, ['connectors', 'custom_connectors', 'items', 'entries', 'results']).flatMap((row, idx) => {
    const item = mapRow(row, idx);
    return item ? [item] : [];
  });
}

/** Parse Muse shared agents list payload. */
export function parseMuseSharedAgents(raw: unknown): MuseSharedAgentSummary[] {
  return unwrapMuseCollection(raw, ['agents', 'shared_agents', 'items', 'results']).flatMap((row, idx) => {
    const name = String(row.name || row.display_name || row.title || '').trim();
    if (!name) return [];
    const description = String(row.description || row.summary || row.bio || '').trim() || undefined;
    const owner = String(row.owner_name || row.owner || row.author || '').trim() || undefined;
    const capabilities = Array.isArray(row.capabilities) ? row.capabilities.map((c: unknown) => String(c).trim()).filter(Boolean) : undefined;
    return [{
      id: String(row.id || row.agent_id || idx),
      name,
      ...(description ? { description } : {}),
      ...(owner ? { owner } : {}),
      ...(capabilities?.length ? { capabilities } : {}),
    }];
  });
}

/** Parse Muse podcasts feeds/episodes payload. */
export function parseMusePodcasts(raw: unknown): MusePodcastEpisode[] {
  const rootObj = unwrapMuseObject(raw);
  const rootCover = rootObj
    ? String(rootObj.cover_image_url || rootObj.cover_url || rootObj.coverUrl || rootObj.artwork_url || rootObj.artworkUrl || rootObj.image_url || '').trim() || undefined
    : undefined;
  const rootFeedName = rootObj
    ? String(rootObj.show_name || rootObj.feed_title || rootObj.feed_name || rootObj.show_title || '').trim() || undefined
    : undefined;
  return unwrapMuseCollection(raw, ['episodes', 'feeds', 'podcasts', 'items', 'results']).flatMap((row, idx) => {
    const title = String(row.title || row.name || '').trim();
    if (!title) return [];
    const slug = String(row.slug || row.episode_slug || '').trim() || undefined;
    const summary = String(row.summary || row.description || row.subtitle || '').trim() || undefined;
    const durationRawSec = Number(row.duration_secs ?? row.durationSecs ?? row.duration_sec ?? row.durationSec ?? row.duration);
    const durationRawMs = Number(row.duration_ms ?? row.durationMs);
    const durationVal = Number.isFinite(durationRawSec) && durationRawSec > 0
      ? durationRawSec
      : (Number.isFinite(durationRawMs) && durationRawMs > 0 ? durationRawMs / 1000 : NaN);
    const publishedAtMs = museEpochMs(row.published_at_ms ?? row.published_at ?? row.created_at) || undefined;
    const feedName = String(row.show_name || row.feed_title || row.feed_name || row.show_title || rootFeedName || '').trim() || undefined;
    const audioUrl = String(row.audio_url || row.audioUrl || row.enclosure_url || row.media_url || '').trim() || undefined;
    const audioPath = String(row.audio_file_path || row.audio_path || row.audioPath || row.file_path || row.path || '').trim() || undefined;
    const coverUrl = String(
      row.cover_image_url || row.cover_url || row.coverUrl || row.cover_path || row.artwork_url || row.artworkUrl || row.artwork_path || row.thumbnail_url || row.image_url || rootCover || '',
    ).trim() || undefined;
    return [{
      id: String(row.id || row.episode_id || slug || row.feed_id || idx),
      ...(slug ? { slug } : {}),
      title,
      ...(summary ? { summary } : {}),
      ...(Number.isFinite(durationVal) && durationVal > 0 ? { durationSec: durationVal } : {}),
      ...(publishedAtMs ? { publishedAtMs } : {}),
      ...(feedName ? { feedName } : {}),
      ...(audioUrl ? { audioUrl } : {}),
      ...(audioPath ? { audioPath } : {}),
      ...(coverUrl ? { coverUrl } : {}),
    }];
  });
}

async function queryMuseFirstOk(
  accountId: string,
  routes: Array<{ service?: string; path: string; method: 'GET' | 'POST'; body: string | null }>,
  gatewayRequest: MuseModule['gatewayRequest'],
): Promise<unknown> {
  for (const r of routes) {
    try {
      const res = r.service
        ? await museServiceGatewayRequest(accountId, r.service, r.path, r.method, r.body, gatewayRequest)
        : await gatewayRequest(accountId, r.path, r.method, r.body);
      if (res.status >= 200 && res.status < 300) return museJson(res.body);
      if (![400, 404, 405, 501].includes(res.status)) return null;
    } catch { /* ignore unsupported VM routes */ }
  }
  return null;
}

export async function fetchMuseIdentity(
  accountId: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<MuseIdentityInfo | null> {
  const raw = await queryMuseFirstOk(
    accountId,
    [{ path: '/identity', method: 'GET', body: null }, { path: '/api/identity', method: 'GET', body: null }],
    gatewayRequest,
  );
  return raw ? parseMuseIdentity(raw) : null;
}

export async function listMuseIdeas(
  accountId: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
  opts?: { colorIcons?: boolean },
): Promise<MuseIdeaCard[]> {
  const routes: Array<{ service?: string; path: string; method: 'GET' | 'POST'; body: string | null }> = opts?.colorIcons
    ? [
        { path: '/api/idea-cards?iconPalette=color&pageSize=30', method: 'GET', body: null },
        { path: '/api/idea-cards?iconPalette=color', method: 'GET', body: null },
        { path: '/api/idea-cards', method: 'GET', body: null },
      ]
    : [
        { path: '/api/idea-cards', method: 'GET', body: null },
        { path: '/api/idea-cards?iconPalette=color&pageSize=30', method: 'GET', body: null },
      ];
  routes.push(
    { path: '/api/idea-cards/list', method: 'GET', body: null },
    { path: '/api/idea-cards/list', method: 'POST', body: '{}' },
    { path: '/idea-cards/list', method: 'GET', body: null },
    { path: '/idea-cards', method: 'GET', body: null },
    { path: '/ideas', method: 'GET', body: null },
  );
  const raw = await queryMuseFirstOk(accountId, routes, gatewayRequest);
  return raw ? parseMuseIdeas(raw) : [];
}

export async function getMuseIdeaDetail(
  accountId: string,
  ideaCardId: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<MuseIdeaCard | null> {
  const cleanId = String(ideaCardId || '').trim();
  if (!accountId || !cleanId) return null;
  const res = await museServiceGatewayRequest(
    accountId,
    'daemon',
    `/api/idea-cards/${encodeURIComponent(cleanId)}?iconPalette=color`,
    'GET',
    null,
    gatewayRequest,
  );
  if (res.status < 200 || res.status >= 300) return null;
  const obj = unwrapMuseObject(res.body);
  if (!obj) return null;
  const root = obj.result && typeof obj.result === 'object' ? obj.result as Record<string, any> : obj;
  const row = (root.card && typeof root.card === 'object' ? root.card : root.idea && typeof root.idea === 'object' ? root.idea : root) as Record<string, any>;
  return mapMuseIdeaRow({ ...row, id: row.id || cleanId }, 0);
}

export async function executeMuseIdeaCard(
  accountId: string,
  ideaCardId: string,
  opts: { mode?: 'full' | 'selectedItems'; itemIds?: string[]; sessionId?: string } = {},
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<{ ok: boolean; sessionId?: string; status: number }> {
  const cleanId = String(ideaCardId || '').trim();
  if (!accountId || !cleanId) return { ok: false, status: 400 };
  const payload: Record<string, any> = {
    ideaCardId: cleanId,
    mode: opts.mode === 'selectedItems' && opts.itemIds?.length ? 'selectedItems' : 'full',
  };
  if (payload.mode === 'selectedItems' && opts.itemIds?.length) {
    payload.itemIds = opts.itemIds;
  }
  if (opts.sessionId && opts.sessionId !== 'muse:auto') {
    payload.session_id = opts.sessionId;
  }
  const res = await museServiceGatewayRequest(
    accountId,
    'daemon',
    `/api/idea-cards/${encodeURIComponent(cleanId)}/execute`,
    'POST',
    JSON.stringify(payload),
    gatewayRequest,
  );
  const parsed = res.body ? museJson(res.body) : {};
  const sessionId = String(parsed.session_id || parsed.sessionId || parsed.result?.session_id || '').trim() || undefined;
  return { ok: res.status >= 200 && res.status < 300, status: res.status, ...(sessionId ? { sessionId } : {}) };
}

export async function sendMuseIdeaFeedback(
  accountId: string,
  ideaId: string,
  feedback: 'feedback_up' | 'feedback_down',
  reason?: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<boolean> {
  const cleanId = String(ideaId || '').trim();
  if (!accountId || !cleanId) return false;
  const res = await museServiceGatewayRequest(
    accountId,
    'daemon',
    `/api/ideas/${encodeURIComponent(cleanId)}/feedback`,
    'POST',
    JSON.stringify({
      id: cleanId,
      feedback,
      ...(reason ? { reason } : {}),
      metadata: { surface: 'ideas', source: 'mobile' },
    }),
    gatewayRequest,
  );
  return res.status >= 200 && res.status < 300;
}

export async function resetMuseIdeas(
  accountId: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<boolean> {
  if (!accountId) return false;
  const res = await museServiceGatewayRequest(
    accountId,
    'daemon',
    '/api/ideas/reset',
    'POST',
    '{}',
    gatewayRequest,
  );
  return res.status >= 200 && res.status < 300;
}

const FEED_MEDIA_CACHE_MAX = 64;
const FEED_MEDIA_MISSING_TTL_MS = 60 * 1000;
const feedMediaUriCache = new Map<string, string>();
const feedMediaMissingCache = new Map<string, number>();
const feedMediaInFlight = new Map<string, Promise<string | null>>();
let activeFeedMediaFetches = 0;
const feedMediaWaitQueue: Array<() => void> = [];
let mediaBackgroundPaused = false;
const mediaPauseWaiters: Array<() => void> = [];

export function setMuseMediaBackgroundPaused(paused: boolean): void {
  mediaBackgroundPaused = Boolean(paused);
  if (!mediaBackgroundPaused) {
    while (mediaPauseWaiters.length > 0) {
      const resolve = mediaPauseWaiters.shift();
      if (resolve) resolve();
    }
  }
}

function hashMediaCacheName(raw: string, ext: string): string {
  let h = 2166136261;
  for (let i = 0; i < raw.length; i += 1) {
    h ^= raw.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `media_${(h >>> 0).toString(36)}.${ext}`;
}

function extForImageMime(mime: string): string {
  if (mime.includes('webp')) return 'webp';
  if (mime.includes('jpeg') || mime.includes('jpg')) return 'jpg';
  if (mime.includes('gif')) return 'gif';
  return 'png';
}

async function acquireFeedMediaSlot(): Promise<void> {
  if (mediaBackgroundPaused) {
    await new Promise<void>(resolve => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(done, 12000);
      mediaPauseWaiters.push(done);
    });
  }
  if (activeFeedMediaFetches < 4) {
    activeFeedMediaFetches += 1;
    return;
  }
  await new Promise<void>(resolve => {
    feedMediaWaitQueue.push(() => {
      activeFeedMediaFetches += 1;
      resolve();
    });
  });
}

function releaseFeedMediaSlot() {
  activeFeedMediaFetches = Math.max(0, activeFeedMediaFetches - 1);
  const next = feedMediaWaitQueue.shift();
  if (next) next();
}

export function normalizeMuseFeedMediaPaths(rawUrl: string): string[] {
  const clean = String(rawUrl || '').trim();
  if (!clean) return [];
  if (/^\/feed\/units\//i.test(clean)) {
    return [`/api${clean}`, clean];
  }
  if (/^\/api\/feed\/units\//i.test(clean)) {
    return [clean, clean.replace(/^\/api/i, '')];
  }
  if (/^\/feed\/social-source-icon\//i.test(clean)) {
    return [`/api${clean}`, clean];
  }
  const ideaMediaIdx = clean.toLowerCase().indexOf('/idea-cards/media/');
  if (ideaMediaIdx !== -1) {
    const tail = clean.slice(ideaMediaIdx);
    return [`/api${tail}`, tail];
  }
  if (/^\/idea-cards\//i.test(clean)) {
    return [`/api${clean}`, clean];
  }
  if (/^\/api\/idea-cards\//i.test(clean)) {
    return [clean, clean.replace(/^\/api/i, '')];
  }
  if (/^\/podcasts\//i.test(clean)) {
    return [`/api${clean}`, clean];
  }
  if (/^\/api\/podcasts\//i.test(clean)) {
    return [clean, clean.replace(/^\/api/i, '')];
  }
  if (/^\/api\/spaces\/icons\//i.test(clean) || /^\/spaces\/cvm\//i.test(clean) || /^\/peer-spaces\//i.test(clean)) {
    return [clean];
  }
  const normalized = normalizeMuseMediaPathForNoise(clean);
  if (normalized) {
    const fallbackRaw = clean.startsWith('/') && !clean.startsWith('//') && clean !== normalized ? [clean] : [];
    return [normalized, ...fallbackRaw];
  }
  return [clean];
}

/**
 * Resolve a Muse Feed or Space media URL into a renderable React Native Image URI:
 * - Direct https/http/data URIs pass through immediately (except VM file paths).
 * - `sandbox://`, VM-local paths (`/workspace/...`), `/api/spaces/icons/...`, `/spaces/cvm/...`,
 *   `/peer-spaces/...`, and `/feed/units/{id}/media/{handle}` are fetched via Noise `gatewayBinaryBase64`
 *   with LRU caching & concurrency cap (max 3).
 */
export async function fetchMuseFeedMediaUri(
  accountId: string,
  rawUrl: string,
  binaryFn: MuseModule['gatewayBinaryBase64'] = museNative.gatewayBinaryBase64,
  opts?: { preferThumbnail?: boolean },
): Promise<string | null> {
  const clean = String(rawUrl || '').trim();
  if (!clean || /^icon:/i.test(clean)) return null;
  if (/^data:image\//i.test(clean)) return clean;
  if (/^https?:\/\//i.test(clean)) {
    const vmNoisePath = normalizeMuseMediaPathForNoise(clean);
    if (!vmNoisePath) return clean;
  }
  if (!accountId || typeof binaryFn !== 'function') return null;

  const isDefaultNative = Platform.OS === 'ios' && binaryFn === museNative.gatewayBinaryBase64;
  const cacheKey = `${accountId}::${opts?.preferThumbnail ? 'thumb::' : ''}${clean}`;
  const cached = feedMediaUriCache.get(cacheKey);
  if (cached) return cached;
  const missingAt = feedMediaMissingCache.get(cacheKey);
  if (missingAt && Date.now() - missingAt < FEED_MEDIA_MISSING_TTL_MS) return null;

  const pending = feedMediaInFlight.get(cacheKey);
  if (pending) return pending;

  const rememberUri = (uri: string) => {
    feedMediaMissingCache.delete(cacheKey);
    if (feedMediaUriCache.size >= FEED_MEDIA_CACHE_MAX) {
      const firstKey = feedMediaUriCache.keys().next().value;
      if (firstKey) feedMediaUriCache.delete(firstKey);
    }
    feedMediaUriCache.set(cacheKey, uri);
    return uri;
  };

  const task = (async (): Promise<string | null> => {
    await acquireFeedMediaSlot();
    try {
      const paths = normalizeMuseFeedMediaPaths(clean);
      // Fast disk-cached small thumbnail on iOS for large VM raw images (prevents base64 bridge jank)
      if (isDefaultNative && opts?.preferThumbnail && typeof museNative.fetchChatThumbnail === 'function') {
        const fsRawPath = paths.find(p => p.startsWith('/fs/raw/'));
        if (fsRawPath) {
          try {
            const thumbFileUri = await museNative.fetchChatThumbnail(accountId, fsRawPath);
            if (thumbFileUri) return rememberUri(thumbFileUri);
          } catch {
            // Fall through to full fetch below.
          }
        }
      }
      for (const reqPath of paths) {
        try {
          const res = await binaryFn(accountId, reqPath, 'GET', null, 'daemon');
          if (res && res.status >= 200 && res.status < 300 && res.dataBase64) {
            const mime = sniffImageMimeFromBase64(res.dataBase64, res.mimeType);
            // Offload larger raster images to native disk cache file:// URI on iOS to keep JS heap & scrolling smooth
            if (isDefaultNative && mime !== 'image/svg+xml' && res.dataBase64.length > 16000 && typeof museNative.cacheChatDocument === 'function') {
              try {
                const cachedDoc = await museNative.cacheChatDocument(
                  accountId,
                  hashMediaCacheName(cacheKey, extForImageMime(mime)),
                  res.dataBase64,
                  null,
                );
                if (cachedDoc?.localUri) return rememberUri(cachedDoc.localUri);
              } catch {
                // Fall back to inline data URI.
              }
            }
            const uri = `data:${mime};base64,${res.dataBase64}`;
            return rememberUri(uri);
          }
          if (res && ![400, 404, 405, 501].includes(res.status)) break;
        } catch {
          // Try next path candidate.
        }
      }
      if (/^\/(?:images|assets)\//i.test(clean)) {
        return rememberUri(`https://muse.ai${clean}`);
      }
      feedMediaMissingCache.set(cacheKey, Date.now());
      return null;
    } finally {
      releaseFeedMediaSlot();
      feedMediaInFlight.delete(cacheKey);
    }
  })();

  feedMediaInFlight.set(cacheKey, task);
  return task;
}

export async function listMuseFeed(
  accountId: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
  opts?: { primaryOnly?: boolean },
): Promise<MuseFeedItem[]> {
  let tz = '';
  try {
    tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  } catch { /* ignore */ }
  const tzQuery = tz ? `?timezone=${encodeURIComponent(tz)}` : '';

  const primaryQuery = queryMuseFirstOk(
    accountId,
    [
      ...(tzQuery ? [{ service: 'daemon', path: `/api/feed${tzQuery}`, method: 'GET' as const, body: null }] : []),
      { service: 'daemon', path: '/api/feed', method: 'GET', body: null },
      { service: 'daemon', path: '/feed', method: 'GET', body: null },
      { service: 'daemon', path: '/feed/list', method: 'POST', body: '{}' },
    ],
    gatewayRequest,
  );

  const probes = opts?.primaryOnly
    ? [primaryQuery]
    : [
        primaryQuery,
        queryMuseFirstOk(
          accountId,
          [
            { path: '/api/podcasts/feed', method: 'GET', body: null },
            { path: '/api/podcasts/episodes', method: 'GET', body: null },
          ],
          gatewayRequest,
        ),
        queryMuseFirstOk(
          accountId,
          [
            { service: 'daemon', path: '/peers/activity?limit=20&include_space_requests=true', method: 'GET', body: null },
            { path: '/api/peers/activity', method: 'GET', body: null },
          ],
          gatewayRequest,
        ),
        queryMuseFirstOk(accountId, [{ path: '/api/email/threads', method: 'GET', body: null }], gatewayRequest),
      ];

  const sources = await Promise.allSettled(probes);
  const merged: MuseFeedItem[] = [];
  const seenIds = new Set<string>();
  for (const res of sources) {
    if (res.status !== 'fulfilled' || !res.value) continue;
    for (const item of parseMuseFeed(res.value)) {
      if (!item.id || seenIds.has(item.id)) continue;
      seenIds.add(item.id);
      merged.push(item);
    }
  }
  return merged.sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
}

export async function reactMuseFeedUnit(
  accountId: string,
  unitId: string,
  reaction: 'like' | 'love' | 'dislike' | null,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<boolean> {
  if (!accountId || !unitId) return false;
  const res = await museServiceGatewayRequest(
    accountId,
    'daemon',
    `/api/feed/units/${encodeURIComponent(unitId)}/reaction`,
    'POST',
    JSON.stringify({ reaction }),
    gatewayRequest,
  );
  return res.status >= 200 && res.status < 300;
}

export async function regenerateMuseFeed(
  accountId: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<boolean> {
  if (!accountId) return false;
  const res = await museServiceGatewayRequest(
    accountId,
    'daemon',
    '/api/feed/regenerate',
    'POST',
    '{}',
    gatewayRequest,
  );
  return res.status >= 200 && res.status < 300;
}

export async function deleteMuseFeedUnit(
  accountId: string,
  unitId: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<boolean> {
  if (!accountId || !unitId) return false;
  const res = await museServiceGatewayRequest(
    accountId,
    'daemon',
    `/api/feed/units/${encodeURIComponent(unitId)}`,
    'DELETE',
    null,
    gatewayRequest,
  );
  return res.status >= 200 && res.status < 300;
}

export async function getMuseFeedPrompt(
  accountId: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<string> {
  if (!accountId) return '';
  const res = await museServiceGatewayRequest(accountId, 'daemon', '/api/feed/prompt', 'GET', null, gatewayRequest);
  if (res.status < 200 || res.status >= 300) return '';
  const obj = unwrapMuseObject(res.body);
  if (!obj) return '';
  return String(obj.prompt || obj.instructions || obj.text || obj.custom_prompt || '').trim();
}

export async function updateMuseFeedPrompt(
  accountId: string,
  prompt: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<boolean> {
  if (!accountId) return false;
  const clean = String(prompt || '').trim();
  const res = await museServiceGatewayRequest(
    accountId,
    'daemon',
    '/api/feed/prompt',
    'PATCH',
    JSON.stringify({ prompt: clean, instructions: clean }),
    gatewayRequest,
  );
  return res.status >= 200 && res.status < 300;
}

export async function deleteMusePodcastEpisode(
  accountId: string,
  slug: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<boolean> {
  const cleanSlug = String(slug || '').trim();
  if (!accountId || !cleanSlug) return false;
  const res = await museServiceGatewayRequest(
    accountId,
    'daemon',
    `/api/podcasts/episodes/${encodeURIComponent(cleanSlug)}`,
    'DELETE',
    null,
    gatewayRequest,
  );
  return res.status >= 200 && res.status < 300;
}

export async function listMuseLibraryMedia(
  accountId: string,
  kind: 'all' | 'images' | 'video' = 'all',
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<MuseWorkspaceFile[]> {
  if (!accountId) return [];
  const res = await museServiceGatewayRequest(
    accountId,
    'daemon',
    '/fs/library',
    'POST',
    JSON.stringify({ preset: 'media', limit: 60, offset: 0 }),
    gatewayRequest,
  );
  const rows = (res.status >= 200 && res.status < 300)
    ? parseMuseWorkspaceEntries(res.body, 'workspace/media', 'artifact')
    : [];
  const VIDEO_RE = /\.(mp4|mov|m4v|webm|avi|mkv)(\?|$)/i;
  const IMG_RE = /\.(png|jpe?g|webp|gif|heic|heif|bmp|svg)(\?|$)/i;
  return rows.filter(item => {
    if (item.isDir) return false;
    const target = item.name || item.path || '';
    const isVid = VIDEO_RE.test(target) || (item.mimeType || '').toLowerCase().startsWith('video/');
    const isImg = item.kind === 'image' || IMG_RE.test(target) || (item.mimeType || '').toLowerCase().startsWith('image/');
    if (kind === 'video') return isVid;
    if (kind === 'images') return isImg && !isVid;
    return isImg || isVid;
  });
}

export async function pinMuseArtifact(
  accountId: string,
  artifactRef: string,
  pinned: boolean,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<boolean> {
  if (!accountId || !artifactRef) return false;
  const res = await museServiceGatewayRequest(
    accountId,
    'daemon',
    '/api/artifacts/pin',
    'POST',
    JSON.stringify({ artifact_ref: artifactRef, pinned }),
    gatewayRequest,
  );
  return res.status >= 200 && res.status < 300;
}

export async function removeMuseArtifact(
  accountId: string,
  artifactRefOrPath: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<boolean> {
  if (!accountId || !artifactRefOrPath) return false;
  const res = await museServiceGatewayRequest(
    accountId,
    'daemon',
    '/artifacts/remove',
    'POST',
    JSON.stringify({ path: artifactRefOrPath, artifact_ref: artifactRefOrPath }),
    gatewayRequest,
  );
  return res.status >= 200 && res.status < 300;
}

export async function deleteMuseSpace(
  accountId: string,
  slug: string,
  isSavedForeign = false,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<boolean> {
  const cleanSlug = String(slug || '').trim();
  if (!accountId || !cleanSlug) return false;
  const query = isSavedForeign ? '?source=saved_space' : '?source=space';
  const res = await museServiceGatewayRequest(
    accountId,
    'daemon',
    `/spaces/v2/${encodeURIComponent(cleanSlug)}${query}`,
    'DELETE',
    null,
    gatewayRequest,
  );
  return res.status >= 200 && res.status < 300;
}

export async function listMusePermissionsAndConnectors(
  accountId: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<{ permissions: MusePermissionItem[]; connectors: MuseConnectorItem[] }> {
  const [permRaw, connRaw, connectedRaw, customConnectors] = await Promise.all([
    queryMuseFirstOk(
      accountId,
      [
        { path: '/permissions/inventory', method: 'GET', body: null },
        { path: '/api/permissions/inventory', method: 'GET', body: null },
        { path: '/permissions', method: 'GET', body: null },
      ],
      (acc, reqPath, reqMethod, reqBody) => museServiceGatewayRequest(acc, 'sentinel', reqPath, reqMethod, reqBody, gatewayRequest),
    ),
    queryMuseFirstOk(
      accountId,
      [
        { service: 'daemon', path: '/connectors?surface=settings&capabilities=credential_forms_v1', method: 'GET', body: null },
        { service: 'daemon', path: '/api/connectors?surface=settings&capabilities=credential_forms_v1', method: 'GET', body: null },
        { service: 'daemon', path: '/connectors/homepage?preview_limit=10&capabilities=credential_forms_v1', method: 'GET', body: null },
        { path: '/custom-connectors', method: 'GET', body: null },
        { path: '/custom-connectors/list', method: 'GET', body: null },
        { path: '/api/custom-connectors/list', method: 'GET', body: null },
        { path: '/connectors', method: 'GET', body: null },
        { path: '/api/connectors', method: 'GET', body: null },
      ],
      gatewayRequest,
    ),
    museRequestWithFallback(
      accountId,
      [
        { service: 'daemon', path: '/connectors?category=connected&capabilities=credential_forms_v1', method: 'GET', body: null },
        { service: 'daemon', path: '/api/connectors?category=connected&capabilities=credential_forms_v1', method: 'GET', body: null },
      ],
      gatewayRequest,
    ).then(res => (res.status >= 200 && res.status < 300 ? museJson(res.body) : null)).catch(() => null),
    listMuseCustomConnectors(accountId, gatewayRequest).catch(() => []),
  ]);
  const connectors = connRaw ? parseMuseConnectors(connRaw) : [];
  const existingById = new Map(connectors.map(c => [c.id, c]));
  const connectedItems = connectedRaw ? parseMuseConnectors(connectedRaw) : [];
  for (const item of connectedItems) {
    const prev = existingById.get(item.id);
    if (!prev) {
      existingById.set(item.id, item);
      connectors.push(item);
    } else if (item.connected && !prev.connected) {
      Object.assign(prev, item);
    }
  }
  if (customConnectors.length > 0) {
    for (const custom of customConnectors) {
      if (!existingById.has(custom.id)) {
        existingById.set(custom.id, custom);
        connectors.push(custom);
      }
    }
  }
  return {
    permissions: permRaw ? parseMusePermissions(permRaw) : [],
    connectors,
  };
}

export async function listMuseSharedAgents(
  accountId: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<MuseSharedAgentSummary[]> {
  const raw = await queryMuseFirstOk(
    accountId,
    [
      { path: '/shared-agents', method: 'GET', body: null },
      { path: '/shared_agents', method: 'GET', body: null },
      { path: '/api/shared-agents/list', method: 'GET', body: null },
      { path: '/shared-agents/list', method: 'POST', body: '{}' },
    ],
    gatewayRequest,
  );
  return raw ? parseMuseSharedAgents(raw) : [];
}

export async function listMusePodcasts(
  accountId: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<MusePodcastEpisode[]> {
  const raw = await queryMuseFirstOk(
    accountId,
    [
      { path: '/api/podcasts/episodes', method: 'GET', body: null },
      { path: '/podcasts/episodes', method: 'GET', body: null },
      { path: '/api/podcasts/feeds', method: 'GET', body: null },
      { path: '/podcasts/feeds', method: 'GET', body: null },
    ],
    gatewayRequest,
  );
  return raw ? parseMusePodcasts(raw) : [];
}

export async function fetchMusePodcastFeed(
  accountId: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<MusePodcastFeedInfo | null> {
  const raw = await queryMuseFirstOk(
    accountId,
    [
      { path: '/api/podcasts/feed', method: 'GET', body: null },
      { path: '/podcasts/feed', method: 'GET', body: null },
    ],
    gatewayRequest,
  );
  const root = unwrapMuseObject(raw);
  if (!root) return null;
  const nested = (root.feed && typeof root.feed === 'object' ? root.feed : root.show && typeof root.show === 'object' ? root.show : root) as Record<string, any>;
  const title = String(nested.title || nested.show_name || nested.name || '').trim() || undefined;
  const description = String(nested.description || nested.summary || nested.subtitle || '').trim() || undefined;
  const coverUrl = String(nested.cover_image_url || nested.cover_url || nested.coverUrl || nested.artwork_url || nested.artworkUrl || nested.image_url || '').trim() || undefined;
  const rssUrl = String(nested.rss_url || nested.rssUrl || nested.feed_url || nested.feedUrl || '').trim() || undefined;
  const spotifyUrl = String(nested.spotify_url || nested.spotifyUrl || '').trim() || undefined;
  const appleUrl = String(nested.apple_podcasts_url || nested.apple_url || nested.appleUrl || '').trim() || undefined;
  const epCountRaw = Number(nested.episode_count ?? nested.episodeCount ?? (Array.isArray(nested.episodes) ? nested.episodes.length : NaN));
  if (!title && !description && !coverUrl && !rssUrl && !spotifyUrl && !appleUrl) return null;
  return {
    ...(title ? { title } : {}),
    ...(description ? { description } : {}),
    ...(coverUrl ? { coverUrl } : {}),
    ...(rssUrl ? { rssUrl } : {}),
    ...(spotifyUrl ? { spotifyUrl } : {}),
    ...(appleUrl ? { appleUrl } : {}),
    ...(Number.isFinite(epCountRaw) && epCountRaw >= 0 ? { episodeCount: epCountRaw } : {}),
  };
}

/** Proactively wake Muse's assigned cloud VM. */
export async function wakeMuseVm(
  accountId: string,
  requestFn: MuseModule['request'] = museNative.request,
): Promise<boolean> {
  const res = await requestFn(accountId, '/api/hatch/vm/wake', 'POST', JSON.stringify({ retry_count: 0 }));
  return res.status >= 200 && res.status < 300;
}

export async function fetchMuseWorkspaceOverview(
  accountId: string,
  deps?: {
    request?: MuseModule['request'];
    gatewayRequest?: MuseModule['gatewayRequest'];
    quotaAction?: MuseModule['quotaAction'];
  },
): Promise<MuseOverviewSnapshot> {
  const req = deps?.request ?? museNative.request;
  const gwReq = deps?.gatewayRequest ?? museNative.gatewayRequest;
  const quotaFn = deps?.quotaAction ?? museNative.quotaAction;

  const [sessionRes, quotaRes, identityRes, skillsRaw, feedList, spacesRaw, sharedRes, podcastsRes, mailboxRaw, recoveryRaw] = await Promise.allSettled([
    req(accountId, '/api/session?vm_state=live', 'GET', null),
    quotaFn(accountId),
    fetchMuseIdentity(accountId, gwReq),
    queryMuseFirstOk(accountId, [{ path: '/skills', method: 'GET', body: null }, { path: '/skills/list', method: 'POST', body: '{}' }], gwReq),
    listMuseFeed(accountId, gwReq),
    queryMuseFirstOk(
      accountId,
      [
        { service: 'daemon', path: '/spaces/v2?include_constructing=true', method: 'GET', body: null },
        { service: 'daemon', path: '/spaces/v2', method: 'GET', body: null },
        { service: 'daemon', path: '/api/peer-spaces', method: 'GET', body: null },
        { service: 'daemon', path: '/spaces', method: 'GET', body: null },
        { service: 'daemon', path: '/api/spaces', method: 'GET', body: null },
        { service: 'daemon', path: '/spaces/list', method: 'POST', body: '{}' },
      ],
      gwReq,
    ),
    listMuseSharedAgents(accountId, gwReq),
    listMusePodcasts(accountId, gwReq),
    queryMuseFirstOk(accountId, [{ path: '/api/email/mailbox', method: 'GET', body: null }], gwReq),
    queryMuseFirstOk(accountId, [{ path: '/api/recovery/storage/status', method: 'GET', body: null }], gwReq),
  ]);

  let vmId: string | undefined;
  let vmType: string | undefined;
  let vmState: string | undefined;
  let status: string | undefined;
  let endpointHost: string | undefined;
  if (sessionRes.status === 'fulfilled' && sessionRes.value.status >= 200 && sessionRes.value.status < 300) {
    const sess = museJson(sessionRes.value.body);
    const vms = Array.isArray(sess.vms) ? sess.vms : [];
    const preferred = vms.find((v: any) => v?.is_preferred) || vms[0] || sess;
    vmId = String(preferred?.vm_id || sess.vm_id || preferred?.id || '').trim() || undefined;
    vmType = String(preferred?.vm_type || sess.vm_type || '').trim() || undefined;
    vmState = String(preferred?.vm_state || sess.vm_state || '').trim() || undefined;
    status = String(sess.status || '').trim() || undefined;
    const ep = String(preferred?.endpoint_url || sess.endpoint_url || '').trim();
    if (ep) {
      try { endpointHost = new URL(ep.replace(/^wss:/i, 'https:')).host; } catch { endpointHost = ep; }
    }
  }

  let quota: Record<string, any> | null = null;
  if (quotaRes.status === 'fulfilled' && quotaRes.value.status >= 200 && quotaRes.value.status < 300) {
    quota = parseMuseQuota(quotaRes.value.body);
  }

  const identity = identityRes.status === 'fulfilled' ? identityRes.value : null;

  const skills: MuseSkillSummary[] = skillsRaw.status === 'fulfilled' && skillsRaw.value
    ? unwrapMuseCollection(skillsRaw.value, ['skills', 'items', 'results']).map((row, idx) => {
        const isDisabled = Boolean(row.user_disabled ?? row.disabled);
        const enabled = isDisabled ? false : (row.enabled !== undefined ? Boolean(row.enabled) : true);
        return {
          id: String(row.id || row.skill_id || row.name || idx),
          name: String(row.name || row.title || row.id || 'Skill').trim(),
          ...(row.description || row.summary ? { description: String(row.description || row.summary).trim() } : {}),
          enabled,
        };
      }).filter(item => item.name)
    : [];

  const feed: MuseFeedItem[] = feedList.status === 'fulfilled' && Array.isArray(feedList.value)
    ? feedList.value
    : [];

  const spaces: MuseSpaceSummary[] = spacesRaw.status === 'fulfilled' && spacesRaw.value
    ? parseMuseSpaceSummaries(spacesRaw.value)
    : [];

  const sharedAgents = sharedRes.status === 'fulfilled' ? sharedRes.value : [];
  const podcasts = podcastsRes.status === 'fulfilled' ? podcastsRes.value : [];
  const mailboxObj = mailboxRaw.status === 'fulfilled' && mailboxRaw.value && typeof mailboxRaw.value === 'object'
    ? ((mailboxRaw.value as any).mailbox || mailboxRaw.value) as Record<string, any>
    : null;
  const emailMailbox = mailboxObj && (mailboxObj.address || mailboxObj.email || typeof mailboxObj.unread_count === 'number')
    ? {
        ...(mailboxObj.address || mailboxObj.email ? { address: String(mailboxObj.address || mailboxObj.email).trim() } : {}),
        ...(typeof (mailboxObj.unread_count ?? mailboxObj.unreadCount) === 'number'
          ? { unreadCount: Number(mailboxObj.unread_count ?? mailboxObj.unreadCount) }
          : {}),
      }
    : null;
  const recoveryObj = recoveryRaw.status === 'fulfilled' && recoveryRaw.value && typeof recoveryRaw.value === 'object'
    ? ((recoveryRaw.value as any).status && typeof (recoveryRaw.value as any).status === 'object'
        ? (recoveryRaw.value as any).status
        : recoveryRaw.value) as Record<string, any>
    : null;
  const recoveryStorage = recoveryObj && (recoveryObj.state || recoveryObj.status || recoveryObj.provider || recoveryObj.configured !== undefined)
    ? {
        status: String(recoveryObj.state || recoveryObj.status || (recoveryObj.configured ? 'configured' : 'unconfigured')).trim(),
        ...(recoveryObj.provider || recoveryObj.bucket
          ? { detail: [recoveryObj.provider, recoveryObj.bucket].filter(Boolean).join(' · ') }
          : {}),
      }
    : null;

  return { vmId, vmType, vmState, status, endpointHost, quota, identity, skills, feed, spaces, sharedAgents, podcasts, emailMailbox, recoveryStorage };
}

export type MuseVoiceOption = {
  id: string;
  name: string;
  description?: string;
  accent?: string;
  gender?: string;
  tone?: string;
};

export type MuseChatSearchHit = {
  id: string;
  sessionId?: string;
  sessionTitle?: string;
  role: string;
  text: string;
  snippet?: string;
  occurredAtMs?: number;
};

export type MuseMemoryHit = {
  id: string;
  uri?: string;
  summary: string;
  content?: string;
};

export type MuseSearchResults = {
  chats: MuseChatSearchHit[];
  files: MuseWorkspaceFile[];
  memories: MuseMemoryHit[];
};

export type MuseApprovalItem = {
  id: string;
  title: string;
  summary?: string;
  status: string;
  connector?: string;
  createdAtMs?: number;
  host?: string;
  sessionId?: string;
  threadId?: string;
  sessionScopeId?: string;
  scopeType?: string;
  approvalType?: string;
  permissionCaption?: string;
  detailSummary?: string;
  detailRows?: Array<{ label: string; value: string }>;
  decisionOptions?: string[];
  decisionOptionItems?: MuseApprovalDecisionOption[];
  alwaysScope?: string;
  candidates?: Array<{ credentialId: string; label: string }>;
  credentialSelectionRequired?: boolean;
  origin?: string;
  editableMessage?: { subject?: string; body?: string };
  messageRevision?: number;
};

export function parseMuseVoices(raw: unknown): { voices: MuseVoiceOption[]; sampleLine?: string } {
  const root = unwrapMuseObject(raw) || {};
  const sampleLine = typeof root.sample_line === 'string' && root.sample_line.trim()
    ? root.sample_line.trim()
    : undefined;
  const rows = [
    ...unwrapMuseCollection(root, ['voices', 'items', 'results']),
    ...(Array.isArray(root.suggested) ? (root.suggested.filter((v: unknown) => v && typeof v === 'object') as Record<string, unknown>[]) : []),
  ];
  const seen = new Set<string>();
  const voices: MuseVoiceOption[] = [];
  for (const row of rows) {
    const id = String(row.id || row.voice_id || row.value || '').trim();
    const name = String(row.name || row.label || row.title || id).trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const description = String(row.description || row.bio || '').trim() || undefined;
    const accent = String(row.accent || '').trim() || undefined;
    const gender = String(row.gender || '').trim() || undefined;
    const tone = String(row.tone || '').trim() || undefined;
    voices.push({
      id,
      name,
      ...(description ? { description } : {}),
      ...(accent ? { accent } : {}),
      ...(gender ? { gender } : {}),
      ...(tone ? { tone } : {}),
    });
  }
  return { voices, ...(sampleLine ? { sampleLine } : {}) };
}

export async function fetchMuseActiveVoice(
  accountId: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<string> {
  const res = await museRequestWithFallback(
    accountId,
    [
      { path: '/api/voice/active-voice', method: 'GET', body: null },
      { path: '/voice/active-voice', method: 'GET', body: null },
    ],
    gatewayRequest,
  );
  if (res.status < 200 || res.status >= 300) return '';
  const root = unwrapMuseObject(res.body) || {};
  return String(root.voice_id || root.voiceId || root.saved_voice_id || '').trim();
}

export async function listMuseAvailableVoices(
  accountId: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<{ voices: MuseVoiceOption[]; sampleLine?: string }> {
  const raw = await queryMuseFirstOk(
    accountId,
    [
      { path: '/api/voice/available-voices', method: 'GET', body: null },
      { path: '/api/voice/catalog?source=library&limit=50&offset=0&pin_selected=true', method: 'GET', body: null },
      { path: '/voice/available-voices', method: 'GET', body: null },
    ],
    gatewayRequest,
  );
  return raw ? parseMuseVoices(raw) : { voices: [] };
}

export async function setMuseActiveVoice(
  accountId: string,
  voiceId: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<void> {
  const cleanId = voiceId.trim();
  if (!cleanId) throw new Error(t('请选择有效音色。'));
  const payload = JSON.stringify({ voice_id: cleanId, source: 'settings' });
  const res = await museRequestWithFallback(
    accountId,
    [
      { path: '/api/voice/active-voice', method: 'POST', body: payload },
      { path: '/voice/active-voice', method: 'POST', body: payload },
    ],
    gatewayRequest,
  );
  if (res.status < 200 || res.status >= 300) {
    throw new Error(t('保存 Muse 音色失败（HTTP {0}）。', { '0': res.status || 0 }));
  }
}

export async function searchMuseWorkspace(
  accountId: string,
  query: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<MuseSearchResults> {
  const clean = query.trim();
  if (!clean) return { chats: [], files: [], memories: [] };
  const encodedQuery = encodeURIComponent(clean);
  const fsBody = JSON.stringify({ path: 'workspace', name: { contains: clean }, limit: 25, offset: 0 });
  const memBody = JSON.stringify({ query: clean, top_k: 8, limit: 8 });
  const [chatRes, fileRes, memRes] = await Promise.allSettled([
    museRequestWithFallback(
      accountId,
      [
        { path: `/chat/search?query=${encodedQuery}&limit=20&all_sessions=true`, method: 'GET', body: null },
        { path: `/api/chat/search?query=${encodedQuery}&limit=20&all_sessions=true`, method: 'GET', body: null },
      ],
      gatewayRequest,
    ),
    museRequestWithFallback(
      accountId,
      [
        { path: '/fs/search', method: 'POST', body: fsBody },
        { path: '/api/fs/search', method: 'POST', body: fsBody },
      ],
      gatewayRequest,
    ),
    museRequestWithFallback(
      accountId,
      [
        { path: '/memory/search', method: 'POST', body: memBody },
        { path: '/api/memory/search', method: 'POST', body: memBody },
      ],
      gatewayRequest,
    ),
  ]);

  const chatOk = chatRes.status === 'fulfilled' && chatRes.value.status >= 200 && chatRes.value.status < 300;
  const fileOk = fileRes.status === 'fulfilled' && fileRes.value.status >= 200 && fileRes.value.status < 300;
  const memOk = memRes.status === 'fulfilled' && memRes.value.status >= 200 && memRes.value.status < 300;
  if (!chatOk && !fileOk && !memOk) {
    throw new Error(t('搜索 Muse 工作区失败，请检查云端连接后重试。'));
  }

  const chats: MuseChatSearchHit[] = [];
  if (chatOk) {
    const root = unwrapMuseObject(chatRes.value.body) || {};
    const hits = Array.isArray(root.hits) ? root.hits : [];
    for (let i = 0; i < hits.length; i += 1) {
      const hit = hits[i];
      if (!hit || typeof hit !== 'object') continue;
      const ev = (hit.chat_event && typeof hit.chat_event === 'object' ? hit.chat_event : hit) as Record<string, unknown>;
      const payload = (ev.payload && typeof ev.payload === 'object' ? ev.payload : {}) as Record<string, unknown>;
      const session = (hit.session && typeof hit.session === 'object' ? hit.session : {}) as Record<string, unknown>;
      const text = String(ev.display_text || payload.content || hit.snippet || '').trim();
      if (!text) continue;
      const sessionId = String(ev.session_id || session.session_id || '').trim() || undefined;
      const sessionTitle = String(session.title || '').trim() || undefined;
      const occurredAtMs = museEpochMs(ev.occurred_at_ms ?? ev.occurred_at) || undefined;
      chats.push({
        id: String(ev.message_id || ev.seq || i),
        ...(sessionId ? { sessionId } : {}),
        ...(sessionTitle ? { sessionTitle } : {}),
        role: String(ev.role || 'assistant'),
        text,
        ...(typeof hit.snippet === 'string' && hit.snippet.trim() ? { snippet: hit.snippet.trim() } : {}),
        ...(occurredAtMs ? { occurredAtMs } : {}),
      });
    }
  }

  const files: MuseWorkspaceFile[] = fileOk
    ? parseMuseWorkspaceEntries(fileRes.value.body, 'workspace', 'workspace')
    : [];

  const memories: MuseMemoryHit[] = [];
  if (memOk) {
    const rows = unwrapMuseCollection(memRes.value.body, ['hits', 'items', 'results', 'memories']);
    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i];
      const uri = String(row.memory_uri || row.uri || '').trim() || undefined;
      const content = String(row.content_markdown || row.content || row.text || '').trim() || undefined;
      const summary = String(row.summary || row.snippet || content || uri || '').trim();
      if (!summary) continue;
      memories.push({
        id: String(row.id || uri || i),
        ...(uri ? { uri } : {}),
        summary,
        ...(content ? { content } : {}),
      });
    }
  }

  return { chats, files, memories };
}

export function parseMuseApprovals(raw: unknown): MuseApprovalItem[] {
  const rows = unwrapMuseCollection(raw, ['pending_approvals', 'pending', 'approvals', 'items', 'results']);
  const out: MuseApprovalItem[] = [];
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    const id = String(row.approval_id || row.id || '').trim();
    if (!id) continue;
    const parsedPrompt = parseMuseApprovalObject(row, 'account');
    const title = parsedPrompt?.title || String(row.title || row.action || row.tool || row.connector || id).trim();
    const summary = parsedPrompt?.detailSummary || String(row.summary || row.description || row.reason || row.url || '').trim() || undefined;
    const status = String(row.status || row.state || 'pending').trim();
    const connector = parsedPrompt?.host || String(row.connector || row.connector_slug || row.domain || '').trim() || undefined;
    const createdAtMs = museEpochMs(row.requested_at_ms ?? row.created_at_ms ?? row.created_at) || undefined;
    out.push({
      id,
      title,
      ...(summary ? { summary } : {}),
      status,
      ...(connector ? { connector } : {}),
      ...(createdAtMs ? { createdAtMs } : {}),
      ...(parsedPrompt?.host ? { host: parsedPrompt.host } : {}),
      ...(parsedPrompt?.sessionId ? { sessionId: parsedPrompt.sessionId } : {}),
      ...(parsedPrompt?.threadId ? { threadId: parsedPrompt.threadId } : {}),
      ...(parsedPrompt?.sessionScopeId ? { sessionScopeId: parsedPrompt.sessionScopeId } : {}),
      ...(parsedPrompt?.scopeType ? { scopeType: parsedPrompt.scopeType } : {}),
      ...(parsedPrompt?.approvalType ? { approvalType: parsedPrompt.approvalType } : {}),
      ...(parsedPrompt?.permissionCaption ? { permissionCaption: parsedPrompt.permissionCaption } : {}),
      ...(parsedPrompt?.detailSummary ? { detailSummary: parsedPrompt.detailSummary } : {}),
      ...(parsedPrompt?.detailRows ? { detailRows: parsedPrompt.detailRows } : {}),
      ...(parsedPrompt?.decisionOptions ? { decisionOptions: parsedPrompt.decisionOptions } : {}),
      ...(parsedPrompt?.decisionOptionItems ? { decisionOptionItems: parsedPrompt.decisionOptionItems } : {}),
      ...(parsedPrompt?.alwaysScope ? { alwaysScope: parsedPrompt.alwaysScope } : {}),
      ...(parsedPrompt?.candidates ? { candidates: parsedPrompt.candidates } : {}),
      ...(parsedPrompt?.credentialSelectionRequired ? { credentialSelectionRequired: true } : {}),
      ...(parsedPrompt?.origin ? { origin: parsedPrompt.origin } : {}),
      ...(parsedPrompt?.editableMessage ? { editableMessage: parsedPrompt.editableMessage } : {}),
      ...(typeof parsedPrompt?.messageRevision === 'number' ? { messageRevision: parsedPrompt.messageRevision } : {}),
    });
  }
  return out;
}

export async function listMuseApprovals(
  accountId: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
  opts?: { throwOnError?: boolean },
): Promise<MuseApprovalItem[]> {
  const res = await museServiceGatewayRequest(accountId, 'sentinel', '/approvals', 'GET', null, gatewayRequest);
  if (res.status < 200 || res.status >= 300) {
    if (opts?.throwOnError) {
      throw new Error(`HTTP ${res.status || 0}`);
    }
    return [];
  }
  return parseMuseApprovals(res.body);
}

function extractMuseErrorDetail(body: string): string {
  const raw = String(body || '').trim();
  if (!raw) return '';
  const parsed = museJson(raw);
  const candidate = String(
    parsed.error?.message || parsed.error || parsed.message || parsed.detail || parsed.reason || '',
  ).trim();
  if (candidate && candidate !== '[object Object]') return candidate.slice(0, 180);
  if (!raw.startsWith('<') && !raw.startsWith('{') && raw.length <= 140) return raw;
  return '';
}

export async function decideMuseApproval(
  accountId: string,
  approvalId: string,
  decision: string,
  gatewayOrOpts: MuseModule['gatewayRequest'] | { credentialId?: string; expectedMessageRevision?: number; alwaysScope?: string } = museNative.gatewayRequest,
  gatewayOverride?: MuseModule['gatewayRequest'],
): Promise<void> {
  const customGateway = typeof gatewayOrOpts === 'function' ? gatewayOrOpts : (gatewayOverride || museNative.gatewayRequest);
  const opts = typeof gatewayOrOpts === 'function' ? {} : (gatewayOrOpts || {});
  const normalizedDecision = decision === 'approve' ? 'allow_once' : decision;
  const isAlwaysDecision = normalizedDecision === 'allow_always' || normalizedDecision === 'deny_always';
  const rawScope = typeof opts.alwaysScope === 'string' ? opts.alwaysScope.trim() : '';
  const cleanScope = rawScope && rawScope !== '[object Object]' && rawScope !== 'entity' ? rawScope : '';
  const validRevision = typeof opts.expectedMessageRevision === 'number'
    && Number.isInteger(opts.expectedMessageRevision)
    && opts.expectedMessageRevision >= 0
    ? opts.expectedMessageRevision
    : undefined;

  const payload: Record<string, unknown> = {
    approval_id: approvalId,
    decision: normalizedDecision,
    notification_channel: 'ui',
  };
  if (isAlwaysDecision) {
    const scopeVal = cleanScope || 'destination_domain';
    payload.always_scope = scopeVal;
    if (normalizedDecision === 'allow_always') {
      payload.allow_always_scope = scopeVal;
    }
  }
  if (opts.credentialId) payload.credential_id = opts.credentialId;
  if (validRevision !== undefined) payload.expected_message_revision = validRevision;

  const decidePath = `/approvals/${encodeURIComponent(approvalId)}/decide`;
  let res = await museServiceGatewayRequest(
    accountId,
    'sentinel',
    decidePath,
    'POST',
    JSON.stringify(payload),
    customGateway,
  );
  if (res.status >= 200 && res.status < 300) return;

  const hasExtraFields =
    'expected_message_revision' in payload
    || 'allow_always_scope' in payload
    || 'always_scope' in payload;
  if ([500, 400, 422].includes(res.status) && hasExtraFields) {
    const minimalPayload: Record<string, unknown> = {
      approval_id: approvalId,
      decision: normalizedDecision,
      notification_channel: 'ui',
      ...(opts.credentialId ? { credential_id: opts.credentialId } : {}),
      ...(isAlwaysDecision && cleanScope ? { always_scope: cleanScope } : {}),
    };
    res = await museServiceGatewayRequest(
      accountId,
      'sentinel',
      decidePath,
      'POST',
      JSON.stringify(minimalPayload),
      customGateway,
    );
    if (res.status >= 200 && res.status < 300) return;
  }

  if ([404, 409, 410, 500].includes(res.status)) {
    const pending = await listMuseApprovals(accountId, customGateway, { throwOnError: true }).catch(() => null);
    if (Array.isArray(pending) && !pending.some(ap => ap.id === approvalId)) {
      return;
    }
  }

  const detail = extractMuseErrorDetail(res.body);
  throw new Error(
    detail
      ? t('处理 Muse 审批失败（HTTP {0}）：{1}', { '0': res.status || 0, '1': detail })
      : t('处理 Muse 审批失败（HTTP {0}）。', { '0': res.status || 0 }),
  );
}

export async function setMuseWidgetState(
  accountId: string,
  widgetId: string,
  state: Record<string, unknown>,
  baseVersion = 0,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<void> {
  const cleanWidget = widgetId.trim();
  if (!accountId || !cleanWidget) return;
  const mutationId = `m-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  const body = JSON.stringify({
    widget_id: cleanWidget,
    base_version: baseVersion,
    mutation_id: mutationId,
    state,
  });
  await museRequestWithFallback(
    accountId,
    [
      { service: 'daemon', path: '/widgets/state', method: 'POST', body },
      { service: 'daemon', path: '/widgets/state-patch', method: 'POST', body },
    ],
    gatewayRequest,
  );
}

export async function revokeMusePermission(
  accountId: string,
  permissionId: string,
  kind?: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<void> {
  const res = await museServiceGatewayRequest(
    accountId,
    'sentinel',
    '/permissions/revoke',
    'POST',
    JSON.stringify({ permission_id: permissionId, ...(kind ? { kind } : {}) }),
    gatewayRequest,
  );
  if (res.status < 200 || res.status >= 300) {
    throw new Error(t('撤销 Muse 权限失败（HTTP {0}）。', { '0': res.status || 0 }));
  }
}

export async function createMuseWorkspaceFolder(
  accountId: string,
  folderPath: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<void> {
  const relPath = normalizeMuseFsRelPath(folderPath);
  const payload = JSON.stringify({ path: relPath, recursive: true });
  const res = await museRequestWithFallback(
    accountId,
    [
      { path: '/fs/mkdir', method: 'POST', body: payload },
      { path: '/api/fs/mkdir', method: 'POST', body: payload },
    ],
    gatewayRequest,
  );
  if (res.status < 200 || res.status >= 300) {
    throw new Error(t('新建 Muse 文件夹失败（HTTP {0}）。', { '0': res.status || 0 }));
  }
}

export async function writeMuseWorkspaceTextFile(
  accountId: string,
  filePath: string,
  text: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<void> {
  const relPath = normalizeMuseFsRelPath(filePath);
  const payload = JSON.stringify({ path: relPath, text, overwrite: true, append: false, create_parent: true });
  const res = await museRequestWithFallback(
    accountId,
    [
      { path: '/fs/write', method: 'POST', body: payload },
      { path: '/api/fs/write', method: 'POST', body: payload },
    ],
    gatewayRequest,
  );
  if (res.status < 200 || res.status >= 300) {
    throw new Error(t('保存 Muse 文件失败（HTTP {0}）。', { '0': res.status || 0 }));
  }
}

export async function renameMuseWorkspaceEntry(
  accountId: string,
  source: string,
  destination: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<void> {
  const payload = JSON.stringify({
    source: normalizeMuseFsRelPath(source),
    destination: normalizeMuseFsRelPath(destination),
    create_parent: true,
  });
  const res = await museRequestWithFallback(
    accountId,
    [
      { path: '/fs/rename', method: 'POST', body: payload },
      { path: '/api/fs/rename', method: 'POST', body: payload },
    ],
    gatewayRequest,
  );
  if (res.status < 200 || res.status >= 300) {
    throw new Error(t('重命名 Muse 文件失败（HTTP {0}）。', { '0': res.status || 0 }));
  }
}

export async function deleteMuseWorkspaceEntry(
  accountId: string,
  targetPath: string,
  recursive: boolean,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<void> {
  const payload = JSON.stringify({ path: normalizeMuseFsRelPath(targetPath), recursive });
  const res = await museRequestWithFallback(
    accountId,
    [
      { path: '/fs/delete', method: 'POST', body: payload },
      { path: '/api/fs/delete', method: 'POST', body: payload },
    ],
    gatewayRequest,
  );
  if (res.status < 200 || res.status >= 300) {
    throw new Error(t('删除 Muse 文件失败（HTTP {0}）。', { '0': res.status || 0 }));
  }
}

export async function pinMuseSession(
  accountId: string,
  sessionId: string,
  pinned: boolean,
  gatewayReq: (acc: string, path: string, method: string, body?: string | null) => Promise<{ status: number; body: string }> = museNative.gatewayRequest,
): Promise<void> {
  const cleanId = String(sessionId || '').trim();
  if (!cleanId) throw new Error('Muse 会话 ID 无效。');
  const action = pinned ? 'pin' : 'unpin';
  const rpcMethod = `/api/session/${action}`;
  const payload = JSON.stringify({ method: rpcMethod, session_id: cleanId });
  let res = await gatewayReq(accountId, `/session/${action}`, 'POST', payload);
  if ([400, 404, 405, 501].includes(res.status)) {
    res = await gatewayReq(accountId, `/api/session/${action}`, 'POST', payload);
  }
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`Muse ${pinned ? '置顶' : '取消置顶'}会话失败（HTTP ${res.status}）`);
  }
}

export async function renameMuseSession(
  accountId: string,
  sessionId: string,
  title: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<void> {
  const cleanTitle = title.trim();
  if (!cleanTitle) throw new Error(t('请输入会话名称。'));
  const payload = JSON.stringify({ session_id: sessionId, title: cleanTitle });
  const res = await museRequestWithFallback(
    accountId,
    [
      { path: '/session/rename', method: 'POST', body: payload },
      { path: '/api/session/rename', method: 'POST', body: payload },
    ],
    gatewayRequest,
  );
  if (res.status < 200 || res.status >= 300) {
    throw new Error(t('重命名 Muse 分会话失败（HTTP {0}）。', { '0': res.status || 0 }));
  }
}

export async function toggleMuseSkill(
  accountId: string,
  name: string,
  disabled: boolean,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<void> {
  const payload = JSON.stringify({ name, disabled });
  const res = await museRequestWithFallback(
    accountId,
    [
      { path: '/skills/set-disabled', method: 'POST', body: payload },
      { path: '/api/skills/set-disabled', method: 'POST', body: payload },
    ],
    gatewayRequest,
  );
  if (res.status < 200 || res.status >= 300) {
    throw new Error(t('更新 Muse 技能状态失败（HTTP {0}）。', { '0': res.status || 0 }));
  }
}

export async function consolidateMuseMemory(
  accountId: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<void> {
  const res = await museRequestWithFallback(
    accountId,
    [
      { path: '/memory/consolidate', method: 'POST', body: '{}' },
      { path: '/api/memory/consolidate', method: 'POST', body: '{}' },
    ],
    gatewayRequest,
  );
  if (res.status < 200 || res.status >= 300) {
    throw new Error(t('整理 Muse 记忆失败（HTTP {0}）。', { '0': res.status || 0 }));
  }
}

function makeMuseIdempotencyKey(): string {
  return `ios-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export async function submitMuseCredentialCapture(
  accountId: string,
  params: {
    pageUrl: string;
    capture: 'sign_in' | 'verification_code';
    authMethod?: 'login' | 'email' | 'otp';
    username?: string;
    password?: string;
    verificationCode?: string;
    credentialId?: string;
    operation?: 'insert' | 'update';
    sessionId?: string;
    captureAuthorization?: string;
  },
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<{ credentialId: string }> {
  const capture = params.capture === 'verification_code' ? 'verification_code' : 'sign_in';
  const authMethod = params.authMethod || (capture === 'verification_code' ? 'otp' : 'login');
  const fields: Array<{ name: string; value: string; protected: boolean }> = [];
  if (capture === 'verification_code') {
    const code = String(params.verificationCode || '').trim();
    if (!code) throw new Error(t('请输入验证码。'));
    fields.push({ name: 'verification_code', value: code, protected: true });
  } else {
    const user = String(params.username || '').trim();
    if (user) fields.push({ name: 'username', value: user, protected: true });
    if (authMethod === 'login') {
      const pass = String(params.password || '');
      if (!pass) throw new Error(t('请输入密码。'));
      fields.push({ name: 'password', value: pass, protected: true });
    } else if (!user) {
      throw new Error(t('请输入账号或邮箱。'));
    }
  }
  const isUpdate = params.operation === 'update' && Boolean(params.credentialId);
  const bodyObj: Record<string, unknown> = isUpdate
    ? {
        page_url: params.pageUrl || '',
        credential_id: params.credentialId,
        auth_method: authMethod,
        fields,
        lifetime: 'persist',
      }
    : {
        page_url: params.pageUrl || '',
        idempotency_key: makeMuseIdempotencyKey(),
        label: null,
        auth_method: authMethod,
        fields,
        lifetime: capture === 'verification_code' ? 'on_read' : 'persist',
        ...(params.sessionId ? { session_id: params.sessionId } : {}),
        ...(params.captureAuthorization ? { capture_authorization: params.captureAuthorization } : {}),
      };
  const res = await museServiceGatewayRequest(
    accountId,
    'authd',
    '/v1/credentials/capture',
    isUpdate ? 'PUT' : 'POST',
    JSON.stringify(bodyObj),
    gatewayRequest,
  );
  if (res.status < 200 || res.status >= 300) {
    throw new Error(t('提交 Muse 安全凭证失败（HTTP {0}）。', { '0': res.status || 0 }));
  }
  const root = unwrapMuseObject(res.body) || {};
  const credentialId = String(root.credential_id || root.credentialId || root.id || params.credentialId || '').trim();
  return { credentialId };
}

export async function notifyMuseCredentialCaptureCompleted(
  accountId: string,
  params: { approvalId?: string; credentialId: string },
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<void> {
  const payload: Record<string, unknown> = { credential_id: params.credentialId };
  if (params.approvalId) payload.approval_id = params.approvalId;
  const res = await museServiceGatewayRequest(
    accountId,
    'daemon',
    '/widgets/credential-capture-completed',
    'POST',
    JSON.stringify(payload),
    gatewayRequest,
  );
  if (res.status < 200 || res.status >= 300) {
    throw new Error(t('通知 Muse 凭证完成状态失败（HTTP {0}）。', { '0': res.status || 0 }));
  }
}

export async function submitMuseApiKeyAuth(
  accountId: string,
  params: {
    provider: string;
    key: string;
    sessionId?: string;
    url?: string;
    connectorSpec?: Record<string, unknown>;
    dynamicCredentialSpec?: Record<string, unknown>;
  },
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<void> {
  const cleanKey = params.key.trim();
  if (!cleanKey) throw new Error(t('请输入 API Key。'));
  const { parseMuseApiKeyLinkUrl } = await import('./museEvents');
  const parsedUrl = (!params.connectorSpec && !params.dynamicCredentialSpec && params.url)
    ? parseMuseApiKeyLinkUrl(params.url)
    : null;
  const connectorSpec = params.connectorSpec || parsedUrl?.connectorSpec;
  const dynamicSpec = params.dynamicCredentialSpec || parsedUrl?.dynamicCredentialSpec;

  if (connectorSpec) {
    const res = await museServiceGatewayRequest(
      accountId,
      'authd',
      '/v1/custom-connectors/register',
      'POST',
      JSON.stringify({
        connector: connectorSpec,
        api_key: { key: cleanKey },
        replace_existing: true,
        ...(params.sessionId ? { session_id: params.sessionId } : {}),
      }),
      gatewayRequest,
    );
    if (res.status < 200 || res.status >= 300) {
      throw new Error(t('提交 Muse API Key 失败（HTTP {0}）。', { '0': res.status || 0 }));
    }
    return;
  }

  if (dynamicSpec) {
    const rawCreds = Array.isArray(dynamicSpec.credentials) ? dynamicSpec.credentials : [];
    const credentials = rawCreds.length
      ? rawCreds.map((item: any) => ({
          name: String(item?.name || 'api_key').trim() || 'api_key',
          type: String(item?.type || 'api_key').trim() || 'api_key',
          ...(item?.placement !== undefined ? { placement: item.placement } : {}),
          value: cleanKey,
        }))
      : [{ name: 'api_key', type: 'api_key', value: cleanKey }];
    const res = await museServiceGatewayRequest(
      accountId,
      'authd',
      '/v1/credentials/register',
      'POST',
      JSON.stringify({
        name: String(dynamicSpec.name || params.provider || 'api_key').trim(),
        domains: Array.isArray(dynamicSpec.domains) ? dynamicSpec.domains : [],
        credentials,
      }),
      gatewayRequest,
    );
    if (res.status < 200 || res.status >= 300) {
      throw new Error(t('提交 Muse API Key 失败（HTTP {0}）。', { '0': res.status || 0 }));
    }
    return;
  }

  const callbackBody = JSON.stringify({
    provider: parsedUrl?.serviceName || params.provider,
    key: cleanKey,
    ...(params.sessionId ? { session_id: params.sessionId } : {}),
  });
  const res = await museRequestWithFallback(
    accountId,
    [
      { service: 'authd', path: '/api_key_auth/callback', method: 'POST', body: callbackBody },
      { service: 'authd', path: '/v1/api-key-auth/callback', method: 'POST', body: callbackBody },
      { service: 'authd', path: '/api/api_key_auth/callback', method: 'POST', body: callbackBody },
    ],
    gatewayRequest,
  );
  if (res.status < 200 || res.status >= 300) {
    throw new Error(t('提交 Muse API Key 失败（HTTP {0}）。', { '0': res.status || 0 }));
  }
}

export type MuseBrowserTaskDetail = {
  taskId: string;
  sessionId?: string;
  presentedTaskId?: string;
  activeTabTitle?: string;
  activeTabUrl?: string;
  controlOwner?: string;
  takeoverId?: string;
  controlExpiresAtMs?: number;
};

export async function listMuseBrowserTasks(
  accountId: string,
  sessionId?: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<import('./museEvents').MuseBrowserTaskSummary[]> {
  const { museEventBrowserTasks, museHistoryEvents } = await import('./museEvents');
  const calls: Array<Promise<{ status: number; body: string }>> = [
    museServiceGatewayRequest(accountId, 'daemon', '/api/computer/context', 'GET', null, gatewayRequest),
    museServiceGatewayRequest(accountId, 'daemon', '/api/browser-task', 'GET', null, gatewayRequest),
    museServiceGatewayRequest(accountId, 'daemon', '/api/browser-tasks', 'GET', null, gatewayRequest),
    museServiceGatewayRequest(accountId, 'daemon', '/browser-task', 'GET', null, gatewayRequest),
  ];
  const cleanSession = String(sessionId || '').trim();
  if (cleanSession && !isMuseLazySessionId(cleanSession)) {
    calls.push(
      museServiceGatewayRequest(
        accountId,
        'daemon',
        `/chat/history?session_id=${encodeURIComponent(cleanSession)}&limit=30`,
        'GET',
        null,
        gatewayRequest,
      ),
    );
  }
  const results = await Promise.allSettled(calls);
  const merged = new Map<string, import('./museEvents').MuseBrowserTaskSummary>();
  for (const res of results) {
    if (res.status !== 'fulfilled' || res.value.status < 200 || res.value.status >= 300) continue;
    const parsed = museJson(res.value.body);
    for (const task of museEventBrowserTasks(parsed)) {
      merged.set(task.taskId, { ...(merged.get(task.taskId) || {}), ...task });
    }
    for (const ev of museHistoryEvents(parsed)) {
      for (const task of museEventBrowserTasks(ev)) {
        merged.set(task.taskId, { ...(merged.get(task.taskId) || {}), ...task });
      }
    }
  }
  return Array.from(merged.values()).sort((a, b) => {
    const aRunning = /running|active|live|takeover/i.test(a.status) ? 1 : 0;
    const bRunning = /running|active|live|takeover/i.test(b.status) ? 1 : 0;
    if (aRunning !== bRunning) return bRunning - aRunning;
    return (b.updatedAtMs || 0) - (a.updatedAtMs || 0);
  });
}

export async function getMuseBrowserTask(
  accountId: string,
  taskId: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<MuseBrowserTaskDetail | null> {
  const cleanTaskId = String(taskId || '').trim();
  if (!cleanTaskId) return null;
  const encoded = encodeURIComponent(cleanTaskId);
  const res = await museRequestWithFallback(
    accountId,
    [
      { service: 'daemon', path: `/api/browser-task/${encoded}`, method: 'GET', body: null },
      { service: 'daemon', path: `/browser-task/${encoded}`, method: 'GET', body: null },
    ],
    gatewayRequest,
  );
  if (res.status < 200 || res.status >= 300) return null;
  const root = unwrapMuseObject(res.body) || {};
  const tab = root.active_tab && typeof root.active_tab === 'object' ? root.active_tab as Record<string, any> : {};
  const lease = root.lease && typeof root.lease === 'object' ? root.lease as Record<string, any> : {};
  return {
    taskId: String(lease.task_id || root.task_id || cleanTaskId),
    sessionId: String(root.session_id || root.sessionId || '').trim() || undefined,
    presentedTaskId: String(root.presented_task_id || root.presentedTaskId || '').trim() || undefined,
    activeTabTitle: String(tab.title || root.title || '').trim() || undefined,
    activeTabUrl: String(tab.url || root.url || '').trim() || undefined,
    controlOwner: String(lease.control_owner || root.control_owner || '').trim() || undefined,
    takeoverId: String(lease.takeover_id || root.takeover_id || root.takeoverId || '').trim() || undefined,
    controlExpiresAtMs: Number(lease.control_expires_at_ms || root.control_expires_at_ms) || undefined,
  };
}

function makeMuseUuid(): string {
  const hex = () => Math.floor(Math.random() * 0x10000).toString(16).padStart(4, '0');
  return `${hex()}${hex()}-${hex()}-4${hex().slice(1)}-${(8 + (Math.floor(Math.random() * 4))).toString(16)}${hex().slice(1)}-${hex()}${hex()}${hex()}`;
}

function extractMuseHttpErrorDetail(body: string): string {
  const raw = String(body || '').trim();
  if (!raw) return '';
  try {
    const parsed = JSON.parse(raw) as Record<string, any>;
    const msg = parsed?.error?.message
      || (typeof parsed?.error === 'string' ? parsed.error : '')
      || parsed?.message
      || parsed?.detail
      || parsed?.reason
      || '';
    if (typeof msg === 'string' && msg.trim()) return msg.trim().slice(0, 180);
  } catch {
    // Plain text error body
  }
  return raw.replace(/\s+/g, ' ').slice(0, 180);
}

export async function leaseMuseCloudBrowser(
  accountId: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
  opts?: { sessionId?: string; url?: string; viewer?: { width: number; height: number; device_pixel_ratio?: number } },
): Promise<{ taskId?: string }> {
  const leaseId = makeMuseUuid();
  const targetUrl = String(opts?.url || '').trim();
  const viewerSpec = opts?.viewer && opts.viewer.width > 0 && opts.viewer.height > 0
    ? {
        width: Math.round(opts.viewer.width),
        height: Math.round(opts.viewer.height),
        ...(opts.viewer.device_pixel_ratio ? { device_pixel_ratio: opts.viewer.device_pixel_ratio } : {}),
      }
    : undefined;
  // Muse daemon `/api/browser/lease` strictly rejects unknown fields like `session_id` or `url`
  // (only accepts `lease_id` and/or `viewer`). Keep alternate body shapes strictly compliant.
  const leaseBodyWithViewer = JSON.stringify({
    lease_id: leaseId,
    ...(viewerSpec ? { viewer: viewerSpec } : {}),
  });
  const leaseBodyIdOnly = JSON.stringify({
    lease_id: leaseId,
  });
  const leaseBodyEmpty = JSON.stringify({});
  const taskFallbackBody = JSON.stringify({
    lease_id: leaseId,
    url: targetUrl || 'about:blank',
  });
  const candidates: Array<{ service: string; path: string; method: 'POST'; body: string }> = [
    { service: 'daemon', path: '/api/browser/lease', method: 'POST', body: leaseBodyWithViewer },
    ...(viewerSpec ? [{ service: 'daemon', path: '/api/browser/lease', method: 'POST' as const, body: leaseBodyIdOnly }] : []),
    { service: 'daemon', path: '/api/browser/lease', method: 'POST', body: leaseBodyEmpty },
    { service: 'daemon', path: '/api/browser-task', method: 'POST', body: taskFallbackBody },
    { service: 'daemon', path: '/browser/lease', method: 'POST', body: leaseBodyIdOnly },
  ];
  let firstErrorRes: { status: number; body: string } | null = null;
  let lastRes: { status: number; body: string } = { status: 0, body: '' };
  for (const c of candidates) {
    const res = await museServiceGatewayRequest(accountId, c.service, c.path, c.method, c.body, gatewayRequest);
    lastRes = res;
    if (res.status >= 200 && res.status < 300) {
      const root = unwrapMuseObject(res.body) || {};
      const taskObj = root.task && typeof root.task === 'object' ? root.task as Record<string, any> : {};
      const leaseObj = root.lease && typeof root.lease === 'object' ? root.lease as Record<string, any> : {};
      const taskId = String(
        root.browser_task_id
        || root.task_id
        || taskObj.browser_task_id
        || taskObj.task_id
        || leaseObj.browser_task_id
        || leaseObj.task_id
        || '',
      ).trim() || undefined;
      return { taskId };
    }
    if (!firstErrorRes && res.status === 400 && res.body) {
      firstErrorRes = res;
    }
    if (![400, 404, 405, 501].includes(res.status)) break;
  }
  const reported = firstErrorRes || lastRes;
  const detail = extractMuseHttpErrorDetail(reported.body);
  const baseMsg = t('启动 Muse 云端浏览器失败（HTTP {0}）。', { '0': reported.status || 0 });
  throw new Error(detail ? `${baseMsg} ${detail}` : baseMsg);
}

export async function presentMuseBrowserTask(
  accountId: string,
  taskId: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
  viewer?: { width: number; height: number; device_pixel_ratio?: number },
): Promise<void> {
  const encoded = encodeURIComponent(taskId);
  const body = JSON.stringify({ task_id: taskId, ...(viewer ? { viewer } : {}) });
  const res = await museRequestWithFallback(
    accountId,
    [
      { service: 'daemon', path: `/api/browser-task/${encoded}/present`, method: 'POST', body },
      { service: 'daemon', path: `/browser-task/${encoded}/present`, method: 'POST', body },
    ],
    gatewayRequest,
  );
  if (res.status < 200 || res.status >= 300) {
    throw new Error(t('激活 Muse 云端浏览器视图失败（HTTP {0}）。', { '0': res.status || 0 }));
  }
}

export async function resizeMuseBrowserViewer(
  accountId: string,
  taskId: string,
  width: number,
  height: number,
  dpr = 2,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<void> {
  const encoded = encodeURIComponent(taskId);
  const body = JSON.stringify({
    task_id: taskId,
    viewer: {
      width: Math.max(320, Math.round(width)),
      height: Math.max(240, Math.round(height)),
      device_pixel_ratio: dpr,
    },
  });
  await museServiceGatewayRequest(accountId, 'daemon', `/api/browser-task/${encoded}/viewer`, 'PATCH', body, gatewayRequest).catch(() => undefined);
}

export async function takeoverMuseBrowserTask(
  accountId: string,
  taskId: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<{ takeoverId?: string; controlExpiresAtMs?: number }> {
  const encoded = encodeURIComponent(taskId);
  const body = JSON.stringify({ task_id: taskId });
  const res = await museRequestWithFallback(
    accountId,
    [
      { service: 'daemon', path: `/api/browser-task/${encoded}/takeover`, method: 'POST', body },
      { service: 'daemon', path: `/browser-task/${encoded}/takeover`, method: 'POST', body },
    ],
    gatewayRequest,
  );
  if (res.status < 200 || res.status >= 300) {
    throw new Error(t('接管 Muse 云端浏览器失败（HTTP {0}）。', { '0': res.status || 0 }));
  }
  const root = unwrapMuseObject(res.body) || {};
  const lease = root.lease && typeof root.lease === 'object' ? root.lease as Record<string, any> : {};
  const takeoverId = String(lease.takeover_id || root.takeover_id || root.takeoverId || '').trim() || undefined;
  const controlExpiresAtMs = Number(lease.control_expires_at_ms || root.control_expires_at_ms) || undefined;
  return { takeoverId, ...(controlExpiresAtMs ? { controlExpiresAtMs } : {}) };
}

export async function heartbeatMuseBrowserTakeover(
  accountId: string,
  taskId: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<void> {
  const encoded = encodeURIComponent(taskId);
  const body = JSON.stringify({ task_id: taskId });
  await museServiceGatewayRequest(accountId, 'daemon', `/api/browser-task/${encoded}/heartbeat`, 'POST', body, gatewayRequest).catch(() => undefined);
}

export async function releaseMuseBrowserTask(
  accountId: string,
  taskId: string,
  takeoverId?: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<void> {
  const encoded = encodeURIComponent(taskId);
  const body = JSON.stringify({ task_id: taskId, ...(takeoverId ? { takeover_id: takeoverId } : {}) });
  const res = await museRequestWithFallback(
    accountId,
    [
      { service: 'daemon', path: `/api/browser-task/${encoded}/release`, method: 'POST', body },
      { service: 'daemon', path: `/browser-task/${encoded}/release`, method: 'POST', body },
    ],
    gatewayRequest,
  );
  if (res.status < 200 || res.status >= 300) {
    throw new Error(t('释放 Muse 云端浏览器控制权失败（HTTP {0}）。', { '0': res.status || 0 }));
  }
}

export async function closeMuseBrowserTask(
  accountId: string,
  taskId: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<void> {
  const encoded = encodeURIComponent(taskId);
  const body = JSON.stringify({ task_id: taskId });
  const res = await museRequestWithFallback(
    accountId,
    [
      { service: 'daemon', path: `/api/browser-task/${encoded}/close`, method: 'POST', body },
      { service: 'daemon', path: `/browser-task/${encoded}/close`, method: 'POST', body },
    ],
    gatewayRequest,
  );
  if (res.status < 200 || res.status >= 300) {
    throw new Error(t('关闭 Muse 云端浏览器失败（HTTP {0}）。', { '0': res.status || 0 }));
  }
}

export async function pasteMuseBrowserClipboard(
  accountId: string,
  taskId: string,
  text: string,
  takeoverId?: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<boolean> {
  const encoded = encodeURIComponent(taskId);
  const body = JSON.stringify({
    task_id: taskId,
    ...(takeoverId ? { expected_takeover_id: takeoverId } : {}),
    operation_id: `paste-${Date.now()}`,
    text,
  });
  const res = await museServiceGatewayRequest(
    accountId,
    'daemon',
    `/api/browser-task/${encoded}/clipboard/paste`,
    'POST',
    body,
    gatewayRequest,
  );
  return res.status >= 200 && res.status < 300;
}

export async function fetchMuseBrowserPreview(
  accountId: string,
  opts: { taskId?: string; sha256?: string; actionId?: string },
): Promise<string | null> {
  if (typeof museNative.gatewayBinaryBase64 !== 'function') return null;
  const paths: string[] = [];
  if (opts.taskId && opts.sha256) {
    paths.push(`/api/computer/previews/${encodeURIComponent(opts.taskId)}/${encodeURIComponent(opts.sha256)}`);
  }
  if (opts.actionId) {
    paths.push(`/api/browser-activity/actions/${encodeURIComponent(opts.actionId)}/snapshot`);
  }
  for (const reqPath of paths) {
    try {
      const res = await museNative.gatewayBinaryBase64(accountId, reqPath, 'GET', null, 'daemon');
      if (res && res.status >= 200 && res.status < 300 && res.dataBase64) {
        return `data:${res.mimeType || 'image/webp'};base64,${res.dataBase64}`;
      }
    } catch { /* try next snapshot endpoint */ }
  }
  return null;
}

export async function stopMuseBrowserTask(
  accountId: string,
  taskId: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<void> {
  const encoded = encodeURIComponent(taskId);
  const body = JSON.stringify({ task_id: taskId });
  const res = await museRequestWithFallback(
    accountId,
    [
      { service: 'daemon', path: `/api/browser-task/${encoded}/stop`, method: 'POST', body },
      { service: 'daemon', path: `/browser-task/${encoded}/stop`, method: 'POST', body },
    ],
    gatewayRequest,
  );
  if (res.status < 200 || res.status >= 300) {
    throw new Error(t('停止 Muse 浏览器任务失败（HTTP {0}）。', { '0': res.status || 0 }));
  }
}

export async function listMuseConnectors(
  accountId: string,
  opts: { category?: string; q?: string; limit?: number; surface?: string } = {},
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<MuseConnectorItem[]> {
  const queryParts: string[] = ['capabilities=credential_forms_v1'];
  if (opts.surface) queryParts.push(`surface=${encodeURIComponent(opts.surface)}`);
  else if (!opts.category && !opts.q) queryParts.push('surface=settings');
  if (typeof opts.limit === 'number' && opts.limit > 0) queryParts.push(`limit=${Math.floor(opts.limit)}`);
  if (opts.category) queryParts.push(`category=${encodeURIComponent(opts.category)}`);
  if (opts.q?.trim()) queryParts.push(`q=${encodeURIComponent(opts.q.trim())}`);
  const routes: Array<{ service?: string; path: string; method: 'GET' | 'POST'; body: string | null }> = [
    { service: 'daemon', path: `/connectors?${queryParts.join('&')}`, method: 'GET', body: null },
    { service: 'daemon', path: `/api/connectors?${queryParts.join('&')}`, method: 'GET', body: null },
  ];
  if (!opts.category && !opts.q?.trim()) {
    routes.push({
      service: 'daemon',
      path: '/connectors/homepage?preview_limit=10&capabilities=credential_forms_v1',
      method: 'GET',
      body: null,
    });
  }
  const raw = await queryMuseFirstOk(accountId, routes, gatewayRequest);
  return raw ? parseMuseConnectors(raw) : [];
}

export async function getMuseConnectorDetail(
  accountId: string,
  connectorId: string,
  sessionId?: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<MuseConnectorItem | null> {
  const encoded = encodeURIComponent(connectorId);
  const qs = `capabilities=credential_forms_v1${sessionId ? `&session_id=${encodeURIComponent(sessionId)}` : ''}`;
  const res = await museRequestWithFallback(
    accountId,
    [
      { service: 'daemon', path: `/connectors/${encoded}?${qs}`, method: 'GET', body: null },
      { service: 'daemon', path: `/api/connectors/${encoded}?${qs}`, method: 'GET', body: null },
    ],
    gatewayRequest,
  );
  if (res.status < 200 || res.status >= 300) return null;
  const parsed = museJson(res.body);
  const candidate = parsed.connector && typeof parsed.connector === 'object' ? parsed.connector : parsed;
  const list = parseMuseConnectors({ connectors: [candidate] });
  return list[0] ?? null;
}

function normalizeConnectorFieldType(rawType: unknown, name: string): MuseConnectorFormField['type'] {
  const clean = String(rawType || '').trim().toLowerCase();
  const key = name.trim().toLowerCase();
  if (clean === 'password' || clean === 'secret' || /password|passcode|secret|token|key/.test(key)) return 'password';
  if (clean === 'email' || /email|mail/.test(key)) return 'email';
  if (clean === 'url' || /url|endpoint|domain|host/.test(key)) return 'url';
  return 'text';
}

function normalizeConnectorFormFields(rawFields: unknown): MuseConnectorFormField[] {
  if (!Array.isArray(rawFields)) return [];
  const fields: MuseConnectorFormField[] = [];
  rawFields.forEach((entry, idx) => {
    if (!entry || typeof entry !== 'object') return;
    const obj = entry as Record<string, any>;
    const name = String(obj.name || obj.key || obj.id || `field_${idx}`).trim();
    if (!name) return;
    const label = String(obj.label || obj.title || obj.display_name || name).trim();
    const placeholder = String(obj.placeholder || obj.hint || '').trim() || undefined;
    const defaultValue = String(obj.default_value || obj.defaultValue || obj.value || '').trim() || undefined;
    const required = obj.required !== false;
    fields.push({
      name,
      label,
      type: normalizeConnectorFieldType(obj.type || obj.input_type || obj.inputType, name),
      ...(placeholder ? { placeholder } : {}),
      ...(defaultValue ? { defaultValue } : {}),
      required,
    });
  });
  return fields;
}

export function parseMuseConnectorConnectAction(raw: unknown, connectorId: string): MuseConnectorConnectAction {
  let root: Record<string, any> = {};
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const obj = raw as Record<string, any>;
    root = (obj.result && typeof obj.result === 'object'
      ? obj.result
      : obj.data && typeof obj.data === 'object'
        ? obj.data
        : obj) as Record<string, any>;
  }
  const nestedAction =
    (root.action && typeof root.action === 'object' ? root.action : null)
    || (root.connect_action && typeof root.connect_action === 'object' ? root.connect_action : null)
    || (root.connectAction && typeof root.connectAction === 'object' ? root.connectAction : null);
  const action = (nestedAction || root) as Record<string, any>;

  const rawType = String(action.type || action.kind || action.flow || root.type || '').trim().toLowerCase();
  const url = resolveMuseUrl(
    action.url
    || action.link_url
    || action.linkUrl
    || action.auth_url
    || action.authUrl
    || action.oauth_url
    || action.oauthUrl
    || action.authorize_url
    || action.authorization_url
    || action.consent_url
    || action.consentUrl
    || action.setup_url
    || action.setupUrl
    || root.link_url
    || root.linkUrl
    || root.url
    || root.consent?.account_center?.consent_url,
  );
  const provider = String(action.provider || root.provider || connectorId).trim() || connectorId;
  const phoneNumber = String(action.phone_number || action.phoneNumber || root.phone_number || root.phoneNumber || '').trim() || undefined;

  const rawFormObj =
    (action.form && typeof action.form === 'object' ? action.form : null)
    || (action.credential_form && typeof action.credential_form === 'object' ? action.credential_form : null)
    || (root.form && typeof root.form === 'object' ? root.form : null)
    || (root.credential_form && typeof root.credential_form === 'object' ? root.credential_form : null);

  let fields = normalizeConnectorFormFields(
    rawFormObj?.fields
    || action.fields
    || root.fields,
  );

  let type: MuseConnectorConnectAction['type'] = 'none';
  if (['oauth', 'direct_oauth', 'ac_web_oauth', 'web_oauth', 'oauth2', 'link'].includes(rawType)) {
    type = 'oauth';
  } else if (['foa_auth', 'foa', 'meta_auth', 'account_center'].includes(rawType)) {
    type = 'foa_auth';
  } else if (['api_key', 'apikey', 'token', 'bearer_token'].includes(rawType)) {
    type = 'api_key';
  } else if (['consent_only', 'consent'].includes(rawType)) {
    type = 'consent_only';
  } else if (['username_password', 'credentials', 'credential_form', 'basic_auth', 'login_form', 'password'].includes(rawType)) {
    type = 'username_password';
  } else if (rawType === 'messenger') {
    type = 'messenger';
  } else if (rawType === 'whatsapp') {
    type = 'whatsapp';
  } else if (rawType === 'meta_business') {
    type = 'meta_business';
  } else if (['web_setup', 'web'].includes(rawType)) {
    type = 'web_setup';
  } else if (url && parseMuseApiKeyLinkUrl(url)) {
    type = 'api_key';
  } else if (url && parseMuseCredentialLinkUrl(url)) {
    type = 'username_password';
  } else if (url) {
    type = 'oauth';
  } else if (fields.length > 0) {
    const singleKeyOnly = fields.length === 1 && /key|token/i.test(fields[0].name);
    type = singleKeyOnly ? 'api_key' : 'username_password';
  }

  if (type === 'username_password' && fields.length === 0) {
    fields = [
      { name: 'username', label: t('账号 / 邮箱'), type: 'email', placeholder: t('输入登录账号或邮箱'), required: true },
      { name: 'password', label: t('密码'), type: 'password', placeholder: t('输入登录密码'), required: true },
    ];
  }

  const formTitle = String(rawFormObj?.title || action.title || '').trim() || undefined;
  const formDesc = String(rawFormObj?.description || action.description || '').trim() || undefined;
  const form = fields.length > 0 || rawFormObj
    ? {
        ...(formTitle ? { title: formTitle } : {}),
        ...(formDesc ? { description: formDesc } : {}),
        fields,
        ...(rawFormObj ? { raw: rawFormObj } : {}),
      }
    : undefined;

  return {
    type,
    ...(rawType ? { rawType } : {}),
    ...(url ? { url } : {}),
    ...(provider ? { provider } : {}),
    ...(form ? { form } : {}),
    ...(phoneNumber ? { phoneNumber } : {}),
  };
}

export async function linkMuseConnectorAccount(
  accountId: string,
  connectorId: string,
  sessionId?: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<MuseConnectorConnectAction> {
  const encoded = encodeURIComponent(connectorId);
  const res = await museServiceGatewayRequest(
    accountId,
    'daemon',
    `/connectors/${encoded}/accounts/link?capabilities=credential_forms_v1`,
    'POST',
    JSON.stringify(sessionId ? { session_id: sessionId } : {}),
    gatewayRequest,
  );
  if (res.status < 200 || res.status >= 300) {
    throw new Error(t('获取 Muse 连接器授权链接失败（HTTP {0}）。', { '0': res.status || 0 }));
  }
  return parseMuseConnectorConnectAction(museJson(res.body), connectorId);
}

export async function getMuseConnectorConnectInfo(
  accountId: string,
  connectorId: string,
  sessionId?: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<MuseConnectorConnectAction> {
  const encoded = encodeURIComponent(connectorId);
  const qs = `capabilities=credential_forms_v1${sessionId ? `&session_id=${encodeURIComponent(sessionId)}` : ''}`;
  const res = await museRequestWithFallback(
    accountId,
    [
      { service: 'daemon', path: `/connectors/${encoded}/connect/info?${qs}`, method: 'GET', body: null },
      { service: 'daemon', path: `/api/connectors/${encoded}/connect/info?${qs}`, method: 'GET', body: null },
    ],
    gatewayRequest,
  );
  let action: MuseConnectorConnectAction = { type: 'none', provider: connectorId };
  if (res.status >= 200 && res.status < 300) {
    action = parseMuseConnectorConnectAction(museJson(res.body), connectorId);
  } else if (![400, 404, 405, 501].includes(res.status)) {
    throw new Error(t('获取 Muse 连接器授权方式失败（HTTP {0}）。', { '0': res.status || 0 }));
  }

  const needsLinkFallback =
    action.type === 'none'
    || ((action.type === 'oauth' || action.type === 'foa_auth') && !action.url);

  if (!needsLinkFallback) {
    return action;
  }

  const linked = await linkMuseConnectorAccount(accountId, connectorId, sessionId, gatewayRequest).catch(() => null);
  if (linked && (linked.url || linked.type !== 'none')) {
    return linked;
  }

  if (connectorId.trim().toLowerCase() === 'meta_business') {
    return { type: 'meta_business', provider: connectorId };
  }

  const detail = await getMuseConnectorDetail(accountId, connectorId, sessionId, gatewayRequest).catch(() => null);
  const detailUrl = detail?.connectUrl || detail?.consentUrl;
  if (detailUrl) {
    if (parseMuseApiKeyLinkUrl(detailUrl)) {
      return { type: 'api_key', url: detailUrl, provider: detail?.name || connectorId };
    }
    return { type: 'oauth', url: detailUrl, provider: connectorId };
  }

  if (connectorId.startsWith('custom.') || detail?.isCustom || detail?.kind === 'custom') {
    return {
      type: 'api_key',
      provider: detail?.name || connectorId,
    };
  }

  if (action.type === 'none' || action.type === 'foa_auth' || action.type === 'messenger' || action.type === 'whatsapp') {
    return {
      ...action,
      type: action.type === 'none' ? 'web_setup' : action.type,
      url: buildMuseConnectorDeepLink(connectorId, 'connect'),
      provider: action.provider || connectorId,
    };
  }
  return action;
}

export async function connectMuseConnectorDirect(
  accountId: string,
  connectorId: string,
  sessionId?: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<void> {
  const encoded = encodeURIComponent(connectorId);
  const res = await museRequestWithFallback(
    accountId,
    [
      {
        service: 'daemon',
        path: `/connectors/${encoded}/connect`,
        method: 'POST',
        body: JSON.stringify(sessionId ? { session_id: sessionId } : {}),
      },
      {
        service: 'daemon',
        path: '/consent_auth/callback',
        method: 'POST',
        body: JSON.stringify({ provider: connectorId, ...(sessionId ? { session_id: sessionId } : {}) }),
      },
    ],
    gatewayRequest,
  );
  if (res.status < 200 || res.status >= 300) {
    throw new Error(t('连接 Muse 连接器失败（HTTP {0}）。', { '0': res.status || 0 }));
  }
}

export async function connectMuseConnectorConsent(
  accountId: string,
  connectorId: string,
  sessionId?: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<void> {
  const encoded = encodeURIComponent(connectorId);
  const res = await museRequestWithFallback(
    accountId,
    [
      {
        service: 'daemon',
        path: '/consent_auth/callback',
        method: 'POST',
        body: JSON.stringify({ provider: connectorId, ...(sessionId ? { session_id: sessionId } : {}) }),
      },
      {
        service: 'daemon',
        path: `/connectors/${encoded}/connect`,
        method: 'POST',
        body: JSON.stringify(sessionId ? { session_id: sessionId } : {}),
      },
    ],
    gatewayRequest,
  );
  if (res.status < 200 || res.status >= 300) {
    throw new Error(t('连接 Muse 连接器失败（HTTP {0}）。', { '0': res.status || 0 }));
  }
}

export async function connectMuseConnectorUsernamePassword(
  accountId: string,
  provider: string,
  values: Record<string, string>,
  sessionId?: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<void> {
  const cleaned: Record<string, string> = {};
  Object.entries(values || {}).forEach(([key, val]) => {
    const cleanKey = key.trim();
    const cleanVal = String(val ?? '').trim();
    if (cleanKey && cleanVal) cleaned[cleanKey] = cleanVal;
  });
  const username = cleaned.username || cleaned.email || cleaned.account || cleaned.login || Object.values(cleaned)[0] || '';
  const password = cleaned.password || cleaned.passcode || cleaned.secret || '';
  if (!username && !password) {
    throw new Error(t('请输入账号或登录凭据。'));
  }

  const passwordCallbackBody = JSON.stringify({
    provider,
    ...cleaned,
    ...(username ? { username } : {}),
    ...(password ? { password } : {}),
    fields: cleaned,
    ...(sessionId ? { session_id: sessionId } : {}),
  });
  const res = await museRequestWithFallback(
    accountId,
    [
      {
        service: 'authd',
        path: '/username_password_auth/callback',
        method: 'POST',
        body: passwordCallbackBody,
      },
      {
        service: 'authd',
        path: '/v1/credentials/capture',
        method: 'POST',
        body: JSON.stringify({
          idempotency_key: makeMuseIdempotencyKey(),
          label: provider,
          auth_method: 'password',
          lifetime: 'persist',
          fields: Object.entries(cleaned).map(([name, value]) => ({ name, value })),
          ...(sessionId ? { session_id: sessionId } : {}),
        }),
      },
      {
        service: 'authd',
        path: '/v1/username-password-auth/callback',
        method: 'POST',
        body: passwordCallbackBody,
      },
      {
        service: 'authd',
        path: '/api/username_password_auth/callback',
        method: 'POST',
        body: passwordCallbackBody,
      },
    ],
    gatewayRequest,
  );
  if (res.status < 200 || res.status >= 300) {
    throw new Error(t('提交 Muse 连接器登录凭据失败（HTTP {0}）。', { '0': res.status || 0 }));
  }
}

export async function connectMuseConnectorApiKey(
  accountId: string,
  provider: string,
  key: string,
  sessionId?: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
  extraFields?: Record<string, string>,
): Promise<void> {
  const trimmedKey = key.trim();
  if (!trimmedKey) {
    throw new Error(t('请输入有效的 API Key。'));
  }
  const extraPayload: Record<string, string> = {};
  Object.entries(extraFields || {}).forEach(([k, v]) => {
    const ck = k.trim();
    const cv = String(v ?? '').trim();
    if (ck && cv) extraPayload[ck] = cv;
  });
  const apiKeyBody = JSON.stringify({
    provider,
    key: trimmedKey,
    ...extraPayload,
    ...(sessionId ? { session_id: sessionId } : {}),
  });
  const res = await museRequestWithFallback(
    accountId,
    [
      { service: 'authd', path: '/api_key_auth/callback', method: 'POST', body: apiKeyBody },
      { service: 'authd', path: '/v1/api-key-auth/callback', method: 'POST', body: apiKeyBody },
      { service: 'authd', path: '/api/api_key_auth/callback', method: 'POST', body: apiKeyBody },
    ],
    gatewayRequest,
  );
  if (res.status < 200 || res.status >= 300) {
    throw new Error(t('提交 Muse 连接器 API Key 失败（HTTP {0}）。', { '0': res.status || 0 }));
  }
}

export async function reconnectMuseConnector(
  accountId: string,
  connectorId: string,
  sessionId?: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
  connectorAccountId?: string,
): Promise<{ linkUrl?: string }> {
  const encoded = encodeURIComponent(connectorId);
  const bodyJson = JSON.stringify(sessionId ? { session_id: sessionId } : {});
  const explicitAccId = String(connectorAccountId || '').trim();
  if (explicitAccId) {
    const accountRes = await museServiceGatewayRequest(
      accountId,
      'daemon',
      `/connectors/${encoded}/accounts/${encodeURIComponent(explicitAccId)}/reconnect`,
      'POST',
      bodyJson,
      gatewayRequest,
    );
    if (accountRes.status >= 200 && accountRes.status < 300) {
      const parsedAccount = museJson(accountRes.body);
      const accountLink = String(parsedAccount.link_url || parsedAccount.url || parsedAccount.action?.url || '').trim() || undefined;
      return { ...(accountLink ? { linkUrl: accountLink } : {}) };
    }
    return { linkUrl: buildMuseConnectorDeepLink(connectorId, 'reconnect', explicitAccId) };
  }
  const res = await museServiceGatewayRequest(
    accountId,
    'daemon',
    `/connectors/${encoded}/reconnect`,
    'POST',
    bodyJson,
    gatewayRequest,
  );
  if (res.status === 409) {
    const parsed409 = museJson(res.body);
    const code = String(parsed409.code || parsed409.error || '').toLowerCase();
    const needsAccountReconnect = code === 'account_reconnect_required'
      || String(res.body || '').toLowerCase().includes('account_reconnect_required');
    if (needsAccountReconnect) {
      let resolvedAccountId = String(
        parsed409.account_id
        || parsed409.accountId
        || parsed409.connector_account_id
        || parsed409.connectorAccountId
        || parsed409.detail?.account_id
        || parsed409.detail?.accountId
        || parsed409.accounts?.[0]?.id
        || parsed409.accounts?.[0]?.account_id
        || parsed409.accounts?.[0]?.accountId
        || '',
      ).trim();
      if (!resolvedAccountId) {
        const detailRes = await museServiceGatewayRequest(
          accountId,
          'daemon',
          `/connectors/${encoded}`,
          'GET',
          null,
          gatewayRequest,
        ).catch(() => ({ status: 0, body: '{}' }));
        if (detailRes.status >= 200 && detailRes.status < 300) {
          const detail = museJson(detailRes.body);
          const container = (detail.connector && typeof detail.connector === 'object' ? detail.connector : detail) as Record<string, any>;
          const list = Array.isArray(container.accounts)
            ? container.accounts
            : Array.isArray(container.connector_accounts)
              ? container.connector_accounts
              : [];
          resolvedAccountId = String(
            container.account_id
            || container.accountId
            || list[0]?.id
            || list[0]?.account_id
            || list[0]?.accountId
            || '',
          ).trim();
        }
      }
      if (!resolvedAccountId) {
        const accountsList = await listMuseConnectorAccounts(accountId, connectorId, gatewayRequest).catch(() => []);
        resolvedAccountId = accountsList.find(acc => acc.needsReauth)?.id || accountsList[0]?.id || '';
      }
      if (resolvedAccountId) {
        const accountRes = await museServiceGatewayRequest(
          accountId,
          'daemon',
          `/connectors/${encoded}/accounts/${encodeURIComponent(resolvedAccountId)}/reconnect`,
          'POST',
          bodyJson,
          gatewayRequest,
        );
        if (accountRes.status >= 200 && accountRes.status < 300) {
          const parsedAccount = museJson(accountRes.body);
          const accountLink = String(parsedAccount.link_url || parsedAccount.url || parsedAccount.action?.url || '').trim() || undefined;
          return { ...(accountLink ? { linkUrl: accountLink } : {}) };
        }
      }
      return { linkUrl: buildMuseConnectorDeepLink(connectorId, 'reconnect', resolvedAccountId || undefined) };
    }
  }
  if (res.status < 200 || res.status >= 300) {
    throw new Error(t('发起 Muse 连接器重新授权失败（HTTP {0}）。', { '0': res.status || 0 }));
  }
  const parsed = museJson(res.body);
  const linkUrl = String(parsed.link_url || parsed.url || parsed.action?.url || '').trim() || undefined;
  return { ...(linkUrl ? { linkUrl } : {}) };
}

export async function disconnectMuseConnector(
  accountId: string,
  connectorId: string,
  sessionId?: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<void> {
  const encoded = encodeURIComponent(connectorId);
  const res = await museServiceGatewayRequest(
    accountId,
    'daemon',
    `/connectors/${encoded}/disconnect`,
    'POST',
    JSON.stringify(sessionId ? { session_id: sessionId } : {}),
    gatewayRequest,
  );
  if (res.status < 200 || res.status >= 300) {
    throw new Error(t('断开 Muse 连接器失败（HTTP {0}）。', { '0': res.status || 0 }));
  }
}

export async function listMuseConnectorAccounts(
  accountId: string,
  connectorId: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<MuseConnectorAccount[]> {
  const encoded = encodeURIComponent(connectorId);
  const res = await museServiceGatewayRequest(
    accountId,
    'daemon',
    `/connectors/${encoded}/accounts`,
    'GET',
    null,
    gatewayRequest,
  );
  if (res.status < 200 || res.status >= 300) return [];
  const rows = unwrapMuseCollection(res.body, ['accounts', 'connector_accounts', 'items', 'results']);
  return rows.flatMap((acc): MuseConnectorAccount[] => {
    const id = String(acc.id || acc.account_id || acc.accountId || '').trim();
    if (!id) return [];
    const status = String(acc.status || acc.state || '').trim() || undefined;
    const needsReauth = Boolean(acc.needs_reauth || acc.needsReauth || status?.toLowerCase() === 'needs_reauth');
    const connected = typeof acc.connected === 'boolean'
      ? acc.connected
      : needsReauth
        ? false
        : status
          ? ['connected', 'active', 'linked', 'ok'].includes(status.toLowerCase())
          : Boolean(acc.ok);
    return [{
      id,
      label: String(acc.label || acc.email || acc.username || acc.name || id).trim(),
      ...(status ? { status } : {}),
      connected,
      ...(needsReauth ? { needsReauth: true } : {}),
    }];
  });
}

export async function unlinkMuseConnectorAccount(
  accountId: string,
  connectorId: string,
  connectorAccountId: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<void> {
  const encodedConn = encodeURIComponent(connectorId);
  const encodedAcc = encodeURIComponent(connectorAccountId);
  const res = await museServiceGatewayRequest(
    accountId,
    'daemon',
    `/connectors/${encodedConn}/accounts/${encodedAcc}/unlink`,
    'POST',
    '{}',
    gatewayRequest,
  );
  if (res.status < 200 || res.status >= 300) {
    throw new Error(t('解绑 Muse 连接器账号失败（HTTP {0}）。', { '0': res.status || 0 }));
  }
}

export async function listMuseCustomConnectors(
  accountId: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<MuseConnectorItem[]> {
  const res = await museRequestWithFallback(
    accountId,
    [
      { service: 'authd', path: '/v1/custom-connectors/list', method: 'POST', body: '{}' },
      { service: 'authd', path: '/v1/custom-connectors/list', method: 'GET', body: null },
      { service: 'authd', path: '/custom_connectors/list', method: 'GET', body: null },
    ],
    gatewayRequest,
  );
  if (res.status < 200 || res.status >= 300) return [];
  const rows = unwrapMuseCollection(res.body, ['connectors', 'custom_connectors', 'items', 'results']);
  return rows.flatMap((row, idx): MuseConnectorItem[] => {
    const id = String(row.id || row.connector_id || row.name || idx).trim();
    const name = String(row.name || row.title || id).trim();
    if (!id || !name) return [];
    const endpoint = String(row.endpoint || row.url || row.base_url || row.server_url || '').trim();
    const description = String(row.description || row.summary || endpoint || '').trim() || undefined;
    const statusRaw = String(row.status || row.state || '').trim().toLowerCase();
    const connected = statusRaw ? ['connected', 'active', 'enabled', 'ok'].includes(statusRaw) : row.connected !== false;
    return [{
      id,
      name,
      kind: 'custom',
      connected,
      ...(description ? { description } : {}),
      state: connected ? 'connected' : 'disconnected',
      isCustom: true,
      category: t('自定义连接器'),
    }];
  });
}

export async function registerMuseCustomConnector(
  accountId: string,
  params: {
    name: string;
    endpoint: string;
    description?: string;
    apiKey?: string;
    clientId?: string;
    clientSecret?: string;
  },
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<void> {
  const name = params.name.trim();
  const endpoint = params.endpoint.trim();
  const description = (params.description || '').trim();
  const apiKey = (params.apiKey || '').trim();
  const clientId = (params.clientId || '').trim();
  const clientSecret = (params.clientSecret || '').trim();
  if (!name) {
    throw new Error(t('请输入连接器名称。'));
  }
  if (!/^https?:\/\/\S+/i.test(endpoint)) {
    throw new Error(t('请输入有效的 http:// 或 https:// 地址。'));
  }
  let host = '';
  try {
    host = new URL(endpoint).hostname;
  } catch {
    host = '';
  }
  const normalizedConnectorName = name.startsWith('custom.')
    ? name
    : `custom.${name.toLowerCase().replace(/[^a-z0-9._-]+/g, '-')}`;
  const payload: Record<string, unknown> = apiKey
    ? {
        connector: {
          name: normalizedConnectorName,
          mode: 'api_key',
          ...(host ? { hosts: [host] } : {}),
          token_proxy: [{ field: 'api_key', placement: 'bearer_header' }],
        },
        api_key: { key: apiKey },
        replace_existing: true,
        ...(description ? { description } : {}),
      }
    : (clientId && clientSecret)
      ? {
          connector: {
            name: normalizedConnectorName,
            mode: 'oauth',
            ...(host ? { hosts: [host] } : {}),
            endpoint,
          },
          oauth: { client_id: clientId, client_secret: clientSecret },
          replace_existing: true,
          ...(description ? { description } : {}),
        }
      : {
          name,
          endpoint,
          url: endpoint,
          ...(description ? { description } : {}),
        };
  const body = JSON.stringify(payload);
  const res = await museRequestWithFallback(
    accountId,
    [
      { service: 'authd', path: '/v1/custom-connectors/register', method: 'POST', body },
      { service: 'authd', path: '/custom_connectors/register', method: 'POST', body },
    ],
    gatewayRequest,
  );
  if (res.status < 200 || res.status >= 300) {
    const detail = extractMuseErrorDetail(res.body);
    throw new Error(
      detail
        ? t('添加自定义连接器失败（HTTP {0}）：{1}', { '0': res.status || 0, '1': detail })
        : t('添加自定义连接器失败（HTTP {0}）。', { '0': res.status || 0 }),
    );
  }
}

export async function deleteMuseCustomConnector(
  accountId: string,
  connectorId: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<void> {
  const cleanId = connectorId.trim();
  if (!cleanId) return;
  const res = await museServiceGatewayRequest(
    accountId,
    'authd',
    '/v1/custom-connectors/delete',
    'POST',
    JSON.stringify({ id: cleanId, connector_id: cleanId }),
    gatewayRequest,
  );
  if (res.status < 200 || res.status >= 300) {
    throw new Error(t('删除自定义连接器失败（HTTP {0}）。', { '0': res.status || 0 }));
  }
}

function normalizePermissionMode(value: unknown): MuseConnectorPermissionMode {
  const mode = String(value || '').trim().toLowerCase();
  if (mode === 'allow' || mode === 'deny') return mode;
  return 'ask';
}

export function parseMuseConnectorPermissions(raw: unknown): MuseConnectorPermissions {
  if (!raw || typeof raw !== 'object') return { sections: [] };
  const root = raw as Record<string, any>;
  const container = (root.permissions && typeof root.permissions === 'object' ? root.permissions : root) as Record<string, any>;
  const rawSections = Array.isArray(container.sections) ? container.sections : [];
  const sections: MuseConnectorPermissionSection[] = rawSections
    .map((sec: unknown) => {
      if (!sec || typeof sec !== 'object') return null;
      const s = sec as Record<string, any>;
      const rawGroups = Array.isArray(s.groups) ? s.groups : [];
      const groups: MuseConnectorPermissionGroup[] = rawGroups
        .map((grp: unknown) => {
          if (!grp || typeof grp !== 'object') return null;
          const g = grp as Record<string, any>;
          const rawMethods = Array.isArray(g.methods) ? g.methods : [];
          const methods: MuseConnectorPermissionMethod[] = rawMethods
            .map((mtd: unknown) => {
              if (!mtd || typeof mtd !== 'object') return null;
              const m = mtd as Record<string, any>;
              const key = String(m.key || m.id || m.name || '').trim();
              if (!key) return null;
              const label = String(m.label || m.title || key).trim();
              const opts: MuseConnectorPermissionMode[] = Array.isArray(m.mode_options)
                ? m.mode_options.map(normalizePermissionMode)
                : ['allow', 'ask', 'deny'];
              return {
                key,
                label,
                mode: normalizePermissionMode(m.mode),
                modeOptions: opts.length > 0 ? opts : ['allow', 'ask', 'deny'],
                ...(m.mode_source ? { modeSource: String(m.mode_source) } : {}),
                ...(typeof m.restricted === 'boolean' ? { restricted: m.restricted } : {}),
              };
            })
            .filter((item): item is MuseConnectorPermissionMethod => Boolean(item));
          return methods.length > 0 ? { label: String(g.label || ''), methods } : null;
        })
        .filter((item): item is MuseConnectorPermissionGroup => Boolean(item));
      return groups.length > 0 ? { label: String(s.label || ''), groups } : null;
    })
    .filter((item): item is MuseConnectorPermissionSection => Boolean(item));
  return { sections };
}

export async function getMuseConnectorPermissions(
  accountId: string,
  connectorId: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<MuseConnectorPermissions> {
  const encoded = encodeURIComponent(connectorId);
  const res = await museServiceGatewayRequest(
    accountId,
    'daemon',
    `/connectors/${encoded}/permissions`,
    'GET',
    null,
    gatewayRequest,
  );
  if (res.status < 200 || res.status >= 300) {
    throw new Error(t('读取 Muse 连接器权限失败（HTTP {0}）。', { '0': res.status || 0 }));
  }
  return parseMuseConnectorPermissions(museJson(res.body));
}

export async function updateMuseConnectorPermission(
  accountId: string,
  connectorId: string,
  methodKey: string,
  mode: MuseConnectorPermissionMode,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<MuseConnectorPermissions> {
  const encoded = encodeURIComponent(connectorId);
  const res = await museServiceGatewayRequest(
    accountId,
    'sentinel',
    `/permissions/connectors/${encoded}`,
    'PATCH',
    JSON.stringify({ methods: { [methodKey]: mode }, actor: 'ui' }),
    gatewayRequest,
  );
  if (res.status < 200 || res.status >= 300) {
    throw new Error(t('更新 Muse 连接器权限失败（HTTP {0}）。', { '0': res.status || 0 }));
  }
  return parseMuseConnectorPermissions(museJson(res.body));
}

export async function resetMuseConnectorPermissions(
  accountId: string,
  connectorId: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<MuseConnectorPermissions> {
  const encoded = encodeURIComponent(connectorId);
  const res = await museServiceGatewayRequest(
    accountId,
    'sentinel',
    `/permissions/connectors/${encoded}`,
    'DELETE',
    JSON.stringify({ reason: 'Reset connector permissions to defaults from mobile.' }),
    gatewayRequest,
  );
  if (res.status < 200 || res.status >= 300) {
    throw new Error(t('重置 Muse 连接器默认权限失败（HTTP {0}）。', { '0': res.status || 0 }));
  }
  return parseMuseConnectorPermissions(museJson(res.body));
}

export async function listMuseCredentials(
  accountId: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<MuseCredentialEntry[]> {
  let res = await museServiceGatewayRequest(accountId, 'authd', '/v1/credentials/list', 'GET', null, gatewayRequest);
  let parsed = res.status >= 200 && res.status < 300 ? museJson(res.body) : {};
  const hasListArray = Array.isArray(parsed.credentials) || Array.isArray(parsed.items) || Array.isArray(parsed.data);
  if (res.status < 200 || res.status >= 300 || !hasListArray) {
    res = await museServiceGatewayRequest(accountId, 'authd', '/v1/credentials', 'GET', null, gatewayRequest);
    parsed = res.status >= 200 && res.status < 300 ? museJson(res.body) : {};
  }
  if (res.status < 200 || res.status >= 300) return [];
  const list = Array.isArray(parsed.credentials)
    ? parsed.credentials
    : Array.isArray(parsed.items)
      ? parsed.items
      : Array.isArray(parsed.data)
        ? parsed.data
        : [];
  return list.flatMap((row: unknown) => {
    if (!row || typeof row !== 'object') return [];
    const obj = row as Record<string, any>;
    const name = String(obj.name || obj.label || '').trim();
    if (!name) return [];
    const domains = Array.isArray(obj.domains) ? obj.domains.map((d: unknown) => String(d).trim()).filter(Boolean) : [];
    return [{ name, domains }];
  });
}

export async function deleteMuseCredential(
  accountId: string,
  nameOrId: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<void> {
  const clean = nameOrId.trim();
  if (!clean) throw new Error(t('凭据名称无效。'));
  const encoded = encodeURIComponent(clean);
  const res = await museRequestWithFallback(
    accountId,
    [
      { service: 'authd', path: '/v1/credentials/delete', method: 'POST', body: JSON.stringify({ name: clean, label: clean, id: clean }) },
      { service: 'authd', path: `/v1/credentials/${encoded}`, method: 'DELETE', body: null },
    ],
    gatewayRequest,
  );
  if (res.status < 200 || res.status >= 300) {
    throw new Error(t('删除 Muse 凭据失败（HTTP {0}）。', { '0': res.status || 0 }));
  }
}

export interface MuseAccountAvatarOption {
  stem: string;
  label: string;
  imageUri?: string;
  videoPath?: string;
  hasVideo: boolean;
  isActive: boolean;
  isSelected: boolean;
  modifiedAt?: number;
}

export interface MuseAccountAvatarGallery {
  accountId: string;
  activeAvatarId?: string;
  selectedAvatarStem?: string;
  switchingTo?: string;
  waitingFor?: string[];
  items: MuseAccountAvatarOption[];
}

export async function listMuseAccountAvatars(accountId: string): Promise<MuseAccountAvatarGallery> {
  const cleanId = (accountId || '').trim();
  if (!cleanId) return { accountId: '', items: [] };
  const raw = await museNative.listAccountAvatars(cleanId);
  const rawItems = Array.isArray(raw?.items) ? raw.items : [];
  const items: MuseAccountAvatarOption[] = rawItems.flatMap((row) => {
    const stem = String(row?.stem || '').trim();
    if (!stem) return [];
    const imageUri = typeof row?.imageUri === 'string' && row.imageUri.trim() ? row.imageUri.trim() : undefined;
    const videoPath = typeof row?.videoPath === 'string' && row.videoPath.trim() ? row.videoPath.trim() : undefined;
    return [{
      stem,
      label: String(row?.label || stem).trim() || stem,
      imageUri,
      videoPath,
      hasVideo: Boolean(row?.hasVideo),
      isActive: Boolean(row?.isActive),
      isSelected: Boolean(row?.isSelected),
      modifiedAt: typeof row?.modifiedAt === 'number' && Number.isFinite(row.modifiedAt) ? row.modifiedAt : undefined,
    }];
  });
  return {
    accountId: String(raw?.accountId || cleanId),
    activeAvatarId: typeof raw?.activeAvatarId === 'string' && raw.activeAvatarId.trim() ? raw.activeAvatarId.trim() : undefined,
    selectedAvatarStem: typeof raw?.selectedAvatarStem === 'string' && raw.selectedAvatarStem.trim() ? raw.selectedAvatarStem.trim() : undefined,
    switchingTo: typeof raw?.switchingTo === 'string' && raw.switchingTo.trim() ? raw.switchingTo.trim() : undefined,
    waitingFor: Array.isArray(raw?.waitingFor) ? raw.waitingFor.map((w) => String(w || '').trim()).filter(Boolean) : undefined,
    items,
  };
}

export async function selectMuseAccountAvatar(
  accountId: string,
  stem: string,
): Promise<MuseAccountAvatarPayload> {
  const cleanId = (accountId || '').trim();
  const cleanStem = (stem || '').trim();
  if (!cleanId) return { hasCustomAvatar: false };
  return await museNative.setAccountAvatarOverride(cleanId, cleanStem);
}

export type MuseResolvedChatMedia = {
  localUri: string;
  mimeType?: string;
  posterUri?: string;
  durationSec?: number;
  width?: number;
  height?: number;
};

const MAX_CHAT_MEDIA_CACHE = 80;
const MAX_CONCURRENT_CHAT_MEDIA = 3;
const MAX_CONCURRENT_VIDEO_MEDIA = 1;
const chatMediaUriCache = new Map<string, string>();
const chatMediaMetaCache = new Map<string, MuseResolvedChatMedia>();
const chatMediaInFlight = new Map<string, Promise<MuseResolvedChatMedia | null>>();
let activeChatMediaDownloads = 0;
let activeVideoMediaDownloads = 0;
const chatMediaWaitQueue: Array<{
  isVideo: boolean;
  start: () => void;
}> = [];

function setBoundedCacheEntry<T>(map: Map<string, T>, key: string, value: T, maxSize: number): void {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  while (map.size > maxSize) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

function drainChatMediaQueue(): void {
  while (activeChatMediaDownloads < MAX_CONCURRENT_CHAT_MEDIA && chatMediaWaitQueue.length > 0) {
    const idx = chatMediaWaitQueue.findIndex(item => !item.isVideo || activeVideoMediaDownloads < MAX_CONCURRENT_VIDEO_MEDIA);
    if (idx === -1) break;
    const [next] = chatMediaWaitQueue.splice(idx, 1);
    activeChatMediaDownloads += 1;
    if (next.isVideo) activeVideoMediaDownloads += 1;
    next.start();
  }
}

async function runWithChatMediaSlot<T>(
  kindHint: 'image' | 'audio' | 'video' | 'document' | undefined,
  task: () => Promise<T>,
): Promise<T> {
  const isVideo = kindHint === 'video';
  if (activeChatMediaDownloads >= MAX_CONCURRENT_CHAT_MEDIA || (isVideo && activeVideoMediaDownloads >= MAX_CONCURRENT_VIDEO_MEDIA)) {
    await new Promise<void>(resolve => {
      chatMediaWaitQueue.push({ isVideo, start: resolve });
    });
  } else {
    activeChatMediaDownloads += 1;
    if (isVideo) activeVideoMediaDownloads += 1;
  }
  try {
    return await task();
  } finally {
    activeChatMediaDownloads = Math.max(0, activeChatMediaDownloads - 1);
    if (isVideo) activeVideoMediaDownloads = Math.max(0, activeVideoMediaDownloads - 1);
    drainChatMediaQueue();
  }
}

export function clearMuseChatMediaMemoryCache(): void {
  chatMediaUriCache.clear();
  chatMediaMetaCache.clear();
}

export function getCachedMuseChatMediaUri(accountId: string, source?: string): string | null {
  const cleanSrc = String(source || '').trim();
  if (!cleanSrc) return null;
  if (/^(?:data:|file:\/\/)/i.test(cleanSrc)) return cleanSrc;
  return chatMediaUriCache.get(`${accountId}::${cleanSrc}`) || null;
}

export function getCachedMuseChatMediaMeta(accountId: string, source?: string): MuseResolvedChatMedia | null {
  const cleanSrc = String(source || '').trim();
  if (!cleanSrc) return null;
  if (/^(?:data:|file:\/\/)/i.test(cleanSrc)) return { localUri: cleanSrc };
  return chatMediaMetaCache.get(`${accountId}::${cleanSrc}`) || null;
}

export async function resolveMuseChatMediaMeta(
  accountId: string,
  source?: string,
  kindHint?: 'image' | 'audio' | 'video' | 'document',
): Promise<MuseResolvedChatMedia | null> {
  const cleanSrc = String(source || '').trim();
  if (!cleanSrc) return null;
  if (/^(?:data:|file:\/\/)/i.test(cleanSrc)) return { localUri: cleanSrc };
  const cleanAcc = String(accountId || '').trim();
  if (!cleanAcc) {
    return /^https?:\/\//i.test(cleanSrc) && (kindHint === 'image' || kindHint === 'video')
      ? { localUri: cleanSrc }
      : null;
  }
  const cacheKey = `${cleanAcc}::${cleanSrc}`;
  const cachedMeta = chatMediaMetaCache.get(cacheKey);
  if (cachedMeta) return cachedMeta;
  const inflight = chatMediaInFlight.get(cacheKey);
  if (inflight) return inflight;
  const work = (async (): Promise<MuseResolvedChatMedia | null> => {
    try {
      if (typeof museNative.fetchChatMedia === 'function') {
        const res = await runWithChatMediaSlot(kindHint, () => museNative.fetchChatMedia!(cleanAcc, cleanSrc, kindHint ?? null));
        const uri = String(res?.localUri || '').trim();
        if (uri) {
          const meta: MuseResolvedChatMedia = {
            localUri: uri,
            ...(res?.mimeType ? { mimeType: res.mimeType } : {}),
            ...(typeof res?.posterUri === 'string' && res.posterUri.trim() ? { posterUri: res.posterUri.trim() } : {}),
            ...(typeof res?.durationSec === 'number' && Number.isFinite(res.durationSec) && res.durationSec > 0 ? { durationSec: res.durationSec } : {}),
            ...(typeof res?.width === 'number' && res.width > 0 ? { width: res.width } : {}),
            ...(typeof res?.height === 'number' && res.height > 0 ? { height: res.height } : {}),
          };
          setBoundedCacheEntry(chatMediaUriCache, cacheKey, uri, MAX_CHAT_MEDIA_CACHE);
          setBoundedCacheEntry(chatMediaMetaCache, cacheKey, meta, MAX_CHAT_MEDIA_CACHE);
          return meta;
        }
      }
      if (/^https?:\/\//i.test(cleanSrc)) {
        return { localUri: cleanSrc };
      }
      return null;
    } catch {
      return /^https?:\/\//i.test(cleanSrc) ? { localUri: cleanSrc } : null;
    } finally {
      chatMediaInFlight.delete(cacheKey);
    }
  })();
  chatMediaInFlight.set(cacheKey, work);
  return work;
}

export async function resolveMuseChatMedia(
  accountId: string,
  source?: string,
  kindHint?: 'image' | 'audio' | 'video' | 'document',
): Promise<string | null> {
  const meta = await resolveMuseChatMediaMeta(accountId, source, kindHint);
  return meta?.localUri || null;
}

const MUSE_DOC_CANDIDATE_RE = /\.(pdf|pptx?|docx?|xlsx?|csv|tsv|txt|rtf|md|markdown|mdx|json|jsonl|html?|ya?ml|xml|log)$/i;

export function isMuseDocumentPreviewCandidate(pathOrUrl?: string): boolean {
  const clean = String(pathOrUrl || '').trim();
  if (!clean) return false;
  if (/^(?:sandbox:\/\/|\/?(?:workspace|home|tmp|Users)\/|\/(?:fs|media)\/raw\/|\/api\/session\/fileserver-read\?)/i.test(clean)) {
    return true;
  }
  const bare = clean.split(/[?#]/)[0];
  return MUSE_DOC_CANDIDATE_RE.test(bare);
}

export async function fetchMuseChatDocumentFile(
  accountId: string,
  sourceOrPath: string,
  fileName?: string,
  mimeType?: string,
): Promise<{ localUri: string; mimeType?: string; sizeBytes?: number } | null> {
  const cleanAcc = String(accountId || '').trim();
  const cleanSrc = String(sourceOrPath || '').trim();
  if (!cleanSrc) return null;
  if (/^file:\/\//i.test(cleanSrc)) {
    return { localUri: cleanSrc };
  }
  const docFn = museNative.fetchChatDocument;
  const mediaFn = museNative.fetchChatMedia;
  const fetchFn = typeof docFn === 'function'
    ? () => docFn(cleanAcc, cleanSrc, fileName ?? null, mimeType ?? null)
    : typeof mediaFn === 'function'
      ? () => mediaFn(cleanAcc, cleanSrc, 'document')
      : null;
  if (cleanAcc && fetchFn) {
    try {
      const res = await fetchFn();
      if (res?.localUri) {
        return {
          localUri: res.localUri,
          ...(res.mimeType ? { mimeType: res.mimeType } : {}),
          ...(typeof res.sizeBytes === 'number' ? { sizeBytes: res.sizeBytes } : {}),
        };
      }
    } catch {
      // Fall through to workspace /fs/read cache if /fs/raw is unavailable for this path.
    }
  }
  if (cleanAcc && !/^https?:\/\//i.test(cleanSrc)) {
    try {
      const loaded = await readMuseWorkspaceFile(cleanAcc, cleanSrc);
      if ((loaded.dataBase64 || loaded.text !== undefined) && typeof museNative.cacheChatDocument === 'function') {
        const cached = await museNative.cacheChatDocument(
          cleanAcc,
          fileName || loaded.name || cleanSrc.split('/').pop() || 'document.txt',
          loaded.dataBase64 ?? null,
          loaded.text ?? null,
        );
        if (cached?.localUri) return cached;
      }
    } catch {
      return null;
    }
  }
  return null;
}

export async function presentMuseNativeFilePreview(fileUri: string, title?: string): Promise<boolean> {
  const cleanUri = String(fileUri || '').trim();
  if (!cleanUri || typeof museNative.presentFilePreview !== 'function') return false;
  try {
    return await museNative.presentFilePreview(cleanUri, title ?? null);
  } catch {
    return false;
  }
}

export async function readMuseChatDocumentBase64(fileUri: string): Promise<string | null> {
  const cleanUri = String(fileUri || '').trim();
  if (!cleanUri || typeof museNative.readChatDocumentBase64 !== 'function') return null;
  try {
    const res = await museNative.readChatDocumentBase64(cleanUri);
    return typeof res === 'string' && res.trim() ? res.trim() : null;
  } catch {
    return null;
  }
}

const docPreviewCache = new Map<string, string | null>();
const docPreviewInFlight = new Map<string, Promise<string | null>>();
const MAX_DOC_PREVIEW_CACHE = 60;
const DOC_PREVIEW_TEXT_RE = /\.(md|markdown|mdx|txt|csv|tsv|json|jsonl|html?|ya?ml|xml|js|jsx|ts|tsx|py|sh|sql|log)$/i;

export function clearMuseDocumentPreviewCache(): void {
  docPreviewCache.clear();
}

export function isMuseTextPreviewableFile(pathOrName?: string, mimeType?: string): boolean {
  const cleanMime = String(mimeType || '').trim().toLowerCase();
  if (cleanMime.startsWith('text/') || cleanMime === 'application/json' || cleanMime === 'application/xml') {
    return true;
  }
  const cleanName = String(pathOrName || '').split('?')[0].trim();
  return DOC_PREVIEW_TEXT_RE.test(cleanName);
}

/**
 * Lazily fetch and cache a snippet of text/markdown content from Muse VM (`fs.read`)
 * for inline document preview cards in chat.
 */
export async function fetchMuseDocumentPreview(
  accountId: string,
  filePath: string,
  reader: (acc: string, p: string) => Promise<{ text?: string }> = readMuseWorkspaceFile,
): Promise<string | null> {
  const cleanAcc = String(accountId || '').trim();
  const cleanPath = String(filePath || '').trim().replace(/^sandbox:\/\//i, '').replace(/^\/+/, '');
  if (!cleanAcc || !cleanPath) return null;
  const cacheKey = `${cleanAcc}::${cleanPath}`;
  if (docPreviewCache.has(cacheKey)) {
    return docPreviewCache.get(cacheKey) ?? null;
  }
  const inflight = docPreviewInFlight.get(cacheKey);
  if (inflight) return inflight;
  const work = (async () => {
    try {
      const res = await reader(cleanAcc, cleanPath);
      const raw = typeof res?.text === 'string' ? res.text.trim() : '';
      const snippet = raw ? raw.slice(0, 1600) : null;
      if (docPreviewCache.size >= MAX_DOC_PREVIEW_CACHE) {
        const oldest = docPreviewCache.keys().next().value;
        if (oldest) docPreviewCache.delete(oldest);
      }
      docPreviewCache.set(cacheKey, snippet);
      return snippet;
    } catch {
      return null;
    } finally {
      docPreviewInFlight.delete(cacheKey);
    }
  })();
  docPreviewInFlight.set(cacheKey, work);
  return work;
}

export async function cancelMuseChat(
  accountId: string,
  sessionId?: string,
  gatewayRequest = museNative.gatewayRequest,
): Promise<void> {
  const cleanAccount = String(accountId || '').trim();
  const cleanSession = String(sessionId || '').trim();
  if (!cleanAccount || !cleanSession || isMuseLazySessionId(cleanSession) || typeof gatewayRequest !== 'function') {
    return;
  }
  const payload = JSON.stringify({ session_id: cleanSession });
  try {
    const res = await gatewayRequest(cleanAccount, '/chat/cancel', 'POST', payload);
    if (res.status === 404 || res.status === 405) {
      await gatewayRequest(cleanAccount, '/api/chat/cancel', 'POST', payload).catch(() => undefined);
    }
  } catch {
    // Best-effort server cancellation must never break local stop.
  }
}

export async function selectMuseImageOption(
  accountId: string,
  widgetId: string,
  _hostMessageId?: string,
  path?: string,
  imageId?: string,
  optionIndex?: number,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<void> {
  const cleanAcc = String(accountId || '').trim();
  const cleanWidget = String(widgetId || '').trim();
  if (!cleanAcc || !cleanWidget || typeof gatewayRequest !== 'function') return;
  const body = JSON.stringify({
    widget_id: cleanWidget,
    base_version: 0,
    mutation_id: museNodeId('widget'),
    state: {
      version: 1,
      data: {
        selectedIndices: [optionIndex ?? 0],
        ...(path ? { selectedImage: { path, ...(imageId ? { image_id: imageId } : {}) } } : {}),
      },
    },
  });
  await museRequestWithFallback(
    cleanAcc,
    [
      { path: '/widgets/state/set', method: 'POST', body },
      { path: '/widgets/state-patch', method: 'POST', body },
      { path: '/widgets/state', method: 'POST', body },
    ],
    gatewayRequest,
  ).catch(() => undefined);
}

/** Archive or unarchive a Muse thread session with daemon/api path fallback. */
export async function archiveMuseAccountSession(
  accountId: string,
  sessionId: string,
  archived: boolean,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<void> {
  const cleanId = String(sessionId || '').trim();
  if (!cleanId || isMuseLazySessionId(cleanId)) return;
  const action = archived ? 'archive' : 'unarchive';
  const body = JSON.stringify({ method: `/api/session/${action}`, session_id: cleanId });
  const res = await museRequestWithFallback(
    accountId,
    [
      { path: `/session/${action}`, method: 'POST', body },
      { path: `/api/session/${action}`, method: 'POST', body },
    ],
    gatewayRequest,
  );
  if (res.status < 200 || res.status >= 300) {
    throw new Error(
      archived
        ? t('Muse 归档会话失败（HTTP {0}）', { '0': res.status || 0 })
        : t('Muse 取消归档会话失败（HTTP {0}）', { '0': res.status || 0 }),
    );
  }
}

/** Ping Muse VM gateway health via /connection/ping (fallback /api/ping, /identity, /chat/unread-count). */
export async function pingMuseConnection(
  accountId: string,
  presence: 'visible' | 'background' = 'visible',
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<boolean> {
  const cleanAcc = String(accountId || '').trim();
  if (!cleanAcc || typeof gatewayRequest !== 'function') return false;
  try {
    const res = await museRequestWithFallback(
      cleanAcc,
      [
        { path: '/connection/ping', method: 'POST', body: JSON.stringify({ presence }) },
        { path: '/api/ping', method: 'POST', body: JSON.stringify({ presence }) },
        { path: '/identity', method: 'GET', body: null },
        { path: '/chat/unread-count', method: 'GET', body: null },
      ],
      gatewayRequest,
    );
    return res.status >= 200 && res.status < 300;
  } catch {
    return false;
  }
}

/** Warm up a Muse chat thread so first turn / voice call starts with hot VM context. */
export async function warmupMuseChat(
  accountId: string,
  sessionId?: string | null,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<boolean> {
  const cleanAcc = String(accountId || '').trim();
  const cleanSid = String(sessionId || '').trim();
  if (!cleanAcc || typeof gatewayRequest !== 'function') return false;
  const payload = cleanSid && !isMuseLazySessionId(cleanSid)
    ? JSON.stringify({ session_id: cleanSid })
    : '{}';
  try {
    const res = await museRequestWithFallback(
      cleanAcc,
      [
        { path: '/chats/warmup', method: 'POST', body: payload },
        { path: '/api/chats/warmup', method: 'POST', body: payload },
      ],
      gatewayRequest,
    );
    return res.status >= 200 && res.status < 300;
  } catch {
    return false;
  }
}

/** Delete a conversation turn on Muse server history (best-effort fallback paths). */
export async function deleteMuseChatTurn(
  accountId: string,
  sessionId: string,
  messageId: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<boolean> {
  const cleanAcc = String(accountId || '').trim();
  const cleanSid = String(sessionId || '').trim();
  const cleanMsg = String(messageId || '').trim();
  if (!cleanAcc || !cleanSid || !cleanMsg || isMuseLazySessionId(cleanSid)) return false;
  const body = JSON.stringify({ session_id: cleanSid, message_id: cleanMsg, turn_id: cleanMsg });
  try {
    const res = await museRequestWithFallback(
      cleanAcc,
      [
        { path: '/chat/delete-turn', method: 'POST', body },
        { path: '/api/chat/delete-turn', method: 'POST', body },
      ],
      gatewayRequest,
    );
    return res.status >= 200 && res.status < 300;
  } catch {
    return false;
  }
}

/** Query Muse unread count & unread threads indicator. */
export async function fetchMuseUnreadCount(
  accountId: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<{ unreadCount: number; hasUnreadThreads: boolean }> {
  const cleanAcc = String(accountId || '').trim();
  if (!cleanAcc || typeof gatewayRequest !== 'function') {
    return { unreadCount: 0, hasUnreadThreads: false };
  }
  const [countRes, threadsRes] = await Promise.allSettled([
    gatewayRequest(cleanAcc, '/chat/unread-count', 'GET', null),
    gatewayRequest(cleanAcc, '/session/has-unread-threads', 'GET', null),
  ]);
  let unreadCount = 0;
  let hasUnreadThreads = false;
  if (countRes.status === 'fulfilled' && countRes.value.status >= 200 && countRes.value.status < 300) {
    const parsed = museJson(countRes.value.body);
    const val = Number(parsed.unread_count ?? parsed.unreadCount ?? parsed.count ?? 0);
    if (Number.isFinite(val) && val > 0) unreadCount = val;
    if (typeof parsed.has_unread === 'boolean') hasUnreadThreads = parsed.has_unread;
  }
  if (threadsRes.status === 'fulfilled' && threadsRes.value.status >= 200 && threadsRes.value.status < 300) {
    const parsed = museJson(threadsRes.value.body);
    if (typeof parsed.has_unread_threads === 'boolean') {
      hasUnreadThreads = parsed.has_unread_threads;
    } else if (typeof parsed.has_unread === 'boolean') {
      hasUnreadThreads = parsed.has_unread;
    } else if (typeof parsed.unread === 'boolean') {
      hasUnreadThreads = parsed.unread;
    }
  }
  return { unreadCount, hasUnreadThreads: hasUnreadThreads || unreadCount > 0 };
}

/** Best-effort voice status sync matching HatchApp /voice/* endpoints. */
export async function syncMuseVoiceStatus(
  accountId: string,
  params: { sessionId?: string; micMuted?: boolean; playbackState?: string; userSpeechStarted?: boolean },
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<void> {
  const cleanAcc = String(accountId || '').trim();
  if (!cleanAcc || typeof gatewayRequest !== 'function') return;
  const sid = params.sessionId && !isMuseLazySessionId(params.sessionId) ? params.sessionId.trim() : undefined;
  const tasks: Promise<unknown>[] = [];
  if (typeof params.micMuted === 'boolean') {
    tasks.push(
      gatewayRequest(
        cleanAcc,
        '/voice/mic-status',
        'POST',
        JSON.stringify({ muted: params.micMuted, ...(sid ? { session_id: sid } : {}) }),
      ).catch(() => undefined),
    );
  }
  if (params.playbackState) {
    tasks.push(
      gatewayRequest(
        cleanAcc,
        '/voice/playback-status',
        'POST',
        JSON.stringify({ status: params.playbackState, ...(sid ? { session_id: sid } : {}) }),
      ).catch(() => undefined),
    );
  }
  if (params.userSpeechStarted) {
    const speechBody = JSON.stringify({ ...(sid ? { session_id: sid } : {}) });
    tasks.push(
      museRequestWithFallback(
        cleanAcc,
        [
          { path: '/voice/user-speech-started', method: 'POST', body: speechBody },
          { path: '/voice/calls/user-speech', method: 'POST', body: speechBody },
        ],
        gatewayRequest,
      ).catch(() => undefined),
    );
  }
  await Promise.allSettled(tasks);
}

/** Resume an interrupted/in-flight Muse turn stream after app backgrounding or reconnect. */
export async function resumeMuseChat(
  accountId: string,
  sessionId: string,
  messageId?: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<boolean> {
  const cleanAcc = String(accountId || '').trim();
  const cleanSid = String(sessionId || '').trim();
  if (!cleanAcc || !cleanSid || isMuseLazySessionId(cleanSid) || typeof gatewayRequest !== 'function') {
    return false;
  }
  const body = JSON.stringify({
    session_id: cleanSid,
    ...(messageId ? { message_id: messageId } : {}),
  });
  try {
    const res = await museRequestWithFallback(
      cleanAcc,
      [
        { path: '/chat/resume', method: 'POST', body },
        { path: '/api/chat/resume', method: 'POST', body },
      ],
      gatewayRequest,
    );
    return res.status >= 200 && res.status < 300;
  } catch {
    return false;
  }
}

export type MuseVoicePipelineProfile = {
  id: string;
  label: string;
  description?: string;
  active?: boolean;
};

/** Fetch official Muse voice pipeline profiles (/voice/pipeline-profiles & /voice/pipeline-profile). */
export async function fetchMuseVoicePipelineProfiles(
  accountId: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<{ activeProfile?: string; profiles: MuseVoicePipelineProfile[] }> {
  const cleanAcc = String(accountId || '').trim();
  if (!cleanAcc || typeof gatewayRequest !== 'function') return { profiles: [] };
  const [listRes, activeRes] = await Promise.allSettled([
    museRequestWithFallback(
      cleanAcc,
      [
        { path: '/voice/pipeline-profiles', method: 'GET', body: null },
        { path: '/api/voice/pipeline-profiles', method: 'GET', body: null },
      ],
      gatewayRequest,
    ),
    museRequestWithFallback(
      cleanAcc,
      [
        { path: '/voice/pipeline-profile', method: 'GET', body: null },
        { path: '/api/voice/pipeline-profile', method: 'GET', body: null },
      ],
      gatewayRequest,
    ),
  ]);
  let activeProfile = '';
  if (activeRes.status === 'fulfilled' && activeRes.value.status >= 200 && activeRes.value.status < 300) {
    const obj = museJson(activeRes.value.body);
    activeProfile = String(obj.profile || obj.profile_id || obj.id || obj.name || '').trim();
  }
  const rows = listRes.status === 'fulfilled' && listRes.value.status >= 200 && listRes.value.status < 300
    ? unwrapMuseCollection(museJson(listRes.value.body), ['profiles', 'items', 'options', 'results'])
    : [];
  const profiles: MuseVoicePipelineProfile[] = rows.flatMap((row, idx) => {
    const id = String(row.id || row.profile || row.name || `profile-${idx}`).trim();
    const label = String(row.label || row.display_name || row.title || id).trim();
    if (!id) return [];
    const active = Boolean(row.active || row.is_active || row.selected || (activeProfile && id === activeProfile));
    if (active && !activeProfile) activeProfile = id;
    return [{
      id,
      label,
      ...(row.description ? { description: String(row.description).trim() } : {}),
      ...(active ? { active: true } : {}),
    }];
  });
  return { ...(activeProfile ? { activeProfile } : {}), profiles };
}

/** Switch official Muse voice call pipeline profile. */
export async function setMuseVoicePipelineProfile(
  accountId: string,
  profileId: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<void> {
  const cleanAcc = String(accountId || '').trim();
  const cleanProfile = String(profileId || '').trim();
  if (!cleanAcc || !cleanProfile) throw new Error(t('请选择有效的通话模式。'));
  const body = JSON.stringify({ profile: cleanProfile, profile_id: cleanProfile });
  const res = await museRequestWithFallback(
    cleanAcc,
    [
      { path: '/voice/pipeline-profile', method: 'POST', body },
      { path: '/api/voice/pipeline-profile', method: 'POST', body },
    ],
    gatewayRequest,
  );
  if (res.status < 200 || res.status >= 300) {
    throw new Error(t('切换 Muse 通话模式失败（HTTP {0}）。', { '0': res.status || 0 }));
  }
}

/** Rename a Muse Space (/api/spaces/rename fallback /spaces/rename). */
export async function renameMuseSpace(
  accountId: string,
  spaceId: string,
  name: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<void> {
  const cleanName = name.trim();
  const cleanSpace = spaceId.trim();
  if (!cleanSpace || !cleanName) throw new Error(t('请输入空间名称。'));
  const body = JSON.stringify({ slug: cleanSpace, id: cleanSpace, space_id: cleanSpace, name: cleanName, title: cleanName });
  const res = await museRequestWithFallback(
    accountId,
    [
      { service: 'daemon', path: '/spaces/rename', method: 'POST', body },
      { path: '/api/spaces/rename', method: 'POST', body },
    ],
    gatewayRequest,
  );
  if (res.status < 200 || res.status >= 300) {
    throw new Error(t('重命名 Muse 空间失败（HTTP {0}）。', { '0': res.status || 0 }));
  }
}

/** List paired Muse devices (/v1/devices/list fallback /devices). */
export async function listMusePairedDevices(
  accountId: string,
  gatewayRequest: MuseModule['gatewayRequest'] = museNative.gatewayRequest,
): Promise<Array<{ id: string; name: string; platform?: string }>> {
  const cleanAcc = String(accountId || '').trim();
  if (!cleanAcc || typeof gatewayRequest !== 'function') return [];
  const raw = await queryMuseFirstOk(
    cleanAcc,
    [
      { path: '/v1/devices/list', method: 'GET', body: null },
      { path: '/devices', method: 'GET', body: null },
    ],
    gatewayRequest,
  );
  if (!raw) return [];
  return unwrapMuseCollection(raw, ['devices', 'items', 'results']).flatMap((row, idx) => {
    const id = String(row.id || row.device_id || idx).trim();
    const name = String(row.name || row.device_name || row.model || id).trim();
    if (!name) return [];
    const platform = String(row.platform || row.os || '').trim() || undefined;
    return [{ id, name, ...(platform ? { platform } : {}) }];
  });
}

export type MuseLocationSnapshot = {
  ok: boolean;
  latitude?: number;
  longitude?: number;
  accuracy?: number;
  headingDeg?: number;
  cardinalDirection?: string;
  address?: string;
  permissionDenied?: boolean;
  error?: string;
};

export type MuseMapSnapshotResult = {
  ok: boolean;
  localUri?: string;
  latitude?: number;
  longitude?: number;
  title?: string;
  subtitle?: string;
  distanceMeters?: number;
  bearingDeg?: number;
  cardinalDirection?: string;
  error?: string;
};

const mapSnapshotCache = new Map<string, MuseMapSnapshotResult>();
const mapSnapshotInFlight = new Map<string, Promise<MuseMapSnapshotResult | null>>();

export async function getCurrentMuseLocation(resolveAddress = true): Promise<MuseLocationSnapshot> {
  if (typeof museNative.getCurrentLocationSnapshot !== 'function') {
    return { ok: false, error: t('当前设备暂不支持获取定位与朝向。') };
  }
  try {
    return await museNative.getCurrentLocationSnapshot(resolveAddress);
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : t('获取当前位置失败。') };
  }
}

export async function renderMuseChatMapSnapshot(params: {
  title: string;
  query?: string;
  latitude?: number;
  longitude?: number;
  includeUserLocation?: boolean;
}): Promise<MuseMapSnapshotResult | null> {
  if (typeof museNative.renderMapSnapshot !== 'function') return null;
  const cleanTitle = String(params.title || '').trim();
  const cleanQuery = String(params.query || cleanTitle).trim();
  const lat = typeof params.latitude === 'number' && Number.isFinite(params.latitude) ? params.latitude : null;
  const lng = typeof params.longitude === 'number' && Number.isFinite(params.longitude) ? params.longitude : null;
  const key = `${lat ?? 'q'}:${lng ?? 'q'}:${cleanQuery}`;
  const cached = mapSnapshotCache.get(key);
  if (cached?.ok && cached.localUri) return cached;
  const inflight = mapSnapshotInFlight.get(key);
  if (inflight) return inflight;
  const work = (async () => {
    try {
      const res = await museNative.renderMapSnapshot!(cleanTitle, cleanQuery, lat, lng, params.includeUserLocation ?? true);
      if (res?.ok && res.localUri) {
        if (mapSnapshotCache.size >= 40) {
          const oldest = mapSnapshotCache.keys().next().value;
          if (oldest) mapSnapshotCache.delete(oldest);
        }
        mapSnapshotCache.set(key, res);
        return res;
      }
      return null;
    } catch {
      return null;
    } finally {
      mapSnapshotInFlight.delete(key);
    }
  })();
  mapSnapshotInFlight.set(key, work);
  return work;
}

