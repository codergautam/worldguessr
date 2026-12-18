import { Fragment, useState, useEffect, useCallback, useRef } from 'react';
import {
  View,
  Text,
  ScrollView,
  StyleSheet,
  TextInput,
  Switch,
  ActivityIndicator,
  Animated,
  Keyboard,
  PanResponder,
  Platform,
  useWindowDimensions,
  BackHandler,
} from 'react-native';
import type { ScrollViewInstance, ViewInstance } from 'react-native';
import Reanimated, { Easing, FadeIn, FadeOut, useAnimatedStyle, withTiming, withDelay, ReduceMotion } from 'react-native-reanimated';
import { Pressable } from '../ui/SfxPressable';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import { colors, t } from '../../shared';
import { api, MapItem } from '../../services/api';
import { useAuthStore } from '../../store/authStore';
import { emitHeartUpdate, onHeartUpdate } from '../../store/heartSync';
import MapSection, { SECTION_ORDER, SECTION_LABELS } from '../maps/MapSection';
import MapDetailView from '../maps/MapDetailView';
import SingleplayerModeTiles, { SingleplayerModeTile } from './SingleplayerModeTiles';
import { timerStops, timerForMode, nearestTimerStopIndex, isBlinkTimer } from '@shared/game/blink';
import { quizKey } from '@shared/modes/client';
import { NO_TIMER_SECONDS } from '@shared/modes/catalog';

const mapsIn = FadeIn.duration(240).reduceMotion(ReduceMotion.Never);
const mapsOut = FadeOut.duration(170).reduceMotion(ReduceMotion.Never);
const pickerTiming = { duration: 360, easing: Easing.bezier(0.35, 0, 0.3, 1), reduceMotion: ReduceMotion.Never };
const listFade = { duration: 160, reduceMotion: ReduceMotion.Never };

// Animate the space each section occupies so the centered sheet and Save button
// follow the picker. An exiting layout animation leaves the old rows over the form.
function PickerSection({ children, list = false, mode }: { children: React.ReactNode; list?: boolean; mode?: string }) {
  // The settings below the picker animate their own rows. Only tween the whole
  // section on a game change, or it will lag behind every dropdown frame.
  const [layout, setLayout] = useState<{ height: number; mode?: string; animate: boolean }>();
  const height = layout?.height;
  const style = useAnimatedStyle(() => ({
    height: height != null && layout?.animate ? withTiming(height, pickerTiming) : height,
  }));
  return (
    <Reanimated.View style={[{ overflow: 'hidden' }, style]}>
      {/* Once measured, lay the content out absolutely: an in-flow child is offered only the
          wrapper's animating height, and iOS clamps text to it, so two-line text would measure
          short and creep up frame by frame. The list stays absolute even while collapsed to zero. */}
      <View style={(list || height != null) && { position: 'absolute', top: 0, left: 0, right: 0 }}
        onLayout={(event) => {
          const next = event.nativeEvent.layout.height;
          setLayout((previous) => ({ height: next, mode, animate: mode == null || previous?.mode !== mode }));
        }}>{children}</View>
    </Reanimated.View>
  );
}

const optionTiming = { ...pickerTiming, duration: 250 };

function PartyExpansion({ open, children }: { open: boolean; children: React.ReactNode }) {
  const [height, setHeight] = useState(0);
  const style = useAnimatedStyle(() => ({
    height: withTiming(open ? height : 0, optionTiming),
    opacity: withTiming(open ? 1 : 0, listFade),
  }));
  return (
    <Reanimated.View style={[styles.expansion, style]} pointerEvents={open ? 'auto' : 'none'}
      accessibilityElementsHidden={!open} importantForAccessibility={open ? 'auto' : 'no-hide-descendants'}>
      <View style={styles.expansionContent} onLayout={(event) => setHeight(event.nativeEvent.layout.height)}>
        {children}
      </View>
    </Reanimated.View>
  );
}

function SegmentHighlight({ right }: { right: boolean }) {
  const style = useAnimatedStyle(() => ({
    left: withTiming(right ? '50%' : '0%', optionTiming),
  }));
  return (
    <View pointerEvents="none" style={styles.segmentTrack}>
      <Reanimated.View style={[styles.segmentHighlight, style]} />
    </View>
  );
}

const partyTimerStops = timerStops(false);

export function PartyTimerStepper({ seconds, onChange }: { seconds: number; onChange: (seconds: number) => void }) {
  const off = seconds === NO_TIMER_SECONDS;
  const index = partyTimerStops.findIndex((value) => value >= seconds);
  const lower = off ? undefined : partyTimerStops[(index < 0 ? partyTimerStops.length : index) - 1] ?? NO_TIMER_SECONDS;
  const higher = off ? partyTimerStops[0] : partyTimerStops.find((value) => value > seconds);
  const timerLabel = t('timer');
  return (
    <View style={[styles.partyRow, styles.partyTimerRow]}>
      <Text style={styles.partyLabel}>{timerLabel}</Text>
      <View style={styles.stepperRowInline}>
        <Pressable accessibilityRole="button" accessibilityLabel={`${timerLabel} −`} hitSlop={4}
          onPress={() => lower !== undefined && onChange(lower)} disabled={lower === undefined}
          style={({ pressed }) => [styles.partyStepButton, pressed && styles.partyPressed, lower === undefined && styles.partyDisabled]}>
          <Ionicons name="remove" size={20} color="#fff" />
        </Pressable>
        <Reanimated.Text key={seconds} entering={mapsIn} style={styles.partyStepValue}>{off ? t('timerOff') : t('secondsShort', { secs: seconds })}</Reanimated.Text>
        <Pressable accessibilityRole="button" accessibilityLabel={`${timerLabel} +`} hitSlop={4}
          onPress={() => higher !== undefined && onChange(higher)} disabled={higher === undefined}
          style={({ pressed }) => [styles.partyStepButton, pressed && styles.partyPressed, higher === undefined && styles.partyDisabled]}>
          <Ionicons name="add" size={20} color="#fff" />
        </Pressable>
      </View>
    </View>
  );
}

/**
 * Street View mode. Web (components/maps/mapView.js) has always had three, but
 * mobile collapsed them into one NMPZ boolean and sent `nm: x, npz: x` — so a
 * mobile host could not create a No Move party, and editing the options of an
 * existing No Move party silently upgraded it to NMPZ for everyone.
 * moving = free; noMove = pan/zoom only; nmpz = frozen.
 */
export type SvMode = 'moving' | 'noMove' | 'nmpz';

/** Label for a Street View mode. NMPZ is a proper noun everywhere, untranslated. */
const svModeLabel = (mode: SvMode) =>
  mode === 'nmpz' ? 'NMPZ'
    : mode === 'noMove' ? t('noMove')
      : t('moving');

/** Label for a comms mode — shared by the dropdown trigger and its menu rows. */
const commsLabel = (mode?: 'chat' | 'emotes' | 'none') =>
  mode === 'emotes' ? t('emotes')
    : mode === 'none' ? t('commsOff')
      : t('chat');

/**
 * Inline dropdown option row: label left, compact current-value trigger right —
 * the same silhouette as the sheet's Switch rows — with the options unfolding
 * right-aligned beneath while open. The trigger only ever shows the CURRENT
 * value, so it fits beside any label (the old 3-button segment could not,
 * which is why these briefly went full-width). One component for every
 * dropdown in this sheet, including quiz regions.
 */
