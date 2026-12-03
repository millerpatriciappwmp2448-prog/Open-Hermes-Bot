import { EventEmitter, requireNativeModule, type EventSubscription } from 'expo-modules-core';
import { Platform } from 'react-native';

type CueNativeEvents = {
  onCueSocketEvent: (event: { accountId?: string; sessionId: string; type: string; data?: string; error?: string; code?: number }) => void;
};

type CueCookieEntry = { name: string; value: string; domain?: string; path?: string };
type NativeProxyPayload = { enabled: boolean; scheme: string; host: string; port: number; username?: string; password?: string };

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
  setProxyConfig(config: NativeProxyPayload): Promise<void>;
  currentRequest(path: string, method: string, body?: string | null): Promise<{ status: number; body: string }>;
  stagedRequest(accountId: string, path: string, method: string, body?: string | null): Promise<{ status: number; body: string }>;
  request(accountId: string, path: string, method: string, body?: string | null): Promise<{ status: number; body: string }>;
  startSocket(accountId: string, sessionId: string): Promise<void>;
  sendMessage(accountId: string, sessionId: string, text: string): Promise<void>;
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
  setProxyConfig: async () => undefined,
  currentRequest: unavailable as CueNativeModule['currentRequest'],
  stagedRequest: unavailable as CueNativeModule['stagedRequest'],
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
  setProxyConfig: nativeModule.setProxyConfig,
  currentRequest: nativeModule.currentRequest,
  stagedRequest: nativeModule.stagedRequest,
  request: nativeModule.request,
  startSocket: nativeModule.startSocket,
  sendMessage: nativeModule.sendMessage,
  sendSocket: nativeModule.sendSocket,
  queueMessage: nativeModule.queueMessage,
  stopSocket: nativeModule.stopSocket,
  signOut: nativeModule.signOut,
  addSocketListener: (listener: CueNativeEvents['onCueSocketEvent']) => emitter?.addListener('onCueSocketEvent', listener) ?? { remove() {} },
};
