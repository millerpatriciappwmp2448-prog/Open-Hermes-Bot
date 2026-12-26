import { useSyncExternalStore } from 'react';
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { EventEmitter, requireNativeModule } from 'expo-modules-core';

export type CallFallbackMode = 'callkit' | 'twilio' | 'webhook';

export type CallReminderConfig = {
  fallbackMode: CallFallbackMode;
  autoFallbackOnMiss: boolean;
  hiveJobAutoCall: boolean;
  repeatCount: number;
  callerName: string;
  twilioAccountSid: string;
  twilioAuthToken: string;
  twilioFromNumber: string;
  toPhoneNumber: string;
  webhookUrl: string;
  webhookSecret: string;
};

export type CallReminderItem = {
  id: string;
  title: string;
  message: string;
  callerName: string;
  triggerAt: number;
  source: 'manual' | 'hive_job' | 'agent';
  status: 'scheduled' | 'ringing' | 'answered' | 'missed' | 'fallback_sent' | 'cancelled' | 'failed';
  lastError?: string;
  firedAt?: number;
};

export type CallReminderNativeEvent = {
  event: 'ringing' | 'answered' | 'ended';
  callId: string;
  callerName: string;
  reason: string;
  timestampMs: number;
};

type CallReminderNativeBridge = {
  triggerIncomingCallReminder: (
    callId: string,
    callerName: string,
    message: string,
    repeatCount: number,
    timeoutSeconds: number,
  ) => Promise<{ ok: boolean; callId?: string; uuid?: string }>;
  endIncomingCallReminder: (reason: string) => Promise<boolean>;
};

type CallReminderEvents = {
  onCallReminderEvent: (payload: CallReminderNativeEvent) => void;
};

export const DEFAULT_CALL_REMINDER_CONFIG: CallReminderConfig = {
  fallbackMode: 'callkit',
  autoFallbackOnMiss: false,
  hiveJobAutoCall: false,
  repeatCount: 2,
  callerName: 'Hermes Bot',
  twilioAccountSid: '',
  twilioAuthToken: '',
  twilioFromNumber: '',
  toPhoneNumber: '',
  webhookUrl: '',
  webhookSecret: '',
};

const STORAGE_KEY_CONFIG = 'hermes.mobile.call-reminders.config.v1';
const STORAGE_KEY_ITEMS = 'hermes.mobile.call-reminders.items.v1';

type CallReminderState = {
  hydrated: boolean;
  config: CallReminderConfig;
  items: CallReminderItem[];
  lastEvent: CallReminderNativeEvent | null;
  activeCallId: string;
};

let state: CallReminderState = {
  hydrated: false,
  config: DEFAULT_CALL_REMINDER_CONFIG,
  items: [],
  lastEvent: null,
  activeCallId: '',
};

const listeners = new Set<() => void>();
let hydratePromise: Promise<void> | null = null;
let schedulerTimer: ReturnType<typeof setInterval> | null = null;
let nativeSub: { remove?: () => void } | null = null;
let cachedBridge: CallReminderNativeBridge | null = null;
let cachedEmitter: EventEmitter<CallReminderEvents> | null = null;

function emit() {
  for (const listener of listeners) {
    listener();
  }
}

function getCallReminderBridge(): CallReminderNativeBridge | null {
  if (Platform.OS !== 'ios') return null;
  if (cachedBridge) return cachedBridge;
  try {
    cachedBridge = requireNativeModule<CallReminderNativeBridge>('HermesPilot');
    return cachedBridge;
  } catch {
    return null;
  }
}

function ensureNativeEventSubscription() {
  if (nativeSub || Platform.OS !== 'ios') return;
  const mod = getCallReminderBridge();
  if (!mod) return;
  try {
    if (!cachedEmitter) {
      cachedEmitter = new EventEmitter<CallReminderEvents>(
        mod as unknown as EventEmitter<CallReminderEvents>,
      );
    }
    nativeSub = cachedEmitter.addListener('onCallReminderEvent', (event: CallReminderNativeEvent) => {
      handleNativeCallEvent(event);
    });
  } catch {
    nativeSub = null;
  }
}

