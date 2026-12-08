/**
 * The Quizzes page: web's phone layout (components/quiz/QuizzesPage.js and the
 * narrow rules in styles/quiz.css). The modes are plain rows on the home wash,
 * a plate marks the opened one, and a tap opens the mode's card as a bottom
 * sheet with a live preview, the region and Play. Everything comes from the
 * catalog (@shared/modes), so a new mode appears here with no code.
 */
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated, BackHandler, Easing, PanResponder, ScrollView, StyleSheet, Text, View, useWindowDimensions,
  type StyleProp, type ViewProps, type ViewStyle,
} from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import { useFocusEffect, useRouter } from 'expo-router';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import Ionicons from '@expo/vector-icons/Ionicons';
import { REGIONS } from '@shared/modes/catalog';
import {
  HUB_GROUPS, HUB_ORDER, MODE_LABEL_KEYS, MODE_PROMPT_KEYS, fmtBest, groupKey, maxBest, quizKey, quizOf, regionKey,
} from '@shared/modes/client';
import SiteBackground from '../../src/components/SiteBackground';
import BackButton from '../../src/components/ui/BackButton';
import WgWordmark from '../../src/components/ui/WgWordmark';
import { Pressable } from '../../src/components/ui/SfxPressable';
import { HubPreview, HubTile } from '../../src/components/quiz/hubTiles';
import { colors, t } from '../../src/shared';
import { haptics } from '../../src/services/haptics';
import { runGameInterstitial } from '../../src/services/ads';
import { readBests, readHubChoices, saveIslands, saveRegion, type QuizBests } from '../../src/services/quizStore';
import { useSiteAccent } from '../../src/store/siteBackgroundStore';
import { spacing } from '../../src/styles/theme';
import { GAME_HUD_MAX_FONT_MULT } from '../../src/styles/webType';

// Web's easings (styles/quiz.css --qh-ease-*).
const EASE_OUT = Easing.bezier(0.22, 1, 0.36, 1);
const EASE_SPRING = Easing.bezier(0.3, 1.3, 0.5, 1);
const EASE_CARD = Easing.bezier(0.22, 0.9, 0.28, 1);
const EASE_AWAY = Easing.bezier(0.4, 0, 0.9, 0.6);
const EASE_IN = Easing.bezier(0.55, 0, 1, 0.45);
// How long the page's exit plays before the next screen (the kit's QUIZ_EXIT_MS).
const EXIT_MS = 560;

const DIM = 'rgba(255, 255, 255, 0.78)';
const SOFT = 'rgba(255, 255, 255, 0.85)';
const GOLD = '#ffd700';
// A region word's side padding (web: --qh-chip-pad on a phone).
const REGION_PAD = 9;

type Rgb = [number, number, number];
function channels(color: string): Rgb {
  const hex = /^#([0-9a-f]{6})$/i.exec(color);
  if (hex) return [0, 2, 4].map((i) => parseInt(hex[1].slice(i, i + 2), 16)) as Rgb;
  const n = color.match(/[\d.]+/g) ?? [];
  return [Number(n[0]) || 0, Number(n[1]) || 0, Number(n[2]) || 0];
}
const mix = (base: Rgb, over: Rgb, a: number): Rgb => base.map((c, i) => Math.round(c * (1 - a) + over[i] * a)) as Rgb;
const rgb = (c: Rgb, a = 1) => `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${a})`;

// Back plays the entrance in reverse; Play is a launch: the rail leaves and the
// sheet swells into the round.
type Phase = 'in' | 'leaving' | 'launch';
type Move = { ms: number; delay: number };

/** A part of the page: in from the left (web's quizHubSlideIn), out the same way. */
function Slide({ shown, from = -28, to = -36, enter, exit, style, children, ...rest }: ViewProps & {
  shown: boolean; from?: number; to?: number; enter: Move; exit: Move; style?: StyleProp<ViewStyle>;
}) {
  const v = useRef(new Animated.Value(0)).current;
  const still = useReducedMotion();
  const move = shown ? enter : exit;
  useEffect(() => {
    const anim = Animated.timing(v, {
      toValue: shown ? 1 : 0,
      duration: still ? 0 : move.ms,
      delay: still ? 0 : move.delay,
      easing: shown ? EASE_OUT : EASE_IN,
      useNativeDriver: true,
    });
    anim.start();
    return () => anim.stop();
  }, [v, shown, still, move.ms, move.delay]);
  return (
    <Animated.View
      {...rest}
      style={[style, { opacity: v, transform: [{ translateX: v.interpolate({ inputRange: [0, 1], outputRange: [shown ? from : to, 0] }) }] }]}
    >
      {children}
    </Animated.View>
  );
}

