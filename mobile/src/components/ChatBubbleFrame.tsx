import { useId, type ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Circle, Defs, G, LinearGradient, Path, Rect, Stop } from 'react-native-svg';
import type { BubbleSurfaceSpec, ChatBubbleStyle } from '../bubbleStyleStore';

type ChatBubbleFrameProps = {
  styleId: ChatBubbleStyle;
  surface: BubbleSurfaceSpec;
  mine: boolean;
  showTail?: boolean;
  showCharm?: boolean;
  compact?: boolean;
  samePrev?: boolean;
  sameNext?: boolean;
  isGroupBot?: boolean;
  extraStyle?: StyleProp<ViewStyle>;
  children: ReactNode;
};

/**
 * WeChat-theme-grade artistic chat bubble frame:
 * - Multi-stop SVG gradient surface clipped inside the rounded bubble body
 * - Top specular liquid sheen + optional gilded/pearl inner hairline trim
 * - Crisp curved speech pointer tail (left for bot, right for user)
 * - Bespoke floating SVG corner ornaments (sakura petals, crescent & stars,
 *   fluffy cloud, Song-style Chinese cloud scroll, prism droplets, jade sparkle)
 */
export function ChatBubbleFrame({
  styleId,
  surface,
  mine,
  showTail = true,
  showCharm = true,
  compact = false,
  samePrev = false,
  sameNext = false,
  isGroupBot = false,
  extraStyle,
  children,
}: ChatBubbleFrameProps) {
  const rawId = useId();
  const prefix = `cb-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const [g0, g1, g2] = surface.gradient;
  const r = compact ? Math.max(11, Math.round(surface.radius * 0.62)) : surface.radius;
  const tailCorner = compact ? Math.max(4, Math.round(surface.tailCornerRadius * 0.7)) : surface.tailCornerRadius;

  const cornerRadii: ViewStyle = mine
    ? {
        borderRadius: r,
        borderTopRightRadius: samePrev ? Math.max(8, tailCorner + 2) : r,
        borderBottomRightRadius: sameNext ? Math.max(8, tailCorner + 2) : showTail ? tailCorner : r,
      }
    : {
        borderRadius: r,
        borderTopLeftRadius: samePrev || isGroupBot ? Math.max(8, tailCorner + 2) : r,
        borderBottomLeftRadius: sameNext ? Math.max(8, tailCorner + 2) : showTail ? tailCorner : r,
      };

  const renderTail = () => {
    if (!showTail || sameNext) return null;
    const w = compact ? 8 : 11;
    const h = compact ? 10 : 14;
    if (mine) {
      return (
        <View
          pointerEvents="none"
          style={[styles.tailRight, { right: compact ? -5 : -7, bottom: compact ? 3 : 5 }]}
        >
          <Svg width={w} height={h} viewBox="0 0 11 14">
            <Path
              d="M 0 1 C 2 5, 6 9, 10.5 11.2 C 6.5 12.2, 2.5 12.6, 0 12.4 Z"
              fill={surface.tailFill}
            />
            <Path
              d="M 1 2.2 C 3.4 6.2, 6.8 9.2, 10.2 11.1 C 6.4 12.1, 2.8 12.4, 0.5 12.2"
              fill="none"
              stroke={surface.borderColor}
              strokeWidth="1"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </Svg>
        </View>
      );
    }
    return (
      <View
        pointerEvents="none"
        style={[styles.tailLeft, { left: compact ? -5 : -7, bottom: compact ? 3 : 5 }]}
      >
        <Svg width={w} height={h} viewBox="0 0 11 14">
          <Path
            d="M 11 1 C 9 5, 5 9, 0.5 11.2 C 4.5 12.2, 8.5 12.6, 11 12.4 Z"
            fill={surface.tailFill}
          />
          <Path
            d="M 10 2.2 C 7.6 6.2, 4.2 9.2, 0.8 11.1 C 4.6 12.1, 8.2 12.4, 10.5 12.2"
            fill="none"
            stroke={surface.borderColor}
            strokeWidth="1"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
      </View>
    );
  };

  const renderCornerCharm = () => {
    if (!showCharm || samePrev) return null;
    const scale = compact ? 0.68 : 1;

    if (styleId === 'sakura') {
      const sz = Math.round(22 * scale);
      return (
        <View
          pointerEvents="none"
          style={mine ? [styles.charmTopRight, { top: compact ? -5 : -7, right: compact ? -4 : -6 }] : [styles.charmTopLeft, { top: compact ? -4 : -6, left: compact ? -4 : -5 }]}
        >
          <Svg width={sz} height={sz} viewBox="0 0 24 24">
            <G transform="translate(12, 12) rotate(12)">
              {[0, 72, 144, 216, 288].map(deg => (
                <Path
                  key={deg}
                  transform={`rotate(${deg})`}
                  d="M 0 -1.5 C 3 -4.5, 4.5 -9, 0 -10.5 C -4.5 -9, -3 -4.5, 0 -1.5 Z"
                  fill={mine ? surface.accentColor : '#f9a8d4'}
                  opacity={mine ? 0.96 : 0.86}
                />
              ))}
              <Circle cx="0" cy="0" r="2.1" fill={surface.accentSecondary} />
            </G>
          </Svg>
        </View>
      );
    }

    if (styleId === 'starlight') {
      const sz = Math.round(22 * scale);
      return (
        <View
          pointerEvents="none"
          style={mine ? [styles.charmTopRight, { top: compact ? -5 : -7, right: compact ? -4 : -6 }] : [styles.charmTopLeft, { top: compact ? -4 : -6, left: compact ? -4 : -5 }]}
        >
          <Svg width={sz} height={sz} viewBox="0 0 24 24">
            {mine ? (
              <G>
                {/* Golden crescent moon + 4-point star */}
                <Path
                  d="M 15.5 4.2 A 6.6 6.6 0 1 0 19.6 14.5 A 5.2 5.2 0 1 1 15.5 4.2 Z"
                  fill={surface.accentColor}
                />
                <Path
                  d="M 18 3.2 Q 18 6 20.8 6 Q 18 6 18 8.8 Q 18 6 15.2 6 Q 18 6 18 3.2 Z"
                  fill={surface.accentSecondary}
                />
              </G>
            ) : (
              <Path
                d="M 12 4 Q 12 11 19 11 Q 12 11 12 18 Q 12 11 5 11 Q 12 11 12 4 Z"
                fill={surface.accentColor}
                opacity="0.92"
              />
            )}
          </Svg>
        </View>
      );
    }

    if (styleId === 'cloud') {
      const w = Math.round(24 * scale);
      const h = Math.round(16 * scale);
      return (
        <View
          pointerEvents="none"
          style={mine ? [styles.charmTopRight, { top: compact ? -5 : -7, right: compact ? -2 : -3 }] : [styles.charmTopLeft, { top: compact ? -4 : -6, left: compact ? -2 : -3 }]}
        >
          <Svg width={w} height={h} viewBox="0 0 26 18">
            <Path
              d="M 7 15 H 20 A 4 4 0 0 0 20.5 7.2 A 5.2 5.2 0 0 0 10.6 5.4 A 4.2 4.2 0 0 0 7 15 Z"
              fill={mine ? '#ffffff' : surface.accentColor}
              fillOpacity={mine ? 0.96 : 0.78}
              stroke={mine ? 'rgba(96,165,250,0.55)' : '#ffffff'}
              strokeWidth="1.2"
            />
            <Circle cx="4" cy="5.5" r="1.4" fill={surface.accentSecondary} opacity="0.9" />
          </Svg>
        </View>
      );
    }

    if (styleId === 'celadon') {
      const sz = Math.round(20 * scale);
      return (
        <View
          pointerEvents="none"
          style={mine ? [styles.charmTopRight, { top: compact ? -2 : -3, right: compact ? -2 : -3 }] : [styles.charmTopLeft, { top: compact ? -2 : -3, left: compact ? -2 : -3 }]}
        >
          <Svg width={sz} height={sz} viewBox="0 0 22 22">
            {mine ? (
              <G fill="none" stroke={surface.accentSecondary} strokeWidth="1.5" strokeLinecap="round">
                <Path d="M 6 3 H 17 C 18.2 3 19 3.8 19 5 V 16" />
                <Path d="M 10 6.5 H 15.5 V 12" opacity="0.72" />
                <Circle cx="15.5" cy="6.5" r="1.4" fill={surface.accentSecondary} stroke="none" />
              </G>
            ) : (
              <G fill="none" stroke={surface.accentColor} strokeWidth="1.4" strokeLinecap="round" opacity="0.82">
                <Path d="M 16 3 H 5 C 3.8 3 3 3.8 3 5 V 16" />
                <Path d="M 12 6.5 H 6.5 V 12" opacity="0.65" />
              </G>
            )}
          </Svg>
        </View>
      );
    }

    if (styleId === 'aurora') {
      const sz = Math.round(18 * scale);
      return (
        <View
          pointerEvents="none"
          style={mine ? [styles.charmTopRight, { top: compact ? -4 : -5, right: compact ? -3 : -4 }] : [styles.charmTopLeft, { top: compact ? -3 : -4, left: compact ? -3 : -4 }]}
        >
          <Svg width={sz} height={sz} viewBox="0 0 20 20">
            <Path
              d="M 10 2 Q 10 9 17 9 Q 10 9 10 16 Q 10 9 3 9 Q 10 9 10 2 Z"
              fill={surface.accentColor}
              opacity="0.92"
            />
            <Circle cx="15.5" cy="15" r="1.7" fill={surface.accentSecondary} opacity="0.85" />
          </Svg>
        </View>
      );
    }

    // wechat: subtle luminous twin-sparkle on user bubble only so it feels crisp & authentic
    if (styleId === 'wechat' && mine && !compact) {
      return (
        <View pointerEvents="none" style={[styles.charmTopRight, { top: -4, right: -3 }]}>
          <Svg width={15} height={15} viewBox="0 0 18 18">
            <Path
              d="M 9 2 Q 9 8.2 15.2 8.2 Q 9 8.2 9 14.4 Q 9 8.2 2.8 8.2 Q 9 8.2 9 2 Z"
              fill={surface.accentColor}
              opacity="0.82"
            />
          </Svg>
        </View>
      );
    }

    return null;
  };

  return (
    <View
      style={[
        styles.outer,
        mine ? (showTail && !sameNext ? styles.outerUserTail : null) : (showTail && !sameNext ? styles.outerBotTail : null),
        {
          shadowColor: surface.shadowColor,
          shadowOpacity: surface.shadowOpacity,
          shadowRadius: compact ? 6 : 12,
          shadowOffset: { width: 0, height: compact ? 2 : 4 },
        },
        extraStyle,
      ]}
    >
      {renderTail()}
      <View
        style={[
          styles.body,
          cornerRadii,
          {
            borderColor: surface.borderColor,
            borderWidth: surface.borderWidth,
            paddingVertical: compact ? 5 : 11,
            paddingHorizontal: compact ? 8 : 14,
          },
        ]}
      >
        {/* Multi-stop gradient + top glossy highlight + subtle inner decorative watermark */}
        <View pointerEvents="none" style={StyleSheet.absoluteFill} importantForAccessibility="no-hide-descendants">
          <Svg width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="none" style={StyleSheet.absoluteFill}>
            <Defs>
              <LinearGradient id={`${prefix}-bg`} x1="0%" y1="0%" x2="100%" y2="100%">
                <Stop offset="0%" stopColor={g0} stopOpacity="1" />
                <Stop offset="52%" stopColor={g1} stopOpacity="1" />
                <Stop offset="100%" stopColor={g2} stopOpacity="1" />
              </LinearGradient>
              <LinearGradient id={`${prefix}-sheen`} x1="0%" y1="0%" x2="0%" y2="100%">
                <Stop offset="0%" stopColor="#ffffff" stopOpacity={String(surface.sheenOpacity)} />
                <Stop offset="42%" stopColor="#ffffff" stopOpacity="0" />
              </LinearGradient>
            </Defs>
            <Rect x="0" y="0" width="100" height="100" fill={`url(#${prefix}-bg)`} />
            <Rect x="0" y="0" width="100" height="50" fill={`url(#${prefix}-sheen)`} />
            {/* Subtle ink-wash mountain wave along bottom of Celadon bot bubbles */}
            {styleId === 'celadon' && !mine && !compact ? (
              <Path
                d="M 0 86 Q 28 72, 54 84 T 100 78 L 100 100 L 0 100 Z"
                fill={surface.accentColor}
                opacity="0.11"
              />
            ) : null}
            {/* Subtle luminous wave ribbon across Aurora user bubbles */}
            {styleId === 'aurora' && mine && !compact ? (
              <Path
                d="M 0 68 Q 36 42, 70 64 T 100 46 L 100 100 L 0 100 Z"
                fill="#ffffff"
                opacity="0.10"
              />
            ) : null}
          </Svg>
          {surface.innerFrameColor && !compact ? (
            <View
              style={[
                styles.innerFrame,
                {
                  borderColor: surface.innerFrameColor,
                  borderRadius: Math.max(4, r - 3),
                },
              ]}
            />
          ) : null}
        </View>

        {children}
      </View>
      {renderCornerCharm()}
    </View>
  );
}

const styles = StyleSheet.create({
  outer: {
    position: 'relative',
    maxWidth: '100%',
    overflow: 'visible',
  },
  outerUserTail: {
    marginRight: 5,
  },
  outerBotTail: {
    marginLeft: 5,
  },
  body: {
    overflow: 'hidden',
    position: 'relative',
  },
  innerFrame: {
    position: 'absolute',
    top: 2.5,
    right: 2.5,
    bottom: 2.5,
    left: 2.5,
    borderWidth: StyleSheet.hairlineWidth,
  },
  tailLeft: {
    position: 'absolute',
    zIndex: 0,
  },
  tailRight: {
    position: 'absolute',
    zIndex: 0,
  },
  charmTopRight: {
    position: 'absolute',
    zIndex: 3,
  },
  charmTopLeft: {
    position: 'absolute',
    zIndex: 3,
  },
});
