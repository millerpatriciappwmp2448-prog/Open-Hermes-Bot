import type { Message } from '../data';
import type { MuseInteractivePrompt } from '../museNative';

export type AgentProviderId = 'hermes' | 'muse' | 'cue' | (string & {});

export interface AgentProviderCapabilities {
  supportsOfficialVoiceCall: boolean;
  supportsAttachments: boolean;
  supportsSideSessions: boolean;
  supportsWorkspaceSheet: boolean;
  supportsCloudDesktop: boolean;
  supportsInteractivePrompts: boolean;
  usePhoneCallIcon: boolean;
}

export interface OfficialVoiceEvent {
  type: string;
  state?: string;
  stage?: string;
  phase?: 'listening' | 'thinking' | 'speaking';
  role?: string;
  text?: string;
  isFinal?: boolean;
  inputLevel?: number;
  outputLevel?: number;
  status?: string;
  reason?: string;
  code?: string;
  message?: string;
}

export interface OfficialVoiceSessionOptions {
  accountId: string;
  sessionId?: string;
  displayName?: string;
  languageTag?: string;
  threadId?: string;
}

export interface OfficialVoiceTransport {
  isAvailable(opts: OfficialVoiceSessionOptions): boolean;
  start(opts: OfficialVoiceSessionOptions): Promise<void>;
  stop(): Promise<void>;
  setMuted(muted: boolean): Promise<void>;
  setSpeaker(enabled: boolean): Promise<void>;
  subscribe(listener: (event: OfficialVoiceEvent) => void): () => void;
}

export interface OfficialVoiceCopy {
  loading: () => string;
  waitingButton: () => string;
  clickingCall: () => string;
  connecting: () => string;
  reconnecting: () => string;
  speaking: () => string;
  thinking: () => string;
  disconnected: () => string;
  restricted: () => string;
  reconnectLabel: () => string;
  missingSession?: () => string;
}

export interface AgentProviderDescriptor {
  id: AgentProviderId;
  displayName: string;
  defaultAccent: string;
  capabilities: AgentProviderCapabilities;
  voice?: OfficialVoiceTransport;
  voiceCopy?: OfficialVoiceCopy;
}

export interface NativeHistoryLoadResult {
  messages: Message[];
  prefix: 'muse-history:' | 'cue-history:';
  resolvedSessionId?: string;
  extractedPrompts?: MuseInteractivePrompt[];
}
