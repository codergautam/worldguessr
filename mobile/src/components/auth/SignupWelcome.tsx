import { useEffect, useRef, useState } from 'react';
import { Image, StyleSheet, Text } from 'react-native';
import Animated, { Easing, FadeIn, Keyframe, ReduceMotion } from 'react-native-reanimated';
import { t } from '../../shared';
import ConfettiBurst from '../onboarding/ConfettiBurst';
import { CARD, INK } from './loginTheme';

const reveal = new Keyframe({
  0: { opacity: 0, transform: [{ translateY: 8 }, { scale: 0.96 }] },
  100: { opacity: 1, transform: [{ translateY: 0 }, { scale: 1 }], easing: Easing.out(Easing.cubic) },
}).delay(135).duration(340).reduceMotion(ReduceMotion.Never);

interface Props {
  onFinish: () => void;
}

// Cover the existing form without changing the card's measured height.
export default function SignupWelcome({ onFinish }: Props) {
  const [bounds, setBounds] = useState<{ width: number; height: number }>();
  const finish = useRef(onFinish);
  finish.current = onFinish;

  useEffect(() => {
    const timer = setTimeout(() => finish.current(), 1400);
    return () => clearTimeout(timer);
  }, []);

  return (
    <Animated.View
      accessibilityViewIsModal
      entering={FadeIn.duration(180).reduceMotion(ReduceMotion.Never)}
      style={styles.welcome}
      onLayout={event => setBounds(event.nativeEvent.layout)}
    >
      {bounds && <ConfettiBurst trigger={1} count={16} bounds={bounds} />}
      <Animated.View entering={reveal} style={styles.content}>
        <Image alt="" fadeDuration={0} source={require('../../../assets/adaptive-icon.png')} style={styles.globe} />
        <Text accessibilityLiveRegion="polite" adjustsFontSizeToFit numberOfLines={1} style={styles.title}>
          {t('welcomeTitle')}
        </Text>
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  welcome: {
    ...StyleSheet.absoluteFill,
    backgroundColor: CARD,
    justifyContent: 'center',
    overflow: 'hidden',
    borderRadius: 24,
  },
  content: { alignItems: 'center', paddingHorizontal: 18, gap: 4 },
  globe: { width: 88, height: 88 },
  title: { fontFamily: 'JockeyOne', fontSize: 30, color: INK },
});
