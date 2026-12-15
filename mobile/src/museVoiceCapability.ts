export const MUSE_VOICE_METACONFIG_FLAG = '572a7c97';

export type MuseVoiceCapabilityResult = {
  voiceCallEnabled?: boolean;
  vmType?: string;
};

export type MuseRequestFn = (
  accountId: string,
  path: string,
  method: string,
  body?: string | null,
) => Promise<{ status: number; body: string }>;

function extractJsonObjectAt(source: string, openBraceIdx: number): string | null {
  if (openBraceIdx < 0 || source[openBraceIdx] !== '{') return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = openBraceIdx; i < source.length; i += 1) {
    const ch = source[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return source.slice(openBraceIdx, i + 1);
      }
    }
  }
  return null;
}

export function parseMuseVoiceMetaConfig(html: string): { voiceFlag?: boolean; hasFlags: boolean } {
  const raw = String(html || '');
  if (!raw) return { hasFlags: false };

  // Next.js RSC streams MetaConfig either unescaped or JSON-escaped inside self.__next_f.push([1,"..."]).
  const normalized = raw.includes('\\"values\\"')
    ? raw.replace(/\\"/g, '"').replace(/\\\\/g, '\\')
    : raw;

  let hasFlags = false;
  const valuesTokenRe = /"values"\s*:\s*\{/g;
  let match: RegExpExecArray | null;
  while ((match = valuesTokenRe.exec(normalized)) !== null) {
    const braceStart = match.index + match[0].length - 1;
    const objSlice = extractJsonObjectAt(normalized, braceStart);
    if (!objSlice) continue;
    try {
      const parsed = JSON.parse(objSlice) as Record<string, unknown>;
      const keys = Object.keys(parsed);
      if (keys.length > 0) hasFlags = true;
      if (typeof parsed[MUSE_VOICE_METACONFIG_FLAG] === 'boolean') {
        return { voiceFlag: parsed[MUSE_VOICE_METACONFIG_FLAG] as boolean, hasFlags: true };
      }
    } catch {
      // Ignore malformed/non-MetaConfig objects and keep scanning.
    }
  }

  const directFlagMatch = normalized.match(/"572a7c97"\s*:\s*(true|false)/);
  if (directFlagMatch) {
    return { voiceFlag: directFlagMatch[1] === 'true', hasFlags: true };
  }

  const propMatch = normalized.match(/"voiceCallEnabled"\s*:\s*(true|false)/);
  if (propMatch) {
    return { voiceFlag: propMatch[1] === 'true', hasFlags: true };
  }

  return { hasFlags };
}

export function parseMuseVmTypeFromSession(body: string): string | undefined {
  const raw = String(body || '').trim();
  if (!raw) return undefined;
  let obj: Record<string, any>;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined;
    obj = parsed as Record<string, any>;
  } catch {
    return undefined;
  }

  const vms = Array.isArray(obj.vms) ? (obj.vms as Array<Record<string, any>>) : [];
  const preferredVm = vms.find(vm => vm && vm.is_preferred === true) || vms[0];
  const candidates = [
    obj.vm_type,
    obj.vmType,
    obj.cvm_eligibility?.defaultVm?.vmType,
    obj.cvm_eligibility?.defaultVm?.vm_type,
    preferredVm?.vm_type,
    preferredVm?.vmType,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim()) {
      return candidate.trim().toLowerCase();
    }
  }
  return undefined;
}

export function resolveMuseVoiceCapability(input: {
  html?: string;
  sessionBody?: string;
}): MuseVoiceCapabilityResult {
  const vmType = input.sessionBody ? parseMuseVmTypeFromSession(input.sessionBody) : undefined;
  if (vmType === 'hatch_cvm' || vmType === 'confidential') {
    return { voiceCallEnabled: false, vmType };
  }

  const meta = input.html ? parseMuseVoiceMetaConfig(input.html) : { hasFlags: false };
  if (meta.voiceFlag === false) {
    return { voiceCallEnabled: false, ...(vmType ? { vmType } : {}) };
  }
  if (meta.voiceFlag === true) {
    return { voiceCallEnabled: true, ...(vmType ? { vmType } : {}) };
  }
  return { ...(vmType ? { vmType } : {}) };
}

export async function probeMuseVoiceCallCapability(
  accountId: string,
  requestFn?: MuseRequestFn,
): Promise<MuseVoiceCapabilityResult> {
  const cleanId = String(accountId || '').trim();
  if (!cleanId) return {};

  const req = requestFn || (await import('./museNative')).museNative.request;
  if (typeof req !== 'function') return {};

  const [sessionRes, homeRes] = await Promise.all([
    req(cleanId, '/api/session?vm_state=live', 'GET', null).catch(() => ({ status: 0, body: '' })),
    req(cleanId, '/', 'GET', null).catch(() => ({ status: 0, body: '' })),
  ]);

  const sessionBody = sessionRes && sessionRes.status >= 200 && sessionRes.status < 300
    ? String(sessionRes.body || '')
    : undefined;
  const html = homeRes && homeRes.status >= 200 && homeRes.status < 300
    ? String(homeRes.body || '')
    : undefined;

  return resolveMuseVoiceCapability({ html, sessionBody });
}
