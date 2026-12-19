import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Modal, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { scheduleOnRN } from 'react-native-worklets';
import Animated, { Easing, FadeOut, ReduceMotion, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import Svg, { Circle, Defs, Line, LinearGradient, Path, Rect, Stop, Text as Label } from 'react-native-svg';
import Ionicons from '@expo/vector-icons/Ionicons';
import { createProfileZoom } from '@shared/profile/zoom';
import { dateAxis, type ProfileMetric, type ProfilePoint, type Period } from '@shared/profile/series';
import { getCurrentLanguage, t } from '../../shared';
import { Pressable } from '../ui/SfxPressable';
import type { ProgressionEntry } from './shared';
import { ChartCalendar, type DateRange } from './ChartCalendar';
import { enter, fade, leave, usePanelWidth } from './ProfileDashboard';

const useProfileZoom = createProfileZoom({ useMemo, useState, useEffect, useRef });

interface GraphProps {
  data: ProgressionEntry[];
  loading: boolean;
  mode: ProfileMetric;
  ratingScaleV2?: boolean;
  team?: boolean;
  isPublic?: boolean;
  onChartTouch?: (enabled: boolean) => void;
}

// The change beside a point's value: green when it went the good way, red when
// it did not. A rank's change is places climbed, so it reads as an arrow.
function changeLabel(gain: number | undefined, rank: boolean, lang: string) {
  if (!gain) return null;
  const amount = Math.abs(gain).toLocaleString(lang);
  if (rank) return { text: (gain > 0 ? '▲ ' : '▼ ') + amount, good: gain > 0 };
  return { text: (gain > 0 ? '+' : '−') + amount, good: gain > 0 };
}

function Plot({ points, axis, moving, rank, mode, onChartTouch, width, height }: Pick<GraphProps, 'mode' | 'onChartTouch'> & ReturnType<typeof useProfileZoom> & {
  rank: boolean; width: number; height: number;
}) {
  const peak = mode === 'elo' && !rank;
  const lang = getCurrentLanguage();
  const plot = useMemo(() => {
    const right = width - 6;
    const bottom = height - 26;
    // The tooltip can use the 14px gap below the header at the highest point.
    const top = TIP_HEIGHT + 12 - 14;
    const start = points[0].x;
    const end = points[points.length - 1].x;
    const { low, high, ticks } = axis;
    const left = Math.max(...ticks.map(tick => tick.label.length)) * 8 + 10;
    const x = (time: number) => end === start ? (left + right) / 2 : left + (right - left) * ((time - start) / (end - start));
    const y = (n: number) => top + (bottom - top) * (rank ? n - low : high - n) / (high - low);
    const path = points.map((p, i) => (i ? 'L' : 'M') + x(p.x).toFixed(1) + ' ' + y(p.y).toFixed(1)).join(' ');
    const labels = dateAxis(start, end, lang);
    const dates = right - left < 235 && labels.length === 3 ? [labels[0], labels[2]] : labels;
    return { left, right, bottom, x, y, path, ticks, dates };
  }, [points, axis, width, height, rank, lang]);
  const { left, right, bottom, x, y, path, ticks, dates } = plot;
  const latest = points[points.length - 1];
  // The highest point of a rating line carries a flag.
  let best = 0;
  points.forEach((point, index) => { if (point.y > points[best].y) best = index; });
  const flag = peak && !moving && !points[best].edge && points.length >= 3 && width > 0 ? {
    x: x(points[best].x), y: y(points[best].y),
    text: t('eloBest') + ' ' + points[best].y.toLocaleString(lang),
  } : null;
  const flagWidth = flag ? Math.min(width, flag.text.length * 7.5 + 18) : 0;
  const flagLeft = flag ? Math.max(0, Math.min(Math.max(flag.x - flagWidth / 2, left), right - flagWidth)) : 0;
  return (
    <View style={StyleSheet.absoluteFill}>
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
        <Circle cx={x(latest.x)} cy={y(latest.y)} r={4} fill="white" />
        {flag && <>
          <Circle cx={flag.x} cy={flag.y} r={4.5} fill="white" stroke="#071a16e6" strokeWidth={2} />
          <Rect x={flagLeft} y={flag.y - 34} width={flagWidth} height={22} rx={11} fill="#071a16eb" stroke="#ffffff40" />
          <Label x={flagLeft + flagWidth / 2} y={flag.y - 19} textAnchor="middle" fill="white" fontFamily="Lexend-SemiBold" fontSize={12}>
            {flag.text}
          </Label>
        </>}
      </Svg>}
      {!moving && <ChartCursor points={points} x={x} y={y} width={width} rank={rank} mode={mode} onChartTouch={onChartTouch} />}
    </View>
  );
}

const TIP_HEIGHT = 54;

