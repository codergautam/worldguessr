import { formatWinRate, visibleStreak } from '@shared/profile/series';
import { useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import Reanimated, {
  Easing,
  FadeIn,
  FadeOut,
  useReducedMotion,
  withDelay,
  withSequence,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { LinearGradient } from 'expo-linear-gradient';
import Svg, { Defs, LinearGradient as SvgGradient, Polygon, Stop } from 'react-native-svg';
import { Pressable } from '../ui/SfxPressable';
import { getActiveLeagues, resolveLeague, type ServerLeague } from '../../shared/user/leagues';
import { t } from '../../shared';
import type { ProgressionEntry } from './shared';
import { ProfileDashboard, ProfileScore, enter, move, usePanelWidth } from './ProfileDashboard';
import { ProgressionGraph } from './ProgressionGraph';

interface EloData {
  elo: number;
  rank: number;
  /**
   * The league as api/eloRank.js computed it (`getLeague(user.elo)` — the WHOLE
   * object). PREFERRED over the local cutoff table: a seasonal re-anchor of the
   * tiers then lands for everyone without a store release. Absent on older
   * servers, in which case the local table answers.
   */
  league?: ServerLeague;
  duels_wins: number;
  winStreak?: { current: number; best: number } | null;
  winStreak2v2?: { current: number; best: number } | null;
  duels_losses: number;
  duels_tied: number;
  win_rate: number;
  // Ranked 2v2 rating; null until the account plays a rated 2v2.
  elo2v2?: number | null;
  rank2v2?: number | null;
  // 2v2 team stats — absent on servers predating the fields.
  team2v2_wins?: number;
  team2v2_losses?: number;
  team2v2_tied?: number;
  team2v2_win_rate?: number;
}

interface EloTabProps {
  eloData: EloData | null;
  progression: ProgressionEntry[];
  /** Ranked 2v2 history. It is never mixed with the 1v1 points. */
  progression2v2: ProgressionEntry[];
  progressionLoading: boolean;
  ratingScaleV2: boolean;
  isPublic?: boolean;
  onScrollEnable?: (enabled: boolean) => void;
}

// The rank ribbon's colour, by how high the rank is: gold, silver, bronze, then
// slate. The text is a dark shade of the ribbon's own colour, never black.
const RIBBONS = [
  { upTo: 100, top: '#ffe45c', bottom: '#f5b400', text: '#6b4700' },
  { upTo: 1000, top: '#f4f7f9', bottom: '#c3ccd4', text: '#44515c' },
  { upTo: 10000, top: '#e7a35c', bottom: '#bf6f26', text: '#4d2705' },
  { upTo: Infinity, top: '#73889c', bottom: '#54687b', text: '#eef3f7' },
];

// Rolls the shown number from its last value to the new one.
function AnimatedRating({ target }: { target: number }) {
  const [shown, setShown] = useState(target);
  const last = useRef(target);
  const reducedMotion = useReducedMotion();

  useEffect(() => {
    const from = last.current;
    if (from === target) return;
    if (reducedMotion) {
      last.current = target;
      setShown(target);
      return;
    }
    let frame: number;
    const start = Date.now();
    const tick = () => {
      const progress = Math.min(1, (Date.now() - start) / 500);
      const value = Math.round(from + (target - from) * (1 - Math.pow(1 - progress, 3)));
      last.current = value;
      setShown(value);
      if (progress < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [target, reducedMotion]);

  return <ProfileScore value={shown} unit={t('elo')} />;
}

// The rank on a ribbon that hangs from the card's top corner.
function RankRibbon({ rank }: { rank: number }) {
  const large = usePanelWidth() >= 450;
  const ribbon = RIBBONS.find((step) => rank <= step.upTo) ?? RIBBONS[RIBBONS.length - 1];
  const [size, setSize] = useState({ width: 0, height: 0 });
  const { width, height } = size;

  return (
    <View
      style={styles.ribbon}
      onLayout={(event) =>
        setSize({
          width: Math.round(event.nativeEvent.layout.width),
          height: Math.round(event.nativeEvent.layout.height),
        })
      }
    >
      {width > 0 && (
        <Svg width={width} height={height} style={StyleSheet.absoluteFill}>
          <Defs>
            <SvgGradient id="rankRibbon" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor={ribbon.top} />
              <Stop offset="1" stopColor={ribbon.bottom} />
            </SvgGradient>
          </Defs>
          <Polygon
            points={`0,0 ${width},0 ${width},${height} ${width / 2},${height - 11} 0,${height}`}
            fill="url(#rankRibbon)"
          />
        </Svg>
      )}
      <Text numberOfLines={2} adjustsFontSizeToFit style={[styles.ribbonLabel, large && { fontSize: 14, lineHeight: 17 }, { color: ribbon.text }]}>{t('globalRank')}</Text>
      <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.ribbonRank, large && { fontSize: 28 }, { color: ribbon.text }]}>#{rank.toLocaleString()}</Text>
    </View>
  );
}

export default function EloTab({
  eloData,
  progression,
  progression2v2,
  progressionLoading,
  ratingScaleV2,
  isPublic,
  onScrollEnable,
}: EloTabProps) {
  const [team, setTeam] = useState(false);
  const [optionWidth, setOptionWidth] = useState(0);
  const pill = useSharedValue(0);
  const pillStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: pill.value * optionWidth }],
  }));

  const rating = team ? eloData?.elo2v2 : eloData?.elo;
  const rated = typeof rating === 'number';

  if (!eloData) return null;

  const choose = (value: boolean) => {
    setTeam(value);
    pill.value = withTiming(value ? 1 : 0, {
      duration: 280,
      easing: Easing.out(Easing.back(1.3)),
    });
  };

  const rank = (team ? eloData.rank2v2 : eloData.rank) ?? 0;
  const wins = (team ? eloData.team2v2_wins : eloData.duels_wins) ?? 0;
  const losses = (team ? eloData.team2v2_losses : eloData.duels_losses) ?? 0;

  return (
    <ProfileDashboard chart={
      <ProgressionGraph
        team={team}
        isPublic={isPublic}
        data={team ? progression2v2 : progression}
        loading={progressionLoading}
        mode="elo"
        ratingScaleV2={team || ratingScaleV2}
        onChartTouch={onScrollEnable}
      />
    }>
      <Reanimated.View layout={move} style={styles.switch}>
        <Reanimated.View style={[styles.switchPill, { width: optionWidth }, pillStyle]} />
        {[false, true].map(value => (
          <Pressable
            key={String(value)}
            accessibilityRole="button"
            accessibilityState={{ selected: team === value }}
            style={styles.switchOption}
            onLayout={e => setOptionWidth(e.nativeEvent.layout.width)}
            onPress={() => choose(value)}
          >
            <Text style={styles.switchText}>{value ? '2v2' : '1v1'}</Text>
          </Pressable>
        ))}
      </Reanimated.View>
      {rated ? (
        <AnimatedRating target={rating} />
      ) : (
        <Reanimated.Text entering={enter} style={styles.unrated}>{t('eloUnrated2v2')}</Reanimated.Text>
      )}
      <RecordBar team={team} wins={wins} losses={losses} streak={visibleStreak(team ? eloData.winStreak2v2 : eloData.winStreak)} />
      {!team && <LeagueTrack eloData={eloData} />}
      {rated && rank > 0 && <RankRibbon rank={rank} />}
    </ProfileDashboard>
  );
}

