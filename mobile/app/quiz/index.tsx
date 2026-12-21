/**
 * The Quizzes page: web's hub (components/quiz/QuizzesPage.js and the hub
 * rules in styles/quiz.css) in the web's three layouts, chosen from the window
 * by hubLayout. On a phone held upright the modes are plain rows on the home
 * wash, and a tap opens the mode as a bottom
 * sheet with a live preview, Play and the region. On a phone on its side and
 * from 700 wide, the rail and the same panel sit side by side, and a tap on a
 * row shows that mode in the panel. Everything comes from the catalog
 * (@shared/modes), so a new mode appears here with no code.
 */
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert, Animated, BackHandler, Easing, Modal, PanResponder, Platform, ScrollView, StyleSheet, Text, View, useWindowDimensions,
  type LayoutChangeEvent, type StyleProp, type TextStyle, type ViewProps, type ViewStyle,
} from 'react-native';
import Reanimated, { FadeIn as FadeInRows, FadeOut, ReduceMotion } from 'react-native-reanimated';
import type { ScrollViewInstance } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import Ionicons from '@expo/vector-icons/Ionicons';
import { bestId, hubBoard } from '@shared/modes/run';
import { QUIZ_PARTIES } from '@shared/modes/catalog';
import {
  HUB_GROUPS, HUB_ORDER, HUB_LAUNCH_MS, MODE_LABEL_KEYS, leaderboardValue, fmtBest, groupKey, maxBest, quizKey, quizOf,
  defaultRegion, flagSrc, hubAskKeys, isRegionOf, manyRegions, islandOption, playChoice, regionLabel, regionStoreKey, regionsOf, sheetDismissal,
} from '@shared/modes/client';
import QuizRunScreen, { QUIZ_HUB_VEIL } from './[mode]';
import SiteBackground from '../../src/components/SiteBackground';
import BackButton from '../../src/components/ui/BackButton';
import WgWordmark from '../../src/components/ui/WgWordmark';
import { Pressable } from '../../src/components/ui/SfxPressable';
import { SmallNationsDialog } from '../../src/components/quiz/SmallNationsInfo';
import { HubPreview } from '../../src/components/quiz/hubTiles';
import { PartyGameArtwork, quizThumbnail } from '../../src/components/multiplayer/PartyQuizSettings';
import CountryFlag from '../../src/components/CountryFlag';
import { CLOSE_BOX, GROUP_HEAD_H, HUB_MAX_W, HUB_SHORT_LANDSCAPE_H, PANEL_BLEED, RAIL_PAD_V, hubLayout } from '../../src/components/quiz/hubLayout';
import { colors, getCurrentLanguage, t } from '../../src/shared';
import { nameFromCode } from '../../src/shared/data/countryHelpers';
import { logEvent } from '../../src/services/analytics';
import { haptics } from '../../src/services/haptics';
import { runGameInterstitial } from '../../src/services/ads';
import { api } from '../../src/services/api';
import AccountSelectSheet from '../../src/components/auth/AccountSelectSheet';
import { useAuthStore } from '../../src/store/authStore';
import { useQuizCountry } from '../../src/components/quiz/useQuizCountry';
import { readBests, readHubChoices, saveIslands, saveRegion, type QuizBests } from '../../src/services/quizStore';
import { useSiteAccent } from '../../src/store/siteBackgroundStore';
import { useMultiplayerStore, type PartyQuizOptions } from '../../src/store/multiplayerStore';
import { wsService } from '../../src/services/websocket';
import { spacing } from '../../src/styles/theme';
import { GAME_HUD_MAX_FONT_MULT } from '../../src/styles/webType';

// Web's easings (styles/quiz.css --qh-ease-*).
const EASE_OUT = Easing.bezier(0.22, 1, 0.36, 1);
const EASE_LIST = Easing.bezier(0.28, 0.42, 0.34, 1);
const EASE_SPRING = Easing.bezier(0.3, 1.3, 0.5, 1);
const EASE_CARD = Easing.bezier(0.22, 0.9, 0.28, 1);
const EASE_AWAY = Easing.bezier(0.4, 0, 0.9, 0.6);
const EASE_IN = Easing.bezier(0.55, 0, 1, 0.45);
const EASE_LAUNCH = Easing.bezier(0.42, 0, 0.58, 1);
const RULE_WIDTH = 64;
// A slot or a text block that grows or folds (web: 0.32s var(--qh-ease-out)).
const FOLD_MS = 320;
// The sheet's carousel starts this far into its 500ms slide.
const PREVIEW_AFTER_OPEN_MS = 100;
// The hidden globe waits this long after the sheet is up, until the
// preview's cards have been dealt (hubTiles DeckItem: 140ms delay + 600ms
// from PREVIEW_AFTER_OPEN_MS).
const WARM_AFTER_SHEET_MS = 300;
// With the sheet shut, the hidden globe is made once the push into the hub
// is over. It needs about a second to build, so a quick Play still finds it
// ready; the page takes ~0.1s of the UI thread while the rows come in.
const WARM_ON_LIST_MS = 350;

const DIM = 'rgba(255, 255, 255, 0.78)';
const SOFT = 'rgba(255, 255, 255, 0.85)';
// The sheet's surface (opaque: the list must not show through).
const SHEET_BG = 'rgb(12, 14, 13)';
const GOLD = '#ffd700';
// Leaderboard rank discs for the top three: fill, then digit colour.
const MEDALS = [['#ffce56', '#4a3500'], ['#d7dee4', '#2f3a44'], ['#dc955a', '#4a2508']];
// The room between a row's name and its record (web: .quizzesPage__end).
const RECORD_GAP = 12;
// Group heads, for the rail's row fit.
const HEADS = HUB_GROUPS.filter(Boolean).length;

type Rgb = [number, number, number];
function channels(color: string): Rgb {
  const hex = /^#([0-9a-f]{6})$/i.exec(color);
  if (hex) return [0, 2, 4].map((i) => parseInt(hex[1].slice(i, i + 2), 16)) as Rgb;
  const n = color.match(/[\d.]+/g) ?? [];
  return [Number(n[0]) || 0, Number(n[1]) || 0, Number(n[2]) || 0];
}
const mix = (base: Rgb, over: Rgb, a: number): Rgb => base.map((c, i) => Math.round(c * (1 - a) + over[i] * a)) as Rgb;
const rgb = (c: Rgb, a = 1) => `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${a})`;

// Entrances run once per mount. Resetting the shared exit values on return
// reveals the settled hub under the outgoing round.
type Move = { ms: number; delay: number; easing?: typeof EASE_LIST };
const listIn = (delay: number): Move => ({ ms: 550, delay, easing: EASE_LIST });

/** A part of the page: in from the left (web's quizHubSlideIn), out the same way. */
function Slide({ from = -28, to = -36, enter, exit, style, children, ...rest }: ViewProps & {
  from?: number; to?: number; enter: Move; exit: Animated.Value; style?: StyleProp<ViewStyle>;
}) {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const anim = Animated.timing(v, {
      toValue: 1,
      duration: enter.ms,
      delay: enter.delay,
      easing: enter.easing ?? EASE_OUT,
      useNativeDriver: true,
    });
    anim.start();
    return () => anim.stop();
  }, [v, enter.ms, enter.delay, enter.easing]);
  return (
    <Animated.View
      {...rest}
      style={[style, {
        opacity: Animated.multiply(v, Animated.subtract(1, exit)),
        transform: [{ translateX: Animated.add(
          v.interpolate({ inputRange: [0, 1], outputRange: [from, 0] }),
          Animated.multiply(exit, to),
        ) }],
      }]}
    >
      {children}
    </Animated.View>
  );
}

/** The panel beside the rail (web: quizHubCardIn and quizHubLaunch). */
function PanelCard({ launch, style, children }: { launch: Animated.Value; style?: StyleProp<ViewStyle>; children: React.ReactNode }) {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const anim = Animated.timing(v, { toValue: 1, duration: 480, delay: 40, easing: EASE_CARD, useNativeDriver: true });
    anim.start();
    return () => anim.stop();
  }, [v]);
  return (
    <Animated.View
      style={[style, {
        opacity: launch.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }),
        transform: [{ scale: launch.interpolate({ inputRange: [0, 1], outputRange: [1, 1.06] }) }],
      }]}
    >
      <Animated.View
        style={[styles.flex, {
          opacity: v,
          transform: [
            { translateY: v.interpolate({ inputRange: [0, 1], outputRange: [34, 0] }) },
            { scale: v.interpolate({ inputRange: [0, 1], outputRange: [0.97, 1] }) },
          ],
        }]}
      >
        {children}
      </Animated.View>
    </Animated.View>
  );
}

/** A row's tile: the marked one tips over with a small spring. */
function RowTile({ on, size, scale, deg, children }: { on: boolean; size: number; scale: number; deg: number; children: React.ReactNode }) {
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
          { scale: v.interpolate({ inputRange: [0, 1], outputRange: [1, scale] }) },
          { rotate: v.interpolate({ inputRange: [0, 1], outputRange: ['0deg', `${deg}deg`] }) },
        ],
      }]}
    >
      {children}
    </Animated.View>
  );
}

/** The shown row's text moves a little right (web: .quizzesPage__mode--on .quizzesPage__label). */
function Nudge({ on, dx, style, children }: { on: boolean; dx: number; style?: StyleProp<ViewStyle>; children: React.ReactNode }) {
  const v = useRef(new Animated.Value(on ? 1 : 0)).current;
  useEffect(() => {
    Animated.timing(v, { toValue: on ? 1 : 0, duration: 400, easing: EASE_SPRING, useNativeDriver: true }).start();
  }, [v, on]);
  return (
    <Animated.View style={[style, { transform: [{ translateX: v.interpolate({ inputRange: [0, 1], outputRange: [0, dx] }) }] }]}>
      {children}
    </Animated.View>
  );
}

/**
 * A row's name and its record ("Best" over the number). The record gives way
 * before the name is cut: the maximum beside the number goes first, then the
 * whole record (web: .quizzesPage__end, flex 0 1000, and __metaNum). Hidden
 * copies measure the natural widths, so what is shown never feeds back into
 * the measure. `away`: the shown row hands its record to the panel (web:
 * .quizzesPage__mode--on .quizzesPage__meta).
 */
