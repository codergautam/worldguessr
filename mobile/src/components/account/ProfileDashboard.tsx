import { createContext, useContext, useState, useEffect, useRef, type ReactNode } from 'react';
import Svg, { Defs, LinearGradient as SvgGradient, Polygon, Stop, Rect, RadialGradient } from 'react-native-svg';
import { View, StyleSheet, Text, useWindowDimensions } from 'react-native';
import Animated, { Easing, FadeIn, FadeInDown, FadeOut } from 'react-native-reanimated';
import { LinearGradient } from 'expo-linear-gradient';

export const fade = FadeIn.duration(240).easing(Easing.out(Easing.cubic));
export const leave = FadeOut.duration(170).easing(Easing.in(Easing.quad));
export const enter = FadeInDown.duration(240).withInitialValues({ transform: [{ translateY: 8 }] });

export const DashboardHeight = createContext(0);
const PanelWidth = createContext(360);
export const usePanelWidth = () => useContext(PanelWidth);
const cardColors = ['rgba(42,72,65,.94)', 'rgba(14,47,40,.9)'] as const;

export function ProfileDashboard({ children, chart, aura }: { aura?: string; children: ReactNode; chart: ReactNode }) {
  const viewport = useWindowDimensions();
  const available = useContext(DashboardHeight);
  const [width, setWidth] = useState(viewport.width - 20);
  const tallPortal = width >= 560 && width <= 990 && viewport.height >= 620 && viewport.width / viewport.height <= 4 / 3;
  const short = viewport.height <= 540 && width >= 610;
  const wide = short || (width >= 680 && !tallPortal);
  // Respect the actual scroll viewport after the tabs, safe areas and
  // sheet frame. Short screens may scroll, but never compress the axes.
  const gap = short ? 10 : 12;
  const summaryWidth = wide ? Math.max(short ? 285 : 310, (width - gap) * .435) : width;
  const inset = aura ? Math.max(14, Math.min(28, summaryWidth * .045)) : 12;
  const target = Math.min(490, width * .405);
  const height = Math.max(short ? 260 : wide ? 278 : 300, Math.min(target, available ? available - 10 : target));
  const [summaryHeight, setSummaryHeight] = useState(0);
  const remaining = available && summaryHeight ? available - summaryHeight - gap - 10 : Math.max(255, width * .76);
  const chartHeight = wide ? height : Math.max(235, Math.min(remaining, tallPortal ? 510 : 400));
  return (
    <View
      onLayout={e => setWidth(e.nativeEvent.layout.width)}
      style={{ flexDirection: wide ? 'row' : 'column', gap }}
    >
      <LinearGradient
        colors={cardColors}
        onLayout={e => setSummaryHeight(e.nativeEvent.layout.height)}
        style={[styles.card, wide && { minHeight: height, width: summaryWidth }]}
      >
        <PanelWidth.Provider value={summaryWidth - 2 * inset - 2}>
          {aura && <Animated.View key={aura} entering={fade} exiting={leave} pointerEvents="none" style={StyleSheet.absoluteFill}>
            <Svg width="100%" height="100%">
              <Defs><RadialGradient id="aura" cx="50%" cy="0%" rx="94%" ry="54%">
                <Stop offset="0" stopColor={aura} stopOpacity={.3} />
                <Stop offset="1" stopColor={aura} stopOpacity={0} />
              </RadialGradient></Defs>
              <Rect width="100%" height="100%" fill="url(#aura)" />
            </Svg>
          </Animated.View>}
          <View style={[
            styles.summary, wide && { flexGrow: 1 },
            aura ? { paddingTop: Math.min(22, summaryWidth * .035), paddingBottom: Math.min(34, summaryWidth * .07), paddingHorizontal: inset } : styles.xp,
            short && styles.short,
          ]}>{children}</View>
        </PanelWidth.Provider>
      </LinearGradient>
      <LinearGradient
        colors={cardColors}
        style={[styles.card, { minHeight: chartHeight, padding: short ? 12 : wide ? 22 : 16 }, wide && { flex: 1 }]}
      >
        <PanelWidth.Provider value={wide ? width - summaryWidth - gap : width}>{chart}</PanelWidth.Provider>
      </LinearGradient>
    </View>
  );
}

