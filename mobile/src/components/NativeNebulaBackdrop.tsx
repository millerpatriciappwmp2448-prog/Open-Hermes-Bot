import { Platform, StyleSheet, type ViewProps } from 'react-native';
import { requireNativeViewManager } from 'expo-modules-core';
import type { VoiceCallVisualStyle } from '../voiceStyleStore';

type NativeNebulaProps = ViewProps & {
  active?: boolean;
  audioLevel?: number;
  phase?: string;
  accentHex?: string;
  visualStyle?: VoiceCallVisualStyle;
  burstNonce?: number;
  hubX?: number;
  hubY?: number;
  avatarRadius?: number;
};

let NativeNebulaView: React.ComponentType<NativeNebulaProps> | null = null;
if (Platform.OS === 'ios') {
  try {
    NativeNebulaView = requireNativeViewManager<NativeNebulaProps>('HermesPilot', 'HermesNebulaOrbView');
  } catch {
    NativeNebulaView = null;
  }
}

export function isNativeNebulaAvailable(): boolean {
  return Boolean(NativeNebulaView);
}

/**
 * Hardware-accelerated native backdrop for iOS 17+ VoiceCallModal:
 * - 'nebula': 60fps Metal GPU Stardust Voice Ring particle scene
 * - 'fireworks': 60fps Midnight Starry City Fireworks Particle Gala (CoreGraphics)
 * - 'skywheel': 60fps Ivory Orrery star trails & armillary rings (Metal)
 * Returns null in non-iOS or headless test environments so SVG fallback renders seamlessly.
 */
export function NativeNebulaBackdrop({
  active = true,
  audioLevel = 0,
  phase = 'listening',
  accentHex = '#6b61f2',
  visualStyle = 'nebula',
  burstNonce = 0,
  hubX = 0.5,
  hubY = 0.38,
  avatarRadius = 0.115,
}: {
  active?: boolean;
  audioLevel?: number;
  phase?: string;
  accentHex?: string;
  visualStyle?: VoiceCallVisualStyle;
  burstNonce?: number;
  hubX?: number;
  hubY?: number;
  avatarRadius?: number;
}) {
  if (!NativeNebulaView) return null;
  const safeX = Number.isFinite(hubX) ? Math.max(0.1, Math.min(0.9, hubX)) : 0.5;
  const safeY = Number.isFinite(hubY) ? Math.max(0.1, Math.min(0.85, hubY)) : 0.38;
  const safeR = Number.isFinite(avatarRadius) ? Math.max(0.04, Math.min(0.32, avatarRadius)) : 0.115;
  return (
    <NativeNebulaView
      pointerEvents="none"
      style={StyleSheet.absoluteFill}
      active={active}
      audioLevel={Math.max(0, Math.min(1, Number.isFinite(audioLevel) ? audioLevel : 0))}
      phase={phase}
      accentHex={accentHex}
      visualStyle={visualStyle}
      burstNonce={burstNonce}
      hubX={safeX}
      hubY={safeY}
      avatarRadius={safeR}
    />
  );
}
