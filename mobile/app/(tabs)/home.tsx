import { useEffect, useLayoutEffect, useRef, useState, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Animated,
  Easing,
  ScrollView,
  useWindowDimensions,
  ActivityIndicator,
  Alert,
  Linking,
} from 'react-native';
import SiteBackground from '../../src/components/SiteBackground';
import { Pressable } from '../../src/components/ui/SfxPressable';
import { LinearGradient } from 'expo-linear-gradient';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, usePathname, useFocusEffect, useNavigation, useNavigationContainerRef } from 'expo-router';
import { runAfterInteractions } from '../../src/utils/afterInteractions';
import Ionicons from '@expo/vector-icons/Ionicons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Reanimated, {
  Easing as ReanimatedEasing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { colors, resolveLeague, t } from '../../src/shared';
import StampsTile from '../../src/components/home/StampsTile';
import PlayerCard, {
  homeCornerHeight,
  playerCardHeight,
  playerCardMetrics,
  CORNER_GAP,
  type PlayerCardMetrics,
} from '../../src/components/home/PlayerCard';
import { useAuthStore } from '../../src/store/authStore';
import { useSiteAccent } from '../../src/store/siteBackgroundStore';
import { useMultiplayerStore } from '../../src/store/multiplayerStore';
import { api } from '../../src/services/api';
import { haptics } from '../../src/services/haptics';
import { spacing, borderRadius } from '../../src/styles/theme';
import { homeMenuTextSize, homeTitleSize } from '../../src/styles/webType';
import ModeItem, { HeroModeItem, HomeMenuGroup, HomeMenuRule } from '../../src/components/home/ModeItem';
import AccountSelectSheet from '../../src/components/auth/AccountSelectSheet';
import { useLoginPrompt } from '../../src/hooks/useGoogleSignIn';
import WhatsNewModal from '../../src/components/WhatsNewModal';
import Season1NoticeModal from '../../src/components/Season1NoticeModal';
import PlayerName from '../../src/components/PlayerName';
import { useOnboardingStore } from '../../src/store/onboardingStore';
import { onboardingAnalytics } from '../../src/services/onboardingAnalytics';
import { useSettingsStore } from '../../src/store/settingsStore';
import { SINGLEPLAYER_DEFAULT_MODE_KEY } from '../../src/hooks/useCountryGuesserGame';
import { prefetchDailyStatus } from '../../src/components/daily/prefetchDailyStatus';
import DailyStreakBadge from '../../src/components/daily/DailyStreakBadge';
import { useDailyMenuStatus } from '../../src/components/daily/useDailyMenuStatus';
import { runGameInterstitial } from '../../src/services/ads';
import { dismissAllSafe, resetRootStackTo } from '../../src/utils/navigation';
import { TEAM_SUPPORT } from '../../src/services/websocketConfig';

type GameMode = 'singleplayer' | 'quizzes' | 'dailyChallenge' | 'rankedDuel' | 'unrankedDuel' | '2v2' | 'createGame' | 'joinGame' | 'communityMaps';


/**
 * Entrance for the home nav column — web verbatim: `.g2_nav_ui > *` plays the
 * SAME `nav_slide_in 0.3s ease-in-out` on every child at once (title,
 * dividers, button groups, footer), so the whole column glides in as ONE unit
 * the moment it mounts. No per-button stagger (a previous version staggered
 * each row 60ms apart from -80px — the "fly-in parade" — which web never
 * does), and no auth gating: the menu list is static (Ranked shows for guests
 * too, 2v2 is a compile-time flag), so there is nothing to wait for and the
 * wave starts immediately, underneath the native splash fade-out.
 *
 * One hook instance drives every block (the same Animated.Values are shared
 * across the header/menu/footer Animated.Views), exactly like one CSS
 * keyframe animating all children in lock-step.
 */
// Web slides each nav child from translateX(-100%); the mobile column
// (title ≈230px, menu maxWidth 300) starts fully offscreen-left the same way.
const NAV_SLIDE_FROM = -300;
const INITIAL_AUTH_REVEAL_MAX_WAIT_MS = 900;
const HOME_TITLE_TO_DIVIDER_GAP = spacing.md;
const DIVIDER_VERTICAL_MARGIN = spacing.sm;
const AUTH_LAYOUT_TRANSITION_MS = 320;
const FORUM_URL = 'https://worldguessr.forum';
const FORUM_BRIDGE_URL = 'https://www.worldguessr.com/forum-bridge?code=';

/** Web-parity title size (.home__title formula — see webType.ts). The
 *  lineHeight keeps the fontSize + spacing.sm relationship that the header
 *  and wideMenuLift math have always consumed. */
function homeTitleMetrics(width: number, height: number) {
  const fontSize = homeTitleSize(width, height);
  return { fontSize, lineHeight: fontSize + spacing.sm };
}

function useInitialHomeRevealReady(authLoading: boolean) {
  const [ready, setReady] = useState(!authLoading);

  useEffect(() => {
    if (ready) return;
    if (!authLoading) {
      setReady(true);
      return;
    }

    // Never strand the menu behind a slow/offline 15s auth request. The
    // timeout reveals the collision-safe pending geometry; a late restored
    // profile can then appear without moving the menu.
    const timeout = setTimeout(() => setReady(true), INITIAL_AUTH_REVEAL_MAX_WAIT_MS);
    return () => clearTimeout(timeout);
  }, [authLoading, ready]);

  return ready;
}

function useNavEntrance(ready: boolean) {
  const slide = useRef(new Animated.Value(NAV_SLIDE_FROM)).current;
  const opacity = useRef(new Animated.Value(0)).current;
  const [complete, setComplete] = useState(false);

  useEffect(() => {
    if (!ready) {
      slide.setValue(NAV_SLIDE_FROM);
      opacity.setValue(0);
      setComplete(false);
      return undefined;
    }

    setComplete(false);
    // 300ms ease-in-out on both channels = web's `nav_slide_in 0.3s ease-in-out`.
    const entrance = Animated.parallel([
      Animated.timing(slide, {
        toValue: 0,
        duration: 300,
        easing: Easing.inOut(Easing.ease),
        useNativeDriver: true,
      }),
      Animated.timing(opacity, {
        toValue: 1,
        duration: 300,
        easing: Easing.inOut(Easing.ease),
        useNativeDriver: true,
      }),
    ]);
    entrance.start(({ finished }) => {
      if (finished) setComplete(true);
    });
    return () => entrance.stop();
  }, [ready, slide, opacity]);

  return {
    style: { transform: [{ translateX: slide }], opacity },
    complete,
  };
}

/* The header pill row is GONE. `HeaderPills` laid out [Stamps] [ELO/league]
   under a username button and a friends button — four controls in two rows,
   three of which opened tabs of the same screen. All four are one PlayerCard
   now (src/components/home/PlayerCard.tsx), which keeps every invariant that
   block documented and enforces them in one place instead of across a row:

     1. THE RESERVED HEIGHT. The header still renders a hidden clone to reserve
        its own height, and the guest state still has to reserve the SAME height
        or the menu jumps at login. The card does it with a `ghost` copy of
        itself rather than a hand-matched spacer, so the two cannot drift.
     2. NOTHING WAITS ON A SECOND ROUND TRIP — `stamps`, `stampsEnabled` and
        `elo` all arrive in the auth response.
     3. THE CORNER GROWS LEFTWARD. The card is right-anchored, so changing
        account values extend into open space. Inside the card, ELO stays in
        normal flow so its first digit shares the username's left edge. */

/**
 * The top-right corner: the player card (or the login button) with the
 * Community Maps button under it.
 *
 * ONE component, rendered TWICE — by the interactive absolute overlay and by
 * the hidden in-flow clone that reserves the header's height. They must produce
 * identical layout, so they share this code rather than two hand-copied JSX
 * blocks that drift.
 *
 * MAPS SITS HERE, not in the menu below. It is not a game mode — the map picker
 * is reachable from Singleplayer already — and it is not account chrome either,
 * so it is neither a menu row nor a row inside the card. It is simply the next
 * item in the corner, which is exactly where the web build puts it.
 */
type HeaderCornerPart = 'all' | 'account' | 'wallet';
type HeaderCornerVariant = 'card' | 'login' | 'measure' | 'ghost';

