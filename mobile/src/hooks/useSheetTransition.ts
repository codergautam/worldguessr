import { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  useWindowDimensions,
  type LayoutChangeEvent,
} from 'react-native';

const OPEN_MS = 420;
const CLOSE_MS = 380;

/**
 * Open/close motion for a bottom sheet inside a transparent `<Modal
 * animationType="none">`: the dim backdrop fades in place while only the sheet
 * slides, and the Modal stays mounted until the slide-out has finished.
 *
 * A fresh open waits for the sheet's first layout so the slide starts just
 * below the screen edge at its real height; starting from the window height
 * spent the start of the slide off screen and made it look abrupt.
 */
export default function useSheetTransition(visible: boolean) {
  const { height } = useWindowDimensions();
  const [mounted, setMounted] = useState(visible);
  const backdropOpacity = useRef(new Animated.Value(0)).current;
  const sheetTranslateY = useRef(new Animated.Value(height)).current;
  const sheetHeightRef = useRef(0);
  const heightRef = useRef(height);
  heightRef.current = height;
  const mountedRef = useRef(mounted);
  mountedRef.current = mounted;
  const pendingOpenRef = useRef(false);

  // Fully below the screen edge, plus slack for the shadow.
  const offscreen = () => (sheetHeightRef.current || heightRef.current) + 24;

  const open = (from: number | null) => {
    if (from != null) sheetTranslateY.setValue(from);
    Animated.parallel([
      Animated.timing(backdropOpacity, { toValue: 1, duration: 260, useNativeDriver: true }),
      Animated.timing(sheetTranslateY, {
        toValue: 0,
        duration: OPEN_MS,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    ]).start();
  };

  useEffect(() => {
    if (visible) {
      if (mountedRef.current) {
        // Reopened during the slide-out: carry on from where it is.
        open(null);
      } else {
        sheetTranslateY.setValue(offscreen());
        pendingOpenRef.current = true;
        setMounted(true);
      }
    } else if (mountedRef.current) {
      pendingOpenRef.current = false;
      Animated.parallel([
        Animated.timing(backdropOpacity, { toValue: 0, duration: CLOSE_MS, useNativeDriver: true }),
        Animated.timing(sheetTranslateY, {
          toValue: offscreen(),
          duration: CLOSE_MS,
          easing: Easing.inOut(Easing.cubic),
          useNativeDriver: true,
        }),
      ]).start(({ finished }) => {
        // A reopen during the slide-out stops this animation unfinished.
        if (finished) setMounted(false);
      });
    }
  }, [visible]);

  const onSheetLayout = (e: LayoutChangeEvent) => {
    sheetHeightRef.current = e.nativeEvent.layout.height;
    if (pendingOpenRef.current) {
      pendingOpenRef.current = false;
      open(offscreen());
    }
  };

  return { mounted, backdropOpacity, sheetTranslateY, onSheetLayout };
}