function Streak({ streak }: { streak: NonNullable<EloData['winStreak']> }) {
  const [best, setBest] = useState(false);
  const large = usePanelWidth() >= 450;
  const label = (
    <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.winRate, large && styles.largeRate]}>
      {best || !streak.current ? (
        <>🏆 {t('bestWinStreak')} <Text style={styles.streakCount}>{streak.best}</Text></>
      ) : (
        <>🔥 <Text style={styles.streakCount}>{streak.current}</Text> {t('winStreak')}</>
      )}
    </Text>
  );
  if (!streak.current) return label;
  return (
    <Pressable hitSlop={8} style={{ flexShrink: 1 }} accessibilityRole="button"
      accessibilityLabel={`${t('winStreak')} ${streak.current}, ${t('bestStreakLabel')} ${streak.best}`}
      onPress={() => setBest(value => !value)}>
      {label}
    </Pressable>
  );
}

function RecordBar({ team, wins, losses, streak }: {
  team: boolean; wins: number; losses: number; streak: EloData['winStreak'];
}) {
  const large = usePanelWidth() >= 450;
  const total = wins + losses;
  return (
    <Reanimated.View layout={move} style={styles.record}>
      <View style={styles.versus}>
        <Text style={[styles.versusCount, large && styles.largeCount, { color: '#4ade80' }]}>{wins} W</Text>
        <View style={styles.bar}>
          <Reanimated.View layout={move} style={{ flex: total ? wins / total : 0 }}>
            <LinearGradient colors={['#86ff99', '#32e774']} style={StyleSheet.absoluteFill} />
          </Reanimated.View>
          <Reanimated.View layout={move} style={{ flex: total ? losses / total : 0 }}>
            <LinearGradient colors={['#ff9994', '#ff6467']} style={StyleSheet.absoluteFill} />
          </Reanimated.View>
        </View>
        <Text style={[styles.versusCount, large && styles.largeCount, { color: '#ff6b6b' }]}>{losses} L</Text>
      </View>
      <Reanimated.View key={String(team)} entering={enter} style={styles.recordStats}>
        <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.winRate, large && styles.largeRate]}>
          {t(streak ? 'shortWinRate' : 'win_rate')} <Text style={{ fontFamily: 'Lexend-Bold' }}>{formatWinRate(wins, losses)}</Text>
        </Text>
        {streak && <Streak streak={streak} />}
      </Reanimated.View>
    </Reanimated.View>
  );
}