function HeaderCorner({
  variant,
  part = 'all',
  cardMetrics,
  loginMetrics,
  username,
  countryCode,
  nameGlow,
  elo,
  league,
  animateCounters,
  showStamps,
  stamps,
  authLoading,
  onCardPress,
  onEloPress,
  onLogin,
  onStampsPress,
}: {
  /** card = signed in; measure/ghost = static layout clones. */
  variant: HeaderCornerVariant;
  /** Compact portrait measures the two rows separately so the title can share
   *  the wallet row without ever entering the profile card's row. */
  part?: HeaderCornerPart;
  cardMetrics: PlayerCardMetrics;
  loginMetrics: { paddingHorizontal: number; paddingVertical: number; fontSize: number; lineHeight: number; gap: number };
  username: string;
  countryCode?: string | null;
  nameGlow?: string | null;
  elo: number | null;
  league: ReturnType<typeof resolveLeague> | null;
  animateCounters: boolean;
  showStamps: boolean;
  stamps: number;
  authLoading: boolean;
  onCardPress?: () => void;
  onEloPress?: () => void;
  onLogin?: () => void;
  onStampsPress?: () => void;
}) {
  const ghost = variant === 'ghost';
  const measurement = variant === 'measure';
  // The equipped background's palette, or WorldGuessr green. See useSiteAccent
  // for why this corner and the menu are the only things that follow it.
  const accent = useSiteAccent();
  return (
    <View style={styles.headerRight}>
      {part !== 'wallet' && (variant === 'login' ? (
        <Pressable
          style={({ pressed }) => [
            styles.accountBtn,
            { backgroundColor: pressed ? accent.primary : accent.primaryTransparent },
            {
              paddingHorizontal: loginMetrics.paddingHorizontal,
              paddingVertical: loginMetrics.paddingVertical,
            },
            authLoading && styles.accountBtnDisabled,
          ]}
          onPress={onLogin}
          disabled={authLoading}
        >
          <View style={[styles.accountBtnContent, { gap: loginMetrics.gap }]}>
            {authLoading ? (
              <>
                <Text style={[styles.accountBtnText, { fontSize: loginMetrics.fontSize, lineHeight: loginMetrics.lineHeight }]}>
                  {t('login')}
                </Text>
                <ActivityIndicator size="small" color={colors.white} />
              </>
            ) : (
              <>
                <Ionicons name="person-circle" size={16} color={colors.white} />
                <Text style={[styles.accountBtnText, { fontSize: loginMetrics.fontSize, lineHeight: loginMetrics.lineHeight }]}>
                  {t('login')}
                </Text>
              </>
            )}
          </View>
        </Pressable>
      ) : (
        <PlayerCard
          metrics={cardMetrics}
          username={username}
          countryCode={countryCode}
          nameGlow={nameGlow}
          elo={elo}
          league={league}
          animateElo={animateCounters}
          onPress={onCardPress}
          onEloPress={onEloPress}
          ghost={ghost}
          measurement={measurement}
        />
      ))}

      {/* ONE chip under the card now: what you can spend. Community Maps used
          to sit beside it and is a footer icon button instead — it was never
          account chrome, and pairing it with the balance meant its label had to
          track a type size chosen for a currency figure.

          MEASUREMENT COPIES RENDER THE TILE TOO. Compact portrait measures the
          signed-in account and wallet rows separately; its guest state instead
          measures the smaller Login control beside the title. */}
      {part !== 'account' && (
        <View style={styles.cornerChips}>
          <StampsTile
            visible={showStamps || ghost}
            stamps={stamps}
            animate={animateCounters}
            height={cardMetrics.chipHeight}
            markSize={cardMetrics.chipMarkSize}
            valueSize={cardMetrics.chipValueSize}
            onPress={onStampsPress}
            ghost={ghost}
            measurement={measurement}
          />
        </View>
      )}
    </View>
  );
}

function OutlinedTitle({
  children,
  fontSize,
  lineHeight,
  minFontSize,
}: {
  children: string;
  fontSize: number;
  lineHeight: number;
  /** The fit-shrink floor: the mark must stay above the menu rows. */
  minFontSize: number;
}) {
  const offsets = [
    { x: -1, y: -1 },
    { x: 1, y: -1 },
    { x: -1, y: 1 },
    { x: 1, y: 1 },
    { x: 0, y: -1 },
    { x: 0, y: 1 },
    { x: -1, y: 0 },
    { x: 1, y: 0 },
  ];

  // Every paint layer gets the same measured width and fitting rules. Compact
  // phones give this mark a full row; wider layouts still share the header with
  // account chrome, where fitting is the final collision guard. The floor used
  // to be a flat 0.58, which could shrink the mark BELOW the menu rows beside
  // a wide corner card (owner, Aug 29: "looks so bad"); it is the rows' size
  // now, so the mark always leads the rail.
  const textProps = {
    numberOfLines: 1,
    adjustsFontSizeToFit: true,
    minimumFontScale: Math.min(1, minFontSize / fontSize),
    maxFontSizeMultiplier: 1,
  } as const;
  const responsiveType = { fontSize, lineHeight };

  return (
    <View style={styles.titleStack}>
      {offsets.map((offset, i) => (
        <Text
          key={i}
          {...textProps}
          style={[
            styles.title,
            responsiveType,
            styles.titleStroke,
            { left: offset.x, top: offset.y },
          ]}
        >
          {children}
        </Text>
      ))}
      <Text {...textProps} style={[styles.title, responsiveType, styles.titleShadow]}>{children}</Text>
      <Text {...textProps} style={[styles.title, responsiveType]}>{children}</Text>
    </View>
  );
}

// Footer icon button height.
const FOOTER_ICON_HEIGHT = 44;

// Module-level flags so moderation popup only shows once per app session
let modPopupDismissedBan = false;
let modPopupDismissedNameChange = false;

