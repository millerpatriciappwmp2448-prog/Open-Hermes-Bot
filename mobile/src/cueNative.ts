import { EventEmitter, requireNativeModule, type EventSubscription } from 'expo-modules-core';
import { Platform } from 'react-native';
import type { Attachment } from './data';
import { t } from './i18n';
import type { Schedule, ScheduleState } from './schedules';

export type CueOfficialVoiceEvent = {
  type: 'state' | 'phase' | 'caption' | 'error';
  state?: 'connecting' | 'connected' | 'ready' | 'ended';
  stage?: string;
  phase?: 'listening' | 'thinking' | 'speaking';
  role?: 'user' | 'assistant';
  text?: string;
  code?: string;
  message?: string;
};

type CueNativeEvents = {
  onCueSocketEvent: (event: { accountId?: string; sessionId: string; type: string; data?: string; error?: string; code?: number }) => void;
  onCueOfficialVoiceEvent: (event: CueOfficialVoiceEvent) => void;
};

type CueCookieEntry = {
  name: string;
  value: string;
  domain?: string;
  path?: string;
  expires?: number;
  secure?: boolean;
  httpOnly?: boolean;
};
type NativeProxyPayload = { enabled: boolean; scheme: string; host: string; port: number; username?: string; password?: string };

export type CueUploadedAttachment = {
  id: string;
  type: 'image' | 'file';
  filename: string;
  url: string;
  contentType: string;
};

export type CueSessionFile = {
  id: string;
  filename: string;
  url: string;
  signedUrl?: string;
  contentType?: string;
  sizeBytes?: number;
  createdAtMs?: number;
  isImage?: boolean;
};

export type CueSkillItem = {
  id: string;
  name: string;
  description?: string;
  enabled: boolean;
  source?: string;
};

export type CueConnectorItem = {
  uid: string;
  name: string;
  description?: string;
  enabled: boolean;
  connected?: boolean;
  category?: string;
  isBuiltIn?: boolean;
};

export type CueVoiceOption = {
  id: string;
  name: string;
  description?: string;
  previewUrl?: string;
  language?: string;
  gender?: string;
};

export type CueCreditsInfo = {
  limitCredits: number;
  usedCredits: number;
  remainingCredits: number;
  weeklyRemainingCredits?: number;
  purchasedRemainingCredits?: number;
  windowEndMs?: number;
  canStartUsage: boolean;
};

export type CueSandboxStatus = {
  status: string;
  sandboxId?: string;
  running: boolean;
};

export type CueKnowledgeItem = {
  uid: string;
  name: string;
  content: string;
  trigger?: string;
  enabled: boolean;
};

export type CueTriggerItem = {
  uid: string;
  title: string;
  mode?: string;
  description?: string;
  enabled: boolean;
  revision: number;
};

type CueNativeModule = {
  selectLoginSession(storeId: string, accountId: string): Promise<void>;
  captureAccount(accountId: string, storeId: string): Promise<void>;
  commitStagedAccount(accountId: string, storeId: string): Promise<void>;
  discardStagedAccount(accountId: string): Promise<void>;
  activateAccount(accountId: string, storeId: string): Promise<void>;
  clearLoginSession(storeId: string): Promise<void>;
  removeLoginStore(storeId: string): Promise<void>;
  hasLoginSession(storeId: string): Promise<boolean>;
  hasAuthCookie(storeId: string): Promise<boolean>;
  startSystemBrowserLogin(storeId: string, preferEphemeral: boolean): Promise<{ ok: boolean }>;
  importSessionCookies(storeId: string, entries: CueCookieEntry[]): Promise<void>;
  exportSessionCookies?: (accountId: string) => Promise<CueCookieEntry[]>;
  setProxyConfig(config: NativeProxyPayload): Promise<void>;
  currentRequest(path: string, method: string, body?: string | null): Promise<{ status: number; body: string }>;
  stagedRequest(accountId: string, path: string, method: string, body?: string | null): Promise<{ status: number; body: string }>;
  request(accountId: string, path: string, method: string, body?: string | null): Promise<{ status: number; body: string }>;
  startSocket(accountId: string, sessionId: string): Promise<void>;
  sendMessage(accountId: string, sessionId: string, text: string): Promise<void>;
  sendMessageWithAttachments?(accountId: string, sessionId: string, text: string, attachments: CueUploadedAttachment[]): Promise<void>;
  uploadPresignedFile?(uploadUrl: string, fileUri: string, contentType: string): Promise<{ status: number; ok: boolean }>;
  startOfficialVoiceCall?(accountId: string, sessionId: string, agentDisplayName?: string | null, language?: string | null): Promise<void>;
  setOfficialVoiceMuted?(muted: boolean): Promise<void>;
  setOfficialVoiceSpeaker?(enabled: boolean): Promise<void>;
  stopOfficialVoiceCall?(): Promise<void>;
  sendSocket(accountId: string, sessionId: string, packet: string): Promise<void>;
  queueMessage(accountId: string, sessionId: string, text: string): Promise<void>;
  stopSocket(accountId: string, sessionId: string): Promise<void>;
  signOut(accountId: string, storeId?: string): Promise<void>;
};

