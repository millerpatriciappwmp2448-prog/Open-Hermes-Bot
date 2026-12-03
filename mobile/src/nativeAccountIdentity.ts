export function nativeAccountIdentity(value: Record<string, any>): string | undefined {
  const account = value.user || value.viewer || value.data || value;
  const identity =
    account.id ||
    account.userId ||
    account.user_id ||
    account.uid ||
    account.viewerId ||
    account.viewer_id ||
    account.teamInfo?.originalUserId ||
    account.team_info?.original_user_id ||
    account.email;
  return identity == null || String(identity).trim() === '' ? undefined : String(identity).trim();
}

export function nativeAccountMatches(expected: string, value: Record<string, any>): boolean {
  const actual = nativeAccountIdentity(value);
  return !!actual && actual === expected;
}