function sanitizeConfig(raw: unknown): CallReminderConfig {
  const input = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const mode = input.fallbackMode;
  const fallbackMode: CallFallbackMode = mode === 'twilio' || mode === 'webhook' ? mode : 'callkit';
  const repeatRaw = Number(input.repeatCount);
  const repeatCount = Number.isFinite(repeatRaw) ? Math.max(1, Math.min(4, Math.round(repeatRaw))) : 2;
  return {
    fallbackMode,
    autoFallbackOnMiss: Boolean(input.autoFallbackOnMiss),
    hiveJobAutoCall: Boolean(input.hiveJobAutoCall),
    repeatCount,
    callerName: typeof input.callerName === 'string' && input.callerName.trim() ? input.callerName.trim().slice(0, 60) : 'Hermes Bot',
    twilioAccountSid: typeof input.twilioAccountSid === 'string' ? input.twilioAccountSid.trim() : '',
    twilioAuthToken: typeof input.twilioAuthToken === 'string' ? input.twilioAuthToken.trim() : '',
    twilioFromNumber: typeof input.twilioFromNumber === 'string' ? input.twilioFromNumber.trim() : '',
    toPhoneNumber: typeof input.toPhoneNumber === 'string' ? input.toPhoneNumber.trim() : '',
    webhookUrl: typeof input.webhookUrl === 'string' ? input.webhookUrl.trim() : '',
    webhookSecret: typeof input.webhookSecret === 'string' ? input.webhookSecret.trim() : '',
  };
}

function sanitizeItems(raw: unknown): CallReminderItem[] {
  if (!Array.isArray(raw)) return [];
  const validStatuses = new Set<CallReminderItem['status']>([
    'scheduled',
    'ringing',
    'answered',
    'missed',
    'fallback_sent',
    'cancelled',
    'failed',
  ]);
  const out: CallReminderItem[] = [];
  for (const row of raw.slice(0, 50)) {
    if (!row || typeof row !== 'object') continue;
    const item = row as Record<string, unknown>;
    const id = typeof item.id === 'string' ? item.id : '';
    const title = typeof item.title === 'string' ? item.title.trim() : '';
    const triggerAt = Number(item.triggerAt);
    if (!id || !title || !Number.isFinite(triggerAt)) continue;
    const status = typeof item.status === 'string' && validStatuses.has(item.status as CallReminderItem['status'])
      ? (item.status as CallReminderItem['status'])
      : 'scheduled';
    const source: CallReminderItem['source'] =
      item.source === 'hive_job' || item.source === 'agent' ? item.source : 'manual';
    out.push({
      id,
      title,
      message: typeof item.message === 'string' ? item.message : title,
      callerName: typeof item.callerName === 'string' && item.callerName.trim() ? item.callerName.trim() : 'Hermes Bot',
      triggerAt,
      source,
      status,
      ...(typeof item.lastError === 'string' && item.lastError ? { lastError: item.lastError } : {}),
      ...(typeof item.firedAt === 'number' && Number.isFinite(item.firedAt) ? { firedAt: item.firedAt } : {}),
    });
  }
  return out;
}

async function persistConfig(config: CallReminderConfig) {
  try {
    await SecureStore.setItemAsync(STORAGE_KEY_CONFIG, JSON.stringify(config));
  } catch {
    // Non-fatal persistence failure on restricted environments.
  }
}

async function persistItems(items: CallReminderItem[]) {
  try {
    await SecureStore.setItemAsync(STORAGE_KEY_ITEMS, JSON.stringify(items.slice(0, 50)));
  } catch {
    // Non-fatal persistence failure on restricted environments.
  }
}

function updateItem(id: string, patch: Partial<CallReminderItem>) {
  const nextItems = state.items.map(item => (item.id === id ? { ...item, ...patch } : item));
  state = { ...state, items: nextItems };
  void persistItems(nextItems);
  emit();
}

