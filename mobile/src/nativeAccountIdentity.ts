export function nativeAccountIdentity(value: Record<string, any>): string | undefined {
  const account = value.user || value.viewer || value.data || value.profile || value;
  const identity =
    account.id ||
    account.userId ||
    account.user_id ||
    account.uid ||
    account.ownerId ||
    account.owner_id ||
    account.viewerId ||
    account.viewer_id ||
    account.sessionBindingId ||
    account.session_binding_id ||
    account.teamInfo?.originalUserId ||
    account.team_info?.original_user_id ||
    account.email;
  return identity == null || String(identity).trim() === '' ? undefined : String(identity).trim();
}

export function nativeAccountEmail(value: Record<string, any> | null | undefined): string | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const account = value.user || value.viewer || value.data || value.profile || value;
  const candidates = [
    account.email,
    account.userEmail,
    account.user_email,
    account.profile?.email,
    account.agentEmailInfo?.email,
    account.agent_email_info?.email,
    account.agentEmailInfo?.address,
    account.agent_email_info?.address,
    value.email,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === 'string') {
      const trimmed = candidate.trim();
      if (trimmed && trimmed.includes('@')) return trimmed;
    }
  }
  return undefined;
}

export function nativeAccountMatches(expected: string, value: Record<string, any>): boolean {
  const actual = nativeAccountIdentity(value);
  return !!actual && actual === expected;
}
