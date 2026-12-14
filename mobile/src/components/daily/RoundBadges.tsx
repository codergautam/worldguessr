import { useEffect, useRef } from 'react';
import { View, Text, StyleSheet, Linking, Animated } from 'react-native';
import { Pressable } from '../ui/SfxPressable';
import { t } from '../../shared/locale';
import streetViewUrl from '../../utils/streetViewUrl';
import { dailyColors } from './styles';

// Core Animated (not Reanimated) so the pop plays even with OS Reduce Motion on.
const ENTER_DELAY = 240;

interface Round {
  score: number;
  distance?: number | null;
  timeMs?: number | null;
  guessLat?: number | null;
  guessLng?: number | null;
  country?: string | null;
}

interface LocationLike {
  lat: number;
  long: number;
  heading?: number | null;
  panoId?: string | null;
}

function barColor(score: number) {
  if (score >= 3000) return dailyColors.barHigh;
  if (score >= 1500) return dailyColors.barMid;
  return dailyColors.barLow;
}

function Badge({
  round,
  index,
  avg,
  location,
  allowMapLinks,
}: {
  round: Round;
  index: number;
  avg: number | null;
  location?: LocationLike;
  allowMapLinks: boolean;
}) {
  const score = round.score || 0;
  const perfect = score >= 4850;
  const color = barColor(score);

  const scale = useRef(new Animated.Value(0)).current;
  const opacity = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const delay = ENTER_DELAY + index * 90;
    Animated.parallel([
      Animated.spring(scale, { toValue: 1, delay, friction: 6, tension: 150, useNativeDriver: true }),
      Animated.timing(opacity, { toValue: 1, delay, duration: 200, useNativeDriver: true }),
    ]).start();
  }, []);

  const animatedStyle = { transform: [{ scale }], opacity };

  let diffLabel: string | null = null;
  if (avg !== null && avg > 0 && score > 0) {
    const diff = Math.round(((score - avg) / avg) * 100);
    if (diff > 0) diffLabel = t('aboveAvg', { pct: diff });
  } else if (avg === 0 && score > 0) {
    diffLabel = t('aboveAvg', { pct: 100 });
  }

  // Same URL web's daily round badges build (DailyResultsScreen.js): pano +
  // viewpoint + heading via the Maps URLs API.
  const mapUrl =
    allowMapLinks && location && Number.isFinite(location.lat) && Number.isFinite(location.long)
      ? streetViewUrl({ lat: location.lat, lng: location.long, heading: location.heading, panoId: location.panoId })
      : null;

  const content = (
    <>
      <Text style={styles.num}>{t('roundNumber', { round: `#${index + 1}` })}</Text>
      <Text style={styles.score}>{Math.round(score).toLocaleString()}</Text>
      {diffLabel && <Text style={styles.diff}>{diffLabel}</Text>}
      {perfect && <Text style={styles.star}>★</Text>}
      {mapUrl && <Text style={styles.mapHint}>{t('openInMaps')}</Text>}
    </>
  );

  if (mapUrl) {
    return (
      <Animated.View style={[styles.badge, { borderColor: color }, animatedStyle]}>
        <Pressable onPress={() => Linking.openURL(mapUrl)} style={styles.badgeInner} sfx="none">
          {content}
        </Pressable>
      </Animated.View>
    );
  }
  return (
    <Animated.View style={[styles.badge, { borderColor: color }, animatedStyle]}>
      <View style={styles.badgeInner}>{content}</View>
    </Animated.View>
  );
}

interface Props {
  rounds: Round[];
  roundAverages?: number[];
  locations?: LocationLike[];
  allowMapLinks?: boolean;
}

export default function RoundBadges({
  rounds,
  roundAverages = [],
  locations = [],
  allowMapLinks = true,
}: Props) {
  return (
    <View style={styles.row}>
      {rounds.map((r, i) => (
        <Badge
          key={i}
          round={r}
          index={i}
          avg={Number.isFinite(roundAverages[i]) ? roundAverages[i] : null}
          location={locations[i]}
          allowMapLinks={allowMapLinks}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 10,
    marginVertical: 16,
    flexWrap: 'wrap',
  },
  badge: {
    borderWidth: 2,
    borderRadius: 18,
    backgroundColor: 'rgba(255,255,255,0.06)',
    overflow: 'hidden',
    minWidth: 90,
  },
  badgeInner: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    alignItems: 'center',
  },
  num: {
    color: 'rgba(255,255,255,0.7)',
    fontFamily: 'Lexend-SemiBold',
    fontSize: 11,
    letterSpacing: 0.5,
  },
  score: {
    color: '#fff',
    fontFamily: 'Lexend-SemiBold',
    fontSize: 22,
    marginTop: 2,
  },
  diff: {
    color: dailyColors.green,
    fontFamily: 'Lexend-SemiBold',
    fontSize: 10,
    marginTop: 2,
  },
  star: {
    color: dailyColors.gold,
    fontSize: 16,
    position: 'absolute',
    top: 2,
    right: 6,
  },
  mapHint: {
    color: 'rgba(255,255,255,0.5)',
    fontSize: 9,
    marginTop: 4,
  },
});