// Keep scrubbing independent of the SVG so moving a finger never redraws the series.
function ChartCursor({ points, x, y, width, rank, mode, onChartTouch }: Pick<GraphProps, 'mode' | 'onChartTouch'> & {
  points: ProfilePoint[]; x: (value: number) => number; y: (value: number) => number; width: number; rank: boolean;
}) {
  const [selected, select] = useState(-1);
  const focus = points[selected];
  const coords = useMemo(() => points.map(p => ({ x: x(p.x), y: y(p.y) })), [points, x, y]);
  const touch = useSharedValue(-1);
  const session = useSharedValue(0);
  useEffect(() => () => {
    // A tab switch can unmount the detector before the finger lifts.
    session.value++;
  }, [session]);
  const cx = useSharedValue(0);
  const cy = useSharedValue(0);
  const opacity = useSharedValue(0);
  const tipWidth = Math.min(184, width - 8);
  const tipLeft = useSharedValue(0);
  const tipStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [
      { translateX: tipLeft.value },
      { translateY: cy.value - TIP_HEIGHT - 12 },
    ],
  }));
  const dotStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [{ translateX: cx.value }, { translateY: cy.value }, { scale: opacity.value }],
  }));

  const drag = useMemo(() => Gesture.Pan().minDistance(0)
    .onBegin(event => {
      const id = ++session.value;
      touch.value = event.x;
      if (onChartTouch) scheduleOnRN(onChartTouch, false);
      const ease = Easing.bezier(.25, .9, .35, 1).factory();
      let index = -1;
      let fromX = 0, fromY = 0, fromLeft = 0, toLeft = 0, start = 0;
      // Sample the in-flight glide before retargeting it. Restarting withTiming
      // on every touch event can cancel each step before it gets a frame.
      function tick(now: number) {
        'worklet';
        if (session.value !== id) return;
        if (index >= 0 && start >= 0) {
          const t = Math.max(0, Math.min(1, (now - start) / 260));
          const progress = ease(t);
          cx.value = fromX + (coords[index].x - fromX) * progress;
          cy.value = fromY + (coords[index].y - fromY) * progress;
          tipLeft.value = fromLeft + (toLeft - fromLeft) * progress;
          if (t === 1) start = -1;
        }
        let lo = 0, hi = coords.length - 1;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          if (touch.value > (coords[mid].x + coords[mid + 1].x) / 2) lo = mid + 1;
          else hi = mid;
        }
        if (lo !== index) {
          // Web clamps the destination before easing, so the card starts
          // moving as soon as the new point clears an edge.
          toLeft = Math.max(4, Math.min(coords[lo].x - tipWidth / 2, width - tipWidth - 4));
          if (index < 0) {
            tipLeft.value = toLeft;
            cx.value = coords[lo].x;
            cy.value = coords[lo].y;
            opacity.value = withTiming(1, { duration: 120, reduceMotion: ReduceMotion.Never });
          }
          fromLeft = tipLeft.value;
          fromX = cx.value;
          fromY = cy.value;
          start = now;
          index = lo;
          scheduleOnRN(select, lo);
        }
        requestAnimationFrame(tick);
      }
      tick(performance.now());
    })
    .onUpdate(event => { touch.value = event.x; })
    .onFinalize(() => {
      session.value++;
      opacity.value = withTiming(0, { duration: 200, easing: Easing.bezier(.42, 0, 1, 1), reduceMotion: ReduceMotion.Never });
      if (onChartTouch) scheduleOnRN(onChartTouch, true);
    }), [coords, onChartTouch, cx, cy, opacity, session, touch, tipLeft, tipWidth, width]);
  const lang = getCurrentLanguage();
  const date = useMemo(() => new Intl.DateTimeFormat(lang, { dateStyle: 'medium', timeStyle: 'short' }), [lang]);
  const change = changeLabel(focus?.gain, rank, lang);
  return (
    <GestureDetector gesture={drag}>
      <View style={StyleSheet.absoluteFill}>
        <Animated.View pointerEvents="none" style={[styles.dot, dotStyle]} />
        <Animated.View pointerEvents="none" style={[styles.tip, { width: tipWidth }, tipStyle]}>
          {focus && <>
            <Text numberOfLines={1} adjustsFontSizeToFit style={styles.tipDate}>
              {date.format(focus.x)}
            </Text>
            <Text numberOfLines={1} adjustsFontSizeToFit style={styles.tipValue}>
              {rank ? '#' : ''}{focus.y.toLocaleString(lang)}{rank ? '' : ' ' + t(mode)}
              {change && <Text style={{ color: change.good ? '#4ade80' : '#ff6b6b' }}>{'  ' + change.text}</Text>}
            </Text>
          </>}
        </Animated.View>
      </View>
    </GestureDetector>
  );
}