function LeagueTrack({ eloData }: { eloData: EloData }) {
  const [pressed, setPressed] = useState('');
  const [width, setWidth] = useState(0);
  const leagues = Object.values(getActiveLeagues());
  const current = resolveLeague(eloData.elo, eloData.league);
  const index = Math.max(0, leagues.findIndex(l => l.name === current.name));
  const next = leagues[index + 1];
  const tier = leagues[index] ?? current;
  const fraction = next ? Math.max(0, Math.min(1, (eloData.elo - tier.min) / (next.min - tier.min))) : 0;
  const travel = index === 0 ? 0 : next ? 600 : 800;
  const step = width / leagues.length;
  const tile = Math.min(65, width * .14);
  // Show the partial step in the gap between the enlarged tile and its neighbour.
  const partial = next ? .59 * tile + Math.max(.08, fraction) * (step - 1.09 * tile) : 0;
  const progress = useSharedValue(0);
  useEffect(() => {
    progress.value = 0;
    progress.value = withSequence(
      withTiming(index, { duration: travel, easing: Easing.linear }),
      withTiming(index + 1, { duration: 800 - travel, easing: Easing.out(Easing.quad) }),
    );
  }, [index, travel, progress]);
  const fill = useAnimatedStyle(() => ({
    width: step * Math.min(index, progress.value) + partial * Math.max(0, progress.value - index),
  }));
  return (
    <Reanimated.View entering={FadeIn.duration(180)} exiting={FadeOut.duration(120)} style={styles.track} onLayout={e => setWidth(e.nativeEvent.layout.width)}>
      <View style={[styles.trackLine, { top: tile / 2 - 5, left: step / 2, right: step / 2 }]}>
        <Reanimated.View style={[styles.trackFill, fill]} />
      </View>
      {leagues.map((league, i) => (
        <Pressable key={league.name} style={styles.trackItem} accessibilityRole="button"
          accessibilityLabel={league.name + ' ' + league.min + ' ELO'}
          onPress={() => setPressed(pressed === league.name ? '' : league.name)}>
          {pressed === league.name && league.min > 0 && (
            <Text style={[styles.badge, { backgroundColor: league.color }]}>{league.min} ELO</Text>
          )}
          <LeagueTile size={tile} color={league.color} emoji={league.emoji} current={i === index}
            delay={i <= index ? Math.max(0, i * travel / Math.max(1, index) - 60) : -1} />
          <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.leagueName, { fontSize: Math.max(10, Math.min(16, width * .035)) }, i === index && { color: '#ffd700' }]}>
            {league.name}
          </Text>
        </Pressable>
      ))}
    </Reanimated.View>
  );
}