function handleNativeCallEvent(event: CallReminderNativeEvent) {
  const prev = state.items.find(item => item.id === event.callId);
  let activeCallId = state.activeCallId;
  if (event.event === 'ringing' || event.event === 'answered') {
    activeCallId = event.callId;
  } else if (activeCallId === event.callId) {
    activeCallId = '';
  }
  state = { ...state, lastEvent: event, activeCallId };
  emit();

  if (!prev) return;
  if (event.event === 'ringing') {
    updateItem(prev.id, { status: 'ringing', firedAt: prev.firedAt ?? event.timestampMs });
    return;
  }
  if (event.event === 'answered') {
    updateItem(prev.id, { status: 'answered', lastError: undefined });
    return;
  }
  if (event.event === 'ended') {
    const missed = event.reason === 'unanswered_timeout' || event.reason.startsWith('failed:');
    if (missed && prev.status !== 'answered') {
      updateItem(prev.id, {
        status: 'missed',
        lastError: event.reason === 'unanswered_timeout' ? 'unanswered' : event.reason,
      });
      if (state.config.autoFallbackOnMiss && (state.config.twilioAccountSid || state.config.webhookUrl)) {
        void runExternalFallback(prev, state.config);
      }
    } else if (prev.status === 'ringing') {
      updateItem(prev.id, { status: 'answered' });
    }
  }
}

export async function hydrateCallReminders(): Promise<void> {
  if (state.hydrated) return;
  if (hydratePromise) return hydratePromise;
  hydratePromise = (async () => {
    try {
      const [rawConfig, rawItems] = await Promise.all([
        SecureStore.getItemAsync(STORAGE_KEY_CONFIG),
        SecureStore.getItemAsync(STORAGE_KEY_ITEMS),
      ]);
      const config = rawConfig ? sanitizeConfig(JSON.parse(rawConfig)) : DEFAULT_CALL_REMINDER_CONFIG;
      const items = rawItems ? sanitizeItems(JSON.parse(rawItems)) : [];
      state = { ...state, hydrated: true, config, items };
    } catch {
      state = { ...state, hydrated: true };
    } finally {
      emit();
      hydratePromise = null;
    }
  })();
  return hydratePromise;
}

export function useCallReminders(): CallReminderState {
  return useSyncExternalStore(
    listener => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    () => state,
    () => state,
  );
}

export async function updateCallReminderConfig(patch: Partial<CallReminderConfig>): Promise<CallReminderConfig> {
  const next = sanitizeConfig({ ...state.config, ...patch });
  state = { ...state, config: next };
  emit();
  await persistConfig(next);
  return next;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function hasCjk(text: string): boolean {
  return /[\u3400-\u9FFF\u3000-\u303F]/.test(text);
}

function encodeBase64Ascii(input: string): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=';
  let out = '';
  let i = 0;
  while (i < input.length) {
    const c1 = input.charCodeAt(i++);
    const c2 = input.charCodeAt(i++);
    const c3 = input.charCodeAt(i++);
    const e1 = c1 >> 2;
    const e2 = ((c1 & 3) << 4) | (Number.isNaN(c2) ? 0 : c2 >> 4);
    const e3 = Number.isNaN(c2) ? 64 : (((c2 & 15) << 2) | (Number.isNaN(c3) ? 0 : c3 >> 6));
    const e4 = Number.isNaN(c3) ? 64 : (c3 & 63);
    out += chars.charAt(e1) + chars.charAt(e2) + chars.charAt(e3) + chars.charAt(e4);
  }
  return out;
}

