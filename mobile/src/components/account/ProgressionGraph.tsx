import { memo, useMemo, useState } from 'react';
import { ActivityIndicator, Modal, ScrollView, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import Svg, { Circle, Defs, Line, LinearGradient, Path, Stop, Text as Label } from 'react-native-svg';
import Ionicons from '@expo/vector-icons/Ionicons';
import { profileSeries, dateAxis, valueAxis, type ProfileMetric, type ProfilePoint, type Period } from '@shared/profile/series';
import { getCurrentLanguage, t } from '../../shared';
import { Pressable } from '../ui/SfxPressable';
import type { ProgressionEntry } from './shared';
import { ChartCalendar, type DateRange } from './ChartCalendar';
import { enter, usePanelWidth } from './ProfileDashboard';

interface GraphProps {
  data: ProgressionEntry[];
  loading: boolean;
  mode: ProfileMetric;
  ratingScaleV2?: boolean;
  team?: boolean;
  isPublic?: boolean;
  onChartTouch?: (enabled: boolean) => void;
}

function Plot({ points, rank, mode, onChartTouch }: Pick<GraphProps, 'mode' | 'onChartTouch'> & {
  points: ProfilePoint[]; rank: boolean;
}) {
  const [{ width, height }, setSize] = useState({ width: 0, height: 0 });
  const [selected, select] = useState<number | null>(null);
  const lang = getCurrentLanguage();
  const plot = useMemo(() => {
    const right = width - 6;
    const bottom = height - 26;
    const start = points[0].x;
    const end = points[points.length - 1].x;
    const { low, high, ticks } = valueAxis(points, rank, lang);
    const left = Math.max(...ticks.map(tick => tick.label.length)) * 8 + 10;
    const x = (time: number) => end === start ? (left + right) / 2 : left + (right - left) * ((time - start) / (end - start));
    const y = (n: number) => 10 + (bottom - 10) * (rank ? n - low : high - n) / (high - low);
    const path = points.map((p, i) => (i ? 'L' : 'M') + x(p.x).toFixed(1) + ' ' + y(p.y).toFixed(1)).join(' ');
    const labels = dateAxis(start, end, lang);
    const dates = right - left < 235 && labels.length === 3 ? [labels[0], labels[2]] : labels;
    return { left, right, bottom, x, y, path, ticks, dates };
  }, [points, width, height, rank, lang]);
  const { left, right, bottom, x, y, path, ticks, dates } = plot;
  const focus = points[selected ?? -1] ?? points[points.length - 1];
  function inspect(px: number) {
    let lo = 0, hi = points.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (px > (x(points[mid].x) + x(points[mid + 1].x)) / 2) lo = mid + 1;
      else hi = mid;
    }
    select(lo);
  }
  function release() {
    select(null);
    onChartTouch?.(true);
  }
  return (
    <Animated.View
      entering={FadeIn.duration(260)} style={styles.plot}
      onLayout={({ nativeEvent: { layout } }) => setSize({ width: layout.width, height: layout.height })}
      onStartShouldSetResponder={() => true}
      onResponderGrant={e => { onChartTouch?.(false); inspect(e.nativeEvent.locationX); }}
      onResponderMove={e => inspect(e.nativeEvent.locationX)}
      onResponderRelease={release} onResponderTerminate={release}
    >
      {width > 0 && <Svg width={width} height={height} style={StyleSheet.absoluteFill} pointerEvents="none">
        <Defs>
          <LinearGradient id="area" x1="0" x2="0" y1="0" y2="1">
            <Stop offset="0" stopColor="#77f4a5" stopOpacity={.55} />
            <Stop offset="1" stopColor="#77f4a5" stopOpacity={.035} />
          </LinearGradient>
        </Defs>
        {ticks.map(({ value: n }) => <Line key={n} x1={left} x2={right} y1={y(n)} y2={y(n)} stroke="#ffffff10" />)}
        {ticks.map(({ value: n, label }) => <Label key={n} x={left - 7} y={y(n) + 4} textAnchor="end" fill="#f1f7f4" fontFamily="Lexend-SemiBold" fontSize={12}>
          {label}
        </Label>)}
        {dates.map(({ value: d, label }, i) => <Label key={d} x={x(d)} y={height - 4} textAnchor={i === (dates.length - 1) / 2 ? 'middle' : i === 0 ? 'start' : 'end'} fontSize={11} fill="#ffffffb0">
          {label}
        </Label>)}
        {points.length > 1 && <Path d={path + ' L' + right + ' ' + bottom + ' H' + left + ' Z'} fill="url(#area)" />}
        <Path d={path} stroke="white" strokeWidth={2.5} strokeLinejoin="round" fill="none" />
        <Circle cx={left} cy={y(points[0].y)} r={3} fill="white" />
        <Circle cx={x(focus.x)} cy={y(focus.y)} r={4} fill="white" />
      </Svg>}
      {selected !== null && <View pointerEvents="none" style={[styles.tip, y(focus.y) < height / 2 ? { bottom: 28 } : { top: 4 }]}>
        <Text style={styles.label}>{new Date(focus.x).toLocaleString(lang)} · {rank ? '#' : ''}{focus.y.toLocaleString(lang)}{rank ? '' : ' ' + t(mode)}{focus.gain ? ' (' + (focus.gain > 0 ? '+' : '') + focus.gain + ')' : ''}</Text>
      </View>}
    </Animated.View>
  );
}