function LeagueTile({ size, color, emoji, current, delay }: {
  size: number; color: string; emoji: string; current: boolean; delay: number;
}) {
  const scale = useSharedValue(1);
  useEffect(() => {
    scale.value = 1;
    if (delay < 0) return;
    scale.value = withDelay(delay, withSequence(
      withTiming(current ? 1.32 : 1.14, { duration: 60 }),
      withTiming(current ? 1.18 : 1, { duration: 240 }),
    ));
  }, [delay, current, scale]);
  const animated = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
  return (
    <Reanimated.View style={[styles.tile, { width: size, height: size, backgroundColor: color }, current && styles.current, animated]}>
      <Text style={{ fontSize: Math.max(1, size * .56) }}>{emoji}</Text>
    </Reanimated.View>
  );
}

const styles = StyleSheet.create({
  switch: { flexDirection: 'row', width: '48%', maxWidth: 235, padding: 4, borderRadius: 30, backgroundColor: '#ffffff1a' },
  switchPill: { position: 'absolute', top: 4, left: 4, bottom: 4, borderRadius: 24, backgroundColor: '#4CAF50' },
  switchOption: { flex: 1, height: 34, alignItems: 'center', justifyContent: 'center' },
  switchText: { fontFamily: 'Lexend-SemiBold', fontSize: 16, color: '#fff' },
  unrated: { fontFamily: 'Lexend', textAlign: 'center', fontSize: 16, color: '#fff' },
  ribbon: { position: 'absolute', top: -1, right: '3%', width: '21%', maxWidth: 96, alignItems: 'center', paddingTop: 8, paddingHorizontal: 4, paddingBottom: 18 },
  ribbonLabel: { fontFamily: 'Lexend-Bold', fontSize: 11, lineHeight: 13, textAlign: 'center', textTransform: 'uppercase' },
  ribbonRank: { fontFamily: 'Lexend-Bold', fontSize: 21 },
  record: { width: '96%', maxWidth: 455, gap: 8 },
  versus: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  versusCount: { fontFamily: 'Lexend-Bold', fontSize: 18 },
  bar: { flex: 1, flexDirection: 'row', height: 15, borderRadius: 9, backgroundColor: '#ffffff29', overflow: 'hidden' },
  largeCount: { fontSize: 23 },
  largeRate: { fontSize: 21 },
  recordStats: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 16 },
  streakCount: { color: '#ffda56', fontFamily: 'Lexend-Bold' },
  winRate: { flexShrink: 1, textAlign: 'center', fontFamily: 'Lexend', fontSize: 16, color: 'white' },
  track: { flexDirection: 'row', width: '100%', maxWidth: 680 },
  trackItem: { flex: 1, alignItems: 'center' },
  tile: { borderRadius: 10, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: '#ffffff33' },
  current: { borderColor: '#ffd700', shadowColor: '#ffd700', shadowOpacity: .6, shadowRadius: 8, shadowOffset: { width: 0, height: 0 } },
  trackLine: { position: 'absolute', height: 10, borderRadius: 6, backgroundColor: '#ffffff29' },
  trackFill: { height: 10, borderRadius: 6, backgroundColor: '#ffd43c' },
  badge: { position: 'absolute', top: -22, padding: 3, borderRadius: 6, zIndex: 1, color: 'black', fontSize: 10, fontFamily: 'Lexend-Bold' },
  leagueName: { marginTop: 10, fontFamily: 'Lexend-SemiBold', color: 'white' },
});
