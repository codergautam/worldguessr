/**
 * What the quiz hub shows for a mode (web: components/quiz/hubPreviews.js): a
 * small Tile for its row and a live Preview for its sheet. A mode gets the
 * view made for its pool (capitals), else the one for its stimulus kind (the
 * flag hand, the outlines), so a new mode of a known kind needs nothing here.
 * test/mobileQuizHub.test.js fails when an enabled mode's kind has no renderer.
 */
import { useEffect, useMemo, useReducer, useRef, useState, type ComponentProps, type ComponentType, type ReactNode } from 'react';
import { Animated, Easing, StyleSheet, Text, View } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import { Image } from 'expo-image';
import Svg, { Path } from 'react-native-svg';
import Ionicons from '@expo/vector-icons/Ionicons';
import shapesData from '@modes/shapes.json';
import { QUIZ_COUNTRIES } from '@shared/modes/data/countries';
import { generateRounds } from '@shared/modes/rounds';
import { flagSrc, quizOf } from '@shared/modes/client';
import { colors } from '../../shared';
import { GAME_HUD_MAX_FONT_MULT } from '../../styles/webType';

type Country = { code: string; continent: string; tier: number; shapeOk: boolean };
type Round = { country: string; text?: string };
type Shape = { d: string; viewBox: string };
const SHAPES = (shapesData as { shapes: Record<string, Shape> }).shapes;
const COUNTRIES = QUIZ_COUNTRIES as Country[];

// A preview steps every PERIOD ms while its sheet is open, the first time
// after LEAD ms, so a newly opened mode moves at once.
const PERIOD = { flag: 2200, outline: 2600, rounds: 2600 };
const LEAD = 1200;
const EASE_CARD = Easing.bezier(0.22, 0.9, 0.28, 1);
const EASE_OUT = Easing.bezier(0.22, 1, 0.36, 1);

