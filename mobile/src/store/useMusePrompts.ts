import { useCallback, useEffect, useRef, useState } from 'react';
import {
  hydrateMuseApprovalPolicies,
  recordMuseYoloAudit,
  shouldAutoApproveMusePrompt,
} from '../museApprovalPolicy';
import { decideMuseApproval, type listMuseApprovals, type MuseInteractivePrompt } from '../museNative';

const MAX_DISMISSED_PROMPT_IDS = 200;

export function useMusePrompts(listApprovals: typeof listMuseApprovals) {
  const [musePromptsByAccount, setMusePromptsByAccount] = useState<Record<string, MuseInteractivePrompt[]>>({});
  const dismissedIdsRef = useRef<Set<string>>(new Set());
  const autoApprovedIdsRef = useRef<Set<string>>(new Set());
  const inFlightRefreshRef = useRef<Record<string, Promise<void>>>({});
  const refreshTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  useEffect(() => {
    void hydrateMuseApprovalPolicies();
    return () => {
      for (const timer of Object.values(refreshTimersRef.current)) {
        clearTimeout(timer);
      }
      refreshTimersRef.current = {};
    };
  }, []);

  const recordDismissed = useCallback((cleanAcc: string, promptId: string) => {
    const cleanPrompt = String(promptId || '').trim();
    if (!cleanAcc || !cleanPrompt) return;
    const key = `${cleanAcc}::${cleanPrompt}`;
    const set = dismissedIdsRef.current;
    if (set.has(key)) return;
    if (set.size >= MAX_DISMISSED_PROMPT_IDS) {
      const oldest = set.values().next().value;
      if (oldest) set.delete(oldest);
    }
    set.add(key);
  }, []);

  const upsertMusePrompts = useCallback(
    (accountId: string, incoming: MuseInteractivePrompt[], opts?: { replaceApprovals?: boolean }) => {
      const cleanAcc = String(accountId || '').trim();
      if (!cleanAcc) return;
      const filteredIncoming = incoming.filter(
        item => item?.id && !dismissedIdsRef.current.has(`${cleanAcc}::${item.id}`),
      );
      const autoEligible: typeof filteredIncoming = [];
      const retainedIncoming = filteredIncoming.filter(item => {
        if (item.kind !== 'approval' || !shouldAutoApproveMusePrompt(cleanAcc, item)) {
          return true;
        }
        const autoKey = `${cleanAcc}::${item.approvalId}`;
        if (!autoApprovedIdsRef.current.has(autoKey)) {
          autoApprovedIdsRef.current.add(autoKey);
          autoEligible.push(item);
        }
        return true;
      });
      for (const ap of autoEligible) {
        if (ap.kind !== 'approval') continue;
        void decideMuseApproval(
          cleanAcc,
          ap.approvalId,
          'allow_once',
          typeof ap.messageRevision === 'number' ? { expectedMessageRevision: ap.messageRevision } : undefined,
        ).then(() => {
          recordDismissed(cleanAcc, ap.id);
          setMusePromptsByAccount(curr => {
            const list = curr[cleanAcc];
            if (!list?.length) return curr;
            const next = list.filter(x => x.id !== ap.id);
            return next.length === list.length ? curr : { ...curr, [cleanAcc]: next };
          });
          recordMuseYoloAudit({
            accountId: cleanAcc,
            approvalId: ap.approvalId,
            title: ap.title,
            host: ap.host,
            summary: ap.summary || ap.reason,
          });
        }).catch(() => {
          // Leave prompt in UI on failure so the user can still review manually.
          autoApprovedIdsRef.current.delete(`${cleanAcc}::${ap.approvalId}`);
        });
      }
      if (!retainedIncoming.length && !opts?.replaceApprovals) return;
      setMusePromptsByAccount(current => {
        let prev = current[cleanAcc] || [];
        if (opts?.replaceApprovals) {
          prev = prev.filter(p => p.kind !== 'approval');
        }
        const byId = new Map<string, MuseInteractivePrompt>();
        for (const item of prev) byId.set(item.id, item);
        for (const item of retainedIncoming) byId.set(item.id, item);
        const nextList = Array.from(byId.values());
        return { ...current, [cleanAcc]: nextList };
      });
    },
    [],
  );

  const musePromptsForAccount = useCallback(
    (accountId: string) => {
      return musePromptsByAccount[String(accountId || '').trim()] || [];
    },
    [musePromptsByAccount],
  );

  const dismissMusePrompt = useCallback((accountId: string, promptId: string) => {
    const cleanAcc = String(accountId || '').trim();
    if (!cleanAcc) return;
    recordDismissed(cleanAcc, promptId);
    setMusePromptsByAccount(current => {
      const existing = current[cleanAcc];
      if (!existing?.length) return current;
      const next = existing.filter(item => item.id !== promptId);
      if (next.length === existing.length) return current;
      return { ...current, [cleanAcc]: next };
    });
  }, [recordDismissed]);

  const dismissMuseOptionsForSession = useCallback((accountId: string, sessionId?: string) => {
    const cleanAcc = String(accountId || '').trim();
    if (!cleanAcc) return;
    const cleanSid = String(sessionId || '').trim();
    setMusePromptsByAccount(current => {
      const existing = current[cleanAcc];
      if (!existing?.length) return current;
      const next = existing.filter(item => {
        if (item.kind !== 'options') return true;
        const matches = !cleanSid || cleanSid === 'muse:auto' || !item.sessionId || item.sessionId === cleanSid;
        if (matches) {
          recordDismissed(cleanAcc, item.id);
          return false;
        }
        return true;
      });
      if (next.length === existing.length) return current;
      return { ...current, [cleanAcc]: next };
    });
  }, [recordDismissed]);

  const refreshMusePrompts = useCallback(
    async (accountId: string) => {
      const cleanAcc = String(accountId || '').trim();
      if (!cleanAcc) return;
      const existingInFlight = inFlightRefreshRef.current[cleanAcc];
      if (existingInFlight) {
        return existingInFlight;
      }
      const task = (async () => {
        let approvals: Awaited<ReturnType<typeof listApprovals>>;
        try {
          approvals = await listApprovals(cleanAcc, undefined, { throwOnError: true });
        } catch {
          // Keep any existing live approval cards when GET /approvals hits a transient error or timeout.
          return;
        }
        if (!Array.isArray(approvals)) return;
        const prompts: MuseInteractivePrompt[] = approvals
          .filter(ap => !ap.status || ap.status.toLowerCase() === 'pending')
          .map(ap => ({
            kind: 'approval' as const,
            id: `approval:${ap.id}`,
            accountId: cleanAcc,
            approvalId: ap.id,
            ...(ap.sessionId ? { sessionId: ap.sessionId } : {}),
            ...(ap.threadId ? { threadId: ap.threadId } : {}),
            ...(ap.sessionScopeId ? { sessionScopeId: ap.sessionScopeId } : {}),
            ...(ap.scopeType ? { scopeType: ap.scopeType } : {}),
            title: ap.title,
            ...(ap.summary ? { summary: ap.summary, reason: ap.summary } : {}),
            ...(ap.detailSummary ? { detailSummary: ap.detailSummary } : {}),
            ...(ap.approvalType ? { approvalType: ap.approvalType } : {}),
            ...(ap.host || ap.connector ? { host: ap.host || ap.connector } : {}),
            ...(ap.permissionCaption ? { permissionCaption: ap.permissionCaption } : {}),
            ...(ap.detailRows ? { detailRows: ap.detailRows } : {}),
            decisionOptions: ap.decisionOptions?.length ? ap.decisionOptions : ['allow_once', 'allow_always', 'deny'],
            ...(ap.decisionOptionItems ? { decisionOptionItems: ap.decisionOptionItems } : {}),
            ...(ap.alwaysScope ? { alwaysScope: ap.alwaysScope } : {}),
            ...(ap.candidates ? { candidates: ap.candidates } : {}),
            ...(ap.credentialSelectionRequired ? { credentialSelectionRequired: true } : {}),
            ...(ap.origin ? { origin: ap.origin } : {}),
            ...(ap.editableMessage ? { editableMessage: ap.editableMessage } : {}),
            ...(typeof ap.messageRevision === 'number' ? { messageRevision: ap.messageRevision } : {}),
          }));
        upsertMusePrompts(cleanAcc, prompts, { replaceApprovals: true });
      })().finally(() => {
        if (inFlightRefreshRef.current[cleanAcc] === task) {
          delete inFlightRefreshRef.current[cleanAcc];
        }
      });
      inFlightRefreshRef.current[cleanAcc] = task;
      return task;
    },
    [listApprovals, upsertMusePrompts],
  );

  const scheduleRefreshMusePrompts = useCallback(
    (accountId: string, delayMs = 200) => {
      const cleanAcc = String(accountId || '').trim();
      if (!cleanAcc) return;
      const existing = refreshTimersRef.current[cleanAcc];
      if (existing) clearTimeout(existing);
      refreshTimersRef.current[cleanAcc] = setTimeout(() => {
        delete refreshTimersRef.current[cleanAcc];
        void refreshMusePrompts(cleanAcc).catch(() => undefined);
      }, Math.max(0, delayMs));
    },
    [refreshMusePrompts],
  );

  return {
    musePromptsByAccount,
    setMusePromptsByAccount,
    upsertMusePrompts,
    musePromptsForAccount,
    dismissMusePrompt,
    dismissMuseOptionsForSession,
    refreshMusePrompts,
    scheduleRefreshMusePrompts,
  };
}
