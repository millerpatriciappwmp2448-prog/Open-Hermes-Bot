import { useSyncExternalStore } from 'react';
import { AppState, Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { EventEmitter, requireNativeModule } from 'expo-modules-core';
import { onReplyCompleted } from './replyNotifications';
import { speakCallReply, stopReplySpeech } from './speechDevice';

export type CallFallbackMode = 'callkit' | 'twilio' | 'webhook';

export type CallReminderConfig = {
  fallbackMode: CallFallbackMode;
  autoFallbackOnMiss: boolean;
  hiveJobAutoCall: boolean;
  museCallTriggerEnabled: boolean;
  museScheduledAutoCall: boolean;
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
  threadId?: string;
  botId?: string;
  accountId?: string;
  lastError?: string;
  firedAt?: number;
};

export type InAppIncomingCall = {
  item: CallReminderItem;
  phase: 'ringing' | 'answered';
  reason: string;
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
  startInAppCallRingtone?: () => Promise<boolean>;
  stopInAppCallRingtone?: () => Promise<boolean>;
  scheduleCallReminderNotification?: (
    callId: string,
    callerName: string,
    message: string,
    triggerAtMs: number,
    threadId: string,
    botId: string,
  ) => Promise<boolean>;
  cancelCallReminderNotification?: (callId: string) => Promise<boolean>;
};

type CallReminderEvents = {
  onCallReminderEvent: (payload: CallReminderNativeEvent) => void;
};

export const DEFAULT_CALL_REMINDER_CONFIG: CallReminderConfig = {
  fallbackMode: 'callkit',
  autoFallbackOnMiss: false,
  hiveJobAutoCall: false,
  museCallTriggerEnabled: true,
  museScheduledAutoCall: false,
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
const MUSE_CALL_MARKER_RE = /\[call\]|\[\[call(?:_me)?\]\]|\[call_me\]|\[incoming_call\]|\[打电话\]|\[语音来电\]|\[来电提醒\]|【(?:来电提醒|打电话|语音来电)】|📞|☎️|来电提醒[:：\s]|call\s+reminder[:：\s]/i;
const MUSE_CALL_STRIP_RE = /\[\[call(?:_me)?\]\]|\[call(?:_me)?\]|\[incoming_call\]|\[打电话\]|\[语音来电\]|\[来电提醒\]|【(?:来电提醒|打电话|语音来电)】|📞|☎️/gi;

type CallReminderState = {
  hydrated: boolean;
  config: CallReminderConfig;
  items: CallReminderItem[];
  lastEvent: CallReminderNativeEvent | null;
  activeCallId: string;
  inAppCall: InAppIncomingCall | null;
};

let state: CallReminderState = {
  hydrated: false,
  config: DEFAULT_CALL_REMINDER_CONFIG,
  items: [],
  lastEvent: null,
  activeCallId: '',
  inAppCall: null,
};

const listeners = new Set<() => void>();
const museCallHandledKeys = new Set<string>();
let inAppSpeakCancelled = false;
let hydratePromise: Promise<void> | null = null;
let schedulerTimer: ReturnType<typeof setInterval> | null = null;
let nativeSub: { remove?: () => void } | null = null;
let replySub: (() => void) | null = null;
let cachedBridge: CallReminderNativeBridge | null = null;
let cachedEmitter: EventEmitter<CallReminderEvents> | null = null;
let callAnsweredVoiceHandoff: ((item: CallReminderItem) => void) | null = null;

export function setCallAnsweredVoiceHandoff(handler: ((item: CallReminderItem) => void) | null): () => void {
  callAnsweredVoiceHandoff = handler;
  return () => {
    if (callAnsweredVoiceHandoff === handler) callAnsweredVoiceHandoff = null;
  };
}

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
    museCallTriggerEnabled: input.museCallTriggerEnabled !== false,
    museScheduledAutoCall: Boolean(input.museScheduledAutoCall),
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
      ...(typeof item.threadId === 'string' && item.threadId ? { threadId: item.threadId } : {}),
      ...(typeof item.botId === 'string' && item.botId ? { botId: item.botId } : {}),
      ...(typeof item.accountId === 'string' && item.accountId ? { accountId: item.accountId } : {}),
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
    if (prev.threadId && callAnsweredVoiceHandoff) {
      callAnsweredVoiceHandoff(prev);
      void endActiveCallReminder('voice_handoff');
    }
    return;
  }
  if (event.event === 'ended') {
    const isFailed = event.reason.startsWith('failed:');
    const missed = event.reason === 'unanswered_timeout' || isFailed;
    if (isFailed && prev.status !== 'answered') {
      // China iPhone (CH/A) blocks CallKit reportNewIncomingCall: fall back to full-screen in-app ringing
      // and deliver a Time-Sensitive lock-screen alert if backgrounded.
      presentInAppIncomingCall(prev, event.reason);
      if (AppState.currentState && AppState.currentState !== 'active') {
        void getCallReminderBridge()?.scheduleCallReminderNotification?.(
          prev.id,
          prev.callerName,
          prev.message,
          0,
          prev.threadId || '',
          prev.botId || '',
        ).catch(() => undefined);
      }
      if (
        AppState.currentState
        && AppState.currentState !== 'active'
        && state.config.autoFallbackOnMiss
        && (state.config.twilioAccountSid || state.config.webhookUrl)
      ) {
        void runExternalFallback(prev, state.config);
      }
      return;
    }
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

function speakInAppMessage(message: string, repeatCount: number, accountId?: string) {
  const clean = message.trim() || '你有一条 Muse 来电提醒。';
  const hasCjk = /[\u3400-\u9FFF]/.test(clean);
  const lang = hasCjk ? 'zh-CN' : 'en-US';
  const total = Math.max(1, Math.min(4, Math.round(repeatCount || 2)));
  void stopReplySpeech().catch(() => undefined);
  const speakAttempt = (remaining: number) => {
    if (inAppSpeakCancelled || remaining <= 0) return;
    const isFinalRepeat = total > 1 && remaining === 1;
    const text = isFinalRepeat ? (hasCjk ? `再重复一遍：${clean}` : `Repeating: ${clean}`) : clean;
    try {
      speakCallReply(
        text,
        {
          onDone: () => {
            if (!inAppSpeakCancelled && remaining > 1) {
              const t = setTimeout(() => speakAttempt(remaining - 1), 450);
              (t as { unref?: () => void })?.unref?.();
            }
          },
          onStopped: () => undefined,
          onError: () => undefined,
        },
        {
          language: lang,
          rate: hasCjk ? 0.96 : 0.95,
          loudspeaker: true,
          ...(accountId ? { accountId } : {}),
          allowLocalFallback: true,
        },
      );
    } catch {
      // Non-fatal TTS failure.
    }
  };
  speakAttempt(total);
}

function presentInAppIncomingCall(item: CallReminderItem, reason: string) {
  state = {
    ...state,
    activeCallId: item.id,
    inAppCall: {
      item: { ...item, status: 'ringing' },
      phase: 'ringing',
      reason,
    },
  };
  emit();
  void getCallReminderBridge()?.startInAppCallRingtone?.().catch(() => undefined);
}

export function answerInAppCallReminder(): void {
  const current = state.inAppCall;
  if (!current) return;
  void getCallReminderBridge()?.stopInAppCallRingtone?.().catch(() => undefined);
  void getCallReminderBridge()?.cancelCallReminderNotification?.(current.item.id).catch(() => undefined);
  const answeredItem: CallReminderItem = { ...current.item, status: 'answered', lastError: undefined };
  state = {
    ...state,
    inAppCall: {
      ...current,
      phase: 'answered',
      item: answeredItem,
    },
  };
  updateItem(current.item.id, { status: 'answered', lastError: undefined });
  inAppSpeakCancelled = false;
  speakInAppMessage(current.item.message, state.config.repeatCount, current.item.accountId);
}

export function dismissInAppCallReminder(
  reason: 'declined' | 'ended' | 'voice_handoff' | 'timeout' = 'ended',
): void {
  inAppSpeakCancelled = true;
  void getCallReminderBridge()?.stopInAppCallRingtone?.().catch(() => undefined);
  void stopReplySpeech().catch(() => undefined);
  const active = state.inAppCall;
  if (active) {
    void getCallReminderBridge()?.cancelCallReminderNotification?.(active.item.id).catch(() => undefined);
  }
  state = {
    ...state,
    inAppCall: null,
    activeCallId: active && state.activeCallId === active.item.id ? '' : state.activeCallId,
  };
  emit();
  if (!active) return;
  if (reason === 'timeout' && active.phase !== 'answered') {
    updateItem(active.item.id, { status: 'missed', lastError: 'unanswered' });
    if (state.config.autoFallbackOnMiss && (state.config.twilioAccountSid || state.config.webhookUrl)) {
      void runExternalFallback(active.item, state.config);
    }
    return;
  }
  if (reason === 'voice_handoff' || active.phase === 'answered') {
    updateItem(active.item.id, { status: 'answered', lastError: undefined });
    return;
  }
  updateItem(active.item.id, { status: 'cancelled' });
}

export function openCallReminderFromNotification(payload: {
  callId: string;
  callerName: string;
  message: string;
  threadId?: string;
  botId?: string;
}): void {
  const existing = state.items.find(row => row.id === payload.callId);
  const now = Date.now();
  const item: CallReminderItem = existing
    ? {
        ...existing,
        status: 'ringing',
        firedAt: existing.firedAt ?? now,
        ...(payload.threadId && !existing.threadId ? { threadId: payload.threadId } : {}),
        ...(payload.botId && !existing.botId ? { botId: payload.botId } : {}),
      }
    : {
        id: payload.callId || `call-${now}`,
        title: (payload.message || payload.callerName || 'Muse 来电提醒').slice(0, 36),
        message: payload.message || '你有一条 Muse 来电提醒，请点击接听。',
        callerName: payload.callerName || 'Muse',
        triggerAt: now,
        source: 'agent',
        status: 'ringing',
        firedAt: now,
        ...(payload.threadId ? { threadId: payload.threadId } : {}),
        ...(payload.botId ? { botId: payload.botId } : {}),
      };
  const nextItems = existing
    ? state.items.map(row => (row.id === item.id ? item : row))
    : [item, ...state.items].slice(0, 50);
  state = { ...state, items: nextItems };
  void persistItems(nextItems);
  presentInAppIncomingCall(item, 'notification_tap');
}

export function hasActiveMuseCallArtifact(
  artifacts?: ReadonlyArray<{ cardType?: string; cardData?: Record<string, unknown> }>,
): boolean {
  return Boolean(
    artifacts?.some(
      a => a.cardType === 'phone_call'
        || (a.cardType === 'call_status' && a.cardData?.status === 'started'),
    ),
  );
}

export function parseMuseCallTrigger(
  rawText: string,
  opts?: { isProactive?: boolean; autoCallScheduled?: boolean; forceTrigger?: boolean },
): { triggered: boolean; title: string; message: string } {
  const source = String(rawText || '').trim();
  if (!source && !opts?.forceTrigger) return { triggered: false, title: '', message: '' };
  const hasMarker = MUSE_CALL_MARKER_RE.test(source);
  const triggered = hasMarker || Boolean(opts?.forceTrigger) || Boolean(opts?.isProactive && opts?.autoCallScheduled);
  if (!triggered) return { triggered: false, title: '', message: '' };
  const cleaned = source
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(MUSE_CALL_STRIP_RE, ' ')
    .replace(/^(?:来电提醒|call\s+reminder)\s*[:：]\s*/i, '')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/[*_~#>]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180);
  const message = cleaned || 'Muse 正在给你来电提醒，请查看消息。';
  const title = cleaned ? cleaned.slice(0, 36) : 'Muse 来电提醒';
  return { triggered: true, title, message };
}

export async function handleMuseIncomingReplyNotice(notice: {
  host: string;
  botId: string;
  threadId: string;
  sessionId: string;
  requestId: string;
  name: string;
  accountId?: string;
  preview?: string;
  proactive?: boolean;
  hasCallCard?: boolean;
}): Promise<boolean> {
  if (notice.host !== 'native:muse') return false;
  await hydrateCallReminders();
  if (!state.config.museCallTriggerEnabled && !state.config.museScheduledAutoCall) return false;
  const dedupKey = `${notice.threadId}:${notice.requestId}`;
  if (museCallHandledKeys.has(dedupKey)) return false;
  const isProactive = Boolean(notice.proactive)
    || notice.requestId.startsWith('idle:')
    || notice.requestId.startsWith('history:');
  const preview = notice.preview || '';
  const hasTaskRunCallIntent = notice.requestId.startsWith('history:task-run:')
    && /(?:来电|打电话|叫醒|叫我|提醒|call)/i.test(preview);
  const hasProactiveCallPhrase = isProactive
    && /(?:给你打电话|现在打电话|来电提醒|打电话叫|电话提醒|call\s+reminder|calling\s+you)/i.test(preview);
  const forceTrigger = Boolean(
    state.config.museCallTriggerEnabled && (notice.hasCallCard || hasTaskRunCallIntent || hasProactiveCallPhrase),
  );
  const parsed = parseMuseCallTrigger(preview, {
    isProactive,
    autoCallScheduled: state.config.museScheduledAutoCall,
    forceTrigger,
  });
  if (!parsed.triggered) return false;
  if (!state.config.museCallTriggerEnabled && !(isProactive && state.config.museScheduledAutoCall)) {
    return false;
  }
  museCallHandledKeys.add(dedupKey);
  if (museCallHandledKeys.size > 256) {
    const oldest = museCallHandledKeys.values().next().value;
    if (oldest) museCallHandledKeys.delete(oldest);
  }
  await fireCallReminderNow({
    title: parsed.title,
    message: parsed.message,
    callerName: notice.name || state.config.callerName || 'Muse',
    source: 'agent',
    threadId: notice.threadId,
    botId: notice.botId,
    ...(notice.accountId ? { accountId: notice.accountId } : {}),
  });
  return true;
}

export function parseNaturalCallSchedule(
  rawUserText: string,
  nowMs = Date.now(),
): { delayMs: number; triggerAt: number; title: string; message: string; isImmediate: boolean } | null {
  const text = String(rawUserText || '').trim();
  if (!text) return null;
  if (!/(?:给?我?打(?:个|一通|个语音)?电话(?:给?我)?|打电话给?我|打电话叫我|来(?:个)?(?:语音)?电话(?:给?我)?|来电叫我|语音来电|call\s*me|ring\s*me|phone\s*me)/i.test(text)) {
    return null;
  }
  if (/(?:为什么|怎么|如何|不能|不行|没反应|不打|失败|设置|教程|why|how\s+to|cannot|doesn't)/i.test(text)) {
    return null;
  }
  const afterTopicMatch = /(?:叫我|提醒我|通知我|喊我|call\s*me\s*(?:to|for|about))\s*([^\n，。,.!?！？]{1,40})/i.exec(text);
  const cleanTopic = afterTopicMatch?.[1]?.trim() || 'Muse 来电提醒';
  const msg = cleanTopic === 'Muse 来电提醒' ? '时间到了，Muse 正在给你来电提醒。' : `时间到了，提醒你：${cleanTopic}`;

  const relCn = /(\d+(?:\.\d+)?)\s*个?\s*(秒钟?|分钟?|分|小时|钟头)\s*(?:后|以后|之后)/.exec(text);
  if (relCn) {
    const num = Number(relCn[1]);
    const unit = relCn[2];
    if (Number.isFinite(num) && num > 0) {
      const mult = /^秒/.test(unit) ? 1000 : /^[小钟]/.test(unit) ? 3_600_000 : 60_000;
      const delayMs = Math.max(5_000, Math.min(24 * 3_600_000, Math.round(num * mult)));
      return { delayMs, triggerAt: nowMs + delayMs, title: cleanTopic, message: msg, isImmediate: false };
    }
  }
  const relEn = /\bin\s+(\d+(?:\.\d+)?)\s*(seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h)\b/i.exec(text);
  if (relEn) {
    const num = Number(relEn[1]);
    const unit = relEn[2].toLowerCase();
    if (Number.isFinite(num) && num > 0) {
      const mult = unit.startsWith('s') ? 1000 : unit.startsWith('h') ? 3_600_000 : 60_000;
      const delayMs = Math.max(5_000, Math.min(24 * 3_600_000, Math.round(num * mult)));
      return { delayMs, triggerAt: nowMs + delayMs, title: cleanTopic, message: msg, isImmediate: false };
    }
  }
  if (/半\s*(?:个\s*)?(?:小时|钟头)\s*(?:后|以后|之后)/.test(text)) {
    const delayMs = 30 * 60_000;
    return { delayMs, triggerAt: nowMs + delayMs, title: cleanTopic, message: msg, isImmediate: false };
  }
  if (/一\s*刻\s*钟\s*(?:后|以后|之后)/.test(text)) {
    const delayMs = 15 * 60_000;
    return { delayMs, triggerAt: nowMs + delayMs, title: cleanTopic, message: msg, isImmediate: false };
  }
  const clockMatch = /(今天|今晚|明天)?\s*(早上|早晨|上午|中午|下午|晚上|今晚)?\s*(\d{1,2})\s*[:：点时]\s*(\d{1,2}|半|整)?\s*分?/.exec(text);
  if (clockMatch) {
    const dayHint = clockMatch[1] || '';
    const period = clockMatch[2] || '';
    let hour = Number(clockMatch[3]);
    const minRaw = clockMatch[4] || '0';
    const minute = /^半$/.test(minRaw) ? 30 : /^整$/.test(minRaw) ? 0 : Number(minRaw);
    if (Number.isFinite(hour) && hour >= 0 && hour <= 23 && Number.isFinite(minute) && minute >= 0 && minute <= 59) {
      if ((/下午|晚上|今晚/.test(period) || /今晚/.test(dayHint)) && hour >= 1 && hour < 12) {
        hour += 12;
      } else if (/中午/.test(period) && hour >= 1 && hour <= 11) {
        hour += 12;
      }
      const target = new Date(nowMs);
      target.setSeconds(0, 0);
      target.setHours(hour, minute, 0, 0);
      if (/明天/.test(dayHint) || target.getTime() <= nowMs + 5_000) {
        target.setDate(target.getDate() + 1);
      }
      const delayMs = target.getTime() - nowMs;
      if (delayMs >= 5_000 && delayMs <= 48 * 3_600_000) {
        return { delayMs, triggerAt: target.getTime(), title: cleanTopic, message: msg, isImmediate: false };
      }
    }
  }
  if (/(?:现在|立刻|马上|这就|直接|赶紧|快点|right\s+now|immediately|\bnow\b)/i.test(text)) {
    return {
      delayMs: 0,
      triggerAt: nowMs,
      title: cleanTopic,
      message: cleanTopic === 'Muse 来电提醒' ? 'Muse 正在给你拨打语音来电。' : cleanTopic,
      isImmediate: true,
    };
  }
  return null;
}

export async function maybeTriggerMuseCallFromTurn(opts: {
  userText: string;
  replyText: string;
  botId: string;
  threadId: string;
  callerName: string;
  requestId: string;
  accountId?: string;
}): Promise<{ kind: 'scheduled' | 'immediate'; item: CallReminderItem } | null> {
  await hydrateCallReminders();
  if (!state.config.museCallTriggerEnabled) return null;
  const dedupKey = `${opts.threadId}:${opts.requestId}`;
  if (museCallHandledKeys.has(dedupKey)) return null;
  const parsed = parseNaturalCallSchedule(opts.userText);
  if (!parsed) return null;
  if (/^(?:无法连接|Muse 请求失败|.*(?:超时|过期|重新登录))/.test((opts.replyText || '').trim())) {
    return null;
  }
  museCallHandledKeys.add(dedupKey);
  if (museCallHandledKeys.size > 256) {
    const oldest = museCallHandledKeys.values().next().value;
    if (oldest) museCallHandledKeys.delete(oldest);
  }
  if (parsed.isImmediate) {
    const res = await fireCallReminderNow({
      title: parsed.title,
      message: parsed.message,
      callerName: opts.callerName || 'Muse',
      source: 'agent',
      threadId: opts.threadId,
      botId: opts.botId,
      ...(opts.accountId ? { accountId: opts.accountId } : {}),
    });
    return { kind: 'immediate', item: res.item };
  }
  const scheduled = await scheduleCallReminder({
    title: parsed.title,
    message: parsed.message,
    triggerAt: parsed.triggerAt,
    callerName: opts.callerName || 'Muse',
    source: 'agent',
    threadId: opts.threadId,
    botId: opts.botId,
    ...(opts.accountId ? { accountId: opts.accountId } : {}),
  });
  return { kind: 'scheduled', item: scheduled };
}

export async function fireCallReminderNow(input: {
  id?: string;
  title: string;
  message: string;
  callerName?: string;
  source?: CallReminderItem['source'];
  threadId?: string;
  botId?: string;
  accountId?: string;
  forceInApp?: boolean;
}): Promise<{ ok: boolean; error?: string; item: CallReminderItem }> {
  ensureNativeEventSubscription();
  const cfg = state.config;
  const now = Date.now();
  const id = input.id || `call-${now}-${Math.random().toString(36).slice(2, 7)}`;
  const existing = state.items.find(row => row.id === id);
  const item: CallReminderItem = existing
    ? {
        ...existing,
        title: input.title,
        message: input.message,
        firedAt: now,
        status: 'ringing',
        lastError: undefined,
        ...(input.threadId ? { threadId: input.threadId } : {}),
        ...(input.botId ? { botId: input.botId } : {}),
        ...(input.accountId ? { accountId: input.accountId } : {}),
      }
    : {
        id,
        title: input.title.trim() || 'Hermes 提醒',
        message: input.message.trim() || input.title.trim() || '你有一条 Hermes 提醒。',
        callerName: input.callerName?.trim() || cfg.callerName || 'Hermes Bot',
        triggerAt: now,
        source: input.source || 'manual',
        status: 'ringing',
        firedAt: now,
        ...(input.threadId ? { threadId: input.threadId } : {}),
        ...(input.botId ? { botId: input.botId } : {}),
        ...(input.accountId ? { accountId: input.accountId } : {}),
      };

  const nextItems = existing
    ? state.items.map(row => (row.id === id ? item : row))
    : [item, ...state.items].slice(0, 50);
  state = { ...state, items: nextItems, activeCallId: id };
  emit();
  await persistItems(nextItems);
  if (!AppState.currentState || AppState.currentState === 'active') {
    void getCallReminderBridge()?.cancelCallReminderNotification?.(id).catch(() => undefined);
  }

  if (input.forceInApp) {
    presentInAppIncomingCall(item, 'manual_in_app');
    return { ok: true, item };
  }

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
    // Simulator / Android / non-native fallback tries configured external route if present, else rings in-app.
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
    presentInAppIncomingCall(item, 'no_callkit_bridge');
    return { ok: true, item };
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
      presentInAppIncomingCall(item, 'callkit_failed');
      return { ok: true, item };
    }
    return { ok: true, item };
  } catch {
    presentInAppIncomingCall(item, 'callkit_failed');
    return { ok: true, item };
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
  threadId?: string;
  botId?: string;
  accountId?: string;
}): Promise<CallReminderItem> {
  const item: CallReminderItem = {
    id: `call-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    title: input.title.trim() || 'Hermes 提醒',
    message: (input.message || input.title).trim() || '你有一条 Hermes 提醒。',
    callerName: input.callerName?.trim() || state.config.callerName || 'Hermes Bot',
    triggerAt: Math.max(Date.now() + 1000, input.triggerAt),
    source: input.source || 'manual',
    status: 'scheduled',
    ...(input.threadId ? { threadId: input.threadId } : {}),
    ...(input.botId ? { botId: input.botId } : {}),
    ...(input.accountId ? { accountId: input.accountId } : {}),
  };
  const nextItems = [item, ...state.items].slice(0, 50);
  state = { ...state, items: nextItems };
  emit();
  await persistItems(nextItems);
  void getCallReminderBridge()?.scheduleCallReminderNotification?.(
    item.id,
    item.callerName,
    item.message,
    item.triggerAt,
    item.threadId || '',
    item.botId || '',
  ).catch(() => undefined);
  return item;
}

export async function cancelCallReminder(id: string): Promise<void> {
  updateItem(id, { status: 'cancelled' });
  void getCallReminderBridge()?.cancelCallReminderNotification?.(id).catch(() => undefined);
}

export async function deleteCallReminder(id: string): Promise<void> {
  const nextItems = state.items.filter(item => item.id !== id);
  state = { ...state, items: nextItems };
  emit();
  await persistItems(nextItems);
  void getCallReminderBridge()?.cancelCallReminderNotification?.(id).catch(() => undefined);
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
  if (!replySub) {
    replySub = onReplyCompleted(notice => {
      void handleMuseIncomingReplyNotice(notice);
    });
  }
  const cleanup = () => {
    if (schedulerTimer) {
      clearInterval(schedulerTimer);
      schedulerTimer = null;
    }
    if (nativeSub) {
      nativeSub.remove?.();
      nativeSub = null;
    }
    if (replySub) {
      replySub();
      replySub = null;
    }
  };
  if (schedulerTimer) {
    return cleanup;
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
      threadId: next.threadId,
      botId: next.botId,
      accountId: next.accountId,
    });
  }, 4000);
  (schedulerTimer as { unref?: () => void })?.unref?.();

  return cleanup;
}

/** Test-only helper to reset module state and simulate native events cleanly. */
export function __resetCallReminderStateForTests(): void {
  inAppSpeakCancelled = true;
  museCallHandledKeys.clear();
  state = {
    hydrated: false,
    config: DEFAULT_CALL_REMINDER_CONFIG,
    items: [],
    lastEvent: null,
    activeCallId: '',
    inAppCall: null,
  };
  emit();
}

export function __dispatchCallReminderNativeEventForTests(event: CallReminderNativeEvent): void {
  handleNativeCallEvent(event);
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
    '当我说“打电话给我 / 到时候打电话叫我 / 来电提醒 / call me when...”时，按以下方式执行：',
    '- **直接来电（推荐，App 内即时响铃）**：在回复或定时任务发送的消息开头加上 `[call]`、`📞` 或 `来电提醒：`，后面跟一句简短清晰的口语内容（例如：`[call] 该出发去开会了`）。Hermes Bot 会立刻触发 iOS 来电振铃（国行 iPhone 自动弹出全屏应用内来电界面），我接听后可直接播报或一键接通 Muse 实时语音通话。',
    '- **锁屏/杀后台兜底（Google 日历 + hark-call 真电话）**：如需在 App 完全关闭时也拨打真实手机电话，请在日历创建标题含 `[call]` 或 `📞` 或 `来电提醒` 的事件，开始时间设为提醒时刻，描述里写口语播报内容。',
  ].join('\n');
}