function RowTop({ name, nameStyle, label, num, max, size, away }: {
  name: string; nameStyle: StyleProp<TextStyle>; label: string; num: string | null; max: string | null; size: number; away: boolean;
}) {
  const [room, setRoom] = useState(0);
  const [nat, setNat] = useState({ name: 0, label: 0, num: 0, max: 0 });
  const measure = (k: keyof typeof nat) => (e: LayoutChangeEvent) => {
    const w = e.nativeEvent.layout.width;
    setNat((n) => (n[k] === w ? n : { ...n, [k]: w }));
  };
  const fade = useRef(new Animated.Value(away ? 0 : 1)).current;
  useEffect(() => {
    Animated.timing(fade, { toValue: away ? 0 : 1, duration: 300, easing: EASE_OUT, useNativeDriver: true }).start();
  }, [away, fade]);
  // A name as wide as the row (or cut) leaves no room for any record.
  const fits = (w: number) => room > 0 && nat.name > 0 && nat.name + RECORD_GAP + w <= room - 1;
  const show = num != null && nat.num > 0 && fits(Math.max(nat.label, nat.num));
  const withMax = show && max != null && nat.max > 0 && fits(Math.max(nat.label, nat.num + nat.max));
  const numStyle = [styles.rowBest, { fontSize: size, lineHeight: size * 1.2 }];
  const ofStyle = [styles.rowBestOf, { fontSize: size * 0.72 }];
  return (
    <View style={styles.rowTop} onLayout={(e) => setRoom(e.nativeEvent.layout.width)}>
      <Text maxFontSizeMultiplier={GAME_HUD_MAX_FONT_MULT} style={[nameStyle, styles.flex]} numberOfLines={1}>
        {name}
      </Text>
      {show && (
        <Animated.View style={[styles.rowRecord, { opacity: fade, transform: [{ translateX: fade.interpolate({ inputRange: [0, 1], outputRange: [8, 0] }) }] }]}>
          <Text maxFontSizeMultiplier={GAME_HUD_MAX_FONT_MULT} style={styles.rowBestLabel}>{label}</Text>
          <Text maxFontSizeMultiplier={GAME_HUD_MAX_FONT_MULT} style={numStyle}>
            {num}
            {withMax ? <Text style={ofStyle}> / {max}</Text> : null}
          </Text>
        </Animated.View>
      )}
      {num != null && (
        <View style={styles.measure} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Text maxFontSizeMultiplier={GAME_HUD_MAX_FONT_MULT} style={nameStyle} numberOfLines={1} onLayout={measure('name')}>{name}</Text>
          <Text maxFontSizeMultiplier={GAME_HUD_MAX_FONT_MULT} style={styles.rowBestLabel} onLayout={measure('label')}>{label}</Text>
          <Text maxFontSizeMultiplier={GAME_HUD_MAX_FONT_MULT} style={numStyle} onLayout={measure('num')}>{num}</Text>
          {max != null && (
            <Text maxFontSizeMultiplier={GAME_HUD_MAX_FONT_MULT} style={[numStyle, ofStyle]} onLayout={measure('max')}> / {max}</Text>
          )}
        </View>
      )}
    </View>
  );
}

/**
 * Its content's height, eased (web: the text cell's height transition), so a
 * line that comes or goes (the best line) slides the parts around it instead
 * of making them jump. The first height is taken as it is. The clip reaches
 * SHADOW_ROOM past the text on every side, so the question's shadow is
 * never cut; the layout around it does not move.
 */
const SHADOW_ROOM = 12;
function EaseHeight({ style, children }: { style?: StyleProp<ViewStyle>; children: React.ReactNode }) {
  const h = useRef(new Animated.Value(0)).current;
  const [measured, setMeasured] = useState(false);
  const onLayout = (e: LayoutChangeEvent) => {
    const to = e.nativeEvent.layout.height;
    if (!measured) {
      h.setValue(to);
      setMeasured(true);
      return;
    }
    // layout values: not for the native driver
    Animated.timing(h, { toValue: to, duration: FOLD_MS, easing: EASE_OUT, useNativeDriver: false }).start();
  };
  return (
    <Animated.View style={[styles.easeClip, measured && { height: h }]}>
      <View style={[style, styles.easeRoom, measured && styles.easeMeasure]} onLayout={onLayout}>{children}</View>
    </Animated.View>
  );
}

/**
 * Fades its content in once, when it mounts (web: quizHubFadeIn). With
 * `rise` it also comes up that far, after `delay` (web: a newly shown mode's
 * text, .quizzesPage__aboutMode).
 */
function FadeIn({ ms = 350, delay = 0, rise = 0, style, children }: {
  ms?: number; delay?: number; rise?: number; style?: StyleProp<ViewStyle>; children: React.ReactNode;
}) {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(v, { toValue: 1, duration: ms, delay: delay, easing: EASE_OUT, useNativeDriver: true }).start();
  }, [v, ms, delay]);
  return (
    <Animated.View style={[style, { opacity: v }, rise ? { transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [rise, 0] }) }] } : null]}>
      {children}
    </Animated.View>
  );
}

