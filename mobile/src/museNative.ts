import { Platform } from 'react-native';
import { EventEmitter, requireNativeModule } from 'expo-modules-core';
export { museEventName, museEventText, museEventPayload, museEventSessionId, museEventUserMessageId, museEventMessageId, museEventSequence, museEventActivityCode, museActivityBusy, museTurnCanSettle, museHistoryEvents, museStreamAck, museStreamAckError, museAssistantReplyAfterAck } from './museEvents';

type MuseModule = {
  request(accountId: string, path: string, method: string, body?: string | null): Promise<{ status: number; body: string }>;
  currentRequest(path: string, method: string, body?: string | null): Promise<{ status: number; body: string }>;
  clearLoginSession(): Promise<void>;
  quotaAction(accountId: string): Promise<{ status: number; body: string }>;
  gatewayRequest(accountId: string, path: string, method: string, body?: string | null): Promise<{ status: number; body: string }>;
  gatewayStream(accountId: string, path: string, method: string, body: string | null, requestId: string): Promise<{ status: number; body: string }>;
  startChatSubscription(accountId: string, subscriptionId: string): Promise<void>;
  stopChatSubscription(subscriptionId: string): Promise<void>;
  captureAccount(accountId: string): Promise<void>;
  activateAccount(accountId: string): Promise<void>;
  signOut(accountId: string): Promise<void>;
};

const unavailable = async () => { throw new Error('Muse account access is only available in the iOS app.'); };
const native: MuseModule = Platform.OS === 'ios' ? requireNativeModule<MuseModule>('HermesMuse') : {
  request: unavailable as MuseModule['request'], currentRequest: unavailable as MuseModule['currentRequest'], clearLoginSession: async () => undefined, captureAccount: unavailable as MuseModule['captureAccount'],
  quotaAction: unavailable as MuseModule['quotaAction'],
  gatewayRequest: unavailable as MuseModule['gatewayRequest'],
  gatewayStream: unavailable as MuseModule['gatewayStream'],
  startChatSubscription: unavailable as MuseModule['startChatSubscription'],
  stopChatSubscription: unavailable as MuseModule['stopChatSubscription'],
  activateAccount: unavailable as MuseModule['activateAccount'], signOut: unavailable as MuseModule['signOut'],
};

type MuseEvents = { onMuseGatewayEvent: (event: { accountId?: string; requestId: string; line: string }) => void };
const emitter = Platform.OS === 'ios' ? new EventEmitter<MuseEvents>(native as unknown as EventEmitter<MuseEvents>) : null;

export const museNative = native;
export const addMuseGatewayListener = (listener: MuseEvents['onMuseGatewayEvent']) => emitter?.addListener('onMuseGatewayEvent', listener) ?? { remove() {} };

export function museJson(body: string): Record<string, any> {
  try { const value = JSON.parse(body); return value && typeof value === 'object' ? value : {}; } catch { return {}; }
}

export function museSessions(value: unknown): { id: string; title: string; preview?: string }[] {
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
  const rows = Array.isArray(root.sessions) ? root.sessions : Array.isArray(root.items) ? root.items : Array.isArray(root.results) ? root.results : Array.isArray(payload) ? payload : [];
  return rows.map((row: any) => ({
    id: String(row.id || row.session_id || row.sessionId || ''),
    title: String(row.title || row.name || row.display_title || row.displayTitle || 'Muse session'),
    preview: String(row.preview || row.snippet || row.last_message_preview || row.subtitle || ''),
  })).filter((row: any) => row.id);
}