export const ProgressionGraph = memo(function ProgressionGraph({ data, loading, mode, ratingScaleV2, team, isPublic, onChartTouch }: GraphProps) {
  const panelWidth = usePanelWidth();
  const [{ width, height }, setSize] = useState({ width: 0, height: 0 });
  const [rank, setRank] = useState(false);
  const [period, setPeriod] = useState<Period>('alltime');
  const [menu, setMenu] = useState<'metric' | 'filter' | 'calendar' | null>(null);
  const [range, setRange] = useState<DateRange>({ start: '', end: '' });
  const close = () => setMenu(null);
  const periods = { alltime: t('chartAllTime'), '7days': t('graphRange7DShort'), '30days': t('graphRange30DShort'), custom: t('chartCustom') };
  const graph = useProfileZoom(data, { mode, rank, period, ratingScaleV2, ...range }, getCurrentLanguage());
  const { points } = graph;
  const latest = points[points.length - 1];
  const empty = loading || !latest || points[0].x === latest.x;
  const title = mode === 'xp' ? t(rank ? 'rankOverTime' : 'xpOverTime') : t(rank ? 'eloRankOverTime' : 'eloOverTime');
  return (
    <>
      <View style={[styles.header, { flexWrap: 'wrap' }]}>
        <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.title, { fontSize: Math.min(32, Math.max(17, (panelWidth - 32) * .058)) }]}>{title}</Text>
        <View style={[styles.header, { marginLeft: 'auto' }]}>
          <Pressable accessibilityRole="button" onPress={() => setMenu('metric')} style={styles.filter}>
            <Text style={styles.label}>{rank ? t('rank') : t(mode)}</Text>
            <Ionicons name="chevron-down" size={15} color="white" />
          </Pressable>
          <Pressable accessibilityRole="button" onPress={() => setMenu('filter')} style={styles.filter}>
            <Text style={styles.label}>{periods[period]}</Text>
            <Ionicons name="chevron-down" size={15} color="white" />
          </Pressable>
        </View>
      </View>
      {period === 'custom' && (
        <Pressable onPress={() => setMenu('calendar')} style={styles.range}>
          <Text style={styles.label}>{range.start}  –  {range.end}</Text>
          <Ionicons name="calendar-outline" size={16} color="white" />
        </Pressable>
      )}
      <View style={styles.plot} onLayout={({ nativeEvent: { layout } }) => setSize({ width: layout.width, height: layout.height })}>
        {/* Keyed on the viewer's own choices only. Data arriving (loading or
            empty flipping) swaps in place: a profile can load while hidden
            behind home, and a keyed fade would play when it first shows. */}
        {width > 0 && <Animated.View key={[rank, team].join('-')}
          entering={fade} exiting={leave} style={StyleSheet.absoluteFill}>
          {empty ? (
            <View style={styles.empty}>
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
            <Plot width={width} height={height} {...graph} mode={mode} rank={rank} onChartTouch={onChartTouch} />
          )}
        </Animated.View>}
      </View>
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
                {menu === 'metric' && <View style={styles.header}>
                  {[false, true].map(value => (
                    <Pressable key={String(value)} style={[styles.option, { flex: 1 }, rank === value && styles.active]} onPress={() => { setRank(value); close(); }}>
                      <Text style={styles.label}>{value ? t('rank') : t(mode)}</Text>
                    </Pressable>
                  ))}
                </View>}
                {menu === 'filter' && (Object.keys(periods) as (keyof typeof periods)[]).map(key => (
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
  title: { fontFamily: 'Lexend-Bold', flexBasis: 150, flexGrow: 1, flexShrink: 1, color: 'white' },
  filter: { flexDirection: 'row', gap: 5, alignItems: 'center', paddingHorizontal: 9, minHeight: 33, borderRadius: 24, backgroundColor: '#ffffff1c', borderWidth: 1, borderColor: '#ffffff33' },
  label: { color: 'white', fontFamily: 'Lexend-SemiBold', fontSize: 14, textAlign: 'center' },
  plot: { flex: 1, minHeight: 170, marginTop: 14, justifyContent: 'center' },
  empty: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 10 },
  emptyIcon: { padding: 12, borderRadius: 30, borderWidth: 1, borderColor: '#92ffbc40', backgroundColor: '#61e59420' },
  emptyTitle: { fontSize: 18, textAlign: 'center', fontFamily: 'Lexend-Bold', color: '#fff' },
  hint: { maxWidth: 250, color: '#d0e0da', textAlign: 'center', fontFamily: 'Lexend', fontSize: 15 },
  dot: { position: 'absolute', left: -6, top: -6, width: 12, height: 12, borderRadius: 6, backgroundColor: 'white', borderWidth: 2, borderColor: '#14362f' },
  tip: { position: 'absolute', left: 0, top: 0, height: TIP_HEIGHT, justifyContent: 'center', backgroundColor: '#071a16', borderRadius: 8, paddingHorizontal: 10, borderWidth: 1, borderColor: '#ffffff33', alignItems: 'center' },
  tipDate: { color: '#ffffffb3', fontFamily: 'Lexend', fontSize: 12 },
  tipValue: { color: 'white', fontFamily: 'Lexend-SemiBold', fontSize: 15 },
  scrim: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#0007' },
  range: { marginTop: 10, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 8, minHeight: 40 },
  menu: { gap: 5 },
  content: { padding: 10 },
  sheet: { backgroundColor: '#193a34', flexGrow: 0, width: '94%', maxHeight: '88%', maxWidth: 338, borderWidth: 1, borderColor: '#ffffff40', borderRadius: 18 },
  option: { padding: 12, alignItems: 'center', borderRadius: 12 },
  active: { backgroundColor: '#388545' },
});
