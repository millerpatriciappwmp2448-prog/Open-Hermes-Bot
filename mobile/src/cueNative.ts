import { EventEmitter, requireNativeModule, type EventSubscription } from 'expo-modules-core';
import { Platform } from 'react-native';

type CueNativeEvents = {
  onCueSocketEvent: (event: { accountId?: string; sessionId: string; type: string; data?: string; error?: string; code?: number }) => void;
};

type CueNativeModule = {
  captureAccount(accountId: string): Promise<void>;
  activateAccount(accountId: string): Promise<void>;
  clearLoginSession(): Promise<void>;
  currentRequest(path: string, method: string, body?: string | null): Promise<{ status: number; body: string }>;
  request(accountId: string, path: string, method: string, body?: string | null): Promise<{ status: number; body: string }>;
  startSocket(accountId: string, sessionId: string): Promise<void>;
  sendMessage(accountId: string, sessionId: string, text: string): Promise<void>;
  sendSocket(accountId: string, sessionId: string, packet: string): Promise<void>;
  queueMessage(accountId: string, sessionId: string, text: string): Promise<void>;
  stopSocket(accountId: string, sessionId: string): Promise<void>;
  signOut(accountId: string): Promise<void>;
};

const unavailable = async () => { throw new Error('Cue account access is only available in the iOS app.'); };
const nativeModule: CueNativeModule = Platform.OS === 'ios' ? requireNativeModule<CueNativeModule>('HermesCue') : {
  captureAccount: unavailable as CueNativeModule['captureAccount'],
  activateAccount: unavailable as CueNativeModule['activateAccount'],
  clearLoginSession: async () => undefined,
  currentRequest: unavailable as CueNativeModule['currentRequest'],
  request: unavailable as CueNativeModule['request'],
  startSocket: unavailable as CueNativeModule['startSocket'],
  sendMessage: unavailable as CueNativeModule['sendMessage'],
  sendSocket: unavailable as CueNativeModule['sendSocket'],
  queueMessage: unavailable as CueNativeModule['queueMessage'],
  stopSocket: unavailable as CueNativeModule['stopSocket'],
  signOut: async () => undefined,
};
const emitter = Platform.OS === 'ios' ? new EventEmitter<CueNativeEvents>(nativeModule as unknown as EventEmitter<CueNativeEvents>) : null;

export const cueNative = {
  captureAccount: nativeModule.captureAccount,
  activateAccount: nativeModule.activateAccount,
  clearLoginSession: nativeModule.clearLoginSession,
  currentRequest: nativeModule.currentRequest,
  request: nativeModule.request,
  startSocket: nativeModule.startSocket,
  sendMessage: nativeModule.sendMessage,
  sendSocket: nativeModule.sendSocket,
  queueMessage: nativeModule.queueMessage,
  stopSocket: nativeModule.stopSocket,
  signOut: nativeModule.signOut,
  addSocketListener: (listener: CueNativeEvents['onCueSocketEvent']) => emitter?.addListener('onCueSocketEvent', listener) ?? { remove() {} },
};