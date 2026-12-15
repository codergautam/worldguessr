import { useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import Reanimated, {
  Easing,
  FadeIn,
  FadeOut,
  LinearTransition,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { LinearGradient } from 'expo-linear-gradient';
import Svg, { Defs, LinearGradient as SvgGradient, Polygon, Stop } from 'react-native-svg';
import { Pressable } from '../ui/SfxPressable';
import { getActiveLeagues, resolveLeague, type ServerLeague } from '../../shared/user/leagues';
import { colors, t } from '../../shared';
import { GlassCard, ProgressionGraph, sharedStyles, ProgressionEntry } from './shared';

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
  onScrollEnable?: (enabled: boolean) => void;
}

const NO_RM = ReduceMotion.Never;
const SWITCH_OPTION_WIDTH = 104;
const LEAGUE_BOX_WIDTH = 46;
// What the switch changes moves to its new place instead of jumping.
const MOVE = LinearTransition.duration(360).reduceMotion(NO_RM);

// The rank ribbon's colour, by how high the rank is: gold, silver, bronze, then
// slate. The text is a dark shade of the ribbon's own colour, never black.
const RIBBONS = [
  { upTo: 100, top: '#ffe45c', bottom: '#f5b400', text: '#6b4700' },
  { upTo: 1000, top: '#f4f7f9', bottom: '#c3ccd4', text: '#44515c' },
  { upTo: 10000, top: '#e7a35c', bottom: '#bf6f26', text: '#4d2705' },
  { upTo: Infinity, top: '#73889c', bottom: '#54687b', text: '#eef3f7' },
];

// Rolls the shown number from its last value to the new one.
function useCountUp(target: number | null) {
  const [shown, setShown] = useState(target);
  const last = useRef(target);

  useEffect(() => {
    const from = last.current;
    if (target === null || from === null) {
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
  }, [target]);

  return shown;
}

// The rank on a ribbon that hangs from the card's top corner.
function RankRibbon({ rank }: { rank: number }) {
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
      <Text style={[styles.ribbonLabel, { color: ribbon.text }]}>{t('globalRank')}</Text>
      <Text style={[styles.ribbonRank, { color: ribbon.text }]}>#{rank.toLocaleString()}</Text>
    </View>
  );
}

export default function EloTab({
  eloData,
  progression,
  progression2v2,
  progressionLoading,
  onScrollEnable,
}: EloTabProps) {
  const [team, setTeam] = useState(false);
  const [pressedLeague, setPressedLeague] = useState<string | null>(null);
  const [trackWidth, setTrackWidth] = useState(0);
  const pill = useSharedValue(0);
  const pillStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: pill.value * SWITCH_OPTION_WIDTH }],
  }));

  const rating = team ? eloData?.elo2v2 : eloData?.elo;
  const rated = typeof rating === 'number';
  const shownRating = useCountUp(rated ? rating : null);

  if (!eloData) return null;

  const choose = (value: boolean) => {
    setTeam(value);
    pill.value = withTiming(value ? 1 : 0, {
      duration: 280,
      easing: Easing.out(Easing.back(1.3)),
      reduceMotion: NO_RM,
    });
  };

  const rank = (team ? eloData.rank2v2 : eloData.rank) ?? 0;
  // Leagues belong to ranked 1v1 only, so the track always reads the 1v1
  // rating. The server's league wins over the local cutoff table for WHICH tier
  // the player is in; the badges themselves come from the local table.
  const leagueList = Object.values(getActiveLeagues());
  const current = resolveLeague(eloData.elo, eloData.league);
  const index = leagueList.findIndex((league) => league.name === current.name);
  const tier = leagueList[index] ?? current;
  const next = leagueList[index + 1];

  const wins = (team ? eloData.team2v2_wins : eloData.duels_wins) ?? 0;
  const losses = (team ? eloData.team2v2_losses : eloData.duels_losses) ?? 0;
  // Ties are left out: the win rate is wins against losses only.
  const winRate = wins + losses > 0 ? `${Math.round((1000 * wins) / (wins + losses)) / 10}%` : null;

  // The line runs from the first badge's centre to the last one's. Its fill
  // ends in the gap after the lit badge: from that badge's right edge (it is
  // drawn 1.1 times larger) to the next badge's left edge.
  const lineWidth = trackWidth * (1 - 1 / leagueList.length);
  const step = lineWidth / (leagueList.length - 1);
  // Never under 8%, so the first points in a league still show on the bar.
  const within = next
    ? Math.min(1, Math.max(0.08, (eloData.elo - tier.min) / (next.min - tier.min)))
    : 0;
  const fillWidth = next
    ? Math.max(0, index * step + LEAGUE_BOX_WIDTH * 0.55 + within * (step - LEAGUE_BOX_WIDTH * 1.05))
    : lineWidth;

  return (
    <View style={{ gap: 20 }}>
      <View style={styles.switch}>
        <Reanimated.View style={[styles.switchPill, pillStyle]} />
        {[false, true].map((value) => (
          <Pressable
            key={String(value)}
            accessibilityRole="button"
            accessibilityState={{ selected: team === value }}
            style={styles.switchOption}
            onPress={() => choose(value)}
          >
            <Text style={styles.switchText}>{value ? '2v2' : '1v1'}</Text>
          </Pressable>
        ))}
      </View>

      {/* The rating, the rank ribbon, and the record. */}
      <Reanimated.View layout={MOVE}>
        <GlassCard>
          {/* The card is washed in the player's league colour, on the 1v1 side only. */}
          <View pointerEvents="none" style={styles.wash}>
            {!team && (
              <Reanimated.View
                entering={FadeIn.duration(450).reduceMotion(NO_RM)}
                exiting={FadeOut.duration(450).reduceMotion(NO_RM)}
                style={StyleSheet.absoluteFill}
              >
                <LinearGradient
                  colors={[`${tier.color}57`, `${tier.color}1f`, `${tier.color}00`]}
                  locations={[0, 0.42, 0.78]}
                  start={{ x: 0, y: 0.35 }}
                  end={{ x: 1, y: 0.65 }}
                  style={StyleSheet.absoluteFill}
                />
              </Reanimated.View>
            )}
          </View>

          <View style={styles.topRow}>
            {rated ? (
              <Text style={styles.rating}>
                {shownRating ?? rating}
                <Text style={styles.ratingUnit}> {t('elo')}</Text>
              </Text>
            ) : (
              <Text style={styles.unrated}>{t('eloUnrated2v2')}</Text>
            )}
            {rated && rank > 0 && <RankRibbon rank={rank} />}
          </View>

          {/* W and L are the players' own words for a win and a loss, in every language. */}
          <View style={styles.versus}>
            <Text style={[styles.versusCount, { color: '#4ade80' }]}>{wins} W</Text>
            <View style={styles.bar}>
              <Reanimated.View layout={MOVE} style={{ flex: wins }}>
                <LinearGradient colors={['#86efac', '#22c55e']} style={StyleSheet.absoluteFill} />
                <View style={styles.gloss} />
              </Reanimated.View>
              <Reanimated.View layout={MOVE} style={{ flex: losses }}>
                <LinearGradient colors={['#fca5a5', '#ef4444']} style={StyleSheet.absoluteFill} />
                <View style={styles.gloss} />
              </Reanimated.View>
            </View>
            <Text style={[styles.versusCount, { color: '#ff6b6b' }]}>{losses} L</Text>
          </View>
          {winRate && (
            <Text style={styles.winRate}>
              {t('win_rate')} <Text style={styles.winRateValue}>{winRate}</Text>
            </Text>
          )}
        </GlassCard>
      </Reanimated.View>

      {/* Leagues: the badges evenly spaced on one bar that fills up to the rating. */}
      {!team && (
        <Reanimated.View
          layout={MOVE}
          entering={FadeIn.duration(200).reduceMotion(NO_RM)}
          exiting={FadeOut.duration(140).reduceMotion(NO_RM)}
        >
          <GlassCard>
            <Text style={sharedStyles.cardTitle}>{t('leagues')}</Text>
            <View
              style={styles.track}
              onLayout={(event) => setTrackWidth(event.nativeEvent.layout.width)}
            >
              <View style={[styles.trackLine, { left: `${50 / leagueList.length}%`, width: lineWidth }]}>
                <View style={[styles.trackFill, { width: fillWidth }]}>
                  <View style={styles.gloss} />
                </View>
              </View>
              {leagueList.map((league) => {
                const isCurrent = league.name === current.name;
                const showBadge = pressedLeague === league.name;
                return (
                  <Pressable
                    key={league.name}
                    style={styles.trackItem}
                    onPress={() => setPressedLeague(showBadge ? null : league.name)}
                  >
                    {showBadge && league.min > 0 && (
                      <View style={[styles.eloBadge, { backgroundColor: league.color }]}>
                        <Text style={styles.eloBadgeText}>{league.min} {t('elo')}</Text>
                      </View>
                    )}
                    <View
                      style={[
                        sharedStyles.leagueBox,
                        { backgroundColor: league.color },
                        isCurrent && sharedStyles.leagueBoxCurrent,
                      ]}
                    >
                      <Text style={sharedStyles.leagueEmoji}>{league.emoji}</Text>
                    </View>
                    <Text
                      numberOfLines={1}
                      style={[sharedStyles.leagueName, isCurrent && sharedStyles.leagueNameCurrent]}
                    >
                      {league.name}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </GlassCard>
        </Reanimated.View>
      )}

      {rated && (
        <Reanimated.View layout={MOVE}>
          <ProgressionGraph
            key={team ? '2v2' : '1v1'}
            data={team ? progression2v2 : progression}
            loading={progressionLoading}
            mode="elo"
            onChartTouch={onScrollEnable}
          />
        </Reanimated.View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  switch: {
    flexDirection: 'row',
    alignSelf: 'center',
    padding: 4,
    borderRadius: 30,
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
  },
  switchPill: {
    position: 'absolute',
    top: 4,
    left: 4,
    width: SWITCH_OPTION_WIDTH,
    height: 40,
    borderRadius: 24,
    backgroundColor: '#4CAF50',
  },
  switchOption: {
    width: SWITCH_OPTION_WIDTH,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  switchText: { fontFamily: 'Lexend-SemiBold', fontSize: 16, color: '#fff' },

  // Reaches over the card's own padding to its edges.
  wash: {
    position: 'absolute',
    top: -16,
    right: -16,
    bottom: -16,
    left: -16,
    borderRadius: 15,
    overflow: 'hidden',
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    minHeight: 52,
  },
  rating: {
    flexShrink: 1,
    fontFamily: 'Lexend-Bold',
    fontSize: 42,
    lineHeight: 48,
    color: '#ffd700',
  },
  ratingUnit: { fontSize: 18, color: '#fff' },
  unrated: { flex: 1, fontFamily: 'Lexend', fontSize: 16, color: '#fff' },

  // Pulled up over the card's padding so it hangs from the top edge.
  ribbon: {
    alignSelf: 'flex-start',
    alignItems: 'center',
    marginTop: -16,
    paddingTop: 8,
    paddingHorizontal: 9,
    paddingBottom: 20,
  },
  ribbonLabel: {
    maxWidth: 66,
    fontFamily: 'Lexend-Bold',
    fontSize: 9,
    lineHeight: 11,
    letterSpacing: 0.7,
    textAlign: 'center',
    textTransform: 'uppercase',
  },
  ribbonRank: { fontFamily: 'Lexend-Bold', fontSize: 16, lineHeight: 20 },

  versus: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 14 },
  versusCount: { fontFamily: 'Lexend-Bold', fontSize: 22 },
  bar: {
    flex: 1,
    flexDirection: 'row',
    gap: 2,
    height: 18,
    borderRadius: 9,
    borderWidth: 2,
    borderColor: 'rgba(255, 255, 255, 0.16)',
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
    overflow: 'hidden',
  },
  gloss: {
    position: 'absolute',
    top: 2,
    left: 4,
    right: 4,
    height: '30%',
    borderRadius: 6,
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
  },
  winRate: {
    marginTop: 12,
    textAlign: 'center',
    fontFamily: 'Lexend',
    fontSize: 15,
    color: '#c9d6d1',
  },
  winRateValue: { fontFamily: 'Lexend-Bold', color: '#fff' },

  track: { flexDirection: 'row', paddingTop: 22 },
  trackItem: { flex: 1, alignItems: 'center' },
  // Level with the middle of the badges (42 tall), behind them.
  trackLine: {
    position: 'absolute',
    top: 22 + 21 - 7,
    height: 14,
    borderRadius: 7,
    borderWidth: 2,
    borderColor: 'rgba(255, 255, 255, 0.16)',
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
    overflow: 'hidden',
  },
  trackFill: { height: '100%', borderRadius: 6, backgroundColor: '#f5b400' },
  eloBadge: {
    position: 'absolute',
    top: -22,
    paddingVertical: 3,
    paddingHorizontal: 8,
    borderRadius: 8,
    zIndex: 10,
  },
  eloBadgeText: {
    color: colors.black,
    fontSize: 10,
    fontFamily: 'Lexend-Bold',
    textAlign: 'center',
  },
});
