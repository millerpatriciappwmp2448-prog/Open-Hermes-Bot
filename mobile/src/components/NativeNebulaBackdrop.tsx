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
 * - 'nebula': 60fps Metal GPU fluid nebula shader
 * - 'fireworks': 60fps Midnight Starry City Fireworks Particle Gala (CoreGraphics)
 * - 'skywheel': 60fps Midnight Sky Wheel star trails & 3D moon shader (Metal)
 * Returns null in non-iOS or headless test environments so SVG fallback renders seamlessly.
 */
export function NativeNebulaBackdrop({
  active = true,
  audioLevel = 0,
  phase = 'listening',
  accentHex = '#6b61f2',
  visualStyle = 'nebula',
  burstNonce = 0,
}: {
  active?: boolean;
  audioLevel?: number;
  phase?: string;
  accentHex?: string;
  visualStyle?: VoiceCallVisualStyle;
  burstNonce?: number;
}) {
  if (!NativeNebulaView) return null;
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
    />
  );
}