export function OptionDropdown<K extends string>({ icon, label, value, options, open, onToggle, onSelect, compact }: {
  icon?: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
  value: K;
  options: readonly { key: K; label: string; sub?: string; disabled?: boolean }[];
  open: boolean;
  onToggle: () => void;
  onSelect: (key: K) => void;
  compact?: boolean;
}) {
  const current = options.find((o) => o.key === value);
  const arrow = useAnimatedStyle(() => ({
    transform: [{ rotate: withTiming(open ? '180deg' : '0deg', optionTiming) }],
  }));
  return (
    <>
      <View style={[styles.optionRow, !icon && styles.partyRow, compact && styles.compactDropdownRow]}>
        <View style={[styles.optionLabel, compact && styles.compactOptionLabel]}>
          {icon && <Ionicons name={icon} size={20} color="#fff" />}
          <Text style={icon ? styles.optionText : styles.partyLabel}>{label}</Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={label}
          accessibilityValue={{ text: current?.label ?? '' }}
          accessibilityState={{ expanded: open }}
          onPress={onToggle}
          style={({ pressed }) => [styles.selectBtn, !icon && styles.partySelect, compact && styles.compactSelectBtn, pressed && { opacity: 0.7 }]}
        >
          <Text style={icon ? styles.selectBtnText : styles.partyLabel}>{current?.label ?? ''}</Text>
          <Reanimated.View style={arrow}>
            <Ionicons name="chevron-down" size={16} color="rgba(255,255,255,0.7)" />
          </Reanimated.View>
        </Pressable>
      </View>
      <PartyExpansion open={open}>
        <View style={styles.selectMenu}>
          {options.map((o) => (
            <Pressable
              key={o.key}
              accessibilityRole="button"
              accessibilityState={{ selected: value === o.key, disabled: o.disabled }}
              disabled={o.disabled}
              onPress={() => onSelect(o.key)}
              style={({ pressed }) => [styles.selectItem, o.disabled && { opacity: 0.45 }, pressed && { opacity: 0.7 }]}
            >
              <View style={styles.optionLabelTextStack}>
                <Text style={[styles.selectItemText, !icon && styles.partyMenuText, value === o.key && styles.selectItemTextActive]}>
                  {o.label}
                </Text>
                {o.sub ? <Text style={styles.optionSubtext}>{o.sub}</Text> : null}
              </View>
              {value === o.key && <Ionicons name="checkmark" size={16} color="#4CAF50" />}
            </Pressable>
          ))}
        </View>
      </PartyExpansion>
    </>
  );
}

export type PartyField = 'game' | 'region' | 'format' | 'rounds' | 'timer' | 'streetView';

interface MapSelectorModalProps {
  visible: boolean;
  onClose: () => void;
  onSave?: () => boolean;
  partyGame?: {
    initialField?: PartyField;
    mode: string;
    label: string;
    artwork: React.ReactNode;
    mapLabel?: string;
    mapArtwork?: React.ReactNode;
    choices: readonly { key: string; label: string; artwork: React.ReactNode; disabled?: boolean }[];
    onChange: (mode: string) => void;
    unavailable?: boolean;
  };
  quizOptions?: React.ReactNode;
  onSelectMap: (slug: string, name: string) => void;
  currentMapSlug: string;
  /** Street View mode — three-way, matching web mapView.js (see SvMode). */
  svMode: SvMode;
  onSvModeChange: (v: SvMode) => void;
  timerEnabled: boolean;
  onTimerToggle: (v: boolean) => void;
  timerDuration: number;
  onTimerDurationChange: (s: number) => void;
  /**
   * Offer the Blink stops (0.1-5s). Only singleplayer runs blink rounds;
   * parties (the server rejects timePerRound < 10) would run them as a real
   * clock, so the default is off.
   */
  allowBlink?: boolean;
  showOptions?: boolean;
  showSingleplayerModes?: boolean;
  currentSingleplayerMode?: SingleplayerModeTile | null;
  /** Optional rounds stepper (for party mode) */
  rounds?: number;
  onRoundsChange?: (r: number) => void;
  /**
   * Optional intra-party team-mode config (party mode only — web
   * partyModal.js Game Mode section). Purely presentational: the parent owns
   * the state, the send, and the team-duel timer-default rule.
   */
  teamConfig?: TeamConfig;
  onTeamConfigChange?: (config: TeamConfig) => void;
  /**
   * Party comms mode: chat XOR emotes, host-set, chat default (user ruling;
   * web partyModal.js parity). The row renders only when the handler is
   * provided (singleplayer callers omit it).
   */
  comms?: 'chat' | 'emotes' | 'none';
  onCommsChange?: (v: 'chat' | 'emotes' | 'none') => void;
  /**
   * Which comms modes this host may pick. Guest hosts get emotes/off only:
   * they can neither send chat nor moderate a chat room, so 'chat' is not
   * theirs to offer (user ruling — they used to get no choice at all).
   */
  commsChoices?: readonly ('chat' | 'emotes' | 'none')[];
  /**
   * Party guest access (host-only, party mode only): false = signed-in
   * accounts only. Rendered only when the handler is provided. Sent via its
   * own setPartySecurity message — never rides setPrivateGameOptions (that
   * regenerates locations). The LOCK control lives on the lobby card by the
   * game code, not here.
   */
  allowGuests?: boolean;
  onAllowGuestsChange?: (v: boolean) => void;
}

export interface TeamConfig {
  enabled: boolean;
  scoring: 'closest' | 'average';
  allowTeamPick: boolean;
}

interface SelectedMapInfo {
  slug: string;
  hearts?: number;
  hearted?: boolean;
}