export const ProgressionGraph = memo(function ProgressionGraph({ data, loading, mode, ratingScaleV2, team, isPublic, onChartTouch }: GraphProps) {
  const panelWidth = usePanelWidth();
  const [rank, setRank] = useState(false);
  const [period, setPeriod] = useState<Period>('alltime');
  const [menu, setMenu] = useState<'filter' | 'calendar' | null>(null);
  const [range, setRange] = useState<DateRange>({ start: '', end: '' });
  const close = () => setMenu(null);
  const periods = { alltime: t('chartAllTime'), '7days': t('graphRange7DShort'), '30days': t('graphRange30DShort'), custom: t('chartCustom') };
  const points = useMemo(() => profileSeries(data, { mode, rank, period, ratingScaleV2, ...range }), [data, mode, rank, period, ratingScaleV2, range]);
  const latest = points[points.length - 1];
  const title = mode === 'xp' ? t(rank ? 'rankOverTime' : 'xpOverTime') : t(rank ? 'eloRankOverTime' : 'eloOverTime');
  return (
    <>
      <View style={styles.header}>
        <Text style={[styles.title, { fontSize: Math.min(28, Math.max(18, panelWidth * .055)) }]}>{title}</Text>
        <Pressable accessibilityRole="button" onPress={() => setMenu('filter')} style={styles.filter}>
          <Text style={styles.label}>{periods[period]}</Text>
          <Ionicons name="chevron-down" size={17} color="white" />
        </Pressable>
      </View>
      {period === 'custom' && (
        <Pressable onPress={() => setMenu('calendar')} style={styles.range}>
          <Text style={styles.label}>{range.start}  –  {range.end}</Text>
          <Ionicons name="calendar-outline" size={16} color="white" />
        </Pressable>
      )}
      {loading || !latest || points[0].x === latest.x ? (
        <View style={[styles.plot, styles.empty]}>
          {loading ? <ActivityIndicator color="#fff" /> : (
            <>
              <View style={styles.emptyIcon}>
                <Ionicons name="analytics-outline" size={30} color="#90e4ab" />
              </View>
              <Text style={styles.emptyTitle}>
                {latest
                  ? (rank ? '#' : '') + latest.y.toLocaleString() + (rank ? '' : ' ' + t(mode))
                  : t('noStatsAvailable')}
              </Text>
              {latest && (
                <Text style={styles.label}>{new Date(latest.x).toLocaleDateString(getCurrentLanguage())}</Text>
              )}
              {!latest && !isPublic && period === 'alltime' && (
                <Text style={styles.hint}>{t('playGamesToSeeProgression')}</Text>
              )}
            </>
          )}
        </View>
      ) : (
        <Plot key={[period, rank, team, range.start, range.end].join('-')} points={points} mode={mode} rank={rank} onChartTouch={onChartTouch} />
      )}
      <Modal visible={!!menu} transparent animationType="fade" onRequestClose={close}>
        <View style={styles.scrim}>
          <Pressable style={StyleSheet.absoluteFill} onPress={close} accessibilityLabel={t('cancel')} />
          <ScrollView style={styles.sheet} contentContainerStyle={styles.content} bounces={false}>
            {menu === 'calendar' ? (
              <ChartCalendar range={range} onSelect={dates => {
                setRange(dates);
                setPeriod('custom');
                close();
              }} />
            ) : (
              <Animated.View entering={enter} exiting={FadeOut} style={styles.menu}>
                <View style={styles.header}>
                  {[false, true].map(value => (
                    <Pressable key={String(value)} style={[styles.option, { flex: 1 }, rank === value && styles.active]} onPress={() => setRank(value)}>
                      <Text style={styles.label}>{value ? t('rank') : t(mode)}</Text>
                    </Pressable>
                  ))}
                </View>
                {(Object.keys(periods) as (keyof typeof periods)[]).map(key => (
                  <Pressable key={key} style={[styles.option, period === key && styles.active]} onPress={() => {
                    if (key === 'custom') setMenu('calendar');
                    else { setPeriod(key); close(); }
                  }}>
                    <Text style={styles.label}>{periods[key]}</Text>
                  </Pressable>
                ))}
              </Animated.View>
            )}
            <Pressable onPress={close} style={styles.option}>
              <Text style={styles.label}>{t('cancel')}</Text>
            </Pressable>
          </ScrollView>
        </View>
      </Modal>
    </>
  );
});

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  title: { fontFamily: 'Lexend-Bold', fontSize: 21, flexShrink: 1, color: 'white' },
  filter: { flexDirection: 'row', gap: 6, alignItems: 'center', paddingHorizontal: 12, minHeight: 40, borderRadius: 24, backgroundColor: '#ffffff1c', borderWidth: 1, borderColor: '#ffffff33' },
  label: { color: 'white', fontFamily: 'Lexend-SemiBold', fontSize: 14, textAlign: 'center' },
  plot: { flex: 1, minHeight: 170, marginTop: 16, justifyContent: 'center' },
  empty: { alignItems: 'center', gap: 10 },
  emptyIcon: { padding: 12, borderRadius: 30, borderWidth: 1, borderColor: '#92ffbc40', backgroundColor: '#61e59420' },
  emptyTitle: { fontSize: 18, textAlign: 'center', fontFamily: 'Lexend-Bold', color: '#fff' },
  hint: { maxWidth: 250, color: '#d0e0da', textAlign: 'center', fontFamily: 'Lexend', fontSize: 15 },
  tip: { alignSelf: 'center', position: 'absolute', backgroundColor: '#071a16f5', borderRadius: 8, padding: 8 },
  scrim: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#0007' },
  range: { marginTop: 10, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 8, minHeight: 40 },
  menu: { gap: 5 },
  content: { padding: 10 },
  sheet: { backgroundColor: '#193a34', flexGrow: 0, width: '94%', maxHeight: '88%', maxWidth: 338, borderWidth: 1, borderColor: '#ffffff40', borderRadius: 18 },
  option: { padding: 12, alignItems: 'center', borderRadius: 12 },
  active: { backgroundColor: '#388545' },
});
