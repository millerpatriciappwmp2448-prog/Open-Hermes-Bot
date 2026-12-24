import type { ReactNode } from 'react';
import { Image, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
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
 * Boutique illustrated chat bubble frame:
 * - High-resolution painted raster texture (`960x480`) clipped cleanly inside rounded corners
 * - Optional inner gilded/pearl hairline accent ring & top liquid-glass sheen
 * - High-resolution transparent PNG corner charm / peeking kitten (`512x512`)
 * - Graceful fallback for clean minimal adaptive mode
 */
export function ChatBubbleFrame({
  surface,
  mine,
  showCharm = true,
  compact = false,
  samePrev = false,
  sameNext = false,
  isGroupBot = false,
  extraStyle,
  children,
}: ChatBubbleFrameProps) {
  const r = compact ? Math.max(10, Math.round(surface.radius * 0.62)) : surface.radius;
  const cluster = compact ? Math.max(4, Math.round(surface.clusterRadius * 0.72)) : surface.clusterRadius;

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

  const renderCharm = showCharm && surface.charm && !samePrev;
  const charm = surface.charm;
  const charmScale = compact ? 0.66 : 1;
  const reserveTop = renderCharm && charm?.reserveTop ? Math.round(charm.reserveTop * charmScale) : 0;

  return (
    <View
      style={[
        styles.outer,
        cornerRadii,
        reserveTop > 0 ? { marginTop: reserveTop } : null,
        {
          shadowColor: surface.shadowColor,
          shadowOpacity: surface.shadowOpacity,
          shadowRadius: compact ? 5 : 11,
          shadowOffset: { width: 0, height: compact ? 2 : 4 },
        },
        extraStyle,
      ]}
    >
      <View
        style={[
          styles.inner,
          cornerRadii,
          {
            backgroundColor: surface.fallbackColor,
            borderColor: surface.borderColor,
            borderWidth: surface.borderWidth,
            paddingHorizontal: compact ? 10 : 14,
            paddingVertical: compact ? 7 : 10,
          },
        ]}
      >
        {surface.bgImage ? (
          <Image
            source={surface.bgImage}
            resizeMode="stretch"
            fadeDuration={0}
            style={StyleSheet.absoluteFill}
          />
        ) : null}

        {surface.innerBorderColor ? (
          <View
            pointerEvents="none"
            style={[
              styles.innerFrame,
              {
                borderRadius: Math.max(4, r - 2),
                borderColor: surface.innerBorderColor,
              },
            ]}
          />
        ) : null}

        {surface.sheenOpacity > 0 ? (
          <View
            pointerEvents="none"
            style={[
              styles.topSheen,
              { opacity: surface.sheenOpacity, backgroundColor: surface.sheenColor ?? 'rgba(255,255,255,0.78)' },
            ]}
          />
        ) : null}

        <View style={styles.content}>{children}</View>
      </View>

      {renderCharm && charm ? (
        <Image
          pointerEvents="none"
          source={charm.source}
          resizeMode="contain"
          fadeDuration={0}
          style={[
            styles.charm,
            {
              width: Math.round(charm.size * charmScale),
              height: Math.round(charm.size * charmScale),
              ...(charm.top !== undefined ? { top: Math.round(charm.top * charmScale) } : {}),
              ...(charm.bottom !== undefined ? { bottom: Math.round(charm.bottom * charmScale) } : {}),
              ...(charm.left !== undefined ? { left: Math.round(charm.left * charmScale) } : {}),
              ...(charm.right !== undefined ? { right: Math.round(charm.right * charmScale) } : {}),
            },
          ]}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  outer: {
    position: 'relative',
    maxWidth: '100%',
    overflow: 'visible',
  },
  inner: {
    position: 'relative',
    overflow: 'hidden',
  },
  innerFrame: {
    position: 'absolute',
    top: 2,
    right: 2,
    bottom: 2,
    left: 2,
    borderWidth: StyleSheet.hairlineWidth,
  },
  topSheen: {
    position: 'absolute',
    top: 1,
    left: 18,
    right: 18,
    height: 1,
    borderRadius: 1,
  },
  content: {
    position: 'relative',
    zIndex: 2,
  },
  charm: {
    position: 'absolute',
    zIndex: 4,
  },
});
