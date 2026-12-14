import * as SecureStore from 'expo-secure-store';
import type { MuseApprovalPrompt } from './museNative';

export type MuseApprovalPolicy = 'manual' | 'yolo';

export type MuseYoloAuditEntry = {
  id: string;
  accountId: string;
  approvalId: string;
  title: string;
  host?: string;
  summary?: string;
  at: number;
};

const POLICY_KEY = 'hermes.mobile.muse-approval-policy.v1';
const MAX_AUDIT_PER_ACCOUNT = 30;

let policies: Record<string, MuseApprovalPolicy> = {};
let hydrated = false;
let hydrating: Promise<void> | null = null;
const policyListeners = new Set<() => void>();

const auditByAccount = new Map<string, MuseYoloAuditEntry[]>();
const auditListeners = new Set<() => void>();

function notifyPolicyListeners(): void {
  for (const listener of policyListeners) {
    try { listener(); } catch { /* ignore */ }
  }
}

function notifyAuditListeners(): void {
  for (const listener of auditListeners) {
    try { listener(); } catch { /* ignore */ }
  }
}

export async function hydrateMuseApprovalPolicies(): Promise<void> {
  if (hydrated) return;
  if (hydrating) return hydrating;
  hydrating = (async () => {
    try {
      const raw = await SecureStore.getItemAsync?.(POLICY_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          const next: Record<string, MuseApprovalPolicy> = {};
          for (const [acc, val] of Object.entries(parsed as Record<string, unknown>)) {
            if (val === 'yolo' || val === 'manual') next[acc] = val;
          }
          policies = { ...next, ...policies };
          notifyPolicyListeners();
        }
      }
    } catch {
      // Ignore unavailable SecureStore in headless test environments.
    } finally {
      hydrated = true;
      hydrating = null;
    }
  })();
  return hydrating;
}

export function getMuseApprovalPolicy(accountId: string): MuseApprovalPolicy {
  const clean = String(accountId || '').trim();
  if (!clean) return 'manual';
  return policies[clean] === 'yolo' ? 'yolo' : 'manual';
}

export async function setMuseApprovalPolicy(
  accountId: string,
  policy: MuseApprovalPolicy,
): Promise<void> {
  const clean = String(accountId || '').trim();
  if (!clean) return;
  policies = { ...policies, [clean]: policy === 'yolo' ? 'yolo' : 'manual' };
  hydrated = true;
  notifyPolicyListeners();
  try {
    await SecureStore.setItemAsync?.(POLICY_KEY, JSON.stringify(policies));
  } catch {
    // Ignore storage unavailability.
  }
}

export function subscribeMuseApprovalPolicies(listener: () => void): () => void {
  policyListeners.add(listener);
  return () => {
    policyListeners.delete(listener);
  };
}

/** Only auto-approve routine Sentinel approvals when YOLO is enabled for that account. */
export function shouldAutoApproveMusePrompt(
  accountId: string,
  prompt: Pick<MuseApprovalPrompt, 'approvalId' | 'credentialSelectionRequired' | 'editableMessage'>,
): boolean {
  if (getMuseApprovalPolicy(accountId) !== 'yolo') return false;
  if (!prompt?.approvalId) return false;
  if (prompt.credentialSelectionRequired) return false;
  if (prompt.editableMessage) return false;
  return true;
}

export function recordMuseYoloAudit(entry: Omit<MuseYoloAuditEntry, 'id' | 'at'>): void {
  const cleanAcc = String(entry.accountId || '').trim();
  if (!cleanAcc || !entry.approvalId) return;
  const list = auditByAccount.get(cleanAcc) || [];
  if (list.some(item => item.approvalId === entry.approvalId)) return;
  const nextItem: MuseYoloAuditEntry = {
    ...entry,
    accountId: cleanAcc,
    id: `yolo:${entry.approvalId}:${Date.now()}`,
    at: Date.now(),
  };
  auditByAccount.set(cleanAcc, [nextItem, ...list].slice(0, MAX_AUDIT_PER_ACCOUNT));
  notifyAuditListeners();
}

export function getMuseYoloAuditLog(accountId: string): MuseYoloAuditEntry[] {
  const cleanAcc = String(accountId || '').trim();
  if (!cleanAcc) return [];
  return auditByAccount.get(cleanAcc) || [];
}

export function clearMuseYoloAudit(accountId: string): void {
  const cleanAcc = String(accountId || '').trim();
  if (!cleanAcc || !auditByAccount.has(cleanAcc)) return;
  auditByAccount.delete(cleanAcc);
  notifyAuditListeners();
}

export function subscribeMuseYoloAudit(listener: () => void): () => void {
  auditListeners.add(listener);
  return () => {
    auditListeners.delete(listener);
  };
}

/** Test-only helper to reset in-memory approval policy and audit state. */
export function resetMuseApprovalPolicyForTests(): void {
  policies = {};
  hydrated = false;
  hydrating = null;
  auditByAccount.clear();
  notifyPolicyListeners();
  notifyAuditListeners();
}
