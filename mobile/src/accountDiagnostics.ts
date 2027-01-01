import { cueNative, fetchCueCredits, type CueCreditsInfo } from './cueNative';
import { t } from './i18n';
import { museJson, museNative, type MuseNativeDiagnosisPayload } from './museNative';
import { classifyAuthCheckResponse } from './nativeLogin';
import { parseMuseQuota } from './museQuota';

export type AccountHealthStatus = 'healthy' | 'degraded' | 'auth_expired' | 'vm_sleeping' | 'network_error';

export type AccountHealthReport = {
  provider: 'muse' | 'cue';
  accountId: string;
  status: AccountHealthStatus;
  checkedAt: number;
  cookieStatus: string;
  authLatencyMs?: number;
  vmStatus?: string;
  vmId?: string;
  gatewayOk?: boolean;
  gatewayLatencyMs?: number;
  isWarm?: boolean;
  quotaLabel?: string;
  summary: string;
  advice?: string;
  detail?: string;
};

type MuseDiagnosisDeps = {
  diagnoseAccount?: (accountId: string) => Promise<MuseNativeDiagnosisPayload>;
  request?: (accountId: string, path: string, method: string, body?: string | null) => Promise<{ status: number; body: string }>;
  gatewayRequest?: (accountId: string, path: string, method: string, body?: string | null) => Promise<{ status: number; body: string }>;
  quotaAction?: (accountId: string) => Promise<{ status: number; body: string }>;
};

type CueDiagnosisDeps = {
  request?: (accountId: string, path: string, method: string, body?: string | null) => Promise<{ status: number; body: string }>;
  fetchCredits?: (accountId: string) => Promise<CueCreditsInfo | null>;
};

function normalizeVmStatusLabel(raw?: string): string {
  const vm = String(raw || '').trim().toLowerCase();
  if (!vm || vm === 'unknown') return t('未知');
  if (vm === 'ready' || vm === 'running' || vm === 'live') return t('运行中');
  if (vm === 'waking' || vm === 'starting') return t('唤醒中');
  if (vm === 'sleeping' || vm === 'none' || vm === 'unavailable') return t('休眠中');
  return vm;
}