const unavailable = async () => { throw new Error('Cue account access is only available in the iOS app.'); };
const nativeModule: CueNativeModule = Platform.OS === 'ios' ? requireNativeModule<CueNativeModule>('HermesCue') : {
  selectLoginSession: unavailable as CueNativeModule['selectLoginSession'],
  captureAccount: unavailable as CueNativeModule['captureAccount'],
  commitStagedAccount: unavailable as CueNativeModule['commitStagedAccount'],
  discardStagedAccount: unavailable as CueNativeModule['discardStagedAccount'],
  activateAccount: unavailable as CueNativeModule['activateAccount'],
  clearLoginSession: async () => undefined,
  removeLoginStore: async () => undefined,
  hasLoginSession: async () => false,
  hasAuthCookie: async () => false,
  startSystemBrowserLogin: unavailable as CueNativeModule['startSystemBrowserLogin'],
  importSessionCookies: unavailable as CueNativeModule['importSessionCookies'],
  exportSessionCookies: async () => [],
  setProxyConfig: async () => undefined,
  currentRequest: unavailable as CueNativeModule['currentRequest'],
  stagedRequest: unavailable as CueNativeModule['stagedRequest'],
  request: unavailable as CueNativeModule['request'],
  startSocket: unavailable as CueNativeModule['startSocket'],
  sendMessage: unavailable as CueNativeModule['sendMessage'],
  sendMessageWithAttachments: unavailable as CueNativeModule['sendMessageWithAttachments'],
  uploadPresignedFile: unavailable as CueNativeModule['uploadPresignedFile'],
  startOfficialVoiceCall: unavailable as CueNativeModule['startOfficialVoiceCall'],
  setOfficialVoiceMuted: async () => undefined,
  setOfficialVoiceSpeaker: async () => undefined,
  stopOfficialVoiceCall: async () => undefined,
  sendSocket: unavailable as CueNativeModule['sendSocket'],
  queueMessage: unavailable as CueNativeModule['queueMessage'],
  stopSocket: unavailable as CueNativeModule['stopSocket'],
  signOut: async () => undefined,
};
const emitter = Platform.OS === 'ios' ? new EventEmitter<CueNativeEvents>(nativeModule as unknown as EventEmitter<CueNativeEvents>) : null;

export const addCueOfficialVoiceListener = (listener: CueNativeEvents['onCueOfficialVoiceEvent']): EventSubscription =>
  emitter?.addListener('onCueOfficialVoiceEvent', listener) ?? ({ remove() {} } as EventSubscription);

export const cueNative = {
  selectLoginSession: nativeModule.selectLoginSession,
  captureAccount: nativeModule.captureAccount,
  commitStagedAccount: nativeModule.commitStagedAccount,
  discardStagedAccount: nativeModule.discardStagedAccount,
  activateAccount: nativeModule.activateAccount,
  clearLoginSession: nativeModule.clearLoginSession,
  removeLoginStore: nativeModule.removeLoginStore,
  hasLoginSession: nativeModule.hasLoginSession,
  hasAuthCookie: nativeModule.hasAuthCookie,
  startSystemBrowserLogin: nativeModule.startSystemBrowserLogin,
  importSessionCookies: nativeModule.importSessionCookies,
  exportSessionCookies: nativeModule.exportSessionCookies,
  setProxyConfig: nativeModule.setProxyConfig,
  currentRequest: nativeModule.currentRequest,
  stagedRequest: nativeModule.stagedRequest,
  request: nativeModule.request,
  startSocket: nativeModule.startSocket,
  sendMessage: nativeModule.sendMessage,
  sendMessageWithAttachments: nativeModule.sendMessageWithAttachments,
  uploadPresignedFile: nativeModule.uploadPresignedFile,
  startOfficialVoiceCall: nativeModule.startOfficialVoiceCall,
  setOfficialVoiceMuted: nativeModule.setOfficialVoiceMuted,
  setOfficialVoiceSpeaker: nativeModule.setOfficialVoiceSpeaker,
  stopOfficialVoiceCall: nativeModule.stopOfficialVoiceCall,
  sendSocket: nativeModule.sendSocket,
  queueMessage: nativeModule.queueMessage,
  stopSocket: nativeModule.stopSocket,
  signOut: nativeModule.signOut,
  addSocketListener: (listener: CueNativeEvents['onCueSocketEvent']) => emitter?.addListener('onCueSocketEvent', listener) ?? { remove() {} },
  addOfficialVoiceListener: addCueOfficialVoiceListener,
};

type CueRequestFn = (accountId: string, path: string, method: string, body?: string | null) => Promise<{ status: number; body: string }>;

function parseJsonSafe(raw: string): Record<string, any> {
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, any>) : {};
  } catch {
    return {};
  }
}

function cueRpcErrorMessage(status: number, body: string, fallback: string): string {
  const parsed = parseJsonSafe(body);
  const msg = parsed?.error?.message || parsed?.message || parsed?.error_message;
  if (typeof msg === 'string' && msg.trim()) return msg.trim();
  return `${t(fallback)} (HTTP ${status || 0})`;
}

function cueTimestampMs(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return value > 1e12 ? Math.round(value) : Math.round(value * 1000);
  }
  if (typeof value === 'string' && value.trim()) {
    const num = Number(value.trim());
    if (Number.isFinite(num) && num > 0) {
      return num > 1e12 ? Math.round(num) : Math.round(num * 1000);
    }
    const parsed = Date.parse(value.trim());
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return 0;
}