export default function HomeScreen() {
  const router = useRouter();
  const rootNavRef = useNavigationContainerRef();
  const singleplayerDefaultModeRef = useRef<Promise<string | null> | null>(null);
  const singleplayerOpeningRef = useRef(false);
  // Field selectors: the whole-store read re-rendered home on every auth write.
  const user = useAuthStore((s) => s.user);
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const authLoading = useAuthStore((s) => s.isLoading);
  const secret = useAuthStore((s) => s.secret);
  const updateUser = useAuthStore((s) => s.updateUser);

  // A streak staff restored on the account (lost to a bug), as on web
  // (components/home.js). The server hands it out once with its mode; it then
  // replaces that streak stored on this device.
  // Waits for the stored streaks to load, or that load would overwrite the
  // restored value.
  const pendingStreakRestore = user?.countryStreakRestore;
  const streaksLoaded = useOnboardingStore((s) => s.loaded);
  useEffect(() => {
    if (pendingStreakRestore == null || !secret || !streaksLoaded) return;
    api.claimCountryStreak(secret)
      .then(({ streak, mode }) => {
        updateUser({ countryStreakRestore: null });
        const target = ({ classic: 'world', countryGuessr: 'country', continent: 'continent' } as const)[mode ?? 'classic'];
        if (Number.isInteger(streak) && target) useOnboardingStore.getState().setStreak(target, streak as number);
      })
      .catch(() => {});
  }, [pendingStreakRestore, secret, streaksLoaded, updateUser]);
  // The equipped background's palette, or WorldGuessr green when nothing is
  // equipped — which is very nearly everybody, and renders identically to what
  // this screen hardcoded before the accent existed.
  const accent = useSiteAccent();

  // Daily streak status for the home menu pill (mirrors web's DailyMenuItem).
  const dailyStatus = useDailyMenuStatus(secret ?? null);

  // Warm the only async preference needed by the Singleplayer button while the
  // menu is already on-screen. Refresh on every return from a game because the
  // map selector can change this value without remounting the persistent Home
  // tab. The press path can then hand off immediately instead of releasing the
  // button, repainting the menu, and only later starting navigation.
  useFocusEffect(useCallback(() => {
    singleplayerOpeningRef.current = false;
    singleplayerDefaultModeRef.current = AsyncStorage
      .getItem(SINGLEPLAYER_DEFAULT_MODE_KEY)
      .catch(() => null);
  }, []));

  const [accountSheetVisible, setAccountSheetVisible] = useState(false);
  // When a guest taps an account-gated mode (Ranked / 2v2), the sheet opens
  // with that mode's pitch instead of the generic sign-in copy.
  const [loginUpsell, setLoginUpsell] = useState<'2v2' | 'ranked' | null>(null);
  // Opens the sign-in sheet (email + code first; Apple/Google as buttons
  // inside it) on both platforms.
  const handleLogin = useLoginPrompt(() => {
    setLoginUpsell(null);
    setAccountSheetVisible(true);
  });
  const [whatsNewDemo, setWhatsNewDemo] = useState(false);
  const [restoringAccount, setRestoringAccount] = useState(false);
  const [dismissedBanBanner, setDismissedBanBanner] = useState(modPopupDismissedBan);
  const [dismissedNameChangeBanner, setDismissedNameChangeBanner] = useState(modPopupDismissedNameChange);
  const [modPopupReady, setModPopupReady] = useState(false);
  const modPopupAnim = useRef(new Animated.Value(0)).current;
  const [openingCommunity, setOpeningCommunity] = useState(false);
  const openingCommunityRef = useRef(false);

  // Opening wave: header, menu and footer all share this one entrance (web:
  // one keyframe on all `.g2_nav_ui` children). The header actions overlay
  // reuses only its opacity — a top-right element sliding in from the LEFT
  // would read wrong, and web's account corner doesn't slide either.
  const initialHomeRevealReady = useInitialHomeRevealReady(authLoading);
  const { style: navEntrance, complete: navEntranceComplete } = useNavEntrance(initialHomeRevealReady);

  // Mount the profile tab behind home once the menu has finished entering and
  // the JS thread is idle. A lazily mounted tab built the whole profile, decoded
  // its photo and loaded its data inside the 200ms tab fade, so only the first
  // open after launch stuttered. Guests' account tab is a single button.
  const tabNavigation = useNavigation<{ preload: (name: string, params?: object) => void }>();
  useEffect(() => {
    if (!navEntranceComplete || !secret) return undefined;
    // Same params as the card's navigate, so the tap changes no route state.
    const task = runAfterInteractions(() => tabNavigation.preload('account', { tab: 'profile' }));
    return () => task.cancel();
  }, [navEntranceComplete, secret, tabNavigation]);

  // The backdrop settles from a gentle zoom while the native splash dissolves
  // over it, so app-open reads as one continuous reveal instead of a hard cut.
  // Runs once per mount = once per app open (home stays mounted thereafter).
  const bgScale = useRef(new Animated.Value(1.05)).current;
  useEffect(() => {
    const settle = Animated.timing(bgScale, {
      toValue: 1,
      duration: 1400,
      easing: Easing.out(Easing.quad),
      useNativeDriver: true,
      // The photograph's subtle tail must not hold launch-time service work;
      // the shorter navigation wave remains the interaction boundary.
      isInteraction: false,
    });
    settle.start();
    return () => settle.stop();
  }, [bgScale]);

  // Warm the Daily Challenge cache once the session resolves, so opening
  // /daily has no layout shift (mirrors web's home-rendered DailyMenuItem).
  // Gated on !authLoading so a logged-in user prefetches with their secret,
  // not as a guest; re-runs if the secret changes (login/logout).
  useEffect(() => {
    if (authLoading) return;
    prefetchDailyStatus(secret);
  }, [authLoading, secret]);

  // Delay moderation popup to avoid flashbang on load
  const showModPopup = !!(
    (user?.pendingNameChange && !dismissedNameChangeBanner) ||
    (user?.banned && !user?.pendingNameChange && !dismissedBanBanner)
  );
  useEffect(() => {
    if (showModPopup && !modPopupReady) {
      const timer = setTimeout(() => {
        setModPopupReady(true);
        Animated.timing(modPopupAnim, {
          toValue: 1,
          duration: 300,
          useNativeDriver: true,
        }).start();
      }, 800);
      return () => clearTimeout(timer);
    }
    if (!showModPopup) {
      setModPopupReady(false);
      modPopupAnim.setValue(0);
    }
  }, [showModPopup]);

  // Restore an account that's within its 30-day deletion grace period. Explicit
  // user action (we never auto-cancel on login) — see api/cancelDeletion.js.
  const handleRestoreAccount = useCallback(() => {
    if (!secret || restoringAccount) return;
    Alert.alert(
      t('restoreAccount'),
      t('restoreAccountConfirm'),
      [
        { text: t('cancel'), style: 'cancel' },
        {
          text: t('restoreAccount'),
          onPress: async () => {
            try {
              setRestoringAccount(true);
              await api.cancelDeletion(secret);
              updateUser({ pendingDeletion: false, scheduledDeletionAt: undefined });
              Alert.alert(
                t('accountRestoredTitle'),
                t('accountRestoredBody'),
              );
            } catch (e: any) {
              Alert.alert(t('error'), e?.message || String(e));
            } finally {
              setRestoringAccount(false);
            }
          },
        },
      ],
    );
  }, [secret, restoringAccount, updateUser]);

  const handleOpenCommunity = useCallback(async () => {
    if (openingCommunityRef.current) return;
    openingCommunityRef.current = true;
    setOpeningCommunity(true);

    let destination = FORUM_URL;
    if (secret) {
      try {
        const { code } = await api.createForumBridge(secret);
        if (code) destination = `${FORUM_BRIDGE_URL}${encodeURIComponent(code)}`;
      } catch {
        // A bridge outage must not make the community unreachable. Opening the
        // public forum still lets the existing universal-link login flow work.
      }
    }

    try {
      // Use the OS URL handler so this leaves the app for Chrome, Safari, or
      // the player's chosen default browser instead of an in-app browser sheet.
      await Linking.openURL(destination);
    } catch {
      // External-link failures are non-fatal and match the other home links.
    } finally {
      openingCommunityRef.current = false;
      setOpeningCommunity(false);
    }
  }, [secret]);

  // First-launch routing happens in app/index.tsx — it waits for the
  // onboarding flag to load and redirects to /onboarding/play directly,
  // so this screen never has to redirect itself.

  // Multiplayer state
  const gameQueued = useMultiplayerStore((s) => s.gameQueued);
  const inGame = useMultiplayerStore((s) => s.inGame);
  const gameState = useMultiplayerStore((s) => s.gameData?.state);
  const gamePublic = useMultiplayerStore((s) => s.gameData?.public);
  // Badge on the card's Friends menu row. The friends button used to be a
  // permanent fixture of this corner; now that it is a row inside a sheet, a
  // pending request has to announce itself from outside the sheet or it is
  // invisible until you go looking. Already global here — web needed the ws
  // message lifted into its provider to get the same integer.
  const connected = useMultiplayerStore((s) => s.connected);
  const nextGameQueued = useMultiplayerStore((s) => s.nextGameQueued);
  const nextGameType = useMultiplayerStore((s) => s.nextGameType);

  // ── 2v2 navigation owner ──────────────────────────────────────────────────
  // The 2v2 pipeline is the one flow where the store swaps between "in a game"
  // (lobby/match on /game/[id]) and "queued with NO game" (stage-2 opponent
  // search on /queue) several times per session. This effect owns BOTH
  // directions of that /game/[id] ⇄ /queue toggle with router.replace, so the
  // stack keeps exactly one of the two mounted (canonical shapes:
  // [tabs, game], [tabs, queue], [tabs, game, results]) and repeated
  // find/cancel/play-again cycles can't grow a tower of dead screens.
  // The generic auto-nav effect below handles every OTHER entry into the game
  // screen (it runs after this one — declaration order — and skips when this
  // effect already navigated via the shared hasAutoNavigated ref).
  //
  // Covered transition rows (see mobile-team-parity-plan.md §3):
  //   3. stage-2 enter (gameData wiped)          game/lobby → /queue   (replace)
  //   4. match found (game snapshot, team2v2)    /queue → /game/[id]   (replace)
  //   5. stage-2 cancel (lobby snapshot returns) /queue → /game/[id]   (replace)
  //   6. auto-demotion (fresh lobby + stage-1)   /queue → /game/[id]   (replace)
  //  10. play-again queue-bound burst            results → /queue      (one reset; two-beat fallback)
  // Rows 1/2/7/8 are pure re-renders (no navigation); row 9 (duelEnd→results)
  // is owned by [id].tsx; rows 11/12 ride the same snapshots as 5/6.
  const hasAutoNavigated = useRef(false);
  const queueStage = useMultiplayerStore((s) => s.queueStage);
  const is2v2Context = useMultiplayerStore(
    (s) => !!(s.gameData?.is2v2Lobby || s.gameData?.team2v2),
  );
  const pathname = usePathname();
  // Read the live pathname inside effects without re-running them on every
  // route change — navigation is driven by STORE transitions, not the route.
  const pathnameRef = useRef(pathname);
  pathnameRef.current = pathname;
  const on2v2Queue = gameQueued === '2v2' && queueStage === 'opponents' && !inGame;
  useEffect(() => {
    // game → queue (rows 3/10): whenever we're opponent-searching with no game
    // mounted, the queue screen must be the top route.
    if (on2v2Queue) {
      const path = pathnameRef.current;
      if (path.startsWith('/queue')) return;
      if (path.startsWith('/game/results')) {
        // Play-again burst: swap results + the finished game for the queue in
        // ONE reset, so home never paints between them (resetRootStackTo).
        // The game screen beneath results is unfocused, so its removal guard
        // lets the removal through and its dismiss guards stay quiet.
        if (resetRootStackTo(rootNavRef, 'queue')) return;
        // Fallback (stack not in the expected shape): unwind, then queue.
        // The push waits one macrotask so expo-router drains the POP_TO_TOP
        // first (dismissAllSafe's action queue is NOT synchronous). Re-check
        // the live store at fire time: a match `game` snapshot can land in
        // the same burst (instant match against a waiting duo), and a stale
        // push would stack a dead /queue over the freshly mounted game.
        dismissAllSafe();
        setTimeout(() => {
          const s = useMultiplayerStore.getState();
          if (s.gameQueued === '2v2' && s.queueStage === 'opponents' && !s.inGame) {
            router.push('/queue');
          }
        }, 0);
      } else if (path.startsWith('/game/')) {
        // Stage-2 enter from the staging lobby. [id].tsx's removal guard
        // passes (inGame already false) and its !inGame dismiss effect is
        // gated on !gameQueued, so this replace is the only navigation.
        router.replace('/queue');
      } else {
        // Reconnect re-synced us into a queue while elsewhere (e.g. home).
        router.push('/queue');
      }
      return;
    }
    // queue → game (rows 4/5/6): a game snapshot (match, restored lobby, or
    // demotion lobby) arrived while the queue screen is up. Replace so the
    // queue doesn't linger under the game and cycles can't stack.
    if (inGame && is2v2Context && pathnameRef.current.startsWith('/queue')) {
      hasAutoNavigated.current = true;
      router.replace({ pathname: '/game/[id]', params: { id: 'multiplayer' } });
    }
  }, [on2v2Queue, inGame, is2v2Context, rootNavRef]);

  // Single owner of "enter the unified multiplayer screen". Fires for ANY
  // in-game state (waiting lobby, duel match, game start, reconnect, accepted
  // invite). The entry screens (create/join/queue) no longer navigate to the
  // game themselves, so there's no double-push race.
  useEffect(() => {
    if (!inGame || !gameState) {
      hasAutoNavigated.current = false;
      return;
    }
    // A PUBLIC duel sits in `waiting` while matchmaking finds an opponent — keep
    // the queue ("finding game") on screen and DON'T open the game screen yet,
    // which would render MultiplayerLobby (the "party" UI). That brief render was
    // the "flash of my party" the user saw right after pressing a duel. Only
    // PRIVATE games show the lobby during waiting; public games navigate once the
    // round actually starts (state → getready).
    if (gameState === 'waiting' && gamePublic) return;
    if (hasAutoNavigated.current) return;
    // 2v2 queue → game transitions are owned by the effect above (replace, not
    // push). It runs first (declaration order) and marks hasAutoNavigated; this
    // guard covers the edge where THIS effect's deps fire on a later commit.
    if (is2v2Context && pathnameRef.current.startsWith('/queue')) return;
    hasAutoNavigated.current = true;
    // From the queue, REPLACE so the queue screen doesn't survive under the
    // game (its sonar loops + 1Hz tick + loader GIF ran for the whole match).
    // Same rule the 2v2 effect above already applies, and [tabs, queue, game]
    // is documented as non-canonical.
    //
    // Everywhere else — the party create/join shells, invites, reconnect, deep
    // links — PUSH. The shells stay under the game ([tabs, shell, game]): dead
    // but opaque, popped with everything else on leave. Two "fixes" for that
    // dead shell were tried and REVERTED (Sep 4-5): a replace crossfades on
    // Android (react-native-screens fades the shell OUT while the game fades
    // IN, and home shows through both — a flash on every party create), and a
    // post-push root-stack RESET that pruned the shell flashed the freshly
    // painted lobby back to its loading state. A push keeps the shell fully
    // opaque underneath, so the lobby simply fades in over its own skeleton —
    // the whole point of the shell. The one thing the dead shell ever broke
    // (the join screen's X popping onto it after the 2v2 lobby's "Have a game
    // code?" replace) is fixed at the join screen: its X goes to the tab root.
    if (pathnameRef.current.startsWith('/queue')) {
      router.replace({
        pathname: '/game/[id]',
        params: { id: 'multiplayer' },
      });
    } else {
      router.push({
        pathname: '/game/[id]',
        params: { id: 'multiplayer' },
      });
    }
  }, [inGame, gameState, gamePublic, is2v2Context]);

  // Handle auto re-queue after gameCancelled (opponent left before start).
  // Preserve the original queue type so unranked players re-queue into the
  // unranked queue, not ranked (mirrors web home.js:2251-2260).
  useEffect(() => {
    if (nextGameQueued && connected && !inGame && !gameQueued) {
      const isUnranked = nextGameType === 'unranked';
      const queueType = isUnranked ? 'unrankedDuel' : 'publicDuel';
      useMultiplayerStore.setState({ nextGameQueued: false, nextGameType: null });
      useMultiplayerStore.getState().joinQueue(queueType);
      // Armed by results' Play Again (that screen is still up, the finished
      // game beneath it): swap the whole stack for the queue in ONE reset so
      // home never paints between them. Falls back to the old two-beat hop
      // (unwind, then a deferred push) if the stack is not the expected
      // shape. Every other arming (gameCancelled under a live game screen)
      // keeps the plain push: that screen's own dismiss is queued in the
      // same commit, and a reset would race it.
      if (pathnameRef.current.startsWith('/game/results')) {
        if (resetRootStackTo(rootNavRef, 'queue')) return;
        dismissAllSafe();
        setTimeout(() => {
          const s = useMultiplayerStore.getState();
          if (s.gameQueued === queueType && !s.inGame) router.push('/queue');
        }, 0);
        return;
      }
      router.push('/queue');
    }
  }, [nextGameQueued, connected, inGame, gameQueued, nextGameType, rootNavRef]);

  // Guest tapped an account-gated mode: open the real login sheet with that
  // mode's pitch (web: openLoginUpsell -> LoginModal title/subtitle) instead of a native
  // Alert — actual provider buttons convert better than a text-only prompt.
  // Deliberately NOT useLoginPrompt: that hook also only opens the sheet now,
  // but this path carries the mode pitch (setLoginUpsell) with it.
  const promptLoginUpsell = (variant: '2v2' | 'ranked') => {
    setLoginUpsell(variant);
    setAccountSheetVisible(true);
  };

  const handleModePress = async (mode: GameMode) => {
    // AsyncStorage and an eligible native interstitial both sit in the
    // Singleplayer handoff. Lock before either can yield so a rapid second tap
    // cannot stack two identical game routes and flash Home between them.
    if (mode === 'singleplayer') {
      if (singleplayerOpeningRef.current) return;
      singleplayerOpeningRef.current = true;
    }
    // ui_click rides ModeItem's SfxPressable (sfx="ui").
    haptics.light(); // tap on any main menu mode button
    // Account-gated modes mirror web's button order: guest upsell BEFORE the
    // connection check (a guest doesn't need a live socket to see the prompt).
    if (mode === '2v2' && !isAuthenticated) {
      promptLoginUpsell('2v2');
      return;
    }
    if (mode === 'rankedDuel' && !isAuthenticated) {
      promptLoginUpsell('ranked');
      return;
    }
    const needsConnection = mode === 'rankedDuel' || mode === 'unrankedDuel' || mode === '2v2' || mode === 'createGame' || mode === 'joinGame';
    if (needsConnection && !connected) {
      Alert.alert(
        t('multiplayerNotConnected'),
        t('notConnectedReopenApp'),
        [{ text: t('ok') }],
      );
      return;
    }

    switch (mode) {
      case 'singleplayer': {
        try {
          const modePromise = singleplayerDefaultModeRef.current
            ?? AsyncStorage.getItem(SINGLEPLAYER_DEFAULT_MODE_KEY).catch(() => null);
          const [defaultMode] = await Promise.all([
            modePromise,
            // Never navigate underneath a full-screen native ad. Waiting for
            // CLOSED gives React Navigation one clean, visible transition.
            runGameInterstitial('singleplayer'),
          ]);
          const { map, mapName } = useSettingsStore.getState().singleplayer;
          const guesser = defaultMode === 'countryGuesser' || defaultMode === 'continentGuesser';
          router.push({
            pathname: '/game/[id]',
            params: {
              id: 'singleplayer',
              map: guesser ? 'all' : map,
              ...(!guesser && map !== 'all' && mapName ? { mapName } : {}),
              rounds: guesser ? '10' : '5',
              mode: defaultMode || 'world',
            },
          });
        } catch (error) {
          singleplayerOpeningRef.current = false;
          console.warn('[home] Failed to open Singleplayer', error);
        }
        break;
      }
      case 'rankedDuel': {
        // Dodge-lock deadline as last told by the server (store
        // rankedQueueLockedUntil): answer the tap here instead of bouncing
        // through the queue screen. The server stays authoritative; this
        // only spares the round trip.
        const lockedMs = (useMultiplayerStore.getState().rankedQueueLockedUntil ?? 0) - Date.now();
        if (lockedMs > 0) {
          useMultiplayerStore.getState().pushToast({
            key: 'rankedQueueLocked',
            toastType: 'error',
            vars: { seconds: Math.ceil(lockedMs / 1000) },
          });
          break;
        }
        // Wait for the interstitial to be dismissed before joining the queue —
        // otherwise the server can match us and start the round behind the ad.
        await runGameInterstitial('rankedDuel');
        useMultiplayerStore.getState().joinQueue('publicDuel');
        router.push('/queue');
        break;
      }
      case 'unrankedDuel':
        await runGameInterstitial('unrankedDuel');
        useMultiplayerStore.getState().joinQueue('unrankedDuel');
        router.push('/queue');
        break;
      case '2v2':
        // Lobby-first (binding ruling — never instant-queue): reuse the party
        // create route — its skeleton shell paints instantly while the server
        // builds the staging lobby, and the auto-nav effect swaps in
        // /game/[id] when the snapshot arrives (exact createGame flow). No
        // interstitial here (web parity: lobby creation is ad-free); the ad
        // runs at Find Match, the actual queue entry.
        router.push({ pathname: '/party/create', params: { mode: '2v2' } });
        break;
      case 'createGame':
        router.push('/party/create');
        break;
      case 'joinGame':
        router.push('/party/join');
        break;
      case 'communityMaps':
        router.navigate('/(tabs)/maps');
        break;
      case 'dailyChallenge':
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        router.push('/daily' as any);
        break;
      case 'quizzes':
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        router.push('/quiz' as any);
        break;
    }
  };

  // fontScale: the OS text-size setting. RN scales lineHeight by it too, so
  // every height reserved for the corner below must carry it or the real
  // card outgrows its reservation (Android "Large" = 1.3 put the card's
  // bottom on the wordmark and the stamps tile on the Singleplayer plate).
  const { width, height, fontScale } = useWindowDimensions();
  const isLandscape = width > height;
  const shortestSide = Math.min(width, height);
  const { fontSize: homeTitleFontSize, lineHeight: homeTitleLineHeight } =
    homeTitleMetrics(width, height);
  // Web-parity "mobile" query: globals.scss flips the home nav to its
  // single-column mobile composition at (max-width: 600px) OR
  // (max-height: 680px) — so big phones (430-440 logical px) and LANDSCAPE
  // phones are mobile there too. The old width<430 cutoff pushed those onto
  // the tablet composition, whose wideMenuLift hoisted the menu too high.
  const isCompact = width < 600 || height < 680;
  // Web homeMenu.css: the 70px compact inset exists for a phone held upright,
  // where the corner card sits above the wordmark. From 520px wide (a phone on
  // its side) the card is beside the rail, so the inset is an empty band.
  // Width decides, not height.
  const compactWide = isCompact && width >= 520;
  // Use the shared spacing scale for the optical offset at every wide size.
  // The menu lift below consumes this same value, so title and menu move as one
  // section instead of being tuned independently for specific devices.
  const titleVerticalOffset = isCompact
    ? 0
    : isLandscape
      ? spacing.lg
      : spacing['3xl'];
  // On wider screens the menu can safely occupy the left side beside the lower
  // account-corner row. Lift it by the height that the invisible corner clone
  // would otherwise add, leaving one stable gap beneath the high wordmark at
  // every PlayerCard size tier.
  const wideMenuLift = isCompact
    ? 0
    : Math.max(
        0,
        homeCornerHeight(shortestSide, fontScale) +
          spacing.lg +
          spacing.md +
          DIVIDER_VERTICAL_MARGIN -
          homeTitleLineHeight -
          titleVerticalOffset -
          HOME_TITLE_TO_DIVIDER_GAP,
      );

  const cardMetrics = playerCardMetrics(shortestSide);

  // The login button keeps the metrics it always had; it is not a card.
  const loginMetrics =
    shortestSide >= 768
      ? { paddingHorizontal: spacing.xl, paddingVertical: spacing.md, fontSize: 20, lineHeight: 24, gap: spacing.md }
      : shortestSide >= 430
        ? { paddingHorizontal: spacing.xl, paddingVertical: spacing.md, fontSize: 18, lineHeight: 22, gap: spacing.sm }
        : { paddingHorizontal: spacing.lg, paddingVertical: spacing.sm, fontSize: 17, lineHeight: 20, gap: spacing.sm };

  const loggedIn = isAuthenticated && !!user?.username;
  // Authenticated but hasn't picked a username yet — the forced SetUsernameModal
  // is covering the screen, so don't render the misleading "Login" button behind it.
  const awaitingUsername = isAuthenticated && !user?.username;

  // One UI-thread value owns both compact header geometry and corner opacity.
  // Because withTiming is interruptible, rapid auth changes continue smoothly
  // from the current frame instead of restarting from either endpoint.
  // Unknown startup auth uses the taller, collision-safe geometry. A restored
  // account therefore never paints one guest-positioned frame at the top; a
  // true guest collapses to the compact layout before the splash handoff in
  // the normal local-session path.
  const authProgress = useSharedValue(authLoading ? 1 : loggedIn ? 1 : 0);
  const restoringInitialAuthRef = useRef(authLoading);
  const initialAuthPending = restoringInitialAuthRef.current && authLoading;
  // How far the compact column must ADDITIONALLY drop below the floating
  // account card: overlay top (spacing.md) + card height + CORNER_GAP, minus
  // the 70px web-parity pad the header always carries. Stacking the full card
  // height ON TOP of the 70 shoved the menu way down after login (Aug 23).
  const compactProfileReservationHeight = Math.max(
    0,
    spacing.md + playerCardHeight(cardMetrics, fontScale) + CORNER_GAP - 70,
  );
  useLayoutEffect(() => {
    const target = loggedIn ? 1 : 0;
    if (restoringInitialAuthRef.current && authLoading) {
      authProgress.value = 1;
      return;
    }
    // Session restoration is launch state, not a user-triggered login. Resolve
    // its geometry synchronously before paint so an already-authenticated home
    // only performs the shared left entrance animation.
    if (restoringInitialAuthRef.current) {
      authProgress.value = target;
      if (!authLoading) restoringInitialAuthRef.current = false;
      return;
    }

    authProgress.value = withTiming(target, {
      duration: AUTH_LAYOUT_TRANSITION_MS,
      easing: ReanimatedEasing.out(ReanimatedEasing.cubic),
    });
  }, [authLoading, authProgress, loggedIn]);
  const compactAccountSpacerStyle = useAnimatedStyle(() => ({
    height: authProgress.value * compactProfileReservationHeight,
  }), [compactProfileReservationHeight]);
  const guestCornerTransitionStyle = useAnimatedStyle(() => ({
    opacity: 1 - authProgress.value,
  }));
  const profileCornerTransitionStyle = useAnimatedStyle(() => ({
    opacity: authProgress.value,
  }));

  // The auth store is the single ELO authority on home: session restore seeds
  // it and ranked websocket updates keep it current. Zero is valid, so this is
  // deliberately a finite-number check rather than a truthiness check.
  const settledElo =
    typeof user?.elo === 'number' && Number.isFinite(user.elo) ? user.elo : null;
  const eloForLayout =
    loggedIn && settledElo !== null
      ? { elo: settledElo, league: resolveLeague(settledElo, user?.league) }
      : null;

  // Stamps button, sibling of the league pill. FAILS CLOSED: `stampsEnabled` is
  // the server's kill switch and authStore coerces a missing field to false, so
  // a server predating the shop renders no button at all rather than an entry
  // into a screen whose every call 404s. Signed-out is covered twice over —
  // `loggedIn` here, and there is no user object to read a balance from.
  const showStampsBtn = loggedIn && user?.stampsEnabled === true;
  const stampsBalance = user?.stamps ?? 0;

  // Preserve the departing card's last complete payload while it fades out;
  // the auth store clears before the transition finishes on logout.
  const currentProfilePresentation = {
    username: user?.username ?? '',
    countryCode: user?.countryCode,
    nameGlow: user?.cosmetics?.equipped?.nameGlow,
    elo: eloForLayout?.elo ?? null,
    league: eloForLayout?.league ?? null,
    showStamps: showStampsBtn,
    stamps: stampsBalance,
  };
  const lastProfilePresentationRef = useRef(currentProfilePresentation);
  useEffect(() => {
    if (!loggedIn) return;
    lastProfilePresentationRef.current = {
      username: user?.username ?? '',
      countryCode: user?.countryCode,
      nameGlow: user?.cosmetics?.equipped?.nameGlow,
      elo: eloForLayout?.elo ?? null,
      league: eloForLayout?.league ?? null,
      showStamps: showStampsBtn,
      stamps: stampsBalance,
    };
  }, [
    eloForLayout?.elo,
    eloForLayout?.league,
    loggedIn,
    showStampsBtn,
    stampsBalance,
    user?.cosmetics?.equipped?.nameGlow,
    user?.countryCode,
    user?.username,
  ]);
  const profilePresentation = loggedIn
    ? currentProfilePresentation
    : lastProfilePresentationRef.current;

  // Counter state lives inside each text leaf. Home only supplies settled
  // values and opens the animation gate once the entrance has finished.
  const homeTitle = (
    <View
      style={[
        styles.titleSlot,
        isCompact && styles.titleSlotCompact,
        { transform: [{ translateY: titleVerticalOffset }] },
      ]}
    >
      <Pressable
        style={styles.titlePressable}
        onLongPress={async () => {
          // Hidden replay path so the tutorial can be tested repeatedly
          // without reinstalling the app. Long-press lasts ~500ms which
          // keeps it out of accidental-tap territory.
          await useOnboardingStore.getState().reset();
          router.push('/onboarding/play');
        }}
        delayLongPress={500}
      >
        <OutlinedTitle
          fontSize={homeTitleFontSize}
          lineHeight={homeTitleLineHeight}
          minFontSize={Math.round(homeMenuTextSize(width, height) * 1.25)}
        >
          WorldGuessr
        </OutlinedTitle>
      </Pressable>
    </View>
  );

  const renderCornerClone = (
    part: HeaderCornerPart = 'all',
    variant: HeaderCornerVariant = loggedIn ? 'measure' : 'ghost',
  ) => (
    <HeaderCorner
      variant={variant}
      part={part}
      cardMetrics={cardMetrics}
      loginMetrics={loginMetrics}
      username={user?.username ?? ''}
      countryCode={user?.countryCode}
      nameGlow={user?.cosmetics?.equipped?.nameGlow}
      elo={eloForLayout?.elo ?? null}
      league={eloForLayout?.league ?? null}
      animateCounters={false}
      showStamps={showStampsBtn}
      stamps={stampsBalance}
      authLoading={authLoading}
    />
  );

  return (
    <View style={styles.container}>
      <Animated.View style={[styles.backgroundImage, { transform: [{ scale: bgScale }] }]}>
        <SiteBackground style={StyleSheet.absoluteFill}/>
      </Animated.View>
      <View style={styles.darkOverlay} />
      {/* THE WASH IS THE BACKGROUND'S OWN COLOUR. Green over the stock London
          photograph; dark purple over New York, ochre over Rome, and so on.
          This gradient sitting green on top of a purple photograph is the whole
          reason the accent exists — it read as a broken skin rather than as
          something somebody had bought. */}
      <LinearGradient
        colors={accent.gradient}
        start={{ x: 0, y: 0 }}
        end={{ x: 0, y: 1 }}
        style={styles.gradientOverlay}
      />

      <SafeAreaView style={styles.content} edges={['top', 'bottom', 'left', 'right']}>
        <ScrollView
          style={styles.scrollView}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
          bounces={true}
        >
          {/* THE CORNER SCROLLS WITH THE COLUMN. It used to be a sibling of
              this ScrollView, pinned at insets.top: on short viewports
              (360x640 Android with a 3-button bar, ~110px of scroll when
              signed in) the menu slid UNDER the fixed card and the card's
              Pressables took the tap meant for Singleplayer. Inside the
              content it is still absolute and still zIndex 10 over the
              header clones, but it moves with the rows. Offsets are content
              coordinates: the SafeAreaView already pads the insets, and Yoga
              offsets an absolute child from the parent's border edge, so
              `right: spacing.xl` is the same edge the in-flow placeholders
              use (and on a landscape notch the card no longer sits 20px
              outside the content). */}
          <Animated.View
            style={[styles.headerActionsOverlay, { opacity: navEntrance.opacity }]}
            pointerEvents="box-none"
          >
            <View style={styles.headerActionsOverlayInner} pointerEvents="box-none">
              {!awaitingUsername && !initialAuthPending && (
                <>
                  <Reanimated.View
                    style={[styles.headerGuestOverlay, guestCornerTransitionStyle]}
                    pointerEvents={loggedIn ? 'none' : 'box-none'}
                    accessibilityElementsHidden={loggedIn}
                    importantForAccessibility={loggedIn ? 'no-hide-descendants' : 'auto'}
                  >
                    <HeaderCorner
                      variant="login"
                      part="account"
                      cardMetrics={cardMetrics}
                      loginMetrics={loginMetrics}
                      username=""
                      elo={null}
                      league={null}
                      animateCounters={false}
                      showStamps={false}
                      stamps={0}
                      authLoading={authLoading}
                      onLogin={handleLogin}
                    />
                  </Reanimated.View>

                  <Reanimated.View
                    style={profileCornerTransitionStyle}
                    pointerEvents={loggedIn ? 'box-none' : 'none'}
                    accessibilityElementsHidden={!loggedIn}
                    importantForAccessibility={loggedIn ? 'auto' : 'no-hide-descendants'}
                  >
                    <HeaderCorner
                      variant="card"
                      cardMetrics={cardMetrics}
                      loginMetrics={loginMetrics}
                      username={profilePresentation.username}
                      countryCode={profilePresentation.countryCode}
                      nameGlow={profilePresentation.nameGlow}
                      elo={profilePresentation.elo}
                      league={profilePresentation.league}
                      animateCounters={navEntranceComplete && loggedIn}
                      showStamps={profilePresentation.showStamps}
                      stamps={profilePresentation.stamps}
                      authLoading={false}
                      onCardPress={() => router.navigate({
                        pathname: '/(tabs)/account',
                        params: { tab: 'profile' },
                      })}
                      onEloPress={() => router.navigate({
                        pathname: '/(tabs)/account',
                        params: { tab: 'elo' },
                      })}
                      onStampsPress={() => router.push('/shop')}
                    />
                  </Reanimated.View>
                </>
              )}
            </View>
          </Animated.View>

          {/* Header — rides the shared entrance wave */}
          <Animated.View style={[styles.header, isCompact && styles.headerCompact, compactWide && styles.headerCompactWide, navEntrance]}>
            {isCompact ? (
              <>
                {/* This spacer continuously grows from zero to the exact profile
                    card height plus its row gap. The wordmark, divider and menu
                    therefore move as one stable section. */}
                <Reanimated.View
                  style={[styles.headerAccountSpacerCompact, compactAccountSpacerStyle]}
                  pointerEvents="none"
                  accessibilityElementsHidden
                  importantForAccessibility="no-hide-descendants"
                />

                {/* Signed-in players pair the wordmark with the wallet tile
                    below the profile card and reserve its width. Guests only
                    share the row with Login from 520px wide (compactWide,
                    header pad 18): in compact portrait the pad is 70 and the
                    real Login floats at spacing.md, above the row. Reserving
                    its width there was dead space that squeezed the wordmark
                    (Spanish "Iniciar sesión", 175px, shrank it to the floor
                    on 360-wide phones). */}
                <View style={styles.headerCompactBrandRow}>
                  {homeTitle}
                  <View
                    style={[styles.headerRightPlaceholder, styles.headerWalletPlaceholderCompact]}
                    pointerEvents="none"
                    accessibilityElementsHidden
                    importantForAccessibility="no-hide-descendants"
                  >
                    {loggedIn || initialAuthPending
                      ? renderCornerClone('wallet', initialAuthPending ? 'ghost' : 'measure')
                      : compactWide ? renderCornerClone('account', 'login') : null}
                  </View>
                </View>
              </>
            ) : (
              <>
                {homeTitle}

                {/* THE MEASUREMENT CLONE. It shares the settled corner layout
                    so the wide header reserves its exact width and height. */}
                <View
                  style={[styles.headerRight, styles.headerRightPlaceholder]}
                  pointerEvents="none"
                  accessibilityElementsHidden
                  importantForAccessibility="no-hide-descendants"
                >
                  {renderCornerClone()}
                </View>
              </>
            )}
          </Animated.View>

          {/* Menu — rides the shared entrance wave, one unit like web */}
          <Animated.View
            style={[
              styles.menu,
              // The tablet cap keeps the menu clear of the corner card it is
              // lifted beside; 30% of the width mirrors web's 30vw rail and
              // scales with the rows, 340 is the floor a one-line "Unranked
              // Match" needs at the tablet row size.
              isCompact
                ? styles.menuCompact
                : { marginTop: -wideMenuLift, maxWidth: Math.max(340, Math.round(width * 0.3)) },
              navEntrance,
            ]}
          >
            {/* Pending-deletion restore banner — shown when the account is inside
                its 30-day deletion grace window. Tapping prompts to cancel deletion
                (explicit Restore, never auto-cancel on login). */}
            {isAuthenticated && user?.pendingDeletion && (
              <Pressable
                style={({ pressed }) => [
                  styles.modBanner,
                  styles.modBannerError,
                  pressed && { opacity: 0.85 },
                ]}
                onPress={handleRestoreAccount}
                disabled={restoringAccount}
              >
                <Text style={styles.modBannerEmoji}>🗑️</Text>
                <View style={styles.modBannerTextWrap}>
                  <Text style={[styles.modBannerTitle, { color: '#f44336' }]} numberOfLines={2}>
                    {user?.scheduledDeletionAt
                      ? t('accountScheduledForDeletion', { date: new Date(user.scheduledDeletionAt).toLocaleDateString() })
                      : t('accountScheduledForDeletionShort')}
                  </Text>
                  <Text style={styles.modBannerAction} numberOfLines={1}>
                    {restoringAccount
                      ? t('loading')
                      : t('restoreAccount')}
                  </Text>
                </View>
                {restoringAccount ? (
                  <ActivityIndicator size="small" color="rgba(255,255,255,0.7)" />
                ) : (
                  <Ionicons name="chevron-forward" size={18} color="rgba(255,255,255,0.7)" />
                )}
              </Pressable>
            )}

            {/* Persistent moderation banner — always visible while a mod action
                is pending, even after the popup is dismissed. Tapping it opens
                the account screen where full details live. */}
            {isAuthenticated && (user?.pendingNameChange || user?.banned) && (
              <Pressable
                style={({ pressed }) => [
                  styles.modBanner,
                  user?.pendingNameChange ? styles.modBannerWarning : styles.modBannerError,
                  pressed && { opacity: 0.85 },
                ]}
                onPress={() => router.navigate('/(tabs)/account')}
              >
                <Text style={styles.modBannerEmoji}>
                  {user?.pendingNameChange ? '⚠️' : '⛔'}
                </Text>
                <View style={styles.modBannerTextWrap}>
                  <Text
                    style={[
                      styles.modBannerTitle,
                      { color: user?.pendingNameChange ? '#ff9800' : '#f44336' },
                    ]}
                    numberOfLines={1}
                  >
                    {user?.pendingNameChange
                      ? t('usernameChangeRequired')
                      : t(user?.banType === 'temporary' ? 'accountTempSuspended' : 'accountSuspended')}
                  </Text>
                  <Text style={styles.modBannerAction} numberOfLines={1}>
                    {user?.pendingNameChange ? t('changeName') : t('viewDetails')}
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color="rgba(255,255,255,0.7)" />
              </Pressable>
            )}

            {/* Web's .home__menu (styles/homeMenu.css): one mode per line with
                an outline glyph, thin rules between the groups. */}
            <View
              style={[
                styles.modeMenu,
                // THE HERO PLATE'S FLOOR, phones only (a tablet's rail cap
                // already decides): 13.5 row-ems, ~310px portrait and ~257px
                // landscape at the phone sizes, between the plate's own
                // content (~275px) and the column (350px on a 390 phone,
                // ~800px in landscape). A wider row still widens the menu.
                // The min() keeps a 320-wide phone's column from overflowing,
                // since minWidth beats maxWidth in Yoga.
                isCompact && {
                  minWidth: Math.min(
                    Math.round(homeMenuTextSize(width, height) * 13.5),
                    width - spacing.xl * 2,
                  ),
                },
              ]}
            >
              <HomeMenuGroup>
                {/* MOBILE-ONLY TEST (Sep 4): the filled hero row with the
                    arrow button and subline. Web keeps the plain outline row. */}
                <HeroModeItem
                  icon="compass"
                  label={t('singleplayer')}
                  sub={t('singleplayerSub')}
                  onPress={() => handleModePress('singleplayer')}
                />
                {/* Web's place for it: right under Singleplayer. */}
                <ModeItem
                  icon="flag-outline"
                  label={t('quizModes')}
                  onPress={() => handleModePress('quizzes')}
                />
              </HomeMenuGroup>

              <HomeMenuRule />
              <HomeMenuGroup>
                {/* Visible to GUESTS too (web parity — a hidden button is a lost
                    conversion funnel): a guest tap opens the link-Google prompt
                    instead of the queue. */}
                <ModeItem
                  icon="medal-outline"
                  label={t('rankedDuel')}
                  onPress={() => handleModePress('rankedDuel')}
                />
                <ModeItem
                  icon="flash-outline"
                  label={isAuthenticated ? t('unrankedDuel') : t('findDuel')}
                  onPress={() => handleModePress('unrankedDuel')}
                />
                {/* Gated on the SAME rollout switch as the verify flag: a build
                    that doesn't announce teamSupport gets server-rejected from
                    every team surface, so the entry must not exist either. */}
                {TEAM_SUPPORT && (
                  <ModeItem
                    icon="people-outline"
                    label={t('twovtwo')}
                    onPress={() => handleModePress('2v2')}
                  />
                )}
              </HomeMenuGroup>

              <HomeMenuRule />
              <HomeMenuGroup>
                <ModeItem
                  icon="person-add-outline"
                  label={t('createGame')}
                  onPress={() => handleModePress('createGame')}
                />
                <ModeItem
                  icon="log-in-outline"
                  label={t('joinGame')}
                  onPress={() => handleModePress('joinGame')}
                />
              </HomeMenuGroup>

              <HomeMenuRule />
              <HomeMenuGroup>
                <ModeItem
                  icon="calendar-outline"
                  label={t('dailyChallenge')}
                  onPress={() => handleModePress('dailyChallenge')}
                  accessory={
                    dailyStatus.streak > 0 ? (
                      <DailyStreakBadge
                        streak={dailyStatus.streak}
                        variant={dailyStatus.variant}
                        align="center"
                      />
                    ) : null
                  }
                />
              </HomeMenuGroup>
            </View>

          </Animated.View>

          {/* Web places this directly above its footer controls. Keep the same
              relationship in native flow so it remains reachable on every
              screen size without competing with the primary game menu.
              Signed-in only, same as web: the forum bridge needs a secret. */}
          {loggedIn && (
            <Animated.View style={[styles.communityBannerRow, navEntrance]}>
              <Pressable
                style={({ pressed }) => [
                  styles.communityBanner,
                  {
                    backgroundColor: pressed ? accent.chromePressed : accent.chrome,
                  },
                ]}
                onPress={handleOpenCommunity}
                disabled={openingCommunity}
                accessibilityRole="link"
                accessibilityLabel={t('communityBannerTitle')}
                accessibilityState={{ busy: openingCommunity, disabled: openingCommunity }}
              >
                {openingCommunity ? (
                  <ActivityIndicator size="small" color={colors.white} />
                ) : (
                  <Ionicons name="earth" size={22} color={colors.white} />
                )}
                <Text style={styles.communityBannerText}>{t('communityBannerTitle')}</Text>
              </Pressable>
            </Animated.View>
          )}

          {/* Bottom Icons — rides the shared entrance wave. */}
          <Animated.View
            style={[styles.bottomIcons, isLandscape && styles.bottomIconsLandscape, navEntrance]}
          >
            <Pressable
              style={({ pressed }) => [styles.iconButton, styles.iconButtonDiscord, pressed && styles.iconButtonDiscordPressed]}
              onPress={() => Linking.openURL('https://discord.gg/ADw47GAyS5')}
            >
              <Ionicons name="logo-discord" size={24} color="rgba(255,255,255,0.95)" />
            </Pressable>
            <Pressable
              style={({ pressed }) => [styles.iconButton, styles.iconButtonYoutube, pressed && styles.iconButtonYoutubePressed]}
              onPress={() => Linking.openURL('https://www.youtube.com/@worldguessr?sub_confirmation=1')}
            >
              <Ionicons name="logo-youtube" size={24} color="rgba(255,255,255,0.95)" />
            </Pressable>
            {/* COMMUNITY MAPS, and it is ICON-ONLY HERE ON PURPOSE. It used to
                be a labelled pill under the player card; this row is square
                icon buttons, and a pill with a word in it would break the one
                thing that makes the row read as a row. The label survives as
                the accessibility label, exactly like every button beside it.
                Web moved it to .footer_btns the same way. */}
            <Pressable
              style={({ pressed }) => [
                styles.iconButton,
                { backgroundColor: pressed ? accent.chromePressed : accent.chrome },
              ]}
              onPress={() => handleModePress('communityMaps')}
              accessibilityRole="button"
              accessibilityLabel={t('communityMaps')}
            >
              <Ionicons name="map" size={24} color="rgba(255,255,255,0.85)" />
            </Pressable>
            <Pressable
              style={({ pressed }) => [
                styles.iconButton,
                { backgroundColor: pressed ? accent.chromePressed : accent.chrome },
              ]}
              onPress={() => router.navigate('/(tabs)/leaderboard')}
            >
              <Ionicons name="trophy" size={24} color="rgba(255,255,255,0.85)" />
            </Pressable>
            <Pressable
              style={({ pressed }) => [
                styles.iconButton,
                { backgroundColor: pressed ? accent.chromePressed : accent.chrome },
              ]}
              onPress={() => router.push('/settings')}
              onLongPress={() => setWhatsNewDemo(true)}
              delayLongPress={500}
            >
              <Ionicons name="settings-outline" size={24} color="rgba(255,255,255,0.85)" />
            </Pressable>
          </Animated.View>
        </ScrollView>

      </SafeAreaView>

      {/* Moderation Popup - animated in after delay */}
      {modPopupReady && (
        <Animated.View
          style={[styles.modPopupOverlay, { opacity: modPopupAnim }]}
          pointerEvents="auto"
        >
          <Animated.View
            style={[
              styles.modPopupCard,
              user?.pendingNameChange
                ? styles.modPopupCardWarning
                : styles.modPopupCardError,
              {
                opacity: modPopupAnim,
                transform: [{
                  scale: modPopupAnim.interpolate({
                    inputRange: [0, 1],
                    outputRange: [0.9, 1],
                  }),
                }],
              },
            ]}
          >
            {/* Name Change Required */}
            {user?.pendingNameChange && (
              <>
                <Text style={styles.modPopupEmoji}>⚠️</Text>
                <Text style={[styles.modPopupTitle, { color: '#ff9800' }]}>
                  {t('usernameChangeRequired')}
                </Text>
                {user.pendingNameChangePublicNote && (
                  <View style={styles.modPopupReasonBox}>
                    <Text style={styles.modPopupReasonLabel}>{t('reason')}</Text>
                    <Text style={styles.modPopupReasonText}>
                      {user.pendingNameChangePublicNote}
                    </Text>
                  </View>
                )}
                <Text style={styles.modPopupDesc}>
                  {t('usernameChangeExplanation')}
                </Text>
                <Pressable
                  style={({ pressed }) => [styles.modPopupActionBtn, { backgroundColor: '#ff9800' }, pressed && { opacity: 0.8 }]}
                  onPress={() => {
                    { modPopupDismissedNameChange = true; setDismissedNameChangeBanner(true); };
                    router.navigate('/(tabs)/account');
                  }}
                >
                  <Text style={[styles.modPopupActionBtnText, { color: '#000' }]}>{t('changeName')}</Text>
                </Pressable>
              </>
            )}

            {/* Account Banned */}
            {user?.banned && !user?.pendingNameChange && (
              <>
                <Text style={styles.modPopupEmoji}>⛔</Text>
                <Text style={[styles.modPopupTitle, { color: '#f44336' }]}>
                  {t(user.banType === 'temporary' ? 'accountTempSuspended' : 'accountSuspended')}
                </Text>
                {user.banType === 'temporary' && user.banExpiresAt && (
                  <Text style={styles.modPopupExpires}>
                    {t('expires')}: {new Date(user.banExpiresAt).toLocaleString()}
                  </Text>
                )}
                {user.banPublicNote && (
                  <View style={styles.modPopupReasonBox}>
                    <Text style={styles.modPopupReasonLabel}>{t('reason')}</Text>
                    <Text style={styles.modPopupReasonText}>{user.banPublicNote}</Text>
                  </View>
                )}
                <Text style={styles.modPopupDesc}>
                  {t(user.banType === 'temporary'
                    ? 'suspensionExplanationTemp'
                    : 'suspensionExplanationPerm')}
                </Text>
                <Pressable
                  style={({ pressed }) => [styles.modPopupActionBtn, { backgroundColor: 'rgba(255,255,255,0.15)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.3)' }, pressed && { opacity: 0.8 }]}
                  onPress={() => {
                    { modPopupDismissedBan = true; setDismissedBanBanner(true); };
                    router.navigate('/(tabs)/account');
                  }}
                >
                  <Text style={styles.modPopupActionBtnText}>{t('viewDetails')}</Text>
                </Pressable>
              </>
            )}

            {/* Dismiss button */}
            <Pressable
              style={({ pressed }) => [styles.modPopupDismissBtn, pressed && { opacity: 0.7 }]}
              onPress={() => {
                Animated.timing(modPopupAnim, {
                  toValue: 0,
                  duration: 200,
                  useNativeDriver: true,
                }).start(() => {
                  if (user?.pendingNameChange) { modPopupDismissedNameChange = true; setDismissedNameChangeBanner(true); }
                  else { modPopupDismissedBan = true; setDismissedBanBanner(true); }
                });
              }}
            >
              <Text style={styles.modPopupDismissBtnText}>{t('dismiss')}</Text>
            </Pressable>
          </Animated.View>
        </Animated.View>
      )}

      <AccountSelectSheet
        visible={accountSheetVisible}
        onClose={() => setAccountSheetVisible(false)}
        // Provider-neutral on both platforms: the sheet is email-first with
        // Apple/Google as secondary buttons (web LoginModal uses the
        // same keys). The pitch line is shared verbatim with web.
        title={loginUpsell
          ? t(loginUpsell === '2v2' ? 'signInToPlay2v2' : 'signInToPlayRanked')
          : undefined}
        subtitle={loginUpsell
          ? t(loginUpsell === '2v2' ? 'linkGoogle2v2Desc' : 'linkGoogleRankedDesc')
          : undefined}
      />

      {/* What's New — auto-shows for logged-in users on version bump.
          Long-press the settings gear to preview it on demand (demo). */}
      <WhatsNewModal forceOpen={whatsNewDemo} onForceClose={() => setWhatsNewDemo(false)} />

      {/* Season 1 migration notice, once per account. The SERVER decides whether
          (it stops sending `eloNotice` after the ack); the component decides when
          and self-delays past the app-open animation. Gated on `loggedIn` rather
          than `isAuthenticated` so it can never stack on the forced
          SetUsernameModal that covers the screen while a username is missing. */}
      {loggedIn && <Season1NoticeModal />}

    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: 'transparent',
  },
  backgroundImage: {
    ...StyleSheet.absoluteFill,
  },
  darkOverlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(0, 0, 0, 0.6)',
  },
  gradientOverlay: {
    ...StyleSheet.absoluteFill,
  },
  content: {
    flex: 1,
  },
  // Content coordinates (it is a child of the ScrollView's content, see the
  // JSX): spacing.md below the content top, spacing.xl in from its right edge,
  // the same inset the header row's placeholders sit at.
  headerActionsOverlay: {
    position: 'absolute',
    top: spacing.md,
    right: spacing.xl,
    zIndex: 10,
  },
  headerActionsOverlayInner: {
    alignItems: 'flex-end',
  },
  // The profile stays in flow so its username defines the corner's intrinsic
  // width. Only the smaller Login state is overlaid; it can never constrain or
  // truncate the card it crossfades into.
  headerGuestOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    paddingHorizontal: spacing.xl,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    paddingTop: spacing.md,
    paddingBottom: spacing.lg,
  },
  // Compact guests use one measured row: wordmark + Login. Signed-in players
  // smoothly open an exact profile-card reservation above wordmark + wallet.
  headerCompact: {
    flexDirection: 'column',
    alignItems: 'stretch',
    // Web parity: mobile .g2_nav_ui carries padding-top: 70px below the
    // viewport top; the safe-area inset above this plays the browser
    // chrome's part.
    paddingTop: 70,
    paddingBottom: 0,
  },
  headerCompactWide: {
    paddingTop: 18,
  },
  // THE CORNER COLUMN: card (or login button), then Community Maps. The gap is
  // the only vertical measurement left in this corner — everything used to be
  // absolutely placed and hand-offset against whatever sat above it.
  headerRight: {
    alignItems: 'flex-end',
    gap: CORNER_GAP,
  },
  headerRightPlaceholder: {
    opacity: 0,
  },
  headerAccountSpacerCompact: {
    width: '100%',
    overflow: 'hidden',
  },
  headerCompactBrandRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  headerWalletPlaceholderCompact: {
    flexShrink: 0,
    alignSelf: 'flex-start',
  },
  titleSlot: {
    flex: 1,
    minWidth: 0,
    marginRight: spacing.md,
  },
  titleSlotCompact: {
    alignSelf: 'flex-start',
    marginRight: spacing.sm,
  },
  titlePressable: {
    width: '100%',
  },
  titleStack: {
    width: '100%',
  },
  title: {
    fontFamily: 'JockeyOne',
    color: colors.white,
    letterSpacing: 0,
    width: '100%',
  },
  titleStroke: {
    position: 'absolute',
    color: 'black',
  },
  titleShadow: {
    position: 'absolute',
    color: 'black',
    left: 2,
    top: 2,
  },
  // Account button.
  //
  // NO backgroundColor HERE, and no pressed variant either: both come from
  // useSiteAccent at the call site, because this corner wears the equipped
  // background's colour. A literal left in this sheet would win on nothing and
  // simply be the green that shows for one frame if the accent ever failed to
  // resolve — a second source of truth for a colour that already has one.
  accountBtn: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderRadius: borderRadius.md,
  },
  accountBtnDisabled: {
    opacity: 0.7,
  },
  accountBtnContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  accountBtnText: {
    color: colors.white,
    fontSize: 17,
    fontFamily: 'Lexend-Bold',
    lineHeight: 20,
  },
  // The row under the card. It held two chips side by side and holds one now:
  // Community Maps became a footer icon button (see the bottomIcons row), which
  // is where a button that is neither account chrome nor a game mode belongs.
  // Kept as a row rather than collapsed into the tile — the corner is a column
  // of full-width rows and this line is deliberately the small stuff.
  cornerChips: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: CORNER_GAP,
  },
  // (Removed) mapsBtn / mapsBtnText, with the pill they styled. The footer row
  // styles its own buttons, so there is nothing left to keep in sync with web's
  // deleted .daily-community-maps-btn.
  // (Removed) friendBtn / pillRow / leagueBtn* / stampsBtn* — the four controls
  // that used to live in this corner. Their layout invariants did NOT go with
  // them; they moved into src/components/home/PlayerCard.tsx: tabular figures
  // and a reserved width on both counters, one line box per row so the two
  // columns align, and no border on the balance cell.
  // Menu
  // No maxWidth here: the tablet cap is set inline (30% of the width, 340
  // floor) so it grows with the rows, which track the wordmark now; compact
  // layouts take the whole width.
  menu: {
    flexGrow: 1,
    paddingTop: spacing.md,
  },
  // Web .home__menu: shrink-wrapped to the widest row, so the group rules
  // (which stretch to it) run exactly the length of the text, never the
  // screen. The rows stretch to the same width. On a phone the hero plate
  // sets a floor (the inline minWidth at the call site): the whole column
  // was tried on Sep 5 and rejected ("too wide ... esp in landscape looks
  // ass with the full width"), the shrink-wrapped plate before it was too
  // narrow, so the floor sits between the two.
  modeMenu: {
    alignSelf: 'flex-start',
    maxWidth: '100%',
  },
  menuCompact: {
    // The title already shares the wallet row, so the menu follows with one
    // tight token rather than compensating for the whole corner stack.
    paddingTop: spacing.sm,
    // Web's column layout drops the rail's max-width; the menu takes the
    // whole width on a phone.
    maxWidth: '100%',
  },
  communityBannerRow: {
    alignSelf: 'flex-start',
    maxWidth: '100%',
    // Air above it when the column is taller than the screen and the menu's
    // flexGrow has no slack to give; on a tall screen this is absorbed.
    marginTop: spacing.md,
  },
  communityBanner: {
    minHeight: 48,
    maxWidth: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.lg,
    borderRadius: borderRadius.lg,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.3,
    shadowRadius: 7,
    elevation: 8,
  },
  communityBannerText: {
    flexShrink: 1,
    color: colors.white,
    fontFamily: 'Lexend-SemiBold',
    fontSize: 16,
    lineHeight: 22,
  },
  // Bottom icons
  bottomIcons: {
    flexDirection: 'row',
    gap: 10,
    paddingBottom: spacing.xl,
    paddingTop: spacing.lg,
  },
  bottomIconsLandscape: {
    paddingBottom: spacing.md,
  },
  // Fill comes from useSiteAccent at the call site. Discord and YouTube keep
  // their own brand colours below and override it — those two are not house
  // chrome, they are logos, and a purple YouTube button would be nonsense.
  iconButton: {
    width: 50,
    height: FOOTER_ICON_HEIGHT,
    borderRadius: borderRadius.md,
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.3,
    shadowRadius: 7,
    elevation: 8,
  },
  iconButtonDiscord: {
    backgroundColor: '#738adb',
  },
  iconButtonDiscordPressed: {
    backgroundColor: '#3e4970',
  },
  iconButtonYoutube: {
    backgroundColor: 'rgba(255, 0, 0, 0.5)',
  },
  iconButtonYoutubePressed: {
    backgroundColor: '#8b0000',
  },
  // Moderation popup
  modPopupOverlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(0,0,0,0.8)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
    zIndex: 9999,
  },
  modPopupCard: {
    width: '100%',
    maxWidth: 360,
    borderRadius: 16,
    padding: 24,
    alignItems: 'center',
  },
  modBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: borderRadius.md,
    borderWidth: 1.5,
    marginBottom: 4,
  },
  modBannerWarning: {
    backgroundColor: 'rgba(255,152,0,0.15)',
    borderColor: '#ff9800',
  },
  modBannerError: {
    backgroundColor: 'rgba(244,67,54,0.15)',
    borderColor: '#f44336',
  },
  modBannerEmoji: {
    fontSize: 22,
  },
  modBannerTextWrap: {
    flex: 1,
  },
  modBannerTitle: {
    fontSize: 14,
    fontWeight: '700',
  },
  modBannerAction: {
    fontSize: 12,
    color: 'rgba(255,255,255,0.75)',
    marginTop: 1,
  },
  modPopupCardWarning: {
    backgroundColor: '#1a1a0a',
    borderWidth: 2,
    borderColor: '#ff9800',
  },
  modPopupCardError: {
    backgroundColor: '#1a0a0a',
    borderWidth: 2,
    borderColor: '#f44336',
  },
  modPopupEmoji: {
    fontSize: 40,
    marginBottom: 12,
  },
  modPopupTitle: {
    fontSize: 20,
    fontFamily: 'Lexend-Bold',
    textAlign: 'center',
    marginBottom: 12,
  },
  modPopupExpires: {
    color: '#ffd700',
    fontSize: 14,
    fontFamily: 'Lexend-Medium',
    marginBottom: 12,
  },
  modPopupReasonBox: {
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderRadius: 10,
    padding: 12,
    width: '100%',
    marginBottom: 12,
  },
  modPopupReasonLabel: {
    color: '#888',
    fontSize: 10,
    fontFamily: 'Lexend-Medium',
    marginBottom: 4,
  },
  modPopupReasonText: {
    color: '#e0e0e0',
    fontSize: 14,
    fontFamily: 'Lexend',
    lineHeight: 20,
  },
  modPopupDesc: {
    color: '#999',
    fontSize: 13,
    fontFamily: 'Lexend',
    textAlign: 'center',
    lineHeight: 19,
    marginBottom: 16,
  },
  modPopupActionBtn: {
    paddingVertical: 10,
    paddingHorizontal: 24,
    borderRadius: 8,
    marginBottom: 8,
  },
  modPopupActionBtnText: {
    color: '#fff',
    fontFamily: 'Lexend-Bold',
    fontSize: 14,
  },
  modPopupDismissBtn: {
    paddingVertical: 8,
    paddingHorizontal: 20,
  },
  modPopupDismissBtnText: {
    color: '#666',
    fontFamily: 'Lexend',
    fontSize: 13,
  },
});
