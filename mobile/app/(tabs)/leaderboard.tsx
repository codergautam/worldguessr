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
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
} from 'react-native-reanimated';
import { withDelay, withTiming } from '../../src/components/daily/anims';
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

function BoardSwitch({ labels, index, onSelect }: {
  labels: string[];
  index: number;
  onSelect: (index: number) => void;
}) {
  const main = labels.length === 3;
  const position = useSharedValue(index);
  useEffect(() => {
    position.value = withTiming(index, { duration: 240, easing: EASE_OUT });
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
  const [infoMounted, setInfoMounted] = useState(false);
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

  const team = mode === 'elo2v2';
  const resultsStyle = useSwitchReveal(requestKey, loading);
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
    const medals = ['🥇', '🥈', '🥉'];

    if (item.players) {
      const mine = !!me && item.players.some((p) => p.username.toLowerCase() === me);
      return (
        <View style={[styles.leaderboardItem, styles.duoItem, isTopThree && styles.topThree, mine && styles.mineItem]}>
          <View style={[styles.rankNumber, styles.duoRank]}>
            {isTopThree ? (
              <Text style={styles.medal}>{medals[rank - 1]}</Text>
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
            <Text style={styles.score}>
              {item.wins}
              <Text style={styles.winsLabel}> {winsLabel(item.wins ?? 0)}</Text>
            </Text>
            <Text style={styles.duoLosses}>{lossesLabel(item.losses ?? 0)}</Text>
          </View>
        </View>
      );
    }

    return (
      <Pressable
        style={({ pressed }) => [
          styles.leaderboardItem,
          isTopThree && styles.topThree,
          pressed && { opacity: 0.8 },
        ]}
        onPress={() => router.push(`/user/${item.username}` as any)}
      >
        {/* Rank / Medal */}
        <View style={styles.rankNumber}>
          {isTopThree ? (
            <Text style={styles.medal}>{medals[rank - 1]}</Text>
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
            textStyle={styles.username}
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
          <Text style={styles.score}>
            {formatScore(mode !== 'xp' ? item.elo : item.totalXp, isDailyLeaderboard)}
          </Text>
          <Text style={styles.scoreLabel}>{t(mode !== 'xp' ? 'ELO' : 'xp')}</Text>
        </View>
      </Pressable>
    );
  };

  // Remembered across loads so the icon stays put while switching between
  // the all-time ranked boards instead of vanishing and popping back.
  const activityDays = useRef(0);
  if ((data.activityWindowDays ?? 0) > 0) activityDays.current = data.activityWindowDays!;
  // Duos are lifetime records with no activity window.
  const showActivityInfo = !error && mode !== 'xp' && !isDailyLeaderboard && apiMode !== 'duos' && activityDays.current > 0;

  // The icon's slot is always there; only the chip fades in and out.
  const iconShown = useSharedValue(0);
  useEffect(() => {
    iconShown.value = showActivityInfo
      ? withTiming(1, { duration: 220, easing: EASE_OUT })
      : withTiming(0, { duration: 150, easing: Easing.in(Easing.quad) });
  }, [showActivityInfo, iconShown]);
  const iconChipStyle = useAnimatedStyle(() => ({
    opacity: iconShown.value,
    transform: [
      // Center the chip on the visible Lexend letters.
      { translateY: 2.25 },
      { scale: 0.85 + 0.15 * iconShown.value },
    ],
  }));

  const infoAnim = useSharedValue(0);
  const afterInfoClose = useRef<(() => void) | null>(null);
  const openInfo = () => {
    afterInfoClose.current = null;
    setInfoMounted(true);
    infoAnim.value = withTiming(1, { duration: 240, easing: EASE_OUT });
  };
  const finishInfoClose = () => {
    setInfoMounted(false);
    const then = afterInfoClose.current;
    afterInfoClose.current = null;
    then?.();
  };
  const closeInfo = (then?: () => void) => {
    afterInfoClose.current = then ?? null;
    infoAnim.value = withTiming(0, { duration: 160, easing: Easing.in(Easing.quad) }, (finished) => {
      'worklet';
      if (finished) runOnJS(finishInfoClose)();
    });
  };
  const infoBackdropStyle = useAnimatedStyle(() => ({ opacity: infoAnim.value }));
  const infoCardStyle = useAnimatedStyle(() => ({
    opacity: infoAnim.value,
    transform: [{ translateY: (1 - infoAnim.value) * 8 }, { scale: 0.96 + 0.04 * infoAnim.value }],
  }));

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
                <Text style={styles.duoLosses}>{lossesLabel(duo.losses)}</Text>
              </Pressable>
              <Text style={styles.myDuoWins}>
                {duo.wins}
                <Text style={styles.winsLabel}> {winsLabel(duo.wins)}</Text>
              </Text>
            </View>
          ))}
        </View>
      )}

      {/* My Rank Card — renders when user is logged in and has a rank */}
      {session && apiMode !== 'duos' && data.myRank && !data.myRankHidden && (
        <View style={styles.myRankCard}>
          <View style={styles.rankBadge}>
            <Text style={styles.rankBadgeText}>#{data.myRank}</Text>
          </View>
          <View style={styles.playerInfo}>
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
            <Text style={styles.playerScore}>
              {formatScore(mode !== 'xp' ? data.myElo : data.myXp, isDailyLeaderboard)}
              <Text style={styles.scoreType}> {t(mode !== 'xp' ? 'ELO' : 'xp')}</Text>
            </Text>
          </View>
          <Text style={styles.myRankLabel}>{t('yourRank')}</Text>
        </View>
      )}

      {apiMode === 'duos' && data.leaderboard.length > 0 && (
        <Text style={styles.sectionLabel}>{t('leaderboardTopDuos', undefined, 'Top duos')}</Text>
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
            {/* Equal side columns keep the title centered and still while the icon comes and goes. */}
            <View style={styles.titleSide}>
              <BackButton onPress={() => router.navigate('/(tabs)/home')} />
            </View>
            <Text style={styles.title}>{t('leaderboard')}</Text>
            <View style={[styles.titleSide, styles.infoSlot]} pointerEvents={showActivityInfo ? 'auto' : 'none'}>
              <Animated.View style={iconChipStyle}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('info')}
                  accessibilityElementsHidden={!showActivityInfo}
                  importantForAccessibility={showActivityInfo ? 'auto' : 'no-hide-descendants'}
                  hitSlop={8}
                  style={({ pressed }) => [styles.infoChip, pressed && styles.infoChipPressed]}
                  onPress={openInfo}
                >
                  <Ionicons name="information" size={22} color="#fff" />
                </Pressable>
              </Animated.View>
            </View>
            <Modal
              transparent
              statusBarTranslucent
              animationType="none"
              supportedOrientations={['portrait', 'landscape']}
              visible={infoMounted}
              onRequestClose={() => closeInfo()}
            >
              <View style={styles.activityOverlay}>
                <Animated.View style={[StyleSheet.absoluteFill, styles.activityBackdrop, infoBackdropStyle]} />
                <Pressable sfx="none" style={StyleSheet.absoluteFill} accessibilityLabel={t('close')} onPress={() => closeInfo()} />
                <Animated.View style={[styles.activityNote, infoCardStyle]}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('close')}
                    hitSlop={8}
                    style={styles.activityClose}
                    onPress={() => closeInfo()}
                  >
                    <Ionicons name="close" size={22} color="rgba(255, 255, 255, 0.7)" />
                  </Pressable>
                  <Text style={styles.activityNoteText}>
                    {t(showInactive ? 'leaderboardInactiveShown'
                      : 'leaderboardInactiveNote', { days: activityDays.current })}
                  </Text>
                  <Pressable
                    accessibilityRole="button"
                    style={({ pressed }) => [styles.activityToggle, pressed && styles.activityTogglePressed]}
                    onPress={() => closeInfo(() => setShowInactive((v) => !v))}
                  >
                    <Text style={styles.activityToggleText}>
                      {t(showInactive ? 'leaderboardHideInactive' : 'leaderboardShowInactive')}
                    </Text>
                  </Pressable>
                </Animated.View>
              </View>
            </Modal>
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
        {loading && !error && (
          <Animated.View style={[styles.loadingContainer, spinnerStyle]}>
            <ActivityIndicator size="large" color="#4CAF50" />
            <Text style={styles.loadingText}>{t('loading')}</Text>
          </Animated.View>
        )}

        {/* Leaderboard List */}
        {!loading && !error && (
          <Animated.View style={[styles.leaderboardContainer, resultsStyle]}>
            <FlatList
              data={data.leaderboard}
              keyExtractor={(item, index) => `${index}-${item.username}`}
              renderItem={renderItem}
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
  infoSlot: {
    // Room for the chip so a long title gives way before covering it.
    minWidth: 42,
    alignItems: 'flex-start',
    paddingLeft: 8,
  },
  infoChip: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
  },
  infoChipPressed: {
    transform: [{ scale: 0.92 }],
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
  activityClose: {
    position: 'absolute',
    right: 6,
    top: 6,
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  activityNoteText: {
    color: '#fff',
    fontSize: 16,
    lineHeight: 23,
    textAlign: 'center',
    fontFamily: 'Lexend',
  },
  activityToggle: {
    borderRadius: 24,
    padding: 12,
    backgroundColor: '#4CAF50',
    shadowColor: '#4CAF50',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 4,
  },
  activityTogglePressed: {
    transform: [{ scale: 0.97 }],
  },
  activityToggleText: {
    color: '#fff',
    fontSize: 16,
    textAlign: 'center',
    fontFamily: 'Lexend-SemiBold',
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
    backgroundColor: 'rgba(255, 215, 0, 0.08)',
    borderColor: 'rgba(255, 215, 0, 0.2)',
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
    fontSize: 24,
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
  // Heads the duo list, below the Your duos card.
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
