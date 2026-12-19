import { formatWinRate, visibleStreak } from '@shared/profile/series';
import { useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import Reanimated, {
  Easing,
  ZoomIn,
  ZoomOut,
  withSequence,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { Pressable } from '../ui/SfxPressable';
import { getActiveLeagues, resolveLeague, type League, type ServerLeague } from '../../shared/user/leagues';
import { t } from '../../shared';
import type { ProgressionEntry } from './shared';
import { ProfileDashboard, ProfileScore, RankRibbon, usePanelWidth } from './ProfileDashboard';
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
  const teamRef = useRef(false);
  const [optionWidth, setOptionWidth] = useState(0);
  const pill = useSharedValue(0);
  const pillStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: pill.value * optionWidth }],
  }));

  const soloStyle = useAnimatedStyle(() => ({
    opacity: 1 - pill.value, transform: [{ translateX: -10 * pill.value }],
  }));
  const teamStyle = useAnimatedStyle(() => ({
    opacity: pill.value, transform: [{ translateX: 10 * (1 - pill.value) }],
  }));
  const soloFade = useAnimatedStyle(() => ({ opacity: 1 - pill.value }));
  const teamFade = useAnimatedStyle(() => ({ opacity: pill.value }));

  if (!eloData) return null;

  // Compare against the latest tap, not the last render: a flip re-renders the
  // whole card, and a tap that lands before that render must still count.
  const choose = (value: boolean) => {
    if (value === teamRef.current) return;
    teamRef.current = value;
    setTeam(value);
    pill.value = withTiming(value ? 1 : 0, {
      duration: 300,
      easing: Easing.bezier(.22, .7, .25, 1),
    });
  };

  const soloRank = eloData.rank ?? 0;
  const teamRank = typeof eloData.elo2v2 === 'number' ? eloData.rank2v2 ?? 0 : 0;
  const current = resolveLeague(eloData.elo, eloData.league);
  // 1v1 and 2v2 share one size, set by the longer rating.
  const sizeDigits = Math.max(...[eloData.elo, eloData.elo2v2]
    .filter((n): n is number => typeof n === 'number').map((n) => n.toLocaleString().length), 0);
  return (
    // The glow and ribbon blend on the switch's own value, so they move with
    // the summaries instead of remounting on their own timing.
    <ProfileDashboard aura={{ colors: [current.color, '#3fc1b0'], mix: pill }} chart={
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
      <View style={styles.switch}>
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
      </View>
      {/* Both summaries size the same row, so even an unrated team leaves
          the switch and graph in place. Only the selected one takes taps. */}
      <View style={styles.summaries}>
        <Reanimated.View style={[styles.body, soloStyle]} pointerEvents={team ? 'none' : 'auto'}
          accessibilityElementsHidden={team} importantForAccessibility={team ? 'no-hide-descendants' : 'auto'}>
          <View style={styles.hero}>
            <ProfileScore value={eloData.elo} unit={t('elo')} sizeDigits={sizeDigits} />
            <Text style={[styles.league, current.name === 'Legend' && styles.legend]}>{current.name}</Text>
          </View>
          <RecordBar team={false} wins={eloData.duels_wins ?? 0} draws={eloData.duels_tied ?? 0} losses={eloData.duels_losses ?? 0}
            streak={visibleStreak(eloData.winStreak)} />
          <LeagueTrack eloData={eloData} />
        </Reanimated.View>
        <Reanimated.View style={[styles.body, styles.teamBody, teamStyle]} pointerEvents={team ? 'auto' : 'none'}
          accessibilityElementsHidden={!team} importantForAccessibility={team ? 'auto' : 'no-hide-descendants'}>
          {typeof eloData.elo2v2 === 'number' ? <>
            <ProfileScore value={eloData.elo2v2} unit={t('elo')} sizeDigits={sizeDigits} />
            <RecordBar team wins={eloData.team2v2_wins ?? 0} draws={eloData.team2v2_tied ?? 0} losses={eloData.team2v2_losses ?? 0}
              streak={visibleStreak(eloData.winStreak2v2)} />
          </> : <Text style={styles.unrated}>{t(isPublic ? 'eloUnrated2v2Public' : 'eloUnrated2v2')}</Text>}
        </Reanimated.View>
      </View>
      {soloRank > 0 && (
        <Reanimated.View pointerEvents="none" style={[StyleSheet.absoluteFill, soloFade]}
          accessibilityElementsHidden={team} importantForAccessibility={team ? 'no-hide-descendants' : 'auto'}>
          <RankRibbon rank={soloRank} label={t('globalRank')} />
        </Reanimated.View>
      )}
      {teamRank > 0 && (
        <Reanimated.View pointerEvents="none" style={[StyleSheet.absoluteFill, teamFade]}
          accessibilityElementsHidden={!team} importantForAccessibility={team ? 'auto' : 'no-hide-descendants'}>
          <RankRibbon rank={teamRank} label={t('globalRank')} />
        </Reanimated.View>
      )}
    </ProfileDashboard>
  );
}