function shuffled<T>(list: T[]): T[] {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const shapeAspect = (code: string) => {
  const [, , w, h] = (SHAPES[code]?.viewBox ?? '').split(' ').map(Number);
  return w / h;
};

// The mode's tile, seeded by the mode id (two flag modes do not share one). An
// outline tile is a country about as wide as it is tall: a sliver of Chile
// reads as nothing at tile size.
function seededCode(mode: string, stimulus: string): string {
  let pool = COUNTRIES.filter((c) => c.tier === 1 && (stimulus !== 'outline' || c.shapeOk));
  if (stimulus === 'outline') {
    const squat = pool.filter((c) => shapeAspect(c.code) > 0.75 && shapeAspect(c.code) < 1.6);
    if (squat.length) pool = squat;
  }
  let h = 0;
  for (const ch of mode) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return pool[h % pool.length]?.code || 'BR';
}

// Recognisable countries first: the big ones, unless the region has too few.
// The mode's tile leads when the region has it, so the preview opens on the
// picture its row shows.
function previewPool(mode: string, stimulus: string, region: string): string[] {
  const all = COUNTRIES.filter((c) => (region === 'all' || c.continent === region) && (stimulus !== 'outline' || c.shapeOk));
  const big = all.filter((c) => c.tier === 1);
  const pool = big.length >= 6 ? big : all.filter((c) => c.tier <= 2);
  const codes = shuffled((pool.length >= 3 ? pool : all).map((c) => c.code));
  const lead = codes.indexOf(seededCode(mode, stimulus));
  if (lead > 0) [codes[0], codes[lead]] = [codes[lead], codes[0]];
  return codes;
}

// A five-slot conveyor: -2 (gone left), -1, 0 (front), 1, 2 (waiting right).
// Items keep their key while they move, so each card travels from slot to
// slot; one leaves on the left as one arrives on the right.
type Item<T> = { key: number; value: T; pos: number };
type Conveyor<T> = { list: T[]; front: number; items: Item<T>[] };
let itemSerial = 0;
function conveyorInit<T>(list: T[]): Conveyor<T> {
  return { list, front: 0, items: [-1, 0, 1, 2].map((pos) => ({ key: ++itemSerial, value: list[(pos + list.length) % list.length], pos })) };
}
function conveyorStep<T>(s: Conveyor<T>): Conveyor<T> {
  const front = (s.front + 1) % s.list.length;
  const items = s.items.map((it) => ({ ...it, pos: it.pos - 1 })).filter((it) => it.pos >= -2);
  items.push({ key: ++itemSerial, value: s.list[(front + 2) % s.list.length], pos: 2 });
  return { ...s, front, items };
}
function useConveyor<T>(list: T[], on: boolean, period: number): Conveyor<T> {
  const [state, step] = useReducer(conveyorStep<T>, list, conveyorInit<T>);
  const still = useReducedMotion();
  useEffect(() => {
    if (!on || still) return undefined;
    let id = setTimeout(function tick() {
      step();
      id = setTimeout(tick, period);
    }, LEAD);
    return () => clearTimeout(id);
  }, [on, still, period]);
  return state;
}

// Where a card sits in each slot: x in stage widths, y in stage heights.
type Slots = { x: number[]; y: number[]; rotate: string[]; scale: number[]; opacity: number[] };
const POS = [-2, -1, 0, 1, 2];
const SPREAD = 0.31;
const FLAT = ['0deg', '0deg', '0deg', '0deg', '0deg'];
const FLAG_SLOTS: Slots = {
  x: [-1.7 * SPREAD, -SPREAD, 0, SPREAD, 1.7 * SPREAD],
  y: [0.04, 0.02, 0, 0.02, 0.04],
  rotate: ['-18deg', '-10deg', '-2deg', '10deg', '18deg'],
  scale: [0.55, 0.66, 1, 0.66, 0.55],
  opacity: [0, 1, 1, 1, 0],
};
const SHAPE_SLOTS: Slots = {
  x: [-1.8 * SPREAD, -1.2 * SPREAD, 0, 1.2 * SPREAD, 1.8 * SPREAD],
  y: [0, 0, 0, 0, 0],
  rotate: FLAT,
  scale: [0.35, 0.52, 1, 0.52, 0.35],
  opacity: [0, 0.7, 1, 0.7, 0],
};
const PLACE_SLOTS: Slots = { ...SHAPE_SLOTS, scale: [0.35, 0.5, 1, 0.5, 0.35], opacity: [0, 0.55, 1, 0.55, 0] };

type Stage = { w: number; h: number };

/** One card of a deck. `children` gets its slot as an animated value (0 = front). */
function DeckItem({ pos, slots, stage, children }: { pos: number; slots: Slots; stage: Stage; children: (p: Animated.Value) => ReactNode }) {
  const p = useRef(new Animated.Value(pos)).current;
  useEffect(() => {
    Animated.timing(p, { toValue: pos, duration: 750, easing: EASE_CARD, useNativeDriver: true }).start();
  }, [p, pos]);
  // A new card is dealt in from the right (web's quizHubDeal).
  const deal = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(deal, { toValue: 1, duration: 600, delay: pos === 0 ? 70 : pos === 1 ? 140 : 0, easing: EASE_OUT, useNativeDriver: true }).start();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deal]);
  const at = (out: number[] | string[]) => p.interpolate({ inputRange: POS, outputRange: out as number[] });
  return (
    <Animated.View
      pointerEvents="none"
      style={[styles.item, {
        zIndex: 3 - Math.abs(pos),
        opacity: deal,
        transform: [
          { translateX: deal.interpolate({ inputRange: [0, 1], outputRange: [48, 0] }) },
          { translateY: deal.interpolate({ inputRange: [0, 1], outputRange: [16, 0] }) },
        ],
      }]}
    >
      <Animated.View
        style={[styles.item, {
          opacity: at(slots.opacity),
          transform: [
            { translateX: at(slots.x.map((v) => v * stage.w)) },
            { translateY: at(slots.y.map((v) => v * stage.h)) },
            { rotate: at(slots.rotate) },
            { scale: at(slots.scale) },
          ],
        }]}
      >
        {children(p)}
      </Animated.View>
    </Animated.View>
  );
}

/** A flag at its own proportions, as large as the box allows. */
function Flag({ code, src, maxW, maxH, radius }: { code: string; src: number; maxW: number; maxH: number; radius: number }) {
  const [aspect, setAspect] = useState(1.5);
  const width = Math.min(maxW, maxH * aspect);
  return (
    <Image
      source={{ uri: flagSrc(code, src) }}
      style={{ width, height: width / aspect, borderRadius: radius }}
      contentFit="cover"
      onLoad={(e) => {
        if (e.source.width && e.source.height) setAspect(e.source.width / e.source.height);
      }}
    />
  );
}

