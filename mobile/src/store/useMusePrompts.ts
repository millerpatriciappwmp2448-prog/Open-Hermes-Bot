import { useCallback, useState } from 'react';
import type { listMuseApprovals, MuseInteractivePrompt } from '../museNative';

export function useMusePrompts(listApprovals: typeof listMuseApprovals) {
  const [musePromptsByAccount, setMusePromptsByAccount] = useState<Record<string, MuseInteractivePrompt[]>>({});

  const upsertMusePrompts = useCallback(
    (accountId: string, incoming: MuseInteractivePrompt[], opts?: { replaceApprovals?: boolean }) => {
      const cleanAcc = String(accountId || '').trim();
      if (!cleanAcc) return;
      if (!incoming.length && !opts?.replaceApprovals) return;
      setMusePromptsByAccount(current => {
        let prev = current[cleanAcc] || [];
        if (opts?.replaceApprovals) {
          prev = prev.filter(p => p.kind !== 'approval');
        }
        const byId = new Map<string, MuseInteractivePrompt>();
        for (const item of prev) byId.set(item.id, item);
        for (const item of incoming) byId.set(item.id, item);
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
    setMusePromptsByAccount(current => {
      const existing = current[cleanAcc];
      if (!existing?.length) return current;
      const next = existing.filter(item => item.id !== promptId);
      if (next.length === existing.length) return current;
      return { ...current, [cleanAcc]: next };
    });
  }, []);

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
          title: ap.title,
          ...(ap.summary ? { summary: ap.summary, reason: ap.summary } : {}),
          ...(ap.connector ? { host: ap.connector } : {}),
          decisionOptions: ['allow_once', 'allow_session', 'deny'],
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
    refreshMusePrompts,
  };
}