export async function placeTwilioVoiceCall(
  config: Pick<CallReminderConfig, 'twilioAccountSid' | 'twilioAuthToken' | 'twilioFromNumber' | 'toPhoneNumber' | 'repeatCount'>,
  message: string,
): Promise<{ ok: boolean; sid?: string; error?: string }> {
  const sid = config.twilioAccountSid.trim();
  const token = config.twilioAuthToken.trim();
  const from = config.twilioFromNumber.trim();
  const to = config.toPhoneNumber.trim();
  if (!sid || !token || !from || !to) {
    return { ok: false, error: 'Missing Twilio SID, Token, From, or To number' };
  }
  const cleanMsg = message.trim() || 'Hermes reminder.';
  const lang = hasCjk(cleanMsg) ? 'zh-CN' : 'en-US';
  const safeMsg = escapeXml(cleanMsg);
  const repeatPrefix = hasCjk(cleanMsg) ? '再重复一遍：' : 'Repeating: ';
  const twiml = config.repeatCount > 1
    ? `<Response><Say language="${lang}">${safeMsg}</Say><Pause length="1"/><Say language="${lang}">${escapeXml(repeatPrefix)}${safeMsg}</Say></Response>`
    : `<Response><Say language="${lang}">${safeMsg}</Say></Response>`;

  const body = `To=${encodeURIComponent(to)}&From=${encodeURIComponent(from)}&Twiml=${encodeURIComponent(twiml)}&MachineDetection=Enable`;
  const authHeader = `Basic ${encodeBase64Ascii(`${sid}:${token}`)}`;
  try {
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Calls.json`, {
      method: 'POST',
      headers: {
        Authorization: authHeader,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body,
    });
    const text = await res.text();
    if (!res.ok) {
      return { ok: false, error: `Twilio HTTP ${res.status}: ${text.slice(0, 160)}` };
    }
    try {
      const parsed = JSON.parse(text) as { sid?: string };
      return { ok: true, sid: parsed.sid };
    } catch {
      return { ok: true };
    }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function placeWebhookVoiceCall(
  config: Pick<CallReminderConfig, 'webhookUrl' | 'webhookSecret' | 'toPhoneNumber' | 'callerName' | 'repeatCount'>,
  title: string,
  message: string,
): Promise<{ ok: boolean; error?: string }> {
  const url = config.webhookUrl.trim();
  if (!url) return { ok: false, error: 'Missing webhook URL' };
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (config.webhookSecret.trim()) {
    headers['X-Hermes-Call-Secret'] = config.webhookSecret.trim();
  }
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        title,
        message,
        callerName: config.callerName || 'Hermes Bot',
        to: config.toPhoneNumber.trim(),
        repeatCount: config.repeatCount,
        source: 'hermes-ios',
        timestampMs: Date.now(),
      }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      return { ok: false, error: `Webhook HTTP ${res.status}: ${body.slice(0, 140)}` };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

async function runExternalFallback(item: CallReminderItem, config: CallReminderConfig): Promise<boolean> {
  if (config.twilioAccountSid && config.twilioAuthToken && config.twilioFromNumber && config.toPhoneNumber) {
    const res = await placeTwilioVoiceCall(config, item.message || item.title);
    if (res.ok) {
      updateItem(item.id, { status: 'fallback_sent', lastError: undefined });
      return true;
    }
    updateItem(item.id, { status: 'failed', lastError: res.error || 'twilio_failed' });
    return false;
  }
  if (config.webhookUrl) {
    const res = await placeWebhookVoiceCall(config, item.title, item.message || item.title);
    if (res.ok) {
      updateItem(item.id, { status: 'fallback_sent', lastError: undefined });
      return true;
    }
    updateItem(item.id, { status: 'failed', lastError: res.error || 'webhook_failed' });
    return false;
  }
  return false;
}

export async function fireCallReminderNow(input: {
  id?: string;
  title: string;
  message: string;
  callerName?: string;
  source?: CallReminderItem['source'];
}): Promise<{ ok: boolean; error?: string; item: CallReminderItem }> {
  ensureNativeEventSubscription();
  const cfg = state.config;
  const now = Date.now();
  const id = input.id || `call-${now}-${Math.random().toString(36).slice(2, 7)}`;
  const existing = state.items.find(row => row.id === id);
  const item: CallReminderItem = existing
    ? { ...existing, title: input.title, message: input.message, firedAt: now, status: 'ringing', lastError: undefined }
    : {
        id,
        title: input.title.trim() || 'Hermes 提醒',
        message: input.message.trim() || input.title.trim() || '你有一条 Hermes 提醒。',
        callerName: input.callerName?.trim() || cfg.callerName || 'Hermes Bot',
        triggerAt: now,
        source: input.source || 'manual',
        status: 'ringing',
        firedAt: now,
      };

  const nextItems = existing
    ? state.items.map(row => (row.id === id ? item : row))
    : [item, ...state.items].slice(0, 50);
  state = { ...state, items: nextItems, activeCallId: id };
  emit();
  await persistItems(nextItems);

  if (cfg.fallbackMode === 'twilio') {
    const res = await placeTwilioVoiceCall(cfg, item.message);
    updateItem(id, { status: res.ok ? 'fallback_sent' : 'failed', lastError: res.ok ? undefined : res.error });
    return { ok: res.ok, error: res.error, item: { ...item, status: res.ok ? 'fallback_sent' : 'failed' } };
  }
  if (cfg.fallbackMode === 'webhook') {
    const res = await placeWebhookVoiceCall(cfg, item.title, item.message);
    updateItem(id, { status: res.ok ? 'fallback_sent' : 'failed', lastError: res.ok ? undefined : res.error });
    return { ok: res.ok, error: res.error, item: { ...item, status: res.ok ? 'fallback_sent' : 'failed' } };
  }

  const bridge = getCallReminderBridge();
  if (!bridge) {
    // Simulator / Android / non-native fallback tries configured external route if present.
    if (cfg.twilioAccountSid && cfg.toPhoneNumber) {
      const res = await placeTwilioVoiceCall(cfg, item.message);
      updateItem(id, { status: res.ok ? 'fallback_sent' : 'failed', lastError: res.ok ? undefined : res.error });
      return { ok: res.ok, error: res.error, item: { ...item, status: res.ok ? 'fallback_sent' : 'failed' } };
    }
    if (cfg.webhookUrl) {
      const res = await placeWebhookVoiceCall(cfg, item.title, item.message);
      updateItem(id, { status: res.ok ? 'fallback_sent' : 'failed', lastError: res.ok ? undefined : res.error });
      return { ok: res.ok, error: res.error, item: { ...item, status: res.ok ? 'fallback_sent' : 'failed' } };
    }
    updateItem(id, { status: 'failed', lastError: 'CallKit requires iOS native build' });
    return { ok: false, error: 'CallKit requires iOS native build', item: { ...item, status: 'failed' } };
  }

  try {
    const res = await bridge.triggerIncomingCallReminder(
      id,
      item.callerName,
      item.message,
      cfg.repeatCount,
      28,
    );
    if (!res?.ok) {
      updateItem(id, { status: 'failed', lastError: 'Native CallKit failed' });
      return { ok: false, error: 'Native CallKit failed', item: { ...item, status: 'failed' } };
    }
    return { ok: true, item };
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    updateItem(id, { status: 'failed', lastError: error });
    return { ok: false, error, item: { ...item, status: 'failed' } };
  }
}

export async function endActiveCallReminder(reason = 'manual'): Promise<boolean> {
  const bridge = getCallReminderBridge();
  if (!bridge) return false;
  try {
    return await bridge.endIncomingCallReminder(reason);
  } catch {
    return false;
  }
}

export async function scheduleCallReminder(input: {
  title: string;
  message?: string;
  triggerAt: number;
  callerName?: string;
  source?: CallReminderItem['source'];
}): Promise<CallReminderItem> {
  const item: CallReminderItem = {
    id: `call-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    title: input.title.trim() || 'Hermes 提醒',
    message: (input.message || input.title).trim() || '你有一条 Hermes 提醒。',
    callerName: input.callerName?.trim() || state.config.callerName || 'Hermes Bot',
    triggerAt: Math.max(Date.now() + 1000, input.triggerAt),
    source: input.source || 'manual',
    status: 'scheduled',
  };
  const nextItems = [item, ...state.items].slice(0, 50);
  state = { ...state, items: nextItems };
  emit();
  await persistItems(nextItems);
  return item;
}

