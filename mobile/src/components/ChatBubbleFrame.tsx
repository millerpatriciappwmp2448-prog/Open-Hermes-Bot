import { useId, type ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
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
 * Clean, modern iOS chat bubble frame:
 * - Solid or subtle tonal gradient surface clipped inside clustered rounded corners
 * - Optional crisp top specular hairline for Liquid Glass
 * - Zero protruding speech tails or decorative corner stickers
 */
export function ChatBubbleFrame({
  surface,
  mine,
  compact = false,
  samePrev = false,
  sameNext = false,
  isGroupBot = false,
  extraStyle,
  children,
}: ChatBubbleFrameProps) {
  const rawId = useId();
  const prefix = `cb-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const [g0, g1] = surface.gradient;
  const isFlat = g0 === g1;
  const r = compact ? Math.max(10, Math.round(surface.radius * 0.62)) : surface.radius;
  const cluster = compact ? Math.max(4, Math.round(surface.clusterRadius * 0.75)) : surface.clusterRadius;

  const cornerRadii: ViewStyle = mine
    ? {
        borderRadius: r,
        borderTopRightRadius: samePrev ? cluster : r,
        borderBottomRightRadius: sameNext ? cluster : r,
      }
    : {
        borderRadius: r,
        borderTopLeftRadius: samePrev || isGroupBot ? cluster : r,
        borderBottomLeftRadius: sameNext ? cluster : r,
      };

  return (
    <View
      style={[
        styles.outer,
        cornerRadii,
        {
          shadowColor: surface.shadowColor,
          shadowOpacity: surface.shadowOpacity,
          shadowRadius: compact ? 5 : 10,
          shadowOffset: { width: 0, height: compact ? 2 : 3 },
        },
        extraStyle,
      ]}
    >
      <View
        style={[
          styles.inner,
          cornerRadii,
          isFlat ? { backgroundColor: g0 } : null,
          {
            borderColor: surface.borderColor,
            borderWidth: surface.borderWidth,
            paddingHorizontal: compact ? 10 : 14,
            paddingVertical: compact ? 7 : 10,
          },
        ]}
      >
        {!isFlat ? (
          <View pointerEvents="none" style={StyleSheet.absoluteFill}>
            <Svg width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="none">
              <Defs>
                <LinearGradient id={`${prefix}-grad`} x1="0%" y1="0%" x2="100%" y2="100%">
                  <Stop offset="0%" stopColor={g0} stopOpacity="1" />
                  <Stop offset="100%" stopColor={g1} stopOpacity="1" />
                </LinearGradient>
              </Defs>
              <Rect x="0" y="0" width="100" height="100" fill={`url(#${prefix}-grad)`} />
            </Svg>
          </View>
        ) : null}

        {surface.sheenOpacity > 0 ? (
          <View
            pointerEvents="none"
            style={[
              styles.topSheen,
              { opacity: surface.sheenOpacity },
            ]}
          />
        ) : null}

        <View style={styles.content}>{children}</View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  outer: {
    position: 'relative',
    maxWidth: '100%',
  },
  inner: {
    position: 'relative',
    overflow: 'hidden',
  },
  topSheen: {
    position: 'absolute',
    top: 0,
    left: 14,
    right: 14,
    height: 1,
    backgroundColor: 'rgba(255,255,255,0.72)',
  },
  content: {
    position: 'relative',
    zIndex: 2,
  },
});
