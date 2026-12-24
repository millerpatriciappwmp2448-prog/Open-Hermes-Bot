import { museJson, museNative, wakeMuseVm, type MuseModule } from './museNative';
import { t } from './i18n';

export type MuseTrustPreset = 'restricted' | 'collaborator' | 'trusted';

export type MusePeerContactStatus =
  | 'pending'
  | 'awaiting_sas'
  | 'confirmed_local'
  | 'verified'
  | 'identity_changed'
  | 'unpaired';

export type MusePeersStatus = {
  contractVersion: number;
  museId: string;
  keyEpoch: number;
  supported: boolean;
  availability: 'enabled' | 'management_only' | 'disabled' | string;
  hasExistingState: boolean;
  defaultPresetId: MuseTrustPreset;
  invitePresets: MuseTrustPreset[];
  allowedOperations: string[];
  features: Record<string, boolean>;
};

export type MusePeerContact = {
  museId: string;
  displayName: string;
  agentName?: string;
  status: MusePeerContactStatus;
  trustPreset: MuseTrustPreset;
  sasConfirmedLocal?: boolean;
  pairedAtMs?: number;
  createdAtMs?: number;
  attested?: boolean;
  chatSessionId?: string;
  requestExpiresAtMs?: number;
  ownerConfirmed?: boolean;
  relationshipGenerationId?: string;
  relationshipRevision?: number;
  relationshipStartedAtMs?: number;
  lastActivityAtMs?: number;
  lastActivitySpeaker?: string;
  lastActivitySnippet?: string;
};

export type MusePeerConnection = {
  connectionId: string;
  provider?: string;
  address?: string;
  displayName: string;
  museId?: string;
  agentName?: string;
  chatSessionId?: string;
  active: boolean;
  spaceOnly?: boolean;
  circleId?: string;
  contact?: MusePeerContact;
};

export type MusePeerInvite = {
  inviteId: string;
  url: string;
  fragment: string;
  label?: string;
  offeredPreset: MuseTrustPreset;
  relationshipGenerationId?: string;
  relationshipStartedAtMs?: number;
  expiresAtMs?: number;
  createdAtMs?: number;
  status?: string;
};

export type MusePeerRequest = {
  relationshipGenerationId: string;
  relationshipRevision?: number;
  direction: 'incoming' | 'outgoing' | string;
  status: string;
  ceremonyState?: string;
  museId?: string;
  displayName: string;
  agentName?: string;
  presetId?: MuseTrustPreset;
  allowedActions: string[];
  expiresAtMs?: number;
};

export type MusePeerSas = {
  relationshipGenerationId: string;
  relationshipRevision?: number;
  ceremonyId: string;
  digits: string;
  words: string[];
};

export type MusePeerActivity = {
  id: string;
  kind: string;
  title: string;
  subtitle?: string;
  peerMuseId?: string;
  peerName?: string;
  createdAtMs?: number;
  actions: string[];
};

export type MuseSharedPeerSpace = {
  hostMuse: string;
  slug: string;
  spaceId?: string;
  spaceName: string;
  memberCount?: number;
  sharedAtMs?: number;
};

export type MusePeersSnapshot = {
  status: MusePeersStatus | null;
  contacts: MusePeerContact[];
  connections: MusePeerConnection[];
  invites: MusePeerInvite[];
  requests: MusePeerRequest[];
  activity: MusePeerActivity[];
  sharedSpaces: MuseSharedPeerSpace[];
};

export type MusePairLocalResult = {
  status: 'paired' | 'already_paired' | 'pending_sas';
  museIdA?: string;
  museIdB?: string;
  digits?: string;
  words?: string[];
  inviteUrl?: string;
  detail?: string;
};

function makeUuid(): string {
  const hex = () => Math.floor(Math.random() * 0x10000).toString(16).padStart(4, '0');
  return `${hex()}${hex()}-${hex()}-4${hex().slice(1)}-${(8 + Math.floor(Math.random() * 4)).toString(16)}${hex().slice(1)}-${hex()}${hex()}${hex()}`;
}

export type MuseDaemonRequester = (
  accountId: string,
  path: string,
  method: string,
  body?: string | null,
) => Promise<{ status: number; body: string }>;

function defaultDaemonRequester(customGateway?: MuseModule['gatewayRequest']): MuseDaemonRequester {
  return async (accountId, path, method, body = null) => {
    if ((!customGateway || customGateway === museNative.gatewayRequest) && typeof museNative.gatewayServiceRequest === 'function') {
      return museNative.gatewayServiceRequest(accountId, 'daemon', path, method, body);
    }
    const fn = customGateway || museNative.gatewayRequest;
    return fn(accountId, path, method, body);
  };
}

function unwrapPayload(rawBody: string): Record<string, any> {
  const parsed = museJson(rawBody);
  if (parsed && typeof parsed === 'object') {
    if (parsed.result && typeof parsed.result === 'object' && !Array.isArray(parsed.result)) {
      return parsed.result as Record<string, any>;
    }
    if (parsed.data && typeof parsed.data === 'object' && !Array.isArray(parsed.data)) {
      return parsed.data as Record<string, any>;
    }
  }
  return parsed || {};
}