function isImageCueFile(name: string, contentType?: string): boolean {
  if (contentType && contentType.toLowerCase().startsWith('image/')) return true;
  return /\.(png|jpe?g|webp|gif|heic|heif|bmp)$/i.test(name);
}

export async function listCueSessionFiles(
  accountId: string,
  sessionId: string,
  requestFn: CueRequestFn = cueNative.request,
): Promise<CueSessionFile[]> {
  if (!accountId || !sessionId) return [];
  const query = new URLSearchParams({ sessionId, type: 'private' }).toString();
  const res = await requestFn(accountId, `/api/chat/getSessionFilesV2?${query}`, 'GET', null);
  if (res.status < 200 || res.status >= 300) {
    throw new Error(cueRpcErrorMessage(res.status, res.body, '读取 Cue 会话文件失败'));
  }
  const data = parseJsonSafe(res.body);
  const candidates = Array.isArray(data.files)
    ? data.files
    : Array.isArray(data.items)
      ? data.items
      : Array.isArray(data.data?.files)
        ? data.data.files
        : Array.isArray(data.data)
          ? data.data
          : [];
  const seen = new Set<string>();
  const out: CueSessionFile[] = [];
  for (const row of candidates) {
    if (!row || typeof row !== 'object') continue;
    const item = row as Record<string, any>;
    const id = String(item.fileId || item.file_id || item.id || item.uid || '');
    const filename = String(item.filename || item.name || item.title || item.fileName || id || 'file');
    const url = String(item.fileUrl || item.file_url || item.url || item.signedUrl || item.signed_url || '');
    const key = id || `${filename}:${url}`;
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const contentType = String(item.contentType || item.content_type || item.mimeType || item.mime_type || '');
    const sizeRaw = Number(item.fileSize ?? item.file_size ?? item.sizeBytes ?? item.size);
    const createdAtMs = cueTimestampMs(item.createdAt ?? item.created_at ?? item.updatedAt ?? item.timestamp);
    out.push({
      id: id || key,
      filename,
      url,
      ...(typeof item.signedUrl === 'string' && item.signedUrl ? { signedUrl: item.signedUrl } : {}),
      ...(contentType ? { contentType } : {}),
      ...(Number.isFinite(sizeRaw) && sizeRaw > 0 ? { sizeBytes: sizeRaw } : {}),
      ...(createdAtMs > 0 ? { createdAtMs } : {}),
      isImage: isImageCueFile(filename, contentType),
    });
  }
  return out.sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
}

export async function getCueDownloadUrl(
  accountId: string,
  signedCdnUrl: string,
  requestFn: CueRequestFn = cueNative.request,
): Promise<string> {
  if (!accountId || !signedCdnUrl) return signedCdnUrl;
  const res = await requestFn(accountId, '/api/chat/getDownloadUrl', 'POST', JSON.stringify({ signedCdnUrl }));
  if (res.status < 200 || res.status >= 300) {
    throw new Error(cueRpcErrorMessage(res.status, res.body, '获取 Cue 文件下载链接失败'));
  }
  const data = parseJsonSafe(res.body);
  return String(data.downloadUrl || data.download_url || data.url || signedCdnUrl);
}

export async function deleteCueSessionFile(
  accountId: string,
  sessionId: string,
  fileId: string,
  requestFn: CueRequestFn = cueNative.request,
): Promise<void> {
  const res = await requestFn(accountId, '/api/chat/deleteSessionFile', 'POST', JSON.stringify({ sessionId, fileId }));
  if (res.status < 200 || res.status >= 300) {
    throw new Error(cueRpcErrorMessage(res.status, res.body, '删除 Cue 文件失败'));
  }
  const data = parseJsonSafe(res.body);
  if (data.ok && data.ok !== 'yes' && data.ok !== true) {
    throw new Error(t('Cue 服务器拒绝删除该文件。'));
  }
}

