import { useId } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Circle, Defs, Ellipse, G, LinearGradient, Path, RadialGradient, Rect, Stop } from 'react-native-svg';
import { palettes, useTheme, type BackdropAtmosphere } from '../theme';
import type { ThemeName } from '../appearance';

/**
 * Full-bleed atmospheric backdrop with layered gradients, feathered ambient orbs,
 * and bespoke vector artwork (sakura blossoms, aurora ribbons, coastal tide waves,
 * or crystal prism streaks) for non-solid themes. Renders null for solid themes.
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
  const motif = atmosphere.motif;

  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      {/* Layer 1: Full-bleed gradient sky + feathered light pools */}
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

      {/* Layer 2: Aspect-locked artistic silk ribbons, blossoms, constellations, or tide waves */}
      <Svg width="100%" height="100%" viewBox="0 0 390 844" preserveAspectRatio="xMidYMid slice" style={StyleSheet.absoluteFill}>
        <Defs>
          <LinearGradient id={`${prefix}-ribbon1`} x1="0%" y1="0%" x2="100%" y2="100%">
            <Stop offset="0%" stopColor={motif === 'dusk' ? '#38bdf8' : motif === 'sakura' ? '#f472b6' : motif === 'tide' ? '#60a5fa' : '#93c5fd'} stopOpacity={motif === 'dusk' ? '0.26' : '0.22'} />
            <Stop offset="50%" stopColor={motif === 'dusk' ? '#a855f7' : motif === 'sakura' ? '#e879f9' : motif === 'tide' ? '#f59e0b' : '#c4b5fd'} stopOpacity={motif === 'dusk' ? '0.20' : '0.16'} />
            <Stop offset="100%" stopColor={motif === 'dusk' ? '#f59e0b' : motif === 'sakura' ? '#fda4af' : motif === 'tide' ? '#fb923c' : '#fed7aa'} stopOpacity="0" />
          </LinearGradient>
          <LinearGradient id={`${prefix}-ribbon2`} x1="100%" y1="0%" x2="0%" y2="100%">
            <Stop offset="0%" stopColor={motif === 'dusk' ? '#c084fc' : motif === 'sakura' ? '#fbcfe8' : '#ffffff'} stopOpacity={motif === 'dusk' ? '0.22' : '0.42'} />
            <Stop offset="100%" stopColor={motif === 'dusk' ? '#2dd4bf' : motif === 'sakura' ? '#f9a8d4' : '#e0f2fe'} stopOpacity="0" />
          </LinearGradient>
        </Defs>

        {motif === 'sakura' ? (
          <G opacity={Math.min(1, intensity)}>
            {/* Flowing blush silk veil */}
            <Path
              d="M -40 160 C 90 95, 220 220, 430 130 L 430 220 C 230 305, 110 180, -40 250 Z"
              fill={`url(#${prefix}-ribbon1)`}
            />
            <Path
              d="M -30 660 C 120 590, 260 720, 430 620 L 430 740 C 260 800, 120 690, -30 755 Z"
              fill={`url(#${prefix}-ribbon2)`}
            />
            {/* Delicate floating 5-petal sakura blossom (top right) */}
            <G transform="translate(326, 112) rotate(14)" opacity="0.42">
              {[0, 72, 144, 216, 288].map(deg => (
                <Path
                  key={`s1-${deg}`}
                  transform={`rotate(${deg})`}
                  d="M 0 -2 C 7 -8, 11 -22, 0 -28 C -11 -22, -7 -8, 0 -2 Z"
                  fill="#f472b6"
                />
              ))}
              <Circle cx="0" cy="0" r="3.6" fill="#fde68a" />
            </G>
            {/* Smaller blossom (bottom left) */}
            <G transform="translate(56, 704) rotate(-18) scale(0.78)" opacity="0.34">
              {[0, 72, 144, 216, 288].map(deg => (
                <Path
                  key={`s2-${deg}`}
                  transform={`rotate(${deg})`}
                  d="M 0 -2 C 7 -8, 11 -22, 0 -28 C -11 -22, -7 -8, 0 -2 Z"
                  fill="#f9a8d4"
                />
              ))}
              <Circle cx="0" cy="0" r="3.4" fill="#fef3c7" />
            </G>
            {/* Drifting petals */}
            <Path d="M 86 154 C 96 146, 108 152, 102 162 C 95 166, 84 162, 86 154 Z" fill="#f472b6" opacity="0.32" />
            <Path d="M 278 214 C 287 206, 297 212, 291 221 C 284 224, 275 220, 278 214 Z" fill="#ec4899" opacity="0.22" />
            <Path d="M 334 592 C 344 584, 355 591, 349 600 C 342 604, 332 599, 334 592 Z" fill="#f472b6" opacity="0.28" />
            <Path d="M 142 752 C 150 746, 159 751, 154 759 C 148 762, 140 758, 142 752 Z" fill="#d8b4fe" opacity="0.30" />
            {/* Warm golden-white bokeh sparkles */}
            <Circle cx="268" cy="96" r="2.2" fill="#ffffff" opacity="0.72" />
            <Circle cx="62" cy="210" r="1.8" fill="#ffffff" opacity="0.65" />
            <Circle cx="318" cy="656" r="2.4" fill="#ffffff" opacity="0.65" />
          </G>
        ) : motif === 'tide' ? (
          <G opacity={Math.min(1, intensity)}>
            {/* Ivory Tide sunlit sky sheen + coastal layered waves */}
            <Path
              d="M -30 620 C 80 568, 220 658, 420 594 L 420 844 L -30 844 Z"
              fill="#bfdbfe"
              opacity="0.24"
            />
            <Path
              d="M -30 694 C 110 644, 260 730, 420 676 L 420 844 L -30 844 Z"
              fill="#fed7aa"
              opacity="0.22"
            />
            <Path
              d="M -20 150 C 120 92, 250 186, 410 120"
              fill="none"
              stroke={`url(#${prefix}-ribbon1)`}
              strokeWidth="42"
              strokeLinecap="round"
            />
            <Circle cx="316" cy="116" r="46" fill="#fde68a" opacity="0.16" />
            <Circle cx="76" cy="634" r="2.4" fill="#ffffff" opacity="0.65" />
            <Circle cx="298" cy="692" r="2" fill="#ffffff" opacity="0.58" />
          </G>
        ) : motif === 'dusk' ? (
          <G opacity={Math.min(1, intensity)}>
            {/* Sweeping nocturnal aurora ribbons */}
            <Path
              d="M -40 210 C 80 118, 240 250, 430 140 L 430 230 C 240 340, 80 205, -40 296 Z"
              fill={`url(#${prefix}-ribbon1)`}
            />
            <Path
              d="M -30 580 C 130 500, 260 640, 430 538 L 430 618 C 250 710, 120 585, -30 658 Z"
              fill={`url(#${prefix}-ribbon2)`}
            />
            {/* Crisp 4-point star sparkles & constellations */}
            {[
              { x: 64, y: 102, s: 5.5, c: '#fef3c7', o: 0.72 },
              { x: 318, y: 124, s: 6.5, c: '#e0f2fe', o: 0.78 },
              { x: 244, y: 184, s: 4.0, c: '#ddd6fe', o: 0.56 },
              { x: 332, y: 618, s: 5.0, c: '#fde68a', o: 0.60 },
            ].map((st, idx) => (
              <Path
                key={`star-${idx}`}
                d={`M ${st.x} ${st.y - st.s} Q ${st.x} ${st.y} ${st.x + st.s} ${st.y} Q ${st.x} ${st.y} ${st.x} ${st.y + st.s} Q ${st.x} ${st.y} ${st.x - st.s} ${st.y} Q ${st.x} ${st.y} ${st.x} ${st.y - st.s} Z`}
                fill={st.c}
                opacity={st.o}
              />
            ))}
            <Circle cx="122" cy="84" r="1.2" fill="#e0e7ff" opacity="0.55" />
            <Circle cx="186" cy="138" r="1.4" fill="#c4b5fd" opacity="0.52" />
            <Circle cx="352" cy="212" r="1.1" fill="#bae6fd" opacity="0.48" />
            <Circle cx="54" cy="642" r="1.3" fill="#fde68a" opacity="0.44" />
            <Circle cx="272" cy="712" r="1.2" fill="#e0e7ff" opacity="0.42" />
          </G>
        ) : (
          <G opacity={Math.min(1, intensity)}>
            {/* Mist: Translucent crystalline glass silk arcs & diamond glints */}
            <Path
              d="M -40 176 C 110 102, 230 236, 430 144 L 430 226 C 230 310, 110 184, -40 258 Z"
              fill={`url(#${prefix}-ribbon1)`}
            />
            <Path
              d="M -40 618 C 120 554, 250 680, 430 598 L 430 692 C 250 762, 120 648, -40 704 Z"
              fill={`url(#${prefix}-ribbon2)`}
            />
            <Ellipse cx="92" cy="138" rx="64" ry="26" fill="#ffffff" opacity="0.22" transform="rotate(-14 92 138)" />
            <Path
              d="M 326 118 Q 326 124 332 124 Q 326 124 326 130 Q 326 124 320 124 Q 326 124 326 118 Z"
              fill="#ffffff"
              opacity="0.82"
            />
            <Path
              d="M 74 684 Q 74 689 79 689 Q 74 689 74 694 Q 74 689 69 689 Q 74 689 74 684 Z"
              fill="#ffffff"
              opacity="0.72"
            />
          </G>
        )}
      </Svg>
    </View>
  );
}