/** A row's tile: the marked one tips over with a small spring. */
function RowTile({ on, size, children }: { on: boolean; size: number; children: React.ReactNode }) {
  const v = useRef(new Animated.Value(on ? 1 : 0)).current;
  useEffect(() => {
    Animated.timing(v, { toValue: on ? 1 : 0, duration: 350, easing: EASE_SPRING, useNativeDriver: true }).start();
  }, [v, on]);
  return (
    <Animated.View
      style={[styles.tile, {
        width: size,
        height: size,
        transform: [
          { scale: v.interpolate({ inputRange: [0, 1], outputRange: [1, 1.05] }) },
          { rotate: v.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '-3deg'] }) },
        ],
      }]}
    >
      {children}
    </Animated.View>
  );
}

export default function QuizHubScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const accent = useSiteAccent();
  const { width, height } = useWindowDimensions();
  const [bests, setBests] = useState<QuizBests>({});
  const [region, setRegion] = useState('all');
  const [islands, setIslands] = useState(false);
  // The shown mode keeps the sheet's content through its close.
  const [mode, setMode] = useState(HUB_ORDER[0]);
  const [open, setOpen] = useState(false);
  // A row is marked once one was opened.
  const [marked, setMarked] = useState(false);
  const [phase, setPhase] = useState<Phase>('in');
  const still = useReducedMotion();
  const launch = useRef(new Animated.Value(0)).current;
  const exitTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const launchingRef = useRef(false);

  // Web's sizes: phones, short phones (max-height 700) and portrait tablets.
  const tablet = width >= 600 && height > width;
  const short = height <= 700;
  const m = {
    padH: tablet ? 40 : 16,
    title: tablet ? 72 : short ? 44 : 56,
    row: tablet ? 100 : short ? 84 : 104,
    tile: tablet ? 60 : short ? 54 : 62,
    name: tablet ? 30 : short ? 23 : 24,
    sub: 16,
    gap: short ? 10 : 12,
    // the sheet (web: clamp(30px, 8.8vw, 40px) for the question)
    ask: short ? 28 : Math.min(40, Math.max(30, width * 0.088)),
    lede: short ? 15 : 16,
    playPad: short ? 12 : 16,
    playText: short ? 21 : 24,
  };
  const sheetH = short ? height - insets.top - 56 : Math.min(height - insets.top - 64, 680);
  const closedY = sheetH + 24;
  const closedYRef = useRef(closedY);
  closedYRef.current = closedY;
  const sheetY = useRef(new Animated.Value(closedY)).current;

  // The marked row's plate follows an equipped background (web: --qh-plate).
  const tones = useMemo(() => {
    const wash = channels(accent.gradient[0]);
    const top = mix([14, 18, 14], wash, 0.3);
    const bottom = mix([8, 12, 8], wash, 0.08);
    return { plate: [rgb(top), rgb(bottom)] as const };
  }, [accent]);

  // The regions are plain words; a white rule slides under the chosen one
  // (web: .quizzesPage__pill). The words wrap, so the rule has a row too.
  const regionAt = useRef<Record<string, { x: number; y: number; w: number; h: number }>>({});
  const rule = useRef({ x: new Animated.Value(0), y: new Animated.Value(0), w: new Animated.Value(0), on: new Animated.Value(0) }).current;
  const regionRef = useRef(region);
  regionRef.current = region;
  const placeRule = useCallback((jump: boolean) => {
    const at = regionAt.current[regionRef.current];
    if (!at) return;
    if (jump || still) {
      rule.x.setValue(at.x);
      rule.y.setValue(at.y + at.h);
      rule.w.setValue(at.w);
      rule.on.setValue(1);
      return;
    }
    // layout values (left, top, width): not for the native driver
    Animated.parallel([
      Animated.timing(rule.x, { toValue: at.x, duration: 500, easing: EASE_SPRING, useNativeDriver: false }),
      Animated.timing(rule.y, { toValue: at.y + at.h, duration: 500, easing: EASE_SPRING, useNativeDriver: false }),
      Animated.timing(rule.w, { toValue: at.w, duration: 350, easing: EASE_OUT, useNativeDriver: false }),
    ]).start();
  }, [rule, still]);
  useEffect(() => placeRule(false), [region, placeRule]);

  // Back from a run: the page plays its entrance again, the sheet is shut and
  // the run's new best is on the row.
  useFocusEffect(useCallback(() => {
    launchingRef.current = false;
    sheetY.setValue(closedYRef.current);
    launch.setValue(0);
    setOpen(false);
    setPhase('in');
    readBests().then(setBests);
    readHubChoices().then((c) => {
      setRegion(c.region);
      setIslands(c.islands);
    });
    return () => {
      if (exitTimer.current) clearTimeout(exitTimer.current);
    };
  }, [sheetY, launch]));

  // ---- the plate ----
  const rows = useRef<Record<string, { y: number; h: number }>>({});
  const markerY = useRef(new Animated.Value(0)).current;
  const markerOn = useRef(new Animated.Value(0)).current;
  const [markerH, setMarkerH] = useState(0);
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const placeMarker = useCallback((jump: boolean) => {
    const row = rows.current[modeRef.current];
    if (!row) return;
    setMarkerH(row.h);
    if (jump) markerY.setValue(row.y);
    else Animated.timing(markerY, { toValue: row.y, duration: 500, easing: EASE_SPRING, useNativeDriver: true }).start();
  }, [markerY]);
  useEffect(() => placeMarker(false), [mode, placeMarker]);
  useEffect(() => {
    Animated.timing(markerOn, { toValue: marked ? 1 : 0, duration: 300, useNativeDriver: true }).start();
  }, [marked, markerOn]);

  // ---- the sheet: swipe down, the scrim, the close button or Back close it ----
  useEffect(() => {
    Animated.timing(sheetY, open
      ? { toValue: 0, duration: 500, easing: EASE_CARD, useNativeDriver: true }
      : { toValue: closedY, duration: 380, easing: EASE_AWAY, useNativeDriver: true }).start();
  }, [open, closedY, sheetY]);
  const openSheet = (id: string) => {
    if (phase !== 'in') return;
    haptics.light();
    setMode(id);
    setMarked(true);
    setOpen(true);
  };
  const closeSheet = useCallback(() => {
    setOpen(false);
  }, []);
  // Back closes the sheet; with no sheet it plays the page's exit, then leaves.
  const back = useCallback(() => {
    if (open) {
      closeSheet();
      return;
    }
    if (phase !== 'in') return;
    if (still) {
      router.back();
      return;
    }
    setPhase('leaving');
    exitTimer.current = setTimeout(() => router.back(), EXIT_MS);
  }, [open, phase, still, closeSheet, router]);
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      back();
      return true;
    });
    return () => sub.remove();
  }, [back]);
  const pan = useMemo(() => {
    const settle = () => Animated.timing(sheetY, { toValue: 0, duration: 250, easing: EASE_OUT, useNativeDriver: true }).start();
    return PanResponder.create({
      onMoveShouldSetPanResponder: (_, g) => g.dy > 6 && Math.abs(g.dy) > Math.abs(g.dx),
      onPanResponderMove: (_, g) => sheetY.setValue(Math.max(0, g.dy)),
      onPanResponderRelease: (_, g) => {
        if (g.dy > 120 || (g.dy > 36 && g.vy > 0.55)) closeSheet();
        else settle();
      },
      onPanResponderTerminate: settle,
    });
  }, [sheetY, closeSheet]);

  const spec = quizOf(mode);
  const [bestPre, bestPost] = t('quizBest', { score: '\u0001' }).split('\u0001');
  // The word alone, for the line above a row's number (web: .quizzesPage__metaLabel).
  const bestWord = `${bestPre}${bestPost}`.trim();
  // The most a run of the opened mode can score (null for a race: its record is a time).
  const sheetMax = maxBest(mode);

  const play = async () => {
    if (launchingRef.current || !spec) return;
    launchingRef.current = true;
    haptics.medium();
    // Never navigate underneath a full-screen ad (as Singleplayer on home), and
    // never show one while the sheet is still closing: the sheet stays up
    // under the ad and goes with the push.
    await runGameInterstitial('singleplayer').catch(() => {});
    const go = () => router.push({
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      pathname: '/quiz/[mode]' as any,
      params: { mode, region: spec.supportsRegion ? region : 'all', islands: spec.race && islands ? '1' : '0' },
    });
    if (still) {
      go();
      return;
    }
    // The launch: the rail leaves and the sheet swells into the round. The
    // page is put back when the screen has focus again.
    setPhase('launch');
    Animated.timing(launch, { toValue: 1, duration: 500, easing: EASE_IN, useNativeDriver: true }).start();
    exitTimer.current = setTimeout(go, EXIT_MS);
  };

  // Each part's way out (web: styles/quiz.css, "exits"). Leaving goes bottom-up.
  const shown = phase === 'in';
  const n = HUB_ORDER.length;
  const rowExit = (i: number): Move => (phase === 'launch' ? { ms: 300, delay: 0 } : { ms: 260, delay: 80 + Math.min(n - 1 - i, 5) * 35 });

  return (
    <View style={styles.container}>
      <SiteBackground style={StyleSheet.absoluteFillObject} />
      <View style={styles.darkOverlay} />
      {/* The home menu's own wash (home.tsx). */}
      <Slide
        shown={shown}
        from={-60}
        to={-60}
        enter={{ ms: 600, delay: 0 }}
        exit={phase === 'launch' ? { ms: 400, delay: 100 } : { ms: 300, delay: 240 }}
        style={StyleSheet.absoluteFillObject}
        pointerEvents="none"
      >
        <LinearGradient colors={accent.gradient} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={StyleSheet.absoluteFillObject} />
      </Slide>

      <SafeAreaView style={styles.flex} edges={['top', 'left', 'right']}>
        <View style={styles.topBar}>
          <BackButton onPress={back} />
          <WgWordmark size="sm" style={styles.wordmark} />
        </View>

        <ScrollView
          contentContainerStyle={[styles.rail, { paddingHorizontal: m.padH, paddingBottom: insets.bottom + 24 }]}
          showsVerticalScrollIndicator={false}
        >
          <Slide shown={shown} enter={{ ms: 550, delay: 80 }} exit={phase === 'launch' ? { ms: 300, delay: 0 } : { ms: 260, delay: 220 }}>
            <Text maxFontSizeMultiplier={GAME_HUD_MAX_FONT_MULT} style={[styles.title, { fontSize: m.title, lineHeight: m.title }]}>
              {t('quizModes')}
            </Text>
          </Slide>
          <View style={styles.modes}>
            <Animated.View
              pointerEvents="none"
              style={[styles.marker, { height: markerH, opacity: markerOn, transform: [{ translateY: markerY }] }]}
            >
              <Slide shown={shown} from={0} enter={{ ms: 400, delay: 200 }} exit={rowExit(HUB_ORDER.indexOf(mode))} style={styles.flex}>
                <View style={[styles.markerPlate, { borderColor: accent.primary }]}>
                  <LinearGradient colors={tones.plate} start={{ x: 0.35, y: 0 }} end={{ x: 0.65, y: 1 }} style={StyleSheet.absoluteFillObject} />
                </View>
              </Slide>
            </Animated.View>
            {HUB_GROUPS.map((group, g) => (
              <Fragment key={group ?? 'all'}>
                {group && (
                  <Slide shown={shown} enter={{ ms: 550, delay: 120 + Math.min(g, 10) * 35 }} exit={rowExit(g)}>
                    <Text maxFontSizeMultiplier={GAME_HUD_MAX_FONT_MULT} style={[styles.groupHead, g > 0 && styles.groupHeadNext]}>
                      {t(groupKey(group))}
                    </Text>
                  </Slide>
                )}
                {HUB_ORDER.filter((id) => !group || quizOf(id)?.group === group).map((id) => {
                  const on = id === mode;
                  const color = on ? colors.white : DIM;
                  const i = HUB_ORDER.indexOf(id);
                  return (
                    <Slide
                      key={id}
                      shown={shown}
                      enter={{ ms: 550, delay: 140 + Math.min(i, 10) * 35 }}
                      exit={rowExit(i)}
                      onLayout={(e) => {
                        rows.current[id] = { y: e.nativeEvent.layout.y, h: e.nativeEvent.layout.height };
                        if (on) placeMarker(true);
                      }}
                    >
                    <Pressable
                      sfx="ui"
                      onPress={() => openSheet(id)}
                      accessibilityRole="button"
                      accessibilityLabel={t(MODE_LABEL_KEYS[id])}
                      style={({ pressed }) => [styles.row, { minHeight: m.row }, pressed && styles.rowPressed]}
                    >
                      <RowTile on={on} size={m.tile}>
                        <HubTile mode={id} size={m.tile} color={color} />
                      </RowTile>
                      <View style={styles.rowText}>
                        <View style={styles.rowTop}>
                          <Text maxFontSizeMultiplier={GAME_HUD_MAX_FONT_MULT} style={[styles.rowName, { fontSize: m.name, lineHeight: m.name * 1.25, color }]} numberOfLines={1}>
                            {t(MODE_LABEL_KEYS[id])}
                          </Text>
                          {bests[id] > 0 && (
                            <View style={styles.rowRecord}>
                              <Text maxFontSizeMultiplier={GAME_HUD_MAX_FONT_MULT} style={styles.rowBestLabel}>{bestWord}</Text>
                              <Text maxFontSizeMultiplier={GAME_HUD_MAX_FONT_MULT} style={styles.rowBest}>{fmtBest(id, bests[id])}</Text>
                            </View>
                          )}
                        </View>
                        <Text maxFontSizeMultiplier={GAME_HUD_MAX_FONT_MULT} style={[styles.rowSub, { fontSize: m.sub, lineHeight: m.sub * 1.3 }]} numberOfLines={2}>
                          {t(MODE_PROMPT_KEYS[id])}
                        </Text>
                      </View>
                      <Ionicons name="chevron-forward" size={18} color="rgba(255, 255, 255, 0.5)" />
                    </Pressable>
                    </Slide>
                  );
                })}
              </Fragment>
            ))}
          </View>
        </ScrollView>
      </SafeAreaView>

      <Animated.View
        pointerEvents={open ? 'auto' : 'none'}
        style={[styles.scrim, { opacity: sheetY.interpolate({ inputRange: [0, closedY], outputRange: [1, 0], extrapolate: 'clamp' }) }]}
      >
        <Pressable style={styles.flex} sfx="none" onPress={closeSheet} accessibilityLabel={t('close')} />
      </Animated.View>
      <View style={styles.sheetDock} pointerEvents="box-none">
        <Animated.View
          {...pan.panHandlers}
          pointerEvents={open ? 'auto' : 'none'}
          accessibilityViewIsModal={open}
          style={[styles.sheetShadow, {
            height: sheetH,
            opacity: launch.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }),
            transform: [{ translateY: sheetY }, { scale: launch.interpolate({ inputRange: [0, 1], outputRange: [1, 1.06] }) }],
          }]}
        >
          {spec && (
            <View style={styles.sheet}>
              <View style={[styles.sheetBody, { gap: m.gap, paddingBottom: 18 + insets.bottom }]}>
                <View style={styles.grab} />
                {/* a small label: the question below is the sheet's title */}
                <View style={[styles.sheetHead, { minHeight: short ? 36 : 40 }]}>
                  <View style={[styles.tile, styles.headTile]}>
                    <HubTile mode={mode} size={30} color={SOFT} />
                  </View>
                  <Text maxFontSizeMultiplier={GAME_HUD_MAX_FONT_MULT} style={styles.sheetName} numberOfLines={1}>
                    {t(MODE_LABEL_KEYS[mode])}
                  </Text>
                  <Pressable onPress={closeSheet} style={styles.close} accessibilityLabel={t('close')}>
                    <Ionicons name="close" size={22} color={colors.white} />
                  </Pressable>
                </View>

                <View style={[styles.stage, { minHeight: short ? 0 : 120 }]}>
                  {/* A preview mounts the first time a sheet opens. */}
                  {marked && <HubPreview mode={mode} region={region} on={open} />}
                </View>

                <View style={styles.about}>
                  <Text maxFontSizeMultiplier={GAME_HUD_MAX_FONT_MULT} style={[styles.ask, { fontSize: m.ask, lineHeight: m.ask * 1.06 }]}>
                    {t(MODE_PROMPT_KEYS[mode])}
                  </Text>
                  <Text maxFontSizeMultiplier={GAME_HUD_MAX_FONT_MULT} style={[styles.lede, { fontSize: m.lede, lineHeight: m.lede * 1.45 }]}>
                    {t(quizKey(mode, 'Tagline'))}
                  </Text>
                  {bests[mode] > 0 && (
                    <Text maxFontSizeMultiplier={GAME_HUD_MAX_FONT_MULT} style={styles.sheetBest}>
                      {bestPre}<Text style={styles.sheetBestScore}>{fmtBest(mode, bests[mode])}</Text>
                      {sheetMax ? <Text style={styles.sheetBestOf}> / {sheetMax.toLocaleString()}</Text> : null}{bestPost}
                    </Text>
                  )}
                </View>

                {spec.supportsRegion && (
                  <View style={styles.regions}>
                    {REGIONS.map((r: string) => (
                      <Pressable
                        key={r}
                        onPress={() => {
                          haptics.selection();
                          setRegion(r);
                          saveRegion(r);
                        }}
                        onLayout={(e) => {
                          regionAt.current[r] = { x: e.nativeEvent.layout.x, y: e.nativeEvent.layout.y, w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height };
                          if (r === region) placeRule(true);
                        }}
                        accessibilityRole="button"
                        accessibilityState={{ selected: r === region }}
                        style={styles.region}
                      >
                        <Text maxFontSizeMultiplier={GAME_HUD_MAX_FONT_MULT} style={[styles.regionText, r === region && styles.regionTextOn]}>
                          {t(regionKey(r))}
                        </Text>
                      </Pressable>
                    ))}
                    <Animated.View
                      pointerEvents="none"
                      style={[styles.regionRule, { opacity: rule.on, left: Animated.add(rule.x, REGION_PAD), top: Animated.subtract(rule.y, 7), width: Animated.subtract(rule.w, REGION_PAD * 2) }]}
                    />
                  </View>
                )}

                <View style={styles.actions}>
                  <Pressable
                    sfx="ui"
                    onPress={play}
                    accessibilityRole="button"
                    style={({ pressed }) => [styles.play, { paddingVertical: m.playPad }, pressed && styles.pressed]}
                  >
                    <Text maxFontSizeMultiplier={GAME_HUD_MAX_FONT_MULT} style={[styles.playText, { fontSize: m.playText, lineHeight: m.playText * 1.2 }]}>{t('quizPlay')}</Text>
                    <Ionicons name="play" size={m.playText * 0.75} color={colors.white} />
                  </Pressable>
                  {/* A race's one choice: its island nations on the board too. */}
                  {spec.race && (
                    <Pressable
                      onPress={() => {
                        haptics.selection();
                        setIslands(!islands);
                        saveIslands(!islands);
                      }}
                      accessibilityRole="switch"
                      accessibilityState={{ checked: islands }}
                      style={({ pressed }) => [styles.option, pressed && styles.pressed]}
                    >
                      <Ionicons name={islands ? 'checkbox' : 'square-outline'} size={20} color={SOFT} />
                      <Text maxFontSizeMultiplier={GAME_HUD_MAX_FONT_MULT} style={styles.optionText}>{t('quizIslands')}</Text>
                    </Pressable>
                  )}
                </View>
              </View>
            </View>
          )}
        </Animated.View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  flex: { flex: 1 },
  darkOverlay: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0, 0, 0, 0.6)' },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingLeft: spacing.lg,
    paddingTop: spacing.sm,
  },
  wordmark: { marginTop: 2 },

  rail: { width: '100%', maxWidth: 680, alignSelf: 'center', paddingTop: 10, gap: 10 },
  title: {
    marginLeft: 2,
    color: colors.white,
    fontFamily: 'JockeyOne',
    textShadowColor: 'rgba(0, 0, 0, 0.45)',
    textShadowOffset: { width: 2, height: 3 },
    textShadowRadius: 6,
  },
  modes: { gap: 6 },
  groupHead: {
    height: 30,
    paddingLeft: 12,
    paddingBottom: 6,
    textAlignVertical: 'bottom',
    color: 'rgba(255, 255, 255, 0.55)',
    fontFamily: 'Lexend-Medium',
    fontSize: 14,
  },
  groupHeadNext: { marginTop: 8 },
  marker: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    shadowColor: colors.black,
    shadowOffset: { width: 0, height: 14 },
    shadowOpacity: 0.4,
    shadowRadius: 17,
  },
  markerPlate: { flex: 1, overflow: 'hidden', borderRadius: 16, borderWidth: 2 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingVertical: 12,
    paddingLeft: 12,
    paddingRight: 10,
    borderRadius: 16,
  },
  rowPressed: { opacity: 0.8 },
  tile: { alignItems: 'center', justifyContent: 'center' },
  rowText: { flex: 1, gap: 6 },
  rowTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  rowName: {
    flex: 1,
    fontFamily: 'Lexend-SemiBold',
    textShadowColor: 'rgba(0, 0, 0, 0.5)',
    textShadowOffset: { width: 1, height: 1 },
    textShadowRadius: 2,
  },
  // "Best" above the number it names (web: .quizzesPage__meta, a column).
  rowRecord: { alignItems: 'flex-end', gap: 3 },
  rowBestLabel: { color: 'rgba(255, 255, 255, 0.62)', fontFamily: 'Lexend-Medium', fontSize: 11, lineHeight: 13 },
  rowBest: { color: 'rgba(255, 215, 0, 0.8)', fontFamily: 'Lexend-Medium', fontSize: 15, lineHeight: 18, fontVariant: ['tabular-nums'] },
  rowSub: {
    color: 'rgba(255, 255, 255, 0.7)',
    fontFamily: 'Lexend',
    textShadowColor: 'rgba(0, 0, 0, 0.5)',
    textShadowOffset: { width: 1, height: 1 },
    textShadowRadius: 2,
  },

  scrim: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(3, 9, 4, 0.62)' },
  sheetDock: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'flex-end' },
  sheetShadow: {
    width: '100%',
    maxWidth: 560,
    shadowColor: colors.black,
    shadowOffset: { width: 0, height: -18 },
    shadowOpacity: 0.6,
    shadowRadius: 30,
  },
  // A plain dark surface, no border (web: the wide panel's look on the sheet).
  sheet: {
    flex: 1,
    overflow: 'hidden',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    // opaque: the list must not show through
    backgroundColor: 'rgb(12, 14, 13)',
  },
  sheetBody: { flex: 1, paddingTop: 8, paddingHorizontal: 18 },
  grab: { alignSelf: 'center', width: 44, height: 5, marginBottom: -2, borderRadius: 3, backgroundColor: 'rgba(255, 255, 255, 0.28)' },
  sheetHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  headTile: { width: 30, height: 30 },
  sheetName: { flex: 1, color: SOFT, fontFamily: 'Lexend-SemiBold', fontSize: 19 },
  close: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
  },
  stage: { flex: 1 },
  // the question (the map page's title), its line, the record
  about: { gap: 8, alignItems: 'flex-start' },
  ask: {
    color: colors.white,
    fontFamily: 'JockeyOne',
    textShadowColor: 'rgba(0, 0, 0, 0.45)',
    textShadowOffset: { width: 0, height: 4 },
    textShadowRadius: 12,
  },
  lede: { marginTop: -6, color: 'rgba(255, 255, 255, 0.8)', fontFamily: 'Lexend' },
  sheetBest: { color: 'rgba(255, 255, 255, 0.78)', fontFamily: 'Lexend-Medium', fontSize: 16 },
  sheetBestScore: { color: GOLD, fontFamily: 'Lexend-Bold', fontSize: 21, fontVariant: ['tabular-nums'] },
  // " / 50,000": the most a run can score (web: .quizzesPage__of)
  sheetBestOf: { color: 'rgba(255, 255, 255, 0.55)', fontFamily: 'Lexend-Medium', fontSize: 15, fontVariant: ['tabular-nums'] },
  // plain words that wrap; the white rule is one view that slides
  regions: { flexDirection: 'row', flexWrap: 'wrap', marginLeft: -REGION_PAD },
  region: { height: 40, justifyContent: 'center', paddingHorizontal: REGION_PAD },
  regionText: { color: 'rgba(255, 255, 255, 0.72)', fontFamily: 'Lexend-Medium', fontSize: 15 },
  regionTextOn: { color: colors.white },
  regionRule: { position: 'absolute', height: 3, borderRadius: 2, backgroundColor: colors.white },
  // Play fills the row (the map page's green button); a small line under it
  actions: { gap: 4, alignItems: 'center' },
  play: {
    alignSelf: 'stretch',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 14,
    paddingHorizontal: 20,
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: '#56d364',
    backgroundColor: '#3fb950',
    shadowColor: colors.black,
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.35,
    shadowRadius: 12,
    elevation: 6,
  },
  playText: { color: colors.white, fontFamily: 'Lexend-Bold', letterSpacing: 0.4 },
  pressed: { transform: [{ scale: 0.97 }] },
  option: { height: 40, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 12, borderRadius: 10 },
  optionText: { color: SOFT, fontFamily: 'Lexend-Medium', fontSize: 16 },
});
