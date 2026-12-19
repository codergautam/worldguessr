import { useState, useLayoutEffect, useCallback, useEffect, useMemo, useRef } from 'react';
import {
  View,
  Text,
  TextInput,
  FlatList,
  Modal,
  StyleSheet,
  ActivityIndicator,
  RefreshControl,
} from 'react-native';
import SiteBackground from '../../src/components/SiteBackground';
import { Pressable } from '../../src/components/ui/SfxPressable';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import Ionicons from '@expo/vector-icons/Ionicons';
import Animated, {
  Easing,
  FadeInDown,
  FadeInLeft,
  FadeOut,
  LinearTransition,
  ReduceMotion,
  cancelAnimation,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
} from 'react-native-reanimated';
import { withDelay, withRepeat, withTiming } from '../../src/components/daily/anims';
import { t, getCurrentLanguage } from '../../src/shared';
import { api, type LeaderboardDuo, type LeaderboardDuoPlayer } from '../../src/services/api';
import PlayerName from '../../src/components/PlayerName';
import CountryFlag from '../../src/components/CountryFlag';
import BackButton from '../../src/components/ui/BackButton';
import { VALID_COUNTRY_CODES } from '../../src/components/account/CountrySelectorModal';
import { nameFromCode } from '../../src/shared/data/countryHelpers';
import { useAuthStore } from '../../src/store/authStore';

interface LeaderboardEntry {
  rank: number;
  username: string;
  elo?: number;
  totalXp?: number;
  countryCode?: string;
  /** Equipped name-glow sku (api/leaderboard.js sendableUser). */
  nameGlow?: string | null;
  /** Duos board rows: the pair and their record together. */
  players?: LeaderboardDuoPlayer[];
  wins?: number;
  losses?: number;
}

interface LeaderboardData {
  leaderboard: LeaderboardEntry[];
  myRank?: number;
  myElo?: number;
  myXp?: number;
  myCountryCode?: string;
  /**
   * The VIEWER's own glow, for the "Your Rank" card. It cannot be read off
   * `leaderboard` — the point of that card is that the viewer is usually not
   * in the top 100.
   */
  myNameGlow?: string | null;
  /**
   * Present ONLY on the all-time ranked board (api/leaderboard.js): rows whose
   * owner has not finished a ranked match inside this window are filtered out
   * server-side. Its presence is the signal that the window applies — the rule
   * itself is not duplicated here, so a change to the window never needs an app
   * release.
   */
  activityWindowDays?: number;
  /** Rows currently include the players the window would hide (viewer opt-in). */
  inactiveShown?: boolean;
  /** True when the VIEWER is the one the window is hiding. */
  myRankHidden?: boolean;
  /** Duos board: the viewer's best duos with their ranks, and how many they have. */
  myDuos?: LeaderboardDuo[];
  myDuoCount?: number;
}

type LeaderboardMode = 'elo' | 'elo2v2' | 'xp';
/** Under 2v2: pairs by wins together, or each player's 2v2 Elo. */
type Board2v2 = 'duos' | 'players';

// Answers are reused this long when a tab is picked again (the server's own
// cache length), so going back to a board shows it at once.
const RESPONSE_REUSE_MS = 60000;

// "1 win" / "12 wins" and "1 loss" / "3 losses".
const winsLabel = (n: number) => (n === 1 ? t('leaderboardWin', undefined, 'win') : t('leaderboardWins', undefined, 'wins'));
const lossesLabel = (n: number) => (n === 1
  ? t('leaderboardLoss', { count: n }, `${n} loss`)
  : t('leaderboardLosses', { count: n }, `${n} losses`));
type TimePeriod = 'allTime' | 'daily';


// Same curves and lengths as the web leaderboard's info icon and dialog.
const EASE_OUT = Easing.bezier(0.22, 1, 0.36, 1);

function formatScore(value: number | undefined, isDailyLeaderboard: boolean): string {
  if (value == null) return '0';
  if (!isDailyLeaderboard) return value.toFixed(0);
  const numValue = Number(value);
  if (numValue > 0) return `+${numValue.toFixed(0)}`;
  return numValue.toFixed(0);
}

// Numbered gold, silver and bronze discs for the top three.
const MEDALS = {
  1: { colors: ['#FFE580', '#F2B705'], text: '#4a3500' },
  2: { colors: ['#F4F6F9', '#A9B2BF'], text: '#2c3440' },
  3: { colors: ['#F3B47E', '#C0713A'], text: '#3f220d' },
} as const;

function RankMedal({ rank }: { rank: 1 | 2 | 3 }) {
  return (
    <LinearGradient
      colors={MEDALS[rank].colors}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={[styles.medal, rank === 1 && styles.medalFirst, { shadowColor: `rgb(${TIERS[rank]})` }]}
    >
      <Text style={[styles.medalText, rank === 1 && styles.medalTextFirst, { color: MEDALS[rank].text }]}>{rank}</Text>
    </LinearGradient>
  );
}

// Ranks 1 to 3 wear their medal's colour: a tinted row, the score in that
// colour (web adds a sheen on hover; a phone has no hover, so none here).
const TIERS = { 1: '255, 200, 40', 2: '205, 214, 228', 3: '222, 136, 74' } as const;
const tierColor = (rank: number) => (rank <= 3 ? `rgb(${TIERS[rank as 1 | 2 | 3]})` : undefined);