export async function prepareCueAttachment(
  accountId: string,
  attachment: Attachment,
  deps: {
    requestFn?: CueRequestFn;
    uploadFn?: (uploadUrl: string, fileUri: string, contentType: string) => Promise<{ status: number; ok: boolean }>;
  } = {},
): Promise<CueUploadedAttachment> {
  const requestFn = deps.requestFn || cueNative.request;
  const uploadFn = deps.uploadFn || cueNative.uploadPresignedFile;
  if (!accountId) throw new Error(t('缺少 Cue 账号标识。'));
  if (!attachment.uri) throw new Error(t('找不到本地附件路径。'));
  if (typeof uploadFn !== 'function') throw new Error(t('当前平台暂不支持上传附件到 Cue。'));

  const filename = (attachment.name || 'attachment').trim() || 'attachment';
  const isImg = isImageCueFile(filename, attachment.mimeType);
  const contentType = attachment.mimeType || (isImg ? 'image/jpeg' : 'application/octet-stream');
  let fileSize = typeof attachment.bytes === 'number' && Number.isFinite(attachment.bytes) && attachment.bytes > 0
    ? Math.round(attachment.bytes)
    : 0;
  if (!fileSize) {
    try {
      const fs = require('expo-file-system') as { getInfoAsync?: (uri: string, opts?: { size?: boolean }) => Promise<{ exists?: boolean; size?: number }> };
      const info = await fs?.getInfoAsync?.(attachment.uri, { size: true });
      if (info && typeof info.size === 'number' && info.size > 0) fileSize = Math.round(info.size);
    } catch {
      // Ignore in non-Expo test environment
    }
  }
  if (!fileSize) fileSize = 1024;
  if (fileSize > 25 * 1024 * 1024) {
    throw new Error(t('附件大小超过 25 MB 限制。'));
  }

  const presignRes = await requestFn(
    accountId,
    '/api/chat/getPresignedUploadUrl',
    'POST',
    JSON.stringify({ filename, fileType: contentType, fileSize }),
  );
  if (presignRes.status < 200 || presignRes.status >= 300) {
    throw new Error(cueRpcErrorMessage(presignRes.status, presignRes.body, '申请 Cue 上传凭据失败'));
  }
  const presign = parseJsonSafe(presignRes.body);
  const uploadUrl = String(presign.uploadUrl || presign.upload_url || '');
  const id = String(presign.id || '');
  if (!uploadUrl || !id) {
    throw new Error(t('Cue 未返回有效的文件上传地址。'));
  }

  const putRes = await uploadFn(uploadUrl, attachment.uri, contentType);
  if (!putRes?.ok) {
    throw new Error(`${t('上传文件到 Cue 存储失败')} (HTTP ${putRes?.status || 0})`);
  }

  const completeRes = await requestFn(
    accountId,
    '/api/chat/uploadComplete',
    'POST',
    JSON.stringify({ id, filename, fileSize }),
  );
  if (completeRes.status < 200 || completeRes.status >= 300) {
    throw new Error(cueRpcErrorMessage(completeRes.status, completeRes.body, '确认 Cue 文件上传失败'));
  }
  const completed = parseJsonSafe(completeRes.body);
  const fileUrl = String(completed.fileUrl || completed.file_url || '');
  if (!fileUrl) {
    throw new Error(t('Cue 未返回上传后的文件访问链接。'));
  }

  return {
    id,
    type: isImg ? 'image' : 'file',
    filename,
    url: fileUrl,
    contentType,
  };
}

export async function listCueSchedules(
  accountId: string,
  requestFn: CueRequestFn = cueNative.request,
): Promise<Schedule[]> {
  if (!accountId) return [];
  const res = await requestFn(
    accountId,
    '/session.v1.SessionService/ListScheduledTasks',
    'POST',
    JSON.stringify({ page: 1, pageSize: 50 }),
  );
  if (res.status < 200 || res.status >= 300) {
    throw new Error(cueRpcErrorMessage(res.status, res.body, '读取 Cue 定时任务失败'));
  }
  const data = parseJsonSafe(res.body);
  const tasks = Array.isArray(data.tasks) ? data.tasks : Array.isArray(data.items) ? data.items : [];
  const out: Schedule[] = [];
  for (const raw of tasks) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, any>;
    const id = String(item.uid || item.id || '');
    if (!id) continue;
    const rawStatus = String(item.status || item.state || '').toLowerCase();
    let state: ScheduleState = 'unknown';
    if (rawStatus.includes('pause') || rawStatus.includes('disable') || rawStatus.includes('stop') || item.enabled === false) {
      state = 'paused';
    } else if (rawStatus.includes('fail') || rawStatus.includes('error')) {
      state = 'failed';
    } else if (rawStatus.includes('done') || rawStatus.includes('complete')) {
      state = 'done';
    } else if (rawStatus.includes('active') || rawStatus.includes('enable') || rawStatus.includes('sched') || rawStatus.includes('run') || item.enabled === true) {
      state = 'scheduled';
    } else {
      state = 'scheduled';
    }
    const scheduleObj = item.scheduleTime || item.schedule_time || item.schedule || {};
    const when = String(
      item.scheduleDisplay ||
      item.schedule_display ||
      scheduleObj?.display ||
      scheduleObj?.cron ||
      item.cron ||
      t('Cue 定时计划'),
    );
    out.push({
      id,
      name: String(item.title || item.name || t('Cue 定时任务')),
      when,
      expression: String(scheduleObj?.cron || item.cron || ''),
      prompt: String(item.detail || item.prompt || ''),
      state,
      nextRun: cueTimestampMs(item.nextRunAt ?? item.next_run_at ?? item.nextExecutionTime),
      lastRun: cueTimestampMs(item.lastRunAt ?? item.last_run_at ?? item.lastExecutionTime),
      lastStatus: String(item.lastStatus || item.last_status || rawStatus || ''),
      lastError: String(item.lastError || item.last_error || ''),
      lastDeliveryError: '',
      deliver: 'Cue',
      noAgent: false,
      completed: Number(item.runCount ?? item.completedCount ?? 0) || 0,
      source: 'cue',
    });
  }
  return out;
}

