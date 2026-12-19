import { useEffect, useState } from 'react';
import { Animated, StyleSheet, Text, View } from 'react-native';
import { Image as ExpoImage } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import SiteBackground from '../SiteBackground';
import { MATCHMAKING_VEIL_COLORS } from '../../styles/matchmakingBackdrop';
import { Pressable } from '../ui/SfxPressable';
import { SafeAreaView } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { colors, t } from '../../shared';
import { borderRadius, fontSizes, spacing } from '../../styles/theme';
import MatchCountdown from '../ui/MatchCountdown';
import BackButton from '../ui/BackButton';

/**
 * The single loading/error layer used everywhere a game-y screen needs
 * a "panorama isn't ready yet" cover (per-round loads in GameSurface,
 * the initial location fetch in country guesser, the singleplayer
 * cover in game/[id]). Same visuals: street2 background, dimmer,
 * loader.gif spinner, big "Loading…" text.
 *
 * Pass an `Animated.Value` for `opacity` when the parent drives a fade
 * (e.g. GameSurface's manual round-transition cover). Otherwise leave
 * it at 1 and toggle the parent's mount.
 */
interface Props {
  /** Drive the fade externally — defaults to fully opaque. */
  opacity?: Animated.Value | number;
  /** Caller decides if the overlay should swallow taps. */
  interactive?: boolean;
  /** Empty string hides the spinner row, leaving just the background cover. */
  message?: string;
  /** When set, render the branded match-start ring countdown instead of the
   *  spinner row (casual multiplayer round 1). Fractional seconds remaining. */
  countdown?: number | null;
  /** Local-clock deadline of `countdown`. When set, the cover ticks the
   *  countdown itself every 100ms so its parent screen does not re-render. */
  countdownEndsAt?: number;
  /** When set, the spinner is replaced with an error block + retry. */
  error?: string | null;
  onRetry?: () => void;
  retryLabel?: string;
  /** The multiplayer route owns its Back button above all covers. */
  onBack?: () => void;
}


// expo-image, not RN core: see the note beside the same asset in app/queue.tsx.
const LOADER = require('../../../assets/loader.gif');

export default function GameLoadingOverlay({
  opacity = 1,
  interactive = true,
  message = t('loading'),
  countdown,
  countdownEndsAt,
  error,
  onRetry,
  retryLabel = t('back'),
  onBack,
}: Props) {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (countdownEndsAt == null) return undefined;
    const interval = setInterval(() => setTick((tick) => tick + 1), 100);
    return () => clearInterval(interval);
  }, [countdownEndsAt]);
  const seconds = countdownEndsAt != null && countdown != null
    ? Math.max(0, Math.floor((countdownEndsAt - Date.now()) / 100) / 10)
    : countdown;
  const showCountdown = seconds != null && !error;
  return (
    <Animated.View
      style={[styles.overlay, showCountdown && styles.overlayOnRoot, { opacity }]}
      pointerEvents={interactive ? 'auto' : 'none'}
    >
      <SiteBackground style={StyleSheet.absoluteFill}/>
      {/* Countdown mode is a CONTINUATION OF THE QUEUE SCREEN, so it wears the
          queue's exact veil (shared constant — identical pixels are what make
          the 300ms route cross-fade invisible). Plain loading/error modes are
          mid-game covers, not queue continuations: they keep the flat dim. */}
      {showCountdown ? (
        <LinearGradient
          colors={MATCHMAKING_VEIL_COLORS}
          style={StyleSheet.absoluteFill}
        />
      ) : (
        <View style={styles.dim} />
      )}
      {onBack && (
        <SafeAreaView edges={['top']} style={styles.backSlot} pointerEvents="box-none">
          <BackButton onPress={onBack} />
        </SafeAreaView>
      )}
      <View style={styles.center}>
        {showCountdown ? (
          <MatchCountdown
            seconds={seconds as number}
            label={t('getReady')}
          />
        ) : error ? (
          <>
            <Ionicons name="warning" size={42} color={colors.error} />
            <Text style={styles.errorText}>{error}</Text>
          </>
        ) : message ? (
          <>
            <View style={styles.loadingRow}>
              <ExpoImage source={LOADER} style={styles.spinner} />
              <Text style={styles.loadingText}>{message}</Text>
            </View>
          </>
        ) : null}
        {onRetry && (
          <Pressable
            onPress={onRetry}
            style={({ pressed }) => [styles.retryBtn, pressed && { opacity: 0.85 }]}
          >
            <Text style={styles.retryText}>{retryLabel}</Text>
          </Pressable>
        )}
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFill,
    zIndex: 2000,
    backgroundColor: colors.background,
  },
  // Countdown mode is a continuation of the queue screen and, like it, sits
  // transparent over the root backdrop (app/_layout.tsx): the frames before
  // this cover's own SiteBackground paints show the identical root copy, not
  // the brand green above. Safe because game/[id].tsx holds the scene at
  // opacity 0 for the whole round-1 countdown (sceneOpacity is seeded 0
  // whenever the cover starts shown, and reset to 0 on every 'waiting'), so
  // nothing of the warming panorama can show through. The plain loading and
  // error modes keep the opaque colour: they sit over a live, visible scene.
  overlayOnRoot: {
    backgroundColor: 'transparent',
  },
  dim: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(0,0,0,0.6)',
  },
  // Mirrors GameSurface's `topLeft` so the loading back button sits exactly where
  // the in-game back button does — the overlay's button reads as the same control.
  backSlot: {
    position: 'absolute',
    top: 0,
    left: 0,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
  },
  center: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: spacing.xl,
    gap: spacing.md,
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  spinner: {
    width: 80,
    height: 80,
  },
  loadingText: {
    color: colors.white,
    fontSize: 28,
    fontFamily: 'Lexend-SemiBold',
  },
  errorText: {
    color: colors.white,
    fontSize: fontSizes.md,
    fontFamily: 'Lexend-SemiBold',
    textAlign: 'center',
  },
  retryBtn: {
    backgroundColor: 'rgba(255,255,255,0.1)',
    borderRadius: borderRadius.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    marginTop: spacing.sm,
  },
  retryText: {
    color: colors.white,
    fontFamily: 'Lexend-Medium',
  },
});