/** A country outline. With a stroke, the drawing gets room for it at the edges. */
function Outline({ code, maxW, maxH, fill, stroke }: { code: string; maxW: number; maxH: number; fill: string; stroke?: string }) {
  const shape = SHAPES[code];
  if (!shape) return null;
  const [x, y, vw, vh] = shape.viewBox.split(' ').map(Number);
  const height = Math.min(maxH, (maxW * vh) / vw);
  const width = (height * vw) / vh;
  const pad = stroke ? (2 * vh) / height : 0;
  return (
    <Svg width={width + (stroke ? 4 : 0)} height={height + (stroke ? 4 : 0)} viewBox={`${x - pad} ${y - pad} ${vw + 2 * pad} ${vh + 2 * pad}`}>
      <Path d={shape.d} fillRule="evenodd" fill={fill} stroke={stroke} strokeWidth={stroke ? 2.5 : 0} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </Svg>
  );
}

type PreviewProps = { mode: string; region: string; on: boolean; stage: Stage };
type TileProps = { mode: string; size: number; color: string };

// Flags: a fanned hand on a conveyor; the side cards sit in light shade and
// stay whole inside the stage (web: styles/quiz.css, the narrow rules).
function FlagsPreview({ mode, region, on, stage }: PreviewProps) {
  const list = useMemo(() => previewPool(mode, 'flag', region), [mode, region]);
  const deck = useConveyor(list, on, PERIOD.flag);
  return (
    <>
      {deck.items.map((it) => (
        <DeckItem key={it.key} pos={it.pos} slots={FLAG_SLOTS} stage={stage}>
          {(p) => (
            <View style={styles.flagCard}>
              <Flag code={it.value} src={640} maxW={stage.w * 0.54} maxH={stage.h * 0.78} radius={8} />
              <Animated.View style={[styles.shade, { opacity: p.interpolate({ inputRange: POS, outputRange: [0.4, 0.4, 0, 0.4, 0.4] }) }]} />
            </View>
          )}
        </DeckItem>
      ))}
    </>
  );
}

// Shapes: an outline is still a mystery; the one in front fills in.
function ShapesPreview({ mode, region, on, stage }: PreviewProps) {
  const list = useMemo(() => previewPool(mode, 'outline', region), [mode, region]);
  const deck = useConveyor(list, on, PERIOD.outline);
  const box = { maxW: stage.w * 0.56, maxH: stage.h * 0.66 };
  return (
    <>
      {deck.items.map((it) => (
        <DeckItem key={it.key} pos={it.pos} slots={SHAPE_SLOTS} stage={stage}>
          {(p) => (
            <View>
              <Outline code={it.value} {...box} fill="none" stroke="rgba(255, 255, 255, 0.6)" />
              <Animated.View style={[styles.filled, { opacity: p.interpolate({ inputRange: POS, outputRange: [0, 0, 1, 0, 0] }) }]}>
                <Outline code={it.value} {...box} fill={colors.white} stroke={colors.white} />
              </Animated.View>
            </View>
          )}
        </DeckItem>
      ))}
    </>
  );
}

// Capitals: each name under its country's flag. No cards: a name is not an
// object, the flag is.
function CapitalsPreview({ mode, region, on, stage }: PreviewProps) {
  const rounds = useMemo(() => roundsFor(mode, region), [mode, region]);
  const deck = useConveyor(rounds, on, PERIOD.rounds);
  if (!rounds.length) return null;
  return (
    <>
      {deck.items.map((it) => (
        <DeckItem key={it.key} pos={it.pos} slots={PLACE_SLOTS} stage={stage}>
          {() => (
            <View style={[styles.place, { gap: stage.h * 0.05, maxWidth: stage.w * 0.56 }]}>
              <View style={styles.placeFlag}>
                <Flag code={it.value.country} src={320} maxW={stage.w * 0.44} maxH={stage.h * 0.36} radius={6} />
              </View>
              <Text maxFontSizeMultiplier={GAME_HUD_MAX_FONT_MULT} style={[styles.placeName, { fontSize: Math.min(stage.h * 0.12, stage.w * 0.07) }]}>
                {it.value.text}
              </Text>
            </View>
          )}
        </DeckItem>
      ))}
    </>
  );
}

