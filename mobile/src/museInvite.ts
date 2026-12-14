import { museNative } from './museNative';

export type MuseInviteInfo = {
  inviteState?: string;
  code?: string;
  inviteLink?: string;
  maxUses?: number;
  useCount?: number;
  usesRemaining?: number;
  shareText?: string;
  storyShareText?: string;
  canShareToStory?: boolean;
  hasRedeemedInviteCode?: boolean;
  title?: string;
  subtitle?: string;
  reward?: { title?: string; body?: string };
};

function optText(obj: Record<string, unknown>, key: string): string | undefined {
  const val = obj[key];
  if (typeof val !== 'string') return undefined;
  const trimmed = val.trim();
  return trimmed ? trimmed : undefined;
}

function optInt(obj: Record<string, unknown>, key: string): number | undefined {
  const val = obj[key];
  if (typeof val !== 'number' || !Number.isFinite(val)) return undefined;
  return Math.trunc(val);
}

/** Normalize Muse's `/api/hatch/invite` JSON payload into stable UI fields. */
export function parseMuseInvite(raw: unknown): MuseInviteInfo {
  let obj: unknown = raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) throw new Error('Muse 邀请接口返回为空');
    try {
      obj = JSON.parse(trimmed);
    } catch {
      throw new Error('Muse 邀请接口返回格式异常');
    }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    throw new Error('Muse 邀请接口返回格式异常');
  }
  const rec = obj as Record<string, unknown>;
  const maxUses = optInt(rec, 'max_uses') ?? optInt(rec, 'maxUses');
  const useCount = optInt(rec, 'use_count') ?? optInt(rec, 'useCount');
  let usesRemaining = optInt(rec, 'uses_remaining') ?? optInt(rec, 'usesRemaining');
  if (usesRemaining === undefined && maxUses !== undefined && useCount !== undefined) {
    usesRemaining = Math.max(0, maxUses - useCount);
  }
  const rawReward = rec.reward && typeof rec.reward === 'object' ? (rec.reward as Record<string, unknown>) : null;
  const rewardTitle = rawReward ? optText(rawReward, 'title') : undefined;
  const rewardBody = rawReward ? optText(rawReward, 'body') : undefined;
  return {
    inviteState: optText(rec, 'invite_state') ?? optText(rec, 'inviteState'),
    code: optText(rec, 'code'),
    inviteLink: optText(rec, 'invite_link') ?? optText(rec, 'inviteLink'),
    maxUses,
    useCount,
    usesRemaining,
    shareText: optText(rec, 'share_text') ?? optText(rec, 'shareText'),
    storyShareText: optText(rec, 'story_share_text') ?? optText(rec, 'storyShareText'),
    canShareToStory: Boolean(rec.can_share_to_story ?? rec.canShareToStory),
    hasRedeemedInviteCode: Boolean(rec.has_redeemed_invite_code ?? rec.hasRedeemedInviteCode),
    title: optText(rec, 'title'),
    subtitle: optText(rec, 'subtitle'),
    ...(rewardTitle || rewardBody ? { reward: { ...(rewardTitle ? { title: rewardTitle } : {}), ...(rewardBody ? { body: rewardBody } : {}) } } : {}),
  };
}

/** Read or generate one Muse account's native invite code & quota. */
export async function fetchMuseInvite(
  accountId: string,
  generate = false,
  actionFn = museNative.inviteAction,
): Promise<MuseInviteInfo> {
  const cleanId = String(accountId || '').trim();
  if (!cleanId) throw new Error('缺少 Muse 账号标识');
  if (typeof actionFn !== 'function') {
    throw new Error('当前环境暂不支持读取 Muse 邀请码');
  }
  const res = await actionFn(cleanId, generate);
  if (res.status === 401 || res.status === 403) {
    throw new Error('Muse 登录已失效，请重新授权');
  }
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`Muse 邀请接口返回 HTTP ${res.status || 0}`);
  }
  return parseMuseInvite(res.body);
}
