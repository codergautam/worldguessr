import { createContext, useContext, useState, type ReactNode } from 'react';
import { StyleSheet, Text, useWindowDimensions } from 'react-native';
import Animated, { FadeInDown, LinearTransition } from 'react-native-reanimated';
import { LinearGradient } from 'expo-linear-gradient';

export const move = LinearTransition.duration(260);
export const enter = FadeInDown.duration(240).withInitialValues({ transform: [{ translateY: 8 }] });

export const DashboardHeight = createContext(0);
const PanelWidth = createContext(360);
export const usePanelWidth = () => useContext(PanelWidth);
const cardColors = ['rgba(42,72,65,.94)', 'rgba(14,47,40,.9)'] as const;

export function ProfileDashboard({ children, chart }: { children: ReactNode; chart: ReactNode }) {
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
  const target = tallPortal ? Math.min(420, viewport.height * .43)
    : wide ? Math.min(490, width * .405) : Math.min(440, width * .9);
  const height = Math.max(short ? 260 : wide ? 278 : 300, Math.min(target, available ? available - 10 : target));
  const remaining = available ? available - height - gap - 10 : height;
  const chartHeight = wide ? height : Math.max(235, Math.min(remaining, tallPortal ? 510 : height));
  return (
    <Animated.View
      entering={enter}
      onLayout={e => setWidth(e.nativeEvent.layout.width)}
      style={{ flexDirection: wide ? 'row' : 'column', gap }}
    >
      <LinearGradient
        colors={cardColors}
        style={[styles.card, styles.summary, short && styles.short, { minHeight: height }, wide && { width: summaryWidth }]}
      >
        <PanelWidth.Provider value={summaryWidth}>{children}</PanelWidth.Provider>
      </LinearGradient>
      <LinearGradient
        colors={cardColors}
        style={[styles.card, { minHeight: chartHeight, padding: short ? 12 : wide ? 22 : 16 }, wide && { flex: 1 }]}
      >
        <PanelWidth.Provider value={wide ? width - summaryWidth - gap : width}>{chart}</PanelWidth.Provider>
      </LinearGradient>
    </Animated.View>
  );
}

export function ProfileScore({ value, unit }: { value: number; unit: string }) {
  const size = Math.min(76, (usePanelWidth() - 26) * .16);
  return (
    <Animated.View layout={move} style={{ width: '100%' }}>
      <Text style={[styles.score, { fontSize: size }]} numberOfLines={1} adjustsFontSizeToFit>
        {value.toLocaleString()}<Text style={{ fontSize: size * .4, color: 'white' }}> {unit}</Text>
      </Text>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  card: { borderColor: 'rgba(255,255,255,.23)', borderWidth: 1, borderRadius: 20 },
  summary: { justifyContent: 'space-evenly', alignItems: 'center', gap: 12, padding: 12 },
  short: { gap: 5, paddingVertical: 6 },
  score: {
    color: '#ffce00', fontFamily: 'Lexend-Bold', textAlign: 'center', fontVariant: ['tabular-nums'],
    textShadowColor: 'rgba(255,200,0,.3)', textShadowRadius: 14, textShadowOffset: { width: 0, height: 0 },
  },
});