export default function MapSelectorModal({
  visible,
  onClose,
  onSave,
  partyGame,
  quizOptions,
  onSelectMap,
  currentMapSlug,
  svMode,
  onSvModeChange,
  timerEnabled,
  onTimerToggle,
  timerDuration,
  onTimerDurationChange,
  allowBlink = false,
  showOptions = true,
  showSingleplayerModes = false,
  currentSingleplayerMode = null,
  rounds,
  onRoundsChange,
  teamConfig,
  onTeamConfigChange,
  comms,
  onCommsChange,
  commsChoices = ['chat', 'emotes', 'none'],
  allowGuests,
  onAllowGuestsChange,
}: MapSelectorModalProps) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const compactParty = !!onSave && width - insets.left - insets.right <= 360;
  const shortParty = !!onSave && height <= 520;
  const denseParty = shortParty || (compactParty && height <= 700);
  const { secret } = useAuthStore();
  const SHEET_TOP = insets.top + (shortParty ? 0 : 12);
  const SHEET_HEIGHT = height - SHEET_TOP;

  const [mapHome, setMapHome] = useState<Record<string, MapItem[]>>({});
  const [searchResults, setSearchResults] = useState<MapItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const searchTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrollRef = useRef<ScrollViewInstance>(null);
  const optionsScrollRef = useRef<ScrollViewInstance>(null);
  const scrollOffsetRef = useRef(0);
  // Search bar's y inside the scroll content (it's a direct child, so
  // onLayout.y IS the scroll target). Used to pin it to the top on focus.
  const searchBarYRef = useRef(0);

  // When a map is tapped, show its detail view inline
  const [selectedMap, setSelectedMap] = useState<SelectedMapInfo | null>(null);
  // Keep a ref to the selected map so detail view stays mounted during exit animation
  const selectedMapRef = useRef<SelectedMapInfo | null>(null);
  const slideAnim = useRef(new Animated.Value(0)).current; // 0 = list, 1 = detail

  // Sheet slide-up animation (mimics iOS pageSheet)
  const sheetAnim = useRef(new Animated.Value(SHEET_HEIGHT)).current;
  const backdropAnim = useRef(new Animated.Value(0)).current;
  const [mounted, setMounted] = useState(false);
  const [openDropdown, setOpenDropdown] = useState<'game' | 'map' | 'comms' | 'streetView' | null>(null);
  const gameOpen = openDropdown === 'game';
  const initialField = partyGame?.initialField;
  const target = useRef<ViewInstance>(null);
  const content = useRef<ViewInstance>(null);
  const scrollToTarget = () => {
    if (initialField === 'game' || !target.current || !content.current) return;
    target.current.measureLayout(content.current, (_, y) => {
      optionsScrollRef.current?.scrollTo({ y: Math.max(0, y - 12), animated: false });
    });
  };
  const listStyle = useAnimatedStyle(() => ({
    opacity: withDelay(gameOpen ? 60 : 120, withTiming(gameOpen ? 1 : 0, listFade), ReduceMotion.Never),
  }));
  const arrowStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: withTiming(gameOpen ? '180deg' : '0deg', pickerTiming) }],
  }));
  const closingRef = useRef(false);
  const showMaps = !quizOptions;
  const pickingMap = !!partyGame && openDropdown === 'map';
  const mapBrowserOpen = showMaps && (!partyGame || pickingMap);
  const closeMaps = useCallback(() => {
    Keyboard.dismiss();
    setOpenDropdown(null);
  }, []);

  const animateOpen = useCallback(() => {
    sheetAnim.setValue(onSave ? 0 : SHEET_HEIGHT);
    backdropAnim.setValue(0);
    Animated.parallel([
      Animated.spring(sheetAnim, {
        toValue: 0,
        damping: 28,
        stiffness: 300,
        useNativeDriver: true,
      }),
      Animated.timing(backdropAnim, {
        toValue: 1,
        duration: onSave ? 170 : 300,
        useNativeDriver: true,
      }),
    ]).start();
  }, [SHEET_HEIGHT, onSave]);

  const animateClose = useCallback(() => {
    if (closingRef.current) return;
    if (onSave && !onSave()) return;
    closingRef.current = true;
    // The search keyboard must never outlive the sheet: this covers every exit
    // (checkmark, backdrop tap, swipe-down, Android back, map selected).
    Keyboard.dismiss();
    const fade = Animated.timing(backdropAnim, {
      toValue: 0,
      duration: onSave ? 180 : 250,
      useNativeDriver: true,
    });
    const exit = onSave ? fade : Animated.parallel([
      Animated.timing(sheetAnim, { toValue: SHEET_HEIGHT, duration: 250, useNativeDriver: true }),
      fade,
    ]);
    exit.start(() => {
      closingRef.current = false;
      onClose();
    });
  }, [SHEET_HEIGHT, onClose, onSave]);

  useEffect(() => {
    if (visible) {
      closingRef.current = false;
      setOpenDropdown(initialField === 'streetView' || (initialField === 'game' && partyGame?.choices.length) ? initialField : null);
      setMounted(true);
      // Small delay so React renders the sheet before animating
      const frame = requestAnimationFrame(() => {
        if (!closingRef.current) animateOpen();
      });
      return () => cancelAnimationFrame(frame);
    } else {
      setMounted(false);
      setOpenDropdown(null);
      setSelectedMap(null);
      selectedMapRef.current = null;
      slideAnim.setValue(0);
      sheetAnim.setValue(SHEET_HEIGHT);
      backdropAnim.setValue(0);
    }
  }, [visible]);

  // Swipe-down to dismiss
  const animateCloseRef = useRef(animateClose);
  animateCloseRef.current = animateClose;
  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      // Ignored while closing: setValue or a spring would stop the exit.
      onMoveShouldSetPanResponder: (_, g) => !closingRef.current && g.dy > 10 && Math.abs(g.dy) > Math.abs(g.dx),
      onPanResponderMove: (_, g) => {
        if (!closingRef.current && g.dy > 0) sheetAnim.setValue(g.dy);
      },
      onPanResponderRelease: (_, g) => {
        if (closingRef.current) return;
        if (g.dy > 120 || g.vy > 0.5) {
          animateCloseRef.current();
        } else {
          Animated.spring(sheetAnim, {
            toValue: 0,
            damping: 28,
            stiffness: 300,
            useNativeDriver: true,
          }).start();
        }
      },
    })
  ).current;

  const isLandscape = width > 600;
  const numCols = isLandscape ? 3 : 2;
  const countryNumCols = isLandscape ? 4 : 3;

  const showDetail = useCallback((map: SelectedMapInfo) => {
    selectedMapRef.current = map;
    setSelectedMap(map);
    slideAnim.setValue(0);
    Animated.timing(slideAnim, {
      toValue: 1,
      duration: 250,
      useNativeDriver: true,
    }).start();
  }, [slideAnim]);

  const hideDetail = useCallback(() => {
    Animated.timing(slideAnim, {
      toValue: 0,
      duration: 250,
      useNativeDriver: true,
    }).start(() => {
      setSelectedMap(null);
      selectedMapRef.current = null;
    });
  }, [slideAnim]);

  useEffect(() => {
    if (!visible) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (onSave && selectedMapRef.current) hideDetail();
      else if (pickingMap) closeMaps();
      else if (onSave && openDropdown) setOpenDropdown(null);
      else animateClose();
      return true;
    });
    return () => sub.remove();
  }, [visible, animateClose, hideDetail, onSave, openDropdown, pickingMap, closeMaps]);

  // Fetch map home data when modal opens. Read secret via getState() at the
  // moment of fetch so we never use a stale closure value, AND guard with a
  // fetchToken so a stale in-flight anon fetch can't overwrite a fresh
  // authenticated fetch (the race that was making myMaps/likedMaps not show).
  const fetchTokenRef = useRef(0);
  useEffect(() => {
    if (!visible || !mapBrowserOpen) return;
    if (pickingMap) scrollOffsetRef.current = 0;
    const myToken = ++fetchTokenRef.current;
    setLoading(true);
    const currentSecret = useAuthStore.getState().secret;
    console.log('[MapSelectorModal] fetchMapHome — secret present:', !!currentSecret);
    api.mapHome(currentSecret || undefined)
      .then((data) => {
        if (myToken !== fetchTokenRef.current) return;
        setMapHome(data as Record<string, MapItem[]>);
      })
      .catch((e) => {
        if (myToken !== fetchTokenRef.current) return;
        console.error('Failed to fetch maps:', e);
      })
      .finally(() => {
        if (myToken !== fetchTokenRef.current) return;
        setLoading(false);
      });
  }, [visible, secret, mapBrowserOpen, pickingMap]);

  const handleSearch = useCallback((text: string) => {
    setSearchQuery(text);
    if (searchTimeoutRef.current) clearTimeout(searchTimeoutRef.current);

    if (!text || text.trim().length < 3) {
      setSearchResults([]);
      setSearchLoading(false);
      return;
    }

    setSearchLoading(true);
    searchTimeoutRef.current = setTimeout(async () => {
      try {
        const q = text.trim().toLowerCase();
        // Filter local country maps by substring match
        const countryMaps = (mapHome['countryMaps'] ?? []).filter(
          (m) => m.name?.toLowerCase().includes(q)
        );
        const results = await api.searchMap(text.trim());
        const communityResults = Array.isArray(results) ? results : [];
        // Country matches first, then community results
        setSearchResults([...countryMaps, ...communityResults]);
      } catch {
        // Still show country matches even if API fails
        const q = text.trim().toLowerCase();
        const countryMaps = (mapHome['countryMaps'] ?? []).filter(
          (m) => m.name?.toLowerCase().includes(q)
        );
        setSearchResults(countryMaps);
      } finally {
        setSearchLoading(false);
      }
    }, 400);
  }, [mapHome]);

  // Navigate to inline detail view with slide animation. Drop the search
  // keyboard first — the sheet stays open, so nothing else would dismiss it
  // and it sat over the detail view.
  const handleMapPress = useCallback((map: MapItem) => {
    Keyboard.dismiss();
    const slug = map.slug || map.countryMap;
    showDetail({
      slug: slug!,
      hearts: map.hearts,
      hearted: map.hearted,
    });
  }, [showDetail]);

  // "Select Map" from detail view
  const handleDetailPlay = useCallback((slug: string, name: string) => {
    selectedMapRef.current = null;
    setSelectedMap(null);
    // Leave the detail in place through the picker fade. Reset on the next open.
    if (!partyGame) slideAnim.setValue(0);
    onSelectMap(slug, name);
    if (partyGame) closeMaps();
    else if (!onSave) animateClose();
  }, [onSelectMap, slideAnim, animateClose, onSave, partyGame, closeMaps]);

  // Sync heart changes from detail page back to tile lists
  useEffect(() => {
    return onHeartUpdate(({ mapId, hearted: h, hearts: hc }) => {
      setMapHome((prev) => {
        const updated = { ...prev };
        Object.keys(updated).forEach((section) => {
          if (Array.isArray(updated[section])) {
            updated[section] = updated[section].map((m) =>
              m.id === mapId ? { ...m, hearts: hc, hearted: h } : m
            );
          }
        });
        return updated;
      });
      setSearchResults((prev) =>
        prev.map((m) => (m.id === mapId ? { ...m, hearts: hc, hearted: h } : m))
      );
    });
  }, []);

  // Heart functionality (same as maps tab)
  const [heartingMap, setHeartingMap] = useState('');
  const lastHeartTimeRef = useRef(0);
  const handleHeartMap = useCallback(async (map: MapItem) => {
    if (!secret) return;
    if (!map.id || heartingMap) return;
    const now = Date.now();
    if (now - lastHeartTimeRef.current < 500) return;
    lastHeartTimeRef.current = now;
    setHeartingMap(map.id);

    const newHearted = !map.hearted;
    const newHearts = map.hearts + (newHearted ? 1 : -1);

    const updateMaps = (mapId: string, hearted: boolean, hearts: number) => {
      setMapHome((prev) => {
        const updated = { ...prev };
        Object.keys(updated).forEach((section) => {
          if (Array.isArray(updated[section])) {
            updated[section] = updated[section].map((m) =>
              m.id === mapId ? { ...m, hearts, hearted } : m
            );
          }
        });
        return updated;
      });
      setSearchResults((prev) =>
        prev.map((m) => (m.id === mapId ? { ...m, hearts, hearted } : m))
      );
    };

    updateMaps(map.id, newHearted, newHearts);

    try {
      const result = await api.heartMap(secret, map.id);
      if (result.success) {
        updateMaps(map.id, result.hearted, result.hearts);
        emitHeartUpdate({ mapId: map.id, hearted: result.hearted, hearts: result.hearts });
      } else {
        updateMaps(map.id, map.hearted!, map.hearts);
      }
    } catch (e) {
      console.error('Heart map error:', e);
      updateMaps(map.id, map.hearted!, map.hearts);
    } finally {
      setHeartingMap('');
    }
  }, [secret, heartingMap]);

  const isSearching = searchQuery.trim().length >= 3;

  if (!mounted || !visible) return null;
  const Settings = partyGame ? PickerSection : Fragment;
  const mapBrowser = (
    <>
      {!partyGame && <View style={styles.sectionHeader}>
        <View style={styles.sectionAccent} />
        <Text style={styles.sectionHeaderText}>{t('selectMap')}</Text>
      </View>}

      {/* Search — ABOVE the mode tiles. Mode tiles (World / Country
          Guesser / Continent Guesser) are not part of search; they
          disappear entirely the moment any text is typed. */}
      <View
        style={styles.searchContainer}
        onLayout={(e) => { searchBarYRef.current = e.nativeEvent.layout.y; }}
      >
        <Ionicons name="search" size={18} color="#666" />
        <TextInput
          style={styles.searchInput}
          placeholder={t('searchForMaps')}
          placeholderTextColor="#999"
          value={searchQuery}
          onChangeText={handleSearch}
          // Pin the bar to the top of the sheet when focused: under
          // edgeToEdge the window never resizes for the keyboard, so
          // Android's native scroll-into-view is dead (and iOS never
          // had one) — a low-sitting bar stayed buried under the IME.
          // Top position = guaranteed clearance at any keyboard height,
          // with results painting right below it.
          onFocus={() => {
            scrollRef.current?.scrollTo({
              y: Math.max(0, searchBarYRef.current - 8),
              animated: true,
            });
          }}
          returnKeyType="search"
          autoCorrect={false}
        />
        {searchQuery.length > 0 && (
          <Pressable onPress={() => handleSearch('')} hitSlop={8}>
            <Ionicons name="close-circle" size={18} color="#999" />
          </Pressable>
        )}
      </View>

      {searchQuery.trim().length === 0 && (
        showSingleplayerModes ? (
          <SingleplayerModeTiles
            currentMode={currentSingleplayerMode}
            onSelect={(mode) => {
              if (mode === 'world') onSelectMap('all', t('world'));
              if (mode === 'country') onSelectMap('__countryGuesser', t('countryGuesser'));
              if (mode === 'continent') onSelectMap('__continentGuesser', t('continentGuesser'));
              animateClose();
            }}
          />
        ) : (
          <Pressable
            style={({ pressed }) => [
              styles.allCountriesTile,
              currentMapSlug === 'all' && styles.allCountriesTileActive,
              pressed && { opacity: 0.8 },
            ]}
            onPress={() => handleDetailPlay('all', t('world'))}
          >
            <LinearGradient
              colors={['#1a4423', '#245734']}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={StyleSheet.absoluteFill}
            />
            <Ionicons name="globe-outline" size={24} color="#fff" />
            <Text style={styles.allCountriesText}>{t('world')}</Text>
            {currentMapSlug === 'all' && (
              <Ionicons name="checkmark-circle" size={20} color="#4CAF50" />
            )}
          </Pressable>
        )
      )}

      {/* Map Sections */}
      {loading ? (
        // Same height floor as the search branch: keeps the focus
        // pin-to-top scroll reachable if the user taps search mid-load.
        <View style={{ minHeight: SHEET_HEIGHT }}>
          <View style={styles.centered}>
            <ActivityIndicator size="large" color="#4CAF50" />
            <Text style={styles.loadingText}>{t('loadingMaps')}</Text>
          </View>
        </View>
      ) : isSearching ? (
        /* Keep the search bar pinned while swapping results and loading states. */
        <View style={{ minHeight: SHEET_HEIGHT }}>
          {(() => {
            const countryResults = searchResults.filter((m) => m.countryMap);
            const communityResults = searchResults.filter((m) => !m.countryMap);
            return (
              <>
                {countryResults.length > 0 && (
                  <MapSection
                    title={t('countries')}
                    maps={countryResults}
                    isCountry
                    onMapPress={handleMapPress}
                    onHeartMap={secret ? handleHeartMap : undefined}
                    heartingMapId={heartingMap}
                    numCols={countryNumCols}
                  />
                )}
                {communityResults.length > 0 && (
                  <MapSection
                    title={t('communityMaps')}
                    maps={communityResults}
                    onMapPress={handleMapPress}
                    onHeartMap={secret ? handleHeartMap : undefined}
                    heartingMapId={heartingMap}
                    numCols={numCols}
                  />
                )}
              </>
            );
          })()}
          {!searchLoading && searchResults.length === 0 && (
            <View style={styles.centered}>
              <Ionicons name="search" size={32} color="rgba(255,255,255,0.3)" />
              <Text style={styles.loadingText}>{t('noMapsFound')}</Text>
            </View>
          )}
          {searchLoading && (
            <ActivityIndicator size="small" color="white" style={{ marginTop: 12 }} />
          )}
        </View>
      ) : (
        <>
          {SECTION_ORDER.map((key) => {
            const maps = mapHome[key];
            if (!Array.isArray(maps) || maps.length === 0) return null;
            return (
              <MapSection
                key={key}
                title={t(SECTION_LABELS[key])}
                maps={maps}
                isCountry={key === 'countryMaps'}
                onMapPress={handleMapPress}
                onHeartMap={secret ? handleHeartMap : undefined}
                heartingMapId={heartingMap}
                numCols={key === 'countryMaps' ? countryNumCols : numCols}
                scrollRef={scrollRef}
                scrollOffsetRef={scrollOffsetRef}
              />
            );
          })}
        </>
      )}

    </>
  );

  // The editor stays mounted under the full-screen browser, including its scroll position.
  const renderSheet = (browser: boolean) => {
    const editingParty = !!onSave && !browser;
    return (
      <Animated.View
        pointerEvents={editingParty && pickingMap ? 'none' : 'auto'}
        accessibilityElementsHidden={editingParty && pickingMap}
        importantForAccessibility={editingParty && pickingMap ? 'no-hide-descendants' : 'auto'}
        needsOffscreenAlphaCompositing={editingParty}
        style={[
          browser ? [styles.mapScreen, {
            paddingTop: insets.top, paddingBottom: insets.bottom, paddingLeft: insets.left, paddingRight: insets.right,
            opacity: backdropAnim,
          }] : onSave ? [styles.partySheet, {
            opacity: backdropAnim,
            transform: [{ scale: backdropAnim.interpolate({ inputRange: [0, 1], outputRange: [0.97, 1] }) }],
          }] : [styles.sheet, { top: SHEET_TOP, height: SHEET_HEIGHT, transform: [{ translateY: sheetAnim }] }],
        ]}
      >
        {!onSave && <View style={styles.handleBar} {...panResponder.panHandlers}>
          <View style={styles.handle} />
        </View>}

        <View style={editingParty ? styles.partyContainer : [styles.container, !onSave && { paddingBottom: insets.bottom, paddingLeft: insets.left, paddingRight: insets.right }]}>
        {/* List view - slides left when detail is shown */}
        <Animated.View style={[
          editingParty ? styles.partyContainer : styles.slidePanel,
          !editingParty && {
            transform: [{
              translateX: slideAnim.interpolate({
                inputRange: [0, 1],
                outputRange: [0, -width],
              }),
            }],
          },
        ]}>
            {browser ? (
              <View style={styles.partyHeader}>
                <Pressable style={styles.closeBtn} accessibilityRole="button" accessibilityLabel={t('back')} onPress={closeMaps}>
                  <Ionicons name="chevron-back" size={22} color="#fff" />
                </Pressable>
                <Text accessibilityRole="header" style={styles.partyHeading}>{t('selectMap')}</Text>
                <View style={{ width: 36 }} />
              </View>
            ) : onSave ? (
              <View style={[styles.partyHeader, shortParty && styles.shortPartyHeader]}>
                <View style={{ width: 36 }} />
                <Text accessibilityRole="header" numberOfLines={1} adjustsFontSizeToFit style={[styles.partyHeading, (compactParty || shortParty) && styles.compactPartyHeading]}>
                  {t('editOptions')}
                </Text>
                <Pressable style={[styles.closeBtn, styles.saveCheck]} accessibilityRole="button" accessibilityLabel={t('save')} hitSlop={4} onPress={animateClose}>
                  <Ionicons name="checkmark" size={22} color="#fff" />
                </Pressable>
              </View>
            ) : (
              <View style={styles.header}>
                <Text accessibilityRole="header" style={styles.headerTitle}>{t('gameOptions')}</Text>
                <Pressable style={({ pressed }) => [styles.closeBtn, pressed && { opacity: 0.6 }]}
                  accessibilityLabel={t('close')} onPress={animateClose}>
                  <Ionicons name="checkmark" size={24} color="#fff" />
                </Pressable>
              </View>
            )}

            <ScrollView
              ref={editingParty ? optionsScrollRef : scrollRef}
              style={editingParty && { flexGrow: 0 }}
              onScroll={editingParty ? undefined : (e) => { scrollOffsetRef.current = e.nativeEvent.contentOffset.y; }}
              scrollEventThrottle={16}
              contentContainerStyle={[styles.scrollContent, onSave && styles.partyScrollContent, compactParty && styles.compactScrollContent]}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
            >
              <View ref={editingParty ? content : undefined} collapsable={false}>
              {partyGame && !browser && <>
                <Text accessibilityRole="header" style={[styles.partyLabel, { marginBottom: 5 }]}>{t('gameMode')}</Text>
                <View style={styles.partyGameCard}>
                  <PickerSection>
                    <Pressable accessibilityRole="button" accessibilityLabel={t('quizGame')} accessibilityHint={t(quizKey(partyGame.mode, 'PartyDescription'))}
                      accessibilityValue={{ text: partyGame.label }} accessibilityState={{ expanded: gameOpen }}
                      disabled={!partyGame.choices.length}
                      style={styles.partyGameTrigger}
                      onPress={() => {
                        Keyboard.dismiss();
                        setOpenDropdown(gameOpen ? null : 'game');
                      }}>
                      {gameOpen ? <Text style={styles.partyGameSub}>{t('classicMode')}</Text> : (
                        <View style={styles.partySelection}>
                          {partyGame.artwork}
                          <View style={styles.partyChoice}>
                            <Text style={styles.partyGameName}>{partyGame.label}</Text>
                            <Text style={styles.partyHint}>{t(quizKey(partyGame.mode, 'PartyDescription'))}</Text>
                          </View>
                        </View>
                      )}
                      {!!partyGame.choices.length && <Reanimated.View style={[styles.partyArrow, arrowStyle]}>
                        <Ionicons name="chevron-down" size={16} color="#fff" />
                      </Reanimated.View>}
                    </Pressable>
                  </PickerSection>
                  <PickerSection list>
                    <Reanimated.View style={[{ height: gameOpen ? 'auto' : 0 }, listStyle]}
                      pointerEvents={gameOpen ? 'auto' : 'none'} accessibilityElementsHidden={!gameOpen}
                      importantForAccessibility={gameOpen ? 'auto' : 'no-hide-descendants'}>
                      {partyGame.choices.map(({ key, label, artwork, disabled }, index) => (
                        <Fragment key={key}>
                          {index === 1 && (
                            <Text accessibilityRole="header" style={[styles.partyGameSub, styles.quizHeading]}>
                              {t('quizModes')} <Text style={styles.quizNew}>{t('partyQuizNew')}</Text>
                            </Text>
                          )}
                          <Pressable accessibilityRole="button" accessibilityState={{ disabled, selected: key === partyGame.mode }}
                            disabled={disabled} onPress={() => { partyGame.onChange(key); setOpenDropdown(null); }}
                            style={[styles.partyGameChoice, disabled && styles.partyDisabled]}>
                            {artwork}
                            <Text style={styles.partyChoiceName}>{label}</Text>
                            <Ionicons name={key === partyGame.mode ? 'checkmark-circle' : 'ellipse-outline'} size={24}
                              color={key === partyGame.mode ? '#56d364' : 'rgba(255,255,255,0.35)'} />
                          </Pressable>
                        </Fragment>
                      ))}
                      {partyGame.unavailable && <Text style={styles.optionHint}>{t('quizNeedsUpdate')}</Text>}
                      <View style={{ height: 6 }} />
                    </Reanimated.View>
                  </PickerSection>
                </View>
              </>}
              {!browser && <Settings {...(partyGame ? { mode: partyGame.mode } : {})}>
                {partyGame?.mapLabel != null && (
                  <View style={[styles.partyGameCard, styles.partyMapCard]}>
                    <Pressable accessibilityRole="button" accessibilityLabel={t('map')}
                      accessibilityValue={{ text: partyGame.mapLabel }}
                      onPress={() => {
                        Keyboard.dismiss();
                        slideAnim.setValue(0);
                        setOpenDropdown('map');
                      }}
                      style={({ pressed }) => [styles.partyGameTrigger, styles.partyMapTrigger, pressed && styles.partyPressed]}>
                      {partyGame.mapArtwork}
                      <View style={styles.partyChoice}>
                        <Text style={styles.partyMapLabel}>{t('map')}</Text>
                        <Text style={styles.partyMapName} numberOfLines={2}>{partyGame.mapLabel}</Text>
                      </View>
                      <Text style={styles.partyChange}>{t('change')}</Text>
                    </Pressable>
                  </View>
                )}
              {showOptions && (
              <View style={[styles.optionsCard, onSave && styles.partyOptionsCard,
                  compactParty && styles.compactOptionsCard, denseParty && styles.densePartyOptionsCard]}>
                {quizOptions ? <View ref={target} onLayout={initialField ? scrollToTarget : undefined}>{quizOptions}</View> : <>
                {/* Game Mode: Classic (FFA) vs Team Duel + the team
                    sub-options (party mode only — web partyModal.js). */}
                {teamConfig && onTeamConfigChange && (
                  <>
                    <View ref={initialField === 'format' ? target : undefined} onLayout={scrollToTarget} style={styles.formatRow}>
                      <View style={styles.optionLabel}>
                        <Text style={styles.partyLabel}>{t(partyGame ? 'partyFormat' : 'gameMode')}</Text>
                      </View>
                      <View style={[styles.segRow, styles.formatChoices]}>
                        <SegmentHighlight right={teamConfig.enabled} />
                        {([false, true] as const).map((team) => (
                          <Pressable
                            key={String(team)}
                            accessibilityRole="button" accessibilityState={{ selected: teamConfig.enabled === team }}
                            accessibilityHint={t(team ? 'teamDuelModeHint' : 'classicModeHint')}
                            style={styles.segBtn}
                            onPress={() => onTeamConfigChange({ ...teamConfig, enabled: team })}
                          >
                            <Text
                              style={[
                                styles.segBtnText,
                                teamConfig.enabled === team && styles.segBtnTextActive,
                              ]}
                            >
                              {t(team ? 'teamDuel' : 'classicMode')}
                            </Text>
                          </Pressable>
                        ))}
                      </View>
                    </View>
                    <Text style={styles.formatHint}>{t(teamConfig.enabled ? 'teamDuelModeHint' : 'classicModeHint')}</Text>
                    <PartyExpansion open={teamConfig.enabled}>
                        <View style={styles.segRow}>
                          <SegmentHighlight right={teamConfig.scoring === 'average'} />
                          {(['closest', 'average'] as const).map((mode) => (
                            <Pressable
                              key={mode}
                              accessibilityRole="button" accessibilityState={{ selected: teamConfig.scoring === mode }}
                              style={styles.segBtn}
                              onPress={() => onTeamConfigChange({ ...teamConfig, scoring: mode })}
                            >
                              <Text
                                numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}
                                style={[
                                  styles.segBtnText,
                                  teamConfig.scoring === mode && styles.segBtnTextActive,
                                ]}
                              >
                                {t(mode === 'average' ? 'scoringAverage' : 'scoringClosest')}
                              </Text>
                            </Pressable>
                          ))}
                        </View>
                        <Text style={styles.formatHint}>
                          {t(teamConfig.scoring === 'average' ? 'scoringAverageHint' : 'scoringClosestHint')}
                        </Text>
                        <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: teamConfig.allowTeamPick }}
                          onPress={() => onTeamConfigChange({ ...teamConfig, allowTeamPick: !teamConfig.allowTeamPick })}
                          style={[styles.optionLabel, styles.teamPick]}>
                          <Ionicons name={teamConfig.allowTeamPick ? 'checkbox' : 'square-outline'} size={21} color="#fff" />
                          <Text style={styles.partyLabel}>{t('allowTeamPick')}</Text>
                        </Pressable>
                    </PartyExpansion>
                  </>
                )}
                {/* Rounds (party mode only) */}
                {onRoundsChange && rounds !== undefined && (
                  <>
                    <View ref={initialField === 'rounds' ? target : undefined} onLayout={scrollToTarget} style={styles.partyRow}>
                      <View style={styles.optionLabel}>
                        <Text style={styles.partyLabel}>{t('rounds')}</Text>
                      </View>
                      <View style={styles.stepperRowInline}>
                        <Pressable
                          hitSlop={4}
                          style={({ pressed }) => [styles.partyStepButton, pressed && styles.partyPressed, rounds <= 1 && styles.partyDisabled]}
                          onPress={() => onRoundsChange(Math.max(1, rounds - 1))}
                          disabled={rounds <= 1}
                        >
                          <Ionicons name="remove" size={20} color="#fff" />
                        </Pressable>
                        <Reanimated.Text key={rounds} entering={mapsIn} style={styles.partyStepValue}>{rounds}</Reanimated.Text>
                        <Pressable
                          hitSlop={4}
                          style={({ pressed }) => [styles.partyStepButton, pressed && styles.partyPressed, rounds >= 20 && styles.partyDisabled]}
                          onPress={() => onRoundsChange(Math.min(20, rounds + 1))}
                          disabled={rounds >= 20}
                        >
                          <Ionicons name="add" size={20} color="#fff" />
                        </Pressable>
                      </View>
                    </View>
                  </>
                )}
                {onSave && <View ref={initialField === 'timer' ? target : undefined} onLayout={scrollToTarget}>
                  <PartyTimerStepper seconds={timerEnabled ? timerDuration : NO_TIMER_SECONDS}
                    onChange={(seconds) => onTimerDurationChange(seconds === NO_TIMER_SECONDS ? 0 : seconds)} />
                </View>}
                {/* Street View mode — Moving / No Move / NMPZ, the same three
                    the web dropdown offers (mapView.js). */}
                <View ref={initialField === 'streetView' ? target : undefined} onLayout={scrollToTarget}>
                <OptionDropdown
                  icon={onSave ? undefined : 'footsteps-outline'}
                  compact={compactParty}
                  label={t(onRoundsChange ? 'partyMovement' : 'mode')}
                  value={svMode}
                  options={[
                    { key: 'moving', label: svModeLabel('moving') },
                    { key: 'noMove', label: svModeLabel('noMove') },
                    { key: 'nmpz', label: 'NMPZ', sub: t('nmpzExpansion') },
                  ] as const}
                  open={openDropdown === 'streetView'}
                  onToggle={() => setOpenDropdown((open) => open === 'streetView' ? null : 'streetView')}
                  onSelect={(mode) => { onSvModeChange(mode); setOpenDropdown(null); }}
                />

                </View>

                {!onSave && <>
                <View style={styles.divider} />
                <View style={styles.optionRow}>
                  <View style={styles.optionLabel}>
                    <Ionicons name="timer-outline" size={20} color="#fff" />
                    <Text style={styles.optionText}>{t('enableTimer')}</Text>
                  </View>
                  <Switch
                    value={timerEnabled}
                    onValueChange={onTimerToggle}
                    trackColor={{ false: 'rgba(255,255,255,0.2)', true: '#4CAF50' }}
                    thumbColor="#fff"
                  />
                </View>

                {/* Timer Duration Stepper. Walks the web slider's stops; the
                    low end (0.1-5s) is a Blink round (shared/game/blink.js),
                    offered only where blink rounds run (allowBlink). Nearest
                    stop, not indexOf: a value that is not a stop (a 45s timer
                    set from the web party modal) used to read as index 0. */}
                {timerEnabled && (() => {
                  const stops = timerStops(allowBlink);
                  const secs = timerForMode(timerDuration, allowBlink);
                  const i = nearestTimerStopIndex(stops, secs);
                  const last = stops.length - 1;
                  return (
                  <View style={styles.stepperRow}>
                    <Pressable
                      style={({ pressed }) => [styles.stepperBtn, pressed && { opacity: 0.6 }, i <= 0 && { opacity: 0.3 }]}
                      onPress={() => onTimerDurationChange(stops[Math.max(0, i - 1)])}
                      disabled={i <= 0}
                    >
                      <Ionicons name="remove" size={20} color="#fff" />
                    </Pressable>
                    <Text style={styles.stepperValue}>
                      {t('secondsShort', { secs })}{allowBlink && isBlinkTimer(secs) ? ` (${t('blink')})` : ''}
                    </Text>
                    <Pressable
                      style={({ pressed }) => [styles.stepperBtn, pressed && { opacity: 0.6 }, i >= last && { opacity: 0.3 }]}
                      onPress={() => onTimerDurationChange(stops[Math.min(last, i + 1)])}
                      disabled={i >= last}
                    >
                      <Ionicons name="add" size={20} color="#fff" />
                    </Pressable>
                  </View>
                  );
                })()}
                </>}

                </>}

                {/* Comms mode — chat XOR emotes, party mode only (web
                    partyModal.js parity; chat is the fresh-party default).
                    Guest hosts get emotes/off only (commsChoices). */}
                {onCommsChange && (
                  <>
                    <OptionDropdown
                      compact={compactParty}
                      label={t('communication')}
                      value={comms ?? 'chat'}
                      options={commsChoices.map((mode) => ({ key: mode, label: commsLabel(mode) }))}
                      open={openDropdown === 'comms'}
                      onToggle={() => setOpenDropdown((open) => open === 'comms' ? null : 'comms')}
                      onSelect={(mode) => { onCommsChange(mode); setOpenDropdown(null); }}
                    />
                  </>
                )}

                {/* Guest access (web partyModal parity: guests off =
                    signed-in accounts only). Lock is the button by the game
                    code on the lobby card. */}
                {onAllowGuestsChange && (
                  <>
                    <View style={[styles.partyRow, styles.switchGroup]}>
                      <View style={styles.optionLabel}>
                        <Text style={styles.partyLabel}>{t('allowGuests')}</Text>
                      </View>
                      <Switch
                        style={styles.partySwitch}
                        value={allowGuests !== false}
                        onValueChange={onAllowGuestsChange}
                        trackColor={{ false: 'rgba(255,255,255,0.2)', true: '#4CAF50' }}
                        thumbColor="#fff"
                      />
                    </View>
                  </>
                )}
              </View>
              )}
              </Settings>}
              {!editingParty && mapBrowserOpen && mapBrowser}
              </View>
              <View style={{ height: onSave ? 5 : 40 }} />
            </ScrollView>
            {editingParty && (
              <View style={styles.partyFooter}>
                <Pressable accessibilityRole="button" onPress={animateClose}
                  style={({ pressed }) => [styles.partySave, pressed && styles.savePressed]}>
                  <Text style={styles.partySaveText}>{t('save')}</Text>
                </Pressable>
              </View>
            )}
        </Animated.View>

        {/* Detail view - slides in from the right */}
        {!editingParty && (selectedMap || selectedMapRef.current) && (
          <Animated.View style={[
            styles.slidePanel,
            styles.detailPanel,
            !onSave && { paddingBottom: insets.bottom, paddingLeft: insets.left, paddingRight: insets.right },
            {
              transform: [{
                translateX: slideAnim.interpolate({
                  inputRange: [0, 1],
                  outputRange: [width, 0],
                }),
              }],
            },
          ]}>
            <MapDetailView
              slug={(selectedMap || selectedMapRef.current)!.slug}
              onBack={hideDetail}
              onPlay={handleDetailPlay}
              playLabel={t('selectMap')}
              initialHearts={(selectedMap || selectedMapRef.current)!.hearts}
              initialHearted={(selectedMap || selectedMapRef.current)!.hearted}
            />
          </Animated.View>
        )}
        </View>
      </Animated.View>
    );
  };

  return (
    <View style={[styles.overlay, !!onSave && {
      alignItems: 'center', justifyContent: 'center',
      paddingTop: insets.top + 12, paddingBottom: insets.bottom + 12,
      paddingHorizontal: Math.max(insets.left, insets.right) + 12,
    }]}>
      {/* Dark backdrop */}
      <Animated.View
        style={[styles.backdrop, { opacity: backdropAnim.interpolate({ inputRange: [0, 1], outputRange: [0, onSave ? 0.62 : 0.5] }) }]}
      >
        {!onSave && <Pressable sfx="none" style={StyleSheet.absoluteFill} onPress={animateClose} />}
      </Animated.View>

      {renderSheet(false)}
      {pickingMap && (
        <Reanimated.View style={StyleSheet.absoluteFill} entering={mapsIn} exiting={mapsOut}
          needsOffscreenAlphaCompositing accessibilityViewIsModal>
          {renderSheet(true)}
        </Reanimated.View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFill,
    zIndex: 100,
  },
  backdrop: {
    ...StyleSheet.absoluteFill,
    backgroundColor: '#000',
  },
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    backgroundColor: '#0a1a0c',
    borderTopLeftRadius: 14,
    borderTopRightRadius: 14,
    overflow: 'hidden',
  },
  mapScreen: { ...StyleSheet.absoluteFill, backgroundColor: '#0a1a0c' },
  partySheet: {
    width: '100%', maxWidth: 480, maxHeight: '100%', flexShrink: 1, overflow: 'hidden',
    backgroundColor: '#142516', borderRadius: 20, borderWidth: 1, borderColor: 'rgba(255,255,255,0.28)',
  },
  partyContainer: { flexShrink: 1, overflow: 'hidden' },
  handleBar: {
    alignItems: 'center',
    paddingTop: 8,
    paddingBottom: 4,
  },
  handle: {
    width: 36,
    height: 5,
    borderRadius: 3,
    backgroundColor: 'rgba(255,255,255,0.3)',
  },
  container: {
    flex: 1,
    overflow: 'hidden',
  },
  slidePanel: {
    flex: 1,
  },
  detailPanel: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: '#0a1a0c',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.1)',
  },
  headerTitle: {
    fontSize: 22,
    fontFamily: 'Lexend-Bold',
    color: '#fff',
    flexShrink: 1,
  },
  saveCheck: { backgroundColor: colors.primary, borderRadius: 10 },
  partyHeader: { backgroundColor: 'rgba(0,0,0,0.15)', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingHorizontal: 18, paddingVertical: 5 },
  shortPartyHeader: { paddingVertical: 4 },
  partyHeading: { flex: 1, minWidth: 0, color: '#fff', fontFamily: 'Lexend-SemiBold', textAlign: 'center', fontSize: 21 },
  compactPartyHeading: { fontSize: 19 },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(255,255,255,0.15)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  scrollContent: {
    paddingHorizontal: 20,
    paddingTop: 16,
  },
  partyScrollContent: { paddingTop: 8, paddingHorizontal: 16 },
  compactScrollContent: { paddingHorizontal: 14 },
  partyGameCard: {
    marginBottom: 4, paddingHorizontal: 12, borderRadius: 12, overflow: 'hidden',
    borderWidth: 1, borderColor: '#ffffff1c', backgroundColor: '#ffffff14',
  },
  partyGameTrigger: { flexDirection: 'row', alignItems: 'center', paddingVertical: 6, gap: 8 },
  partySelection: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 9 },
  partyHint: { letterSpacing: -0.2, color: '#ffffffbf', fontFamily: 'Lexend', fontSize: 13, lineHeight: 17, marginTop: 2 },
  partyArrow: { marginLeft: 'auto' },
  partyChoice: { flex: 1 },
  partyLabel: { color: '#fff', fontFamily: 'Lexend-Medium', fontSize: 15, flexShrink: 1 },
  partyMapCard: { marginTop: 4, marginBottom: 10 },
  partyMapTrigger: { paddingVertical: 10 },
  partyMapLabel: { color: '#ffffffbf', fontFamily: 'Lexend', fontSize: 13, lineHeight: 17 },
  partyMapName: { color: '#fff', fontFamily: 'Lexend-Medium', fontSize: 18, lineHeight: 24 },
  partyGameName: { color: '#fff', fontFamily: 'Lexend-Medium', fontSize: 16, lineHeight: 21 },
  partyChange: {
    color: '#8cdda3', fontFamily: 'Lexend-SemiBold', fontSize: 15, paddingHorizontal: 12,
    paddingVertical: 7, borderRadius: 9, overflow: 'hidden', backgroundColor: '#ffffff10',
  },
  partyGameSub: { color: 'rgba(255,255,255,0.75)', fontFamily: 'Lexend-Medium', fontSize: 14 },
  quizNew: { color: '#ffd700' },
  quizHeading: { marginTop: 6, paddingVertical: 10, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: 'rgba(255,255,255,0.15)' },
  partyGameChoice: { minHeight: 44, gap: 12, flexDirection: 'row', alignItems: 'center' },
  partyChoiceName: { flex: 1, color: '#fff', fontFamily: 'Lexend-Medium', fontSize: 17 },
  partyPressed: { opacity: 0.7 },
  partyDisabled: { opacity: 0.45 },
  partyFooter: { paddingHorizontal: 16, paddingTop: 6, paddingBottom: 10 },
  partySave: {
    minHeight: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14, borderRadius: 16,
    backgroundColor: '#237a42', borderWidth: 1.5, borderColor: '#329455', elevation: 6,
    shadowColor: colors.black, shadowOffset: { width: 0, height: 8 }, shadowOpacity: 0.35, shadowRadius: 12,
  },
  savePressed: { backgroundColor: '#1c6c39', transform: [{ scale: 0.98 }] },
  partySaveText: { color: '#fff', fontFamily: 'Lexend-Bold', fontSize: 17, letterSpacing: 0.4 },

  // Game Options
  optionsCard: {
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderRadius: 16,
    padding: 16,
    marginBottom: 24,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
  },
  partyOptionsCard: { padding: 0, borderWidth: 0, marginBottom: 0, backgroundColor: 'transparent' },
  densePartyOptionsCard: { paddingVertical: 8 },
  compactOptionsCard: { paddingHorizontal: 0 },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: 8,
    paddingVertical: 4,
  },
  compactDropdownRow: { flexWrap: 'wrap', rowGap: 6 },
  // OptionDropdown: compact trigger inline with the label (Switch-row
  // silhouette), options unfolding right-aligned beneath while open.
  selectBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 1,
    maxWidth: '55%',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
  },
  compactSelectBtn: { gap: 4, paddingHorizontal: 6, flexShrink: 0, maxWidth: '100%', marginLeft: 'auto' },
  selectBtnText: {
    color: '#fff',
    fontFamily: 'Lexend-SemiBold',
    fontSize: 14,
    flexShrink: 1,
  },
  selectMenu: {
    alignSelf: 'flex-end',
    minWidth: 200,
    marginTop: 2,
    marginBottom: 6,
    borderRadius: 10,
    overflow: 'hidden',
    backgroundColor: 'rgba(0,0,0,0.35)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
  },
  selectItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  selectItemText: {
    color: 'rgba(255,255,255,0.75)',
    fontFamily: 'Lexend-SemiBold',
    fontSize: 14,
  },
  partyMenuText: { fontSize: 15, fontFamily: 'Lexend-Medium' },
  selectItemTextActive: {
    color: '#fff',
  },
  optionLabel: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flexShrink: 1,
    minWidth: 0,
  },
  compactOptionLabel: { gap: 8, flexShrink: 0, maxWidth: '100%' },
  optionLabelTextStack: {
    flexShrink: 1,
  },
  optionText: {
    fontSize: 16,
    fontFamily: 'Lexend-SemiBold',
    color: '#fff',
    flexShrink: 1,
  },
  optionSubtext: {
    fontSize: 12,
    fontFamily: 'Lexend',
    color: 'rgba(255,255,255,0.4)',
  },
  divider: {
    height: 1,
    backgroundColor: 'rgba(255,255,255,0.1)',
    marginVertical: 12,
  },
  partyRow: {
    minHeight: 40, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8, paddingVertical: 2,
  },
  partySelect: { width: 140, justifyContent: 'space-between', paddingHorizontal: 10, paddingVertical: 5 },
  switchGroup: { marginTop: 5 },
  partySwitch: Platform.OS === 'ios' ? { height: 31, transform: [{ translateY: 5 }] } : {},
  expansion: { overflow: 'hidden' },
  expansionContent: { position: 'absolute', top: 0, left: 0, right: 0 },
  teamPick: { minHeight: 38 },
  formatRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  formatHint: { textAlign: 'center', fontSize: 13, fontFamily: 'Lexend', color: '#ffffffbf', marginTop: 5, marginBottom: 4 },
  formatChoices: { marginTop: 0, width: '69%' },
  // Segmented control (Game Mode / Scoring).
  segRow: {
    flexDirection: 'row',
    backgroundColor: 'rgba(0,0,0,0.22)',
    borderRadius: 12,
    padding: 3,
    marginTop: 3,
  },
  segBtn: {
    flex: 1,
    paddingVertical: 6,
    paddingHorizontal: 4,
    borderRadius: 9,
    alignItems: 'center',
  },
  segmentTrack: { position: 'absolute', top: 3, bottom: 3, left: 3, right: 3 },
  segmentHighlight: { width: '50%', height: '100%', backgroundColor: colors.primary, borderRadius: 8 },
  segBtnText: {
    textAlign: 'center',
    fontSize: 15,
    fontFamily: 'Lexend-SemiBold',
    color: 'rgba(255,255,255,0.7)',
  },
  segBtnTextActive: {
    color: '#fff',
  },
  optionHint: {
    fontSize: 12,
    fontFamily: 'Lexend',
    color: 'rgba(255,255,255,0.4)',
    marginTop: 6,
    marginBottom: 4,
  },
  stepperRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 8,
    gap: 16,
  },
  stepperRowInline: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  partyStepButton: {
    width: 34, height: 32, borderRadius: 8, backgroundColor: 'rgba(255,255,255,0.08)',
    justifyContent: 'center', alignItems: 'center',
  },
  stepperBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(255,255,255,0.15)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  stepperValue: {
    fontSize: 18,
    fontFamily: 'Lexend-Bold',
    color: '#4CAF50',
    width: 140,
    flexShrink: 1,
    fontVariant: ['tabular-nums'],
    textAlign: 'center',
  },
  partyTimerRow: { flexWrap: 'wrap', marginBottom: 6 },
  partyStepValue: { minWidth: 48, color: '#fff', fontFamily: 'Lexend-Medium', textAlign: 'center', fontVariant: ['tabular-nums'], fontSize: 15 },

  // Section header
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 16,
  },
  sectionAccent: {
    width: 4,
    height: 22,
    borderRadius: 2,
    backgroundColor: '#3a7a52',
  },
  sectionHeaderText: {
    fontSize: 20,
    fontFamily: 'Lexend-SemiBold',
    color: '#fff',
  },

  // All Countries tile
  allCountriesTile: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 16,
    borderRadius: 12,
    marginBottom: 16,
    overflow: 'hidden',
    borderWidth: 2,
    borderColor: 'rgba(255,255,255,0.1)',
  },
  allCountriesTileActive: {
    borderColor: '#4CAF50',
  },
  allCountriesText: {
    flex: 1,
    fontSize: 16,
    fontFamily: 'Lexend-SemiBold',
    color: '#fff',
  },

  // Search
  searchContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.95)',
    borderRadius: 25,
    paddingHorizontal: 16,
    gap: 8,
    borderWidth: 2,
    borderColor: 'rgba(255,255,255,0.2)',
    marginBottom: 20,
  },
  searchInput: {
    flex: 1,
    paddingVertical: 12,
    fontSize: 15,
    lineHeight: 20,
    letterSpacing: 0,
    color: '#333',
  },

  // States
  centered: {
    alignItems: 'center',
    paddingVertical: 40,
    gap: 12,
  },
  loadingText: {
    fontSize: 15,
    fontFamily: 'Lexend',
    color: 'rgba(255,255,255,0.7)',
  },
});