// Five placeholder rows that pulse while the leaderboard loads.
function TopSkeleton() {
  const pulse = useRef(new Animated.Value(0.45)).current;
  useEffect(() => {
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(pulse, { toValue: 1, duration: 1100, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
      Animated.timing(pulse, { toValue: 0.45, duration: 1100, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
    ]));
    loop.start();
    return () => loop.stop();
  }, [pulse]);
  return (
    <Animated.View style={[styles.topList, { opacity: pulse }]} accessibilityRole="progressbar" accessibilityLabel={t('loading')}>
      {[0, 1, 2, 3, 4].map(i => (
        <View key={i} style={styles.topRow}>
          <View style={[styles.topRank, { backgroundColor: 'rgba(255, 255, 255, 0.11)' }]} />
          <View style={[styles.topSkel, { width: '46%' }]} />
          <View style={[styles.topSkel, { width: 56, marginLeft: 'auto' }]} />
        </View>
      ))}
    </Animated.View>
  );
}

export default function QuizHubScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const accent = useSiteAccent();
  const { width, height, fontScale } = useWindowDimensions();
  const [bests, setBests] = useState<QuizBests>({});
  // The chosen region of each list (regionStoreKey): the continents, shared
  // by the map quizzes, and a list of its own for a mode that has one.
  const [regions, setRegions] = useState<Record<string, string>>({});
  const [islands, setIslands] = useState(false);
  // The shown mode keeps the sheet's content through its close.
  const [mode, setMode] = useState(HUB_ORDER[0]);
  const countryCode = useQuizCountry();
  const regionFor = (id: string) => {
    const r = regions[regionStoreKey(id)];
    return isRegionOf(id, r) ? r : defaultRegion(id, countryCode);
  };
  const region = regionFor(mode);
  const secret = useAuthStore(s => s.secret);
  const [topLogin, setTopLogin] = useState(false);
  const [showTop, setShowTop] = useState(false);
  const [topAttempt, retryTop] = useState(0);
  const [topRows, setTopRows] = useState<Awaited<ReturnType<typeof api.quizLeaderboard>>['rows'] | false | null>(null);
  useEffect(() => {
    if (!showTop) return;
    let live = true;
    setTopRows(null);
    api.quizLeaderboard(secret, mode, playChoice(mode, region, islands))
      .then(data => { if (live) setTopRows(data.rows); })
      .catch(() => { if (live) setTopRows(false); });
    return () => { live = false; };
  }, [secret, showTop, mode, region, islands, topAttempt]);
  const closeTop = () => { setShowTop(false); setTopRows(null); };
  const [open, setOpen] = useState(false);
  // The sheet is open and has finished sliding up.
  const [sheetIn, setSheetIn] = useState(false);
  const [sheetMounted, setSheetMounted] = useState(false);
  const [closed, setClosed] = useState(true);
  const [launching, setLaunching] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [warmMode, setWarmMode] = useState<string | null>(null);
  // Counts finished runs: a page that has played a run is replaced by a fresh one.
  const [runSeq, setRunSeq] = useState(0);
  const [focused, setFocused] = useState(true);
  const launch = useRef(new Animated.Value(0)).current;
  const railExit = useRef(new Animated.Value(0)).current;
  const launchingRef = useRef(false);
  const verified = useMultiplayerStore((s) => s.verified);
  const partyQuizVersion = useMultiplayerStore((s) => s.partyQuizVersion);
  const partyPending = useMultiplayerStore((s) => !!(s.quizCreate || s.partyJoin));
  const partyBusy = useMultiplayerStore((s) => s.inGame || !!s.gameQueued || s.awaitingPartyReplay || s.rejoiningGame);
  const [smallInfoOpen, setSmallInfoOpen] = useState(false);
  const [friendsBoard, setFriendsBoard] = useState<PartyQuizOptions | null>(null);
  const restorePartySheet = useRef(false);
  const spec = quizOf(mode);

  // The layout and every size in it come from the window (hubLayout.ts), so
  // a rotation, split screen or a fold lays the page out again.
  const L = useMemo(
    () => hubLayout({ width, height, insets, rows: HUB_ORDER.length, heads: HEADS, fontScale }),
    [width, height, insets, fontScale],
  );
  const sheet = L.kind === 'sheet';
  const actionsBeside = L.kind === 'landscape';
  const stacked = !sheet && !actionsBeside;
  const compactRail = actionsBeside && height < HUB_SHORT_LANDSCAPE_H;
  const compactBoard = width < 400 || (sheet && height <= 700) || (height <= 520 && width < 960)
    || (!sheet && !spec?.regions && (width < 1440 || height < 800));
  const countryPicker = manyRegions(mode);
  const askSize = actionsBeside && countryPicker && width <= 640 ? 20 : L.ask;
  // The phone sheet always picks its region from the sliding picker (web: QuizzesPage).
  const boardPicker = !!spec?.supportsRegion && (compactBoard || sheet);
  const [picking, setPicking] = useState(false);
  const pickerY = useRef(new Animated.Value(0)).current;
  const pickerFade = useRef(new Animated.Value(0)).current;
  const pickerHeight = height - insets.top - 56;
  // The picker slides back down and its backdrop fades (web: .is-closing)
  // before it unmounts.
  const pickerClosing = useRef(false);
  const closePicker = useCallback(() => {
    if (pickerClosing.current) return;
    pickerClosing.current = true;
    Animated.parallel([
      Animated.timing(pickerY, { toValue: pickerHeight, duration: 280, easing: EASE_IN, useNativeDriver: true }),
      Animated.timing(pickerFade, { toValue: 0, duration: 280, easing: Easing.ease, useNativeDriver: true }),
    ]).start(() => {
      pickerClosing.current = false;
      setPicking(false);
    });
  }, [pickerY, pickerFade, pickerHeight]);
  useEffect(() => {
    if (!focused || !boardPicker || (sheet && !open)) setPicking(false);
  }, [focused, open, boardPicker, sheet]);
  const closedY = L.sheetH + 24;
  const closedYRef = useRef(closedY);
  closedYRef.current = closedY;
  // How far the sheet is shut (0 open, 1 shut), not its offset: the offset is
  // read from it in each render, so a new window size is right in its first
  // frame and a shut sheet or its scrim never shows.
  const sheetP = useRef(new Animated.Value(1)).current;

  // Keep Play and the regions still while the World-only option fades away.
  const islandsShown = islandOption(mode, region);
  const keepIslandSpace = islandOption(mode, 'all');
  const islandOpacity = islandsShown ? 1 : 0;
  const islandsOn = useRef(new Animated.Value(islandOpacity)).current;
  const islandsSlot = useRef(new Animated.Value(keepIslandSpace ? 1 : 0)).current;
  useEffect(() => {
    // a region change and a mode change beside the rail both ease it
    Animated.timing(islandsOn, { toValue: islandOpacity, duration: 250, easing: Easing.bezier(0.25, 0.1, 0.25, 1), useNativeDriver: true }).start();
  }, [islandOpacity, islandsOn]);
  useEffect(() => {
    // layout values (height, margin): not for the native driver
    Animated.timing(islandsSlot, { toValue: keepIslandSpace ? 1 : 0, duration: FOLD_MS, easing: EASE_OUT, useNativeDriver: false }).start();
  }, [keepIslandSpace, islandsSlot]);

  // The marked row's plate follows an equipped background (web: --qh-plate).
  const tones = useMemo(() => {
    const wash = channels(accent.gradient[0]);
    const top = mix([14, 18, 14], wash, 0.3);
    const bottom = mix([8, 12, 8], wash, 0.08);
    return {
      plate: [rgb(top), rgb(bottom)] as const,
      base: [rgb(wash), rgb(wash, 0.612), rgb(wash, 0)] as const,
      highlight: [rgb(wash, 0.9), rgb(wash, 0)] as const,
    };
  }, [accent]);

  // CSS gradients run through the centre with their endpoints projected from the corners.
  const angle = (sheet ? 160 : 65) * Math.PI / 180;
  const dx = Math.sin(angle);
  const dy = -Math.cos(angle);
  const washWidth = L.washW ?? width;
  const half = (washWidth * Math.abs(dx) + height * Math.abs(dy)) / 2;

  // The regions are plain words; a white rule slides under the chosen one
  // (web: .quizzesPage__pill). Where the words wrap, the rule has a row too.
  const lastPair = useRef({ x: 0, y: 0 });
  const regionAt = useRef<Record<string, { x: number; y: number; w: number; h: number; paired: boolean }>>({});
  const rule = useRef({ x: new Animated.Value(0), y: new Animated.Value(0), w: new Animated.Value(0), on: new Animated.Value(0) }).current;
  const regionRef = useRef(region);
  regionRef.current = region;
  // Where the words are one row that scrolls, the chosen one is brought to
  // the middle (web: the same scroll in QuizzesPage's rule effect).
  const regionsRowRef = useRef<ScrollViewInstance>(null);
  const regionsRowW = useRef(0);
  const placeRule = useCallback((jump: boolean) => {
    const word = regionAt.current[regionRef.current];
    if (!word) return;
    const at = word.paired ? { ...word, x: word.x + lastPair.current.x, y: word.y + lastPair.current.y } : word;
    regionsRowRef.current?.scrollTo({ x: Math.max(0, at.x - (regionsRowW.current - at.w) / 2), animated: !jump });
    if (jump) {
      rule.x.setValue(at.x);
      rule.y.setValue(at.y + at.h);
      rule.w.setValue(at.w);
      rule.on.setValue(1);
      return;
    }
    // Move and scale the rule without laying out the region row on every frame.
    Animated.parallel([
      Animated.timing(rule.x, { toValue: at.x, duration: 500, easing: EASE_SPRING, useNativeDriver: true }),
      Animated.timing(rule.y, { toValue: at.y + at.h, duration: 500, easing: EASE_SPRING, useNativeDriver: true }),
      Animated.timing(rule.w, { toValue: at.w, duration: 350, easing: EASE_OUT, useNativeDriver: true }),
    ]).start();
  }, [rule]);
  useEffect(() => placeRule(false), [region, placeRule]);

  // Return to the settled list with the sheet shut and the new best on the row.
  useFocusEffect(useCallback(() => {
    void logEvent('quiz_hub_view');
    launchingRef.current = false;
    const restore = restorePartySheet.current;
    restorePartySheet.current = false;
    sheetP.setValue(restore ? 0 : 1);
    launch.setValue(0);
    setOpen(restore);
    setSheetIn(restore);
    setSheetMounted(restore);
    setClosed(!restore);
    railExit.setValue(0);
    setLaunching(false);
    setPlaying(false);
    setFocused(true);
    readBests().then(setBests);
    readHubChoices().then((c) => {
      setRegions(c.regions);
      setIslands(c.islands);
    });
    return () => {
      setFocused(false);
      setFriendsBoard(null);
      launchingRef.current = false;
      launch.stopAnimation();
      railExit.stopAnimation();
    };
  }, [sheetP, launch, railExit]));

  // ---- the plate ----
  const rows = useRef<Record<string, { y: number; h: number }>>({});
  const markerY = useRef(new Animated.Value(0)).current;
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
  // The list's width: the maximum beside a row's record needs room for it
  // (web: hidden under @container (max-width: 400px)).
  const [listW, setListW] = useState(0);

  // ---- the sheet: swipe down, the scrim, the close button or Back close it ----
  // Beside the rail there is no sheet, so one left open closes (web: the
  // sheet closes when the window stops matching SHEET_QUERY).
  useEffect(() => {
    if (!sheet) {
      sheetP.setValue(1);
      setOpen(false);
      setSheetIn(false);
      setClosed(true);
    }
  }, [sheet, sheetP]);
  // Lay out the hidden sheet between interactions. A quick tap can still
  // mount it immediately, and the carousel waits for previewOn to animate.
  useEffect(() => {
    if (!sheet || !focused || sheetMounted) return;
    const idle = requestIdleCallback(() => setSheetMounted(true));
    return () => cancelIdleCallback(idle);
  }, [sheet, focused, sheetMounted]);

  // Whether the panel's content fits its frame. Then it does not scroll and
  // a swipe down anywhere on the sheet closes it; otherwise only the head
  // takes that swipe, so it never fights the scroll.
  const panelRef = useRef<ScrollViewInstance>(null);
  const panelBox = useRef({ frame: 0, content: 0 });
  const [panelFits, setPanelFits] = useState(true);
  const measurePanel = (k: 'frame' | 'content', h: number) => {
    panelBox.current[k] = h;
    setPanelFits(panelBox.current.content <= panelBox.current.frame + 0.5);
  };
  const showMode = (id: string) => {
    if (launchingRef.current) return;
    if (sheet) {
      haptics.light();
      panelRef.current?.scrollTo({ y: 0, animated: false });
      // a shut sheet opens on the new mode's slot as it is, with no fold
      if (!open) {
        islandsSlot.setValue(islandOption(id, 'all') ? 1 : 0);
        islandsOn.setValue(islandOption(id, regionFor(id)) ? 1 : 0);
      }
      Animated.timing(sheetP, { toValue: 0, duration: 500, easing: EASE_CARD, useNativeDriver: true }).start(({ finished }) => {
        if (finished) setSheetIn(true);
      });
      setClosed(false);
      setOpen(true);
    } else {
      haptics.selection();
    }
    setMode(id);
    setPicking(false);
    setSheetMounted(true);
  };
  // Start the native animation in the release event, before rendering the closed hub.
  const dismiss = useCallback((duration: number, easing: typeof EASE_AWAY) => {
    Animated.timing(sheetP, { toValue: 1, duration, easing, useNativeDriver: true }).start(({ finished }) => {
      if (finished) setClosed(true);
    });
    setOpen(false);
    setSheetIn(false);
  }, [sheetP]);
  const closeSheet = useCallback(() => dismiss(380, EASE_AWAY), [dismiss]);
  // The navigator handles the fade back home.
  const back = useCallback(() => {
    if (launchingRef.current) return;
    if (friendsBoard) setFriendsBoard(null);
    else if (picking) closePicker();
    else if (open) closeSheet();
    else router.back();
  }, [friendsBoard, picking, open, closeSheet, closePicker, router]);
  useFocusEffect(useCallback(() => {
    if (playing) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      back();
      return true;
    });
    return () => sub.remove();
  }, [back, playing]));
  const pan = useMemo(() => {
    const settle = () => Animated.timing(sheetP, { toValue: 0, duration: 500, easing: EASE_CARD, useNativeDriver: true }).start(({ finished }) => {
      if (finished) setSheetIn(true);
    });
    return PanResponder.create({
      onMoveShouldSetPanResponder: (_, g) => g.dy > 6 && Math.abs(g.dy) > Math.abs(g.dx),
      // a drag that has begun stays the sheet's
      onPanResponderTerminationRequest: () => false,
      onPanResponderMove: (_, g) => sheetP.setValue(Math.max(0, g.dy) / Math.max(1, closedYRef.current)),
      onPanResponderRelease: (_, g) => {
        if (g.dy > 120 || (g.dy > 36 && g.vy > 0.55)) {
          const { duration, curve } = sheetDismissal(closedYRef.current - g.dy, g.vy);
          dismiss(duration, Easing.bezier(...curve));
        } else settle();
      },
      onPanResponderTerminate: settle,
    });
  }, [sheetP, dismiss]);

  const [bestPre, bestPost] = t('quizBest', { score: '\u0001' }).split('\u0001');
  // The word alone, for the line above a row's number (web: .quizzesPage__metaLabel).
  const bestWord = `${bestPre}${bestPost}`.trim();
  // The most a run of the shown mode can score (null for a race: its record is a time).
  const shownMax = maxBest(mode);

  // The hub's line for a mode: the chosen region's ("Find all 50 US states"),
  // else its own (quiz<Id>Ask) where the round's prompt points at a stimulus
  // the hub does not show, else the prompt. Same as web's QuizzesPage.
  const hubAsk = (id: string) => {
    const keys = hubAskKeys(id, regionFor(id));
    const own = keys.map((key) => [key, t(key)]).find(([key, s]) => s && s !== key);
    return own ? own[1] : t(keys[keys.length - 1]);
  };
  // A race's best is for the whole world only (a continent run never sets
  // one), and for the board the small nations check picks: the longer board
  // has its own; States shows the chosen country's. Same as web's QuizzesPage.
  const bestOf = (id: string) => {
    const board = hubBoard(id, regionFor(id), islands);
    return board === null ? 0 : bests[bestId(id, board)] ?? 0;
  };
  const regionName = (r: string) => regionLabel(mode, r, { t, countryName: (c: string) => nameFromCode(c, getCurrentLanguage()) });
  // The one line under the question, where the mode has one (States has
  // none: its country's line says it all). Same as web's QuizzesPage.
  const tagline = (id: string) => {
    const key = quizKey(id, id === 'countries' && actionsBeside ? 'Summary' : 'Tagline');
    const s = t(key);
    return s && s !== key ? s : null;
  };
  // A detached iOS route doesn't load its WebView. Keep one live map
  // under the preview, then reveal that same instance on Play.
  // Making the WebView and handing it its ~4 MB page holds the UI thread for
  // several frames, which would stall the sheet's native slide or the deal,
  // so it is made only while neither moves: once the sheet is up and its
  // cards are dealt, or as soon as the hub is in with the sheet shut (the
  // selected mode, so a first Play finds its globe already built). It stays
  // through a close: reopening the same mode makes nothing.
  const warmable = focused && !friendsBoard && !partyBusy && !partyPending;
  const listIdle = sheet && closed && !open;
  const warmReady = !sheet || sheetIn || listIdle;
  useEffect(() => {
    if (!warmable || launching || !warmReady) return;
    const timer = setTimeout(() => setWarmMode(mode), !sheet ? 100 : listIdle ? WARM_ON_LIST_MS : WARM_AFTER_SHEET_MS);
    return () => clearTimeout(timer);
  }, [warmable, launching, warmReady, sheet, listIdle, mode]);
  // Another mode or a party drops it. A run keeps it: leaving the run swaps
  // in a fresh page for the same mode (runSeq), which builds its globe while
  // the hub is up, so the next Play is as quick as the first.
  useEffect(() => () => setWarmMode(null), [warmable, mode]);

  const exitRun = useCallback(() => {
    setOpen(false);
    setSheetIn(false);
    setClosed(true);
    sheetP.setValue(1);
    readBests().then(setBests);
    void logEvent('quiz_hub_view');
    Animated.parallel([
      Animated.timing(launch, { toValue: 0, duration: 250, easing: EASE_OUT, useNativeDriver: true }),
      Animated.timing(railExit, { toValue: 0, duration: 250, easing: EASE_OUT, useNativeDriver: true }),
    ]).start(({ finished }) => {
      if (!finished) return;
      launchingRef.current = false;
      setPlaying(false);
      setLaunching(false);
      setRunSeq((n) => n + 1);
      setWarmMode(modeRef.current);
    });
  }, [sheetP, launch, railExit]);

  const play = async () => {
    if (launchingRef.current || useMultiplayerStore.getState().quizCreate || !spec) return;
    launchingRef.current = true;
    haptics.medium();
    // Keep the preview up under a full-screen ad until it closes.
    await runGameInterstitial('singleplayer').catch(() => {});
    if (!launchingRef.current) return;
    setLaunching(true);
    Animated.timing(railExit, { toValue: 1, duration: 300, easing: EASE_IN, useNativeDriver: true }).start();
    Animated.timing(launch, { toValue: 1, duration: HUB_LAUNCH_MS, easing: EASE_LAUNCH, useNativeDriver: true }).start(({ finished }) => {
      if (finished && launchingRef.current) setPlaying(true);
    });
  };

  const playWithFriends = () => {
    if (!focused || launchingRef.current || !QUIZ_PARTIES || partyPending || partyBusy || !spec) return;
    setFriendsBoard({ mode, ...playChoice(mode, region, islands), lengthChoice: 'default' });
  };

  const enterWithFriends = (action: 'create' | 'join') => {
    if (!focused || !friendsBoard || launchingRef.current) return;
    const state = useMultiplayerStore.getState();
    if (state.inGame || state.gameQueued || state.awaitingPartyReplay || state.rejoiningGame || state.partyJoin || state.quizCreate) return;
    if (action === 'create' && (!state.verified || state.partyQuizVersion !== partyQuizVersion)) return;
    if (!state.connected && !state.connecting && !wsService.isConnected) {
      Alert.alert(t('multiplayerNotConnected'), t('notConnectedReopenApp'), [{ text: t('ok') }]);
      return;
    }
    // Older servers can host regular parties but cannot accept quiz options.
    const createQuiz = action === 'create' && state.partyQuizVersion === 2;
    const requestId = createQuiz ? state.requestQuizCreate(friendsBoard) : null;
    if (createQuiz && !requestId) return;
    restorePartySheet.current = sheet && open;
    setFriendsBoard(null);
    haptics.medium();
    if (requestId) router.push({ pathname: '/party/create', params: { requestId } });
    else if (action === 'create') router.push('/party/create');
    else router.push({ pathname: '/party/join', params: { fromQuiz: '1' } });
  };

  // The preview moves only while it can be seen: its sheet open, or its
  // panel beside the rail, and never under a run (web: on = shown && !busy).
  // Once completely offscreen, prepare the initial deck again without
  // changing the selected mode (also used when rotating to the wide hub).
  // In the sheet it starts once the sheet is nearly up: dealing, waving and
  // drifting during the fast part of the slide drop its frames. It keeps
  // moving as it closes.
  const [sheetNear, setSheetNear] = useState(false);
  useEffect(() => {
    if (!open) {
      setSheetNear(false);
      return undefined;
    }
    const timer = setTimeout(() => setSheetNear(true), PREVIEW_AFTER_OPEN_MS);
    return () => clearTimeout(timer);
  }, [open]);
  const previewMode = sheet && closed && !open ? HUB_ORDER[0] : mode;
  const previewOn = !launching && focused && (!sheet || sheetNear || (!open && !closed));

  // ---- the rail: the title and the rows (the same in every layout) ----
  const tile = (id: string, size: number) => (
    <Image source={quizThumbnail(id, regionFor(id))}
      style={{ width: size, height: size / 1.2, borderRadius: Math.min(12, size * 0.2) }} />
  );
  const rail = (
    <>
      <Slide enter={listIn(0)} exit={railExit}>
        {/* one line: a long word in another language gets smaller, it never breaks */}
        <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.5} maxFontSizeMultiplier={GAME_HUD_MAX_FONT_MULT} style={[styles.title, { fontSize: L.title * 0.8, lineHeight: L.title }]}>
          {t('quizModes')}
        </Text>
      </Slide>
      <View style={!sheet ? [styles.modesSide, compactRail && styles.compactModes] : undefined} onLayout={(e) => setListW(e.nativeEvent.layout.width)}>
        <Animated.View
          pointerEvents="none"
          style={[styles.marker, { height: markerH, opacity: sheet ? 0 : 1, transform: [{ translateY: markerY }] }]}
        >
          <Slide from={0} enter={{ ms: 300, delay: 60 }} exit={railExit} style={styles.flex}>
            <View style={[styles.markerPlate, { borderColor: accent.primary, borderRadius: L.rowRadius }]}>
              <LinearGradient colors={tones.plate} start={{ x: 0.35, y: 0 }} end={{ x: 0.65, y: 1 }} style={StyleSheet.absoluteFill} />
            </View>
          </Slide>
        </Animated.View>
        {HUB_GROUPS.map((group, g) => (
          <Fragment key={group ?? 'all'}>
            {group && (
              <Slide enter={listIn(20 + Math.min(g, 10) * 50)} exit={railExit}>
                <Text maxFontSizeMultiplier={GAME_HUD_MAX_FONT_MULT} style={[styles.groupHead, g > 0 && styles.groupHeadNext]}>
                  {t(groupKey(group))}
                </Text>
              </Slide>
            )}
            {HUB_ORDER.filter((id) => !group || quizOf(id)?.group === group).map((id) => {
              const on = !sheet && id === mode;
              const summaryKey = quizKey(id, 'Summary');
              const summary = sheet && t(summaryKey);
              const color = sheet || on ? colors.white : DIM;
              const i = HUB_ORDER.indexOf(id);
              const best = L.rowRecord && bestOf(id) > 0 ? fmtBest(id, bestOf(id)) : null;
              const max = maxBest(id);
              return (
                <Slide
                  key={id}
                  enter={listIn(40 + Math.min(i, 10) * 50)}
                  exit={railExit}
                  onLayout={(e) => {
                    rows.current[id] = { y: e.nativeEvent.layout.y, h: e.nativeEvent.layout.height };
                    if (on) placeMarker(true);
                  }}
                >
                <Pressable
                  sfx="ui"
                  onPress={() => showMode(id)}
                  accessibilityRole="button"
                  accessibilityLabel={t(MODE_LABEL_KEYS[id])}
                  accessibilityState={sheet ? undefined : { selected: on }}
                  style={({ pressed }) => [
                    styles.row,
                    sheet ? { minHeight: L.row } : { height: L.row, paddingVertical: 0 },
                    { paddingLeft: L.rowPadL, paddingRight: L.rowPadR, gap: L.rowGap, borderRadius: L.rowRadius },
                    pressed && styles.rowPressed,
                  ]}
                >
                  {sheet && i > 0 && <View pointerEvents="none" style={styles.rowDivider} />}
                  <RowTile on={on} size={L.tile} scale={L.tipScale} deg={L.tipDeg}>
                    {tile(id, L.tile)}
                  </RowTile>
                  <Nudge on={on} dx={L.nudge} style={styles.rowText}>
                    <RowTop
                      name={t(MODE_LABEL_KEYS[id])}
                      nameStyle={[styles.rowName, { fontFamily: L.nameFont, fontSize: L.name, lineHeight: L.name * 1.25, color }]}
                      label={bestWord}
                      num={best}
                      max={listW > 400 && max ? max.toLocaleString() : null}
                      size={L.recordSize}
                      away={L.rowRecordAway && on}
                    />
                    {summary && summary !== summaryKey && (
                      <Text style={[styles.summary, { fontSize: Math.min(16, Math.max(13, width * 0.038)) }]} numberOfLines={1} adjustsFontSizeToFit>
                        {summary}
                      </Text>
                    )}
                  </Nudge>
                  {sheet && <Ionicons name="chevron-forward" size={18} color="rgba(255, 255, 255, 0.5)" />}
                </Pressable>
                </Slide>
              );
            })}
          </Fragment>
        ))}
      </View>
    </>
  );

  // The region words and the white rule under the chosen one; they wrap, or
  // run in one row on a phone on its side. Wrapped rows touch, so a word's
  // touch room above and below only adds at the outer rows.
  const chooseRegion = (r: string) => {
    haptics.selection();
    setRegions((prev) => ({ ...prev, [regionStoreKey(mode)]: r }));
    saveRegion(mode, r);
    closePicker();
  };
  const smallHelp = (
    <Pressable accessibilityRole="button" accessibilityLabel={t('quizSmallNationsTitle')}
      disabled={!islandsShown} onPress={() => setSmallInfoOpen(true)}
      style={styles.closeBox}>
      <Ionicons name="information-circle-outline" size={21} color={SOFT} />
    </Pressable>
  );
  const smallDialog = smallInfoOpen && <SmallNationsDialog onClose={() => setSmallInfoOpen(false)} />;
  const boardRegions = regionsOf(mode, countryCode);
  const regionButtons = boardRegions.map((r, i) => (
    <Pressable
      key={r}
      onPress={() => chooseRegion(r)}
      onLayout={(e) => {
        regionAt.current[r] = { x: e.nativeEvent.layout.x, y: e.nativeEvent.layout.y, w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height, paired: L.regionsWrap && i >= boardRegions.length - 2 };
        if (r === region) placeRule(true);
      }}
      hitSlop={{ top: L.regionSlop, bottom: L.regionSlop }}
      accessibilityRole="button"
      accessibilityState={{ selected: r === region }}
      style={[styles.region, { height: L.regionH, paddingHorizontal: L.regionPad }]}
    >
      <Text maxFontSizeMultiplier={GAME_HUD_MAX_FONT_MULT} style={[styles.regionText, { fontSize: L.region }, r === region && styles.regionTextOn]}>
        {regionName(r)}
      </Text>
    </Pressable>
  ));
  const regionWords = (
    <>
      {regionButtons.slice(0, -2)}
      {L.regionsWrap ? (
        <View style={[styles.regions, stacked && styles.centerRegions]} onLayout={({ nativeEvent: { layout } }) => {
          lastPair.current = { x: layout.x, y: layout.y };
          if (regionAt.current[region]?.paired) placeRule(true);
        }}>
          {regionButtons.slice(-2)}
        </View>
      ) : regionButtons.slice(-2)}
      <Animated.View
        pointerEvents="none"
        style={[styles.regionRule, {
          opacity: rule.on,
          // Scale about the centre of the word, excluding its horizontal padding.
          transform: [
            { translateX: Animated.add(rule.x, Animated.multiply(Animated.subtract(rule.w, RULE_WIDTH), 0.5)) },
            { translateY: Animated.subtract(rule.y, L.regionH > 36 ? 7 : 5) },
            { scaleX: Animated.divide(Animated.subtract(rule.w, L.regionPad * 2), RULE_WIDTH) },
          ],
        }]}
      />
    </>
  );

  const topButton = (
    <Pressable accessibilityRole="button" accessibilityLabel={t('leaderboard') + ' ' + t('quizTopWindow')} hitSlop={5}
      style={sheet ? styles.close : styles.topCorner} onPress={() => setShowTop(true)}>
      <Ionicons name="trophy" size={17} color={sheet ? '#ffdc66' : 'rgba(255, 255, 255, 0.65)'} />
    </Pressable>
  );

  const playButton = (
    <Pressable
      sfx="ui"
      onPress={play}
      disabled={partyPending}
      accessibilityRole="button"
      style={({ pressed }) => [styles.play, { paddingVertical: L.playPad, borderRadius: L.playRadius }, pressed && styles.pressed]}
    >
      <Text maxFontSizeMultiplier={GAME_HUD_MAX_FONT_MULT} style={[styles.playText, { fontSize: L.playText, lineHeight: L.playText * 1.2 }]}>{t('quizPlay')}</Text>
      <Ionicons name="play" size={L.playText * 0.75} color={colors.white} />
    </Pressable>
  );
  const playActions = (
    <View style={styles.actions}>
      {playButton}
      {QUIZ_PARTIES && (
        <Pressable
          sfx="ui"
          onPress={playWithFriends}
          disabled={partyPending || partyBusy || launching}
          accessibilityRole="button"
          accessibilityLabel={t('quizPlayWithFriends')}
          style={({ pressed }) => [styles.partyPlay, pressed && styles.pressed]}
        >
          <Ionicons name="people-outline" size={actionsBeside ? 16 : 18} color={SOFT} />
          <Text maxFontSizeMultiplier={GAME_HUD_MAX_FONT_MULT} numberOfLines={actionsBeside ? 2 : compactBoard ? 1 : undefined}
            adjustsFontSizeToFit={compactBoard && !actionsBeside} minimumFontScale={0.75}
            style={[styles.partyPlayText, actionsBeside && styles.partyPlayTextLandscape]}>
            {t(actionsBeside && width <= 640 ? 'quizFriendsShort' : 'quizPlayWithFriends')}
          </Text>
        </Pressable>
      )}
    </View>
  );

  const panelQuestion = (
      <EaseHeight key={sheet ? mode : 'panel'}>
        {/* Beside the rail a newly shown mode's text fades up (web:
            .quizzesPage__aboutMode); the sheet opens on it as it is. */}
        <FadeIn key={sheet ? 'sheet' : mode} ms={220} delay={sheet ? 0 : 100} rise={sheet ? 0 : 6} style={[styles.about, { gap: L.aboutGap }, stacked && { alignItems: 'center' }, !actionsBeside && { paddingBottom: L.gap }]}>
          {/* a new region's line (States: each country has its own) fades in (web: .quizzesPage__ask--swap) */}
          <FadeIn key={hubAsk(mode)} ms={220} delay={100}>
            <Text maxFontSizeMultiplier={GAME_HUD_MAX_FONT_MULT} textBreakStrategy={actionsBeside ? 'balanced' : undefined}
              android_hyphenationFrequency={actionsBeside ? 'normal' : undefined} style={[styles.ask, stacked && styles.centerText, { fontSize: askSize * 0.85, lineHeight: askSize }]}>
              {hubAsk(mode)}
            </Text>
          </FadeIn>
          {L.lede > 0 && tagline(mode) && (
            <Text maxFontSizeMultiplier={GAME_HUD_MAX_FONT_MULT} style={[styles.lede, stacked && styles.centerText, { marginTop: L.ledeTop, fontSize: L.lede, lineHeight: L.lede * 1.45 }]}>
              {tagline(mode)}
            </Text>
          )}
          {bestOf(mode) > 0 && (
            // fades in when it comes back (web: quizzesPage__best--swap)
            <FadeIn key={hubBoard(mode, region, islands) ?? 'best'}>
              <Text maxFontSizeMultiplier={GAME_HUD_MAX_FONT_MULT} style={[styles.sheetBest, { fontSize: L.best }]}>
                {bestPre}<Text style={[styles.sheetBestScore, { fontSize: L.bestScore }]}>{fmtBest(mode, bestOf(mode))}</Text>
                {L.bestMax && shownMax ? <Text style={[styles.sheetBestOf, { fontSize: L.best - 1 }]}> / {shownMax.toLocaleString()}</Text> : null}{bestPost}
              </Text>
            </FadeIn>
          )}
        </FadeIn>
      </EaseHeight>
  );
  const panelRegions = (
    <>
      {spec?.supportsRegion && (boardPicker ? (
        <Pressable accessibilityRole="button" onPress={() => {
          pickerY.setValue(pickerHeight);
          pickerFade.setValue(0);
          setPicking(true);
        }} style={[styles.country, compactBoard ? styles.compactBoard : styles.selectedCountry, actionsBeside && styles.landscapeBoard]}>
          {countryPicker && !compactBoard && <Text style={styles.countryLabel}>{t('country')}</Text>}
          {countryPicker && <Image source={{ uri: flagSrc(region, 80) }} style={styles.countryFlag} contentFit="contain" />}
          {actionsBeside ? (
            <View style={styles.landscapeBoardLabel}>
              <Text numberOfLines={2} style={[styles.countryName, styles.landscapeBoardText]}>{regionName(region)}</Text>
              {islandsShown && islands && <Text style={[styles.countryName, styles.landscapeBoardText]}>{t('quizIslands')}</Text>}
            </View>
          ) : (
            <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75} style={styles.countryName}>
              {regionName(region)}{compactBoard && islandsShown && islands ? ` · ${t('quizIslands')}` : ''}
            </Text>
          )}
          <Ionicons name="chevron-up" size={18} color={colors.white} />
        </Pressable>
      ) : L.regionsWrap ? (
        // The words wrap. The padding holds the outer rows' touch room inside
        // the box (a touch never reaches past it); the margins cancel it.
        <View style={[styles.regions, stacked && styles.centerRegions, { marginLeft: stacked ? 0 : -L.regionPad, marginTop: L.regionsTop - L.regionSlop, marginBottom: -L.regionSlop, paddingVertical: L.regionSlop }]}>
          {regionWords}
        </View>
      ) : (
        <View style={{ marginLeft: -L.regionPad, marginVertical: -L.regionSlop }}>
          <ScrollView
            ref={regionsRowRef}
            horizontal
            showsHorizontalScrollIndicator={false}
            onLayout={(e) => { regionsRowW.current = e.nativeEvent.layout.width; }}
            style={styles.regionsRow}
            contentContainerStyle={{ paddingVertical: L.regionSlop }}
          >
            {regionWords}
          </ScrollView>
        </View>
      ))}

      {!compactBoard && (!sheet || keepIslandSpace) && (
        <Animated.View
          pointerEvents={islandsShown ? 'box-none' : 'none'}
          accessibilityElementsHidden={!islandsShown}
          importantForAccessibility={islandsShown ? 'auto' : 'no-hide-descendants'}
          style={[styles.second, {
            height: sheet ? L.optionH : islandsSlot.interpolate({ inputRange: [0, 1], outputRange: [0, L.optionH] }),
            marginTop: sheet ? L.actionsGap - L.gap : islandsSlot.interpolate({ inputRange: [0, 1], outputRange: [-L.gap, L.actionsGap - L.gap] }),
          }]}
        >
          {/* always mounted, so it eases out and back (web: is-gone) */}
          <Animated.View style={{ flexDirection: 'row', alignItems: 'center', opacity: islandsOn, transform: [{ translateY: islandsOn.interpolate({ inputRange: [0, 1], outputRange: [6, 0] }) }] }}>
            <Pressable
              onPress={() => {
                haptics.selection();
                setIslands(!islands);
                saveIslands(!islands);
              }}
              accessibilityRole="switch"
              disabled={!islandsShown}
              accessibilityState={{ checked: islands }}
              // A real 44 box (a touch never reaches past its parent); the
              // margins keep the drawn option where it was. It reaches up
              // only into the gap under Play, never over Play.
              style={({ pressed }) => [styles.option, {
                height: L.optionH + L.optionUp + L.optionDown,
                paddingTop: L.optionUp,
                paddingBottom: L.optionDown,
                marginTop: -L.optionUp,
                marginBottom: -L.optionDown,
              }, pressed && styles.pressed]}
            >
              <Ionicons name={islands ? 'checkbox' : 'square-outline'} size={20} color={SOFT} />
              <Text maxFontSizeMultiplier={GAME_HUD_MAX_FONT_MULT} style={[styles.optionText, { fontSize: L.optionH < 36 ? 14 : 16 }]}>{t('quizIncludeSmallNations')}</Text>
            </Pressable>
            {smallHelp}
          </Animated.View>
        </Animated.View>
      )}
    </>
  );

  // ---- the panel: the shown mode (the same in every layout) ----
  // It scrolls when it does not fit (large text, a long language, a small
  // phone); the preview gives up its height first (L.stageMin), never Play.
  const panel = spec && (
    <ScrollView
      ref={panelRef}
      style={sheet ? styles.flex : [styles.panelScroll, { marginBottom: -L.bleedB }]}
      contentContainerStyle={[
        styles.panelBody,
        { gap: L.gap },
        sheet
          ? { paddingLeft: L.sheetPadL, paddingRight: L.sheetPadR, paddingBottom: L.sheetBottom }
          : { paddingHorizontal: PANEL_BLEED, paddingBottom: PANEL_BLEED },
      ]}
      bounces={false}
      overScrollMode="never"
      showsVerticalScrollIndicator={false}
      scrollEnabled={!panelFits}
      onLayout={(e) => measurePanel('frame', e.nativeEvent.layout.height)}
      onContentSizeChange={(_, h) => measurePanel('content', h)}
    >
      <View style={[styles.stage, { minHeight: L.stageMin }]}>
        <HubPreview mode={previewMode} region={regionFor(previewMode)} on={previewOn} compact={L.previewCompact} />
        {!sheet && topButton}
      </View>

      {actionsBeside ? (
        <View style={styles.landscapeSetup}>
          <View style={styles.landscapeQuestion}>
            {panelQuestion}
            {panelRegions}
          </View>
          <View style={{ width: Math.min(177, L.panelW * 0.53) }}>{playActions}</View>
        </View>
      ) : <>{panelQuestion}{playActions}{panelRegions}</>}
    </ScrollView>
  );

  return (
    <View style={styles.container} pointerEvents={launching && !playing ? 'none' : 'auto'}>
      <SiteBackground style={StyleSheet.absoluteFill} />
      <View style={styles.darkOverlay} />
      {!sheet && <LinearGradient colors={QUIZ_HUB_VEIL} style={StyleSheet.absoluteFill} />}
      {/* The home menu's own wash (home.tsx); beside the rail it lies on the rail's side, as on web. */}
      <Slide
        from={-60}
        to={-60}
        enter={{ ms: 600, delay: 0 }}
        exit={launch}
        style={L.washW == null ? StyleSheet.absoluteFill : [styles.washSide, { width: L.washW }]}
        pointerEvents="none"
      >
        <LinearGradient
          colors={tones.base}
          start={{ x: 0, y: 0 }}
          end={L.washW == null ? { x: 0, y: 1 } : { x: 1, y: 0 }}
          style={StyleSheet.absoluteFill}
        />
        <LinearGradient
          colors={tones.highlight}
          start={{ x: 0.5 - half * dx / washWidth, y: 0.5 - half * dy / height }}
          end={{ x: 0.5, y: 0.5 }}
          style={StyleSheet.absoluteFill}
        />
      </Slide>

      <SafeAreaView style={styles.flex} edges={['top', 'left', 'right']}>
        <View style={[styles.topBar, actionsBeside && styles.landscapeTopBar]}>
          <BackButton onPress={back} />
          <WgWordmark size="sm" style={styles.wordmark} />
        </View>

        {sheet ? (
          <ScrollView
            contentContainerStyle={[styles.rail, { paddingTop: L.railTop, gap: L.railGap, paddingHorizontal: L.padH, paddingBottom: L.padBottom }]}
            showsVerticalScrollIndicator={false}
          >
            {rail}
          </ScrollView>
        ) : (
          <View style={[styles.flex, { paddingLeft: L.padL, paddingRight: L.padR, paddingBottom: L.padBottom }]}>
            <View style={[styles.body, { gap: L.colGap }]}>
              <ScrollView
                style={[styles.railSide, { width: L.railW + 2 * PANEL_BLEED }]}
                contentContainerStyle={[styles.railSideBody, { gap: L.railGap }, compactRail && styles.compactRailBody]}
                showsVerticalScrollIndicator={false}
              >
                {rail}
              </ScrollView>
              {/* never taller than the body, whatever the top bar measures */}
              <PanelCard launch={launch} style={[styles.flex, styles.panelColumn, { height: L.panelH, maxHeight: '100%' }]}>
                {panel}
              </PanelCard>
            </View>
          </View>
        )}
      </SafeAreaView>

      {!(boardPicker && picking) && smallDialog}
      {showTop && <Modal supportedOrientations={['portrait', 'landscape']} transparent animationType="fade" onRequestClose={closeTop}>
        <View style={[styles.friendsDock, { paddingHorizontal: 16, paddingTop: insets.top + 12, paddingBottom: insets.bottom + 12 }]}>
          <Pressable sfx="none" style={styles.friendsBackdrop} accessibilityLabel={t('close')} onPress={closeTop} />
          <View style={[styles.friendsDialog, styles.topDialog]} accessibilityViewIsModal>
            <View style={styles.sheetHead}>
              <PartyGameArtwork mode={mode} region={region} size={46} />
              <View style={styles.flex}>
                <Text accessibilityRole="header" style={[styles.sheetName, styles.friendsTitle, { flex: 0 }]}>{t('leaderboard')}</Text>
                <Text style={styles.topBoard}>{t(MODE_LABEL_KEYS[mode])} ({regionName(region)}{islandsShown && islands && ', ' + t('quizIslands')})</Text>
              </View>
              <Pressable style={styles.closeBox} accessibilityRole="button" accessibilityLabel={t('close')} onPress={closeTop}>
                <View style={styles.close}><Ionicons name="close" size={21} color={colors.white} /></View>
              </Pressable>
            </View>
            <View style={styles.topWindow}>
              <Ionicons name="time-outline" size={15} color="rgba(255, 255, 255, 0.77)" />
              <Text style={styles.topWindowText}>{t('quizTopWindow')}</Text>
            </View>
            {!secret && (
              <Pressable accessibilityRole="button" style={styles.topLogin} onPress={() => setTopLogin(true)}>
                <Text style={[styles.topWindowText, styles.topMeText, { fontSize: 15 }]}>{t('quizTopLogin')}</Text>
              </Pressable>
            )}
            <View style={styles.topResults}>
              {topRows === null ? (
                <Reanimated.View exiting={FadeOut.duration(200).reduceMotion(ReduceMotion.Never)}>
                  <TopSkeleton />
                </Reanimated.View>
              ) : (
                <Reanimated.ScrollView entering={FadeInRows.duration(220).reduceMotion(ReduceMotion.Never)}>
                  {topRows && topRows.length ? (
                    <View style={styles.topList}>
                      {topRows.map((row, i) => (
                        <Pressable key={i} accessibilityRole="link" style={({ pressed }) => [styles.topRow, row.me && styles.topRowMe, pressed && styles.topRowPressed]}
                          onPress={() => { closeTop(); router.push(`/user/${row.username}` as any); }}>
                          <View style={[styles.topRank, i < 3 && { backgroundColor: MEDALS[i][0] }]}>
                            <Text style={[styles.topRankText, i < 3 && { color: MEDALS[i][1] }]}>{i + 1}</Text>
                          </View>
                          {!!row.countryCode && <CountryFlag countryCode={row.countryCode} size={14} />}
                          <Text numberOfLines={1} style={[styles.topText, { flex: 1 }, row.me && styles.topMeText]}>{row.username}</Text>
                          <Text style={[styles.topText, styles.topValue, row.me && styles.topMeText]}>{leaderboardValue(mode, getCurrentLanguage(), topRows, i)}</Text>
                        </Pressable>
                      ))}
                    </View>
                  ) : topRows === false ? (
                    <View>
                      <Text style={[styles.sheetBest, { marginTop: 4 }]}>{t('quizTopError')}</Text>
                      <Pressable accessibilityRole="button" style={styles.topLogin} onPress={() => retryTop(n => n + 1)}>
                        <Text style={[styles.topWindowText, styles.topMeText]}>{t('retry')}</Text>
                      </Pressable>
                    </View>
                  ) : (
                    <View style={styles.topEmpty}>
                      <View style={styles.topCup}><Ionicons name="trophy" size={40} color={GOLD} /></View>
                      <Text style={styles.topEmptyTitle}>{t('quizTopEmpty')}</Text>
                      <Text style={styles.topEmptyHint}>{!!secret && t('quizTopEmptyHint')}</Text>
                      <Pressable accessibilityRole="button" style={({ pressed }) => [styles.play, styles.topPlay, pressed && styles.pressed]}
                        onPress={() => { closeTop(); play(); }}>
                        <Text style={[styles.playText, { fontSize: 19 }]}>{t('quizPlay')}</Text>
                        <Ionicons name="play" size={15} color={colors.white} />
                      </Pressable>
                    </View>
                  )}
                </Reanimated.ScrollView>
              )}
            </View>
          </View>
        </View>
        <AccountSelectSheet visible={topLogin} onClose={() => setTopLogin(false)} />
      </Modal>}
      <Modal supportedOrientations={['portrait', 'landscape']} visible={!!friendsBoard} transparent animationType="fade" onRequestClose={() => setFriendsBoard(null)}>
        <View style={[styles.friendsDock, { paddingLeft: insets.left + 16, paddingRight: insets.right + 16,
          paddingTop: insets.top + 12, paddingBottom: insets.bottom + 12 }]}>
          <Pressable sfx="none" style={styles.friendsBackdrop} accessibilityLabel={t('close')} onPress={() => setFriendsBoard(null)} />
          <View style={styles.friendsDialog} accessibilityViewIsModal>
            <View style={styles.sheetHead}>
              <Text accessibilityRole="header" style={[styles.sheetName, styles.friendsTitle]}>{t('quizPlayWithFriends')}</Text>
              <Pressable style={styles.closeBox} accessibilityRole="button" accessibilityLabel={t('close')} onPress={() => setFriendsBoard(null)}>
                <View style={styles.close}><Ionicons name="close" size={21} color={colors.white} /></View>
              </Pressable>
            </View>
            <Pressable accessibilityRole="button" disabled={partyPending || partyBusy || !verified}
              style={({ pressed }) => [styles.friendsChoice, styles.friendsCreate, !verified && styles.friendsChoiceDisabled, pressed && styles.pressed]}
              onPress={() => enterWithFriends('create')}>
              <Text style={styles.friendsChoiceText}>{t('createGame')}{verified && partyQuizVersion !== 2 ? ' · ' + t('quizStreetView') : ''}</Text>
            </Pressable>
            <Pressable accessibilityRole="button" disabled={partyPending || partyBusy}
              style={({ pressed }) => [styles.friendsChoice, pressed && styles.pressed]} onPress={() => enterWithFriends('join')}>
              <Text style={styles.friendsChoiceText}>{t('joinGame')}</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
      {boardPicker && picking && (
        <Modal supportedOrientations={['portrait', 'landscape']} transparent animationType="none" onRequestClose={closePicker}
          onShow={() => Animated.parallel([
            Animated.timing(pickerY, { toValue: 0, duration: 420, easing: EASE_CARD, useNativeDriver: true }),
            Animated.timing(pickerFade, { toValue: 1, duration: 240, easing: EASE_OUT, useNativeDriver: true }),
          ]).start()}>
          <View style={styles.pickerDock}>
            <Animated.View style={[styles.pickerBackdrop, { opacity: pickerFade }]}>
              <Pressable style={StyleSheet.absoluteFill} accessibilityLabel={t('close')} onPress={closePicker} />
            </Animated.View>
            <Animated.View style={[styles.picker, { maxHeight: pickerHeight, transform: [{ translateY: pickerY }] }]}>
              <View style={styles.sheetHead}>
                <Text style={styles.sheetName}>{t(countryPicker ? 'country' : 'quizRegion')}</Text>
                <Pressable style={styles.closeBox} accessibilityLabel={t('close')} onPress={closePicker}>
                  <View style={styles.close}><Ionicons name="close" size={22} color={colors.white} /></View>
                </Pressable>
              </View>
              <ScrollView contentContainerStyle={[styles.choices, { paddingBottom: 32 + insets.bottom }]}>
                {boardRegions.map((r) => (
                  <Pressable key={r} accessibilityRole="button" accessibilityState={{ selected: region === r }}
                    onPress={() => chooseRegion(r)}
                    style={[styles.country, actionsBeside && styles.landscapePickerItem,
                      { width: actionsBeside ? '33.333%' : !compactBoard && L.panelW >= 380 ? '50%' : '100%' }, region === r && styles.selectedCountry]}>
                    {countryPicker && <Image source={{ uri: flagSrc(r, 80) }} style={styles.countryFlag} contentFit="contain" />}
                    <Text numberOfLines={actionsBeside ? 2 : undefined}
                      style={[styles.countryName, actionsBeside && styles.landscapeBoardText]}>{regionName(r)}</Text>
                    {region === r && <Ionicons name="checkmark" size={18} color="#56d364" style={{ marginLeft: 'auto' }} />}
                  </Pressable>
                ))}
                {compactBoard && islandsShown && (
                  <View style={styles.smallOption}>
                    <Pressable accessibilityRole="switch" accessibilityState={{ checked: islands }}
                      onPress={() => {
                        haptics.selection();
                        setIslands(!islands);
                        saveIslands(!islands);
                        closePicker();
                      }} style={[styles.country, { flexShrink: 1 }]}>
                      <Ionicons name={islands ? 'checkbox' : 'square-outline'} size={20} color={SOFT} />
                      <Text style={styles.countryName}>{t('quizIncludeSmallNations')}</Text>
                    </Pressable>
                    {smallHelp}
                  </View>
                )}
              </ScrollView>
            </Animated.View>
            {smallDialog}
          </View>
        </Modal>
      )}
      {sheet && sheetMounted && (
        <Animated.View
          pointerEvents="box-none"
          accessibilityElementsHidden={!open}
          importantForAccessibility={open ? 'auto' : 'no-hide-descendants'}
          needsOffscreenAlphaCompositing={launching}
          style={[StyleSheet.absoluteFill, { opacity: Animated.subtract(1, launch) }]}
        >
          <Animated.View
            pointerEvents={open ? 'auto' : 'none'}
            style={[styles.scrim, { opacity: sheetP.interpolate({ inputRange: [0, 1], outputRange: [1, 0], extrapolate: 'clamp' }) }]}
          >
            <Pressable style={styles.flex} sfx="none" onPress={closeSheet} accessibilityLabel={t('close')} />
          </Animated.View>
          <View style={styles.sheetDock} pointerEvents="box-none">
            <Animated.View
              {...(panelFits ? pan.panHandlers : null)}
              pointerEvents={open ? 'auto' : 'none'}
              accessibilityViewIsModal={open}
              style={[styles.sheetShadow, {
                height: L.sheetH,
                transform: [{ translateY: sheetP.interpolate({ inputRange: [0, 1], outputRange: [0, closedY], extrapolate: 'clamp' }) }],
              }]}
            >
              {spec && (
                <View style={[styles.sheet, { gap: L.gap }]}>
                  <View
                    {...(panelFits ? null : pan.panHandlers)}
                    style={[styles.sheetTop, { gap: L.gap, paddingLeft: L.sheetPadL, paddingRight: L.sheetPadR }]}
                  >
                    <View style={styles.grab} />
                    {/* a small label: the question below is the sheet's title */}
                    <View style={[styles.sheetHead, { minHeight: L.headH }]}>
                      {tile(mode, 30)}
                      <Text maxFontSizeMultiplier={GAME_HUD_MAX_FONT_MULT} style={styles.sheetName} numberOfLines={1}>
                        {t(MODE_LABEL_KEYS[mode])}
                      </Text>
                      {topButton}
                      {/* a 48 box around the 40 circle; its margins keep the row as it was */}
                      <Pressable onPress={closeSheet} style={styles.closeBox} accessibilityLabel={t('close')}>
                        <View style={styles.close}>
                          <Ionicons name="close" size={22} color={colors.white} />
                        </View>
                      </Pressable>
                    </View>
                  </View>
                  {panel}
                </View>
              )}
            </Animated.View>
          </View>
        </Animated.View>
      )}
      {focused && (launching || (warmable && warmMode === mode)) && (
        <Animated.View
          style={[StyleSheet.absoluteFill, { opacity: launch }]}
          pointerEvents={playing ? 'auto' : 'none'}
          accessibilityElementsHidden={!playing}
          accessibilityViewIsModal={playing}
          importantForAccessibility={playing ? 'yes' : 'no-hide-descendants'}
        >
          <QuizRunScreen
            key={(spec?.pool === 'board' ? mode + ':' + region : mode) + ':' + runSeq}
            hub={{ mode, region, islands, standby: !playing, veil: !sheet, exit: exitRun }}
          />
        </Animated.View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: 'transparent' },
  flex: { flex: 1 },
  easeClip: { overflow: 'hidden', margin: -SHADOW_ROOM },
  easeRoom: { padding: SHADOW_ROOM },
  easeMeasure: { position: 'absolute', left: 0, right: 0, top: 0 },
  darkOverlay: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(0, 0, 0, 0.5)' },
  washSide: { position: 'absolute', top: 0, bottom: 0, left: 0 },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingLeft: spacing.lg,
    paddingTop: spacing.sm,
  },
  wordmark: { marginTop: 2 },
  landscapeTopBar: { paddingTop: 0 },

  rail: { width: '100%', maxWidth: 680, alignSelf: 'center' },
  // Two columns: the rail and the panel, centred on the screen and in its height.
  body: { flex: 1, width: '100%', maxWidth: HUB_MAX_W, alignSelf: 'center', flexDirection: 'row', alignItems: 'center' },
  // the plate's shadow keeps its room at the rail's sides
  railSide: { alignSelf: 'stretch', flexGrow: 0, flexShrink: 0, marginHorizontal: -PANEL_BLEED },
  railSideBody: { flexGrow: 1, justifyContent: 'center', paddingHorizontal: PANEL_BLEED, paddingVertical: RAIL_PAD_V },
  compactRailBody: { paddingVertical: 0 },
  panelColumn: { minWidth: 0 },
  title: {
    marginLeft: 2,
    color: colors.white,
    fontFamily: 'Lexend-SemiBold',
    textShadowColor: 'rgba(0, 0, 0, 0.45)',
    textShadowOffset: { width: 2, height: 3 },
    textShadowRadius: 6,
  },
  modesSide: { gap: 8 },
  compactModes: { gap: 2 },
  groupHead: {
    height: GROUP_HEAD_H,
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
  markerPlate: { flex: 1, overflow: 'hidden', borderWidth: 2 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
  },
  rowPressed: { opacity: 0.8 },
  tile: { alignItems: 'center', justifyContent: 'center' },
  rowText: { flex: 1 },
  rowTop: { flexDirection: 'row', alignItems: 'center' },
  rowName: {
    textShadowColor: 'rgba(0, 0, 0, 0.5)',
    textShadowOffset: { width: 1, height: 1 },
    textShadowRadius: 2,
  },
  // "Best" above the number it names (web: .quizzesPage__meta, a column).
  rowRecord: { marginLeft: RECORD_GAP, alignItems: 'flex-end', gap: 3 },
  rowBestLabel: { color: 'rgba(255, 255, 255, 0.62)', fontFamily: 'Lexend-Medium', fontSize: 11, lineHeight: 13 },
  rowBest: { color: 'rgba(255, 215, 0, 0.8)', fontFamily: 'Lexend-Medium', fontVariant: ['tabular-nums'] },
  // " / 50,000" beside a row's record (web: .quizzesPage__of)
  rowBestOf: { color: 'rgba(255, 255, 255, 0.55)' },
  // the natural widths of a row's name and record, never seen
  measure: { position: 'absolute', left: 0, top: 0, alignItems: 'flex-start', opacity: 0 },
  summary: { marginTop: 5, fontFamily: 'Lexend', color: 'rgba(255, 255, 255, 0.76)' },
  rowDivider: { position: 'absolute', top: 0, left: 12, right: 12, height: 1, backgroundColor: 'rgba(255, 255, 255, 0.15)' },

  scrim: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(3, 9, 4, 0.62)' },
  sheetDock: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'flex-end' },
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
    backgroundColor: SHEET_BG,
  },
  sheetTop: { paddingTop: 8 },
  grab: { alignSelf: 'center', width: 44, height: 5, marginBottom: -2, borderRadius: 3, backgroundColor: 'rgba(255, 255, 255, 0.28)' },
  sheetHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  sheetName: { flex: 1, color: SOFT, fontFamily: 'Lexend-SemiBold', fontSize: 19 },
  closeBox: { width: CLOSE_BOX, height: CLOSE_BOX, margin: (40 - CLOSE_BOX) / 2, alignItems: 'center', justifyContent: 'center' },
  close: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
  },
  // Beside the rail the panel has room outside its box for the shadows.
  panelScroll: { flex: 1, marginHorizontal: -PANEL_BLEED },
  panelBody: { flexGrow: 1 },
  stage: { flex: 1 },
  // the question (the map page's title), its line, the record
  centerText: { textAlign: 'center' },
  about: { alignItems: 'flex-start' },
  ask: {
    color: colors.white,
    fontFamily: 'Lexend-SemiBold',
    textShadowColor: 'rgba(0, 0, 0, 0.45)',
    textShadowOffset: { width: 0, height: 4 },
    textShadowRadius: 12,
  },
  lede: { color: 'rgba(255, 255, 255, 0.8)', fontFamily: 'Lexend' },
  topCorner: { position: 'absolute', top: 0, end: 0, width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  topDialog: { maxWidth: 400, maxHeight: '100%' },
  topBoard: { marginTop: 2, color: 'rgba(255, 255, 255, 0.72)', fontFamily: 'Lexend-Medium', fontSize: 15 },
  topWindow: {
    flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 6, marginTop: 14, marginBottom: 12,
    paddingVertical: 5, paddingLeft: 9, paddingRight: 11, borderRadius: 999, backgroundColor: 'rgba(255, 255, 255, 0.07)',
  },
  topWindowText: { color: 'rgba(255, 255, 255, 0.77)', fontFamily: 'Lexend-Medium', fontSize: 13 },
  topLogin: { minHeight: 44, justifyContent: 'center' },
  topResults: { height: 236, flexShrink: 1, overflow: 'hidden' },
  topList: { gap: 4 },
  topRow: {
    flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44, paddingLeft: 8, paddingRight: 12,
    borderRadius: 14, backgroundColor: 'rgba(255, 255, 255, 0.04)',
  },
  topRowPressed: { backgroundColor: 'rgba(255, 255, 255, 0.1)' },
  topRowMe: { backgroundColor: 'rgba(255, 215, 0, 0.11)', borderWidth: 1, borderColor: 'rgba(255, 215, 0, 0.3)' },
  topRank: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  topRankText: { color: 'rgba(255, 255, 255, 0.66)', fontFamily: 'Lexend-SemiBold', fontSize: 14, fontVariant: ['tabular-nums'] },
  topText: { fontFamily: 'Lexend-Medium', color: colors.white, fontSize: 16, fontVariant: ['tabular-nums'] },
  topValue: { fontFamily: 'Lexend-SemiBold' },
  topMeText: { color: GOLD },
  topSkel: { height: 12, borderRadius: 6, backgroundColor: 'rgba(255, 255, 255, 0.11)' },
  topEmpty: { alignItems: 'center', paddingTop: 10 },
  topCup: { width: 84, height: 84, borderRadius: 42, marginBottom: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255, 215, 0, 0.13)' },
  topEmptyTitle: { color: colors.white, fontFamily: 'Lexend-SemiBold', fontSize: 20, textAlign: 'center' },
  topEmptyHint: { marginTop: 6, marginBottom: 18, color: 'rgba(255, 255, 255, 0.72)', fontFamily: 'Lexend-Medium', fontSize: 15, textAlign: 'center' },
  topPlay: { minHeight: 54, gap: 10, borderRadius: 18 },
  sheetBest: { color: 'rgba(255, 255, 255, 0.78)', fontFamily: 'Lexend-Medium' },
  sheetBestScore: { color: GOLD, fontFamily: 'Lexend-Bold', fontVariant: ['tabular-nums'] },
  // " / 50,000": the most a run can score (web: .quizzesPage__of)
  sheetBestOf: { color: 'rgba(255, 255, 255, 0.55)', fontFamily: 'Lexend-Medium', fontVariant: ['tabular-nums'] },
  // plain words that wrap; the white rule is one view that slides
  regions: { flexDirection: 'row', flexWrap: 'wrap' },
  centerRegions: { justifyContent: 'center' },
  regionsRow: { flexGrow: 0 },
  pickerDock: { flex: 1, justifyContent: 'flex-end', alignItems: 'center' },
  pickerBackdrop: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(0, 0, 0, 0.65)' },
  picker: { width: '100%', maxWidth: 560, backgroundColor: SHEET_BG, borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingTop: 16, paddingHorizontal: 18, gap: 12 },
  smallOption: { width: '100%', flexDirection: 'row', alignItems: 'center' },
  choices: { flexDirection: 'row', flexWrap: 'wrap' },
  country: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 50, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 12 },
  compactBoard: { minHeight: 44, justifyContent: 'center' },
  landscapeBoard: { justifyContent: 'flex-start', paddingHorizontal: 0, marginTop: 2 },
  landscapeBoardLabel: { flexShrink: 1, minWidth: 0 },
  landscapeBoardText: { fontSize: 13 },
  landscapePickerItem: { minHeight: 44, paddingHorizontal: 6, gap: 4 },
  landscapeSetup: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  landscapeQuestion: { flex: 1, minWidth: 0 },
  selectedCountry: { backgroundColor: 'rgba(255, 255, 255, 0.09)' },
  countryLabel: { color: DIM, fontFamily: 'Lexend-Medium', fontSize: 14, marginRight: 'auto' },
  countryFlag: { width: 26, height: 18 },
  countryName: { color: colors.white, fontFamily: 'Lexend-Medium', fontSize: 16, flexShrink: 1 },
  region: { justifyContent: 'center' },
  regionText: { color: 'rgba(255, 255, 255, 0.72)', fontFamily: 'Lexend-Medium' },
  regionTextOn: { color: colors.white },
  regionRule: { position: 'absolute', top: 0, left: 0, width: RULE_WIDTH, height: 3, borderRadius: 2, backgroundColor: colors.white },
  actions: { alignItems: 'center' },
  partyPlay: { minHeight: Platform.OS === 'android' ? 48 : 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5 },
  partyPlayTextLandscape: { fontSize: 13 },
  partyPlayText: { color: SOFT, fontFamily: 'Lexend-Medium', fontSize: 16, flexShrink: 1 },
  friendsDock: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  friendsBackdrop: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(3, 9, 4, 0.62)' },
  friendsDialog: { width: '100%', maxWidth: 360, padding: 20, borderRadius: 26, backgroundColor: '#0d2013', elevation: 12, shadowColor: '#000', shadowOpacity: 0.4, shadowRadius: 24, shadowOffset: { width: 0, height: 10 } },
  friendsTitle: { color: colors.white, fontSize: 22 },
  friendsChoice: {
    minHeight: 54, justifyContent: 'center', alignItems: 'center', paddingVertical: 8, paddingHorizontal: 12,
    borderRadius: 18, backgroundColor: 'rgba(255, 255, 255, 0.10)',
  },
  friendsCreate: { marginTop: 18, marginBottom: 12, backgroundColor: '#237a42', borderWidth: 2, borderColor: '#329455' },
  friendsChoiceDisabled: { opacity: 0.45 },
  friendsChoiceText: { color: colors.white, fontFamily: 'Lexend-SemiBold', fontSize: 18, textAlign: 'center' },
  play: {
    alignSelf: 'stretch',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 14,
    paddingHorizontal: 20,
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
  // Play's second slot; its option can reach past it while the slot folds
  second: { alignSelf: 'stretch', alignItems: 'center' },
  option: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 12, borderRadius: 10 },
  optionText: { color: SOFT, fontFamily: 'Lexend-Medium' },
});