export async function cancelCallReminder(id: string): Promise<void> {
  updateItem(id, { status: 'cancelled' });
}

export async function deleteCallReminder(id: string): Promise<void> {
  const nextItems = state.items.filter(item => item.id !== id);
  state = { ...state, items: nextItems };
  emit();
  await persistItems(nextItems);
}

export async function triggerHiveJobCallReminder(input: {
  agentName: string;
  status: 'done' | 'failed';
  summary?: string;
}): Promise<void> {
  await hydrateCallReminders();
  if (!state.config.hiveJobAutoCall) return;
  const label = input.agentName.trim() || 'Agent';
  const title = input.status === 'done' ? `${label} 任务已完成` : `${label} 任务执行失败`;
  const detail = (input.summary || '').trim().slice(0, 140);
  const message = detail ? `${title}。${detail}` : `${title}，请打开 Hermes 查看详情。`;
  await fireCallReminderNow({
    title,
    message,
    callerName: label,
    source: 'hive_job',
  });
}

export function startCallReminderScheduler(): () => void {
  ensureNativeEventSubscription();
  void hydrateCallReminders();
  if (schedulerTimer) {
    return () => {
      if (schedulerTimer) {
        clearInterval(schedulerTimer);
        schedulerTimer = null;
      }
    };
  }
  schedulerTimer = setInterval(() => {
    const now = Date.now();
    const due = state.items.filter(item => item.status === 'scheduled' && item.triggerAt <= now);
    if (due.length === 0) return;
    // Fire only the most urgent due reminder at a time to avoid stacking CallKit sheets.
    const next = due.sort((a, b) => a.triggerAt - b.triggerAt)[0];
    if (!next) return;
    void fireCallReminderNow({
      id: next.id,
      title: next.title,
      message: next.message,
      callerName: next.callerName,
      source: next.source,
    });
  }, 4000);

  return () => {
    if (schedulerTimer) {
      clearInterval(schedulerTimer);
      schedulerTimer = null;
    }
    if (nativeSub) {
      nativeSub.remove?.();
      nativeSub = null;
    }
  };
}

