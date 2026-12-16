import { useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, {
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { BlurView } from 'expo-blur';
import { colors } from '../../shared';
import { t } from '../../shared/locale';
import type { BlinkState } from '../../hooks/useBlinkPhase';
import { blinkCovers, BLINK_BLUR_MS, BLINK_COUNTDOWN_STEP_MS, BLINK_SHORT_BLUR_MS, BLINK_SHORT_UNBLUR_MS, BLINK_UNBLUR_MS } from '@shared/game/blink';
import { blinkDigitSize, blinkPromptSize, GAME_HUD_MAX_FONT_MULT } from '../../styles/webType';

// Blink round blur over the pano plus the centered text. Web parity, value
// for value: the blurred canvas/iframe in customStreetView.js / streetView.js
// and components/blink/BlinkCountdown.js + styles/blink.css. Covers the pano in
// every phase but the reveal and the answer (blinkCovers); it eases off and
// back on like web's blinkPanoTransition. The tint keeps the pano unreadable even where
// Android blur degrades (the one deliberate difference from web's blur filter).
const EASE_OUT = Easing.bezier(0, 0, 0.58, 1); // CSS `ease-out`
const EASE_IN_OUT = Easing.bezier(0.42, 0, 0.58, 1); // CSS `ease-in-out`
const EASE_IN = Easing.bezier(0.42, 0, 1, 1); // CSS `ease-in`
// blink.css: cubic-bezier(0.2, 0.8, 0.2, 1) on the digit.
const POP_EASING = Easing.bezier(0.2, 0.8, 0.2, 1);
// blink.css .blink-center__prompt / --out.
const PROMPT_IN_EASING = Easing.bezier(0.22, 1, 0.36, 1);
const PROMPT_IN_MS = 450;
const PROMPT_IN_DELAY_MS = 80;
const PROMPT_OUT_MS = 260;
const RM = ReduceMotion.Never;

// One countdown digit, remounted per step (keyed by count) like web's keyed
// <span>. Ports @keyframes blinkDigitPop over BLINK_COUNTDOWN_STEP_MS:
//   0% { opacity 0, scale 1.6 } 30% { 1, 1 } 80% { 1, 1 } 100% { 0, 0.9 }
// CSS applies the timing function per keyframe segment, so each leg eases on
// its own. Ends at opacity 0 (web's `both` fill) so the step boundary never
// flashes the old digit back in.
function BlinkDigit({ count, size }: { count: number; size: number }) {
  const opacity = useSharedValue(0);
  const scale = useSharedValue(1.6);
  useEffect(() => {
    const step = BLINK_COUNTDOWN_STEP_MS;
    const inMs = step * 0.3;
    const holdMs = step * 0.5;
    const outMs = step * 0.2;
    opacity.value = withSequence(
      withTiming(1, { duration: inMs, easing: POP_EASING }),
      withTiming(1, { duration: holdMs }),
      withTiming(0, { duration: outMs, easing: POP_EASING }),
    );
    scale.value = withSequence(
      withTiming(1, { duration: inMs, easing: POP_EASING }),
      withTiming(1, { duration: holdMs }),
      withTiming(0.9, { duration: outMs, easing: POP_EASING }),
    );
    // Mount-only: a new count is a new component (key), not a prop change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const style = useAnimatedStyle(() => ({ opacity: opacity.value, transform: [{ scale: scale.value }] }));
  return (
    <Animated.Text
      style={[styles.text, { fontSize: size, lineHeight: Math.round(size * 1.1) }, style]}
      maxFontSizeMultiplier={GAME_HUD_MAX_FONT_MULT}
      accessibilityRole="timer"
    >
      {count}
    </Animated.Text>
  );
}

// "Time's up! Make your guess". Ports @keyframes blinkPromptIn (450ms after
// 80ms): from { opacity 0, translateY(12px) scale(0.96) } to { none }, and
// blinkPromptOut (260ms ease-in): to { opacity 0, translateY(-6px) scale(0.98) }.
// progress runs 0 -> 1 in and 1 -> 2 out; the host unmounts it after the out.
function BlinkPrompt({ size, shown }: { size: number; shown: boolean }) {
  const progress = useSharedValue(0);
  useEffect(() => {
    if (shown) {
      progress.value = withDelay(PROMPT_IN_DELAY_MS, withTiming(1, { duration: PROMPT_IN_MS, easing: PROMPT_IN_EASING }));
    } else {
      progress.value = withTiming(2, { duration: PROMPT_OUT_MS, easing: EASE_IN });
    }
  }, [shown, progress]);
  const style = useAnimatedStyle(() => {
    const p = progress.value;
    if (p <= 1) {
      return { opacity: p, transform: [{ translateY: (1 - p) * 12 }, { scale: 0.96 + 0.04 * p }] };
    }
    const o = p - 1;
    return { opacity: 1 - o, transform: [{ translateY: -6 * o }, { scale: 1 - 0.02 * o }] };
  });
  return (
    <Animated.Text
      style={[styles.text, { fontSize: size, lineHeight: Math.round(size * 1.1) }, style]}
      maxFontSizeMultiplier={GAME_HUD_MAX_FONT_MULT}
      accessibilityLiveRegion="polite"
    >
      {t('blinkGuessNow')}
    </Animated.Text>
  );
}

// mapOpen: the guess map sheet is open. Web parity (blink.css, narrow layout):
// the prompt fades out while it is open and comes back when it closes.
export default function BlinkVeil({ blink, hasGuess, mapOpen = false }: { blink: BlinkState; hasGuess: boolean; mapOpen?: boolean }) {
  const covered = blinkCovers(blink);
  const { width, height } = useWindowDimensions();
  const opacity = useSharedValue(covered ? 1 : 0);
  // Web parity (blinkPanoTransition): the veil eases off into the reveal and
  // at the guess, and eases back on after the reveal. Covering from anything
  // else (a new round's loading) snaps, so a fresh pano never shows through a
  // half-faded veil. A reveal shorter than the ease (blink.shortEase, 0.1s)
  // uses the short eases, as web's blinkPanoTransition does.
  const prevPhaseRef = useRef(blink?.phase);
  useEffect(() => {
    const fromReveal = prevPhaseRef.current === 'reveal';
    prevPhaseRef.current = blink?.phase;
    if (blink?.shortEase) {
      opacity.value = covered
        ? withTiming(1, { duration: BLINK_SHORT_BLUR_MS, easing: EASE_IN_OUT, reduceMotion: RM })
        : withTiming(0, { duration: BLINK_SHORT_UNBLUR_MS, easing: EASE_OUT, reduceMotion: RM });
    } else if (!covered) {
      opacity.value = withTiming(0, { duration: BLINK_UNBLUR_MS, easing: EASE_OUT, reduceMotion: RM });
    } else if (fromReveal) {
      opacity.value = withTiming(1, { duration: BLINK_BLUR_MS, easing: EASE_IN_OUT, reduceMotion: RM });
    } else {
      opacity.value = 1;
    }
  }, [covered, blink?.phase, blink?.shortEase, opacity]);
  // Web parity (BlinkCountdown.js): the prompt stays mounted for its fade-out.
  const promptShown = blink?.phase === 'blurred' && !hasGuess && !mapOpen;
  const [promptMounted, setPromptMounted] = useState(false);
  useEffect(() => {
    if (promptShown) {
      setPromptMounted(true);
      return;
    }
    const timer = setTimeout(() => setPromptMounted(false), PROMPT_OUT_MS);
    return () => clearTimeout(timer);
  }, [promptShown]);
  const style = useAnimatedStyle(() => ({ opacity: opacity.value }));

  if (!blink) return null;
  return (
    <>
      {/* Swallows touches while covered so the blurred pano can't be dragged
          (web sets pointer-events:none on the pano while blurred). The veil's
          container holds only the pano, so no control is ever blocked. */}
      <Animated.View style={[StyleSheet.absoluteFill, style]} pointerEvents={covered ? 'auto' : 'none'}>
        <BlurView
          intensity={100}
          tint="dark"
          experimentalBlurMethod="dimezisBlurView"
          style={StyleSheet.absoluteFill}
        />
        <View style={[StyleSheet.absoluteFill, styles.tint]} />
      </Animated.View>
      {/* Text sits outside the veil's fade, as on web (.blink-center is its
          own layer, not part of the blurred pano). */}
      <View style={styles.center} pointerEvents="none">
        {blink.phase === 'countdown' && (
          <BlinkDigit key={`${blink.run}:${blink.count}`} count={blink.count} size={blinkDigitSize(width, height)} />
        )}
      </View>
      {/* .blink-center--prompt: upper third, padding-top 18vh. A '%' padding
          in RN resolves against WIDTH, which put it at ~8vh on a phone. */}
      <View style={[styles.upper, { paddingTop: Math.round(height * 0.18) }]} pointerEvents="none">
        {(promptShown || promptMounted) && <BlinkPrompt size={blinkPromptSize(width, height)} shown={promptShown} />}
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  tint: { backgroundColor: Platform.OS === 'android' ? 'rgba(0,0,0,0.75)' : 'rgba(0,0,0,0.4)' },
  center: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
  upper: { ...StyleSheet.absoluteFill, alignItems: 'center', paddingHorizontal: 16 },
  text: {
    color: colors.white,
    // Web: .blink-center__digit/__prompt are font-weight 900 Lexend.
    fontFamily: 'Lexend-Black',
    textAlign: 'center',
    textShadowColor: 'rgba(0,0,0,0.6)',
    textShadowRadius: 24,
    textShadowOffset: { width: 0, height: 4 },
  },
});