// The rank ribbon's colour, by how high the rank is: gold, silver, bronze, then
// slate. The text is a dark shade of the ribbon's own colour, never black.
const RIBBONS = [
  { upTo: 100, top: '#ffe45c', bottom: '#f5b400', text: '#6b4700' },
  { upTo: 1000, top: '#f4f7f9', bottom: '#c3ccd4', text: '#44515c' },
  { upTo: 10000, top: '#e7a35c', bottom: '#bf6f26', text: '#4d2705' },
  { upTo: Infinity, top: '#73889c', bottom: '#54687b', text: '#eef3f7' },
];

// The rank on a ribbon that hangs from the card's top corner.
export function RankRibbon({ rank, label }: { rank: number; label: string }) {
  const panel = usePanelWidth();
  const ribbonWidth = Math.max(70, Math.min(108, panel * .22));
  const fontSize = Math.min(13, Math.max(9, panel * .029));
  const number = '#' + rank.toLocaleString();
  const ribbon = RIBBONS.find((step) => rank <= step.upTo) ?? RIBBONS[RIBBONS.length - 1];
  const [size, setSize] = useState({ width: 0, height: 0 });
  const { width, height } = size;

  return (
    <View
      style={[styles.ribbon, { width: ribbonWidth }]}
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
            points={`0,0 ${width},0 ${width},${height} ${width / 2},${height - 12} 0,${height}`}
            fill="url(#rankRibbon)"
          />
        </Svg>
      )}
      <Text numberOfLines={2} adjustsFontSizeToFit style={[styles.ribbonLabel, { fontSize, lineHeight: fontSize * 1.2 }, { color: ribbon.text }]}>{label}</Text>
      <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.ribbonRank, { fontSize: Math.min(26, panel * .06, ribbonWidth * 1.3 / number.length) }, { color: ribbon.text }]}>{number}</Text>
    </View>
  );
}

export function ProfileScore({ value, unit, xp = false, hasRank }: { value: number; unit: string; xp?: boolean; hasRank?: boolean }) {
  const [shown, setShown] = useState(0);
  const last = useRef(0);

  useEffect(() => {
    const from = last.current;
    if (from === value) return;
    let frame: number;
    const start = Date.now();
    const tick = () => {
      const progress = Math.min(1, (Date.now() - start) / (from === 0 ? 550 : 350));
      const next = Math.round(from + (value - from) * (1 - Math.pow(1 - progress, 3)));
      last.current = next;
      setShown(next);
      if (progress < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value]);

  const width = usePanelWidth();
  const available = hasRank ? width - Math.max(70, width * .22) - 22 : width * .98;
  const size = Math.min(xp ? 52 : 64, width * (xp ? .11 : .13), available / (value.toLocaleString().length * .67 + .7));
  return (
    <View style={[styles.scoreRow, hasRank && { alignSelf: 'flex-start', marginLeft: '3%', marginBottom: 10 }]}>
      <View>
        <Text aria-hidden style={[styles.score, { fontSize: size, lineHeight: size * 1.02, opacity: 0 }]}>{value.toLocaleString()}</Text>
        <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.score, StyleSheet.absoluteFill, { fontSize: size, lineHeight: size * 1.02 }, xp && styles.gold]}>{shown.toLocaleString()}</Text>
      </View>
      <Text style={[styles.score, { fontSize: Math.max(15, size * .39) }]}>{unit}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderColor: 'rgba(255,255,255,.23)', borderWidth: 1, borderRadius: 16, overflow: 'hidden' },
  summary: { alignItems: 'center' },
  xp: { justifyContent: 'center', paddingHorizontal: 12, paddingVertical: 26, gap: 22 },
  ribbon: { position: 'absolute', top: -1, right: '2.5%', alignItems: 'center', paddingTop: 9, paddingHorizontal: 4, paddingBottom: 20 },
  ribbonLabel: { fontFamily: 'Lexend-Bold', textAlign: 'center', textTransform: 'uppercase' },
  ribbonRank: { fontFamily: 'Lexend-Bold' },
  short: { gap: 5, paddingVertical: 6 },
  scoreRow: { flexDirection: 'row', alignItems: 'baseline', gap: 7 },
  score: { color: 'white', fontFamily: 'Lexend-Bold', textAlign: 'right', fontVariant: ['tabular-nums'] },
  gold: {
    color: '#ffce00',
    textShadowColor: 'rgba(255,200,0,.3)', textShadowRadius: 14, textShadowOffset: { width: 0, height: 0 },
  },
});