function TierBackdrop({ rank }: { rank: 1 | 2 | 3 }) {
  const rgb = TIERS[rank];
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <LinearGradient
        colors={[`rgba(${rgb}, 0.22)`, `rgba(${rgb}, 0.07)`, 'rgba(255, 255, 255, 0.03)']}
        locations={[0, 0.55, 1]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={StyleSheet.absoluteFill}
      />
    </View>
  );
}

// Showing or hiding inactive players: rows glide to their new places, new
// players and a returning Your Rank card slide in, a card with nothing to
// show fades out. Same lengths and curve as web.
const GLIDE = LinearTransition.duration(480).easing(EASE_OUT).reduceMotion(ReduceMotion.Never);
const ARRIVE = FadeInLeft.duration(380).delay(160).easing(EASE_OUT).reduceMotion(ReduceMotion.Never);
const LEAVE = FadeOut.duration(260).reduceMotion(ReduceMotion.Never);
// A board that opens brings its rows in one by one, top first, as on web.
// Rows past the first screen arrive with the last visible one.
const rowIn = (index: number) => FadeInDown.duration(520).delay(120 + Math.min(index, 16) * 60)
  .easing(EASE_OUT).reduceMotion(ReduceMotion.Never);

function BoardSwitch({ labels, index, onSelect }: {
  labels: string[];
  index: number;
  onSelect: (index: number) => void;
}) {
  const main = labels.length === 3;
  const position = useSharedValue(index);
  useEffect(() => {
    position.value = withTiming(index, { duration: 380, easing: EASE_OUT });
  }, [index, position]);
  const count = labels.length;
  const slide = useAnimatedStyle(() => ({ left: `${position.value * 100 / count}%` as const }));

  return (
    <View style={styles.switchTrack}>
      <View pointerEvents="none" style={styles.switchInset}>
        <Animated.View style={[styles.pill, main ? styles.gold : styles.subtle, slide]} />
      </View>
      {labels.map((label, i) => (
        <Pressable
          key={i}
          accessibilityRole="button"
          accessibilityState={{ selected: index === i }}
          style={styles.switchOption}
          onPress={() => onSelect(i)}
        >
          <Text numberOfLines={1} adjustsFontSizeToFit style={[
            styles.switchText, main && styles.modeText,
            index === i && { color: main ? '#091408' : '#FFD700' },
          ]}>{label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

// Animate switches, including cached results, without replaying a hidden tab's initial load.
function useSwitchReveal(value: string, loading = false) {
  const previous = useRef(value);
  const progress = useSharedValue(1);
  useLayoutEffect(() => {
    if (loading || previous.current === value) return;
    previous.current = value;
    progress.value = 0;
    progress.value = withTiming(1, { duration: 220, easing: EASE_OUT });
  }, [value, loading, progress]);
  return useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [{ translateY: 5 * (1 - progress.value) }],
  }));
}

export default function LeaderboardScreen() {
  const router = useRouter();
  const [mode, setMode] = useState<LeaderboardMode>('elo');
  const [board2v2, setBoard2v2] = useState<Board2v2>('duos');
  const [country, setCountry] = useState<string | null>(null);
  const [countryMounted, setCountryMounted] = useState(false);
  const [countryQuery, setCountryQuery] = useState('');
  const [timePeriod, setTimePeriod] = useState<TimePeriod>('allTime');
  const [showInactive, setShowInactive] = useState(false);
  const [data, setData] = useState<LeaderboardData>({ leaderboard: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const user = useAuthStore((s) => s.user);
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const session = isAuthenticated && user?.username ? { username: user.username } : null;

  const apiMode: LeaderboardMode | 'duos' = mode === 'elo2v2' && board2v2 === 'duos' ? 'duos' : mode;
  const requestId = useRef(0);
  const responses = useRef(new Map<string, { data: LeaderboardData; at: number }>());
  const request = useMemo(() => ({
    mode: apiMode,
    username: session?.username,
    // The 2v2 boards are all-time only.
    pastDay: mode !== 'elo2v2' && timePeriod === 'daily',
    includeInactive: showInactive && mode !== 'xp' && timePeriod === 'allTime',
    country,
  }), [apiMode, mode, timePeriod, session?.username, showInactive, country]);
  const requestKey = JSON.stringify(request);
  const reusable = () => {
    const hit = responses.current.get(requestKey);
    return hit && Date.now() - hit.at < RESPONSE_REUSE_MS ? hit.data : null;
  };

  const fetchLeaderboard = useCallback(async () => {
    const id = ++requestId.current;
    setError(false);
    try {
      const response = await api.leaderboard(request);
      responses.current.set(requestKey, { data: response, at: Date.now() });
      if (id === requestId.current) setData(response);
    } catch (e) {
      if (id !== requestId.current) return;
      console.error('Failed to fetch leaderboard:', e);
      setError(true);
    } finally {
      if (id === requestId.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [request, requestKey]);

  useLayoutEffect(() => {
    const reused = reusable();
    if (reused) {
      setData(reused);
      setLoading(false);
      setError(false);
    } else {
      setLoading(true);
      fetchLeaderboard();
    }
    return () => { requestId.current++; };
  }, [fetchLeaderboard]);

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    fetchLeaderboard();
  }, [fetchLeaderboard]);

  // Showing or hiding inactive players keeps this board on screen (dimmed)
  // while the other list loads, then lets its rows glide for a moment.
  const boardKey = JSON.stringify({ ...request, includeInactive: false });
  const [switchBoard, setSwitchBoard] = useState<string | null>(null);
  const previousNames = useRef<Set<string> | null>(null);
  const switching = switchBoard === boardKey;
  const refreshingInactive = loading && switching && !error;
  useEffect(() => {
    if (!switchBoard || loading) return;
    const id = setTimeout(() => setSwitchBoard(null), 700);
    return () => clearTimeout(id);
  }, [switchBoard, loading]);
  const toggleInactive = () => {
    previousNames.current = new Set(data.leaderboard.map((u) => u.username));
    setSwitchBoard(boardKey);
    setShowInactive((v) => !v);
  };
  const arriving = (username?: string) => switching && !!username && !!previousNames.current && !previousNames.current.has(username);
  // Rows mounted in the moment a board appears come in one by one; rows the
  // list mounts later while scrolling just appear.
  const revealUntil = useRef(0);
  const wasLoading = useRef(true);
  if (loading) wasLoading.current = true;
  else if (wasLoading.current) {
    wasLoading.current = false;
    if (!switching) revealUntil.current = Date.now() + 1500;
  }
  const rowEntering = (index: number, username?: string) =>
    Date.now() < revealUntil.current ? rowIn(index) : arriving(username) ? ARRIVE : undefined;
  const dim = useSharedValue(1);
  const bar = useSharedValue(0);
  const barShown = useSharedValue(0);
  useEffect(() => {
    dim.value = withTiming(refreshingInactive ? 0.45 : 1, { duration: 220 });
    barShown.value = withTiming(refreshingInactive ? 1 : 0, { duration: 200 });
    if (refreshingInactive) {
      bar.value = 0;
      bar.value = withRepeat(withTiming(1, { duration: 900, easing: Easing.inOut(Easing.quad) }), -1);
    } else {
      cancelAnimation(bar);
    }
  }, [refreshingInactive, dim, bar, barShown]);
  const dimStyle = useAnimatedStyle(() => ({ opacity: dim.value }));
  const barStyle = useAnimatedStyle(() => ({ opacity: barShown.value, left: `${-40 + bar.value * 140}%` as const }));

  const team = mode === 'elo2v2';
  const resultsStyle = useSwitchReveal(boardKey, loading);
  const activityLabelStyle = useSwitchReveal(String(showInactive));
  const rankSwapStyle = useSwitchReveal(String(data.myRank ?? ''));
  const flagStyle = useSwitchReveal(country || '');
  const labelsStyle = useSwitchReveal(team ? 'team' : 'time');
  const spinner = useSharedValue(0);
  useEffect(() => {
    spinner.value = loading ? withDelay(180, withTiming(1, { duration: 160 })) : 0;
  }, [loading, spinner]);
  const spinnerStyle = useAnimatedStyle(() => ({ opacity: spinner.value }));

  const isDailyLeaderboard = timePeriod === 'daily';

  const me = session?.username.toLowerCase();
  const renderItem = ({ item, index }: { item: LeaderboardEntry; index: number }) => {
    const rank = item.rank ?? index + 1;
    const isTopThree = rank <= 3;

    if (item.players) {
      const mine = !!me && item.players.some((p) => p.username.toLowerCase() === me);
      return (
        <Animated.View entering={rowEntering(index)} style={[styles.leaderboardItem, styles.duoItem, isTopThree && styles.topThree, rank === 1 && styles.tierFirst, mine && styles.mineItem]}>
          {isTopThree && <TierBackdrop rank={rank as 1 | 2 | 3} />}
          <View style={[styles.rankNumber, styles.duoRank]}>
            {isTopThree ? (
              <RankMedal rank={rank as 1 | 2 | 3} />
            ) : (
              <Text style={styles.rankText}>#{rank}</Text>
            )}
          </View>
          <View style={[styles.playerDetails, styles.duoNames]}>
            {item.players.map((p) => (
              <Pressable key={p.username} hitSlop={4} onPress={() => router.push(`/user/${p.username}` as any)}>
                <PlayerName
                  name={p.username}
                  countryCode={p.countryCode ?? undefined}
                  flagSize={16}
                  textStyle={styles.duoUsername}
                  style={styles.usernameRow}
                  glow={p.nameGlow}
                />
              </Pressable>
            ))}
          </View>
          <View style={styles.scoreContainer}>
            <Text style={[styles.score, isTopThree && { color: tierColor(rank) }, rank === 1 && styles.scoreFirst]}>
              {item.wins}
              <Text style={styles.winsLabel}> {winsLabel(item.wins ?? 0)}</Text>
            </Text>
            <Text style={styles.duoLosses}>{lossesLabel(item.losses ?? 0)}</Text>
          </View>
        </Animated.View>
      );
    }

    return (
      <Animated.View entering={rowEntering(index, item.username)}>
      <Pressable
        style={({ pressed }) => [
          styles.leaderboardItem,
          isTopThree && styles.topThree,
          rank === 1 && styles.tierFirst,
          pressed && { opacity: 0.8 },
        ]}
        onPress={() => router.push(`/user/${item.username}` as any)}
      >
        {isTopThree && <TierBackdrop rank={rank as 1 | 2 | 3} />}
        {/* Rank / Medal */}
        <View style={styles.rankNumber}>
          {isTopThree ? (
            <RankMedal rank={rank as 1 | 2 | 3} />
          ) : (
            <Text style={styles.rankText}>#{rank}</Text>
          )}
        </View>

        {/* Player Details */}
        <View style={styles.playerDetails}>
          <PlayerName
            name={item.username}
            countryCode={item.countryCode}
            flagSize={18}
            textStyle={[styles.username, rank === 1 && styles.usernameFirst]}
            style={styles.usernameRow}
            glow={item.nameGlow}
            // Animated (Aug 11, "animated nametag not working in places like
            // leaderboard" — the owner's ruling, same flip as web). The cost
            // model that kept this static priced a hundred animated rows;
            // virtualisation mounts ~15 and only rows WEARING an animated sku
            // stack blurred copies, which is a handful. PlayerName's
            // `animated` prop remains the dial if a potato phone disagrees.
          />
        </View>

        {/* Score */}
        <View style={styles.scoreContainer}>
          <Text style={[styles.score, isTopThree && { color: tierColor(rank) }, rank === 1 && styles.scoreFirst]}>
            {formatScore(mode !== 'xp' ? item.elo : item.totalXp, isDailyLeaderboard)}
          </Text>
          <Text style={styles.scoreLabel}>{t(mode !== 'xp' ? 'ELO' : 'xp')}</Text>
        </View>
      </Pressable>
      </Animated.View>
    );
  };

  // The activity window is in force on this board (the server only sends the
  // field then). Duos are lifetime records with no window.
  const activityDays = !error && apiMode !== 'duos' ? data.activityWindowDays ?? 0 : 0;
  const boardHeading = apiMode === 'duos' ? t('leaderboardTopDuos', undefined, 'Top duos')
    : mode === 'elo2v2' ? t('leaderboardTop2v2Players', undefined, 'Top 2v2 players')
    : mode === 'xp'
      ? (isDailyLeaderboard ? t('leaderboardTopXpDay', undefined, 'Most XP (24h)') : t('leaderboardTopXp', undefined, 'Most XP'))
      : (isDailyLeaderboard ? t('leaderboardTopClimbersDay', undefined, 'Top climbers (24h)') : t('leaderboardTopRanked', undefined, 'Top ranked players'));

  const countryAnim = useSharedValue(0);
  const afterCountryClose = useRef<(() => void) | null>(null);
  const openCountry = () => {
    afterCountryClose.current = null;
    setCountryMounted(true);
    countryAnim.value = withTiming(1, { duration: 240, easing: EASE_OUT });
  };
  const finishCountryClose = () => {
    setCountryMounted(false);
    setCountryQuery('');
    const then = afterCountryClose.current;
    afterCountryClose.current = null;
    then?.();
  };
  const closeCountry = (then?: () => void) => {
    afterCountryClose.current = then ?? null;
    countryAnim.value = withTiming(0, { duration: 160, easing: Easing.in(Easing.quad) }, (finished) => {
      'worklet';
      if (finished) runOnJS(finishCountryClose)();
    });
  };
  const countryBackdropStyle = useAnimatedStyle(() => ({ opacity: countryAnim.value }));
  const countryCardStyle = useAnimatedStyle(() => ({
    opacity: countryAnim.value,
    transform: [{ translateY: (1 - countryAnim.value) * 8 }, { scale: 0.96 + 0.04 * countryAnim.value }],
  }));

  const lang = getCurrentLanguage();
  const myCountry = data.myCountryCode;
  const countryOptions = useMemo(() => {
    const named = VALID_COUNTRY_CODES.map((code) => ({ code, name: nameFromCode(code, lang) }))
      .sort((x, y) => x.name.localeCompare(y.name, lang));
    // The viewer's own flag first, right under All countries.
    const mine = named.findIndex((c) => c.code === myCountry);
    if (mine > 0) named.unshift(...named.splice(mine, 1));
    return named;
  }, [lang, myCountry]);
  const countryQ = countryQuery.trim().toLowerCase();
  const shownCountries = countryQ
    ? countryOptions.filter((c) => c.name.toLowerCase().includes(countryQ) || c.code.toLowerCase() === countryQ)
    : [{ code: '', name: t('leaderboardAllCountries', undefined, 'All countries') }, ...countryOptions];

  const ListHeader = () => (
    <>

      {session && apiMode === 'duos' && (data.myDuos?.length ?? 0) > 0 && (
        <View style={styles.myDuosCard}>
          <View style={styles.myDuosHead}>
            <Text style={styles.myRankLabel}>{t('leaderboardYourDuos', undefined, 'Your duos')}</Text>
            {(data.myDuoCount ?? 0) > data.myDuos!.length && (
              <Text style={styles.myDuosCount}>
                {t('leaderboardDuoPartners', { count: data.myDuoCount }, `${data.myDuoCount} partners`)}
              </Text>
            )}
          </View>
          {data.myDuos!.map((duo) => (
            <View key={duo.partner.username} style={styles.myDuoRow}>
              <View style={[styles.rankBadge, styles.myDuoBadge]}>
                <Text style={styles.rankBadgeText}>#{duo.rank}</Text>
              </View>
              <Pressable style={styles.myDuoPartner} onPress={() => router.push(`/user/${duo.partner.username}` as any)}>
                <PlayerName
                  name={duo.partner.username}
                  countryCode={duo.partner.countryCode ?? undefined}
                  flagSize={16}
                  textStyle={styles.duoUsername}
                  style={styles.usernameRow}
                  glow={duo.partner.nameGlow}
                />
              </Pressable>
              <View style={styles.scoreContainer}>
                <Text style={styles.myDuoWins}>
                  {duo.wins}
                  <Text style={styles.winsLabel}> {winsLabel(duo.wins)}</Text>
                </Text>
                <Text style={styles.duoLosses}>{lossesLabel(duo.losses)}</Text>
              </View>
            </View>
          ))}
        </View>
      )}

      {/* My Rank Card — renders when user is logged in and has a rank */}
      {session && apiMode !== 'duos' && data.myRank && (
        <Animated.View style={styles.myRankCard} entering={switching ? ARRIVE : undefined} exiting={switching ? LEAVE : undefined}>
          <View style={styles.rankBadge}>
            <Animated.Text style={[styles.rankBadgeText, rankSwapStyle]}>#{data.myRank}</Animated.Text>
          </View>
          <View style={styles.playerInfo}>
            <View style={styles.myNameRow}>
              <PlayerName
                name={session.username}
                countryCode={data.myCountryCode}
                flagSize={18}
                textStyle={styles.playerName}
                style={styles.usernameRow}
                // ANIMATED, unlike the rows above: this is exactly one card,
                // pinned outside the list, and it is the card the buyer came to
                // look at.
                glow={data.myNameGlow}
              />
              {data.myRankHidden && (
                <Text style={styles.inactivePill}>{t('leaderboardInactiveYou', undefined, 'Inactive')}</Text>
              )}
            </View>
            <Text style={styles.playerScore}>
              {formatScore(mode !== 'xp' ? data.myElo : data.myXp, isDailyLeaderboard)}
              <Text style={styles.scoreType}> {t(mode !== 'xp' ? 'ELO' : 'xp')}</Text>
            </Text>
          </View>
          <Text style={styles.myRankLabel}>{t('yourRank')}</Text>
        </Animated.View>
      )}

      {(data.leaderboard.length > 0 || activityDays > 0) && (
        <Text style={styles.sectionLabel}>{boardHeading}</Text>
      )}

      {activityDays > 0 && (
        <View style={styles.activityLine}>
          <Animated.Text style={[styles.activityText, activityLabelStyle]}>
            {showInactive
              ? t('leaderboardAllPlayers', undefined, 'All players')
              : t('leaderboardActiveOnly', { days: activityDays }, `Active in the last ${activityDays} days`)}
          </Animated.Text>
          <Pressable accessibilityRole="button" hitSlop={8} onPress={toggleInactive}>
            <Animated.Text style={[styles.activityButtonText, activityLabelStyle]}>
              {t(showInactive ? 'leaderboardHideInactive' : 'leaderboardShowInactive')}
            </Animated.Text>
          </Pressable>
        </View>
      )}
    </>
  );

  return (
    <View style={styles.container}>
      {/* Background Image */}
      <SiteBackground style={StyleSheet.absoluteFill}/>

      {/* Dark overlay matching web: rgba(0,0,0,0.9) → rgba(20,26,57,0.8) → rgba(0,0,0,0.9) */}
      <LinearGradient
        colors={[
          'rgba(0, 0, 0, 0.9)',
          'rgba(20, 26, 57, 0.8)',
          'rgba(0, 0, 0, 0.9)',
        ]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={StyleSheet.absoluteFill}
      />

      <SafeAreaView style={styles.safeArea} edges={['top']}>
        {/* Branding / Header */}
        <View style={styles.branding}>
          <View style={styles.titleRow}>
            {/* Equal side columns keep the title centered. */}
            <View style={styles.titleSide}>
              <BackButton onPress={() => router.navigate('/(tabs)/home')} />
            </View>
            <Text style={styles.title}>{t('leaderboard')}</Text>
            <View style={styles.titleSide} />
          </View>

          {/* One full-width row of boards, then the switch that board has
              (time, or Duos / Players on 2v2, which has no daily board) beside
              the flag filter. */}
          <BoardSwitch
            labels={[t('ELO'), t('leaderboardTab2v2', undefined, '2v2'), t('xp')]}
            index={team ? 1 : mode === 'xp' ? 2 : 0}
            onSelect={i => {
              setMode((['elo', 'elo2v2', 'xp'] as const)[i]);
              if (i === 1) setTimePeriod('allTime');
            }}
          />

          <View style={styles.filterRow}>
            <Animated.View style={[styles.boardGroup, labelsStyle]}>
              <BoardSwitch
                labels={team
                  ? [t('leaderboardDuos', undefined, 'Duos'), t('leaderboardPlayers', undefined, 'Players')]
                  : [t('allTime'), t('pastDay')]}
                index={Number(team ? board2v2 === 'players' : timePeriod === 'daily')}
                onSelect={i => team ? setBoard2v2(i ? 'players' : 'duos') : setTimePeriod(i ? 'daily' : 'allTime')}
              />
            </Animated.View>
            {/* A minor filter: the chosen flag (or a globe) on a small chip. */}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${t('leaderboardCountryFilter', undefined, 'Filter by flag')}: ${country ? nameFromCode(country, lang) : t('leaderboardAllCountries', undefined, 'All countries')}`}
              hitSlop={6}
              style={({ pressed }) => [styles.countryButton, country && styles.countryButtonOn, pressed && { opacity: 0.8 }]}
              onPress={openCountry}
            >
              <Animated.View style={flagStyle}>
                {country
                  ? <CountryFlag countryCode={country} size={14} />
                  : <Ionicons name="globe-outline" size={17} color="rgba(255, 255, 255, 0.85)" />}
              </Animated.View>
              <Ionicons name="chevron-down" size={13} color="rgba(255, 255, 255, 0.7)" />
            </Pressable>
          </View>
          <Modal
            transparent
            statusBarTranslucent
            animationType="none"
            supportedOrientations={['portrait', 'landscape']}
            visible={countryMounted}
            onRequestClose={() => closeCountry()}
          >
            <View style={styles.activityOverlay}>
              <Animated.View style={[StyleSheet.absoluteFill, styles.activityBackdrop, countryBackdropStyle]} />
              <Pressable sfx="none" style={StyleSheet.absoluteFill} accessibilityLabel={t('close')} onPress={() => closeCountry()} />
              <Animated.View style={[styles.activityNote, styles.countryCard, countryCardStyle]}>
                <View style={styles.countryHead}>
                  <Text style={styles.countryTitle}>{t('leaderboardCountryFilter', undefined, 'Filter by flag')}</Text>
                  <Pressable accessibilityRole="button" accessibilityLabel={t('close')} hitSlop={8} onPress={() => closeCountry()}>
                    <Ionicons name="close" size={22} color="rgba(255, 255, 255, 0.7)" />
                  </Pressable>
                </View>
                <TextInput
                  style={styles.countrySearch}
                  placeholder={t('searchCountry')}
                  placeholderTextColor="rgba(255,255,255,0.4)"
                  value={countryQuery}
                  onChangeText={setCountryQuery}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
                <FlatList
                  data={shownCountries}
                  keyExtractor={(c) => c.code || 'all'}
                  keyboardShouldPersistTaps="handled"
                  initialNumToRender={14}
                  renderItem={({ item: c }) => {
                    const on = (c.code || null) === country;
                    return (
                      <Pressable
                        style={({ pressed }) => [styles.countryOption, on && styles.countryOptionOn, pressed && !on && styles.countryOptionPressed]}
                        onPress={() => closeCountry(() => setCountry(c.code || null))}
                      >
                        {c.code
                          ? <CountryFlag countryCode={c.code} size={16} />
                          : <Ionicons name="globe-outline" size={18} color="#fff" style={styles.countryGlobe} />}
                        <Text style={styles.countryOptionText}>{c.name}</Text>
                      </Pressable>
                    );
                  }}
                />
              </Animated.View>
            </View>
          </Modal>
        </View>

        {/* Error State */}
        {error && (
          <View style={styles.errorMessage}>
            <Text style={styles.errorText}>{t('errorFetchingLeaderboard')}</Text>
          </View>
        )}

        {/* Loading State */}
        {loading && !error && !refreshingInactive && (
          <Animated.View style={[styles.loadingContainer, spinnerStyle]}>
            <ActivityIndicator size="large" color="#4CAF50" />
            <Text style={styles.loadingText}>{t('loading')}</Text>
          </Animated.View>
        )}

        {/* Leaderboard List */}
        {(!loading || refreshingInactive) && !error && (
          <Animated.View style={[styles.leaderboardContainer, resultsStyle]}>
            <Animated.View style={[styles.refreshBar, barStyle]} pointerEvents="none" />
            <Animated.View style={[styles.listDim, dimStyle]} pointerEvents={refreshingInactive ? 'none' : 'auto'}>
            <Animated.FlatList
              data={data.leaderboard}
              keyExtractor={(item, index) => (item.players ? item.players.map((p) => p.username).join('+') : item.username || String(index))}
              renderItem={renderItem}
              itemLayoutAnimation={switching ? GLIDE : undefined}
              // An element, not the inline component: a new component type each
              // render remounted the header.
              ListHeaderComponent={ListHeader()}
              contentContainerStyle={styles.listContent}
              refreshControl={
                <RefreshControl
                  refreshing={refreshing}
                  onRefresh={onRefresh}
                  tintColor="#4CAF50"
                />
              }
              ListEmptyComponent={
                <View style={styles.emptyState}>
                  <Ionicons name="trophy-outline" size={64} color="rgba(255,255,255,0.4)" />
                  <Text style={styles.emptyText}>
                    {country ? t('leaderboardCountryEmpty', undefined, 'No one with this flag yet') : t('noEntriesYet')}
                  </Text>
                </View>
              }
            />
            </Animated.View>
          </Animated.View>
        )}
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: 'transparent',
  },
  safeArea: {
    flex: 1,
  },

  // ── Branding / Header ──────────────────────────────────────
  branding: {
    marginHorizontal: 8,
    marginTop: 8,
    marginBottom: 12,
    padding: 12,
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.1)',
    alignItems: 'center',
  },
  titleSide: {
    flex: 1,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 12,
  },
  title: {
    flexShrink: 1,
    textAlign: 'center',
    fontSize: 28,
    fontFamily: 'Lexend-Bold',
    color: '#4CAF50',
  },
  // ── Board row (ELO / 2v2 / XP) ─────────────────────────────
  switchTrack: {
    flexDirection: 'row',
    alignSelf: 'stretch',
    height: 44,
    padding: 3,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.18)',
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  switchInset: { position: 'absolute', top: 3, bottom: 3, left: 3, right: 3 },
  pill: { position: 'absolute', top: 0, bottom: 0, borderRadius: 18 },
  gold: {
    width: '33.333333%',
    backgroundColor: '#FFD700',
    shadowColor: '#FFD700',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
  },
  subtle: { width: '50%', backgroundColor: 'rgba(255,215,0,0.18)' },
  switchOption: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 },
  switchText: { color: 'rgba(255,255,255,0.78)', fontSize: 13, fontFamily: 'Lexend-Medium' },
  modeText: { fontSize: 14, fontFamily: 'Lexend-SemiBold', textTransform: 'uppercase' },

  // ── Error ──────────────────────────────────────────────────
  errorMessage: {
    marginHorizontal: 8,
    marginBottom: 12,
    padding: 15,
    backgroundColor: 'rgba(248, 215, 218, 0.9)',
    borderRadius: 15,
    borderWidth: 1,
    borderColor: 'rgba(245, 198, 203, 0.8)',
    alignItems: 'center',
  },
  errorText: {
    color: '#721c24',
    fontSize: 16,
    fontFamily: 'Lexend-Medium',
  },

  // ── Loading ────────────────────────────────────────────────
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    gap: 16,
  },
  loadingText: {
    color: 'rgba(255, 255, 255, 0.7)',
    fontSize: 16,
    fontFamily: 'Lexend',
  },

  // ── Leaderboard Container ─────────────────────────────────
  leaderboardContainer: {
    flex: 1,
    marginHorizontal: 8,
    marginBottom: 8,
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.1)',
    overflow: 'hidden',
  },
  listContent: {
    padding: 12,
    paddingBottom: 100,
  },
  listDim: {
    flex: 1,
  },
  refreshBar: {
    position: 'absolute',
    top: 0,
    zIndex: 1,
    width: '40%',
    height: 3,
    borderTopRightRadius: 3,
    borderBottomRightRadius: 3,
    backgroundColor: '#4CAF50',
  },

  activityOverlay: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  activityBackdrop: {
    backgroundColor: 'rgba(0, 0, 0, 0.65)',
  },
  activityNote: {
    width: '90%',
    maxWidth: 370,
    gap: 20,
    paddingTop: 30,
    paddingHorizontal: 32,
    paddingBottom: 24,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.15)',
    backgroundColor: '#102319',
  },

  myRankCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 16,
    marginBottom: 12,
    borderRadius: 15,
    borderWidth: 2,
    borderColor: 'rgba(76, 175, 80, 0.3)',
    backgroundColor: 'rgba(76, 175, 80, 0.15)',
  },
  rankBadge: {
    backgroundColor: 'rgba(76, 175, 80, 0.8)',
    paddingVertical: 8,
    paddingHorizontal: 16,
    borderRadius: 20,
    minWidth: 60,
    alignItems: 'center',
    shadowColor: '#4CAF50',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.3,
    shadowRadius: 5,
    elevation: 3,
  },
  rankBadgeText: {
    color: '#fff',
    fontFamily: 'Lexend-Bold',
    fontSize: 16,
  },
  playerInfo: {
    flex: 1,
    gap: 4,
  },
  playerName: {
    fontSize: 17,
    fontFamily: 'Lexend-SemiBold',
    color: '#fff',
  },
  playerScore: {
    fontSize: 20,
    fontFamily: 'Lexend-Bold',
    color: '#4CAF50',
  },
  scoreType: {
    fontSize: 13,
    fontFamily: 'Lexend',
    opacity: 0.8,
  },
  myRankLabel: {
    fontSize: 13,
    color: 'rgba(255, 255, 255, 0.7)',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    fontFamily: 'Lexend-Medium',
  },

  // ── Leaderboard Item ──────────────────────────────────────
  leaderboardItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    paddingHorizontal: 16,
    marginBottom: 6,
    backgroundColor: 'rgba(255, 255, 255, 0.03)',
    borderRadius: 15,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.05)',
  },
  topThree: {
    backgroundColor: 'transparent',
    borderColor: 'transparent',
    overflow: 'hidden',
  },
  tierFirst: {
    paddingVertical: 16,
  },
  myNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  inactivePill: {
    paddingHorizontal: 9,
    paddingVertical: 2,
    borderRadius: 999,
    overflow: 'hidden',
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    color: 'rgba(255, 255, 255, 0.78)',
    fontFamily: 'Lexend-Medium',
    fontSize: 12,
  },
  usernameFirst: {
    fontSize: 17,
    fontFamily: 'Lexend-Bold',
  },
  scoreFirst: {
    fontSize: 21,
    textShadowColor: 'rgba(255, 200, 40, 0.45)',
    textShadowOffset: { width: 0, height: 0 },
    textShadowRadius: 10,
  },

  // ── Rank ──────────────────────────────────────────────────
  rankNumber: {
    width: 50,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rankText: {
    fontFamily: 'Lexend-Bold',
    fontSize: 16,
    color: 'rgba(255, 255, 255, 0.8)',
  },
  medal: {
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: 2,
    borderColor: 'rgba(255, 255, 255, 0.45)',
    alignItems: 'center',
    justifyContent: 'center',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.5,
    shadowRadius: 6,
  },
  medalFirst: {
    width: 38,
    height: 38,
    borderRadius: 19,
    shadowOpacity: 0.7,
    shadowRadius: 8,
  },
  medalText: {
    fontSize: 15,
    fontFamily: 'Lexend-Bold',
  },
  medalTextFirst: {
    fontSize: 18,
  },
  // Under the board's heading where the activity window applies.
  activityLine: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
    columnGap: 12,
    rowGap: 4,
    marginTop: -6,
    marginBottom: 12,
    paddingHorizontal: 4,
  },
  activityText: {
    fontSize: 13,
    fontFamily: 'Lexend',
    color: 'rgba(255, 255, 255, 0.6)',
  },
  activityButtonText: {
    fontSize: 13,
    fontFamily: 'Lexend-SemiBold',
    color: '#4CAF50',
  },

  // ── Player Details ────────────────────────────────────────
  playerDetails: {
    flex: 1,
    marginLeft: 8,
  },
  usernameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  username: {
    fontSize: 16,
    fontFamily: 'Lexend-Medium',
    color: '#fff',
    flexShrink: 1,
  },

  // ── Score ─────────────────────────────────────────────────
  scoreContainer: {
    alignItems: 'flex-end',
    gap: 2,
  },
  score: {
    fontSize: 18,
    fontFamily: 'Lexend-Bold',
    color: '#4CAF50',
  },
  scoreLabel: {
    fontSize: 11,
    fontFamily: 'Lexend-Medium',
    color: 'rgba(255, 255, 255, 0.6)',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },

  // ── 2v2 board switch and flag filter ──────────────────────
  filterRow: {
    flexDirection: 'row',
    alignSelf: 'stretch',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginTop: 8,
  },
  boardGroup: { flex: 1 },
  countryButton: {
    height: 44,
    width: 60,
    justifyContent: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.14)',
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
  },
  countryButtonOn: {
    borderColor: 'rgba(76, 175, 80, 0.6)',
    backgroundColor: 'rgba(76, 175, 80, 0.15)',
  },
  countryCard: {
    maxWidth: 420,
    height: '78%',
    maxHeight: 560,
    gap: 0,
    paddingTop: 0,
    paddingHorizontal: 0,
    paddingBottom: 8,
  },
  countryHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 16,
    paddingBottom: 10,
    paddingLeft: 20,
    paddingRight: 16,
  },
  countryTitle: {
    color: '#fff',
    fontSize: 18,
    fontFamily: 'Lexend-SemiBold',
  },
  countrySearch: {
    marginHorizontal: 16,
    marginBottom: 10,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.15)',
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    color: '#fff',
    fontSize: 15,
    fontFamily: 'Lexend',
  },
  countryOption: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginHorizontal: 8,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 10,
  },
  countryOptionOn: {
    backgroundColor: 'rgba(76, 175, 80, 0.22)',
  },
  countryOptionPressed: {
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
  },
  countryOptionText: {
    flexShrink: 1,
    color: '#fff',
    fontSize: 15,
    fontFamily: 'Lexend',
  },
  countryGlobe: {
    width: 24,
    textAlign: 'center',
  },

  // ── Duos ──────────────────────────────────────────────────
  duoItem: {
    paddingHorizontal: 10,
  },
  duoRank: {
    width: 40,
  },
  duoNames: {
    gap: 4,
  },
  duoUsername: {
    fontSize: 15,
    fontFamily: 'Lexend-Medium',
    color: '#fff',
    flexShrink: 1,
  },
  winsLabel: {
    fontSize: 12,
    fontFamily: 'Lexend-Medium',
    color: 'rgba(255, 255, 255, 0.85)',
  },
  duoLosses: {
    fontSize: 12,
    fontFamily: 'Lexend',
    color: 'rgba(255, 255, 255, 0.5)',
  },
  // A duo the viewer is part of.
  mineItem: {
    backgroundColor: 'rgba(76, 175, 80, 0.12)',
    borderColor: 'rgba(76, 175, 80, 0.55)',
  },
  // Heads every board's list, below the Your Rank or Your duos card.
  sectionLabel: {
    marginTop: 8,
    marginBottom: 12,
    textAlign: 'center',
    fontSize: 24,
    fontFamily: 'Lexend-Bold',
    color: '#fff',
  },
  myDuosCard: {
    gap: 10,
    padding: 14,
    marginBottom: 12,
    borderRadius: 15,
    borderWidth: 2,
    borderColor: 'rgba(76, 175, 80, 0.3)',
    backgroundColor: 'rgba(76, 175, 80, 0.15)',
  },
  myDuosHead: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
  },
  myDuosCount: {
    fontSize: 13,
    fontFamily: 'Lexend',
    color: 'rgba(255, 255, 255, 0.6)',
  },
  myDuoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  myDuoBadge: {
    minWidth: 0,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  myDuoPartner: {
    flex: 1,
    gap: 2,
  },
  myDuoWins: {
    fontSize: 18,
    fontFamily: 'Lexend-Bold',
    color: '#4CAF50',
  },

  // ── Empty State ───────────────────────────────────────────
  emptyState: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 60,
  },
  emptyText: {
    fontSize: 18,
    fontFamily: 'Lexend-Medium',
    color: 'rgba(255, 255, 255, 0.5)',
    marginTop: 16,
  },
});
