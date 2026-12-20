import { useId } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Defs, LinearGradient, RadialGradient, Rect, Stop } from 'react-native-svg';
import { palettes, useTheme, type BackdropAtmosphere } from '../theme';
import type { ThemeName } from '../appearance';

/**
 * Full-bleed atmospheric gradient + soft feathered ambient light pools for
 * non-solid themes (such as 'mist' and 'dusk'). Renders null for plain solid themes.
 */
export function ThemeBackdrop({
  themeOverride,
  intensity = 1,
}: {
  themeOverride?: ThemeName;
  intensity?: number;
}) {
  const { atmosphere: activeAtmosphere } = useTheme();
  const atmosphere: BackdropAtmosphere | undefined = themeOverride
    ? palettes[themeOverride].atmosphere
    : activeAtmosphere;
  const rawId = useId();
  if (!atmosphere) return null;

  const prefix = `tbg-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const gradId = `${prefix}-grad`;
  const [c0, c1, c2] = atmosphere.gradient;

  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      <Svg width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="none" style={StyleSheet.absoluteFill}>
        <Defs>
          <LinearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
            <Stop offset="0%" stopColor={c0} stopOpacity="1" />
            <Stop offset="52%" stopColor={c1} stopOpacity="1" />
            <Stop offset="100%" stopColor={c2} stopOpacity="1" />
          </LinearGradient>
          {atmosphere.orbs.map((orb, idx) => (
            <RadialGradient
              key={idx}
              id={`${prefix}-orb-${idx}`}
              cx={orb.cx}
              cy={orb.cy}
              rx={orb.r}
              ry={orb.r}
              fx={orb.cx}
              fy={orb.cy}
            >
              <Stop offset="0%" stopColor={orb.color} stopOpacity={String(Number((orb.opacity * intensity).toFixed(3)))} />
              <Stop offset="52%" stopColor={orb.color} stopOpacity={String(Number((orb.opacity * intensity * 0.34).toFixed(3)))} />
              <Stop offset="100%" stopColor={orb.color} stopOpacity="0" />
            </RadialGradient>
          ))}
        </Defs>
        <Rect x="0" y="0" width="100" height="100" fill={`url(#${gradId})`} />
        {atmosphere.orbs.map((_, idx) => (
          <Rect key={idx} x="0" y="0" width="100" height="100" fill={`url(#${prefix}-orb-${idx})`} />
        ))}
      </Svg>
    </View>
  );
}
