import { useEffect, useRef, useState } from 'react';
import { Animated, useWindowDimensions, type LayoutChangeEvent } from 'react-native';

/**
 * Open/close motion for a bottom sheet inside a transparent `<Modal
 * animationType="none">`: the dim backdrop fades in place while only the sheet
 * slides, and the Modal stays mounted until the slide-out has finished. Same
 * timings as AccountSelectSheet.
 */
export default function useSheetTransition(visible: boolean) {
  const { height } = useWindowDimensions();
  const [mounted, setMounted] = useState(visible);
  const backdropOpacity = useRef(new Animated.Value(0)).current;
  const sheetTranslateY = useRef(new Animated.Value(height)).current;
  const sheetHeightRef = useRef(0);
  const mountedRef = useRef(mounted);
  mountedRef.current = mounted;

  useEffect(() => {
    // Start and end fully below the screen edge: the measured sheet height
    // when known, else the whole window, plus slack for the shadow.
    const offscreen = (sheetHeightRef.current || height) + 24;
    if (visible) {
      setMounted(true);
      sheetTranslateY.setValue(offscreen);
      Animated.parallel([
        Animated.timing(backdropOpacity, { toValue: 1, duration: 180, useNativeDriver: true }),
        Animated.spring(sheetTranslateY, { toValue: 0, damping: 24, stiffness: 280, useNativeDriver: true }),
      ]).start();
    } else if (mountedRef.current) {
      Animated.parallel([
        Animated.timing(backdropOpacity, { toValue: 0, duration: 160, useNativeDriver: true }),
        Animated.timing(sheetTranslateY, { toValue: offscreen, duration: 220, useNativeDriver: true }),
      ]).start(({ finished }) => {
        // A reopen during the slide-out stops this animation unfinished.
        if (finished) setMounted(false);
      });
    }
  }, [visible]);

  const onSheetLayout = (e: LayoutChangeEvent) => {
    sheetHeightRef.current = e.nativeEvent.layout.height;
  };

  return { mounted, backdropOpacity, sheetTranslateY, onSheetLayout };
}