export async function toggleCueSchedule(
  accountId: string,
  uid: string,
  enabled: boolean,
  requestFn: CueRequestFn = cueNative.request,
): Promise<void> {
  const res = await requestFn(
    accountId,
    '/session.v1.SessionService/UpdateScheduledTask',
    'POST',
    JSON.stringify({ uid, status: enabled ? 'active' : 'paused', enabled }),
  );
  if (res.status < 200 || res.status >= 300) {
    throw new Error(cueRpcErrorMessage(res.status, res.body, enabled ? '恢复 Cue 定时任务失败' : '暂停 Cue 定时任务失败'));
  }
}

export async function deleteCueSchedule(
  accountId: string,
  uid: string,
  requestFn: CueRequestFn = cueNative.request,
): Promise<void> {
  const res = await requestFn(
    accountId,
    '/session.v1.SessionService/DeleteScheduledTask',
    'POST',
    JSON.stringify({ uid }),
  );
  if (res.status < 200 || res.status >= 300) {
    throw new Error(cueRpcErrorMessage(res.status, res.body, '删除 Cue 定时任务失败'));
  }
}

export async function listCueSkills(
  accountId: string,
  requestFn: CueRequestFn = cueNative.request,
): Promise<CueSkillItem[]> {
  if (!accountId) return [];
  const res = await requestFn(accountId, '/skill.v1.SkillService/ListSkills', 'POST', '{}');
  if (res.status < 200 || res.status >= 300) {
    throw new Error(cueRpcErrorMessage(res.status, res.body, '读取 Cue 技能列表失败'));
  }
  const data = parseJsonSafe(res.body);
  const rows = [
    ...(Array.isArray(data.skills) ? data.skills : []),
    ...(Array.isArray(data.userAddedSkills) ? data.userAddedSkills : []),
    ...(Array.isArray(data.items) ? data.items : []),
  ];
  const seen = new Set<string>();
  const out: CueSkillItem[] = [];
  for (const raw of rows) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, any>;
    const id = String(item.id || item.skillId || item.skill_id || '');
    const name = String(item.name || item.title || item.slug || id);
    if (!id && !name) continue;
    const key = id || name;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      id: key,
      name,
      ...(typeof item.description === 'string' && item.description ? { description: item.description } : {}),
      enabled: item.enabled !== false && item.isEnabled !== false,
      ...(typeof item.source === 'string' && item.source ? { source: item.source } : {}),
    });
  }
  return out;
}

export async function toggleCueSkill(
  accountId: string,
  skillId: string,
  enabled: boolean,
  requestFn: CueRequestFn = cueNative.request,
): Promise<void> {
  const res = await requestFn(accountId, '/skill.v1.SkillService/ToggleSkill', 'POST', JSON.stringify({ skillId, enabled }));
  if (res.status < 200 || res.status >= 300) {
    throw new Error(cueRpcErrorMessage(res.status, res.body, '切换 Cue 技能状态失败'));
  }
}

export async function listCueConnectors(
  accountId: string,
  requestFn: CueRequestFn = cueNative.request,
): Promise<CueConnectorItem[]> {
  if (!accountId) return [];
  const res = await requestFn(accountId, '/connectors.v1.ConnectorsService/ListConnectors', 'POST', JSON.stringify({ offset: 0, limit: 100 }));
  if (res.status < 200 || res.status >= 300) {
    throw new Error(cueRpcErrorMessage(res.status, res.body, '读取 Cue 连接器列表失败'));
  }
  const data = parseJsonSafe(res.body);
  const rows = Array.isArray(data.connectors) ? data.connectors : Array.isArray(data.items) ? data.items : [];
  const seen = new Set<string>();
  const out: CueConnectorItem[] = [];
  for (const raw of rows) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, any>;
    const uid = String(item.uid || item.id || '');
    const name = String(item.name || item.displayName || item.title || uid);
    if (!uid || seen.has(uid)) continue;
    seen.add(uid);
    const isBuiltIn = Boolean(item.builtConfig?.builtIn || item.builtIn || item.isBuiltIn || item.built_in);
    out.push({
      uid,
      name,
      ...(typeof item.description === 'string' && item.description ? { description: item.description } : {}),
      enabled: Boolean(item.isEnabled ?? item.enabled ?? item.is_enabled),
      connected: Boolean(item.isConnected ?? item.connected ?? item.authorized ?? item.isEnabled ?? item.enabled),
      ...(typeof item.category === 'string' && item.category ? { category: item.category } : {}),
      ...(isBuiltIn ? { isBuiltIn } : {}),
    });
  }
  return out;
}

export async function enableCueConnector(
  accountId: string,
  uid: string,
  enable: boolean,
  requestFn: CueRequestFn = cueNative.request,
): Promise<void> {
  const res = await requestFn(accountId, '/connectors.v1.ConnectorsService/EnableConnector', 'POST', JSON.stringify({ uid, enable }));
  if (res.status < 200 || res.status >= 300) {
    throw new Error(cueRpcErrorMessage(res.status, res.body, '更新 Cue 连接器状态失败'));
  }
}