/**
 * Generates an Apps Script (`Code.gs`) inspired by ManasDasri/hark-call with
 * bilingual `<Say language="zh-CN">` support and Chinese trigger keywords.
 */
export function buildHarkCallAppsScript(config: Partial<CallReminderConfig>): string {
  const sid = config.twilioAccountSid || 'YOUR_TWILIO_ACCOUNT_SID';
  const token = config.twilioAuthToken || 'YOUR_TWILIO_AUTH_TOKEN';
  const from = config.twilioFromNumber || '+1YOUR_TWILIO_NUMBER';
  const to = config.toPhoneNumber || '+86YOUR_PHONE_NUMBER';

  return `// Hermes x hark-call — Google Apps Script 定时电话提醒
// 部署方式：打开 script.google.com -> 新建项目 -> 粘贴本脚本 -> 设置每 1 分钟触发 checkCallReminders
const TRIGGER_RE = /\\[call\\]|call reminder|📞|来电提醒/i;
const TWILIO_SID = '${sid}';
const TWILIO_TOKEN = '${token}';
const FROM_NUMBER = '${from}';
const TO_NUMBER = '${to}';
const MAX_RETRIES = 3;

function escapeXml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function hasCjk(text) {
  return /[\\u3400-\\u9FFF]/.test(String(text || ''));
}

function checkCallReminders() {
  const now = new Date();
  const later = new Date(now.getTime() + 2 * 60 * 1000);
  const props = PropertiesService.getScriptProperties();
  const events = CalendarApp.getDefaultCalendar().getEvents(now, later);

  events.forEach(function (ev) {
    const title = ev.getTitle() || '';
    const desc = ev.getDescription() || '';
    if (!TRIGGER_RE.test(title) && !TRIGGER_RE.test(desc)) return;

    const key = 'called_' + ev.getId() + '_' + ev.getStartTime().getTime();
    const tries = Number(props.getProperty(key) || '0');
    if (tries >= MAX_RETRIES) return;

    const message = (title.replace(TRIGGER_RE, '').trim() + '。' + desc.replace(TRIGGER_RE, '').trim()).trim();
    const lang = hasCjk(message) ? 'zh-CN' : 'en-US';
    const prefix = hasCjk(message) ? '再重复一遍：' : 'Repeating: ';
    const twiml = '<Response><Say language="' + lang + '">' + escapeXml(message) +
      '</Say><Pause length="1"/><Say language="' + lang + '">' + prefix + escapeXml(message) + '</Say></Response>';

    const res = UrlFetchApp.fetch(
      'https://api.twilio.com/2010-04-01/Accounts/' + TWILIO_SID + '/Calls.json',
      {
        method: 'post',
        headers: {
          Authorization: 'Basic ' + Utilities.base64Encode(TWILIO_SID + ':' + TWILIO_TOKEN),
        },
        payload: {
          To: TO_NUMBER,
          From: FROM_NUMBER,
          Twiml: twiml,
          MachineDetection: 'Enable',
        },
        muteHttpExceptions: true,
      }
    );
    if (res.getResponseCode() >= 200 && res.getResponseCode() < 300) {
      props.setProperty(key, String(tries + 1));
    }
  });
}
`;
}

export function buildHarkCallAgentMemoryPrompt(): string {
  return [
    '当我说“到时候打电话叫我 / 来电提醒 / call me when...”时，请帮我在日历中创建一个事件：',
    '- 事件标题包含 `[call]` 或 `📞` 或 `来电提醒`（例如：`[call] 准备开会`）',
    '- 开始时间设为我要被叫醒的准确时间',
    '- 描述里写一句简洁清晰的口语播报内容，方便电话接通后直接朗读两遍。',
    '- 如果是在 Hermes 蜂巢中执行长任务，也可以在完成后直接提醒我查看结果。',
  ].join('\n');
}
