/**
 * Provider-neutral boundary for agents that may join a desktop workgroup.
 * A visible provider is not automatically runnable: it must expose an adapter
 * that can list sessions, dispatch work and observe the correlated result.
 */
export type HiveDeliveryState = 'accepted' | 'unknown' | 'rejected';
export type HiveRunState = 'queued' | 'running' | 'completed' | 'failed' | 'interrupted' | 'needs_attention' | 'unknown';
export type HiveCapability = 'listSessions' | 'dispatchTask' | 'observeTask' | 'cancelTask' | 'approvalState' | 'modelInfo';

export type HiveAgentSessionRef = {
  agentId: string;
  sessionId: string;
  title: string;
  hostId?: string;
};

export type HiveAgentDescriptor = {
  agentId: string;
  displayName: string;
  hostId: string;
  online: boolean;
  capabilities: HiveCapability[];
};

export type HiveTaskRequest = {
  taskId: string;
  session: HiveAgentSessionRef;
  goal: string;
};

export type HiveTaskReceipt = {
  state: HiveDeliveryState;
  agentId: string;
  sessionId: string;
  taskId: string;
};

export type HiveTaskObservation = {
  taskId: string;
  state: HiveRunState;
  summary?: string;
  needsUserAction?: boolean;
};

export interface HiveAgentAdapter {
  readonly descriptor: HiveAgentDescriptor;
  listSessions(): Promise<HiveAgentSessionRef[]>;
  dispatchTask(request: HiveTaskRequest): Promise<HiveTaskReceipt>;
  observeTask(request: HiveTaskRequest): Promise<HiveTaskObservation>;
  cancelTask?(request: HiveTaskRequest): Promise<HiveTaskReceipt>;
}

export const CODEX_HIVE_AGENT_ID = 'codex';

/** Map an observed Codex desktop chat into the provider-neutral group contract. */
export function codexHiveSession(chat: { id: string; title?: string }): HiveAgentSessionRef {
  return {
    agentId: CODEX_HIVE_AGENT_ID,
    hostId: 'local',
    sessionId: chat.id,
    title: chat.title?.trim() || chat.id,
  };
}