export async function listCueAgentVoices(
  accountId: string,
  agentId?: string,
  requestFn: CueRequestFn = cueNative.request,
): Promise<{ voices: CueVoiceOption[]; activeVoiceId: string }> {
  if (!accountId) return { voices: [], activeVoiceId: '' };
  const [voicesRes, settingsRes, agentRes] = await Promise.all([
    requestFn(accountId, '/agents.v1.AgentsService/ListAgentVoices', 'POST', '{}'),
    requestFn(accountId, '/agents.v1.AgentsService/GetAgentVoiceSettings', 'POST', '{}').catch(() => ({ status: 0, body: '{}' })),
    agentId && !agentId.startsWith('orchestrator:')
      ? requestFn(accountId, '/agents.v1.AgentsService/GetAgent', 'POST', JSON.stringify({ agentId })).catch(() => ({ status: 0, body: '{}' }))
      : Promise.resolve({ status: 0, body: '{}' }),
  ]);
  if (voicesRes.status < 200 || voicesRes.status >= 300) {
    throw new Error(cueRpcErrorMessage(voicesRes.status, voicesRes.body, '读取 Cue 语音音色列表失败'));
  }
  const voicesJson = parseJsonSafe(voicesRes.body);
  const rawVoices = Array.isArray(voicesJson.voices)
    ? voicesJson.voices
    : Array.isArray(voicesJson.items)
      ? voicesJson.items
      : [];
  const voices: CueVoiceOption[] = [];
  const seen = new Set<string>();
  for (const raw of rawVoices) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, any>;
    const id = String(item.voiceId || item.voice_id || item.id || '');
    const name = String(item.name || item.displayName || id);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    voices.push({
      id,
      name,
      ...(typeof item.description === 'string' && item.description ? { description: item.description } : {}),
      ...(typeof item.previewUrl === 'string' && item.previewUrl ? { previewUrl: item.previewUrl } : {}),
      ...(typeof item.language === 'string' && item.language ? { language: item.language } : {}),
      ...(typeof item.gender === 'string' && item.gender ? { gender: item.gender } : {}),
    });
  }
  const agentJson = parseJsonSafe(agentRes.body);
  const settingsJson = parseJsonSafe(settingsRes.body);
  const activeVoiceId = String(
    agentJson?.agent?.voiceId ||
    agentJson?.agent?.voice_id ||
    agentJson?.voiceId ||
    settingsJson?.defaults?.voiceId ||
    settingsJson?.defaults?.voice_id ||
    settingsJson?.voiceId ||
    '',
  );
  return { voices, activeVoiceId };
}

export async function updateCueAgentVoice(
  accountId: string,
  agentId: string,
  voiceId: string,
  requestFn: CueRequestFn = cueNative.request,
): Promise<void> {
  if (!agentId || agentId.startsWith('orchestrator:')) {
    throw new Error(t('Cue 主会话暂使用默认账号语音设置。'));
  }
  const res = await requestFn(
    accountId,
    '/agents.v1.AgentsService/UpdateAgent',
    'POST',
    JSON.stringify({ agentId, voiceId }),
  );
  if (res.status < 200 || res.status >= 300) {
    throw new Error(cueRpcErrorMessage(res.status, res.body, '保存 Cue 语音音色失败'));
  }
}

export async function startCueSandbox(
  accountId: string,
  sessionId?: string,
  requestFn: CueRequestFn = cueNative.request,
): Promise<void> {
  const res = await requestFn(
    accountId,
    '/api/chat/startSandbox',
    'POST',
    JSON.stringify({ ...(sessionId ? { sessionId } : {}) }),
  );
  if (res.status < 200 || res.status >= 300) {
    throw new Error(cueRpcErrorMessage(res.status, res.body, '唤醒 Cue 云端沙箱失败'));
  }
}

export async function fetchCueCredits(
  accountId: string,
  requestFn: CueRequestFn = cueNative.request,
): Promise<CueCreditsInfo | null> {
  if (!accountId) return null;
  const res = await requestFn(accountId, '/user.v1.SubscriptionService/GetAgentsAvailableCredits', 'POST', '{}');
  if (res.status < 200 || res.status >= 300) {
    throw new Error(cueRpcErrorMessage(res.status, res.body, '读取 Cue 积分额度失败'));
  }
  const data = parseJsonSafe(res.body);
  const limitCredits = Number(data.limitCredits ?? data.limit_credits ?? 0);
  const usedCredits = Number(data.usedCredits ?? data.used_credits ?? 0);
  const remainingCredits = Number(data.remainingCredits ?? data.remaining_credits ?? Math.max(0, limitCredits - usedCredits));
  const weeklyRemainingCredits = Number(data.weeklyRemainingCredits ?? data.weekly_remaining_credits);
  const purchasedRemainingCredits = Number(data.purchasedRemainingCredits ?? data.purchased_remaining_credits);
  const windowEndMs = cueTimestampMs(data.windowEndMs ?? data.window_end_ms);
  return {
    limitCredits: Number.isFinite(limitCredits) ? limitCredits : 0,
    usedCredits: Number.isFinite(usedCredits) ? usedCredits : 0,
    remainingCredits: Number.isFinite(remainingCredits) ? remainingCredits : 0,
    ...(Number.isFinite(weeklyRemainingCredits) ? { weeklyRemainingCredits } : {}),
    ...(Number.isFinite(purchasedRemainingCredits) ? { purchasedRemainingCredits } : {}),
    ...(windowEndMs ? { windowEndMs } : {}),
    canStartUsage: data.canStartUsage !== false && data.can_start_usage !== false,
  };
}