function extractErrorMsg(body: string, fallback: string): string {
  const parsed = museJson(body);
  const raw = parsed?.error?.message
    || (typeof parsed?.error === 'string' ? parsed.error : '')
    || parsed?.message
    || parsed?.detail
    || parsed?.reason
    || '';
  return typeof raw === 'string' && raw.trim() ? raw.trim().slice(0, 180) : fallback;
}

function normalizePreset(raw: unknown): MuseTrustPreset {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'trusted') return 'trusted';
  if (s === 'collaborator') return 'collaborator';
  return 'restricted';
}

function parseContact(row: any): MusePeerContact | null {
  if (!row || typeof row !== 'object') return null;
  const museId = String(row.muse_id || row.museId || '').trim();
  if (!museId) return null;
  const lastAct = row.last_activity && typeof row.last_activity === 'object' ? row.last_activity : null;
  const rawStatus = String(row.status || 'pending').trim() as MusePeerContactStatus;
  return {
    museId,
    displayName: String(row.display_name || row.displayName || row.agent_name || row.agentName || museId).trim(),
    ...(row.agent_name || row.agentName ? { agentName: String(row.agent_name || row.agentName).trim() } : {}),
    status: rawStatus || 'pending',
    trustPreset: normalizePreset(row.trust_preset || row.trustPreset || row.initial_access?.preset_id),
    ...(typeof row.sas_confirmed_local === 'boolean' ? { sasConfirmedLocal: row.sas_confirmed_local } : {}),
    ...(typeof row.paired_at_ms === 'number' ? { pairedAtMs: row.paired_at_ms } : {}),
    ...(typeof row.created_at_ms === 'number' ? { createdAtMs: row.created_at_ms } : {}),
    ...(typeof row.attested === 'boolean' ? { attested: row.attested } : {}),
    ...(row.chat_session_id ? { chatSessionId: String(row.chat_session_id).trim() } : {}),
    ...(typeof row.request_expires_at_ms === 'number' ? { requestExpiresAtMs: row.request_expires_at_ms } : {}),
    ...(typeof row.owner_confirmed === 'boolean' ? { ownerConfirmed: row.owner_confirmed } : {}),
    ...(row.relationship_generation_id ? { relationshipGenerationId: String(row.relationship_generation_id).trim() } : {}),
    ...(typeof row.relationship_revision === 'number' ? { relationshipRevision: row.relationship_revision } : {}),
    ...(typeof row.relationship_started_at_ms === 'number' ? { relationshipStartedAtMs: row.relationship_started_at_ms } : {}),
    ...(typeof lastAct?.at_ms === 'number' ? { lastActivityAtMs: lastAct.at_ms } : {}),
    ...(lastAct?.speaker ? { lastActivitySpeaker: String(lastAct.speaker) } : {}),
    ...(lastAct?.snippet ? { lastActivitySnippet: String(lastAct.snippet).trim() } : {}),
  };
}