function TeamStat({ value, label }: { value: string; label: string }) {
  const width = usePanelWidth();
  return (
    <View style={styles.teamStat}>
      <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.streakCount, { fontSize: Math.min(34, width * .07) }]}>{value}</Text>
      <Text style={[styles.winRate, { fontSize: Math.min(16, Math.max(12, width * .036)) }]}>{label}</Text>
    </View>
  );
}

function Streak({ streak, team }: { streak: NonNullable<EloData['winStreak']>; team: boolean }) {
  const [best, setBest] = useState(false);
  const large = usePanelWidth() >= 450;
  const record = best || !streak.current;
  const value = record ? '🏆 ' + streak.best : '🔥 ' + streak.current;
  const title = t(record ? 'bestWinStreak' : 'winStreak');
  const label = team ? <TeamStat value={value} label={title} /> : (
    <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.winRate, large && styles.largeRate]}>
      <Text style={styles.streakCount}>{value}</Text> {title}
    </Text>
  );
  if (!streak.current) return label;
  return (
    <Pressable hitSlop={8} style={team ? styles.streakButton : { flexShrink: 1 }} accessibilityRole="button"
      accessibilityLabel={`${t('winStreak')} ${streak.current}, ${t('bestStreakLabel')} ${streak.best}`}
      onPress={() => setBest(value => !value)}>
      {label}
    </Pressable>
  );
}

function RecordBar({ team, wins, draws, losses, streak }: {
  team: boolean; draws: number; wins: number; losses: number; streak: EloData['winStreak'];
}) {
  const large = usePanelWidth() >= 450;
  const [open, setOpen] = useState(false);
  const total = wins + draws + losses;
  if (!total) return <Text style={styles.winRate}>{t('noGamesPlayed')}</Text>;
  const middle = (wins + draws / 2) / total;
  return (
    <View style={[styles.record, team && styles.teamRecord]}>
      <View style={styles.versus}>
        <Text style={[styles.versusCount, large && styles.largeCount, { color: '#4ade80' }]}>{wins} W</Text>
        <View style={styles.trackArea}>
          <View style={styles.bar}>
            <View style={{ flex: wins, backgroundColor: '#4ade80' }} />
            <View style={{ flex: draws, backgroundColor: '#6b7b76' }} />
            <View style={{ flex: losses, backgroundColor: '#ff6b6b' }} />
          </View>
          {draws > 0 && (
            <Pressable accessibilityRole="button" accessibilityLabel={draws + ' D'} hitSlop={8}
              style={[styles.drawHit, { left: `${middle * 100}%`, width: `${draws / total * 100}%` }]}
              onPress={() => setOpen(value => !value)}>
              {open && <Text style={styles.drawTip}>{draws} D</Text>}
            </Pressable>
          )}
        </View>
        <Text style={[styles.versusCount, large && styles.largeCount, { color: '#ff6b6b' }]}>{losses} L</Text>
      </View>
      <View style={team ? styles.teamStats : styles.recordStats}>
        {team ? <>
          <TeamStat value={formatWinRate(wins, losses)} label={t('win_rate')} />
          <TeamStat value={total.toLocaleString()} label={t('profileGames')} />
        </> : (
          <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.winRate, large && styles.largeRate]}>
            <Text style={styles.streakCount}>{formatWinRate(wins, losses)}</Text> {t('win_rate')}
          </Text>
        )}
        {streak && <Streak streak={streak} team={team} />}
      </View>
    </View>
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
  const panel = usePanelWidth();
  const step = width / leagues.length;
  const tile = Math.max(30, Math.min(44, panel * .095));
  // Show the partial step in the gap between the current tile and its neighbour.
  const partial = next ? .5 * tile + Math.max(.08, fraction) * (step - tile) : 0;
  const progress = useSharedValue(0);
  useEffect(() => {
    progress.value = withTiming(1, { duration: 550, easing: Easing.out(Easing.cubic) });
  }, [progress]);
  const fill = useAnimatedStyle(() => ({
    width: (step * index + partial) * progress.value,
  }));
  return (
    <Reanimated.View style={styles.track} onLayout={e => setWidth(e.nativeEvent.layout.width)}>
      <View style={[styles.trackLine, { top: tile / 2 - 1.5, left: step / 2, right: step / 2 }]}>
        <Reanimated.View style={[styles.trackFill, fill]} />
      </View>
      {leagues.map((league, i) => (
        <LeagueStep key={league.name} league={league} i={i} index={index} tile={tile}
          selected={pressed === league.name} onPress={() => setPressed(pressed === league.name ? '' : league.name)} />
      ))}
    </Reanimated.View>
  );
}