export async function diagnoseMuseAccount(
  accountId: string,
  deps: MuseDiagnosisDeps = {},
): Promise<AccountHealthReport> {
  const cleanId = accountId.trim();
  const checkedAt = Date.now();
  let nativePayload: MuseNativeDiagnosisPayload | null = null;
  const runDiagnose = deps.diagnoseAccount || (typeof museNative.diagnoseAccount === 'function' ? museNative.diagnoseAccount : undefined);

  if (runDiagnose && !deps.request && !deps.gatewayRequest) {
    try {
      nativePayload = await runDiagnose(cleanId);
    } catch {
      nativePayload = null;
    }
  }

  if (!nativePayload || (nativePayload.cookieStatus === 'unknown' && (deps.request || deps.gatewayRequest))) {
    const reqFn = deps.request || museNative.request;
    const gwFn = deps.gatewayRequest || museNative.gatewayRequest;
    const authStart = Date.now();
    try {
      const authRes = await reqFn(cleanId, '/api/auth/check', 'POST', '{}');
      const authLatencyMs = Math.max(1, Date.now() - authStart);
      const authState = classifyAuthCheckResponse(authRes.status, authRes.body);
      if (authState === 'blocked_or_waf') {
        nativePayload = {
          ok: false,
          overallStatus: 'network_error',
          cookieStatus: 'blocked',
          authHttpStatus: authRes.status,
          authLatencyMs,
          vmStatus: 'unknown',
          gatewayOk: false,
          isWarm: false,
          errorMessage: t('当前代理节点被拦截或受限（HTTP 403），已保留登录 Cookie，请切换节点后重试。'),
        };
      } else if (authState === 'expired') {
        nativePayload = {
          ok: false,
          overallStatus: 'auth_expired',
          cookieStatus: 'expired',
          authHttpStatus: authRes.status,
          authLatencyMs,
          vmStatus: 'unknown',
          gatewayOk: false,
          isWarm: false,
          errorMessage: t('Muse 登录态已失效，请重新登录或导入新 Cookie。'),
        };
      } else if (authState === 'transient') {
        nativePayload = {
          ok: false,
          overallStatus: 'network_error',
          cookieStatus: 'error',
          authHttpStatus: authRes.status,
          authLatencyMs,
          vmStatus: 'unknown',
          gatewayOk: false,
          isWarm: false,
          errorMessage: `HTTP ${authRes.status}`,
        };
      } else {
        let vmStatus = 'unknown';
        try {
          const sessRes = await reqFn(cleanId, '/api/session?vm_state=live', 'GET', null);
          if (sessRes.status >= 200 && sessRes.status < 300) {
            const sessObj = museJson(sessRes.body);
            const rawVm = String(
              sessObj.vmSession?.status
              || sessObj.vm_session?.status
              || sessObj.session?.status
              || sessObj.status
              || '',
            ).trim().toLowerCase();
            if (rawVm) vmStatus = rawVm;
          }
        } catch {}
        const gwStart = Date.now();
        let gatewayOk = false;
        let gatewayLatencyMs = 0;
        let errorMessage: string | undefined;
        try {
          const pingRes = await gwFn(cleanId, '/api/ping', 'POST', '{"presence":"visible"}');
          gatewayLatencyMs = Math.max(1, Date.now() - gwStart);
          gatewayOk = pingRes.status >= 200 && pingRes.status < 300;
          if (!gatewayOk) errorMessage = `HTTP ${pingRes.status}`;
        } catch (err) {
          gatewayLatencyMs = Math.max(1, Date.now() - gwStart);
          errorMessage = err instanceof Error ? err.message : String(err);
        }
        const overallStatus: AccountHealthStatus = gatewayOk
          ? 'healthy'
          : (vmStatus === 'waking' || vmStatus === 'none' || vmStatus === 'unavailable' || vmStatus === 'sleeping')
            ? 'vm_sleeping'
            : 'degraded';
        nativePayload = {
          ok: gatewayOk,
          overallStatus,
          cookieStatus: 'valid',
          authHttpStatus: authRes.status,
          authLatencyMs,
          vmStatus,
          gatewayOk,
          gatewayLatencyMs,
          isWarm: gatewayOk,
          ...(errorMessage ? { errorMessage } : {}),
        };
      }
    } catch (err) {
      nativePayload = {
        ok: false,
        overallStatus: 'network_error',
        cookieStatus: 'network_error',
        authLatencyMs: Math.max(1, Date.now() - authStart),
        vmStatus: 'unknown',
        gatewayOk: false,
        isWarm: false,
        errorMessage: err instanceof Error ? err.message : String(err),
      };
    }
  }

  let quotaLabel: string | undefined;
  if (nativePayload.overallStatus !== 'auth_expired' && nativePayload.overallStatus !== 'network_error') {
    try {
      const quotaFn = deps.quotaAction || museNative.quotaAction;
      if (typeof quotaFn === 'function') {
        const quotaRes = await quotaFn(cleanId);
        const quota = quotaRes && quotaRes.status >= 200 && quotaRes.status < 300 ? parseMuseQuota(quotaRes.body || '') : null;
        if (quota) {
          quotaLabel = String(quota.valueLabel || quota.usageRowValueLabel || (typeof quota.remainingPercent === 'number' ? `${quota.remainingPercent}%` : '')).trim() || undefined;
        }
      }
    } catch {}
  }

  const status = nativePayload.overallStatus || 'degraded';
  const vmLabel = normalizeVmStatusLabel(nativePayload.vmStatus);
  const latencyText = typeof nativePayload.gatewayLatencyMs === 'number' && nativePayload.gatewayLatencyMs > 0
    ? `${nativePayload.gatewayLatencyMs}ms`
    : typeof nativePayload.authLatencyMs === 'number' && nativePayload.authLatencyMs > 0
      ? `${nativePayload.authLatencyMs}ms`
      : '';

  if (status === 'healthy') {
    return {
      provider: 'muse',
      accountId: cleanId,
      status,
      checkedAt,
      cookieStatus: nativePayload.cookieStatus,
      authLatencyMs: nativePayload.authLatencyMs,
      vmStatus: nativePayload.vmStatus,
      vmId: nativePayload.vmId,
      gatewayOk: nativePayload.gatewayOk,
      gatewayLatencyMs: nativePayload.gatewayLatencyMs,
      isWarm: nativePayload.isWarm,
      ...(quotaLabel ? { quotaLabel } : {}),
      summary: t('连接健康 · 网关 {0} · VM {1}', { '0': latencyText || 'OK', '1': vmLabel }),
      detail: nativePayload.isWarm ? t('活跃保活中') : t('已休眠待命'),
    };
  }
  if (status === 'auth_expired') {
    return {
      provider: 'muse',
      accountId: cleanId,
      status,
      checkedAt,
      cookieStatus: nativePayload.cookieStatus,
      authLatencyMs: nativePayload.authLatencyMs,
      summary: t('Cookie 已失效或过期'),
      advice: t('请点击“重新登录”或“导入 Cookie”更新会话凭据。'),
      detail: nativePayload.errorMessage,
    };
  }
  if (status === 'vm_sleeping') {
    return {
      provider: 'muse',
      accountId: cleanId,
      status,
      checkedAt,
      cookieStatus: nativePayload.cookieStatus,
      authLatencyMs: nativePayload.authLatencyMs,
      vmStatus: nativePayload.vmStatus,
      vmId: nativePayload.vmId,
      gatewayOk: false,
      gatewayLatencyMs: nativePayload.gatewayLatencyMs,
      isWarm: nativePayload.isWarm,
      ...(quotaLabel ? { quotaLabel } : {}),
      summary: t('Cookie 正常 · 云端 VM 休眠中'),
      advice: t('发送消息或点击打开对话时会自动唤醒，通常需 3-8 秒。'),
      detail: nativePayload.errorMessage,
    };
  }
  if (status === 'network_error') {
    if (nativePayload.cookieStatus === 'blocked') {
      return {
        provider: 'muse',
        accountId: cleanId,
        status,
        checkedAt,
        cookieStatus: nativePayload.cookieStatus,
        authLatencyMs: nativePayload.authLatencyMs,
        summary: t('代理节点或网络被拦截（HTTP 403）'),
        advice: t('Cookie 仍已保留，请切换代理节点后重新诊断。'),
        detail: nativePayload.errorMessage,
      };
    }
    return {
      provider: 'muse',
      accountId: cleanId,
      status,
      checkedAt,
      cookieStatus: nativePayload.cookieStatus,
      authLatencyMs: nativePayload.authLatencyMs,
      summary: t('无法连接到 Muse 服务器'),
      advice: t('请检查手机网络、Quantumult X 分流或本页的“独立网络代理”。'),
      detail: nativePayload.errorMessage,
    };
  }
  return {
    provider: 'muse',
    accountId: cleanId,
    status: 'degraded',
    checkedAt,
    cookieStatus: nativePayload.cookieStatus,
    authLatencyMs: nativePayload.authLatencyMs,
    vmStatus: nativePayload.vmStatus,
    vmId: nativePayload.vmId,
    gatewayOk: nativePayload.gatewayOk,
    gatewayLatencyMs: nativePayload.gatewayLatencyMs,
    isWarm: nativePayload.isWarm,
    ...(quotaLabel ? { quotaLabel } : {}),
    summary: t('Cookie 正常，但网关响应异常'),
    advice: t('可尝试切换代理节点，或调小同 IP 并发连接上限后重试。'),
    detail: nativePayload.errorMessage,
  };
}