export async function getCueSandboxStatus(
  accountId: string,
  sessionId: string,
  requestFn: CueRequestFn = cueNative.request,
): Promise<CueSandboxStatus> {
  if (!accountId || !sessionId) return { status: 'unknown', running: false };
  const res = await requestFn(accountId, `/api/chat/getSandboxStatus?sessionId=${encodeURIComponent(sessionId)}`, 'GET', null);
  if (res.status < 200 || res.status >= 300) {
    throw new Error(cueRpcErrorMessage(res.status, res.body, '读取 Cue 沙箱状态失败'));
  }
  const data = parseJsonSafe(res.body);
  const status = String(data.status || data.state || (data.running ? 'running' : 'idle')).trim();
  const lower = status.toLowerCase();
  const running = typeof data.running === 'boolean'
    ? data.running
    : lower === 'running' || lower === 'ready' || lower === 'active';
  const sandboxId = String(data.sandboxId || data.sandbox_id || '').trim() || undefined;
  return { status, ...(sandboxId ? { sandboxId } : {}), running };
}

export async function hardRestartCueSandbox(
  accountId: string,
  expectedSandboxId?: string,
  requestFn: CueRequestFn = cueNative.request,
): Promise<void> {
  const res = await requestFn(
    accountId,
    '/api/chat/hardRestartUserLongSandbox',
    'POST',
    JSON.stringify(expectedSandboxId ? { expectedSandboxId } : {}),
  );
  if (res.status < 200 || res.status >= 300) {
    throw new Error(cueRpcErrorMessage(res.status, res.body, '重启 Cue 云端沙箱失败'));
  }
}

export async function listCueKnowledge(
  accountId: string,
  sessionUid?: string,
  requestFn: CueRequestFn = cueNative.request,
): Promise<CueKnowledgeItem[]> {
  if (!accountId) return [];
  const res = await requestFn(
    accountId,
    '/knowledge.v1.KnowledgeService/ListKnowledge',
    'POST',
    JSON.stringify({ offset: 0, limit: 100, ...(sessionUid ? { sessionUid } : {}) }),
  );
  if (res.status < 200 || res.status >= 300) {
    throw new Error(cueRpcErrorMessage(res.status, res.body, '读取 Cue 知识库失败'));
  }
  const data = parseJsonSafe(res.body);
  const rows = Array.isArray(data.knowledge)
    ? data.knowledge
    : Array.isArray(data.knowledges)
      ? data.knowledges
      : Array.isArray(data.items)
        ? data.items
        : [];
  const out: CueKnowledgeItem[] = [];
  const seen = new Set<string>();
  for (const raw of rows) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, any>;
    const uid = String(item.uid || item.knowledgeUid || item.id || '').trim();
    const name = String(item.name || item.title || '').trim();
    const content = String(item.content || '').trim();
    if (!uid || seen.has(uid)) continue;
    seen.add(uid);
    out.push({
      uid,
      name: name || content.slice(0, 28) || uid,
      content,
      ...(typeof item.trigger === 'string' && item.trigger.trim() ? { trigger: item.trigger.trim() } : {}),
      enabled: item.enabled !== false,
    });
  }
  return out;
}

export async function createCueKnowledge(
  accountId: string,
  input: { name: string; content: string; trigger?: string },
  requestFn: CueRequestFn = cueNative.request,
): Promise<CueKnowledgeItem | null> {
  const name = input.name.trim();
  const content = input.content.trim();
  if (!name || !content) {
    throw new Error(t('请填写知识名称和具体内容。'));
  }
  const res = await requestFn(
    accountId,
    '/knowledge.v1.KnowledgeService/CreateKnowledge',
    'POST',
    JSON.stringify({ name, content, trigger: (input.trigger || '').trim(), enabled: true }),
  );
  if (res.status < 200 || res.status >= 300) {
    throw new Error(cueRpcErrorMessage(res.status, res.body, '创建 Cue 知识失败'));
  }
  const data = parseJsonSafe(res.body);
  const raw = (data.knowledge && typeof data.knowledge === 'object' ? data.knowledge : null) as Record<string, any> | null;
  if (!raw) return null;
  const uid = String(raw.uid || raw.knowledgeUid || raw.id || '').trim();
  if (!uid) return null;
  return {
    uid,
    name: String(raw.name || name),
    content: String(raw.content || content),
    ...(typeof raw.trigger === 'string' && raw.trigger.trim() ? { trigger: raw.trigger.trim() } : {}),
    enabled: raw.enabled !== false,
  };
}

export async function toggleCueKnowledge(
  accountId: string,
  knowledgeUid: string,
  enabled: boolean,
  requestFn: CueRequestFn = cueNative.request,
): Promise<void> {
  const res = await requestFn(
    accountId,
    '/knowledge.v1.KnowledgeService/UpdateKnowledgeEnabled',
    'POST',
    JSON.stringify({ knowledgeUid, enabled }),
  );
  if (res.status < 200 || res.status >= 300) {
    throw new Error(cueRpcErrorMessage(res.status, res.body, '切换 Cue 知识状态失败'));
  }
}