export function extractMuseInviteFragment(rawInput: string): { url?: string; fragment: string } {
  const clean = String(rawInput || '').trim();
  if (!clean) return { fragment: '' };
  const hashIdx = clean.indexOf('#');
  if (hashIdx >= 0) {
    const frag = clean.slice(hashIdx + 1).trim();
    return { url: /^https?:\/\//i.test(clean) ? clean : undefined, fragment: frag };
  }
  if (/^https?:\/\//i.test(clean)) {
    try {
      const parsed = new URL(clean);
      const qFrag = parsed.searchParams.get('fragment') || parsed.searchParams.get('invite') || '';
      return { url: clean, fragment: qFrag.trim() };
    } catch {
      return { url: clean, fragment: '' };
    }
  }
  // Treat bare token/base64 string as fragment directly
  return { fragment: clean };
}

export async function getMusePeersStatus(
  accountId: string,
  requester: MuseDaemonRequester = defaultDaemonRequester(),
): Promise<MusePeersStatus | null> {
  const res = await requester(accountId, '/peers/status', 'GET', null);
  if (res.status < 200 || res.status >= 300) return null;
  const root = unwrapPayload(res.body);
  const ident = root.identity && typeof root.identity === 'object' ? root.identity : {};
  const invitePresetsRaw = Array.isArray(root.invite_presets)
    ? root.invite_presets
    : Array.isArray(root.trust_presets)
      ? root.trust_presets.map((p: any) => p?.id)
      : ['restricted', 'trusted'];
  const invitePresets = Array.from(
    new Set(invitePresetsRaw.map((p: unknown) => normalizePreset(
      p && typeof p === 'object' ? (p as { id?: unknown }).id : p,
    ))),
  ) as MuseTrustPreset[];
  return {
    contractVersion: Number(root.contract_version || 1),
    museId: String(ident.muse_id || root.muse_id || '').trim(),
    keyEpoch: Number(ident.key_epoch || 0),
    supported: root.supported !== false,
    availability: String(root.availability || 'enabled'),
    hasExistingState: Boolean(root.has_existing_state),
    defaultPresetId: normalizePreset(root.default_preset_id || 'restricted'),
    invitePresets: invitePresets.length ? invitePresets : ['restricted', 'trusted'],
    allowedOperations: Array.isArray(root.allowed_operations) ? root.allowed_operations.map(String) : [],
    features: root.features && typeof root.features === 'object' ? root.features : {},
  };
}

export async function listMusePeerContacts(
  accountId: string,
  requester: MuseDaemonRequester = defaultDaemonRequester(),
): Promise<MusePeerContact[]> {
  const res = await requester(accountId, '/peers?limit=50', 'GET', null);
  if (res.status < 200 || res.status >= 300) return [];
  const root = unwrapPayload(res.body);
  const rows = Array.isArray(root.items)
    ? root.items
    : Array.isArray(root.peers)
      ? root.peers
      : Array.isArray(root.contacts)
        ? root.contacts
        : [];
  return rows.map(parseContact).filter((c): c is MusePeerContact => Boolean(c));
}

export async function listMusePeerConnections(
  accountId: string,
  requester: MuseDaemonRequester = defaultDaemonRequester(),
): Promise<MusePeerConnection[]> {
  const res = await requester(accountId, '/peers/connections?limit=50&include=pending_contacts,space_only', 'GET', null);
  if (res.status < 200 || res.status >= 300) return [];
  const root = unwrapPayload(res.body);
  const rows = Array.isArray(root.items)
    ? root.items
    : Array.isArray(root.connections)
      ? root.connections
      : [];
  return rows
    .filter((row: any) => row && typeof row === 'object')
    .map((row: any): MusePeerConnection => {
      const contact = parseContact(row.contact) || undefined;
      return {
        connectionId: String(row.connection_id || row.id || contact?.museId || makeUuid()).trim(),
        ...(row.provider ? { provider: String(row.provider) } : {}),
        ...(row.address ? { address: String(row.address) } : {}),
        displayName: String(row.display_name || contact?.displayName || row.agent_name || row.muse_id || t('Muse 搭档')).trim(),
        ...(row.muse_id || contact?.museId ? { museId: String(row.muse_id || contact?.museId).trim() } : {}),
        ...(row.agent_name || contact?.agentName ? { agentName: String(row.agent_name || contact?.agentName).trim() } : {}),
        ...(row.chat_session_id || contact?.chatSessionId ? { chatSessionId: String(row.chat_session_id || contact?.chatSessionId).trim() } : {}),
        active: row.active !== false,
        ...(typeof row.space_only === 'boolean' ? { spaceOnly: row.space_only } : {}),
        ...(row.circle_id ? { circleId: String(row.circle_id) } : {}),
        ...(contact ? { contact } : {}),
      };
    });
}

export async function listMusePeerInvites(
  accountId: string,
  requester: MuseDaemonRequester = defaultDaemonRequester(),
): Promise<MusePeerInvite[]> {
  const res = await requester(accountId, '/peers/invites?limit=30', 'GET', null);
  if (res.status < 200 || res.status >= 300) return [];
  const root = unwrapPayload(res.body);
  const rows = Array.isArray(root.items)
    ? root.items
    : Array.isArray(root.invites)
      ? root.invites
      : [];
  return rows
    .filter((row: any) => row && typeof row === 'object')
    .map((row: any): MusePeerInvite => {
      const url = String(row.url || row.short_url || row.invitation_url || '').trim();
      const frag = String(row.fragment || extractMuseInviteFragment(url).fragment || '').trim();
      return {
        inviteId: String(row.invite_id || row.invite_id_b64 || row.id || makeUuid()).trim(),
        url,
        fragment: frag,
        ...(row.label ? { label: String(row.label).trim() } : {}),
        offeredPreset: normalizePreset(row.offered_preset || row.preset_id || 'restricted'),
        ...(row.relationship_generation_id ? { relationshipGenerationId: String(row.relationship_generation_id) } : {}),
        ...(typeof row.relationship_started_at_ms === 'number' ? { relationshipStartedAtMs: row.relationship_started_at_ms } : {}),
        ...(typeof row.expires_at_ms === 'number' ? { expiresAtMs: row.expires_at_ms } : {}),
        ...(typeof row.created_at_ms === 'number' ? { createdAtMs: row.created_at_ms } : {}),
        ...(row.status ? { status: String(row.status) } : {}),
      };
    });
}

export async function listMusePeerRequests(
  accountId: string,
  requester: MuseDaemonRequester = defaultDaemonRequester(),
): Promise<MusePeerRequest[]> {
  const res = await requester(accountId, '/peers/requests?limit=30', 'GET', null);
  if (res.status < 200 || res.status >= 300) return [];
  const root = unwrapPayload(res.body);
  const rows = Array.isArray(root.items)
    ? root.items
    : Array.isArray(root.requests)
      ? root.requests
      : [];
  return rows
    .filter((row: any) => row && typeof row === 'object')
    .map((row: any): MusePeerRequest => ({
      relationshipGenerationId: String(row.relationship_generation_id || row.request_id || row.id || '').trim(),
      ...(typeof row.relationship_revision === 'number' ? { relationshipRevision: row.relationship_revision } : {}),
      direction: String(row.direction || 'incoming'),
      status: String(row.status || 'pending'),
      ...(row.ceremony_state ? { ceremonyState: String(row.ceremony_state) } : {}),
      ...(row.muse_id || row.peer_muse_id ? { museId: String(row.muse_id || row.peer_muse_id).trim() } : {}),
      displayName: String(row.display_name || row.peer_display_name || row.agent_name || row.muse_id || t('新的互联请求')).trim(),
      ...(row.agent_name ? { agentName: String(row.agent_name).trim() } : {}),
      ...(row.initial_access?.preset_id ? { presetId: normalizePreset(row.initial_access.preset_id) } : {}),
      allowedActions: Array.isArray(row.allowed_actions) ? row.allowed_actions.map(String) : [],
      ...(typeof row.request_expires_at_ms === 'number' ? { expiresAtMs: row.request_expires_at_ms } : {}),
    }))
    .filter(r => Boolean(r.relationshipGenerationId));
}

export async function listMusePeerActivity(
  accountId: string,
  requester: MuseDaemonRequester = defaultDaemonRequester(),
): Promise<MusePeerActivity[]> {
  const res = await requester(accountId, '/peers/activity?limit=30&include_space_requests=true', 'GET', null);
  if (res.status < 200 || res.status >= 300) return [];
  const root = unwrapPayload(res.body);
  const rows = Array.isArray(root.items)
    ? root.items
    : Array.isArray(root.activity)
      ? root.activity
      : [];
  return rows
    .filter((row: any) => row && typeof row === 'object')
    .map((row: any, idx: number): MusePeerActivity => ({
      id: String(row.activity_id || row.id || `act-${idx}`).trim(),
      kind: String(row.kind || row.type || 'exchange').trim(),
      title: String(row.title || row.summary || row.snippet || row.message || row.kind || t('互联动态')).trim(),
      ...(row.subtitle || row.detail || row.body ? { subtitle: String(row.subtitle || row.detail || row.body).trim() } : {}),
      ...(row.peer_muse_id || row.muse_id ? { peerMuseId: String(row.peer_muse_id || row.muse_id).trim() } : {}),
      ...(row.peer_name || row.display_name ? { peerName: String(row.peer_name || row.display_name).trim() } : {}),
      ...(typeof row.created_at_ms === 'number' ? { createdAtMs: row.created_at_ms } : typeof row.at_ms === 'number' ? { createdAtMs: row.at_ms } : {}),
      actions: Array.isArray(row.actions) ? row.actions.map((a: any) => (typeof a === 'string' ? a : String(a?.id || a?.action || ''))).filter(Boolean) : [],
    }));
}

export async function listMuseSharedPeerSpaces(
  accountId: string,
  requester: MuseDaemonRequester = defaultDaemonRequester(),
): Promise<MuseSharedPeerSpace[]> {
  const res = await requester(accountId, '/peer-spaces/shared-with-me', 'GET', null);
  if (res.status < 200 || res.status >= 300) return [];
  const root = unwrapPayload(res.body);
  const rows = Array.isArray(root.items) ? root.items : Array.isArray(root.spaces) ? root.spaces : [];
  return rows
    .filter((row: any) => row && typeof row === 'object')
    .map((row: any): MuseSharedPeerSpace => {
      const spaceId = String(row.space_id || row.spaceId || row.id || '').trim() || undefined;
      return {
        hostMuse: String(row.host_muse || row.hostMuse || '').trim(),
        slug: String(row.slug || spaceId || '').trim(),
        ...(spaceId ? { spaceId } : {}),
        spaceName: String(row.space_name || row.spaceName || row.title || row.slug || t('共享空间')).trim(),
        ...(typeof row.member_count === 'number' ? { memberCount: row.member_count } : {}),
        ...(typeof row.shared_at_ms === 'number' ? { sharedAtMs: row.shared_at_ms } : {}),
      };
    })
    .filter(s => Boolean(s.slug || s.spaceId));
}

export async function fetchMusePeersSnapshot(
  accountId: string,
  customGateway?: MuseModule['gatewayRequest'],
): Promise<MusePeersSnapshot> {
  const requester = defaultDaemonRequester(customGateway);
  const [statusRes, contactsRes, connectionsRes, invitesRes, requestsRes, activityRes, spacesRes] =
    await Promise.allSettled([
      getMusePeersStatus(accountId, requester),
      listMusePeerContacts(accountId, requester),
      listMusePeerConnections(accountId, requester),
      listMusePeerInvites(accountId, requester),
      listMusePeerRequests(accountId, requester),
      listMusePeerActivity(accountId, requester),
      listMuseSharedPeerSpaces(accountId, requester),
    ]);
  return {
    status: statusRes.status === 'fulfilled' ? statusRes.value : null,
    contacts: contactsRes.status === 'fulfilled' ? contactsRes.value : [],
    connections: connectionsRes.status === 'fulfilled' ? connectionsRes.value : [],
    invites: invitesRes.status === 'fulfilled' ? invitesRes.value : [],
    requests: requestsRes.status === 'fulfilled' ? requestsRes.value : [],
    activity: activityRes.status === 'fulfilled' ? activityRes.value : [],
    sharedSpaces: spacesRes.status === 'fulfilled' ? spacesRes.value : [],
  };
}

export async function createMusePeerInvite(
  accountId: string,
  opts?: {
    label?: string;
    offeredPreset?: MuseTrustPreset;
    spaceSlug?: string;
    spacePermission?: 'view' | 'use' | 'edit';
    shortLink?: boolean;
  },
  customGateway?: MuseModule['gatewayRequest'],
): Promise<MusePeerInvite> {
  const requester = defaultDaemonRequester(customGateway);
  const createRequestId = makeUuid();
  const payload: Record<string, unknown> = {
    create_request_id: createRequestId,
    offered_preset: opts?.offeredPreset || 'restricted',
    short_link: opts?.shortLink !== false,
    ...(opts?.label?.trim() ? { label: opts.label.trim().slice(0, 60) } : {}),
    ...(opts?.spaceSlug?.trim()
      ? {
          space_slug: opts.spaceSlug.trim(),
          space_permission: opts.spacePermission || 'use',
        }
      : {}),
  };
  const res = await requester(accountId, '/peers/invites', 'POST', JSON.stringify(payload));
  if (res.status < 200 || res.status >= 300) {
    throw new Error(extractErrorMsg(res.body, t('生成 Muse 互联邀请链接失败（HTTP {0}）。', { 0: String(res.status || 0) })));
  }
  const root = unwrapPayload(res.body);
  const minted = (root.minted_invitation && typeof root.minted_invitation === 'object'
    ? root.minted_invitation
    : root.invitation && typeof root.invitation === 'object'
      ? root.invitation
      : root) as Record<string, any>;
  const inviteId = String(minted.invite_id_b64 || minted.invite_id || minted.id || createRequestId).trim();
  let url = String(minted.url || minted.short_url || '').trim();
  const fragment = String(minted.fragment || extractMuseInviteFragment(url).fragment || '').trim();
  if (!url && inviteId) {
    const linkRes = await requester(accountId, `/peers/invites/${encodeURIComponent(inviteId)}/link?short_link=true`, 'GET', null);
    if (linkRes.status >= 200 && linkRes.status < 300) {
      const linkObj = unwrapPayload(linkRes.body);
      url = String(linkObj.url || linkObj.short_url || '').trim();
    }
  }
  if (!url && fragment) {
    url = `https://muse.ai/connections#${fragment}`;
  }
  return {
    inviteId,
    url,
    fragment,
    ...(opts?.label ? { label: opts.label } : {}),
    offeredPreset: normalizePreset(opts?.offeredPreset || minted.offered_preset || 'restricted'),
    ...(minted.relationship_generation_id ? { relationshipGenerationId: String(minted.relationship_generation_id) } : {}),
    ...(typeof minted.relationship_started_at_ms === 'number' ? { relationshipStartedAtMs: minted.relationship_started_at_ms } : {}),
    ...(typeof minted.expires_at_ms === 'number' ? { expiresAtMs: minted.expires_at_ms } : {}),
  };
}

export async function revokeMusePeerInvite(
  accountId: string,
  inviteId: string,
  customGateway?: MuseModule['gatewayRequest'],
): Promise<boolean> {
  const requester = defaultDaemonRequester(customGateway);
  const res = await requester(accountId, `/peers/invites/${encodeURIComponent(inviteId)}`, 'DELETE', null);
  return res.status >= 200 && res.status < 300;
}

export async function acceptMusePeerInvite(
  accountId: string,
  urlOrFragment: string,
  customGateway?: MuseModule['gatewayRequest'],
): Promise<{
  status: string;
  museId?: string;
  relationshipGenerationId?: string;
  relationshipRevision?: number;
}> {
  const requester = defaultDaemonRequester(customGateway);
  const { url, fragment } = extractMuseInviteFragment(urlOrFragment);
  if (!url && !fragment) {
    throw new Error(t('请粘贴有效的 Muse 互联邀请链接或邀请码。'));
  }

  // If a full URL was supplied, let daemon resolve/post it via `/peers/invites/open` first when fragment is empty.
  if (url && !fragment) {
    const openRes = await requester(accountId, '/peers/invites/open', 'POST', JSON.stringify({ invitation_url: url }));
    if (openRes.status < 200 || openRes.status >= 300) {
      throw new Error(extractErrorMsg(openRes.body, t('解析邀请链接失败（HTTP {0}）。', { 0: String(openRes.status || 0) })));
    }
    const openObj = unwrapPayload(openRes.body);
    const openStatus = String(openObj.status || 'posted');
    if (openStatus === 'expired' || openStatus === 'invalid') {
      throw new Error(String(openObj.reason || t('该互联邀请链接已过期或无效。')));
    }
    return {
      status: openStatus,
      ...(openObj.muse_id ? { museId: String(openObj.muse_id) } : {}),
      ...(openObj.relationship_generation_id ? { relationshipGenerationId: String(openObj.relationship_generation_id) } : {}),
    };
  }

  // When a `#fragment` is present, call `/peers/invites/accept` directly (official flow).
  const acceptRes = await requester(accountId, '/peers/invites/accept', 'POST', JSON.stringify({ fragment }));
  if (acceptRes.status >= 200 && acceptRes.status < 300) {
    const obj = unwrapPayload(acceptRes.body);
    return {
      status: String(obj.status || 'accepted'),
      ...(obj.muse_id ? { museId: String(obj.muse_id) } : {}),
      ...(obj.relationship_generation_id ? { relationshipGenerationId: String(obj.relationship_generation_id) } : {}),
      ...(typeof obj.relationship_revision === 'number' ? { relationshipRevision: obj.relationship_revision } : {}),
    };
  }
  // Fallback: try `/peers/invites/open` with the full URL if direct fragment accept returned 400/404
  if (url) {
    const openRes = await requester(accountId, '/peers/invites/open', 'POST', JSON.stringify({ invitation_url: url }));
    if (openRes.status >= 200 && openRes.status < 300) {
      const openObj = unwrapPayload(openRes.body);
      return {
        status: String(openObj.status || 'posted'),
        ...(openObj.muse_id ? { museId: String(openObj.muse_id) } : {}),
        ...(openObj.relationship_generation_id ? { relationshipGenerationId: String(openObj.relationship_generation_id) } : {}),
      };
    }
  }
  throw new Error(extractErrorMsg(acceptRes.body, t('接受互联邀请失败（HTTP {0}）。', { 0: String(acceptRes.status || 0) })));
}

export async function readMusePeerSas(
  accountId: string,
  relationshipGenerationId: string,
  customGateway?: MuseModule['gatewayRequest'],
): Promise<MusePeerSas | null> {
  const requester = defaultDaemonRequester(customGateway);
  const res = await requester(
    accountId,
    `/peers/requests/${encodeURIComponent(relationshipGenerationId)}/sas`,
    'GET',
    null,
  );
  if (res.status < 200 || res.status >= 300) return null;
  const root = unwrapPayload(res.body);
  const digits = String(root.digits || '').trim();
  const ceremonyId = String(root.ceremony_id || '').trim();
  if (!digits && !ceremonyId) return null;
  return {
    relationshipGenerationId: String(root.relationship_generation_id || relationshipGenerationId),
    ...(typeof root.relationship_revision === 'number' ? { relationshipRevision: root.relationship_revision } : {}),
    ceremonyId,
    digits,
    words: Array.isArray(root.words) ? root.words.map(String) : [],
  };
}

export async function confirmMusePeerRequest(
  accountId: string,
  relationshipGenerationId: string,
  sasCeremonyId?: string,
  customGateway?: MuseModule['gatewayRequest'],
): Promise<{ status: string }> {
  const requester = defaultDaemonRequester(customGateway);
  const encoded = encodeURIComponent(relationshipGenerationId);
  if (sasCeremonyId) {
    const res = await requester(
      accountId,
      `/peers/requests/${encoded}/sas/confirm`,
      'POST',
      JSON.stringify({
        relationship_generation_id: relationshipGenerationId,
        ceremony_id: sasCeremonyId,
        confirm_request_id: makeUuid(),
      }),
    );
    if (res.status >= 200 && res.status < 300) {
      const obj = unwrapPayload(res.body);
      return { status: String(obj.status || obj.state || 'confirmed_local') };
    }
    throw new Error(extractErrorMsg(res.body, t('确认安全码失败（HTTP {0}）。', { 0: String(res.status || 0) })));
  }
  const res = await requester(accountId, `/peers/requests/${encoded}/confirm`, 'POST', '{}');
  if (res.status >= 200 && res.status < 300) {
    const obj = unwrapPayload(res.body);
    return { status: String(obj.state || obj.status || 'confirmed_local') };
  }
  throw new Error(extractErrorMsg(res.body, t('确认互联请求失败（HTTP {0}）。', { 0: String(res.status || 0) })));
}

export async function updateMusePeerTrustPreset(
  accountId: string,
  museId: string,
  trustPreset: MuseTrustPreset,
  customGateway?: MuseModule['gatewayRequest'],
): Promise<boolean> {
  const requester = defaultDaemonRequester(customGateway);
  const res = await requester(
    accountId,
    `/peers/${encodeURIComponent(museId)}`,
    'PATCH',
    JSON.stringify({ muse_id: museId, trust_preset: trustPreset }),
  );
  if (res.status < 200 || res.status >= 300) {
    throw new Error(extractErrorMsg(res.body, t('更新共享权限失败（HTTP {0}）。', { 0: String(res.status || 0) })));
  }
  return true;
}

export async function disconnectMusePeer(
  accountId: string,
  contact: Pick<
    MusePeerContact,
    'museId' | 'relationshipGenerationId' | 'relationshipRevision' | 'relationshipStartedAtMs' | 'requestExpiresAtMs'
  >,
  customGateway?: MuseModule['gatewayRequest'],
): Promise<boolean> {
  const requester = defaultDaemonRequester(customGateway);
  const params = new URLSearchParams();
  if (contact.relationshipGenerationId) params.set('relationship_generation_id', contact.relationshipGenerationId);
  if (typeof contact.relationshipRevision === 'number') params.set('relationship_revision', String(contact.relationshipRevision));
  if (typeof contact.relationshipStartedAtMs === 'number') params.set('relationship_started_at_ms', String(contact.relationshipStartedAtMs));
  if (typeof contact.requestExpiresAtMs === 'number') params.set('request_expires_at_ms', String(contact.requestExpiresAtMs));
  const qs = params.toString();
  const path = `/peers/${encodeURIComponent(contact.museId)}${qs ? `?${qs}` : ''}`;
  const res = await requester(accountId, path, 'DELETE', null);
  if (res.status < 200 || res.status >= 300) {
    throw new Error(extractErrorMsg(res.body, t('断开 Muse 互联失败（HTTP {0}）。', { 0: String(res.status || 0) })));
  }
  return true;
}

export async function dismissMusePeerActivity(
  accountId: string,
  activityId: string,
  action: 'dismiss' | 'ignore' = 'dismiss',
  customGateway?: MuseModule['gatewayRequest'],
): Promise<boolean> {
  const requester = defaultDaemonRequester(customGateway);
  const res = await requester(
    accountId,
    `/peers/activity/${encodeURIComponent(activityId)}/${action}`,
    'POST',
    '{}',
  );
  return res.status >= 200 && res.status < 300;
}

/**
 * 1-tap automated cloud pairing between two Muse accounts already signed in on this iPhone:
 * 1. Checks if already `verified`
 * 2. Mints an invite on Account A (`POST /peers/invites`)
 * 3. Accepts `#fragment` on Account B (`POST /peers/invites/accept`)
 * 4. Reads 8-digit SAS safety codes on both sides, verifies exact match, and confirms both!
 */
export async function pairTwoLocalMuseAccounts(
  accountA: string,
  accountB: string,
  opts?: {
    labelA?: string;
    preset?: MuseTrustPreset;
    gatewayRequest?: MuseModule['gatewayRequest'];
    sasPollAttempts?: number;
    sasPollDelayMs?: number;
  },
): Promise<MusePairLocalResult> {
  const cleanA = String(accountA || '').trim();
  const cleanB = String(accountB || '').trim();
  if (!cleanA || !cleanB || cleanA === cleanB) {
    throw new Error(t('请选择两个不同的 Muse 账号进行互联。'));
  }
  const gw = opts?.gatewayRequest;
  const requester = defaultDaemonRequester(gw);

  // Best-effort wake both VMs in parallel (skip in unit tests with custom gateway)
  if (!gw) {
    await Promise.allSettled([wakeMuseVm(cleanA), wakeMuseVm(cleanB)]);
  }

  const [statusA, statusB, contactsA] = await Promise.all([
    getMusePeersStatus(cleanA, requester),
    getMusePeersStatus(cleanB, requester),
    listMusePeerContacts(cleanA, requester),
  ]);

  const museIdA = statusA?.museId || '';
  const museIdB = statusB?.museId || '';

  if (museIdB && contactsA.some(c => c.museId === museIdB && c.status === 'verified')) {
    return { status: 'already_paired', museIdA, museIdB };
  }

  // Pick highest supported preset (default trusted/collaborator/restricted based on daemon catalog)
  const allowedPresets = statusA?.invitePresets?.length ? statusA.invitePresets : ['restricted', 'trusted'] as MuseTrustPreset[];
  const presetRank: Record<MuseTrustPreset, number> = { restricted: 0, collaborator: 1, trusted: 2 };
  const requestedPreset = opts?.preset || 'trusted';
  const desiredPreset: MuseTrustPreset = [...allowedPresets]
    .sort((a, b) => presetRank[b] - presetRank[a])
    .find(candidate => presetRank[candidate] <= presetRank[requestedPreset]) || 'restricted';

  let invite: MusePeerInvite;
  try {
    invite = await createMusePeerInvite(cleanA, {
      offeredPreset: desiredPreset,
      label: opts?.labelA,
      shortLink: true,
    }, gw);
  } catch {
    // Fallback to default restricted preset if daemon rejects elevated initial preset
    invite = await createMusePeerInvite(cleanA, {
      offeredPreset: 'restricted',
      label: opts?.labelA,
      shortLink: true,
    }, gw);
  }

  const tokenForB = invite.fragment || invite.url;
  if (!tokenForB) {
    throw new Error(t('未能获取有效互联邀请凭证，请稍后重试。'));
  }

  const accepted = await acceptMusePeerInvite(cleanB, tokenForB, gw);
  if (accepted.status === 'already_paired') {
    return { status: 'already_paired', museIdA, museIdB, inviteUrl: invite.url };
  }

  const genIdA = invite.relationshipGenerationId || accepted.relationshipGenerationId || '';
  const genIdB = accepted.relationshipGenerationId || invite.relationshipGenerationId || '';

  if (!genIdA || !genIdB) {
    return {
      status: 'pending_sas',
      museIdA,
      museIdB,
      inviteUrl: invite.url,
      detail: t('已发起互联请求，请在双方互联页完成安全码确认。'),
    };
  }

  // Poll briefly for SAS ceremony readiness on both CVM daemons
  const maxAttempts = opts?.sasPollAttempts ?? 6;
  const pollDelayMs = opts?.sasPollDelayMs ?? 1200;
  let sasA: MusePeerSas | null = null;
  let sasB: MusePeerSas | null = null;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const [rA, rB] = await Promise.all([
      readMusePeerSas(cleanA, genIdA, gw),
      readMusePeerSas(cleanB, genIdB, gw),
    ]);
    if (rA) sasA = rA;
    if (rB) sasB = rB;
    if (sasA?.ceremonyId && sasB?.ceremonyId) break;
    if (attempt < maxAttempts - 1) {
      await new Promise(resolve => setTimeout(resolve, pollDelayMs));
    }
  }

  if (sasA?.ceremonyId && sasB?.ceremonyId) {
    // Cryptographic safety check: only auto-confirm if both CVM daemons derived the exact same SAS code
    const normA = sasA.digits.replace(/\s+/g, '');
    const normB = sasB.digits.replace(/\s+/g, '');
    if (normA && normB && normA !== normB) {
      throw new Error(t('双方安全校验码不一致，已中止自动确认以保护账号安全。'));
    }
    await Promise.all([
      confirmMusePeerRequest(cleanA, genIdA, sasA.ceremonyId, gw),
      confirmMusePeerRequest(cleanB, genIdB, sasB.ceremonyId, gw),
    ]);
    return {
      status: 'paired',
      museIdA,
      museIdB,
      digits: sasA.digits,
      words: sasA.words,
      inviteUrl: invite.url,
    };
  }

  // Fallback for non-SAS request confirmation flow
  const [confA, confB] = await Promise.allSettled([
    confirmMusePeerRequest(cleanA, genIdA, undefined, gw),
    confirmMusePeerRequest(cleanB, genIdB, undefined, gw),
  ]);
  if (confA.status === 'fulfilled' && confB.status === 'fulfilled') {
    return { status: 'paired', museIdA, museIdB, inviteUrl: invite.url };
  }

  return {
    status: 'pending_sas',
    museIdA,
    museIdB,
    inviteUrl: invite.url,
    detail: t('配对请求已送达双方云端主机，等待安全码同步完成。'),
  };
}