function LeagueStep({ league, i, index, tile, selected, onPress }: {
  league: League; i: number; index: number; tile: number; selected: boolean; onPress: () => void;
}) {
  const panel = usePanelWidth();
  const scale = useSharedValue(1);
  const zoom = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
  return (
    <Pressable style={styles.trackItem} accessibilityRole="button"
      accessibilityLabel={league.name + ' ' + league.min + ' ELO'}
      onPress={() => {
        scale.value = withSequence(
          withTiming(1.16, { duration: 130, easing: Easing.out(Easing.cubic) }),
          withTiming(1, { duration: 240, easing: Easing.inOut(Easing.quad) }),
        );
        onPress();
      }}>
      {selected && (
        <Reanimated.Text entering={ZoomIn.duration(160)} exiting={ZoomOut.duration(120)} style={[styles.badge, { backgroundColor: league.color }]}>{league.min} ELO</Reanimated.Text>
      )}
      <Reanimated.View style={[styles.tile, zoom, { width: tile, height: tile, borderColor: i > index ? '#ffffff29' : league.color },
        i === index && { borderWidth: 3, borderColor: league.name === 'Legend' ? '#ff5670' : '#ffd43c' }]}>
        {i <= index && <View style={[StyleSheet.absoluteFill, { backgroundColor: league.color, opacity: .32 }]} />}
        <Text style={{ fontSize: tile * (i > index ? .46 : .52), opacity: i > index ? .45 : 1 }}>{league.emoji}</Text>
      </Reanimated.View>
      <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.leagueName, { fontSize: Math.max(10, Math.min(14, panel * .031)) },
        i > index && { opacity: .5 }, i === index && styles.active, i === index && league.name === 'Legend' && styles.legend]}>
        {league.name}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  switch: { alignSelf: 'flex-start', flexDirection: 'row', width: '36%', minWidth: 136, maxWidth: 216, padding: 4, borderRadius: 30, backgroundColor: '#ffffff1a' },
  switchPill: { position: 'absolute', top: 4, left: 4, bottom: 4, borderRadius: 24, backgroundColor: '#4CAF50' },
  switchOption: { flex: 1, height: 32, alignItems: 'center', justifyContent: 'center' },
  switchText: { fontFamily: 'Lexend-SemiBold', fontSize: 14, color: '#fff' },
  unrated: { fontFamily: 'Lexend', textAlign: 'center', fontSize: 16, color: '#fff' },
  summaries: { width: '100%', flexDirection: 'row', flexGrow: 1, marginTop: 16 },
  body: { width: '100%', alignItems: 'center', justifyContent: 'center', gap: 16 },
  hero: { alignItems: 'center', gap: 4 },
  league: { color: '#ffd43c', fontFamily: 'Lexend-SemiBold', fontSize: 16, lineHeight: 18 },
  legend: { color: '#ff5670' },
  record: { width: '100%', maxWidth: 480, gap: 2 },
  versus: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  versusCount: { fontFamily: 'Lexend-Bold', fontSize: 15 },
  trackArea: { flex: 1, paddingVertical: 8 },
  bar: { flexDirection: 'row', height: 6, borderRadius: 10, overflow: 'hidden' },
  drawHit: { position: 'absolute', top: 0, bottom: 0, minWidth: 18, transform: [{ translateX: '-50%' }], alignItems: 'center' },
  drawTip: { position: 'absolute', bottom: 22, width: 62, textAlign: 'center', paddingVertical: 3, borderRadius: 8, color: 'white', fontFamily: 'Lexend-Bold', fontSize: 13, backgroundColor: '#071a16f5' },
  largeCount: { fontSize: 20 },
  largeRate: { fontSize: 17 },
  teamBody: { marginLeft: '-100%', gap: 36 },
  teamRecord: { gap: 26 },
  teamStats: { flexDirection: 'row', gap: 8 },
  teamStat: { flex: 1, alignItems: 'center', gap: 4 },
  streakButton: { flex: 1, flexDirection: 'row' },
  recordStats: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', columnGap: 16, rowGap: 4 },
  streakCount: { color: 'white', fontFamily: 'Lexend-Bold' },
  winRate: { flexShrink: 1, textAlign: 'center', fontFamily: 'Lexend', fontSize: 13, color: '#ffffffb8' },
  track: { flexDirection: 'row', width: '100%', maxWidth: 640, marginTop: 8 },
  trackItem: { flex: 1, alignItems: 'center' },
  tile: { borderRadius: 50, overflow: 'hidden', backgroundColor: '#16352e', alignItems: 'center', justifyContent: 'center', borderWidth: 2 },
  active: { color: '#ffd43c', fontFamily: 'Lexend-SemiBold' },
  trackLine: { position: 'absolute', height: 3, borderRadius: 6, backgroundColor: '#ffffff24' },
  trackFill: { height: 3, borderRadius: 6, backgroundColor: '#ffffffd9' },
  badge: { position: 'absolute', top: -22, padding: 3, borderRadius: 6, zIndex: 1, color: 'black', fontSize: 10, fontFamily: 'Lexend-Bold' },
  leagueName: { marginTop: 9, fontFamily: 'Lexend', color: '#dfe8e4' },
});
