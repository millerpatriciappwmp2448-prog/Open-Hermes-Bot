import { t, useTranslation } from "../i18n";
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Animated,
  Easing,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  useWindowDimensions,
  View,
  type DimensionValue,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MOTION, RADIUS, SHADOWS, SPACE, themedStyles } from '../theme';

/**
 * A bottom sheet with iOS-style spring slide-up, dimmed backdrop, and
 * grabber drag-to-dismiss.
 */
const FADE_IN = MOTION.sheetIn;
const FADE_OUT = MOTION.sheetOut;
const DIM_IN = MOTION.dimIn;
const DIM_OUT = MOTION.dimOut;
const SLIDE_OFFSET = MOTION.slideOffset;

type SheetProps = {
  visible: boolean;
  onClose: () => void;
  /** Runs after the native modal releases the screen, safe for navigation. */
  onDismiss?: () => void;
  children: ReactNode;
  /** The most of the window a sheet may take: it fits its content below that. */
  height?: DimensionValue;
  avoidKeyboard?: boolean;
  /** Optional full-screen overlay rendered inside the sheet's own Modal (avoids nested iOS Modals). */
  fullScreenOverlay?: ReactNode;
};

export function Sheet({ visible, onClose, onDismiss, children, height = '90%', avoidKeyboard = false, fullScreenOverlay }: SheetProps) {
  const { styles } = useStyles();
  useTranslation();
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions?.() ?? { height: 844 };
  const fade = useRef(new Animated.Value(0)).current;
  const dim = useRef(new Animated.Value(0)).current;
  const translateY = useRef(new Animated.Value(SLIDE_OFFSET)).current;
  // The modal has to outlive `visible` by the length of the fade out, and so
  // does what it holds: the caller lets go of its content at once.
  const [mounted, setMounted] = useState(visible);
  const [modalMounted, setModalMounted] = useState(visible);
  const [content, setContent] = useState<ReactNode>(children);
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const wasShown = useRef(visible);
  const latest = useRef({ visible, onDismiss, onClose });
  latest.current = { visible, onDismiss, onClose };

  useEffect(() => {
    if (!avoidKeyboard || !visible || !Keyboard?.addListener) {
      setKeyboardHeight(0);
      return;
    }
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const onShow = (e: { endCoordinates?: { height?: number } }) => {
      const h = Number(e?.endCoordinates?.height || 0);
      if (Number.isFinite(h) && h > 0) setKeyboardHeight(h);
    };
    const onHide = () => setKeyboardHeight(0);
    const subShow = Keyboard.addListener(showEvent, onShow);
    const subHide = Keyboard.addListener(hideEvent, onHide);
    return () => {
      subShow?.remove?.();
      subHide?.remove?.();
    };
  }, [avoidKeyboard, visible]);

  const panResponder = useRef(
    PanResponder?.create
      ? PanResponder.create({
          onStartShouldSetPanResponder: () => true,
          onMoveShouldSetPanResponder: (_, gesture) =>
            Math.abs(gesture.dy) > 4 && Math.abs(gesture.dy) > Math.abs(gesture.dx),
          onPanResponderMove: (_, gesture) => {
            if (gesture.dy >= 0) {
              translateY.setValue(gesture.dy);
            } else {
              translateY.setValue(gesture.dy * 0.16);
            }
          },
          onPanResponderRelease: (_, gesture) => {
            if (gesture.dy > 76 || gesture.vy > 0.65) {
              latest.current.onClose();
            } else {
              Animated.spring(translateY, {
                toValue: 0,
                damping: 22,
                stiffness: 280,
                useNativeDriver: true,
              }).start();
            }
          },
          onPanResponderTerminate: () => {
            Animated.spring(translateY, {
              toValue: 0,
              damping: 22,
              stiffness: 280,
              useNativeDriver: true,
            }).start();
          },
        })
      : { panHandlers: {} },
  ).current;

  function dismissed() {
    if (!latest.current.visible) setModalMounted(false);
    if (!wasShown.current || latest.current.visible) return;
    wasShown.current = false;
    latest.current.onDismiss?.();
  }

  useEffect(() => {
    if (visible) {
      wasShown.current = true;
      setModalMounted(true);
      setMounted(true);
      translateY.setValue(SLIDE_OFFSET);
      const animation = Animated.parallel([
        Animated.timing(dim, {
          toValue: 1,
          duration: DIM_IN,
          easing: Easing.out(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.timing(fade, {
          toValue: 1,
          duration: FADE_IN,
          easing: Easing.out(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.spring(translateY, {
          toValue: 0,
          damping: MOTION.springDamping,
          stiffness: MOTION.springStiffness,
          mass: MOTION.springMass,
          useNativeDriver: true,
        }),
      ]);
      animation.start();
      return () => animation.stop();
    }

    const animation = Animated.parallel([
      Animated.timing(dim, {
        toValue: 0,
        duration: DIM_OUT,
        easing: Easing.in(Easing.quad),
        useNativeDriver: true,
      }),
      Animated.timing(fade, {
        toValue: 0,
        duration: FADE_OUT,
        easing: Easing.in(Easing.quad),
        useNativeDriver: true,
      }),
      Animated.timing(translateY, {
        toValue: SLIDE_OFFSET,
        duration: FADE_OUT,
        easing: Easing.in(Easing.quad),
        useNativeDriver: true,
      }),
    ]);
    animation.start(({ finished }) => {
      if (finished || !latest.current.visible) setMounted(false);
    });
    return () => animation.stop();
  }, [dim, fade, translateY, visible]);

  useEffect(() => {
    if (visible) setContent(children);
  }, [children, visible]);

  // iOS/web deliver onDismiss. Android removes its native dialog when visible
  // becomes false; notify after that committed render instead of a timer.
  // On iOS, also schedule a short fallback so a dropped onDismiss never leaves
  // an invisible Modal stuck mounted over the Fabric screen tree.
  useEffect(() => {
    if (mounted || visible || !modalMounted) return;
    if (Platform.OS === 'android') {
      dismissed();
      return;
    }
    const timer = setTimeout(() => {
      if (!latest.current.visible) dismissed();
    }, 360);
    (timer as { unref?: () => void })?.unref?.();
    return () => clearTimeout(timer);
  }, [modalMounted, mounted, visible]);

  if (!modalMounted && !visible) return null;

  return (
    <Modal
      visible={mounted}
      transparent
      animationType="none"
      onRequestClose={onClose}
      onDismiss={dismissed}
      statusBarTranslucent
    >
      <View
        style={[
          styles.root,
          avoidKeyboard && {
            paddingTop: Math.max(insets.top + 8, 24),
            paddingBottom: keyboardHeight > 0 ? keyboardHeight + 6 : 0,
          },
        ]}
      >
        <Pressable style={styles.scrimPress} onPress={onClose} accessibilityLabel={t("关闭")}>
          <Animated.View style={[styles.scrim, { opacity: dim }]} />
        </Pressable>
        <Animated.View
          style={[
            styles.sheet,
            {
              opacity: fade,
              transform: [{ translateY }],
              maxHeight: avoidKeyboard && keyboardHeight > 0
                ? Math.max(220, Math.round(windowHeight - keyboardHeight - insets.top - 16))
                : height,
              paddingBottom: avoidKeyboard && keyboardHeight > 0 ? 10 : Math.max(insets.bottom, 12),
            },
          ]}
        >
          <View style={styles.grabberZone} {...panResponder.panHandlers}>
            <View style={styles.grabber} />
          </View>
          {content}
        </Animated.View>
        {fullScreenOverlay ? (
          <View style={styles.fullScreenOverlay} pointerEvents="box-none">
            {fullScreenOverlay}
          </View>
        ) : null}
      </View>
    </Modal>
  );
}

const useStyles = themedStyles(({ C }) => ({
  root: { flex: 1, justifyContent: 'flex-end' },
  scrimPress: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
  },
  scrim: {
    flex: 1,
    backgroundColor: C.scrim,
  },
  fullScreenOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 100,
  },
  sheet: {
    marginHorizontal: SPACE.sm,
    marginBottom: SPACE.sm,
    borderWidth: 1,
    borderColor: C.line,
    borderRadius: RADIUS.sheet,
    backgroundColor: C.sheet,
    overflow: 'hidden',
    ...SHADOWS.sheet,
  },
  grabberZone: {
    alignItems: 'center',
    paddingTop: 9,
    paddingBottom: 6,
  },
  grabber: {
    width: 38,
    height: 4.5,
    borderRadius: 99,
    backgroundColor: C.handle,
  },
}));