export type MuseGroupInterconnectProgress = {
  completed: number;
  total: number;
  currentLabel: string;
  status: 'running' | 'paired' | 'already_paired' | 'pending_sas' | 'failed' | 'done';
};

export type MuseGroupInterconnectSummary = {
  totalPairs: number;
  paired: number;
  alreadyPaired: number;
  pending: number;
  errors: string[];
  pairedCount: number;
  alreadyCount: number;
  pendingSasCount: number;
  failedCount: number;
};

export async function interconnectMuseGroupAccounts(
  accounts: Array<{ accountId: string; name: string }>,
  opts?: {
    preset?: MuseTrustPreset;
    gatewayRequest?: MuseModule['gatewayRequest'];
    onProgress?: (progress: MuseGroupInterconnectProgress) => void;
    concurrency?: number;
  },
): Promise<MuseGroupInterconnectSummary> {
  const unique: Array<{ accountId: string; name: string }> = [];
  const seen = new Set<string>();
  for (const acc of accounts) {
    const id = String(acc.accountId || '').trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    unique.push({ accountId: id, name: acc.name || id });
  }
  const pairs: Array<{ a: { accountId: string; name: string }; b: { accountId: string; name: string }; label: string }> = [];
  for (let i = 0; i < unique.length; i += 1) {
    for (let j = i + 1; j < unique.length; j += 1) {
      pairs.push({ a: unique[i], b: unique[j], label: `${unique[i].name} ↔ ${unique[j].name}` });
    }
  }
  const totalPairs = pairs.length;
  let paired = 0;
  let alreadyPaired = 0;
  let pending = 0;
  const errors: string[] = [];
  let completed = 0;
  let cursor = 0;
  const concurrency = Math.max(1, Math.min(2, Math.floor(opts?.concurrency ?? 2) || 2));
  const emitProgress = (status: MuseGroupInterconnectProgress['status'], currentLabel: string) => {
    opts?.onProgress?.({ completed, total: totalPairs, currentLabel, status });
  };

  async function worker() {
    while (cursor < pairs.length) {
      const item = pairs[cursor];
      cursor += 1;
      const { a, b, label } = item;
      emitProgress('running', label);
      let status: MuseGroupInterconnectProgress['status'];
      try {
        const res = await pairTwoLocalMuseAccounts(a.accountId, b.accountId, {
          labelA: b.name,
          preset: opts?.preset || 'trusted',
          gatewayRequest: opts?.gatewayRequest,
        });
        if (res.status === 'already_paired') { alreadyPaired += 1; status = 'already_paired'; }
        else if (res.status === 'paired') { paired += 1; status = 'paired'; }
        else { pending += 1; status = 'pending_sas'; }
      } catch (err) {
        errors.push(`${label}: ${err instanceof Error ? err.message : t('互联失败')}`);
        status = 'failed';
      }
      completed += 1;
      emitProgress(status, label);
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, pairs.length) }, () => worker()));
  emitProgress('done', '');
  return {
    totalPairs,
    paired,
    alreadyPaired,
    pending,
    errors,
    pairedCount: paired,
    alreadyCount: alreadyPaired,
    pendingSasCount: pending,
    failedCount: errors.length,
  };
}