export async function diagnoseCueAccount(
  accountId: string,
  deps: CueDiagnosisDeps = {},
): Promise<AccountHealthReport> {
  const cleanId = accountId.trim();
  const checkedAt = Date.now();
  const reqFn = deps.request || cueNative.request;
  const startedAt = Date.now();
  try {
    const res = await reqFn(cleanId, '/user.v1.SubscriptionService/GetAgentsAvailableCredits', 'POST', '{}');
    const latencyMs = Math.max(1, Date.now() - startedAt);
    const cueAuthState = classifyAuthCheckResponse(res.status, res.body);
    if (cueAuthState === 'blocked_or_waf') {
      return {
        provider: 'cue',
        accountId: cleanId,
        status: 'network_error',
        checkedAt,
        cookieStatus: 'blocked',
        authLatencyMs: latencyMs,
        summary: t('代理节点或网络被拦截（HTTP 403）'),
        advice: t('已保留现有凭据，请切换代理节点后重试。'),
      };
    }
    if (cueAuthState === 'expired') {
      return {
        provider: 'cue',
        accountId: cleanId,
        status: 'auth_expired',
        checkedAt,
        cookieStatus: 'expired',
        authLatencyMs: latencyMs,
        summary: t('Cue 会话凭据已失效（HTTP {0}）', { '0': String(res.status) }),
        advice: t('请重新登录 Cue 或导入新的会话 Cookie。'),
      };
    }
    if (res.status < 200 || res.status >= 300) {
      return {
        provider: 'cue',
        accountId: cleanId,
        status: 'degraded',
        checkedAt,
        cookieStatus: 'error',
        authLatencyMs: latencyMs,
        summary: t('Cue 服务响应异常（HTTP {0}）', { '0': String(res.status) }),
        advice: t('请稍后重试或检查代理节点状态。'),
      };
    }
    let credits: CueCreditsInfo | null = null;
    if (deps.fetchCredits) {
      credits = await deps.fetchCredits(cleanId).catch(() => null);
    } else {
      try {
        const parsed = JSON.parse(res.body) as Record<string, any>;
        const limitCredits = Number(parsed.limitCredits ?? parsed.limit_credits ?? 0);
        const usedCredits = Number(parsed.usedCredits ?? parsed.used_credits ?? 0);
        const remainingCredits = Number(parsed.remainingCredits ?? parsed.remaining_credits ?? Math.max(0, limitCredits - usedCredits));
        if (Number.isFinite(remainingCredits)) {
          credits = {
            limitCredits: Number.isFinite(limitCredits) ? limitCredits : 0,
            usedCredits: Number.isFinite(usedCredits) ? usedCredits : 0,
            remainingCredits,
            canStartUsage: parsed.canStartUsage !== false && parsed.can_start_usage !== false,
          };
        }
      } catch {
        credits = await fetchCueCredits(cleanId, reqFn).catch(() => null);
      }
    }
    const quotaLabel = credits ? `${credits.remainingCredits}` : undefined;
    return {
      provider: 'cue',
      accountId: cleanId,
      status: 'healthy',
      checkedAt,
      cookieStatus: 'valid',
      authLatencyMs: latencyMs,
      ...(quotaLabel ? { quotaLabel } : {}),
      summary: t('连接健康 · 响应 {0}ms', { '0': String(latencyMs) }),
      ...(quotaLabel ? { detail: t('剩余积分：{0}', { '0': quotaLabel }) } : {}),
    };
  } catch (err) {
    const latencyMs = Math.max(1, Date.now() - startedAt);
    const msg = err instanceof Error ? err.message : String(err);
    const expired = /\b401\b|sign in|session.*not found|expired/i.test(msg);
    return {
      provider: 'cue',
      accountId: cleanId,
      status: expired ? 'auth_expired' : 'network_error',
      checkedAt,
      cookieStatus: expired ? 'expired' : 'network_error',
      authLatencyMs: latencyMs,
      summary: expired ? t('Cue 会话凭据已失效') : t('无法连接到 Cue 服务器'),
      advice: expired
        ? t('请重新登录 Cue 或导入新的会话 Cookie。')
        : t('请检查手机网络或本页的“独立网络代理”配置。'),
      detail: msg,
    };
  }
}
