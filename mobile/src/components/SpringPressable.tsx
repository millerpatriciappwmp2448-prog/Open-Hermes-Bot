import { useRef, type ReactNode } from 'react';
import { Animated, Pressable, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';
import * as Haptics from 'expo-haptics';

const AnimatedPressable =
  typeof Animated.createAnimatedComponent === 'function'
    ? Animated.createAnimatedComponent(Pressable)
    : Pressable;

/**
 * Tactile spring-animated Pressable inspired by Stringers.io GlassKey physics:
 * subtle damped press-in scale + crisp elastic rebound with optional selection haptic.
 * Uses a single AnimatedPressable node so grid/flex sizing styles apply directly
 * without shrink-wrapping child percentage widths.
 */
export function SpringPressable({
  children,
  style,
  scaleTo = 0.968,
  haptic = false,
  onPressIn,
  onPressOut,
  onPress,
  disabled,
  ...rest
}: Omit<PressableProps, 'style' | 'children'> & {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  scaleTo?: number;
  haptic?: boolean;
}) {
  const scale = useRef(new Animated.Value(1)).current;

  return (
    <AnimatedPressable
      {...rest}
      disabled={disabled}
      onPressIn={event => {
        Animated.spring(scale, {
          toValue: scaleTo,
          useNativeDriver: true,
          speed: 38,
          bounciness: 2,
        }).start();
        onPressIn?.(event);
      }}
      onPressOut={event => {
        Animated.spring(scale, {
          toValue: 1,
          useNativeDriver: true,
          speed: 24,
          bounciness: 8,
        }).start();
        onPressOut?.(event);
      }}
      onPress={event => {
        if (haptic && !disabled) {
          void Haptics.selectionAsync?.().catch(() => undefined);
        }
        onPress?.(event);
      }}
      style={[style, { transform: [{ scale }] }]}
    >
      {children}
    </AnimatedPressable>
  );
}
