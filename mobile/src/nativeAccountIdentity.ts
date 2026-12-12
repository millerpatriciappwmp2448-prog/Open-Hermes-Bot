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
  const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const candidates = [
    account.email,
    account.userEmail,
    account.user_email,
    account.accountEmail,
    account.account_email,
    account.contactEmail,
    account.contact_email,
    account.mail,
    account.username,
    account.profile?.email,
    account.user?.email,
    account.viewer?.email,
    account.agentEmailInfo?.email,
    account.agent_email_info?.email,
    account.agentEmailInfo?.address,
    account.agent_email_info?.address,
    value.email,
    value.userEmail,
    value.user_email,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === 'string') {
      const trimmed = candidate.trim();
      if (trimmed && emailPattern.test(trimmed)) return trimmed;
    }
  }
  const scan = (node: unknown, depth: number): string | undefined => {
    if (depth > 3 || !node || typeof node !== 'object') return undefined;
    if (Array.isArray(node)) {
      for (const item of node) {
        const found = scan(item, depth + 1);
        if (found) return found;
      }
      return undefined;
    }
    for (const [key, val] of Object.entries(node as Record<string, unknown>)) {
      if (typeof val === 'string' && /email|mail/i.test(key)) {
        const trimmed = val.trim();
        if (emailPattern.test(trimmed)) return trimmed;
      } else if (val && typeof val === 'object') {
        const found = scan(val, depth + 1);
        if (found) return found;
      }
    }
    return undefined;
  };
  return scan(value, 0);
}

export function nativeAccountMatches(expected: string, value: Record<string, any>): boolean {
  const actual = nativeAccountIdentity(value);
  return !!actual && actual === expected;
}

const GENERIC_NATIVE_LABELS = new Set([
  '',
  'cue',
  'muse',
  'meta muse',
  'cue (manus)',
  'assistant',
  'manus',
  'primary',
  'primary bot',
]);

function isGenericNativeLabel(value: string): boolean {
  return GENERIC_NATIVE_LABELS.has(value.trim().toLowerCase());
}

function extractParenthesizedTag(value?: string): string {
  const text = (value || '').trim();
  if (!text) return '';
  const match = /\(([^()]{1,40})\)\s*$/.exec(text);
  if (!match) return '';
  const candidate = match[1].trim();
  if (!candidate || isGenericNativeLabel(candidate)) return '';
  return candidate;
}

export function nativeAccountHeadingInfo(input: {
  provider: 'cue' | 'muse';
  email?: string;
  displayName?: string;
  accountName?: string;
  botName?: string;
  domain: string;
}): { prefix: string; heading: string; subtitleEmail: string } {
  const cleanEmail = (input.email || '').trim();
  const atIndex = cleanEmail.indexOf('@');
  const emailPrefix = atIndex > 0 ? cleanEmail.slice(0, atIndex).trim() : '';

  const pickNonGeneric = (raw?: string): string => {
    const trimmed = (raw || '').trim();
    if (!trimmed || isGenericNativeLabel(trimmed)) return '';
    const rawAt = trimmed.indexOf('@');
    return rawAt > 0 ? trimmed.slice(0, rawAt).trim() : trimmed;
  };

  const prefix =
    emailPrefix
    || pickNonGeneric(input.displayName)
    || pickNonGeneric(input.accountName)
    || extractParenthesizedTag(input.botName);

  const heading = prefix || input.domain;
  const subtitleEmail = cleanEmail && cleanEmail !== heading
    ? cleanEmail
    : prefix && input.domain && prefix !== input.domain
      ? input.domain
      : '';

  return { prefix, heading, subtitleEmail };
}
