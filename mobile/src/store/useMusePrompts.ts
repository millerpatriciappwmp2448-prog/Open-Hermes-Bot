import { useCallback, useRef, useState } from 'react';
import type { listMuseApprovals, MuseInteractivePrompt } from '../museNative';

const MAX_DISMISSED_PROMPT_IDS = 200;

export function useMusePrompts(listApprovals: typeof listMuseApprovals) {
  const [musePromptsByAccount, setMusePromptsByAccount] = useState<Record<string, MuseInteractivePrompt[]>>({});
  const dismissedIdsRef = useRef<Set<string>>(new Set());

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
      if (!filteredIncoming.length && !opts?.replaceApprovals) return;
      setMusePromptsByAccount(current => {
        let prev = current[cleanAcc] || [];
        if (opts?.replaceApprovals) {
          prev = prev.filter(p => p.kind !== 'approval');
        }
        const byId = new Map<string, MuseInteractivePrompt>();
        for (const item of prev) byId.set(item.id, item);
        for (const item of filteredIncoming) byId.set(item.id, item);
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
      const approvals = await listApprovals(cleanAcc).catch(() => []);
      const prompts: MuseInteractivePrompt[] = approvals
        .filter(ap => !ap.status || ap.status.toLowerCase() === 'pending')
        .map(ap => ({
          kind: 'approval' as const,
          id: `approval:${ap.id}`,
          accountId: cleanAcc,
          approvalId: ap.id,
          ...(ap.sessionId ? { sessionId: ap.sessionId } : {}),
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
    },
    [listApprovals, upsertMusePrompts],
  );

  return {
    musePromptsByAccount,
    setMusePromptsByAccount,
    upsertMusePrompts,
    musePromptsForAccount,
    dismissMusePrompt,
    dismissMuseOptionsForSession,
    refreshMusePrompts,
  };
}
