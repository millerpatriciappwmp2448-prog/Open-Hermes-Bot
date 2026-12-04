import { Bloub } from './Bloub';
import { PlatformIconTile } from './PlatformIcons';
import type { BloubShape } from '../bloubFrames';
import type { NativeProvider } from '../nativeAgents';

export type BotAvatarStyle = 'bloub' | 'brand';

export function BotAvatar({
  shape = 'cercle',
  color = '#8b5cf6',
  provider,
  avatarStyle = 'bloub',
  size = 38,
  animated = false,
  active = false,
  ringColor,
}: {
  shape?: BloubShape;
  color?: string;
  provider?: NativeProvider;
  avatarStyle?: BotAvatarStyle;
  size?: number;
  animated?: boolean;
  active?: boolean;
  ringColor?: string;
}) {
  if (avatarStyle === 'brand' && (provider === 'cue' || provider === 'muse')) {
    return <PlatformIconTile kind={provider} size={size} ringColor={ringColor} />;
  }
  return <Bloub shape={shape} color={color} size={size} animated={animated} active={active} />;
}
