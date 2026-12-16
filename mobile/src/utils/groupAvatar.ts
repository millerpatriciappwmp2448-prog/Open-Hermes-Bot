import type { BloubShape } from '../bloubFrames';
import type { Bot, Thread } from '../data';
import type { NativeBinding, NativeProvider } from '../nativeAgents';

export type GroupAvatarMember = {
  shape?: BloubShape;
  color?: string;
  provider?: NativeProvider;
  accountId?: string;
  avatarStyle?: 'bloub' | 'brand' | 'muse-live';
};

export function resolveLiveNativeMemberBot(
  member: NativeBinding,
  bots: Bot[],
  botById?: (id: string) => Bot | undefined,
): Bot | undefined {
  const byId = botById?.(member.id);
  if (byId) return byId;
  return bots.find(
    b =>
      b.id === member.id ||
      (b.nativeBinding &&
        member.accountId &&
        b.nativeBinding.provider === member.provider &&
        b.nativeBinding.accountId === member.accountId),
  );
}

export function resolveNativeBindingAvatar(
  member: NativeBinding,
  bots: Bot[],
  botById?: (id: string) => Bot | undefined,
): GroupAvatarMember {
  const liveBot = resolveLiveNativeMemberBot(member, bots, botById);
  const binding = liveBot?.nativeBinding || member;
  const provider = binding.provider || member.provider;
  const avatarStyle =
    liveBot?.avatarStyle ||
    binding.avatarStyle ||
    member.avatarStyle ||
    (provider === 'muse' ? 'muse-live' : undefined);
  return {
    shape: liveBot?.shape || binding.avatarShape || member.avatarShape || 'cercle',
    color: liveBot?.color || binding.avatarColor || member.avatarColor || '#8b5cf6',
    provider,
    accountId: binding.accountId || member.accountId,
    avatarStyle,
  };
}

export function resolveBotAvatarProps(bot: Bot): GroupAvatarMember {
  const binding = bot.nativeBinding;
  const provider = binding?.provider;
  return {
    shape: bot.shape,
    color: bot.color,
    provider,
    accountId: binding?.accountId,
    avatarStyle:
      bot.avatarStyle ||
      binding?.avatarStyle ||
      (provider === 'muse' ? 'muse-live' : undefined),
  };
}

export function resolveGroupAvatarMembers(
  thread: Pick<Thread, 'members' | 'nativeMembers'> | undefined,
  bots: Bot[],
  botById: (id: string) => Bot | undefined,
): GroupAvatarMember[] {
  if (!thread) return [];
  const hermesFaces: GroupAvatarMember[] = (thread.members ?? [])
    .map(id => botById(id))
    .filter((entry): entry is Bot => Boolean(entry))
    .map(resolveBotAvatarProps);
  const nativeFaces: GroupAvatarMember[] = (thread.nativeMembers ?? []).map(member =>
    resolveNativeBindingAvatar(member, bots, botById),
  );
  return [...hermesFaces, ...nativeFaces];
}