// Any other text mode: its own rounds, one after another.
function TextPreview({ mode, region, on, stage }: PreviewProps) {
  const rounds = useMemo(() => roundsFor(mode, region), [mode, region]);
  const deck = useConveyor(rounds, on, PERIOD.rounds);
  const round = rounds.length ? rounds[deck.front] : null;
  if (!round) return null;
  return (
    <View style={styles.item}>
      <Text maxFontSizeMultiplier={GAME_HUD_MAX_FONT_MULT} style={[styles.sample, { fontSize: Math.max(15, stage.h * 0.14), maxWidth: stage.w * 0.8 }]} numberOfLines={3} adjustsFontSizeToFit>
        {round.text}
      </Text>
    </View>
  );
}

function roundsFor(mode: string, region: string): Round[] {
  try {
    return generateRounds({ mode, count: 8, region: quizOf(mode)?.supportsRegion ? region : 'all' }) as Round[];
  } catch {
    return [];
  }
}

function FlagTile({ mode, size }: TileProps) {
  return (
    <View style={styles.tileFlag}>
      <Flag code={seededCode(mode, 'flag')} src={160} maxW={size - 2} maxH={size} radius={5} />
    </View>
  );
}
function ShapeTile({ mode, size, color }: TileProps) {
  return <Outline code={seededCode(mode, 'outline')} maxW={size} maxH={size * 0.88} fill={color} />;
}
// Text has no picture small enough for a row; its tile is a glyph.
function GlyphTile({ size, color }: TileProps) {
  return <Ionicons name={'text-outline' as ComponentProps<typeof Ionicons>['name']} size={size * 0.78} color={color} />;
}

type HubView = { Preview: ComponentType<PreviewProps>; Tile: ComponentType<TileProps> };
const VIEWS: Record<string, HubView> = {
  flag: { Preview: FlagsPreview, Tile: FlagTile },
  outline: { Preview: ShapesPreview, Tile: ShapeTile },
  text: { Preview: TextPreview, Tile: GlyphTile },
};
const POOL_VIEWS: Record<string, HubView> = {
  capitals: { Preview: CapitalsPreview, Tile: GlyphTile },
};
function hubView(mode: string): HubView {
  const spec = quizOf(mode);
  return POOL_VIEWS[spec?.pool ?? ''] ?? VIEWS[spec?.stimulus ?? ''] ?? VIEWS.text;
}

/** The mode's tile for a row or the sheet's head. */
export function HubTile(props: TileProps) {
  const { Tile } = hubView(props.mode);
  return <Tile {...props} />;
}

/** The sheet's preview: fills its stage and moves while `on`. A new region deals a new hand. */
export function HubPreview({ mode, region, on }: { mode: string; region: string; on: boolean }) {
  const [stage, setStage] = useState<Stage | null>(null);
  const { Preview } = hubView(mode);
  return (
    <View style={StyleSheet.absoluteFill} onLayout={(e) => setStage({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}>
      {stage && <Preview key={`${mode}:${region}`} mode={mode} region={region} on={on} stage={stage} />}
    </View>
  );
}

const styles = StyleSheet.create({
  item: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center' },
  flagCard: {
    shadowColor: colors.black,
    shadowOffset: { width: 0, height: 16 },
    shadowOpacity: 0.55,
    shadowRadius: 14,
  },
  shade: { ...StyleSheet.absoluteFillObject, borderRadius: 8, backgroundColor: colors.black },
  filled: {
    ...StyleSheet.absoluteFillObject,
    shadowColor: '#4ade80',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.35,
    shadowRadius: 13,
  },
  place: { alignItems: 'center' },
  placeFlag: {
    shadowColor: colors.black,
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.55,
    shadowRadius: 9,
  },
  placeName: {
    color: colors.white,
    fontFamily: 'Lexend-Bold',
    textAlign: 'center',
    textShadowColor: 'rgba(0, 0, 0, 0.5)',
    textShadowOffset: { width: 0, height: 2 },
    textShadowRadius: 12,
  },
  sample: { color: colors.white, fontFamily: 'Lexend-Medium', textAlign: 'center' },
  tileFlag: {
    shadowColor: colors.black,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.45,
    shadowRadius: 4,
  },
});
