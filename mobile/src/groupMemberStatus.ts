import type { Bot, GroupMemberReceipt, GroupMemberStatusState } from './data';
import { t } from './i18n';
import type { MuseInteractivePrompt } from './museEvents';

export type DerivedGroupMemberReceipt = GroupMemberReceipt & {
  prompt?: MuseInteractivePrompt;
};

const STATE_PRIORITY: Record<GroupMemberStatusState, number> = {
  needs_action: 0,
  working: 1,
  received: 2,
  queued: 3,
  failed: 4,
  replied: 5,
};

export function patchMemberReceipt(
  current: Record<string, GroupMemberReceipt> | undefined,
  memberId: string,
  name: string,
  state: GroupMemberStatusState,
  detail?: string,
): Record<string, GroupMemberReceipt> {
  return {
    ...(current || {}),
    [memberId]: {
      memberId,
      name,
      state,
      ...(detail ? { detail } : {}),
      updatedAt: Date.now(),
    },
  };
}

export function groupPromptActionLabel(prompt: MuseInteractivePrompt): string {
  switch (prompt.kind) {
    case 'credentials':
      return t('待输入凭据');
    case 'approval':
      return t('待批准权限');
    case 'api_key':
      return t('待填 API Key');
    case 'options':
      return t('待选择方案');
    default:
      return t('待处理');
  }
}

export function deriveGroupMemberReceipts(input: {
  statuses?: Record<string, GroupMemberReceipt>;
  members: readonly Bot[];
  musePromptsByAccount?: (accountId: string) => MuseInteractivePrompt[];
  groupMuseSessions?: Record<string, string>;
}): DerivedGroupMemberReceipt[] {
  const map = new Map<string, DerivedGroupMemberReceipt>();
  for (const receipt of Object.values(input.statuses || {})) {
    if (!receipt || !receipt.memberId) continue;
    map.set(receipt.memberId, { ...receipt });
  }

  for (const member of input.members) {
    const binding = member.nativeBinding;
    if (!binding || binding.provider !== 'muse' || !binding.accountId || !input.musePromptsByAccount) continue;
    const memberGroupSession = input.groupMuseSessions?.[member.id];
    const prompts = input.musePromptsByAccount(binding.accountId);
    const matching = prompts.find(prompt => {
      if ('sessionId' in prompt && prompt.sessionId && memberGroupSession) {
        return prompt.sessionId === memberGroupSession;
      }
      return !('sessionId' in prompt && prompt.sessionId) || !memberGroupSession;
    });
    if (!matching) continue;
    const prev = map.get(member.id);
    map.set(member.id, {
      memberId: member.id,
      name: prev?.name || member.name,
      state: 'needs_action',
      detail: groupPromptActionLabel(matching),
      updatedAt: prev?.updatedAt || Date.now(),
      prompt: matching,
    });
  }

  return [...map.values()].sort((a, b) => {
    const pDiff = STATE_PRIORITY[a.state] - STATE_PRIORITY[b.state];
    if (pDiff !== 0) return pDiff;
    return b.updatedAt - a.updatedAt;
  });
}
