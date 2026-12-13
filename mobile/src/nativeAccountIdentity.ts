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

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PLACEHOLDER_EMAIL_PATTERN = /^(?:noreply|no-reply)@|@localhost$/i;
const MUSE_MAILBOX_DOMAIN_PATTERN = /@(?:[^@]*\.)?muse\.ai$/i;

function normalizeCandidateEmail(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim().replace(/^mailto:/i, '');
  if (!trimmed || trimmed.length > 160 || !EMAIL_PATTERN.test(trimmed)) return undefined;
  if (PLACEHOLDER_EMAIL_PATTERN.test(trimmed)) return undefined;
  return trimmed;
}

export function pickPreferredAccountEmail(
  candidates: Array<string | null | undefined>,
  opts?: { allowMuseDomain?: boolean },
): string | undefined {
  const valid: string[] = [];
  const seen = new Set<string>();
  for (const item of candidates) {
    const clean = normalizeCandidateEmail(item);
    if (!clean) continue;
    const lower = clean.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    valid.push(clean);
  }
  const personal = valid.find(item => !MUSE_MAILBOX_DOMAIN_PATTERN.test(item));
  if (personal) return personal;
  if (opts?.allowMuseDomain === false) return undefined;
  return valid[0];
}

export function extractMuseAccountEmailFromPayload(
  payload: unknown,
  opts?: { allowMuseDomain?: boolean },
): string | undefined {
  if (!payload || typeof payload !== 'object') return undefined;
  const collected: string[] = [];
  const push = (raw: unknown) => {
    const clean = normalizeCandidateEmail(raw);
    if (clean) collected.push(clean);
  };
  const root = payload as Record<string, any>;
  const account = root.user || root.viewer || root.data || root.profile || root.result || root;
  const directCandidates = [
    account?.email,
    account?.userEmail,
    account?.user_email,
    account?.accountEmail,
    account?.account_email,
    account?.ownerEmail,
    account?.owner_email,
    account?.primaryEmail,
    account?.primary_email,
    account?.candidateEmail,
    account?.candidate_email,
    account?.contactEmail,
    account?.contact_email,
    account?.mail,
    account?.address,
    account?.mailbox,
    account?.username,
    account?.handle,
    account?.profile?.email,
    account?.user?.email,
    account?.viewer?.email,
    account?.agentEmailInfo?.email,
    account?.agent_email_info?.email,
    account?.agentEmailInfo?.address,
    account?.agent_email_info?.address,
    root.email,
    root.userEmail,
    root.user_email,
    root.ownerEmail,
    root.owner_email,
    root.address,
  ];
  for (const item of directCandidates) push(item);

  const visited = new Set<object>();
  const scan = (node: unknown, depth: number) => {
    if (depth > 4 || !node || typeof node !== 'object') return;
    if (visited.has(node as object)) return;
    visited.add(node as object);
    if (Array.isArray(node)) {
      for (const item of node) {
        if (typeof item === 'string') push(item);
        else scan(item, depth + 1);
      }
      return;
    }
    for (const [key, val] of Object.entries(node as Record<string, unknown>)) {
      if (typeof val === 'string' && /email|mail|owner|address|contact|user|account|handle/i.test(key)) {
        push(val);
      } else if (val && typeof val === 'object') {
        scan(val, depth + 1);
      }
    }
  };
  scan(payload, 0);
  return pickPreferredAccountEmail(collected, opts);
}

export function nativeAccountEmail(value: Record<string, any> | null | undefined): string | undefined {
  return extractMuseAccountEmailFromPayload(value, { allowMuseDomain: true });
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
  'muse.ai',
  'cue.im',
  'muse session',
  'cue (manus)',
  'assistant',
  'manus',
  'primary',
  'primary bot',
]);

const GENERIC_MUSE_LABEL_RE = /^(?:meta\s+)?muse\s*(?:\u8d26\u53f7|account|session)?$/i;

export function isGenericNativeLabel(value: string): boolean {
  const clean = value.trim().toLowerCase();
  return GENERIC_NATIVE_LABELS.has(clean) || GENERIC_MUSE_LABEL_RE.test(clean);
}

function extractParenthesizedTag(value?: string): string {
  const text = (value || '').trim();
  if (!text) return '';
  const match = /[(\uFF08]([^()\uFF08\uFF09]{1,40})[)\uFF09]\s*$/.exec(text);
  if (match) {
    const candidate = match[1].trim();
    if (candidate && !isGenericNativeLabel(candidate)) {
      const atIdx = candidate.indexOf('@');
      return atIdx > 0 ? candidate.slice(0, atIdx).trim() : candidate;
    }
  }
  const stripped = /^(?:meta\s+)?muse\s*[-·:|：/\s]+(.+)$/i.exec(text);
  if (stripped) {
    const remainder = stripped[1].trim();
    if (remainder && remainder.length <= 40 && !isGenericNativeLabel(remainder)) {
      const atIdx = remainder.indexOf('@');
      return atIdx > 0 ? remainder.slice(0, atIdx).trim() : remainder;
    }
  }
  return '';
}

export function nativeAccountHeadingInfo(input: {
  provider: 'cue' | 'muse';
  email?: string;
  note?: string;
  displayName?: string;
  accountName?: string;
  botName?: string;
  domain: string;
}): { prefix: string; heading: string; subtitleEmail: string } {
  const cleanNote = (input.note || '').trim();
  const noteIsEmail = Boolean(cleanNote && EMAIL_PATTERN.test(cleanNote));
  const noteAt = noteIsEmail ? cleanNote.indexOf('@') : -1;
  const notePrefix = noteIsEmail ? (noteAt > 0 ? cleanNote.slice(0, noteAt).trim() : cleanNote) : cleanNote;

  const cleanEmail = (input.email || '').trim();
  const effectiveEmail = noteIsEmail ? cleanNote : cleanEmail;
  const atIndex = effectiveEmail.indexOf('@');
  const emailPrefix = atIndex > 0 ? effectiveEmail.slice(0, atIndex).trim() : '';

  const pickNonGeneric = (raw?: string): string => {
    const trimmed = (raw || '').trim();
    if (!trimmed || isGenericNativeLabel(trimmed)) return '';
    const rawAt = trimmed.indexOf('@');
    return rawAt > 0 ? trimmed.slice(0, rawAt).trim() : trimmed;
  };

  const prefix =
    notePrefix
    || emailPrefix
    || pickNonGeneric(input.displayName)
    || pickNonGeneric(input.accountName)
    || extractParenthesizedTag(input.botName);

  const heading = prefix || input.domain;
  const subtitleEmail = effectiveEmail && effectiveEmail !== heading
    ? effectiveEmail
    : prefix && input.domain && prefix !== input.domain
      ? input.domain
      : '';

  return { prefix, heading, subtitleEmail };
}
