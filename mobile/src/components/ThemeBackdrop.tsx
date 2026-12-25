import { Image, StyleSheet, View, type ImageSourcePropType } from 'react-native';
import { palettes, useTheme, type BackdropAtmosphere, type BackdropMotif } from '../theme';
import type { ThemeName } from '../appearance';

const THEME_WALLPAPERS: Readonly<Record<BackdropMotif, ImageSourcePropType>> = {
  ivory: require('../../assets/themes/ivory.jpg'),
  sakura: require('../../assets/themes/sakura.jpg'),
  mist: require('../../assets/themes/mist.jpg'),
  dusk: require('../../assets/themes/dusk.jpg'),
  tide: require('../../assets/themes/tide.jpg'),
  amber: require('../../assets/themes/amber.jpg'),
  aurora: require('../../assets/themes/aurora.jpg'),
  celadon: require('../../assets/themes/celadon.jpg'),
  lavender: require('../../assets/themes/lavender.jpg'),
};

/**
 * Full-bleed Retina atmospheric wallpaper backdrop (960x2079 painted JPEGs)
 * for non-solid atmospheric themes. Renders null for solid themes.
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
  if (!atmosphere) return null;

  const wallpaper = THEME_WALLPAPERS[atmosphere.motif];
  const clampedOpacity = Math.max(0.1, Math.min(1, intensity));

  return (
    <View
      pointerEvents="none"
      style={[
        StyleSheet.absoluteFill,
        { backgroundColor: atmosphere.gradient[1] },
      ]}
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
    >
      <Image
        source={wallpaper}
        resizeMode="cover"
        fadeDuration={0}
        style={[
          StyleSheet.absoluteFill,
          { width: '100%', height: '100%', opacity: clampedOpacity },
        ]}
      />
    </View>
  );
}