export async function deleteCueKnowledge(
  accountId: string,
  knowledgeUid: string,
  requestFn: CueRequestFn = cueNative.request,
): Promise<void> {
  const res = await requestFn(
    accountId,
    '/knowledge.v1.KnowledgeService/DeleteKnowledge',
    'POST',
    JSON.stringify({ knowledgeUid }),
  );
  if (res.status < 200 || res.status >= 300) {
    throw new Error(cueRpcErrorMessage(res.status, res.body, '删除 Cue 知识失败'));
  }
}

export async function createCueRemoteMcpConnector(
  accountId: string,
  input: {
    name: string;
    serverUrl: string;
    transport?: 'http' | 'sse';
    description?: string;
    clientId?: string;
    clientSecret?: string;
  },
  requestFn: CueRequestFn = cueNative.request,
): Promise<{ uid?: string }> {
  const name = input.name.trim();
  const serverUrl = input.serverUrl.trim();
  if (!name || !serverUrl) {
    throw new Error(t('请填写连接器名称与远程 MCP 服务地址。'));
  }
  const transportType = input.transport === 'sse' ? 3 : 2;
  const payload: Record<string, any> = {
    name,
    serverUrl,
    transportType,
    ...(input.description?.trim() ? { description: input.description.trim() } : {}),
    ...(input.clientId?.trim() ? { clientId: input.clientId.trim() } : {}),
    ...(input.clientSecret?.trim() ? { clientSecret: input.clientSecret.trim() } : {}),
  };
  const res = await requestFn(
    accountId,
    '/connectors.v1.ConnectorsService/CreateRemoteMCPConnector',
    'POST',
    JSON.stringify(payload),
  );
  if (res.status < 200 || res.status >= 300) {
    throw new Error(cueRpcErrorMessage(res.status, res.body, '添加 Cue 远程 MCP 连接器失败'));
  }
  const data = parseJsonSafe(res.body);
  const uid = String(data.uid || data.connector?.uid || '').trim() || undefined;
  return { ...(uid ? { uid } : {}) };
}

export async function deleteCueConnector(
  accountId: string,
  uid: string,
  isBuiltIn = false,
  requestFn: CueRequestFn = cueNative.request,
): Promise<void> {
  const path = isBuiltIn
    ? '/connectors.v1.ConnectorsService/UninstallConnector'
    : '/connectors.v1.ConnectorsService/DeleteConnector';
  const res = await requestFn(accountId, path, 'POST', JSON.stringify({ uid }));
  if (res.status < 200 || res.status >= 300) {
    throw new Error(cueRpcErrorMessage(res.status, res.body, '移除 Cue 连接器失败'));
  }
}

export async function listCueTriggers(
  accountId: string,
  requestFn: CueRequestFn = cueNative.request,
): Promise<CueTriggerItem[]> {
  if (!accountId) return [];
  const res = await requestFn(
    accountId,
    '/triggers.v1.TriggersService/ListTriggers',
    'POST',
    JSON.stringify({ pageSize: 20 }),
  );
  if (res.status < 200 || res.status >= 300) {
    throw new Error(cueRpcErrorMessage(res.status, res.body, '读取 Cue 触发器失败'));
  }
  const data = parseJsonSafe(res.body);
  const rows = Array.isArray(data.triggers) ? data.triggers : Array.isArray(data.items) ? data.items : [];
  const out: CueTriggerItem[] = [];
  const seen = new Set<string>();
  for (const raw of rows) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, any>;
    const cfg = (item.configuration && typeof item.configuration === 'object' ? item.configuration : {}) as Record<string, any>;
    const uid = String(item.uid || item.triggerUid || item.id || '').trim();
    if (!uid || seen.has(uid)) continue;
    seen.add(uid);
    const title = String(cfg.title || item.title || item.name || uid).trim();
    const mode = String(cfg.mode || item.mode || '').trim() || undefined;
    const description = String(cfg.description || item.description || '').trim() || undefined;
    const revisionVal = Number(item.revision ?? 0);
    out.push({
      uid,
      title,
      ...(mode ? { mode } : {}),
      ...(description ? { description } : {}),
      enabled: item.enabled !== false && item.status !== 'disabled',
      revision: Number.isFinite(revisionVal) ? revisionVal : 0,
    });
  }
  return out;
}

export async function toggleCueTrigger(
  accountId: string,
  triggerUid: string,
  expectedRevision: number,
  enabled: boolean,
  requestFn: CueRequestFn = cueNative.request,
): Promise<void> {
  const res = await requestFn(
    accountId,
    '/triggers.v1.TriggersService/SetTriggerEnabled',
    'POST',
    JSON.stringify({ triggerUid, expectedRevision, enabled }),
  );
  if (res.status < 200 || res.status >= 300) {
    throw new Error(cueRpcErrorMessage(res.status, res.body, '切换 Cue 触发器状态失败'));
  }
}

export async function deleteCueTrigger(
  accountId: string,
  triggerUid: string,
  expectedRevision: number,
  requestFn: CueRequestFn = cueNative.request,
): Promise<void> {
  const res = await requestFn(
    accountId,
    '/triggers.v1.TriggersService/DeleteTrigger',
    'POST',
    JSON.stringify({ triggerUid, expectedRevision }),
  );
  if (res.status < 200 || res.status >= 300) {
    throw new Error(cueRpcErrorMessage(res.status, res.body, '删除 Cue 触发器失败'));
  }
}
